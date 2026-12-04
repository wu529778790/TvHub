// 详情页：多源取片、匹配合并、页面骨架与事件绑定。
// 线路获取/试播在 ./lines.js，播放器在 ./player.js，线路面板在 ./line-panel.js。
import { state, persistSkip, findWatch } from '../lib/store.js'
import { app, ICONS, setTitle, showToast } from '../lib/ui.js'
import { esc, escAttr, firstChar, baseTitle, titlesMatch, episodeNumber } from '../lib/text.js'
import { betterItem, buildGroups, groupKey } from '../lib/group.js'
import { collectItemsProgressive, imageUrl, posterSrc, getJSON, detailPath } from '../lib/api.js'
import { isFavorite, toggleFavorite } from '../lib/favorites.js'
import { preloadHls } from '../lib/hls.js'
import { goSearch } from './search.js'
import { renderAltSources, refreshLineViews, updateOverlayLabel, resetOverlayHint, updatePlayerStage } from './line-panel.js'
import { stopMediaTests } from './media-test.js'
import { tvMode, pushTvLayer } from '../lib/tv.js'
import { loadLines, loadMoreLines, testLines, pickAndPlayLine, resetLineTesting, seedResumeLine } from './lines.js'
import { markLineVerified, lineScore } from '../lib/media.js'
import { shell } from '../lib/shell.js'
import {
  renderEpisodes,
  playInitial,
  playEpisode,
  nextEpisode,
  prevEpisode,
  failover,
  onTimeUpdate,
  markProgressDone,
  renderSkipPanel,
  setSkipPoint,
  setMessage,
  hideLoading,
  stopPlayer,
  flushProgress
} from './player.js'

export { renderDetailRoute, stopPlayer, flushProgress, playDirect }

/* ---------------- detail drawers ---------------- */

let drawerTrigger = null

function closeDetailDrawers(restoreFocus = true) {
  let closed = false
  document.querySelectorAll('.detail-drawer').forEach(drawer => {
    if (drawer.hidden) return
    drawer.hidden = true
    closed = true
  })
  document.body.classList.remove('drawer-open')
  if (closed && restoreFocus && drawerTrigger && drawerTrigger.isConnected) {
    drawerTrigger.focus({ preventScroll: true })
  }
  if (restoreFocus) drawerTrigger = null
  return closed
}

function openDetailDrawer(name, trigger) {
  closeDetailDrawers(false)
  const drawer = document.getElementById(name === 'sources' ? 'sourceDrawer' : 'episodeDrawer')
  if (!drawer) return
  drawerTrigger = trigger || null
  drawer.hidden = false
  document.body.classList.add('drawer-open')
  if (name === 'episodes' && state.lines.length) renderEpisodes()
  drawer.querySelector('.drawer-close')?.focus({ preventScroll: true })
}

// 普通网页按 Esc、电视遥控器/壳按返回时，优先关抽屉；没有抽屉再走原来的返回逻辑。
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  if (!closeDetailDrawers()) return
  event.preventDefault()
  event.stopPropagation()
}, true)

// 抽屉是可关闭的一层：电视返回键先关它，关不掉才继续退路由。
pushTvLayer(closeDetailDrawers)

/* ---------------- detail ---------------- */

