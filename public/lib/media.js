// 媒体地址与线路展示的纯计算：类型判断、代理清单、测速文案、时间格式。
import { state } from './store.js'

export {
  mediaKind,
  proxyManifestUrl,
  isInsecureLine,
  lineScore,
  lineTest,
  lineTestRank,
  resumeStubIndex,
  lineTestTargets,
  lineTag,
  lineQualityLabel,
  lineCaption,
  lineTestState,
  qualityLabelOf,
  hlsErrorText,
  formatClock,
  shortSourceName
}

function shortSourceName(name) {
  return String(name || '线路').replace(/资源$/, '') || '线路'
}

function mediaKind(url) {
  const value = String(url || '')
  const path = value.split(/[?#]/)[0].toLowerCase()
  if (/\.m3u8$/i.test(path) || /[?&](?:type|format)=m3u8/i.test(value)) return 'm3u8'
  if (/\.(?:mp4|webm|m4v|ogv|mov)$/i.test(path)) return 'mp4'
  return 'frame'
}

// 续播先插的单集线路只是占位：真实线路回来后按地址优先、线路名兜底找到它并原位替换。
function resumeStubIndex(lines, incoming) {
  const urls = new Set((incoming.episodes || []).map(item => item && item.url).filter(Boolean))
  const byUrl = lines.findIndex(line => line.stub && (line.episodes || []).some(item => item && urls.has(item.url)))
  if (byUrl >= 0) return byUrl
  return lines.findIndex(line => line.stub && line.sourceId === incoming.sourceId && line.lineName === incoming.lineName)
}

// 自动试播只覆盖前几条、每个片源一条；手动测速要覆盖全部可试线路。
function lineTestTargets(lines, options = {}) {
  const active = lines[options.activeIndex]
  const tested = options.tested || {}
  const testing = options.testing || new Set()
  const limit = options.manual ? lines.length : (options.autoLimit || 8)
  const candidates = lines.slice(0, limit)
  if (active) candidates.unshift(active)

  const seen = new Set()
  const usedSources = new Set()
  const targets = []
  for (const line of candidates) {
    const url = line.episodes && line.episodes[0] && line.episodes[0].url
    if (!url || seen.has(url)) continue
    seen.add(url)
    if (mediaKind(url) === 'frame') continue
    if (Object.prototype.hasOwnProperty.call(tested, url) || testing.has(url)) continue
    if (!options.manual && line !== active && usedSources.has(line.sourceId)) continue
    usedSources.add(line.sourceId)
    targets.push({ line, url, sourceId: line.sourceId })
    if (targets.length >= limit) break
  }
  return targets
}

// 清单走同源代理补 Referer/跨域，分片地址会被改写成源站绝对地址后直连
function proxyManifestUrl(url, sourceId) {
  if (mediaKind(url) !== 'm3u8') return url
  const line = state.lines[state.lineIndex]
  const source = sourceId || (line && line.sourceId)
  const params = new URLSearchParams({ u: url })
  if (source) params.set('r', source)
  return location.origin + '/api/m3u8?' + params.toString()
}

function isInsecureLine(line) {
  if (location.protocol !== 'https:') return false
  const url = String((line.episodes[0] && line.episodes[0].url) || '')
  return mediaKind(url) !== 'frame' && /^http:/i.test(url)
}

function lineScore(line) {
  const url = String((line.episodes[0] && line.episodes[0].url) || '')
  const kind = mediaKind(url)
  let score = 0
  if (/^https:/i.test(url)) score += 4
  if (kind === 'm3u8') score += 6
  else if (kind === 'mp4') score += 5
  score += Math.min(line.episodes.length, 100) / 100
  score += (100 - Math.min(line.priority || 99, 99)) / 100
  // HTTPS 页面里 hls.js 拉 http 清单会被浏览器直接拦截，别让这类线路排在 https 网页线路前面
  if (isInsecureLine(line)) score -= 12
  return score
}

function lineTest(line) {
  const url = line.episodes[0] && line.episodes[0].url
  if (!url) return undefined
  return Object.prototype.hasOwnProperty.call(state.tests, url) ? state.tests[url] : undefined
}

// 试播通过的排前面，失败的最后；同档按首片加载时间排
function lineTestRank(line) {
  const test = lineTest(line)
  if (!test) return 50000
  if (!test.ok) return 0
  return 100000 - Math.min(test.ms, 30000)
}

function qualityLabelOf(height) {
  const value = Number(height) || 0
  if (value >= 2160) return '4K'
  if (value >= 1440) return '2K'
  if (value >= 1080) return '1080p'
  if (value >= 720) return '720p'
  if (value >= 480) return '480p'
  return ''
}

function lineTestState(line) {
  const url = line.episodes[0] && line.episodes[0].url
  // 网页线路是 iframe，没法在本地试播，也不该显示成失败
  if (mediaKind(url) === 'frame') return { text: '网页', tone: '' }
  if (url && state.testing.has(url)) return { text: '试播中…', tone: 'busy' }
  const test = lineTest(line)
  if (!test) return { text: '未测速', tone: '' }
  if (!test.ok) return { text: test.reason || '无法播放', tone: 'bad' }
  const quality = qualityLabelOf(test.height)
  const text = (quality ? quality + ' · ' : '') + test.ms + 'ms'
  return { text, tone: test.ms < 1200 ? 'ok' : test.ms < 3000 ? 'warn' : 'bad' }
}

function lineQualityLabel(name) {
  const value = String(name || '').toLowerCase()
  if (value.includes('m3u8')) return 'm3u8'
  if (value.includes('mp4')) return 'mp4'
  if (value.includes('yun')) return '网页'
  return '线路'
}

// 同一个片源可能吐出好几条线路（例如爱蛋的 wjm3u8 / kcm3u8 / 1080zyk），
// 只显示片源名会全部撞成「爱蛋」，把线路自己的名字也带上才分得清。
function lineTag(line) {
  const name = String((line && line.lineName) || '').trim()
  if (!name) return ''
  if (/^线路\d*$/.test(name)) return ''
  if (/^(?:yun|youku|qq|iqiyi|mgtv)$/i.test(name)) return '网页'
  if (name === String(line.sourceName || '') || shortSourceName(name) === shortSourceName(line.sourceName)) return ''
  return name.slice(0, 12)
}

function lineCaption(line) {
  return lineTag(line) || lineQualityLabel(line && line.lineName)
}

function hlsErrorText(details) {
  const value = String(details || '')
  if (/manifestParsing|levelParsing/i.test(value)) return '清单格式异常'
  if (/manifestLoad/i.test(value)) return '清单加载失败'
  if (/levelLoad/i.test(value)) return '子清单加载失败'
  if (/keyLoad/i.test(value)) return '密钥加载失败'
  if (/fragLoad|fragParsing/i.test(value)) return '分片加载失败'
  if (/bufferAppend|buffer/i.test(value)) return '解码失败'
  return '无法播放'
}

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const head = hours ? `${hours}:${String(minutes).padStart(2, '0')}` : String(minutes)
  return `${head}:${String(rest).padStart(2, '0')}`
}
