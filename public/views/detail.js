// 详情与播放：取线路、试播排序、播放器、自动换源、进度与片头片尾。
// 这一块是同一个状态机，暂时保持在一个模块里；下一步再按「线路测试 / 播放器 / 页面」拆。
import { state, persistWatch, persistSkip } from '../lib/store.js'
import { app, ICONS, setTitle, showToast } from '../lib/ui.js'
import { esc, escAttr, firstChar, baseTitle, titlesMatch, episodeNumber, isRecord } from '../lib/text.js'
import { betterItem, buildGroups, groupKey } from '../lib/group.js'
import { collectItemsProgressive, detailPath, enabledSources, getJSON, imageUrl, posterSrc, runPool } from '../lib/api.js'
import { isFavorite, toggleFavorite } from '../lib/favorites.js'
import { errorReasonLabel, goSearch } from './search.js'

const DETAIL_CONCURRENCY = 8

export { renderDetailRoute, stopPlayer, flushProgress }

/* ---------------- detail ---------------- */

async function renderDetailRoute(title, year) {
  if (!title) {
    location.hash = '#/'
    return
  }

  // 只有进详情才可能播放；首页/搜索/我的不再为 300KB 的 hls.js 白下载一次
  preloadHls()

  const pending = state.pendingGroup
  state.pendingGroup = null
  const meta = state.pendingMeta && titlesMatch(state.pendingMeta.title || title, title) ? state.pendingMeta : null
  state.pendingMeta = null
  // 从列表卡片点进来，试播成功就直接起播；直接打开链接不自动播
  state.autoPlayOnTest = !!pending || !!meta
  const routeToken = ++state.routeToken

  state.detailQuery = { title, year }
  state.detailMeta = meta
  setTitle(title)

  if (pending && titlesMatch(pending.title, title) && (!year || !pending.year || pending.year === year)) {
    state.detailSearchDone = true
    showDetail(pending, meta, { keepIntent: true })
    return
  }

  if (state.detailAbort) state.detailAbort.abort()
  const abort = new AbortController()
  state.detailAbort = abort
  state.detailSearchDone = false

  renderDetailShell(title, year, meta)

  let shown = false
  let fallback = null

  try {
    const result = await collectItemsProgressive(title, {
      signal: abort.signal,
      onProgress: ({ done, total, items, errors }) => {
        if (routeToken !== state.routeToken) return
        const groups = buildGroups(items, title)
        updateDetailLoading(done, total, items.length ? groups.length : 0)
        const match = pickDetailMatch(groups, title, year)
        if (!match) return
        fallback = match
        // 先让首个匹配结果上屏，后面的片源继续合并进来，不阻塞首屏
        if (!shown) {
          shown = true
          showDetail(match, meta, { keepIntent: true })
        } else {
          adoptDetailGroup(match, title, year)
        }
      }
    })
    if (routeToken !== state.routeToken) return

    state.detailSearchDone = true
    const groups = buildGroups(result.items, title)
    const match = pickDetailMatch(groups, title, year) || fallback

    if (!match) {
      const reason = result.errors.length === result.total ? result.errors[0].message : ''
      renderNotFound(title, reason)
      return
    }
    if (!shown) {
      shown = true
      showDetail(match, meta, { keepIntent: true })
    } else {
      adoptDetailGroup(match, title, year)
      loadMoreLines(state.group)
    }
  } catch (error) {
    if (routeToken === state.routeToken) renderNotFound(title, error.message)
  }
}

function renderDetailShell(title, year, meta) {
  const info = meta || {}
  const poster = metaPosterUrl(meta)
  const total = enabledSources().length

  app.innerHTML = `
    <section class="detail detail-loading">
      <div class="player-wrap">
        <div class="loading-player-shell${poster ? ' has-poster' : ''}">
          <button type="button" class="back-btn back-btn-float" id="detailBack">← 返回</button>
          ${poster ? `<img class="loading-poster" src="${escAttr(poster)}" alt="" referrerpolicy="no-referrer">` : ''}
          <div class="loading-player-overlay">
            <span class="spinner"></span>
            <p id="detailLoadingText">正在 ${total} 个片源里找《${esc(title)}》…</p>
          </div>
        </div>
        <div class="loading-player-bar"><i></i><i></i></div>
      </div>
    </section>
  `

  document.getElementById('detailBack').addEventListener('click', goBack)
}

