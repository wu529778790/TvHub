import { SOURCES, SOURCES_VERSION, publicSources } from './sources.js'
import { DISCOVER_VERSION, loadBoard, loadDiscover } from './discover.js'
import { fallbackQueryOf } from './search-title.js'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
// 搜索要尽快出结果，等太久不如让这一源先失败；详情和图片可以多等一会儿。
const TIMEOUT_SEARCH_MS = 5000
const TIMEOUT_DETAIL_MS = 10000
const TIMEOUT_MANIFEST_MS = 8000
const TIMEOUT_IMG_MS = 10000
const TIMEOUT_CONFIG_MS = 12000
const MAX_UPSTREAM_BYTES = 3 * 1024 * 1024
const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
// 图片代理只放行位图：image/svg+xml 在原站同源打开时可以执行脚本，等于给站点开了一个 XSS 口子。
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'])
const IMAGE_TYPE_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' }
const IMAGE_CSP = "default-src 'none'; sandbox"
const CACHE_SEARCH_TTL = 600
const CACHE_DETAIL_TTL = 1800
const CACHE_DISCOVER_TTL = 21600
const CACHE_IMG_TTL = 604800
const CACHE_PROBE_TTL = 120
// 归一化结构变更时改这个版本号，旧缓存整体失效，避免前端读到旧字段
const CACHE_SCHEMA = 'v1'

// 页面 CSP：脚本全部来自本域；播放器需要直连第三方 m3u8/mp4，所以 connect/media 放行 http(s)。
// style 仍允许 inline，前端大量使用 style 属性（进度条、色相、动画延迟）。
const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' https: http: blob:",
  "connect-src 'self' https: http:",
  "frame-src https: http:",
  "worker-src 'self' blob:",
  "font-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join('; ')

class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code = code || ''
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(request, env) })
      }
      try {
        return await handleApi(request, env, ctx || {}, url)
      } catch (error) {
        if (error instanceof HttpError) {
          return json({
            ok: false,
            error: error.message,
            ...(error.code ? { code: error.code } : {})
          }, error.status, request, env)
        }
        console.error('[tvhub] api error', url.pathname, error && error.message)
        return json({ ok: false, error: '服务暂时不可用', code: 'server_error' }, 500, request, env)
      }
    }

    if (env && env.ASSETS) {
      return withSecurityHeaders(await env.ASSETS.fetch(request), url)
    }
    return new Response('Not Found', { status: 404 })
  }
}

