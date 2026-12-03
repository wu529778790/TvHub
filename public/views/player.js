// 播放器：起播、换源、选集、进度与片头片尾。
import { state, persistWatch, persistSkip, findWatch } from '../lib/store.js'
import { showToast } from '../lib/ui.js'
import { esc, escAttr, episodeNumber, isRecord } from '../lib/text.js'
import { groupKey } from '../lib/group.js'
import { mediaKind, proxyManifestUrl, lineTest, isInsecureLine, lineCaption, shortSourceName, formatClock } from '../lib/media.js'
import { loadHls } from '../lib/hls.js'
import { renderAltSources, updateOverlayLabel, playbackStarted, updatePlayerStage } from './line-panel.js'
import { stopMediaTests } from './media-test.js'

export {
  renderEpisodes,
  mappedEpisodeIndex,
  selectLine,
  playInitial,
  playEpisode,
  nextEpisode,
  prevEpisode,
  failover,
  onTimeUpdate,
  markProgressDone,
  flushProgress,
  stopPlayer,
  renderSkipPanel,
  setSkipPoint,
  setMessage,
  hideLoading
}

function renderEpisodes() {
  const grid = document.getElementById('episodeGrid')
  const meta = document.getElementById('epMeta')
  const line = state.lines[state.lineIndex]
  if (!grid || !line) return

  const indices = line.episodes.map((_, index) => index)
  if (state.episodeOrder === 'desc') indices.reverse()

  grid.innerHTML = indices.map(index => {
    const episode = line.episodes[index]
    const number = episodeNumber(episode.name)
    const short = number != null ? String(number).padStart(2, '0') : episode.name
    const active = index === state.episodeIndex
    return `<button type="button" class="ep-btn${active ? ' active' : ''}" data-ep="${index}"${active ? ' aria-current="true"' : ''} title="${escAttr(episode.name)}">${esc(short)}</button>`
  }).join('')

  grid.querySelectorAll('[data-ep]').forEach(button => {
    button.addEventListener('click', () => {
      state.linePicked = true
      playEpisode(state.lineIndex, Number(button.dataset.ep), { scroll: true })
    })
  })

  if (meta) meta.textContent = `${shortSourceName(line.sourceName)} · ${lineCaption(line)} · 共 ${line.episodes.length} 集`

  const active = grid.querySelector('.ep-btn.active')
  if (active) {
    // 只滚动选集容器，不用 scrollIntoView：后者会把整页一起带到选集区，
    // 导致从搜索/榜单进详情时看不到标题和海报。
    const gridRect = grid.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    if (activeRect.top < gridRect.top) grid.scrollTop -= gridRect.top - activeRect.top + 8
    else if (activeRect.bottom > gridRect.bottom) grid.scrollTop += activeRect.bottom - gridRect.bottom + 8
  }
}

function mappedEpisodeIndex(index) {
  const line = state.lines[index]
  if (!line) return 0
  const currentLine = state.lines[state.lineIndex]
  const currentEpisode = currentLine && currentLine.episodes[state.episodeIndex]
  const number = episodeNumber(currentEpisode && currentEpisode.name)
  let episodeIndex = number != null
    ? line.episodes.findIndex(episode => episodeNumber(episode.name) === number)
    : state.episodeIndex
  if (episodeIndex < 0) episodeIndex = Math.min(state.episodeIndex, line.episodes.length - 1)
  return Math.max(0, episodeIndex)
}

// 手动点线路或片源圆点：立刻播放，别再只改选中态。

function selectLine(index) {
  if (!state.lines[index]) return
  const wasPlaying = state.player.playing
  const overlay = document.getElementById('playerOverlay')
  const shouldPlay = wasPlaying || (overlay && overlay.classList.contains('is-hidden'))

  state.resumePending = false
  state.lineIndex = index
  state.episodeIndex = mappedEpisodeIndex(index)

  renderEpisodes()
  renderAltSources(state.group)

  if (shouldPlay) {
    playEpisode(index, state.episodeIndex)
  } else {
    updateOverlayLabel()
  }
}

