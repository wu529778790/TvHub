// hls.js 的按需加载与预热：详情页只 preload，线路确定后再 idle 预热。
export { preloadHls, warmHls, loadHls }

let hlsPromise = null
let hlsWarmed = false
let hlsPreloaded = false

// 详情页大概率要点播放：先只发 preload，让浏览器按优先级下载，真正用到时已就绪。
function preloadHls() {
  if (hlsPreloaded) return
  hlsPreloaded = true
  const link = document.createElement('link')
  link.rel = 'preload'
  link.as = 'script'
  link.href = '/vendor/hls.light.min.js'
  document.head.append(link)
}

// hls.light 有 300 多 KB，等用户点播放才下载会把点击延迟拖长；
// 线路确定后趁空闲预热，真正播放时直接命中缓存。
function warmHls() {
  if (hlsWarmed || window.Hls) return
  const video = document.getElementById('mediaVideo')
  // 只有不支持 MSE 的浏览器（iOS Safari）才必须走原生 HLS；桌面 Chrome 会谎报 canPlayType
  if (video && video.canPlayType('application/vnd.apple.mpegurl') && !window.MediaSource) {
    hlsWarmed = true
    return
  }
  hlsWarmed = true
  const run = () => {
    loadHls().catch(() => {
      hlsWarmed = false
    })
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2500 })
  else setTimeout(run, 800)
}

function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls)
  if (hlsPromise) return hlsPromise

  hlsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = '/vendor/hls.light.min.js'

    const timer = setTimeout(() => {
      cleanup()
      reject(new Error('HLS 加载超时'))
    }, 9000)

    const cleanup = () => {
      clearTimeout(timer)
      if (!window.Hls) script.remove()
    }

    script.onload = () => {
      clearTimeout(timer)
      if (window.Hls) resolve(window.Hls)
      else reject(new Error('HLS 不可用'))
    }
    script.onerror = () => {
      cleanup()
      reject(new Error('HLS 加载失败'))
    }
    document.head.append(script)
  }).catch(error => {
    hlsPromise = null
    throw error
  })

  return hlsPromise
}