// 静态资源统一补安全头；CSP 只对 HTML 生效，避免影响 js/css 的缓存行为。
function withSecurityHeaders(response, url) {
  const headers = new Headers(response.headers)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  if (url.protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=31536000')
  if (String(headers.get('Content-Type') || '').toLowerCase().includes('text/html')) {
    headers.set('Content-Security-Policy', CSP_POLICY)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

async function handleApi(request, env, ctx, url) {
  if (request.method !== 'GET') {
    throw new HttpError(405, '只支持 GET 请求')
  }

  switch (url.pathname) {
    case '/api/sources':
      return handleSources(request, env)
    case '/api/tvbox/config':
      return handleTvboxConfig(request, env, url)
    case '/api/tvbox/import':
      return handleTvboxImport(request, env, url)
    case '/api/tvbox/presets':
      return handleTvboxPresets(request, env, ctx)
    case '/api/search':
      return handleSearch(request, env, ctx, url)
    case '/api/detail':
      return handleDetail(request, env, ctx, url)
    case '/api/ping':
      return handlePing(request, env, url)
    case '/api/probe':
      return handleProbe(request, env, ctx, url)
    case '/api/m3u8':
      return handleManifest(request, env, ctx, url)
    case '/api/discover':
      return handleDiscover(request, env, ctx)
    case '/api/board':
      return handleBoard(request, env, ctx, url)
    case '/api/img':
      return handleImage(request, env, ctx, url)
    default:
      throw new HttpError(404, '接口不存在')
  }
}

function handleSources(request, env) {
  const headers = {
    'Cache-Control': 'public, max-age=300',
    ...corsHeaders(request, env)
  }
  return json({ ok: true, version: SOURCES_VERSION, sources: publicSources() }, 200, request, env, headers)
}

// TVBox 订阅：把内置片源导出成 TVBox 能直接吃的 CMS 站点列表。
// 默认关闭，必须显式配置 TVBOX_PASSWORD；口令走 ?pwd=，避免接口变成公开片源清单。
async function handleTvboxConfig(request, env, url) {
  const password = String((env && env.TVBOX_PASSWORD) || '').trim()
  if (!password) {
    throw new HttpError(403, '未开启 TVBox 接口，请先配置 TVBOX_PASSWORD', 'tvbox_disabled')
  }

  const input = url.searchParams.get('pwd') || url.searchParams.get('password') || ''
  if (!safeEqual(input, password)) {
    throw new HttpError(401, '口令不正确', 'tvbox_unauthorized')
  }

  const sites = SOURCES.filter(source => source.enabled).map(source => ({
    key: source.id,
    name: source.name,
    api: source.url,
    type: 1,
    searchable: 1,
    quickSearch: 1,
    ext: ''
  }))

  return json({ sites, parses: [], lives: [], flags: [] }, 200, request, env, {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex'
  })
}

// TVBox 配置导入：服务端代取用户粘贴的配置地址，只挑 type=1（苹果 CMS）的站点。
// 放服务端取是为了绕开配置源普遍缺失的 CORS 头；type=3 的 spider 需要 JS 运行时，不支持。
async function handleTvboxImport(request, env, url) {
  const target = normalizeRemoteUrl(url.searchParams.get('url') || '')
  if (!target) throw new HttpError(400, '配置地址无效', 'bad_url')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_CONFIG_MS)
  let response
  try {
    response = await fetch(target, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6'
      },
      redirect: 'follow',
      signal: controller.signal
    })
  } catch (error) {
    if (error && error.name === 'AbortError') throw new HttpError(504, '配置读取超时', 'timeout')
    throw new HttpError(502, '无法读取配置', 'network')
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw new HttpError(502, '配置地址返回 ' + response.status, 'upstream')
  assertPublicUrl(response.url || target)

  const text = await readTextLimited(response, MAX_UPSTREAM_BYTES)
  let data
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, '').trim())
  } catch {
    throw new HttpError(502, '配置不是有效的 JSON，检查一下地址是否填对', 'bad_payload')
  }
  if (!data || typeof data !== 'object') throw new HttpError(502, '配置格式不认识', 'bad_payload')

  const rawSites = Array.isArray(data.sites) ? data.sites : null
  if (!rawSites) {
    const multi = Array.isArray(data.urls) || Array.isArray(data.repos) || Array.isArray(data.rule)
    throw new HttpError(422, multi ? '这是多仓配置，请换成具体线路的配置地址' : '这个地址不像 TVBox 配置（缺少 sites 列表）', 'no_sites')
  }

  const seen = new Set()
  const sites = []
  for (const raw of rawSites) {
    if (!raw || Number(raw.type) !== 1) continue
    const api = normalizeRemoteUrl(raw.api)
    if (!api) continue
    let parsed
    try {
      parsed = new URL(api)
    } catch {
      continue
    }
    // 同一接口的 http/https 两种写法只保留一条
    const key = (parsed.hostname + parsed.pathname).replace(/\/+$/, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    sites.push({
      name: cleanText(stripTags(raw.name), 24) || parsed.hostname,
      api,
      host: parsed.hostname
    })
    if (sites.length >= 80) break
  }

  return json({
    ok: true,
    name: cleanText(data.name, 60),
    sites,
    ...(sites.length ? {} : { message: '这个配置里没有可导入的 CMS 站点（type=1）' })
  }, 200, request, env, { 'Cache-Control': 'no-store' })
}

// TVBox 接口预设：从导航站的 /api/sources 取一份接口清单，供片源页一键读取。
// 上游固定、接口无参数，避免变成任意地址代取入口；清单缓存 30 分钟。
const TVBOX_PRESETS_URL = 'https://tvbox.shenzjd.com/api/sources'
const CACHE_TVBOX_PRESETS_TTL = 1800