function playInitial(options = {}) {
  if (!state.lines.length) {
    // 线路还没到就点了「开始播放」：记下意图，等第一条线路到了直接开播
    if (state.group) {
      state.playIntent = true
      updateOverlayLabel()
      showToast('线路一到就自动播放')
    }
    return
  }
  // 线路还在试播：别急着播没测过的线路（很可能就是死链），等这批结果出来自动播能用的那条
  if (!options.auto && !state.playIntent && state.lineTesting) {
    state.playIntent = true
    updateOverlayLabel()
    showToast('正在试播线路，测完自动播放最快的一条')
    return
  }
  // 用户亲自点的播放就别再自动换线路了；播放意图触发的自动起播还可以被测速结果优化
  if (!options.auto) state.linePicked = true
  const record = findWatch(state.group)
  if (record) {
    let lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId && line.lineName === record.lineName)
    if (lineIndex < 0) lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId)
    if (lineIndex >= 0) {
      const number = episodeNumber(record.episodeName)
      let episodeIndex = number != null ? state.lines[lineIndex].episodes.findIndex(episode => episodeNumber(episode.name) === number) : -1
      if (episodeIndex < 0) episodeIndex = Math.min(record.episodeIndex || 0, state.lines[lineIndex].episodes.length - 1)
      playEpisode(lineIndex, Math.max(0, episodeIndex), {
        resumeTime: record.time || 0,
        scroll: true
      })
      return
    }
  }
  playEpisode(state.lines[state.lineIndex] ? state.lineIndex : 0, 0, { scroll: true })
}

function playEpisode(lineIndex, episodeIndex, options = {}) {
  const line = state.lines[lineIndex]
  const episode = line && line.episodes[episodeIndex]
  if (!line || !episode) return

  state.lineIndex = lineIndex
  state.episodeIndex = episodeIndex
  state.resumePending = false
  state.playIntent = false
  state.autoPlayOnTest = false
  if (!options.keepTried) state.player.tried = new Set()
  state.player.playing = false
  state.player.outroDone = false
  state.player.kind = mediaKind(episode.url)

  renderEpisodes()
  renderAltSources(state.group)
  updateOverlayLabel()

  const overlay = document.getElementById('playerOverlay')
  if (overlay) overlay.classList.add('is-hidden')

  const rawLink = document.getElementById('rawLink')
  if (rawLink) {
    rawLink.href = episode.url
    rawLink.hidden = false
  }

  resetPlayerMedia()
  showLoading()
  setMessage('正在加载：' + episode.name)

  saveWatch(episode)

  if (options.scroll && state.player.kind !== 'frame') {
    document.getElementById('playerShell')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  if (state.player.kind === 'frame') {
    playFrame(episode.url, options)
  } else {
    playMedia(episode.url, options)
  }
}

function resetPlayerMedia() {
  state.player.token += 1
  clearTimeout(state.player.timer)
  if (state.player.hls) {
    try { state.player.hls.destroy() } catch {}
    state.player.hls = null
  }
  const video = document.getElementById('mediaVideo')
  if (video) {
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.hidden = true
  }
  const frame = document.getElementById('mediaFrame')
  if (frame) {
    frame.hidden = true
    frame.src = 'about:blank'
  }
  hideLoading()
}

async function playMedia(url, options) {
  const token = ++state.player.token
  const video = document.getElementById('mediaVideo')
  const frame = document.getElementById('mediaFrame')
  if (!video) return

  // 默认带声音；自动起播被浏览器拦下时由 startVideo 退回静音，并在用户下一次操作时恢复
  if (!options.auto) video.muted = false

  video.hidden = false
  if (frame) frame.hidden = true

  const resumeTime = Number(options.resumeTime) || 0
  const points = state.skip.auto !== false ? skipPointsFor(state.group) : null
  const intro = points && points.intro > 3 ? points.intro : 0
  const sourceUrl = proxyManifestUrl(url)
  const usingProxy = sourceUrl !== url
  const applyStartPoint = () => {
    if (!video.duration) return
    const canResume = resumeTime > 5 && resumeTime < video.duration - 8
    let target = canResume ? resumeTime : 0
    // 从头看，或续播点还落在片头里时，直接跳到片头结束
    if (intro > target && intro < video.duration - 20) target = intro
    if (target > 0) {
      try { video.currentTime = target } catch {}
    }
  }

  state.player.playing = true
  state.player.kind = state.player.kind || 'mp4'
  updatePlayerStage()

  // 只有 mp4 或不支持 MSE 的浏览器才走原生播放；桌面 Chrome 的 canPlayType 不可信
  const nativeOnly = !window.MediaSource && !!video.canPlayType('application/vnd.apple.mpegurl')
  if (state.player.kind === 'mp4' || nativeOnly) {
    video.src = sourceUrl
    video.addEventListener('loadedmetadata', applyStartPoint, { once: true })
    video.addEventListener('loadeddata', () => nudgePlaybackTimeout(token), { once: true })
    startVideo(video)
    armPlaybackTimeout(token)
    return
  }

  try {
    const Hls = await loadHls()
    if (token !== state.player.token) return
    if (!Hls || !Hls.isSupported()) throw new Error('HLS 不支持')

    // 死线路的清单经常是超时或 404：默认策略要重试四次，用户会盯着黑屏几十秒。
    // 这里收紧成「一次不成就换线路」，正常线路本来几百毫秒就能拿到清单。
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      manifestLoadingTimeOut: 8000,
      manifestLoadingMaxRetry: 0,
      levelLoadingTimeOut: 8000,
      levelLoadingMaxRetry: 1,
      fragLoadingTimeOut: 12000,
      fragLoadingMaxRetry: 1
    })
    state.player.hls = hls
    let retriedDirect = false
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data || !data.fatal || token !== state.player.token) return
      // 清单代理可能遇到不兼容的写法（加密 URI、变量替换等），清单层失败时先回退直连一次
      if (usingProxy && !retriedDirect && /^(?:manifest|level)(?:Load|Parsing)/i.test(String(data.details || ''))) {
        retriedDirect = true
        showToast('清单代理失败，改直连重试')
        hls.loadSource(url)
        return
      }
      failover('直链播放失败')
    })
    // 每次有进展就重新计时，慢但能播的线路不该被判死
    hls.on(Hls.Events.LEVEL_LOADED, () => nudgePlaybackTimeout(token))
    hls.on(Hls.Events.FRAG_LOADED, () => nudgePlaybackTimeout(token))
    hls.loadSource(sourceUrl)
    hls.attachMedia(video)
    hls.once(Hls.Events.MANIFEST_PARSED, () => {
      if (token !== state.player.token) return
      nudgePlaybackTimeout(token)
      video.addEventListener('loadedmetadata', applyStartPoint, { once: true })
      startVideo(video)
    })
    armPlaybackTimeout(token)
  } catch {
    if (token === state.player.token) failover('播放器加载失败')
  }
}