async function renderDetailRoute(title, year) {
  if (!title) {
    location.hash = '#/'
    return
  }

  state.directPlay = false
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

  // 继续观看：先用保存的播放地址直接续播，全源搜索留给失败回退
  if (meta && meta.resume && await resumeFromMeta(title, year, meta)) return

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

// 用观看记录里的单条线路先进播放器：命中时用户看到的是续播，不是重新找源。
async function resumeFromMeta(title, year, meta) {
  if (!meta.episodeUrl || !meta.itemId || !meta.sourceId) return false
  if (state.detailAbort) state.detailAbort.abort()
  const source = state.sources.find(item => item.id === meta.sourceId) || (meta.sourceUrl ? {
    id: meta.sourceId,
    name: meta.sourceName || '上次片源',
    url: meta.sourceUrl,
    custom: true,
    priority: 99
  } : null)
  if (!source) return false

  state.detailSearchDone = false
  renderDetailShell(title, year, meta)
  const item = {
    id: meta.itemId,
    name: title,
    year: year || meta.year || '',
    pic: meta.poster || '',
    type: meta.type || '',
    remarks: meta.remarks || '',
    episodes: 1
  }
  const group = buildGroups([{ source, item }], title)[0]
  if (!group) return false

  showDetail(group, meta, { keepIntent: true, skipLoad: true })
  if (seedResumeLine(meta) < 0) {
    loadLines(group)
    return true
  }
  playInitial({ auto: true })
  // 补齐同一片源的完整选集和线路；直连失败时能立即切到别的线路。
  loadLines(group, [{ source, item }])
  return true
}

function renderDetailShell(title, year, meta) {
  const poster = metaPosterUrl(meta)

  // 网页端骨架按两栏版式排：播放器 + 操作栏 + 标题区，右侧预留线路面板，
  // 主体回来时是同一套网格尺寸，播放器不会从整屏宽突然缩成两栏。
  const skeletonPlayer = `
    <div class="player-shell loading-player-shell${poster ? ' has-poster' : ''}">
      ${poster ? `<img class="loading-poster" src="${escAttr(poster)}" alt="" referrerpolicy="no-referrer">` : ''}
      <div class="loading-player-overlay">
        <span class="spinner"></span>
        <p id="detailLoadingText">正在查找《${esc(title)}》…</p>
      </div>
    </div>

    <div class="player-bar" aria-hidden="true">
      <div class="player-actions">
        <span class="loading-chip"></span>
        <span class="loading-chip"></span>
        <span class="loading-chip"></span>
        <span class="loading-chip"></span>
      </div>
    </div>
  `

  if (tvMode) {
    // 电视端复用直点播放的等待画面：取线路和找源期间是同一个 UI，只换文案，
    // 不再先闪一个 loading 再换另一个。
    app.innerHTML = `
      <section class="detail detail-loading">
        <div class="tv-direct-loading">
          ${loadingStageMarkup(title, poster, `正在查找《${esc(title)}》…`, 'detailLoadingText')}
        </div>
      </section>
    `
    return
  }

  app.innerHTML = `
    <section class="detail detail-loading">
      <div class="watch-layout">
        <div class="watch-main">
          ${skeletonPlayer}

          <div class="detail-title" aria-hidden="true">
            <div class="loading-head-main">
              <span class="loading-title"></span>
              <span class="loading-meta"><i></i><i></i><i></i></span>
            </div>
            <span class="loading-fav"></span>
          </div>
        </div>

        <aside class="source-panel loading-panel" aria-label="片源与线路">
          <span class="loading-panel-head"></span>
          ${Array.from({ length: 5 }, () => '<span class="loading-panel-row"></span>').join('')}
        </aside>
      </div>
    </section>
  `
}

function updateDetailLoading(done, total, matched) {
  const text = document.getElementById('detailLoadingText')
  if (!text) return
  text.textContent = matched
    ? `${done}/${total} · 找到 ${matched} 部`
    : `正在查找《${state.detailQuery ? state.detailQuery.title : ''}》… ${done}/${total}`
}

function detailMetaBits(group, meta) {
  const year = (group && group.year) || (meta && meta.year) || ''
  const type = (meta && meta.type) || (group && group.type) || ''
  const area = (group && group.area) || (meta && meta.area) || ''
  const parts = []
  if (year) parts.push(`<span>${esc(year)}</span>`)
  if (type) parts.push(`<span>${esc(type)}</span>`)
  if (area) parts.push(`<span>${esc(area)}</span>`)
  if (group && Array.isArray(group.sources)) parts.push(`<span>${group.sources.length} 源</span>`)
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
        ${detail ? `<p>${esc(detail)}</p>` : ''}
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

function playerMarkup(poster, overlayLabel, overlayNote) {
  return `
    <div class="player-shell" id="playerShell">
      <video id="mediaVideo" class="player-media" controls playsinline preload="metadata" tabindex="0" hidden></video>
      <iframe id="mediaFrame" class="player-media player-frame" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer" title="视频播放器" hidden></iframe>
      <div class="player-overlay" id="playerOverlay" tabindex="0" role="button" aria-label="播放">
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
  `
}

function controlsMarkup() {
  return `
    <div class="player-bar">
      <div class="player-actions">
        <button type="button" class="btn btn-small" id="prevEp">上一集</button>
        <button type="button" class="btn btn-small" id="nextEp">下一集</button>
        <button type="button" class="btn btn-small btn-ghost" id="skipBtn" aria-expanded="false" aria-controls="skipPanel">片头片尾</button>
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
  `
}

function episodesMarkup() {
  return `
    <section class="episodes" id="episodeSection" hidden>
      <div class="ep-head">
        <div class="ep-title">
          <h2>选集</h2>
          <p id="epMeta"></p>
        </div>
        <button type="button" class="btn btn-small btn-ghost" id="epOrder">倒序</button>
      </div>
      <div class="ep-grid" id="episodeGrid" data-nav="grid"></div>
    </section>
  `
}

function detailTitleMarkup(group, remarks, favorite) {
  return `
    <div class="detail-title">
      <div class="detail-title-main">
        <h1>${esc(group.title)}</h1>
        <p class="detail-meta" id="detailMeta">${detailMetaBits(group, state.detailMeta)}</p>
        <p class="detail-remarks" id="detailRemarks"${remarks ? '' : ' hidden'}>${esc(remarks)}</p>
      </div>
      <button type="button" class="btn btn-ghost${favorite ? ' is-on' : ''}" id="detailFav">${favorite ? '★ 已收藏' : '☆ 收藏'}</button>
    </div>
  `
}

// 网页端：左播放器、右线路与测速面板，选集在播放器下方。
function webDetailMarkup(view) {
  return `
    <section class="detail">
      <div class="watch-layout">
        <div class="watch-main">
          ${playerMarkup(view.poster, view.overlayLabel, view.overlayNote)}
          ${controlsMarkup()}
          ${detailTitleMarkup(view.group, view.remarks, view.favorite)}
          ${episodesMarkup()}
        </div>
        <aside class="source-panel" id="altSources" aria-label="片源与线路" data-nav="column"></aside>
      </div>
    </section>
  `
}

// 电视端：标题与操作在播放器上方，片源和选集走抽屉，一屏放完。
function tvDetailMarkup(view) {
  const { group } = view
  return `
    <section class="detail">
      <button type="button" class="detail-back" id="detailBack">← 返回</button>

      <div class="detail-stage">
        ${playerMarkup(view.poster, view.overlayLabel, view.overlayNote)}
        ${controlsMarkup()}
      </div>

      <div class="detail-info">
        <div class="detail-poster-wrap">
          ${view.poster
            ? `<img class="detail-poster" src="${escAttr(view.poster)}" alt="" referrerpolicy="no-referrer">`
            : `<span class="detail-poster detail-poster-fallback">${esc(firstChar(group.title))}</span>`}
        </div>
        <div class="detail-copy">
          <p class="detail-kicker">片源聚合</p>
          <div class="detail-title">
            <div class="detail-title-main">
              <h1>${esc(group.title)}</h1>
              <p class="detail-meta" id="detailMeta">${detailMetaBits(group, state.detailMeta)}</p>
              <p class="detail-remarks" id="detailRemarks"${view.remarks ? '' : ' hidden'}>${esc(view.remarks)}</p>
            </div>
          </div>
          <div class="detail-actions" data-nav="row">
            <button type="button" class="btn btn-primary" id="detailPlay">${esc(view.overlayLabel)}</button>
            <button type="button" class="btn btn-ghost${view.favorite ? ' is-on' : ''}" id="detailFav">${view.favorite ? '★ 已收藏' : '☆ 收藏'}</button>
            <button type="button" class="btn btn-ghost" id="detailSourcesBtn">片源</button>
            <button type="button" class="btn btn-ghost" id="detailEpisodesBtn">选集</button>
          </div>
        </div>
      </div>
    </section>

    <aside class="detail-drawer" id="sourceDrawer" hidden>
      <button type="button" class="drawer-scrim" data-close-drawer tabindex="-1" aria-label="关闭片源面板"></button>
      <section class="drawer-panel" role="dialog" aria-modal="true" aria-label="片源与线路">
        <button type="button" class="drawer-close" data-close-drawer aria-label="关闭">×</button>
        <aside class="source-panel" id="altSources" aria-label="片源与线路" data-nav="column">
          <p class="drawer-empty">正在取线路…</p>
        </aside>
      </section>
    </aside>

    <aside class="detail-drawer" id="episodeDrawer" hidden>
      <button type="button" class="drawer-scrim" data-close-drawer tabindex="-1" aria-label="关闭选集"></button>
      <section class="drawer-panel" role="dialog" aria-modal="true" aria-label="选集">
        <button type="button" class="drawer-close" data-close-drawer aria-label="关闭">×</button>
        ${episodesMarkup()}
        <p class="drawer-empty">线路到达后显示选集</p>
      </section>
    </aside>
  `
}

function showDetail(group, meta, options = {}) {
  setTitle(group.title)
  resetOverlayHint()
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
  resetLineTesting()
  // 同名结果中途换成另一条记录时，用户刚点下的「播放」意图要保留
  state.playIntent = options.keepIntent ? state.playIntent : false
  state.lineIndex = 0
  state.episodeIndex = 0
  state.episodeOrder = 'asc'
  state.lineToken += 1
  state.player.tried = new Set()

  const resume = findWatch(group)
  const overlayLabel = resume ? `继续观看 · ${resume.episodeName || '正片'}` : '开始播放'
  const overlayNote = state.playIntent
    ? '线路到了自动播放，请稍候'
    : state.autoPlayOnTest
      ? '试播成功后直接播放'
      : resume ? '从上次看到的位置继续' : `从 ${group.sources.length} 个片源取线路，试播后自动选最快`
  const poster = posterSrc(group) || metaPosterUrl(state.detailMeta)
  const remarks = group.remarks || (state.detailMeta && state.detailMeta.remarks) || ''

  const favorite = isFavorite(groupKey(group))
  app.innerHTML = tvMode
    ? tvDetailMarkup({ group, poster, overlayLabel, overlayNote, remarks, favorite })
    : webDetailMarkup({ group, poster, overlayLabel, overlayNote, remarks, favorite })

  const overlay = document.getElementById('playerOverlay')
  overlay.style.backgroundImage = poster ? `url("${poster}")` : ''
  overlay.addEventListener('click', playInitial)

  document.getElementById('detailFav')?.addEventListener('click', () => toggleFavorite(group, true))
  document.getElementById('detailBack')?.addEventListener('click', () => {
    if (history.length > 1) history.back()
    else location.hash = '#/'
  })
  document.getElementById('detailPlay')?.addEventListener('click', () => {
    closeDetailDrawers(false)
    playInitial()
  })
  document.getElementById('detailSourcesBtn')?.addEventListener('click', event => {
    openDetailDrawer('sources', event.currentTarget)
  })
  document.getElementById('detailEpisodesBtn')?.addEventListener('click', event => {
    openDetailDrawer('episodes', event.currentTarget)
  })
  document.querySelectorAll('[data-close-drawer]').forEach(button => {
    button.addEventListener('click', () => closeDetailDrawers())
  })
  document.getElementById('episodeGrid').addEventListener('click', event => {
    if (event.target.closest('[data-ep]')) closeDetailDrawers(false)
  })

  const video = document.getElementById('mediaVideo')
  video.addEventListener('error', () => {
    if (state.player.playing) failover('视频加载失败')
  })
  video.addEventListener('playing', () => {
    hideLoading()
    setMessage('')
    // 真的出画面了，比任何试播结论都可信：把这条线路标成可播放
    const episode = state.lines[state.lineIndex] && state.lines[state.lineIndex].episodes[state.episodeIndex]
    markLineVerified(episode && episode.url, video.videoHeight)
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
    const retestBtn = event.target.closest('#retestBtn')
    if (retestBtn) {
      if (retestBtn.disabled) return
      state.tests = {}
      resetLineTesting()
      refreshLineViews()
      testLines()
      showToast('正在测全部线路')
      return
    }
    const loadBtn = event.target.closest('[data-load-source]')
    if (loadBtn) {
      const entry = (state.group ? state.group.sources : []).find(item => item.source.id === loadBtn.dataset.loadSource)
      if (!entry) return
      loadBtn.disabled = true
      loadLines(state.group, [entry])
      return
    }
    const lineBtn = event.target.closest('[data-line]')
    if (lineBtn) {
      closeDetailDrawers(false)
      pickAndPlayLine(Number(lineBtn.dataset.line))
    }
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

  updateOverlayLabel()
  if (!options.skipLoad) loadLines(group)
}

/* ---------------- 电视端点卡片直接播放 ---------------- */

// 电视上的常规操作是「选中就播」：点卡片不再先渲染详情页，而是只取当前片源的详情，
// 拿到线路就交给原生播放器全屏起播；选集、换线、画面比例都在播放器里完成。
// 取不到线路时回落到原来的详情页流程，不让用户卡在 loading 上。
let directToken = 0

function playDirect(title, year, meta) {
  if (!tvMode || !shell.available || !meta) return false
  const group = directGroup(title, year, meta)
  if (!group) return false
  const entry = directEntry(group, meta)
  if (!entry) return false

  const token = ++directToken
  const done = showDirectLoading(title || group.title, posterSrc(group) || metaPosterUrl(meta))
  directPlay(token, group, entry, meta)
    .catch(() => {})
    .finally(done)
  return true
}

async function directPlay(token, group, entry, meta) {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 12000)
  let data = null
  try {
    data = await getJSON(detailPath(entry), { signal: abort.signal })
  } catch {}
  clearTimeout(timer)
  if (token !== directToken) return

  const lines = directLines(data, entry)
  if (!lines.length) {
    openDirectFallback(group, meta)
    return
  }

  state.pendingGroup = null
  state.pendingMeta = null
  state.group = group
  state.detailMeta = meta
  state.detailQuery = { title: group.title, year: group.year || '' }
  state.detailSearchDone = true
  state.lines = lines
  state.lineFailures = []
  state.requestedSources = new Set([entry.source.id])
  state.linePending = new Set()
  state.resumeApplied = true
  state.resumePending = false
  state.resumeRecord = findWatch(group)
  state.linePicked = true
  state.lineManual = true
  state.autoPlayOnTest = false
  state.playIntent = true
  state.tests = {}
  state.testing = new Set()
  state.episodeOrder = 'asc'
  state.lineToken += 1
  state.routeToken += 1
  state.player.tried = new Set()

  const target = directTarget(lines, group)
  playEpisode(target.lineIndex, target.episodeIndex, { resumeTime: target.resumeTime })
  // playEpisode 会先清掉上一次的原生状态，标记要放在它之后
  state.directPlay = true
  // 起播之后再把这条片源的其它线路试一遍，播放失败时 failover 有依据
  testLines()
}

// 只保留可播放的线路；按页面同一套评分排序，m3u8/HTTPS 排前面。
function directLines(data, entry) {
  const raw = data && Array.isArray(data.lines) ? data.lines : []
  return raw
    .filter(line => line && Array.isArray(line.episodes) && line.episodes.length)
    .map(line => ({
      sourceId: entry.source.id,
      sourceName: entry.source.name,
      lineName: line.name || '线路',
      episodes: line.episodes,
      priority: entry.source.priority || 99
    }))
    .sort((a, b) => lineScore(b) - lineScore(a))
}

function directGroup(title, year, meta) {
  if (meta && meta.group && Array.isArray(meta.group.sources) && meta.group.sources.length) return meta.group
  const entry = directMetaEntry(meta)
  if (!entry) return null
  return buildGroups([entry], title || entry.item.name)[0] || null
}

function directMetaEntry(meta) {
  if (!meta || !meta.itemId) return null
  const source = state.sources.find(item => item.id === meta.sourceId) ||
    (meta.sourceUrl
      ? { id: meta.sourceId, name: meta.sourceName || '自定义片源', url: meta.sourceUrl, custom: true, priority: 99 }
      : null)
  if (!source) return null
  return {
    source,
    item: {
      id: meta.itemId,
      name: meta.title || '',
      year: meta.year || '',
      pic: meta.poster || '',
      type: meta.type || '',
      area: meta.area || '',
      remarks: meta.remarks || '',
      episodes: Number(meta.episodes) || 1,
      lines: Number(meta.lines) || 1
    }
  }
}

function directEntry(group, meta) {
  const sourceId = meta && meta.sourceId
  if (sourceId) {
    const hit = group.sources.find(entry => entry.source.id === sourceId)
    if (hit) return hit
  }
  const itemId = meta && meta.itemId
  if (itemId) {
    const hit = group.sources.find(entry => entry.item && entry.item.id === itemId)
    if (hit) return hit
  }
  return group.primary || group.sources[0] || null
}

// 有观看记录就回到上次那条线路和那一集；没有就从第一条线路的正片开始。
function directTarget(lines, group) {
  const record = findWatch(group)
  if (!record) return { lineIndex: 0, episodeIndex: 0, resumeTime: 0 }

  let lineIndex = lines.findIndex(line => line.sourceId === record.sourceId && line.lineName === record.lineName)
  if (lineIndex < 0) lineIndex = lines.findIndex(line => line.sourceId === record.sourceId)
  if (lineIndex < 0) lineIndex = 0

  const episodes = lines[lineIndex].episodes
  const number = episodeNumber(record.episodeName)
  let episodeIndex = number != null ? episodes.findIndex(episode => episodeNumber(episode.name) === number) : -1
  if (episodeIndex < 0) episodeIndex = episodes.findIndex(episode => episode.name === record.episodeName)
  if (episodeIndex < 0) episodeIndex = Math.min(record.episodeIndex || 0, episodes.length - 1)

  return {
    lineIndex,
    episodeIndex: Math.max(0, episodeIndex),
    resumeTime: record.time || 0
  }
}

function openDirectFallback(group, meta) {
  state.pendingGroup = group
  state.pendingMeta = meta
  const params = new URLSearchParams()
  if (group.year) params.set('year', group.year)
  const query = params.toString()
  location.hash = '#/detail/' + encodeURIComponent(group.title) + (query ? '?' + query : '')
}

function showDirectLoading(title, poster) {
  const box = document.createElement('div')
  box.className = 'tv-direct-loading'
  box.innerHTML = loadingStageMarkup(title, poster, `正在打开《${esc(title)}》`)
  document.body.appendChild(box)
  return () => box.remove()
}

// 电视端统一的等待画面：暗场 + 模糊海报 + 转圈 + 一行文字。
// 直点播放取线路和详情页找源共用同一套 UI，过程中只换文案，不换画面。
function loadingStageMarkup(title, poster, note, textId) {
  return `
    ${poster ? `<img class="tv-direct-poster" src="${escAttr(poster)}" alt="" referrerpolicy="no-referrer">` : ''}
    <div class="tv-direct-copy">
      <span class="spinner"></span>
      <p${textId ? ` id="${textId}"` : ''}>${esc(note)}</p>
    </div>
  `
}
