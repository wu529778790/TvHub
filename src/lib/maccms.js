import { cleanText, stripTags, cleanTitle } from './text.js'
import { normalizeRemoteUrl } from './url.js'

// 搜索结果裁剪：单源最多 40 条，按 vod_id 去重，字段归一化成前端统一结构。
export function collectSearchItems(raw) {
  const list = Array.isArray(raw && raw.list) ? raw.list : []
  const seen = new Set()
  const items = []
  for (const rawItem of list.slice(0, 40)) {
    const item = normalizeListItem(rawItem)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    items.push(item)
  }
  return items
}

export function normalizeListItem(raw) {
  if (!raw || typeof raw !== 'object') return null

  const id = cleanText(raw.vod_id != null ? raw.vod_id : raw.id, 40)
  const name = cleanTitle(raw.vod_name != null ? raw.vod_name : raw.name)
  if (!id || !name) return null

  const fromNames = String(raw.vod_play_from || '').split('$$$').filter(Boolean)
  const urlGroups = String(raw.vod_play_url || '').split('$$$').filter(Boolean)
  let episodeCount = 0
  for (const group of urlGroups) {
    episodeCount += group.split('#').filter(Boolean).length
  }

  let year = cleanText(raw.vod_year, 8)
  if (!/^\d{4}$/.test(year)) year = ''

  return {
    id,
    name,
    pic: normalizeRemoteUrl(raw.vod_pic) || '',
    year,
    area: stripTags(cleanText(raw.vod_area, 24)),
    type: stripTags(cleanText(raw.type_name != null ? raw.type_name : raw.vod_class, 40)),
    remarks: stripTags(cleanText(raw.vod_remarks, 60)),
    score: Number(raw.vod_score) || 0,
    lines: fromNames.length || urlGroups.length,
    episodes: episodeCount
  }
}

// 播放地址格式：线路$$$线路，线路内 集名$地址#集名$地址
export function parsePlayGroups(raw) {
  if (!raw || typeof raw !== 'object') return []

  const fromNames = String(raw.vod_play_from || '').split('$$$')
  const urlGroups = String(raw.vod_play_url || '').split('$$$')
  const groups = []

  urlGroups.forEach((chunk, index) => {
    if (!chunk) return
    const episodes = []
    chunk.split('#').forEach((segment, episodeIndex) => {
      const separator = segment.indexOf('$')
      let name = separator >= 0 ? segment.slice(0, separator) : ''
      let link = separator >= 0 ? segment.slice(separator + 1) : ''
      name = stripTags(cleanText(name, 60)) || '第' + (episodeIndex + 1) + '集'
      link = normalizePlayUrl(link)
      if (link) episodes.push({ name, url: link })
    })
    if (!episodes.length) return
    groups.push({
      name: cleanText(fromNames[index], 40) || '线路' + (index + 1),
      episodes
    })
  })

  return groups
}

export function normalizePlayUrl(raw) {
  let value = String(raw || '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = 'https:' + value
  if (!/^https?:\/\//i.test(value)) return ''
  return value.slice(0, 1000)
}