function playFrame(url, options) {
  const video = document.getElementById('mediaVideo')
  const frame = document.getElementById('mediaFrame')
  if (!frame) return

  const token = ++state.player.token
  if (video) video.hidden = true
  frame.hidden = false
  frame.src = url
  state.player.playing = true
  state.player.kind = 'frame'
  stopMediaTests()

  clearTimeout(state.player.timer)
  state.player.timer = setTimeout(() => {
    if (token === state.player.token) hideLoading()
  }, 1200)

  showLoading()
  updatePlayerStage()
  setMessage('网页线路，若画面空白或卡住，请换一条线路')
}

// 起播优先带声音。浏览器会拦带声音的自动播放：退一次静音先把画面放出来，
// 用户下一次点击/按键就把声音打开，而不是一直静音下去。
function startVideo(video) {
  const attempt = video.play()
  if (!attempt || typeof attempt.catch !== 'function') return
  attempt.catch(error => {
    const blocked = !!error && (error.name === 'NotAllowedError' || /autoplay|gesture|user/i.test(String(error.message || '')))
    if (!blocked || video.muted) {
      onPlayBlocked()
      return
    }
    video.muted = true
    video.play().catch(onPlayBlocked)
    showToast('浏览器拦截了带声音的自动播放，先静音播放；点一下页面即可恢复声音')
    unmuteOnFirstGesture(video)
  })
}

function unmuteOnFirstGesture(video) {
  const resume = () => {
    document.removeEventListener('pointerdown', resume, true)
    document.removeEventListener('keydown', resume, true)
    if (state.player.kind === 'frame') return
    video.muted = false
  }
  document.addEventListener('pointerdown', resume, true)
  document.addEventListener('keydown', resume, true)
}

// 浏览器（尤其 iOS 低电量模式）会拦截带声音的自动播放，这时退回「点一下播放」而不是让用户对着黑屏
function onPlayBlocked() {
  if (state.player.kind === 'frame') return
  state.player.playing = false
  clearTimeout(state.player.timer)
  hideLoading()
  setMessage('')
  updatePlayerStage()
  const overlay = document.getElementById('playerOverlay')
  if (!overlay) {
    setMessage('点击播放按钮开始')
    return
  }
  overlay.classList.remove('is-hidden')
  const label = document.getElementById('overlayLabel')
  const note = document.getElementById('overlayNote')
  if (label) label.textContent = '点击播放'
  if (note) note.textContent = '浏览器拦截了自动播放，点一下开始'
}

function armPlaybackTimeout(token) {
  clearTimeout(state.player.timer)
  state.player.timer = setTimeout(() => {
    if (token !== state.player.token || !state.player.playing) return
    const video = document.getElementById('mediaVideo')
    if (video && (video.currentTime > 0 || video.readyState >= 2)) return
    // 一直没有画面和进度就换源；有进展时会由 nudgePlaybackTimeout 重新计时
    failover('线路加载超时')
  }, 12000)
}