async function handleTvboxPresets(request, env, ctx) {
  const { value } = await cachedJson('tvbox/presets', CACHE_TVBOX_PRESETS_TTL, async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_CONFIG_MS)
    let response
    try {
      response = await fetch(TVBOX_PRESETS_URL, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        redirect: 'follow',
        signal: controller.signal
      })
    } catch (error) {
      if (error && error.name === 'AbortError') throw new HttpError(504, '接口列表读取超时', 'timeout')
      throw new HttpError(502, '接口列表读取失败', 'network')
    } finally {
      clearTimeout(timer)
    }
    if (!response.ok) throw new HttpError(502, '接口列表返回 ' + response.status, 'upstream')

    const text = await readTextLimited(response, MAX_UPSTREAM_BYTES)
    let rows
    try {
      rows = JSON.parse(text.replace(/^\uFEFF/, '').trim())
    } catch {
      throw new HttpError(502, '接口列表格式异常', 'bad_payload')
    }
    if (!Array.isArray(rows)) throw new HttpError(502, '接口列表格式异常', 'bad_payload')

    const seen = new Set()
    const presets = []
    for (const row of rows) {
      if (!row || row.category !== 'api') continue
      let target = ''
      try {
        target = normalizeRemoteUrl(row.url)
      } catch {
        target = ''
      }
      if (!target || seen.has(target)) continue
      seen.add(target)
      presets.push({
        name: cleanText(stripTags(String(row.name || '')), 24) || new URL(target).hostname,
        url: target,
        status: row.status === 'ok' ? 'ok' : 'unknown'
      })
      if (presets.length >= 80) break
    }
    presets.sort((a, b) => (a.status === b.status ? 0 : a.status === 'ok' ? -1 : 1))
    return { presets }
  }, ctx, result => Array.isArray(result.presets) && result.presets.length > 0)

  return json({ ok: true, ...value }, 200, request, env, { 'Cache-Control': 'public, max-age=600' })
}

async function handleSearch(request, env, ctx, url) {
  const source = resolveSource(url, env)
  const keyword = cleanText(url.searchParams.get('wd'), 60)
  if (!keyword) throw new HttpError(400, '请输入搜索关键词')
  const page = clampInt(url.searchParams.get('page'), 1, 1, 20)

  const cacheKey = `search/${cacheKeyOf(source, { wd: keyword, page })}`
  const { value, cached } = await cachedJson(cacheKey, CACHE_SEARCH_TTL, async () => {
    const primary = await fetchMac(source, { ac: 'detail', wd: keyword, pg: page }, TIMEOUT_SEARCH_MS)
    let items = collectSearchItems(primary)
    let total = Number(primary.total) || items.length
    let fallbackQuery = ''

    // 片名里带年份/季数/清晰度时，采集站经常连一条都匹配不到。只在首页结果为空时
    // 退回主标题再搜一次；扩展搜索失败就保留原来的空结果，不影响正常响应。
    if (!items.length && page === 1) {
      const guess = fallbackQueryOf(keyword)
      if (guess) {
        try {
          const secondary = await fetchMac(source, { ac: 'detail', wd: guess, pg: 1 }, TIMEOUT_SEARCH_MS)
          const fallbackItems = collectSearchItems(secondary)
          if (fallbackItems.length) {
            items = fallbackItems
            total = Number(secondary.total) || fallbackItems.length
            fallbackQuery = guess
          }
        } catch {
          // 扩展搜索只是兜底，失败时不影响主结果
        }
      }
    }

    return {
      source: { id: source.id, name: source.name },
      keyword,
      page,
      total,
      items,
      ...(fallbackQuery ? { fallbackQuery } : {})
    }
  }, ctx, value => value.items.length > 0)

  return json({ ok: true, ...value, cached }, 200, request, env)
}

function collectSearchItems(raw) {
  const list = Array.isArray(raw && raw.list) ? raw.list : []
  const seen = new Set()
  const items = []
  for (const rawItem of list.slice(0, 40)) {
    const item = normalizeListItem(rawItem)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    items.push(item)
  }
  return items
}

async function handleDetail(request, env, ctx, url) {
  const source = resolveSource(url, env)
  const id = cleanText(url.searchParams.get('id'), 40)
  if (!id) throw new HttpError(400, '缺少影片 ID')

  const cacheKey = `detail/${cacheKeyOf(source, { id })}`
  const { value, cached } = await cachedJson(cacheKey, CACHE_DETAIL_TTL, async () => {
    const raw = await fetchMac(source, { ac: 'detail', ids: id }, TIMEOUT_DETAIL_MS)
    const list = Array.isArray(raw.list) ? raw.list : []
    const first = list.find(item => item && String(item.vod_id) === String(id)) || list[0]
    const item = normalizeListItem(first)
    if (!item) throw new HttpError(404, '没有找到这部影片', 'not_found')
    return {
      source: { id: source.id, name: source.name },
      item,
      lines: parsePlayGroups(first)
    }
  }, ctx)

  return json({ ok: true, ...value, cached }, 200, request, env)
}

