import { HttpError } from './errors.js'

// 只允许公网 http(s) 地址：拒绝内网/回环/保留地址、带账号信息的 URL 和裸整数主机。
// 这是所有「代取任意地址」入口（图片、清单、探测、自定义片源、TVBox 配置）的第一道闸。
export function assertPublicUrl(raw) {
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new HttpError(400, '地址无效')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, '只支持 http/https 地址')
  }
  if (parsed.username || parsed.password) throw new HttpError(400, '地址不允许携带账号信息')

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) throw new HttpError(400, '地址无效')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new HttpError(403, '该地址不允许访问')
  }

  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    throw new HttpError(403, '该地址不允许访问')
  }

  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    throw new HttpError(403, '该地址不允许访问')
  }
}

export function isPrivateIpv4(host) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false
  const parts = host.split('.').map(Number)
  if (parts.some(part => part < 0 || part > 255)) return true
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a >= 224) return true
  return false
}

export function isPrivateIpv6(host) {
  const value = host.toLowerCase()
  if (!value.includes(':')) return false
  if (value === '::1' || value === '::') return true
  if (value.startsWith('fc') || value.startsWith('fd')) return true
  if (value.startsWith('fe80')) return true
  return false
}

// 宽松版：非法地址返回空串而不是抛错，供「可选地址」字段使用（海报、配置里的站点）。
export function normalizeRemoteUrl(raw) {
  let value = String(raw || '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = 'https:' + value
  if (!/^https?:\/\//i.test(value)) return ''
  try {
    const parsed = new URL(value)
    assertPublicUrl(parsed.toString())
    return parsed.toString().slice(0, 800)
  } catch {
    return ''
  }
}

export function looksPlaylistUrl(raw) {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const path = parsed.pathname.toLowerCase()
    return path.endsWith('.m3u8') || /[?&](?:type|format)=m3u8/i.test(parsed.search)
  } catch {
    return false
  }
}
