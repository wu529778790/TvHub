// 配置中心：对外只发一份可公开的配置，站点用 id 引用，真实地址留在 Worker 里。
// 结构对齐 TVBox 的「空壳 + 配置」模式：sites / home / rules / shell，lives 与 pars 先留空占位。
import { SOURCES, SOURCES_VERSION } from '../sources.js'
import { BOARDS } from '../discover.js'
import { TV_FEATURED } from '../tv-featured.js'

export const CONFIG_SCHEMA_VERSION = 1
export const CONFIG_KV_KEY = 'config'

const SITE_TYPE = { cms: 'cms', json: 'json' }
const MAX_SITES = 200

// 默认配置：由内置片源直接生成，任何字段都能被 KV 里的补丁覆盖。
export function buildConfig(patch) {
  const base = {
    tvhub: CONFIG_SCHEMA_VERSION,
    name: 'TvHub 官方',
    version: SOURCES_VERSION,
    updatedAt: null,
    shell: { min: 0, latest: null, apk: null },
    home: {
      boards: BOARDS.map(board => ({ id: board.id, title: board.title, note: board.note }))
    },
    // 电视首屏用公开 TMDB 横图，密钥不进配置；网页端仍走 Worker 的 /api/discover。
    featured: TV_FEATURED,
    sites: SOURCES.map(toConfigSite),
    rules: { concurrency: 6, maxLines: 8, probeTimeoutMs: 8000, skipIntro: true },
    lives: [],
    pars: []
  }
  return applyPatch(base, patch)
}

// 把 KV 里的补丁合并到默认配置上。sites 按 key 增量合并，不是整表替换，
// 这样后台只写「把某个源关掉」也不用把二十多个源抄一遍。
export function applyPatch(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base
  const next = { ...base }

  if (typeof patch.name === 'string' && patch.name.trim()) {
    next.name = patch.name.trim().slice(0, 60)
  }
  if (Number.isFinite(Number(patch.version))) {
    next.version = Math.trunc(Number(patch.version))
  }
  if (typeof patch.updatedAt === 'string' && patch.updatedAt) {
    next.updatedAt = patch.updatedAt
  }

  for (const key of ['shell', 'home', 'rules']) {
    if (patch[key] && typeof patch[key] === 'object' && !Array.isArray(patch[key])) {
      next[key] = { ...base[key], ...patch[key] }
    }
  }

  if (Array.isArray(patch.lives)) next.lives = patch.lives.filter(item => item && typeof item === 'object')
  if (Array.isArray(patch.pars)) next.pars = patch.pars.filter(item => item && typeof item === 'object')
  next.sites = mergeSites(base.sites, patch.sites, patch.disableSources)

  return next
}

function mergeSites(baseSites, patchSites, disableSources) {
  const list = baseSites.map(site => ({ ...site }))
  const byKey = new Map(list.map(site => [site.key, site]))

  for (const raw of Array.isArray(patchSites) ? patchSites : []) {
    if (!raw || typeof raw !== 'object') continue
    // 补丁允许只写 key：先和已有站点合并，再校验，才能「只关掉某个源」而不必把 id/api 抄一遍。
    const key = normalizeKey(raw.key || raw.id)
    if (!key) continue
    const existing = byKey.get(key)
    const site = sanitizeSite(existing ? { ...existing, ...raw, key } : { ...raw, key })
    if (!site) continue
    if (existing) {
      Object.assign(existing, site)
    } else if (list.length < MAX_SITES) {
      list.push(site)
      byKey.set(site.key, site)
    }
  }

  for (const key of Array.isArray(disableSources) ? disableSources : []) {
    const site = byKey.get(normalizeKey(key))
    if (site) {
      site.enabled = false
      site.tv = false
    }
  }
  return list
}

// 内建源只带 id，补丁里就算塞了 api 也要丢掉，避免上游地址被配置公开出去。
function sanitizeSite(raw) {
  if (!raw || typeof raw !== 'object') return null
  const key = normalizeKey(raw.key || raw.id)
  if (!key) return null

  const id = raw.id ? String(raw.id).trim().slice(0, 40) : ''
  const api = id ? '' : normalizeApi(raw.api)
  if (!id && !api) return null

  const enabled = raw.enabled !== false
  const tv = enabled && (raw.tv === undefined ? true : raw.tv !== false)
  const weight = Number.isFinite(Number(raw.weight)) ? Number(raw.weight) : 100
  const host = String(raw.host || '').trim().slice(0, 120) || hostOf(api)

  return {
    key,
    name: String(raw.name || key).trim().slice(0, 40),
    type: SITE_TYPE[raw.type] || 'cms',
    ...(id ? { id } : { api }),
    ...(host ? { host } : {}),
    enabled,
    tv,
    weight,
    note: String(raw.note || '').slice(0, 80)
  }
}

function normalizeKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40)
}

function normalizeApi(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.toString()
  } catch {
    return ''
  }
}

function hostOf(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.hostname + url.pathname
  } catch {
    return ''
  }
}

function toConfigSite(source) {
  const enabled = source.enabled !== false
  return {
    key: source.id,
    name: source.name,
    type: 'cms',
    id: source.id,
    host: hostOf(source.url),
    enabled,
    tv: enabled,
    weight: Number.isFinite(Number(source.priority)) ? Number(source.priority) : 100,
    note: source.note || ''
  }
}

// 多订阅合并：先出现的优先（官方在最前，社区配置只能补位，不能顶掉官方站点）。
export function mergeConfigs(configs) {
  const valid = (Array.isArray(configs) ? configs : []).filter(config =>
    config && config.tvhub === CONFIG_SCHEMA_VERSION && Array.isArray(config.sites)
  )
  if (!valid.length) return null

  const first = valid[0]
  const result = {
    ...first,
    sites: [],
    lives: [],
    pars: []
  }
  const seen = new Set()

  for (const config of valid) {
    for (const raw of config.sites) {
      const site = sanitizeSite(raw)
      if (!site || seen.has(site.key)) continue
      seen.add(site.key)
      result.sites.push(config === first ? site : { ...site, source: String(config.name || '').slice(0, 40) })
    }
    result.lives.push(...(Array.isArray(config.lives) ? config.lives : []))
    result.pars.push(...(Array.isArray(config.pars) ? config.pars : []))
  }
  return result
}

// 多仓包装格式：TVBox 用 urls，部分实现用 repos，两种都认。
export function normalizeSubscriptionList(data) {
  if (!data || typeof data !== 'object') return []
  const raw = Array.isArray(data.urls) ? data.urls : Array.isArray(data.repos) ? data.repos : []
  return raw
    .map(item => {
      const value = typeof item === 'string' ? { url: item } : item
      if (!value || typeof value !== 'object') return null
      const url = normalizeApi(value.url || value.api)
      if (!url) return null
      return { name: String(value.name || '').trim().slice(0, 40), url }
    })
    .filter(Boolean)
    .slice(0, 20)
}

export function validateConfig(config) {
  const errors = []
  if (!config || config.tvhub !== CONFIG_SCHEMA_VERSION) errors.push('tvhub 版本不认识')
  const sites = Array.isArray(config && config.sites) ? config.sites : []
  if (!sites.length) errors.push('sites 不能为空')
  const seen = new Set()
  for (const site of sites) {
    if (!site || !site.key) {
      errors.push('站点缺少 key')
      continue
    }
    if (seen.has(site.key)) errors.push('站点 key 重复：' + site.key)
    seen.add(site.key)
    if (!site.id && !site.api) errors.push('站点缺少 id 或 api：' + site.key)
  }
  if (config && config.rules && !Number.isFinite(Number(config.rules.concurrency))) {
    errors.push('rules.concurrency 不是数字')
  }
  return errors
}

// 读 KV 覆盖（或临时用 TVHUB_CONFIG_JSON 变量），任何异常都退回默认配置，不让人看到白屏。
export async function resolveConfig(env) {
  const patch = await readOverrides(env)
  const config = buildConfig(patch)
  const errors = validateConfig(config)
  if (errors.length) {
    console.error('[tvhub] config invalid:', errors.join('; '))
    return { config: buildConfig(), errors }
  }
  return { config, errors: [] }
}

async function readOverrides(env) {
  if (!env) return null
  try {
    if (env.TVHUB_CONFIG && typeof env.TVHUB_CONFIG.get === 'function') {
      const text = await env.TVHUB_CONFIG.get(CONFIG_KV_KEY)
      if (text) return parseJson(text)
    }
  } catch (error) {
    console.error('[tvhub] config kv read failed:', error && error.message)
  }
  if (typeof env.TVHUB_CONFIG_JSON === 'string' && env.TVHUB_CONFIG_JSON.trim()) {
    try {
      return parseJson(env.TVHUB_CONFIG_JSON)
    } catch (error) {
      console.error('[tvhub] config env invalid:', error && error.message)
    }
  }
  return null
}

function parseJson(text) {
  return JSON.parse(String(text).replace(/^\uFEFF/, '').trim())
}

// ETag 用内容哈希，KV 里只改一个字段也会变，客户端下次启动就能拿到新配置。
export function hashText(text) {
  let hash = 0x811c9dc5
  const value = String(text)
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}