async function handleDiscover(request, env, ctx) {
  const provider = env && (env.TMDB_TOKEN || env.TMDB_API_KEY) ? 'tmdb' : 'douban'
  const { value, cached } = await cachedJson(`discover/v${DISCOVER_VERSION}-${provider}`, CACHE_DISCOVER_TTL, () => loadDiscover(env), ctx, data => data.sections.length > 0)
  return json({ ok: true, ...value, cached }, 200, request, env, {
    'Cache-Control': 'public, max-age=600'
  })
}

async function handleBoard(request, env, ctx, url) {
  const boardId = cleanText(url.searchParams.get('board'), 40)
  if (!boardId) throw new HttpError(400, '缺少榜单参数')

  const page = clampInt(url.searchParams.get('page'), 1, 1, 50)
  const size = clampInt(url.searchParams.get('size'), 60, 12, 60)
  const provider = env && (env.TMDB_TOKEN || env.TMDB_API_KEY) ? 'tmdb' : 'douban'

  let result
  try {
    result = await cachedJson(
      `board/v${DISCOVER_VERSION}-${provider}/${boardId}/${page}-${size}`,
      CACHE_DISCOVER_TTL,
      () => loadBoard(env, boardId, { page, size }),
      ctx,
      data => data && Array.isArray(data.items) && data.items.length > 0
    )
  } catch {
    throw new HttpError(502, '榜单暂时取不到')
  }

  const { value, cached } = result
  if (!value) throw new HttpError(404, '榜单不存在')
  return json({ ok: true, ...value, cached }, 200, request, env, {
    'Cache-Control': 'public, max-age=600'
  })
}

async function handlePing(request, env, url) {
  const source = resolveSource(url, env)
  const started = Date.now()
  try {
    const raw = await fetchMac(source, { ac: 'detail', wd: '测试', pg: 1 }, 6000)
    const list = Array.isArray(raw.list) ? raw.list : []
    return json({
      ok: true,
      ms: Date.now() - started,
      count: list.length
    }, 200, request, env, corsHeaders(request, env))
  } catch (error) {
    return json({
      ok: false,
      ms: Date.now() - started,
      error: error && error.message ? error.message : '连接失败'
    }, 200, request, env, corsHeaders(request, env))
  }
}

async function handleProbe(request, env, ctx, url) {
  const target = normalizeRemoteUrl(url.searchParams.get('u') || '')
  if (!target) throw new HttpError(400, '地址无效')
  // 部分 CDN 校验 Referer，带上源站来源探测结果才更接近浏览器里的真实情况
  const referer = resolveSourceReferer(url.searchParams.get('r'))

  const looksMedia = /\.(?:m3u8|mp4|webm|flv|mkv|m4v)(?:$|[?#])/i.test(target) ||
    /[?&](?:type|format)=m3u8/i.test(target)
  if (!looksMedia) throw new HttpError(400, '只支持视频地址探测')

  const { value } = await cachedJson('probe/' + cacheKeyOf(target, { referer }), CACHE_PROBE_TTL, async () => {
    const started = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    let reachable = false
    let status = 0
    let error = ''
    try {
      const response = await fetch(target, {
        headers: {
          'User-Agent': UA,
          'Accept': '*/*',
          'Range': 'bytes=0-1023',
          ...(referer ? { 'Referer': referer } : {})
        },
        redirect: 'follow',
        signal: controller.signal
      })
      assertPublicUrl(response.url || target)
      status = response.status
      reachable = response.ok
      if (!reachable) error = 'HTTP ' + status
      try { await response.body?.cancel() } catch {}
    } catch (err) {
      if (err instanceof HttpError) throw err
      error = err && err.name === 'AbortError' ? '超时' : '连接失败'
    } finally {
      clearTimeout(timer)
    }
    return { reachable, status, ms: Date.now() - started, error }
  }, ctx, value => value.reachable)

  return json({ ok: true, ...value }, 200, request, env)
}

// m3u8 清单代理：只取几 KB 的播放清单，把相对地址改写成源站绝对地址，
// 分片依然直连源站，不把 Worker 当视频 CDN。
async function handleManifest(request, env, ctx, url) {
  const target = normalizeRemoteUrl(url.searchParams.get('u') || '')
  if (!target) throw new HttpError(400, '播放清单地址无效')
  if (!looksPlaylistUrl(target)) throw new HttpError(400, '只支持 m3u8 播放清单')

  const referer = resolveSourceReferer(url.searchParams.get('r'))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MANIFEST_MS)
  let response
  try {
    response = await fetch(target, {
      headers: {
        'User-Agent': UA,
        'Accept': '*/*',
        ...(referer ? { 'Referer': referer } : {})
      },
      redirect: 'follow',
      signal: controller.signal
    })
  } catch (error) {
    if (error && error.name === 'AbortError') throw new HttpError(504, '播放清单响应超时', 'timeout')
    throw new HttpError(502, '无法连接播放清单', 'network')
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw new HttpError(502, '播放清单返回 ' + response.status, 'upstream')

  const finalUrl = response.url || target
  assertPublicUrl(finalUrl)

  const text = await readTextLimited(response, MAX_MANIFEST_BYTES)
  if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) {
    throw new HttpError(415, '该地址不是 m3u8 播放清单', 'not_playlist')
  }

  return new Response(rewriteManifest(text, finalUrl, url.searchParams.get('r')), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env)
    }
  })
}

