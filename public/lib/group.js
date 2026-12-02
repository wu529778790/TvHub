import { baseTitle } from './text.js'

// 分组：同名同年的多条采集结果合并成一个「片」，供搜索结果与详情页共用。

export function groupKey(group) {
  return (baseTitle(group.title) || group.title || '') + '|' + (group.year || '')
}

export function groupTypes(group) {
  return String(group.type || '')
    .split(/[,，/、\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

export function buildGroups(entries, keyword) {
  const byTitle = new Map()
  for (const entry of entries) {
    if (!entry || !entry.item) continue
    const title = baseTitle(entry.item.name) || entry.item.name
    if (!byTitle.has(title)) byTitle.set(title, [])
    byTitle.get(title).push(entry)
  }

  const groups = []
  for (const list of byTitle.values()) {
    const years = [...new Set(list.map(entry => entry.item.year).filter(Boolean))]
    const buckets = new Map()
    for (const entry of list) {
      const year = entry.item.year || (years.length === 1 ? years[0] : '')
      const bucketKey = year || '?'
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, [])
      buckets.get(bucketKey).push(entry)
    }
    for (const [bucketKey, bucket] of buckets) {
      const group = makeGroup(bucket, bucketKey === '?' ? '' : bucketKey)
      if (group) groups.push(group)
    }
  }

  const keywordKey = baseTitle(keyword)
  const scored = groups.map(group => ({ group, relevance: relevanceOf(group, keywordKey) }))
  const precise = scored.filter(item => item.relevance < 3)
  const related = scored.filter(item => sharesKeyword(item.group.title, keyword))
  const list = precise.length ? precise : related

  list.sort((a, b) => {
    if (a.relevance !== b.relevance) return a.relevance - b.relevance
    if (b.group.sources.length !== a.group.sources.length) return b.group.sources.length - a.group.sources.length
    return (b.group.year || '').localeCompare(a.group.year || '')
  })

  return list.map(item => item.group)
}

export function makeGroup(entries, year) {
  const bySource = new Map()
  for (const entry of entries) {
    const current = bySource.get(entry.source.id)
    if (!current || betterItem(entry.item, current.item)) bySource.set(entry.source.id, entry)
  }

  const sources = [...bySource.values()]
    .map(entry => ({ source: entry.source, item: entry.item }))
    .sort((a, b) => (a.source.priority || 99) - (b.source.priority || 99))

  if (!sources.length) return null

  const primary = sources
    .slice()
    .sort((a, b) => (b.item.episodes || 0) - (a.item.episodes || 0) || (a.source.priority || 99) - (b.source.priority || 99))[0]

  const posterEntry = sources.find(entry => entry.item.pic && /^https:/i.test(entry.item.pic)) || sources.find(entry => entry.item.pic)

  const type = sources.map(entry => entry.item.type).find(Boolean) || ''
  const area = sources.map(entry => entry.item.area).find(Boolean) || ''
  const remarks = primary.item.remarks || sources.map(entry => entry.item.remarks).find(Boolean) || ''

  return {
    title: primary.item.name,
    year: year || primary.item.year || '',
    type,
    area,
    remarks,
    poster: posterEntry ? posterEntry.item.pic : '',
    sources,
    primary
  }
}

export function betterItem(next, current) {
  const nextEpisodes = next.episodes || 0
  const currentEpisodes = current.episodes || 0
  if (nextEpisodes !== currentEpisodes) return nextEpisodes > currentEpisodes
  return (next.lines || 0) > (current.lines || 0)
}

export function relevanceOf(group, keywordKey) {
  if (!keywordKey) return 0
  const title = baseTitle(group.title)
  if (title === keywordKey) return 0
  if (title.startsWith(keywordKey)) return 1
  if (title.includes(keywordKey)) return 2
  if (String(group.title).toLowerCase().includes(keywordKey)) return 2
  return 3
}

// 没有精确结果时，至少要有片名片段重合，避免把完全无关的条目也摆上来。
export function sharesKeyword(title, keyword) {
  const left = baseTitle(title)
  const right = baseTitle(keyword)
  if (!left || !right) return false
  if (left.includes(right) || right.includes(left)) return true
  if (right.length < 2) return false

  const grams = new Set()
  for (let index = 0; index + 2 <= right.length; index += 1) grams.add(right.slice(index, index + 2))

  let hits = 0
  for (let index = 0; index + 2 <= left.length; index += 1) {
    if (grams.has(left.slice(index, index + 2))) hits += 1
  }
  return right.length <= 4 ? hits >= 1 : hits >= 2
}
