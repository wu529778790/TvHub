package com.shenzjd.tvhub

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * 片库取数，对应网页端 src/lib/browse.js。
 * 采集站的顶层类目（电影片/连续剧）常常没有直属内容，真正有片的是叶子类目，
 * 所以先按类目表挑叶子类目，挑不到再退回最新列表过滤。
 */
class CmsBrowse(private val cms: CmsClient) {

    private class ClassItem(val id: String, val name: String)

    private val classCache = TtlCache<List<ClassItem>>(64)

    fun page(source: Source, category: String, page: Int): JSONObject {
        val classes = runCatching { classesOf(source) }.getOrDefault(emptyList())
        val picked = pickClasses(classes, category, 6)

        var raw = JSONArray()
        var pagecount = 0
        var via = "class"

        var index = 0
        while (index < picked.size && raw.length() == 0) {
            val batch = picked.drop(index).take(2)
            val results = cms.fetchJsonBatch(
                source,
                batch.map { mapOf("ac" to "videolist", "t" to it.id, "pg" to page.toString()) },
                TIMEOUT_BROWSE_MS
            )
            results.forEach { result ->
                result.optJSONArray("list")?.let { list ->
                    for (position in 0 until list.length()) {
                        list.optJSONObject(position)?.let { raw.put(it) }
                    }
                }
                pagecount = maxOf(pagecount, result.optInt("pagecount", 0))
            }
            raw = filterByCategory(raw, category)
            index += 2
        }

        // 类目不全或该类目在源站没有直属内容时，退回最新列表再过滤一遍
        if (raw.length() == 0) {
            via = "latest"
            val data = cms.fetchJson(
                source,
                mapOf("ac" to "videolist", "pg" to page.toString()),
                TIMEOUT_BROWSE_MS
            )
            data.optJSONArray("list")?.let { list ->
                for (position in 0 until list.length()) {
                    list.optJSONObject(position)?.let { raw.put(it) }
                }
            }
            pagecount = maxOf(pagecount, data.optInt("pagecount", 0))
            raw = filterByCategory(raw, category)
        }

        val items = dedupeItems(raw)
        return JSONObject().apply {
            put("source", JSONObject().put("id", source.id).put("name", source.name))
            put("category", category)
            put("page", page)
            put("via", via)
            put("items", items)
            put("hasMore", if (pagecount > 0) page < pagecount else items.length() >= 15)
            put("updatedAt", isoNow())
        }
    }

    private fun classesOf(source: Source): List<ClassItem> {
        val key = "classes|" + source.key
        classCache.get(key)?.let { return it }

        val data = cms.fetchJson(source, mapOf("ac" to "list", "pg" to "1"), TIMEOUT_BROWSE_MS)
        val list = data.optJSONArray("class") ?: data.optJSONArray("classes")
        val items = mutableListOf<ClassItem>()
        if (list != null) {
            for (position in 0 until list.length()) {
                val row = list.optJSONObject(position) ?: continue
                val id = firstNonEmpty(
                    Maccms.rawValue(row, "type_id"),
                    Maccms.rawValue(row, "tid"),
                    Maccms.rawValue(row, "id")
                )
                val name = firstNonEmpty(
                    Maccms.rawValue(row, "type_name"),
                    Maccms.rawValue(row, "name")
                )
                if (id.isNotEmpty() && name.isNotEmpty()) items.add(ClassItem(id, name))
            }
        }
        classCache.put(key, items, CACHE_CLASSES_TTL)
        return items
    }

    private fun pickClasses(classes: List<ClassItem>, catId: String, limit: Int): List<ClassItem> {
        val keywords = CLASS_PRIORITY[catId].orEmpty()
        fun rankOf(name: String): Int {
            val hit = keywords.indexOfFirst { name.contains(it) }
            return if (hit < 0) keywords.size + 1 else hit
        }
        return classes
            .filter { it.id.isNotEmpty() && !PARENT_CLASSES.contains(it.name) && matchesCategory(it.name, catId) }
            .sortedBy { rankOf(it.name) }
            .take(limit)
    }