// 相对地址按清单最终地址解析；分片/密钥指回源站，子清单继续走代理，
// 这样才能把源站 Referer 一并带到嵌套清单上。
function rewriteManifest(text, baseUrl, sourceId) {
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

function manifestProxyPath(target, sourceId) {
  const params = new URLSearchParams({ u: target })
  if (sourceId) params.set('r', sourceId)
  return '/api/m3u8?' + params.toString()
}

function looksPlaylistUrl(raw) {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const path = parsed.pathname.toLowerCase()
    return path.endsWith('.m3u8') || /[?&](?:type|format)=m3u8/i.test(parsed.search)
  } catch {
    return false
  }
}

async function handleImage(request, env, ctx, url) {
  const raw = url.searchParams.get('u') || ''
  const target = normalizeRemoteUrl(raw)
  if (!target) throw new HttpError(400, '图片地址无效')

  const referer = resolveSourceReferer(url.searchParams.get('r')) || defaultImageReferer(target)
  const cacheKey = 'https://cache.tvhub.internal/' + CACHE_SCHEMA + '/img/' + cacheKeyOf(target, { referer })
  const cache = getCache()

  if (cache) {
    const hit = await cache.match(cacheKey)
    if (hit) {
      const type = normalizeImageType(hit.headers.get('content-type'), target)
      // 旧缓存里可能存过 SVG，类型不合法就当没命中，重新回源（回源会直接 415）
      if (type) {
        const headers = new Headers(hit.headers)
        headers.set('Content-Type', type)
        headers.set('Cache-Control', `public, max-age=${CACHE_IMG_TTL}, immutable`)
        headers.set('X-Content-Type-Options', 'nosniff')
        headers.set('Content-Security-Policy', IMAGE_CSP)
        for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value)
        return new Response(hit.body, { status: 200, headers })
      }
    }
  }

  const response = await fetchImage(target, referer)
  if (cache && ctx.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}))
  }
  return response
}

function defaultImageReferer(target) {
  try {
    const host = new URL(target).hostname.toLowerCase()
    // 豆瓣图床校验 Referer，缺了会返回 418
    if (host === 'doubanio.com' || host.endsWith('.doubanio.com')) return 'https://movie.douban.com/'
  } catch {
    return ''
  }
  return ''
}

async function fetchImage(target, referer) {
  const tryFetch = async (withReferer) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_IMG_MS)
    try {
      return await fetch(target, {
        headers: {
          'User-Agent': UA,
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          ...(withReferer && referer ? { 'Referer': referer } : {})
        },
        redirect: 'follow',
        signal: controller.signal
      })
    } finally {
      clearTimeout(timer)
    }
  }

  let response
  try {
    response = await tryFetch(true)
    if (!response.ok) response = await tryFetch(false)
  } catch {
    throw new HttpError(504, '图片加载超时')
  }

  if (!response.ok) throw new HttpError(502, '图片源返回 ' + response.status)

  const finalUrl = response.url || target
  assertPublicUrl(finalUrl)

  const contentType = normalizeImageType(response.headers.get('content-type'), finalUrl)
  if (!contentType) throw new HttpError(415, '该地址不是支持的图片格式')

  const body = await readBytesLimited(response, MAX_IMAGE_BYTES)
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': `public, max-age=${CACHE_IMG_TTL}, immutable`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': IMAGE_CSP
    }
  })
}

