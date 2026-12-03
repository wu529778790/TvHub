// 片源列表的读取、合并与持久化。
// 网页端走 /api/sources；TV 模式走 /api/config，按配置里的 tv 开关决定默认启用哪些源。
import { state, readJSON, writeJSON, STORAGE } from './store.js'
import { normalizeUrl } from './text.js'
import { tvMode } from './tv.js'

export { loadSources, mergeSources, persistSources }

async function loadSources() {
  const stored = readJSON(STORAGE.sources, null)

  if (tvMode) {
    const config = await loadConfig()
    if (config) {
      applySources(config.sites.map(configSiteToSource).filter(Boolean), config.version, stored)
      return
    }
  }

  try {
    const data = await fetchJSON('/api/sources')
    if (!data || data.ok === false) throw new Error((data && data.error) || '片源列表加载失败')
    applySources(data.sources || [], data.version, stored)
  } catch (error) {
    state.sourcesError = error.message || '片源列表加载失败'
    state.sources = Array.isArray(stored && stored.list) ? stored.list : []
  }
}

function applySources(sources, version, stored) {
  state.sourcesVersion = Number(version) || 1
  // TV 端每次启动都重新合并，配置里改了 tv 开关或默认启用项不用等本地版本号变化。
  state.sources = mergeSources(stored, sources, tvMode)
  state.sourcesError = ''
  persistSources()
}

async function loadConfig() {
  try {
    const data = await fetchJSON('/api/config')
    if (!data || !Array.isArray(data.sites)) return null
    state.config = data
    const concurrency = Number(data.rules && data.rules.concurrency)
    if (concurrency > 0) state.searchConcurrency = Math.min(12, Math.max(2, Math.floor(concurrency)))
    return data
  } catch {
    return null
  }
}

async function fetchJSON(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } })
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok) throw new Error((data && data.error) || `请求失败（${response.status}）`)
  return data
}

// 配置里的内建源只带 id，社区源带 api；统一映射成前端认识的片源结构。
function configSiteToSource(site) {
  if (!site || !site.key) return null
  const url = site.api || ''
  const id = site.id || (url ? 'cfg-' + site.key : site.key)
  if (!id && !url) return null
  return {
    id,
    name: site.name || site.key,
    ...(url ? { url } : {}),
    host: site.host || '',
    priority: Number(site.weight) || 100,
    enabled: site.enabled !== false && site.tv !== false,
    note: site.note || '',
    ...(url ? { custom: true } : {})
  }
}

function mergeSources(stored, defaults, force) {
  const storedList = Array.isArray(stored && stored.list) ? stored.list : []
  if (!force && stored && stored.version === state.sourcesVersion && storedList.length) {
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
      builtin: !defaultSource.custom,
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