function updateDetailLoading(done, total, matched) {
  const text = document.getElementById('detailLoadingText')
  if (!text) return
  text.textContent = matched
    ? `已检查 ${done}/${total} 个片源 · 找到 ${matched} 个相关结果`
    : `正在 ${total} 个片源里找《${state.detailQuery ? state.detailQuery.title : ''}》… ${done}/${total}`
}

function detailMetaBits(group, meta) {
  const year = (group && group.year) || (meta && meta.year) || ''
  const type = (meta && meta.type) || (group && group.type) || ''
  const area = (group && group.area) || (meta && meta.area) || ''
  const parts = []
  if (year) parts.push(`<span>${esc(year)}</span>`)
  if (type) parts.push(`<span>${esc(type)}</span>`)
  if (area) parts.push(`<span>${esc(area)}</span>`)
  if (group && Array.isArray(group.sources)) parts.push(`<span>${group.sources.length} 个片源</span>`)
  const rate = Number(meta && meta.rate)
  if (rate > 0) parts.push(`<span class="detail-rate">★ ${rate.toFixed(1)}</span>`)
  return parts.join('')
}

function metaPosterUrl(meta) {
  if (!meta) return ''
  if (meta.posterUrl) return meta.posterUrl
  if (!meta.poster) return ''
  const referer = meta.sourceId || (/^https:\/\/img\d*\.doubanio\.com\//i.test(meta.poster) ? 'douban' : '')
  return imageUrl(meta.poster, referer)
}

function goBack() {
  if (history.length > 1) history.back()
  else location.hash = '#/'
}

function updateDetailHeader(group) {
  const metaBox = document.getElementById('detailMeta')
  if (metaBox) metaBox.innerHTML = detailMetaBits(group, state.detailMeta)

  const titleBox = document.querySelector('.detail-title h1')
  if (titleBox && group.title) titleBox.textContent = group.title

  const remarksBox = document.getElementById('detailRemarks')
  const remarks = group.remarks || (state.detailMeta && state.detailMeta.remarks) || ''
  if (remarksBox) {
    remarksBox.textContent = remarks
    remarksBox.hidden = !remarks
  }

  const overlay = document.getElementById('playerOverlay')
  const poster = posterSrc(group) || metaPosterUrl(state.detailMeta)
  if (overlay) overlay.style.backgroundImage = poster ? `url("${poster}")` : ''
}

function sameDetailTarget(current, next) {
  if (!current || !next) return false
  if (baseTitle(current.title) !== baseTitle(next.title)) return false
  return !current.year || !next.year || current.year === next.year
}

function mergeDetailGroup(current, next) {
  const bySource = new Map()
  for (const entry of current.sources) bySource.set(entry.source.id, entry)
  for (const entry of next.sources) {
    const old = bySource.get(entry.source.id)
    if (!old || betterItem(entry.item, old.item)) bySource.set(entry.source.id, entry)
  }

  const sources = [...bySource.values()].sort((a, b) => (a.source.priority || 99) - (b.source.priority || 99))
  const primary = sources
    .slice()
    .sort((a, b) => (b.item.episodes || 0) - (a.item.episodes || 0) || (a.source.priority || 99) - (b.source.priority || 99))[0]
  const posterEntry = sources.find(entry => entry.item.pic && /^https:/i.test(entry.item.pic)) || sources.find(entry => entry.item.pic)

  return {
    ...current,
    year: current.year || next.year || '',
    type: sources.map(entry => entry.item.type).find(Boolean) || current.type || next.type || '',
    area: sources.map(entry => entry.item.area).find(Boolean) || current.area || next.area || '',
    remarks: (primary && primary.item.remarks) || current.remarks || next.remarks || '',
    poster: (posterEntry && posterEntry.item.pic) || current.poster || next.poster || '',
    sources,
    primary: primary || current.primary
  }
}

function adoptDetailGroup(next, title, year) {
  if (!state.group) return
  if (!sameDetailTarget(state.group, next)) {
    // 同名不同年或片名更接近时，只要还没开始播放就换成得分更高的那部
    const currentScore = detailMatchScore(state.group, title, year)
    const nextScore = detailMatchScore(next, title, year)
    if (!state.player.playing && nextScore > currentScore) {
      showDetail(next, state.detailMeta, { keepIntent: true })
    }
    return
  }
  state.group = mergeDetailGroup(state.group, next)
  updateDetailHeader(state.group)
  renderAltSources(state.group)
  loadMoreLines(state.group)
}

function pickDetailMatch(groups, title, year) {
  let best = null
  let bestScore = 0
  for (const group of groups) {
    const score = detailMatchScore(group, title, year)
    if (!score) continue
    if (score > bestScore) {
      best = group
      bestScore = score
    }
  }
  return best
}

function detailMatchScore(group, title, year) {
  const score = titleScore(group.title, title)
  if (!score) return 0
  return score + (year && group.year === year ? 0.5 : 0)
}

function titleScore(candidate, query) {
  const left = baseTitle(candidate)
  const right = baseTitle(query)
  if (!left || !right) return 0
  if (left === right) return 3
  if (left.startsWith(right)) return 2
  if (left.includes(right)) return 1.5
  if (right.includes(left)) return 1
  return 0
}

function renderNotFound(title, detail) {
  setTitle('没有找到 ' + title)
  app.innerHTML = `
    <div class="search-view">
      <div class="empty">
        <span class="big">无</span>
        <h2>没找到《${esc(title)}》</h2>
        <p>${esc(detail || '可能片源里暂时没有这部，换个关键词或启用更多片源再试。')}</p>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-small" id="notFoundSearch">搜索《${esc(title)}》</button>
          <button type="button" class="btn btn-small" id="notFoundBack">返回搜索</button>
          <a class="btn btn-small" href="#/sources">检查片源</a>
        </div>
      </div>
    </div>
  `
  document.getElementById('notFoundSearch')?.addEventListener('click', () => goSearch(title))
  document.getElementById('notFoundBack')?.addEventListener('click', () => history.length > 1 ? history.back() : (location.hash = '#/'))
}

function showDetail(group, meta, options = {}) {
  setTitle(group.title)
  state.group = group
  state.detailMeta = meta || state.detailMeta || null
  state.lines = []
  state.lineFailures = []
  state.requestedSources = new Set()
  state.linePending = new Set()
  state.resumeApplied = false
  state.resumePending = false
  state.resumeRecord = findWatch(group) || null
  state.linePicked = false
  state.lineManual = false
  state.autoPlayOnTest = options.keepIntent ? state.autoPlayOnTest : false
  state.tests = {}
  state.testing = new Set()
  stopMediaTests()
  // 同名结果中途换成另一条记录时，用户刚点下的「播放」意图要保留
  state.playIntent = options.keepIntent ? state.playIntent : false
  state.lineIndex = 0
  state.episodeIndex = 0
  state.episodeOrder = 'asc'
  state.lineToken += 1
  state.player.tried = new Set()
  clearTimeout(testTimer)

  const resume = findWatch(group)
  const overlayLabel = resume ? `继续观看 · ${resume.episodeName || '正片'}` : '开始播放'
  const overlayNote = state.playIntent
    ? '线路到了自动播放，请稍候'
    : state.autoPlayOnTest
      ? '试播成功后直接播放'
      : resume ? '从上次看到的位置继续' : `从 ${group.sources.length} 个片源取线路，试播后自动选最快`
  const poster = posterSrc(group) || metaPosterUrl(state.detailMeta)
  const remarks = group.remarks || (state.detailMeta && state.detailMeta.remarks) || ''

  app.innerHTML = `
    <section class="detail">
      <div class="watch-layout">
        <div class="watch-main">
          <div class="player-shell" id="playerShell">
            <video id="mediaVideo" class="player-media" controls playsinline preload="metadata" hidden></video>
            <iframe id="mediaFrame" class="player-media player-frame" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer" title="视频播放器" hidden></iframe>
            <div class="player-overlay" id="playerOverlay">
              <div class="overlay-inner">
                <span class="play-big">${ICONS.play}</span>
                <b id="overlayLabel">${esc(overlayLabel)}</b>
                <small id="overlayNote">${esc(overlayNote)}</small>
              </div>
            </div>
            <div class="player-message" id="playerMessage"></div>
            <div class="player-stage" id="playerStage" hidden><i></i><span id="playerStageText"></span></div>
            <div class="player-loading" id="playerLoading" hidden><span class="spinner"></span></div>
          </div>

          <div class="player-bar">
            <div class="player-actions">
              <button type="button" class="btn btn-small" id="prevEp">上一集</button>
              <button type="button" class="btn btn-small" id="nextEp">下一集</button>
              <button type="button" class="btn btn-small btn-ghost" id="skipBtn" aria-expanded="false" aria-controls="skipPanel">片头片尾</button>
              <button type="button" class="btn btn-small btn-ghost" id="retestBtn">测速</button>
              <a class="btn btn-small btn-ghost" id="rawLink" target="_blank" rel="noopener noreferrer" hidden>源地址</a>
            </div>
          </div>

          <div class="skip-panel" id="skipPanel" hidden>
            <span class="skip-info" id="skipInfo">片头未设置 · 片尾未设置</span>
            <div class="skip-actions">
              <button type="button" class="btn btn-small" id="skipIntro">片头设为此处</button>
              <button type="button" class="btn btn-small" id="skipOutro">片尾设为此处</button>
              <label class="skip-auto"><input type="checkbox" id="skipAuto" checked> 自动跳过</label>
              <button type="button" class="btn btn-small btn-ghost" id="skipClear">清除</button>
            </div>
          </div>

          <div class="detail-title">
            <button type="button" class="back-btn" id="detailBack">← 返回</button>
            <div class="detail-title-main">
              <h1>${esc(group.title)}</h1>
              <p class="detail-meta" id="detailMeta">${detailMetaBits(group, state.detailMeta)}</p>
              <p class="detail-remarks" id="detailRemarks"${remarks ? '' : ' hidden'}>${esc(remarks)}</p>
            </div>
            <button type="button" class="btn btn-ghost${isFavorite(groupKey(group)) ? ' is-on' : ''}" id="detailFav">${isFavorite(groupKey(group)) ? '★ 已收藏' : '☆ 收藏'}</button>
          </div>

          <section class="episodes" id="episodeSection" hidden>
            <div class="ep-head">
              <div class="ep-title">
                <h2>选集</h2>
                <p id="epMeta"></p>
              </div>
              <button type="button" class="btn btn-small btn-ghost" id="epOrder">倒序</button>
            </div>
            <div class="ep-grid" id="episodeGrid"></div>
          </section>
        </div>

        <aside class="source-panel" id="altSources" aria-label="片源与线路"></aside>
      </div>
    </section>
  `

  const overlay = document.getElementById('playerOverlay')
  overlay.style.backgroundImage = poster ? `url("${poster}")` : ''

  document.getElementById('detailBack').addEventListener('click', goBack)
  overlay.addEventListener('click', playInitial)
  document.getElementById('detailFav').addEventListener('click', () => toggleFavorite(group, true))

  const video = document.getElementById('mediaVideo')
  video.addEventListener('error', () => {
    if (state.player.playing) failover('视频加载失败')
  })
  video.addEventListener('playing', () => {
    hideLoading()
    setMessage('')
    // 已经出画面，停掉后台试播把带宽让给播放
    stopMediaTests()
    updatePlayerStage()
    renderAltSources(state.group)
  })
  video.addEventListener('waiting', updatePlayerStage)
  video.addEventListener('timeupdate', onTimeUpdate)
  video.addEventListener('pause', onTimeUpdate)
  video.addEventListener('ended', () => {
    markProgressDone()
    nextEpisode()
  })

  const frame = document.getElementById('mediaFrame')
  frame.addEventListener('load', () => {
    if (state.player.playing && state.player.kind === 'frame' && frame.src !== 'about:blank') {
      hideLoading()
      setMessage('网页线路，若画面空白或卡住，请换一条线路')
    }
  })

  document.getElementById('altSources').addEventListener('click', event => {
    const loadBtn = event.target.closest('[data-load-source]')
    if (loadBtn) {
      const entry = (state.group ? state.group.sources : []).find(item => item.source.id === loadBtn.dataset.loadSource)
      if (!entry) return
      loadBtn.disabled = true
      loadLines(state.group, [entry])
      return
    }
    const lineBtn = event.target.closest('[data-line]')
    if (lineBtn) pickAndPlayLine(Number(lineBtn.dataset.line))
  })
  document.getElementById('retestBtn').addEventListener('click', () => {
    state.tests = {}
    stopMediaTests()
    refreshLineViews()
    testLines()
    showToast('重新试播中')
  })
  document.getElementById('epOrder').addEventListener('click', () => {
    state.episodeOrder = state.episodeOrder === 'asc' ? 'desc' : 'asc'
    const button = document.getElementById('epOrder')
    if (button) button.textContent = state.episodeOrder === 'asc' ? '倒序' : '正序'
    renderEpisodes()
  })
  document.getElementById('prevEp').addEventListener('click', prevEpisode)
  document.getElementById('nextEp').addEventListener('click', nextEpisode)

  const skipBtn = document.getElementById('skipBtn')
  skipBtn.addEventListener('click', () => {
    const panel = document.getElementById('skipPanel')
    if (!panel) return
    const open = panel.hidden
    panel.hidden = !open
    skipBtn.setAttribute('aria-expanded', String(open))
    if (open) renderSkipPanel()
  })
  document.getElementById('skipIntro').addEventListener('click', () => setSkipPoint('intro'))
  document.getElementById('skipOutro').addEventListener('click', () => setSkipPoint('outro'))
  document.getElementById('skipAuto').addEventListener('change', event => {
    state.skip.auto = !!event.target.checked
    persistSkip()
    showToast(state.skip.auto ? '已开启自动跳过' : '已关闭自动跳过')
  })
  document.getElementById('skipClear').addEventListener('click', () => {
    if (!state.group) return
    delete state.skip.points[groupKey(state.group)]
    persistSkip()
    renderSkipPanel()
    showToast('已清除本片的片头片尾')
  })
  renderSkipPanel()

  loadLines(group)
}

function loadLines(group, subset) {
  const session = state.lineToken
  const target = Math.min(group.sources.length, DETAIL_CONCURRENCY)
  const entries = (subset || group.sources)
    .slice(0, DETAIL_CONCURRENCY)
    .filter(entry => !state.requestedSources.has(entry.source.id))

  if (!entries.length) {
    finishLines(group, target)
    return
  }

  for (const entry of entries) {
    state.requestedSources.add(entry.source.id)
    state.linePending.add(entry.source.id)
  }
  renderAltSources(group)

  for (const entry of entries) {
    getJSON(detailPath(entry))
      .then(data => {
        if (session !== state.lineToken) return
        const fresh = []
        for (const line of data.lines || []) {
          if (!line || !Array.isArray(line.episodes) || !line.episodes.length) continue
          fresh.push({
            sourceId: entry.source.id,
            sourceName: entry.source.name,
            lineName: line.name || '线路',
            episodes: line.episodes,
            priority: entry.source.priority || 99
          })
        }
        removeLineFailure(entry.source.id)
        if (fresh.length) mergeLines(fresh)
        else pushLineFailure(entry, '没有可播放线路', 'no_line')
      })
      .catch(error => {
        if (session !== state.lineToken) return
        pushLineFailure(entry, (error && error.message) || '取不到播放地址', error && error.code)
      })
      .finally(() => {
        if (session !== state.lineToken) return
        state.linePending.delete(entry.source.id)
        renderAltSources(state.group)
        finishLines(state.group, Math.min(state.group.sources.length, DETAIL_CONCURRENCY))
      })
  }
}

function loadMoreLines(group) {
  if (!group) return
  // 已经有线路时只补满首屏的 8 个名额；一条都没取到时继续往后试，别让用户对着空列表等
  const budget = state.lines.length ? DETAIL_CONCURRENCY - state.requestedSources.size : DETAIL_CONCURRENCY
  if (budget <= 0) return
  const entries = group.sources
    .filter(entry => !state.requestedSources.has(entry.source.id))
    .slice(0, budget)
  if (entries.length) loadLines(group, entries)
}

function finishLines(group, target) {
  if (!group || state.linePending.size) return
  if (state.requestedSources.size < target) return
  if (state.lines.length) return

  const rest = group.sources.filter(entry => !state.requestedSources.has(entry.source.id))
  if (rest.length) {
    loadLines(group, rest)
    return
  }

  if (!state.detailSearchDone) {
    renderAltSources(group)
    return
  }

  setMessage('没有取到播放地址，返回换一部或稍后再试')
  state.playIntent = false
  updateOverlayLabel()
  renderAltSources(group)
}

function pushLineFailure(entry, message, code) {
  if (state.lineFailures.some(item => item.entry.source.id === entry.source.id)) return
  state.lineFailures.push({ entry, message, code: code || '' })
}

function removeLineFailure(sourceId) {
  const index = state.lineFailures.findIndex(item => item.entry.source.id === sourceId)
  if (index >= 0) state.lineFailures.splice(index, 1)
}

function lineDedupeKey(line) {
  return String((line.episodes[0] && line.episodes[0].url) || '') + '|' + line.episodes.length
}

function lineKey(line) {
  return line.sourceId + '|' + line.lineName + '|' + String((line.episodes[0] && line.episodes[0].url) || '')
}

function currentLineKey() {
  const line = state.lines[state.lineIndex]
  return line ? lineKey(line) : ''
}

function mergeLines(fresh) {
  const keepKey = currentLineKey()
  const firstLoad = state.lines.length === 0
  const seen = new Set(state.lines.map(lineDedupeKey))
  const added = []
  for (const line of fresh) {
    const key = lineDedupeKey(line)
    if (seen.has(key)) continue
    seen.add(key)
    added.push(line)
  }
  if (!added.length) return

  state.lines = state.lines.concat(added).sort((a, b) => lineScore(b) - lineScore(a))

  if (firstLoad) {
    state.lineIndex = 0
    state.episodeIndex = 0
    if (!state.resumeApplied) {
      state.resumeApplied = true
      applyResumePoint()
    }
    const episodeSection = document.getElementById('episodeSection')
    if (episodeSection) episodeSection.hidden = false
  } else {
    const kept = keepKey ? state.lines.findIndex(line => lineKey(line) === keepKey) : -1
    if (kept >= 0) state.lineIndex = kept
    else if (state.lineIndex >= state.lines.length) state.lineIndex = 0
  }

  // 继续观看的那条线路可能比首个响应晚到，用户还没点播放时补一次定位
  if (!firstLoad && state.resumePending && !state.player.playing) applyResumePoint()

  renderEpisodes()
  updateOverlayLabel()
  renderAltSources(state.group)
  scheduleLineTests()

  // 线路已经确定是 m3u8 后，趁用户看图的时间把 hls.js 预热好，别让它挤进点击播放的关键路径
  if (added.some(line => mediaKind((line.episodes[0] && line.episodes[0].url) || '') === 'm3u8')) warmHls()

  if (state.playIntent && !state.player.playing && state.lines.length) {
    playInitial({ auto: true })
  }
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

function isInsecureLine(line) {
  if (location.protocol !== 'https:') return false
  const url = String((line.episodes[0] && line.episodes[0].url) || '')
  return mediaKind(url) !== 'frame' && /^http:/i.test(url)
}

function applyResumePoint() {
  const record = findWatch(state.group)
  if (!record) {
    state.resumePending = false
    return
  }
  let lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId && line.lineName === record.lineName)
  if (lineIndex < 0) lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId)
  if (lineIndex < 0) {
    // 记录的那条线路可能还没返回，等它到了再定位，别让用户从头开始
    state.resumePending = true
    return
  }

  const episodes = state.lines[lineIndex].episodes
  const number = episodeNumber(record.episodeName)
  let episodeIndex = number != null ? episodes.findIndex(episode => episodeNumber(episode.name) === number) : -1
  if (episodeIndex < 0) episodeIndex = episodes.findIndex(episode => episode.name === record.episodeName)
  if (episodeIndex < 0) episodeIndex = Math.min(record.episodeIndex || 0, episodes.length - 1)

  state.resumePending = false
  state.lineIndex = lineIndex
  state.episodeIndex = Math.max(0, episodeIndex)
}