// 只认位图 MIME；octet-stream 时按扩展名兜底，SVG 一律不通过。
function normalizeImageType(raw, url) {
  const type = String(raw || '').split(';')[0].trim().toLowerCase()
  if (IMAGE_TYPES.has(type)) return type
  if (type !== 'application/octet-stream') return ''
  const match = /\.(jpe?g|png|webp|gif|avif|bmp)(?:$|[?#])/i.exec(String(url || ''))
  return match ? IMAGE_TYPE_BY_EXT[match[1].toLowerCase()] : ''
}

function resolveSource(url, env) {
  const id = cleanText(url.searchParams.get('source'), 40)
  if (id) {
    const source = SOURCES.find(item => item.id === id)
    if (!source) throw new HttpError(404, '片源不存在')
    return source
  }

  const raw = url.searchParams.get('url') || ''
  if (!raw) throw new HttpError(400, '缺少片源参数')

  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new HttpError(400, '片源地址无效')
  }
  assertPublicUrl(parsed.toString())

  const allowed = String((env && env.ALLOWED_SOURCE_HOSTS) || '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean)
  if (allowed.length) {
    const host = parsed.hostname.toLowerCase()
    const pass = allowed.some(item => host === item || host.endsWith('.' + item))
    if (!pass) throw new HttpError(403, '该域名不在允许列表中')
  }

  if (!looksLikeMacCms(parsed)) {
    throw new HttpError(400, '仅支持苹果 CMS V10 采集接口地址')
  }

  return { id: 'custom', name: '自定义片源', url: parsed.toString(), priority: 99 }
}

function looksLikeMacCms(url) {
  const path = url.pathname.toLowerCase()
  return path.endsWith('.php') || path.endsWith('/') || /(?:api|vod|provide)/.test(path)
}

async function fetchMac(source, params, timeoutMs) {
  const target = new URL(source.url)
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, String(value))
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    response = await fetch(target.toString(), {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
        'Referer': target.origin + '/'
      },
      redirect: 'follow',
      signal: controller.signal,
      cf: { cacheTtl: 180, cacheEverything: true }
    })
  } catch (error) {
    if (error && error.name === 'AbortError') throw new HttpError(504, '片源响应超时', 'timeout')
    throw new HttpError(502, '无法连接片源', 'network')
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw new HttpError(502, '片源返回 ' + response.status, 'upstream')

  const text = await readTextLimited(response, MAX_UPSTREAM_BYTES)
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new HttpError(502, '片源数据格式异常', 'bad_payload')
  }
  if (!data || typeof data !== 'object') throw new HttpError(502, '片源数据格式异常', 'bad_payload')
  return data
}

