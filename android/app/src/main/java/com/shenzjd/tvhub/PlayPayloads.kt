package com.shenzjd.tvhub

import org.json.JSONObject
import java.util.UUID

/**
 * 起播数据放在进程里，Intent 只带一个 id。
 *
 * 整张线路表以前是当 Intent extra 传的。长篇番一条线路就上千集：
 * 《海贼王》前 8 个片源合并去重后是 11 条线路、约 1MB 的 JSON，
 * 而字符串写进 Binder 是 UTF-16，比单次事务 1MB 的上限还大一倍，播放页根本起不来。
 */
internal object PlayPayloads {

    private var token = ""
    private var payload: JSONObject? = null

    @Synchronized
    fun stash(value: JSONObject): String {
        token = UUID.randomUUID().toString()
        payload = value
        return token
    }

    // 只看不取：系统因为字号、密度变化重建播放页时，还要照着同一个 id 再读一次
    @Synchronized
    fun peek(id: String): JSONObject? = payload?.takeIf { id.isNotEmpty() && id == token }

    @Synchronized
    fun drop(id: String) {
        if (id.isEmpty() || id != token) return
        token = ""
        payload = null
    }
}