function updateOverlayLabel() {
  const record = findWatch(state.group)
  const label = document.getElementById('overlayLabel')
  const note = document.getElementById('overlayNote')
  if (label) label.textContent = record ? `继续观看 · ${record.episodeName || '正片'}` : '开始播放'
  if (note) {
    if (state.playIntent) note.textContent = '线路到了自动播放，请稍候'
    else if (record) note.textContent = '从上次看到的位置继续'
    else if (state.lines.length) {
      const line = state.lines[state.lineIndex] || state.lines[0]
      note.textContent = `${state.lines.length} 条线路 · 默认 ${shortSourceName(line.sourceName)}`
    }
    else note.textContent = '从多个片源取线路，试播后自动选最快'
  }
}

function shortSourceName(name) {
  return String(name || '线路').replace(/资源$/, '') || '线路'
}

function lineTest(line) {
  const url = line.episodes[0] && line.episodes[0].url
  if (!url) return undefined
  return Object.prototype.hasOwnProperty.call(state.tests, url) ? state.tests[url] : undefined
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

function refreshLineViews() {
  renderAltSources(state.group)
}

let testTimer = null
const activeMediaTests = new Set()

// 浏览器里真正试播：hls.js 拉清单和首个分片，能过才算这条线路可用。
// 服务端的 /api/probe 只看 HTTP 状态，测不出分片失效、跨域和清单内容问题。
function stopMediaTests() {
  state.testToken += 1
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

// 线路陆续回来时先让详情请求和 hls.js 下载占住连接，试播晚半秒再统一排队
function scheduleLineTests(delay = 500) {
  clearTimeout(testTimer)
  testTimer = setTimeout(() => {
    testTimer = null
    testLines()
  }, delay)
}

async function testLines() {
  stopMediaTests()
  const token = state.testToken
  const seen = new Set()
  const usedSources = new Set()
  // 当前选中的线路可能因为排序落在第 8 条之后，但它最需要先试出结果
  const candidates = state.lines.slice(0, DETAIL_CONCURRENCY)
  const active = state.lines[state.lineIndex]
  if (active) candidates.unshift(active)

  const targets = []
  for (const line of candidates) {
    const url = line.episodes[0] && line.episodes[0].url
    if (!url || seen.has(url)) continue
    seen.add(url)
    // 网页线路交给 iframe，本地试不了
    if (mediaKind(url) === 'frame') continue
    if (Object.prototype.hasOwnProperty.call(state.tests, url)) continue
    if (state.testing.has(url)) continue
    // 同一个片源先试一条就够，别让爱蛋的 6 条线路占满名额，漏掉别的片源
    if (line !== active && usedSources.has(line.sourceId)) continue
    usedSources.add(line.sourceId)
    targets.push({ line, url, sourceId: line.sourceId })
    if (targets.length >= DETAIL_CONCURRENCY) break
  }
  if (!targets.length) {
    sortLinesByTest()
    refreshLineViews()
    settleBestLine()
    return
  }

  for (const target of targets) state.testing.add(target.url)
  refreshLineViews()

  // 一次只试 2 条，别把带宽和播放抢光
  const queue = targets.slice()
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length) {
      if (token !== state.testToken) return
      const target = queue.shift()
      await runLineTest(target, token)
      state.testing.delete(target.url)
      // 先完成的不一定最快，等这一批都试完再统一决定自动播放哪条
      if (token === state.testToken) refreshLineViews()
    }
  }))
  if (token !== state.testToken) return

  sortLinesByTest()
  refreshLineViews()
  settleBestLine()
}