// 采集站偶尔把两个片名用 $ 拼在一起（如「A$B」），展示时只取第一个；
// 同时清掉标题尾部残留的 $ / # 分隔符，避免脏数据直接上屏。
function cleanTitle(raw) {
  let text = stripTags(cleanText(raw, 160))
  const cut = text.indexOf('$')
  if (cut > 0) text = text.slice(0, cut)
  return text.replace(/[\s$#]+$/, '').trim()
}

function normalizeListItem(raw) {
  if (!raw || typeof raw !== 'object') return null

  const id = cleanText(raw.vod_id != null ? raw.vod_id : raw.id, 40)
  const name = cleanTitle(raw.vod_name != null ? raw.vod_name : raw.name)
  if (!id || !name) return null

  const fromNames = String(raw.vod_play_from || '').split('$$$').filter(Boolean)
  const urlGroups = String(raw.vod_play_url || '').split('$$$').filter(Boolean)
  let episodeCount = 0
  for (const group of urlGroups) {
    episodeCount += group.split('#').filter(Boolean).length
  }

  let year = cleanText(raw.vod_year, 8)
  if (!/^\d{4}$/.test(year)) year = ''

  return {
    id,
    name,
    pic: normalizeRemoteUrl(raw.vod_pic) || '',
    year,
    area: stripTags(cleanText(raw.vod_area, 24)),
    type: stripTags(cleanText(raw.type_name != null ? raw.type_name : raw.vod_class, 40)),
    remarks: stripTags(cleanText(raw.vod_remarks, 60)),
    score: Number(raw.vod_score) || 0,
    lines: fromNames.length || urlGroups.length,
    episodes: episodeCount
  }
}

function parsePlayGroups(raw) {
  if (!raw || typeof raw !== 'object') return []

  const fromNames = String(raw.vod_play_from || '').split('$$$')
  const urlGroups = String(raw.vod_play_url || '').split('$$$')
  const groups = []

  urlGroups.forEach((chunk, index) => {
    if (!chunk) return
    const episodes = []
    chunk.split('#').forEach((segment, episodeIndex) => {
      const separator = segment.indexOf('$')
      let name = separator >= 0 ? segment.slice(0, separator) : ''
      let link = separator >= 0 ? segment.slice(separator + 1) : ''
      name = stripTags(cleanText(name, 60)) || '第' + (episodeIndex + 1) + '集'
      link = normalizePlayUrl(link)
      if (link) episodes.push({ name, url: link })
    })
    if (!episodes.length) return
    groups.push({
      name: cleanText(fromNames[index], 40) || '线路' + (index + 1),
      episodes
    })
  })

  return groups
}

function normalizePlayUrl(raw) {
  let value = String(raw || '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = 'https:' + value
  if (!/^https?:\/\//i.test(value)) return ''
  return value.slice(0, 1000)
}

function normalizeRemoteUrl(raw) {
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

function assertPublicUrl(raw) {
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

function isPrivateIpv4(host) {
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

function isPrivateIpv6(host) {
  const value = host.toLowerCase()
  if (!value.includes(':')) return false
  if (value === '::1' || value === '::') return true
  if (value.startsWith('fc') || value.startsWith('fd')) return true
  if (value.startsWith('fe80')) return true
  return false
}

function resolveSourceReferer(sourceId) {
  if (!sourceId) return ''
  if (sourceId === 'douban') return 'https://movie.douban.com/'
  const source = SOURCES.find(item => item.id === sourceId)
  if (!source) return ''
  try {
    return new URL(source.url).origin + '/'
  } catch {
    return ''
  }
}

async function readTextLimited(response, maxBytes) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HttpError(413, '片源返回内容过大', 'too_large')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return text
  } finally {
    reader.releaseLock?.()
  }
}

async function readBytesLimited(response, maxBytes) {
  if (!response.body) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HttpError(413, '图片过大')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock?.()
  }
  const buffer = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    buffer.set(chunk, offset)
    offset += chunk.byteLength
  }
  return buffer
}

function getCache() {
  try {
    return typeof caches !== 'undefined' && caches.default ? caches.default : null
  } catch {
    return null
  }
}

async function cachedJson(key, ttl, loader, ctx, shouldCache) {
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

  const value = await loader()
  if (cache && (!shouldCache || shouldCache(value))) {
    const response = new Response(JSON.stringify(value), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + ttl
      }
    })
    const put = cache.put(cacheKey, response).catch(() => {})
    if (ctx && ctx.waitUntil) ctx.waitUntil(put)
    else await put
  }
  return { value, cached: false }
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

function cacheKeyOf(source, params) {
  const sourcePart = typeof source === 'string' ? source : (source && source.url) || ''
  const raw = JSON.stringify([sourcePart, params])
  return raw.length.toString(36) + '-' + hashKey(raw)
}

function clampInt(value, fallback, min, max) {
  const number = Number.parseInt(value, 10)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

// 口令比较不做长度短路，避免通过响应时间猜出正确前缀。
function safeEqual(left, right) {
  const a = String(left || '')
  const b = String(right || '')
  const max = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let index = 0; index < max; index += 1) {
    const x = index < a.length ? a.charCodeAt(index) : 0
    const y = index < b.length ? b.charCodeAt(index) : 0
    diff |= x ^ y
  }
  return diff === 0
}

function cleanText(value, maxLength) {
  if (value == null) return ''
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function stripTags(value) {
  return String(value || '').replace(/<[^>]*>/g, '').trim()
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin')
  if (!origin) return {}
  const self = new URL(request.url).origin
  const allowed = String((env && env.ALLOWED_ORIGIN) || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (origin !== self && !allowed.includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  }
}

function json(data, status, request, env, extraHeaders) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(request ? corsHeaders(request, env) : {}),
    ...(extraHeaders || {})
  }
  return new Response(JSON.stringify(data), { status: status || 200, headers })
}