    private fun filterByCategory(list: JSONArray, catId: String): JSONArray {
        val filtered = JSONArray()
        for (position in 0 until list.length()) {
            val row = list.optJSONObject(position) ?: continue
            if (matchesCategory(Maccms.rawValue(row, "type_name"), catId)) filtered.put(row)
        }
        return filtered
    }

    private fun dedupeItems(list: JSONArray): JSONArray {
        val seen = HashSet<String>()
        val items = JSONArray()
        for (position in 0 until list.length()) {
            val item = Maccms.normalizeItem(list.optJSONObject(position)) ?: continue
            if (!seen.add(item.optString("id"))) continue
            items.put(item)
            if (items.length() >= MAX_ITEMS) break
        }
        return items
    }

    private fun firstNonEmpty(vararg values: String): String {
        for (value in values) {
            val text = value.trim()
            if (text.isNotEmpty() && text != "null") return text
        }
        return ""
    }

    companion object {
        private const val TIMEOUT_BROWSE_MS = 8000L
        private const val CACHE_CLASSES_TTL = 6 * 60 * 60 * 1000L
        private const val MAX_ITEMS = 40

        private val PARENT_CLASSES = setOf(
            "电影", "电影片", "连续剧", "电视剧", "综艺", "综艺片",
            "动漫", "动漫片", "动画"
        )

        // 这些类目不是「片库」想展示的内容：成人向、纪录片、解说、专题
        private val EXCLUDE_TYPE = Regex("伦理|理论|情色|色情|限制级|三级|写真|福利|里番|成人|人妻|擦边|解说|纪录|专题")
        // 4K 专区只认明确的 4K / 2160P / UHD，不把「蓝光」算进来（蓝光也可能是 1080P）
        private val UHD_TYPE = Regex("4K|2160P?|UHD", RegexOption.IGNORE_CASE)
        private val ANIME = Regex("动漫|动画")
        private val SHORT = Regex("短剧|爽剧|爽文|漫剧")
        private val MOVIE = Regex("电影|片$")

        private val CLASS_PRIORITY = mapOf(
            "movie" to listOf("动作", "喜剧", "科幻", "悬疑", "犯罪", "爱情", "恐怖", "剧情", "战争", "冒险", "奇幻", "灾难", "武侠"),
            "uhd" to listOf("4K", "2160", "UHD"),
            "series" to listOf("国产", "欧美", "日本", "韩国", "香港", "台湾", "泰国", "海外"),
            "anime" to listOf("国产", "日本", "日韩", "欧美"),
            "variety" to listOf("大陆", "港台", "日韩", "欧美"),
            "short" to listOf("短剧")
        )

        private val CATEGORY_IDS = setOf("movie", "uhd", "series", "anime", "variety", "short")

        fun isBrowseCategory(id: String): Boolean = CATEGORY_IDS.contains(id)

        // 片名类型 → 片库分类；动漫要先于「剧」判断，纪录片/解说直接排除。
        // 4K 判断必须放在最前面：「4K电影」同时含「电影」，否则会被并进 movie。
        fun categoryOfType(typeName: String): String {
            val name = typeName.trim()
            if (name.isEmpty() || EXCLUDE_TYPE.containsMatchIn(name)) return ""
            if (UHD_TYPE.containsMatchIn(name)) return "uhd"
            return contentTypeOf(name)
        }

        // 4K 是专区而不是互斥分类：抽出来之后仍然保留在它原本的内容分类里。
        fun matchesCategory(typeName: String, catId: String): Boolean {
            val name = typeName.trim()
            if (name.isEmpty()) return false
            val actual = categoryOfType(name)
            if (actual == catId) return true
            if (actual != "uhd") return false
            return contentTypeOf(name.replace(UHD_TYPE, "")) == catId
        }

        private fun contentTypeOf(name: String): String {
            if (ANIME.containsMatchIn(name)) return "anime"
            if (SHORT.containsMatchIn(name)) return "short"
            if (name.contains("综艺")) return "variety"
            if (name.contains("剧")) return "series"
            if (MOVIE.containsMatchIn(name)) return "movie"
            return ""
        }

        private fun isoNow(): String {
            val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            format.timeZone = TimeZone.getTimeZone("UTC")
            return format.format(Date())
        }
    }
}
