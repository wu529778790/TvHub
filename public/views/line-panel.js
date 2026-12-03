// 线路面板与播放状态条：片源列表、试播结果、当前播放阶段。
import { state, findWatch } from '../lib/store.js'
import { esc, escAttr } from '../lib/text.js'
import { shortSourceName, isInsecureLine, lineTag, lineQualityLabel, lineTestState, lineTestRank } from '../lib/media.js'
import { errorReasonLabel } from './search.js'

export { renderAltSources, refreshLineViews, updateOverlayLabel, playbackStarted, updatePlayerStage }

function updateOverlayLabel() {
  const record = findWatch(state.group)
  const label = document.getElementById('overlayLabel')
  const note = document.getElementById('overlayNote')
  // 试播期间遮罩要如实说「在测」，否则用户会以为要自己点，点了反而播到没测过的死链
  const testing = state.lineTesting && !state.player.playing

  document.getElementById('playerOverlay')?.classList.toggle('is-testing', testing)

  if (label) {
    if (testing) label.textContent = '正在试播线路…'
    else label.textContent = record ? `继续观看 · ${record.episodeName || '正片'}` : '开始播放'
  }
  if (!note) return
  if (testing) {
    const remain = state.testing.size
    const tail = state.playIntent
      ? '，测完马上开始播放'
      : record
        ? '，测完从上次的位置继续'
        : state.autoPlayOnTest ? '，测完自动播放最快的一条' : '，测完点一下就能播'
    note.textContent = (remain ? `还剩 ${remain} 条` : '正在汇总结果') + tail
  } else if (state.playIntent) note.textContent = '线路到了自动播放，请稍候'
  else if (record) note.textContent = '从上次看到的位置继续'
  else if (state.lines.length) {
    const line = state.lines[state.lineIndex] || state.lines[0]
    note.textContent = `${state.lines.length} 条线路 · 默认 ${shortSourceName(line.sourceName)}`
  }
  else note.textContent = '从多个片源取线路，试播后自动选最快'
}

function refreshLineViews() {
  renderAltSources(state.group)
  updateOverlayLabel()
}

let sourceLoadObserver = null

// 滚到哪个未取线路的就取哪个，别让用户对着按钮点一遍
function observeLazySourceRows(box) {
  if (sourceLoadObserver) sourceLoadObserver.disconnect()
  sourceLoadObserver = null
  if (typeof IntersectionObserver === 'undefined') return

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const button = entry.target.querySelector('[data-load-source]')
      if (!button || button.disabled) continue
      observer.unobserve(entry.target)
      button.click()
    }
  }, { root: box, rootMargin: '80px 0px' })

  sourceLoadObserver = observer
  box.querySelectorAll('.sp-row').forEach(row => observer.observe(row))
}

function renderAltSources(group) {
  const box = document.getElementById('altSources')
  if (!box) return

  const target = state.group || group
  if (!target) return

  const linesBySource = new Map()
  const lineOrder = state.lines.map((_, index) => index)
  state.lines.forEach((line, index) => {
    if (!linesBySource.has(line.sourceId)) linesBySource.set(line.sourceId, [])
    linesBySource.get(line.sourceId).push(index)
  })
  // 平铺成一条列表：可用且快的线路在前，失败和未测速的在后
  if (!state.testing.size) {
    lineOrder.sort((a, b) => lineTestRank(state.lines[b]) - lineTestRank(state.lines[a]) || a - b)
  }

  const requested = state.requestedSources.size
  const replied = Math.max(0, requested - state.linePending.size)
  let note = '正在寻找片源…'
  if (state.linePending.size) note = `正在寻找片源 · 已回 ${replied}/${requested}`
  else if (state.lines.length && state.testing.size) note = `正在试播线路 · 还剩 ${state.testing.size} 条`
  else if (state.lines.length) note = `${state.lines.length} 条线路 · ${linesBySource.size} 个片源可用`
  else if (requested) note = '已取的片源没有可播线路'

  // 测速结果会频繁触发重绘，别把用户滚到一半的面板拉回顶部
  const scrollTop = box.scrollTop
  box.innerHTML = `
    <div class="sp-head">
      <div>
        <p class="kicker">片源</p>
        <h2>${target.sources.length} 个采集接口</h2>
      </div>
      <a class="sp-manage" href="#/sources">管理</a>
    </div>
    <p class="sp-note" id="spNote">${esc(note)}</p>
    <div class="sp-list">
      ${lineOrder.map(linePanelRow).join('')}
      ${target.sources.filter(entry => !linesBySource.has(entry.source.id)).map(sourceLoadRow).join('')}
    </div>
  `
  box.scrollTop = scrollTop
  observeLazySourceRows(box)
  updatePlayerStage()
}