function nudgePlaybackTimeout(token) {
  if (token !== state.player.token || !state.player.playing) return
  armPlaybackTimeout(token)
}

function failover(reason) {
  if (!state.player.playing) return
  const line = state.lines[state.lineIndex]
  const episode = line && line.episodes[state.episodeIndex]
  const number = episodeNumber(episode && episode.name)
  state.player.tried.add(state.lineIndex + ':' + state.episodeIndex)

  // 换源优先挑试播通过且快的线路，没试过的排中间，试播失败的留到最后
  const order = state.lines
    .map((item, index) => {
      if (index === state.lineIndex) return null
      const test = lineTest(item)
      const cost = !test ? 5000 : test.ok ? test.ms : 1000000
      return { index, cost: cost + (isInsecureLine(item) ? 1000000 : 0) }
    })
    .filter(Boolean)
    .sort((a, b) => a.cost - b.cost)

  const resumeRecord = findWatch(state.group)
  for (const candidate of order) {
    const nextLine = state.lines[candidate.index]
    let nextEpisodeIndex = number != null
      ? nextLine.episodes.findIndex(item => episodeNumber(item.name) === number)
      : -1
    if (nextEpisodeIndex < 0) nextEpisodeIndex = Math.min(state.episodeIndex, nextLine.episodes.length - 1)
    if (nextEpisodeIndex < 0) continue
    if (state.player.tried.has(candidate.index + ':' + nextEpisodeIndex)) continue

    const resumeTime = resumeRecord && nextEpisodeIndex === state.episodeIndex ? resumeRecord.time || 0 : 0
    showToast(`${reason}，已切到：${shortSourceName(nextLine.sourceName)}`)
    playEpisode(candidate.index, nextEpisodeIndex, { keepTried: true, resumeTime })
    return
  }

  state.player.playing = false
  hideLoading()
  setMessage(reason + '，所有线路都试过了。可以稍后刷新再试。')
  updatePlayerStage()
}

function nextEpisode() {
  const line = state.lines[state.lineIndex]
  if (!line) return
  if (state.episodeIndex + 1 < line.episodes.length) {
    state.linePicked = true
    playEpisode(state.lineIndex, state.episodeIndex + 1, { scroll: true })
  } else {
    showToast('已经是最后一集')
  }
}

function prevEpisode() {
  const line = state.lines[state.lineIndex]
  if (!line) return
  if (state.episodeIndex > 0) {
    state.linePicked = true
    playEpisode(state.lineIndex, state.episodeIndex - 1, { scroll: true })
  } else {
    showToast('已经是第一集')
  }
}

function showLoading() {
  const loading = document.getElementById('playerLoading')
  if (loading) loading.hidden = false
  // 加载期间把 video/iframe 藏起来，否则浏览器原生的视频缓冲图标会和这里的转圈叠成两层
  document.getElementById('playerShell')?.classList.add('is-loading')
}

function hideLoading() {
  const loading = document.getElementById('playerLoading')
  if (loading) loading.hidden = true
  document.getElementById('playerShell')?.classList.remove('is-loading')
}

function setMessage(text) {
  const message = document.getElementById('playerMessage')
  if (message) message.textContent = text || ''
}

function stopPlayer() {
  state.player.playing = false
  state.player.token += 1
  clearTimeout(state.player.timer)
  if (state.player.hls) {
    try { state.player.hls.destroy() } catch {}
    state.player.hls = null
  }
  const video = document.getElementById('mediaVideo')
  if (video) {
    try { video.pause() } catch {}
    video.removeAttribute('src')
    try { video.load() } catch {}
  }
  const frame = document.getElementById('mediaFrame')
  if (frame) frame.src = 'about:blank'
}

function saveWatch(episode) {
  const group = state.group
  const line = state.lines[state.lineIndex]
  if (!group || !line || !episode) return

  const key = groupKey(group)
  const existing = state.watch.find(record => record.key === key)
  const entry = group.sources.find(item => item.source.id === line.sourceId)
  const source = state.sources.find(item => item.id === line.sourceId) || (entry && entry.source)
  const record = {
    key,
    title: group.title,
    year: group.year,
    poster: group.poster,
    type: group.type,
    remarks: group.remarks,
    sourceId: line.sourceId,
    sourceName: line.sourceName || (source && source.name) || '',
    sourceUrl: source && source.url ? source.url : '',
    itemId: entry && entry.item && entry.item.id ? entry.item.id : '',
    lineName: line.lineName,
    episodeIndex: state.episodeIndex,
    episodeName: episode.name,
    episodeUrl: episode.url,
    time: existing && existing.episodeName === episode.name && existing.lineName === line.lineName ? existing.time || 0 : 0,
    duration: existing && existing.episodeName === episode.name ? existing.duration || 0 : 0,
    progress: existing && existing.episodeName === episode.name ? existing.progress || 0 : 0,
    updatedAt: Date.now()
  }

  if (existing) {
    Object.assign(existing, record)
    state.watch = [existing, ...state.watch.filter(item => item.key !== key)]
  } else {
    state.watch.unshift(record)
  }
  state.watch = state.watch.slice(0, 30)
  persistWatch()
}

