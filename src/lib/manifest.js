import { looksPlaylistUrl } from './url.js'

// 相对地址按清单最终地址解析；分片/密钥指回源站，子清单继续走代理，
// 这样才能把源站 Referer 一并带到嵌套清单上。
export function rewriteManifest(text, baseUrl, sourceId) {
  return text.split(/\r?\n/).map(line => {
    const value = line.trim()
    if (!value) return line
    if (value.startsWith('#')) {
      if (!value.includes('URI="')) return line
      return value.replace(/URI="([^"]*)"/g, (match, uri) => 'URI="' + rewriteManifestUri(uri, baseUrl, sourceId) + '"')
    }
    return rewriteManifestUri(value, baseUrl, sourceId)
  }).join('\n')
}

function rewriteManifestUri(raw, baseUrl, sourceId) {
  const value = String(raw || '').trim()
  if (!value) return value
  // HLS 变量替换（{$var}）交给播放器自己处理，改写会破坏变量名
  if (value.includes('{$')) return value

  let absolute
  try {
    absolute = new URL(value, baseUrl).toString()
  } catch {
    return value
  }

  return looksPlaylistUrl(absolute) ? manifestProxyPath(absolute, sourceId) : absolute
}

export function manifestProxyPath(target, sourceId) {
  const params = new URLSearchParams({ u: target })
  if (sourceId) params.set('r', sourceId)
  return '/api/m3u8?' + params.toString()
}
