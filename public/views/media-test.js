// 浏览器内真实试播：hls.js 拉清单和首个分片，能过才算这条线路可用。
// 服务端 /api/probe 只看 HTTP 状态，测不出分片失效、跨域和清单内容问题。
import { state } from '../lib/store.js'
import { mediaKind, proxyManifestUrl, hlsErrorText } from '../lib/media.js'
import { loadHls } from '../lib/hls.js'

export { stopMediaTests, registerMediaTest, probeMedia }

const activeMediaTests = new Set()

function stopMediaTests() {
  state.testToken += 1
  state.manualLineTest = false
  state.testing.clear()
  for (const stop of Array.from(activeMediaTests)) {
    try { stop() } catch {}
  }
  activeMediaTests.clear()
}

function registerMediaTest(stop) {
  activeMediaTests.add(stop)
  return () => activeMediaTests.delete(stop)
}

async function probeMedia(url, token, sourceId) {
  if (mediaKind(url) === 'mp4') return testNativeVideo(url, token)
  const Hls = await loadHls().catch(() => null)
  if (token !== state.testToken) throw new Error('已取消')
  if (Hls && Hls.isSupported()) return testHlsPlayback(Hls, url, token, sourceId)
  return testNativeVideo(proxyManifestUrl(url, sourceId), token)
}

function makeTestVideo() {
  const video = document.createElement('video')
  video.muted = true
  video.setAttribute('muted', '')
  video.setAttribute('playsinline', '')
  video.preload = 'metadata'
  video.setAttribute('aria-hidden', 'true')
  video.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
  document.body.appendChild(video)
  return video
}

function testHlsPlayback(Hls, url, token, sourceId) {
  return new Promise((resolve, reject) => {
    const video = makeTestVideo()
    const started = performance.now()
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      manifestLoadingTimeOut: 7000,
      manifestLoadingMaxRetry: 0,
      levelLoadingTimeOut: 7000,
      levelLoadingMaxRetry: 0,
      fragLoadingTimeOut: 8000,
      fragLoadingMaxRetry: 0,
      maxBufferLength: 4,
      maxMaxBufferLength: 8
    })
    let settled = false
    const timer = setTimeout(() => finish(new Error('试播超时')), 9000)
    const unregister = registerMediaTest(() => finish(new Error('已取消')))
    const finish = (error, data) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { hls.destroy() } catch {}
      try { video.removeAttribute('src'); video.load() } catch {}
      video.remove()
      unregister()
      if (error) reject(error)
      else resolve(data)
    }
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data || !data.fatal) return
      finish(new Error(hlsErrorText(data.details)))
    })
    hls.on(Hls.Events.FRAG_LOADED, () => {
      const height = video.videoHeight ||
        (hls.levels && hls.levels[0] && hls.levels[0].height) || 0
      finish(null, { ms: performance.now() - started, height })
    })
    hls.once(Hls.Events.MANIFEST_PARSED, () => {
      if (settled) return
      video.play().catch(() => {})
    })
    hls.loadSource(proxyManifestUrl(url, sourceId))
    hls.attachMedia(video)
  })
}

function testNativeVideo(src, token) {
  return new Promise((resolve, reject) => {
    const video = makeTestVideo()
    const started = performance.now()
    let settled = false
    const timer = setTimeout(() => finish(new Error('试播超时')), 8000)
    const unregister = registerMediaTest(() => finish(new Error('已取消')))
    const finish = (error, data) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { video.removeAttribute('src'); video.load() } catch {}
      video.remove()
      unregister()
      if (error) reject(error)
      else resolve(data)
    }
    video.addEventListener('loadedmetadata', () => {
      finish(null, { ms: performance.now() - started, height: video.videoHeight || 0 })
    }, { once: true })
    video.addEventListener('error', () => finish(new Error('无法加载')), { once: true })
    video.src = src
    video.load()
    video.play().catch(() => {})
  })
}