async function runLineTest(target, token) {
  const started = performance.now()
  try {
    const result = await testMediaUrl(target.url, token, target.sourceId)
    if (token !== state.testToken) return
    state.tests[target.url] = {
      ok: true,
      ms: Math.max(1, Math.round(result.ms || performance.now() - started)),
      height: Number(result.height) || 0,
      at: Date.now()
    }
  } catch (error) {
    if (token !== state.testToken) return
    state.tests[target.url] = {
      ok: false,
      ms: Math.round(performance.now() - started),
      height: 0,
      reason: (error && error.message) || '无法播放',
      at: Date.now()
    }
  }
}

async function testMediaUrl(url, token, sourceId) {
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

// 试播通过的排前面，失败的最后；同档按首片加载时间排
function lineTestRank(line) {
  const test = lineTest(line)
  if (!test) return 50000
  if (!test.ok) return 0
  return 100000 - Math.min(test.ms, 30000)
}

function sortLinesByTest() {
  if (!state.lines.length || playbackStarted()) return
  if (!Object.keys(state.tests).length) return
  const activeKey = currentLineKey()
  const positions = new Map(state.lines.map((line, index) => [lineKey(line), index]))
  state.lines.sort((a, b) => {
    const delta = lineTestRank(b) - lineTestRank(a)
    if (delta) return delta
    const heightDelta = (lineTest(b)?.height || 0) - (lineTest(a)?.height || 0)
    if (heightDelta) return heightDelta
    return (positions.get(lineKey(a)) || 0) - (positions.get(lineKey(b)) || 0)
  })
  const active = activeKey ? state.lines.findIndex(line => lineKey(line) === activeKey) : -1
  state.lineIndex = active >= 0 ? active : 0
  renderEpisodes()
  updateOverlayLabel()
}

// 试播结果回来后，把默认线路换成真正能播的那条。
// 已经出画面就不动；还在转圈时允许换一次，免得用户对着死线路干等。
function settleBestLine() {
  if (state.lineManual || state.resumePending) return

  // 从列表进来的：这一批试播结束后直接起播最快的那条，不用再点遮罩
  if (state.autoPlayOnTest && !state.player.playing) {
    const best = state.lines.findIndex(line => {
      const test = lineTest(line)
      return !!test && test.ok
    })
    if (best >= 0) {
      state.autoPlayOnTest = false
      if (state.resumeRecord) playInitial({ auto: true })
      else playEpisode(best, mappedEpisodeIndex(best), { auto: true, scroll: true })
      return
    }
  }

  // 打开时就有观看记录的，尊重上次看的那条线路，不要自作主张换掉
  if (state.resumeRecord) return

  const frame = document.getElementById('mediaFrame')
  if (state.player.kind === 'frame' && frame && !frame.hidden) return
  if (playbackStarted()) return

  const best = state.lines.findIndex(line => {
    const test = lineTest(line)
    return !!test && test.ok
  })
  if (best < 0 || best === state.lineIndex) return

  const bestTest = lineTest(state.lines[best])
  const currentTest = lineTest(state.lines[state.lineIndex])
  if (currentTest && currentTest.ok && currentTest.ms <= bestTest.ms + 300) return

  if (state.player.playing) {
    const next = state.lines[best]
    playEpisode(best, Math.min(state.episodeIndex, next.episodes.length - 1), { keepTried: true })
    showToast(`已切到可播放的线路：${shortSourceName(next.sourceName)} · ${bestTest.ms}ms`)
    return
  }
  selectLine(best)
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
function pickAndPlayLine(index) {
  if (!state.lines[index]) return
  clearTimeout(testTimer)
  testTimer = null
  state.linePicked = true
  state.lineManual = true
  stopMediaTests()
  playEpisode(index, mappedEpisodeIndex(index), { scroll: true })
}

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

  // 自动起播先静音出画面，避免浏览器拦截带声音的自动播放
  if (options.auto) video.muted = true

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
    video.play().catch(onPlayBlocked)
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
      video.play().catch(onPlayBlocked)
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

  for (const candidate of order) {
    const nextLine = state.lines[candidate.index]
    let nextEpisodeIndex = number != null
      ? nextLine.episodes.findIndex(item => episodeNumber(item.name) === number)
      : -1
    if (nextEpisodeIndex < 0) nextEpisodeIndex = Math.min(state.episodeIndex, nextLine.episodes.length - 1)
    if (nextEpisodeIndex < 0) continue
    if (state.player.tried.has(candidate.index + ':' + nextEpisodeIndex)) continue

    showToast(`${reason}，已切到：${shortSourceName(nextLine.sourceName)}`)
    playEpisode(candidate.index, nextEpisodeIndex, { keepTried: true })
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

function mediaKind(url) {
  const value = String(url || '')
  const path = value.split(/[?#]/)[0].toLowerCase()
  if (/\.m3u8$/i.test(path) || /[?&](?:type|format)=m3u8/i.test(value)) return 'm3u8'
  if (/\.(?:mp4|webm|m4v|ogv|mov)$/i.test(path)) return 'mp4'
  return 'frame'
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

/* ---------------- watch / favorites ---------------- */

function findWatch(group) {
  if (!group) return null
  const key = groupKey(group)
  return state.watch.find(record => record.key === key) || null
}

function saveWatch(episode) {
  const group = state.group
  const line = state.lines[state.lineIndex]
  if (!group || !line || !episode) return

  const key = groupKey(group)
  const existing = state.watch.find(record => record.key === key)
  const record = {
    key,
    title: group.title,
    year: group.year,
    poster: group.poster,
    type: group.type,
    remarks: group.remarks,
    sourceId: line.sourceId,
    sourceName: line.sourceName,
    lineName: line.lineName,
    episodeIndex: state.episodeIndex,
    episodeName: episode.name,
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

function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const head = hours ? `${hours}:${String(minutes).padStart(2, '0')}` : String(minutes)
  return `${head}:${String(rest).padStart(2, '0')}`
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

