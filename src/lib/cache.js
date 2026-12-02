// 归一化结构变更时改这个版本号，旧缓存整体失效，避免前端读到旧字段。
export const CACHE_SCHEMA = 'v1'

// 同一 isolate 内正在回源的 key，用来合并并发请求（浏览器的搜索会同时打 26 个片源）。
const inflight = new Map()

export function getCache() {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null
  } catch {
    return null
  }
}

/**
 * 边缘缓存一层：命中直接返回；未命中时同 key 的并发请求共享一次回源。
 * ttlOf 可以按结果决定写入时长（返回 0 表示不写缓存），用于空结果短缓存和失败不缓存。
 */
export async function cachedJson(key, ttl, loader, ctx, ttlOf) {
  const cacheKey = 'https://cache.tvhub.internal/' + CACHE_SCHEMA + '/' + key
  const cache = getCache()

  if (cache) {
    const hit = await cache.match(cacheKey)
    if (hit) {
      try {
        return { value: await hit.json(), cached: true }
      } catch {
        // 缓存损坏时回源
      }
    }
  }

  const pending = inflight.get(cacheKey)
  if (pending) return { value: await pending, cached: false }

  const task = (async () => {
    const value = await loader()
    const storeTtl = typeof ttlOf === 'function' ? ttlOf(value) : ttl
    if (cache && storeTtl > 0) {
      const response = new Response(JSON.stringify(value), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=' + storeTtl
        }
      })
      const put = cache.put(cacheKey, response).catch(() => {})
      if (ctx && ctx.waitUntil) ctx.waitUntil(put)
      else await put
    }
    return value
  })()

  inflight.set(cacheKey, task)
  try {
    return { value: await task, cached: false }
  } finally {
    inflight.delete(cacheKey)
  }
}

function hashKey(input) {
  let h1 = 0x811c9dc5
  let h2 = 5381
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index)
    h1 ^= code
    h1 = Math.imul(h1, 16777619)
    h2 = (Math.imul(h2, 33) + code) | 0
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)
}

export function cacheKeyOf(source, params) {
  const sourcePart = typeof source === 'string' ? source : (source && source.url) || ''
  const raw = JSON.stringify([sourcePart, params])
  return raw.length.toString(36) + '-' + hashKey(raw)
}