function onTimeUpdate() {
  const video = document.getElementById('mediaVideo')
  const group = state.group
  if (!video || !group || !state.player.playing) return
  maybeSkipOutro(video)
  const now = Date.now()
  if (now - (state.player.lastSave || 0) < 4000) return
  state.player.lastSave = now

  const record = findWatch(group)
  if (!record) return
  record.time = video.currentTime || 0
  record.duration = video.duration || 0
  record.progress = record.duration ? Math.min(1, record.time / record.duration) : 0
  record.updatedAt = Date.now()
  persistWatch()
}

function markProgressDone() {
  const record = findWatch(state.group)
  if (!record) return
  record.progress = 1
  record.time = record.duration || record.time || 0
  record.updatedAt = Date.now()
  persistWatch()
}

function flushProgress() {
  const video = document.getElementById('mediaVideo')
  const group = state.group
  if (!video || !group || !video.currentTime) return
  const record = findWatch(group)
  if (!record) return
  record.time = video.currentTime || 0
  record.duration = video.duration || record.duration || 0
  record.progress = record.duration ? Math.min(1, record.time / record.duration) : 0
  record.updatedAt = Date.now()
  persistWatch()
}

function skipPointsFor(group) {
  if (!group || !state.skip || !isRecord(state.skip.points)) return null
  return state.skip.points[groupKey(group)] || null
}

function renderSkipPanel() {
  const info = document.getElementById('skipInfo')
  if (!info) return
  const points = skipPointsFor(state.group)
  const intro = points && points.intro ? formatClock(points.intro) : '未设置'
  const outro = points && points.outro ? formatClock(points.outro) : '未设置'
  info.textContent = `片头 ${intro} · 片尾 ${outro}`
  const auto = document.getElementById('skipAuto')
  if (auto) auto.checked = state.skip.auto !== false
}

function setSkipPoint(kind) {
  const group = state.group
  const video = document.getElementById('mediaVideo')
  if (!group) return
  if (!video || video.hidden || !video.duration || !Number.isFinite(video.duration)) {
    showToast('先用直连 m3u8/mp4 播放，再记时间点')
    return
  }
  const seconds = Math.floor(video.currentTime || 0)
  if (seconds < 3) {
    showToast('先播放到要跳过的位置再记')
    return
  }

  const key = groupKey(group)
  const point = { ...(state.skip.points[key] || { intro: 0, outro: 0 }) }
  if (kind === 'intro') {
    point.intro = seconds
    if (point.outro && point.outro <= seconds + 10) point.outro = 0
  } else {
    if (video.duration - seconds < 5) {
      showToast('离结尾太近了，片尾点要早一点')
      return
    }
    point.outro = seconds
    if (point.intro && point.intro >= seconds - 10) point.intro = 0
  }

  state.skip.points[key] = point
  persistSkip()
  renderSkipPanel()
  showToast(`片${kind === 'intro' ? '头' : '尾'}已记为 ${formatClock(seconds)}`)
}

function maybeSkipOutro(video) {
  const points = skipPointsFor(state.group)
  if (!points || !points.outro || state.skip.auto === false) return
  if (!video.duration || video.paused) return
  const line = state.lines[state.lineIndex]
  // 只有还有下一集才自动跳，电影和最后一集留在结尾
  if (!line || state.episodeIndex + 1 >= line.episodes.length) return
  if (points.outro <= (points.intro || 0) + 20) return
  if (video.duration - points.outro < 4) return

  if (state.player.outroDone) {
    if (video.currentTime < points.outro - 5) state.player.outroDone = false
    return
  }
  if (video.currentTime < points.outro) return
  if (video.currentTime > points.outro + 15) {
    // 用户自己拖到更后面，说明想看结尾，不强制切集
    state.player.outroDone = true
    return
  }
  state.player.outroDone = true
  showToast('已跳过片尾')
  nextEpisode()
}