function linePanelRow(index) {
  const line = state.lines[index]
  const latency = lineTestState(line)
  const active = index === state.lineIndex
  const playing = active && playbackStarted()
  const tag = lineTag(line) || lineQualityLabel(line.lineName)
  const dotTone = latency.tone === 'warn' ? 'ok' : latency.tone || 'idle'
  const title = line.sourceName + ' · ' + line.lineName +
    (isInsecureLine(line) ? '（http 线路，HTTPS 页面可能被浏览器拦截）' : '')
  return `<button type="button" class="sp-row sp-line${active ? ' is-active' : ''}" data-line="${index}" aria-pressed="${active}" title="${escAttr(title)}">
    <span class="sp-dot ${dotTone}"></span>
    <span class="sp-line-name">${esc(tag)} · ${line.episodes.length} 集</span>
    <span class="sp-line-source">${esc(shortSourceName(line.sourceName))}</span>
    <span class="sp-line-state ${latency.tone}">${esc(latency.text)}</span>
    ${active ? `<span class="sp-line-badge">${playing ? '正在播放' : '当前'}</span>` : ''}
  </button>`
}

function sourceLoadRow(entry) {
  const id = entry.source.id
  const pending = state.linePending.has(id)
  const requested = state.requestedSources.has(id)
  const failure = state.lineFailures.find(item => item.entry.source.id === id)
  const tone = pending ? 'busy' : failure ? 'bad' : 'idle'
  const stateText = pending
    ? '取线路中…'
    : requested
      ? (failure ? failureLabel(failure) : '无线路')
      : `未取线路${entry.item.episodes ? ` · ${entry.item.episodes} 集` : ''}`
  const action = !pending && !requested
    ? `<button type="button" class="sp-load" data-load-source="${escAttr(id)}">取线路</button>`
    : ''
  return `<div class="sp-row sp-source-row">
    <span class="sp-dot ${tone}"></span>
    <span class="sp-line-name">${esc(stateText)}</span>
    <span class="sp-line-source">${esc(shortSourceName(entry.source.name))}</span>
    ${action}
  </div>`
}

function failureLabel(failure) {
  if (failure.code === 'no_line') return '没有线路'
  if (failure.code) return errorReasonLabel(failure.code)
  return failure.message || '请求失败'
}

// 真正出画面才算「正在播放」，否则只是还在加载
function playbackStarted() {
  if (!state.player.playing) return false
  if (state.player.kind === 'frame') return true
  const video = document.getElementById('mediaVideo')
  return !!(video && (video.currentTime > 0.2 || video.readyState >= 2))
}

// 播放器左上角的状态条：寻找片源 → 对比速度 → 加载画面 → 正在播放
function updatePlayerStage() {
  const box = document.getElementById('playerStage')
  const text = document.getElementById('playerStageText')
  if (!box || !text) return

  const line = state.lines[state.lineIndex]
  const source = line ? shortSourceName(line.sourceName) : ''
  let stage = null

  if (state.player.playing && state.player.kind !== 'frame') {
    stage = playbackStarted()
      ? { tone: 'ok', text: `正在播放 · ${source}` }
      : { tone: 'busy', text: `正在加载画面 · ${source}` }
  } else if (state.player.playing) {
    stage = { tone: 'ok', text: `网页播放 · ${source}` }
  } else if (state.playIntent && !state.lines.length) {
    const requested = state.requestedSources.size
    const replied = Math.max(0, requested - state.linePending.size)
    stage = { tone: 'busy', text: requested ? `正在寻找片源 · 已回 ${replied}/${requested}` : '正在寻找片源…' }
  } else if (state.testing.size) {
    stage = { tone: 'busy', text: `正在试播线路 · 还剩 ${state.testing.size} 条` }
  } else if (state.playIntent && state.lines.length) {
    stage = { tone: '', text: `找到 ${state.lines.length} 条线路 · 准备播放` }
  }

  box.hidden = !stage
  if (!stage) return
  box.className = 'player-stage' + (stage.tone ? ' ' + stage.tone : '')
  text.textContent = stage.text
}
