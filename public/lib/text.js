// 纯文本/URL 工具：不碰 DOM，方便在 Node 里直接跑测试。

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function escAttr(value) {
  return esc(value)
}

export function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function firstChar(value) {
  return String(value || '影').trim().charAt(0) || '影'
}

export function timeAgo(timestamp) {
  if (!timestamp) return '刚刚'
  const diff = Date.now() - Number(timestamp)
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + ' 小时前'
  if (diff < 30 * 24 * 60 * 60 * 1000) return Math.floor(diff / 86400000) + ' 天前'
  const date = new Date(Number(timestamp))
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

export function cssEscape(value) {
  if (typeof window !== 'undefined' && window.CSS && typeof window.CSS.escape === 'function') {
    return window.CSS.escape(String(value))
  }
  return String(value).replace(/["\\]/g, '\\$&')
}

export function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeUrl(url) {
  try {
    const parsed = new URL(String(url || ''))
    return (parsed.origin + parsed.pathname).replace(/\/+$/, '').toLowerCase()
  } catch {
    return String(url || '').toLowerCase()
  }
}

// 导入 TVBox 配置时按「域名 + 路径」判重，http/https 视为同一个接口
export function tvboxKey(url) {
  try {
    const parsed = new URL(String(url || ''))
    return (parsed.hostname + parsed.pathname).replace(/\/+$/, '').toLowerCase()
  } catch {
    return String(url || '').toLowerCase()
  }
}

// 片名归一化：全角转半角、去掉清晰度/语言标注和标点，用于跨源合并同一部片。
export function baseTitle(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .toLowerCase()
    .replace(/[\[【(（](?:国语|粤语|英语|中字|中文字幕|双语|高清|超清|蓝光|4k|8k|2160p|1080p|720p|hd|bd|tc|ts|完整版|未删减|无删减)[\]】)）]/gi, '')
    .replace(/[\s·・:：\-—_.,，。!！?？'"“”‘’、/\\|$]/g, '')
    .replace(/(?:国语|粤语|英语|中字|中文字幕|双语|高清|超清|蓝光|完整版|未删减|无删减|4k|8k|2160p|1080p|720p|hd|bd)$/gi, '')
}

export function titlesMatch(a, b) {
  const left = baseTitle(a)
  const right = baseTitle(b)
  if (!left || !right) return false
  return left === right || left.includes(right) || right.includes(left)
}

export function episodeNumber(name) {
  const value = String(name || '').trim()
  const patterns = [
    /第\s*(\d{1,4})\s*[集话期]/,
    /(?:^|[^a-z])ep?\s*(\d{1,4})(?:[^0-9]|$)/i,
    /^(\d{1,4})$/
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(value)
    if (match) return Number(match[1])
  }
  return null
}
