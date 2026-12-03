// 站点 API 封装：搜索/详情请求、并发池、片源列表和图片地址。
import { state } from './store.js'

export const SEARCH_CONCURRENCY = 6
export { collectItemsProgressive, searchPath, detailPath, getJSON, runPool, enabledSources, posterSrc, imageUrl }

async function collectItemsProgressive(keyword, options = {}) {
  const sources = enabledSources()
  const items = []
  const errors = []
  let done = 0

  await runPool(sources, state.searchConcurrency || SEARCH_CONCURRENCY, async source => {
    const fresh = []
    try {
      const data = await getJSON(searchPath(source, keyword), { signal: options.signal })
      for (const item of data.items || []) {
        if (!item || !item.name) continue
        const entry = { source, item }
        items.push(entry)
        fresh.push(entry)
      }
    } catch (error) {
      if (error.name !== 'AbortError') errors.push({ source, message: error.message })
    } finally {
      done += 1
      if (options.onProgress) {
        options.onProgress({ done, total: sources.length, source, fresh, items, errors })
      }
    }
  })

  return { items, errors, total: sources.length }
}

function searchPath(source, keyword) {
  const params = new URLSearchParams()
  params.set('wd', keyword)
  params.set('page', '1')
  if (source.custom) params.set('url', source.url)
  else params.set('source', source.id)
  return '/api/search?' + params
}

function detailPath(entry) {
  const params = new URLSearchParams()
  params.set('id', entry.item.id)
  if (entry.source.custom) params.set('url', entry.source.url)
  else params.set('source', entry.source.id)
  return '/api/detail?' + params
}

async function getJSON(path, options = {}) {
  const response = await fetch(path, {
    signal: options.signal,
    headers: { Accept: 'application/json' }
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok || !data || data.ok === false) {
    const error = new Error((data && data.error) || `请求失败（${response.status}）`)
    error.status = response.status
    error.code = (data && data.code) || ''
    throw error
  }
  return data
}

async function runPool(items, limit, task) {
  const queue = items.slice()
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await task(item)
    }
  })
  await Promise.all(workers)
}

function enabledSources() {
  return state.sources
    .filter(source => source.enabled !== false)
    .sort((a, b) => (a.priority || 99) - (b.priority || 99))
}

function posterSrc(group) {
  if (!group || !group.poster) return ''
  const entry = group.sources.find(item => item.item.pic === group.poster)
  return imageUrl(group.poster, entry ? entry.source.id : '')
}

function imageUrl(url, sourceId) {
  if (!url) return ''
  const params = new URLSearchParams({ u: url, v: '2' })
  if (sourceId) params.set('r', sourceId)
  return '/api/img?' + params
}
