// 片源列表的读取、合并与持久化。
import { state, readJSON, writeJSON, STORAGE } from './store.js'
import { normalizeUrl } from './text.js'

export { loadSources, mergeSources, persistSources }

async function loadSources() {
  try {
    const res = await fetch('/api/sources', { headers: { Accept: 'application/json' } })
    const data = await res.json()
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || '片源列表加载失败')
    state.sourcesVersion = data.version || 1
    const stored = readJSON(STORAGE.sources, null)
    state.sources = mergeSources(stored, data.sources || [])
    state.sourcesError = ''
    persistSources()
  } catch (error) {
    state.sourcesError = error.message || '片源列表加载失败'
    const stored = readJSON(STORAGE.sources, null)
    state.sources = Array.isArray(stored && stored.list) ? stored.list : []
  }
}

function mergeSources(stored, defaults) {
  const storedList = Array.isArray(stored && stored.list) ? stored.list : []
  if (stored && stored.version === state.sourcesVersion && storedList.length) {
    return storedList.map(source => ({ ...source }))
  }

  const byId = new Map(storedList.map(source => [source.id, source]))
  const byUrl = new Map(
    storedList.filter(source => source.url).map(source => [normalizeUrl(source.url), source])
  )
  const merged = defaults.map(defaultSource => {
    const old = byId.get(defaultSource.id) ||
      (defaultSource.url ? byUrl.get(normalizeUrl(defaultSource.url)) : null)
    return {
      ...defaultSource,
      builtin: true,
      enabled: old ? old.enabled !== false : defaultSource.enabled !== false,
      priority: old && old.priority ? old.priority : defaultSource.priority
    }
  })

  for (const old of storedList) {
    if (!old.custom) continue
    if (old.url && merged.some(item => item.url && normalizeUrl(item.url) === normalizeUrl(old.url))) continue
    merged.push({ ...old, custom: true })
  }
  return merged
}

function persistSources() {
  writeJSON(STORAGE.sources, {
    version: state.sourcesVersion,
    list: state.sources.map(source => ({
      id: source.id,
      name: source.name,
      ...(source.url ? { url: source.url } : {}),
      host: source.host || '',
      priority: source.priority,
      enabled: source.enabled !== false,
      note: source.note || '',
      custom: !!source.custom,
      builtin: !!source.builtin
    }))
  })
}
