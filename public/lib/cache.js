// 本地持久缓存：分类、榜单、搜索、详情这些内容型接口都落 localStorage。
// 命中后立刻返回旧数据、同时后台刷新，下次打开就是「先出画面再更新」。
// 电视端 WebView 是 Chromium 83，localStorage 稳定可用；容量按字符数估算，超了按时间淘汰。

export { cacheRead, cacheWrite, cacheRemove, cacheClear, cacheStats }

const PREFIX = 'tvhub:cache:v1:'
// 留出余量：localStorage 一般 5MB，实测一个分类页约 15KB、一个详情约 5~40KB
const MAX_CHARS = 2_500_000
const memory = new Map()

function storage() {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// 接口路径可能很长（自定义片源带完整 URL），key 用哈希压短，值里留原文方便排查
function hashKey(text) {
  let hash = 5381
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function keyOf(path) {
  return PREFIX + hashKey(path)
}

function cacheRead(path, ttl) {
  const key = keyOf(path)
  const hit = memory.get(key)
  if (hit) {
    if (ttl && Date.now() - hit.t > ttl) {
      memory.delete(key)
      return null
    }
    return hit.v
  }
  const store = storage()
  if (!store) return null
  let raw = null
  try {
    raw = store.getItem(key)
  } catch {
    return null
  }
  if (!raw) return null
  let entry = null
  try {
    entry = JSON.parse(raw)
  } catch {
    entry = null
  }
  if (!entry || typeof entry.t !== 'number' || !('v' in entry)) {
    store.removeItem(key)
    return null
  }
  if (ttl && Date.now() - entry.t > ttl) {
    store.removeItem(key)
    return null
  }
  memory.set(key, entry)
  return entry.v
}

function cacheWrite(path, value) {
  const key = keyOf(path)
  const entry = { p: path, t: Date.now(), v: value }
  let raw = ''
  try {
    raw = JSON.stringify(entry)
  } catch {
    return false
  }
  memory.set(key, entry)
  const store = storage()
  if (!store) return true
  if (!put(store, key, raw)) {
    // 配额满了先按时间淘汰一半，再试一次；还不行就放弃，不影响正常浏览
    evict(store, Math.ceil(totalChars(store) / 2))
    if (!put(store, key, raw)) {
      memory.delete(key)
      return false
    }
  }
  return true
}

function put(store, key, raw) {
  try {
    store.setItem(key, raw)
    return true
  } catch {
    return false
  }
}

function cacheRemove(path) {
  const key = keyOf(path)
  memory.delete(key)
  const store = storage()
  if (!store) return
  try {
    store.removeItem(key)
  } catch {}
}

function cacheClear() {
  memory.clear()
  const store = storage()
  if (!store) return
  const keys = listKeys(store)
  for (const key of keys) {
    try {
      store.removeItem(key)
    } catch {}
  }
}

function cacheStats() {
  const store = storage()
  return { entries: memory.size, chars: store ? totalChars(store) : 0 }
}

function listKeys(store) {
  const keys = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key && key.startsWith(PREFIX)) keys.push(key)
    }
  } catch {}
  return keys
}

function totalChars(store) {
  let total = 0
  for (const key of listKeys(store)) {
    try {
      total += key.length + (store.getItem(key) || '').length
    } catch {}
  }
  return total
}

// 按写入时间从旧到新删，直到删够 target 个字符
function evict(store, target) {
  let total = totalChars(store)
  const rows = []
  for (const key of listKeys(store)) {
    try {
      const entry = JSON.parse(store.getItem(key) || '{}')
      rows.push({ key, t: Number(entry.t) || 0, size: key.length + (store.getItem(key) || '').length })
    } catch {
      rows.push({ key, t: 0, size: 0 })
    }
  }
  rows.sort((a, b) => a.t - b.t)
  let removed = 0
  for (const row of rows) {
    if (removed >= target || total <= MAX_CHARS) break
    try {
      store.removeItem(row.key)
      removed += row.size
      total -= row.size
    } catch {}
  }
}
