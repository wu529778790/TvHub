const STORAGE = {
  sources: 'tvhub:sources:v1',
  favorites: 'tvhub:favorites:v1',
  watch: 'tvhub:watch:v1',
  history: 'tvhub:history:v1',
  skip: 'tvhub:skip:v1'
}

const SEARCH_CONCURRENCY = 6
const DETAIL_CONCURRENCY = 8

const CURATED = [
  { q: '星际穿越', title: '星际穿越', meta: '2014 · 科幻', hue: 32 },
  { q: '沙丘2', title: '沙丘 2', meta: '2024 · 科幻', hue: 18 },
  { q: '流浪地球2', title: '流浪地球 2', meta: '2023 · 科幻', hue: 204 },
  { q: '霸王别姬', title: '霸王别姬', meta: '1993 · 剧情', hue: 348 },
  { q: '无间道', title: '无间道', meta: '2002 · 犯罪', hue: 258 },
  { q: '让子弹飞', title: '让子弹飞', meta: '2010 · 喜剧', hue: 44 },
  { q: '庆余年', title: '庆余年', meta: '2019 · 剧集', hue: 168 },
  { q: '繁花', title: '繁花', meta: '2023 · 剧集', hue: 318 },
  { q: '漫长的季节', title: '漫长的季节', meta: '2023 · 剧集', hue: 210 },
  { q: '狂飙', title: '狂飙', meta: '2023 · 剧集', hue: 2 },
  { q: '三体', title: '三体', meta: '2023 · 剧集', hue: 190 },
  { q: '千与千寻', title: '千与千寻', meta: '2001 · 动画', hue: 284 },
  { q: '蜘蛛侠：纵横宇宙', title: '蜘蛛侠：纵横宇宙', meta: '2023 · 动画', hue: 152 },
  { q: '周处除三害', title: '周处除三害', meta: '2023 · 犯罪', hue: 22 },
  { q: '看不见的客人', title: '看不见的客人', meta: '2016 · 悬疑', hue: 240 },
  { q: '沉默的真相', title: '沉默的真相', meta: '2020 · 剧集', hue: 300 },
  { q: '请回答1988', title: '请回答 1988', meta: '2015 · 剧集', hue: 92 },
  { q: '老友记', title: '老友记', meta: '1994 · 剧集', hue: 334 }
]

const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.4v13.2L19 12z"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
}

const state = {
  sources: [],
  sourcesVersion: 0,
  sourcesError: '',
  search: null,
  searchToken: 0,
  searchAbort: null,
  groupsAll: [],
  visibleGroups: [],
  filters: { type: '', year: '' },
  sort: 'relevance',
  episodeOrder: 'asc',
  pendingGroup: null,
  pendingMeta: null,
  group: null,
  detailMeta: null,
  detailQuery: null,
  detailAbort: null,
  detailSearchDone: false,
  lines: [],
  lineFailures: [],
  requestedSources: new Set(),
  linePending: new Set(),
  resumeApplied: false,
  resumePending: false,
  resumeRecord: null,
  linePicked: false,
  playIntent: false,
  autoPlayOnTest: false,
  lineIndex: 0,
  episodeIndex: 0,
  tests: {},
  testing: new Set(),
  testToken: 0,
  lineManual: false,
  lineToken: 0,
  routeToken: 0,
  favorites: [],
  watch: [],
  history: [],
  skip: { auto: true, points: {} },
  listScroll: 0,
  listScrollHash: '',
  discoverHtml: '',
  discoverProvider: '',
  boardToken: 0,
  boardCache: null,
  currentRoute: '',
  player: { token: 0, hls: null, timer: null, playing: false, kind: '', tried: new Set(), lastSave: 0, outroDone: false }
}

const app = document.getElementById('app')

/* ---------------- boot ---------------- */

init()

async function init() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
  state.favorites = readList(STORAGE.favorites, isRecord)
  state.watch = readList(STORAGE.watch, isRecord)
  state.history = readList(STORAGE.history, item => typeof item === 'string').slice(0, 8)
  state.skip = readSkip()
  bindGlobal()
  await loadSources()
  route()
}

async function loadSources() {
  try {
    const res = await fetch('/api/sources', { headers: { Accept: 'application/json' } })
    const data = await res.json()
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || '片源列表加载失败')
    state.sourcesVersion = data.version || 1
    const stored = readJSON(STORAGE.sources, null)
    state.sources = mergeSources(stored, data.sources || [])
    state.sourcesError = ''
    persistSources()
  } catch (error) {
    state.sourcesError = error.message || '片源列表加载失败'
    const stored = readJSON(STORAGE.sources, null)
    state.sources = Array.isArray(stored && stored.list) ? stored.list : []
  }
}

function mergeSources(stored, defaults) {
  const storedList = Array.isArray(stored && stored.list) ? stored.list : []
  if (stored && stored.version === state.sourcesVersion && storedList.length) {
    return storedList.map(source => ({ ...source }))
  }

  const byId = new Map(storedList.map(source => [source.id, source]))
  const byUrl = new Map(storedList.map(source => [normalizeUrl(source.url), source]))
  const merged = defaults.map(defaultSource => {
    const old = byId.get(defaultSource.id) || byUrl.get(normalizeUrl(defaultSource.url))
    return {
      ...defaultSource,
      builtin: true,
      enabled: old ? old.enabled !== false : defaultSource.enabled !== false,
      priority: old && old.priority ? old.priority : defaultSource.priority
    }
  })

  for (const old of storedList) {
    if (!old.custom) continue
    if (merged.some(item => normalizeUrl(item.url) === normalizeUrl(old.url))) continue
    merged.push({ ...old, custom: true })
  }
  return merged
}

function persistSources() {
  writeJSON(STORAGE.sources, {
    version: state.sourcesVersion,
    list: state.sources.map(source => ({
      id: source.id,
      name: source.name,
      url: source.url,
      priority: source.priority,
      enabled: source.enabled !== false,
      note: source.note || '',
      custom: !!source.custom,
      builtin: !!source.builtin
    }))
  })
}

/* ---------------- routing ---------------- */

function route() {
  const raw = location.hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = raw.split('?')
  const parts = pathPart.split('/').filter(Boolean).map(safeDecode)
  const view = parts[0] || 'home'
  const nav = view === 'library' ? 'library' : view === 'sources' ? 'sources' : 'home'

  // 顶部搜索框是全站唯一入口：搜索结果页回填当前关键词，其他页面清空
  const globalKeyword = document.getElementById('globalKeyword')
  if (globalKeyword) globalKeyword.value = view === 'search' ? parts[1] || '' : ''

  // 离开榜单前记下滚动位置，返回时连已加载的页一起还原
  if (/^#\/board\//.test(state.currentRoute) && state.boardCache && document.getElementById('boardGrid')) {
    state.boardCache.scroll = window.scrollY
  }
  state.currentRoute = location.hash

  if (view !== 'detail') {
    state.pendingMeta = null
    if (state.detailAbort) {
      state.detailAbort.abort()
      state.detailAbort = null
    }
  }

  document.body.classList.toggle('is-detail', view === 'detail')

  document.querySelectorAll('.nav a').forEach(link => {
    link.classList.toggle('active', link.dataset.nav === nav)
  })

  const tab = view === 'library' ? 'library' : view === 'sources' ? 'sources' : view === 'search' ? 'search' : 'home'
  document.querySelectorAll('.tabbar [data-tab]').forEach(item => {
    const active = item.dataset.tab === tab
    item.classList.toggle('active', active)
    if (active) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  })

  stopPlayer()

  const canRestore = view === 'search' || view === 'library'
  const restore = canRestore && state.listScrollHash === location.hash ? state.listScroll : null
  if (restore == null) window.scrollTo({ top: 0, behavior: 'instant' })

  if (!parts.length) return renderHome()
  if (view === 'search') {
    const result = renderSearch(parts[1] || '')
    if (restore != null) {
      state.listScrollHash = ''
      requestAnimationFrame(() => window.scrollTo({ top: restore, behavior: 'instant' }))
    }
    return result
  }
  if (view === 'detail') return renderDetailRoute(parts[1] || '', new URLSearchParams(queryPart || '').get('year') || '')
  if (view === 'board') return renderBoard(parts[1] || '')
  if (view === 'library') {
    const result = renderLibrary()
    if (restore != null) {
      state.listScrollHash = ''
      requestAnimationFrame(() => window.scrollTo({ top: restore, behavior: 'instant' }))
    }
    return result
  }
  if (view === 'sources') return renderSources()
  return renderHome()
}

function bindGlobal() {
  window.addEventListener('hashchange', route)

  // 海报加载失败时移除 img，露出模板里的首字占位。
  // 用文档级捕获监听代替内联 onerror，CSP 才能把 script-src 收到 'self'。
  document.addEventListener('error', event => {
    const target = event.target
    if (target && target.tagName === 'IMG') target.remove()
  }, true)

  const header = document.querySelector('.site-header')
  const onScroll = () => header && header.classList.toggle('is-scrolled', window.scrollY > 8)
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()

  const globalForm = document.getElementById('globalSearch')
  const globalKeyword = document.getElementById('globalKeyword')
  if (globalForm) {
    globalForm.addEventListener('submit', event => {
      event.preventDefault()
      goSearch(globalKeyword ? globalKeyword.value : '')
    })
  }

  const focusSearchInput = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    if (!globalKeyword) return
    globalKeyword.focus()
    globalKeyword.select()
  }

  const tabSearch = document.getElementById('tabSearch')
  if (tabSearch) {
    tabSearch.addEventListener('click', focusSearchInput)
  }

  window.addEventListener('pagehide', flushProgress)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushProgress()
  })
}

/* ---------------- home ---------------- */

function renderHome() {
  setTitle('')
  const enabled = enabledSources()
  const hasSources = enabled.length > 0
  const resume = state.watch.slice(0, 6)

  app.innerHTML = `
    ${resume.length ? `
      <section class="section home-resume">
        <div class="section-head">
          <div><p class="kicker">接着看</p><h2>继续观看</h2></div>
          <a class="shelf-more" href="#/library">全部记录 ${ICONS.arrow}</a>
        </div>
        <div class="home-resume-track">
          ${resume.map((record, index) => resumeCard(record, index)).join('')}
        </div>
      </section>
    ` : ''}

    <section class="section" id="discoverSection">
      <div class="section-head">
        <div><p class="kicker">发现</p><h2>这周大家在看什么</h2></div>
        <p class="section-note" id="discoverNote">片单来自公开榜单，点一张直接找片源</p>
      </div>
      <div class="discover-body" id="discoverBody">
        ${skeletonShelves()}
      </div>
    </section>

    <section class="section">
      <div class="how-grid">
        <div class="how-card">
          <b>01 / SEARCH</b>
          <h3>一次搜索，多源并发</h3>
          <p>同时查询已启用的采集接口，结果按片名和年份合并，重复资源只留一张卡。</p>
        </div>
        <div class="how-card">
          <b>02 / COMPARE</b>
          <h3>线路摆在一起比</h3>
          <p>同一个片子可能有十几条线路。优先直连 m3u8，播放失败自动换下一条。</p>
        </div>
        <div class="how-card">
          <b>03 / RESUME</b>
          <h3>进度留在浏览器</h3>
          <p>不需要账号。收藏、看到第几集、播放到哪里，都只存在你的本机。</p>
        </div>
      </div>
    </section>
  `

  app.querySelectorAll('[data-q]').forEach(button => {
    button.addEventListener('click', () => goSearch(button.dataset.q))
  })

  app.querySelectorAll('[data-resume]').forEach(card => {
    card.addEventListener('click', () => {
      const record = resume[Number(card.dataset.resume)]
      if (!record) return
      openTitle(record.title, record.year, {
        title: record.title,
        year: record.year,
        poster: record.poster,
        sourceId: record.sourceId,
        type: record.type,
        remarks: record.remarks
      })
    })
  })

  if (!hasSources && state.sourcesError) {
    setTimeout(() => showToast(state.sourcesError), 300)
  }

  loadDiscover(document.getElementById('discoverBody'))
}

function resumeCard(record, index) {
  const percent = Math.round(Math.min(1, Math.max(0, record.progress || 0)) * 100)
  const cover = record.poster ? imageUrl(record.poster, record.sourceId) : ''
  return `
    <button type="button" class="resume-card" data-resume="${index}" aria-label="继续观看《${escAttr(record.title)}》">
      <span class="resume-poster">
        <span class="resume-fallback">${esc(firstChar(record.title))}</span>
        ${cover ? `<img src="${escAttr(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        ${record.episodeName ? `<b class="resume-ep">${esc(record.episodeName)}</b>` : ''}
        <span class="resume-play" aria-hidden="true">${ICONS.play}</span>
        ${percent ? `<span class="resume-progress"><i style="width:${percent}%"></i></span>` : ''}
      </span>
      <span class="resume-title">${esc(record.title)}</span>
      <span class="resume-meta">${percent ? `看到 ${percent}%` : '未开始'}</span>
    </button>
  `
}

function skeletonShelves() {
  return `
    <div class="shelf shelf-skeleton">
      <div class="shelf-head"><h3>正在取片单…</h3></div>
      <div class="shelf-track">
        ${Array.from({ length: 8 }, (_, index) => `<span class="skeleton-poster" style="animation-delay:${index * 70}ms"></span>`).join('')}
      </div>
    </div>
  `
}

async function loadDiscover(container) {
  if (!container) return

  if (state.discoverHtml) {
    container.innerHTML = state.discoverHtml
    bindShelf(container)
    applyDiscoverNote()
    return
  }

  try {
    const response = await fetch('/api/discover', { headers: { Accept: 'application/json' } })
    const data = await response.json()
    if (!response.ok || !data || data.ok === false) throw new Error((data && data.error) || '榜单加载失败')
    const sections = (data.sections || []).filter(section => section.items && section.items.length >= 3)
    if (!sections.length) throw new Error('榜单为空')

    state.discoverHtml = sections.map(shelfMarkup).join('')
    state.discoverProvider = data.provider || ''
    if (!container.isConnected) return
    container.innerHTML = state.discoverHtml
    bindShelf(container)
    applyDiscoverNote()
  } catch {
    if (!container.isConnected) return
    container.innerHTML = `<div class="curated-grid">${CURATED.map(curatedCard).join('')}</div>`
    const note = document.getElementById('discoverNote')
    if (note) note.textContent = '榜单暂时取不到，先看编辑片单'
    container.querySelectorAll('[data-q]').forEach(button => {
      button.addEventListener('click', () => goSearch(button.dataset.q))
    })
  }
}

function applyDiscoverNote() {
  const note = document.getElementById('discoverNote')
  if (!note) return
  const provider = state.discoverProvider === 'tmdb' ? 'TMDB' : state.discoverProvider === 'douban' ? '豆瓣' : '公开'
  note.textContent = `片单来自${provider}榜单，点一张直接找片源`
}

function shelfMarkup(section) {
  const total = Number(section.total) || 0
  const moreLabel = total && total <= 300 ? `全部 ${total}` : '查看全部'
  const href = '#/board/' + encodeURIComponent(section.id)
  return `
    <div class="shelf">
      <div class="shelf-head">
        <h3>${esc(section.title)}</h3>
        <div class="shelf-head-side">
          ${section.note ? `<span>${esc(section.note)}</span>` : ''}
          <a class="shelf-more" href="${href}">${moreLabel} ${ICONS.arrow}</a>
        </div>
      </div>
      <div class="shelf-track">
        ${section.items.map(shelfCard).join('')}
        <a class="shelf-card shelf-more-card" href="${href}" aria-label="${escAttr(moreLabel + '：' + section.title)}">
          <span class="shelf-poster shelf-more-poster">
            <span class="shelf-more-arrow">${ICONS.arrow}</span>
            <b>${moreLabel}</b>
            <small>${total ? total + ' 部' : '完整榜单'}</small>
          </span>
          <span class="shelf-name">${moreLabel}</span>
          <span class="shelf-meta">在完整榜单里挑</span>
        </a>
      </div>
    </div>
  `
}

function shelfCard(item, index) {
  const cover = item.cover ? `/api/img?u=${encodeURIComponent(item.cover)}&r=douban` : ''
  const meta = [item.year, item.area || item.genres].filter(Boolean).join(' · ')
  const tag = item.episodes || (item.kind === 'tv' ? '剧集' : '电影')
  return `
    <button type="button" class="shelf-card" data-title="${escAttr(item.title)}" data-year="${escAttr(item.year || '')}" data-poster="${escAttr(item.cover || '')}" data-rate="${escAttr(item.rate || '')}" data-type="${escAttr(item.genres || '')}" data-area="${escAttr(item.area || '')}" data-remarks="${escAttr(item.episodes || '')}" style="animation-delay:${Math.min(index * 40, 320)}ms" aria-label="在片源里找《${escAttr(item.title)}》">
      <span class="shelf-poster">
        <span class="shelf-fallback">${esc(firstChar(item.title))}</span>
        ${cover ? `<img src="${escAttr(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        ${item.rank ? `<b class="shelf-rank">${item.rank}</b>` : ''}
        ${item.rate ? `<b class="shelf-rate">${item.rate.toFixed(1)}</b>` : ''}
        <span class="shelf-tag">${esc(tag)}</span>
      </span>
      <span class="shelf-name">${esc(item.title)}</span>
      <span class="shelf-meta">${esc(meta || '年份未知')}</span>
    </button>
  `
}

function bindShelf(container) {
  container.querySelectorAll('.shelf-card:not(.shelf-more-card)').forEach(card => {
    card.addEventListener('click', () => openTitle(card.dataset.title, card.dataset.year, {
      title: card.dataset.title,
      year: card.dataset.year,
      poster: card.dataset.poster,
      rate: Number(card.dataset.rate) || 0,
      type: card.dataset.type,
      area: card.dataset.area,
      remarks: card.dataset.remarks
    }))
  })
}

function curatedCard(item, index) {
  return `
    <button type="button" class="curated-card" data-q="${escAttr(item.q)}" style="--hue:${item.hue}">
      <span class="curated-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="curated-title">${esc(item.title)}</span>
      <span class="curated-meta">${esc(item.meta)}</span>
      <span class="curated-go">搜索 ${ICONS.arrow}</span>
    </button>
  `
}

/* ---------------- boards ---------------- */

function renderBoard(boardId) {
  const id = String(boardId || '').trim()
  if (!id) {
    location.hash = '#/'
    return
  }

  const token = ++state.boardToken
  const cached = state.boardCache && state.boardCache.id === id ? state.boardCache : null
  setTitle(cached && cached.title ? cached.title : '榜单')

  app.innerHTML = `
    <section class="board-page">
      <a class="back-btn" href="#/">← 返回发现</a>
      <div class="page-head board-head">
        <h1 id="boardTitle">${esc((cached && cached.title) || '榜单')}</h1>
        <p id="boardNote">${cached ? esc(boardNoteText(cached)) : '正在加载完整榜单…'}</p>
      </div>
      <div class="board-grid" id="boardGrid">${cached ? cached.items.map((item, index) => boardCard(item, index)).join('') : boardSkeleton(12)}</div>
      <div class="board-foot" id="boardFoot"></div>
    </section>
  `

  const grid = document.getElementById('boardGrid')
  const foot = document.getElementById('boardFoot')
  const titleBox = document.getElementById('boardTitle')
  const noteBox = document.getElementById('boardNote')

  let page = cached ? cached.page : 0
  let total = cached ? cached.total : 0
  let loaded = cached ? cached.items.length : 0
  let itemsSoFar = cached ? cached.items.slice() : []
  let loading = false
  let hasMore = cached ? cached.hasMore : true

  grid.addEventListener('click', event => {
    const card = event.target.closest('[data-board-title]')
    if (!card) return
    openTitle(card.dataset.boardTitle, card.dataset.boardYear, {
      title: card.dataset.boardTitle,
      year: card.dataset.boardYear,
      poster: card.dataset.boardPoster,
      rate: Number(card.dataset.boardRate) || 0,
      type: card.dataset.boardType,
      area: card.dataset.boardArea,
      remarks: card.dataset.boardRemarks
    })
  })

  function renderFoot() {
    if (!foot) return
    if (hasMore) {
      foot.innerHTML = `<button type="button" class="btn btn-small" id="boardMore">加载更多${total ? `（已显示 ${loaded} / ${total}）` : ''}</button>`
      document.getElementById('boardMore')?.addEventListener('click', loadNext)
      return
    }
    foot.innerHTML = loaded ? `<span class="board-done">已显示全部 ${loaded} 部</span>` : ''
  }

  async function loadNext() {
    if (loading || !hasMore) return
    loading = true
    foot.innerHTML = `<span class="board-loading"><span class="spinner"></span>${loaded ? '加载更多…' : '正在取榜单…'}</span>`

    try {
      const params = new URLSearchParams({ board: id, page: String(page + 1), size: '60' })
      const data = await getJSON('/api/board?' + params)
      if (token !== state.boardToken || !grid.isConnected) return

      page = Number(data.page) || page + 1
      total = Number(data.total) || total
      hasMore = !!data.hasMore

      if (titleBox) titleBox.textContent = data.title || '榜单'
      if (noteBox) noteBox.textContent = boardNoteText(data)

      if (!loaded) {
        setTitle(data.title || '榜单')
        grid.innerHTML = ''
      }

      const items = Array.isArray(data.items) ? data.items : []
      grid.insertAdjacentHTML('beforeend', items.map((item, index) => boardCard(item, loaded + index)).join(''))
      loaded += items.length
      itemsSoFar = itemsSoFar.concat(items)

      if (!loaded) {
        grid.innerHTML = '<div class="empty board-empty"><p>这个榜单暂时没有内容。</p></div>'
        foot.innerHTML = ''
        return
      }

      state.boardCache = {
        id,
        title: data.title || id,
        note: data.note || '',
        provider: data.provider || '',
        items: itemsSoFar,
        page,
        total,
        hasMore,
        scroll: 0
      }
      renderFoot()
    } catch (error) {
      if (token !== state.boardToken || !grid.isConnected) return
      if (!loaded) {
        grid.innerHTML = `<div class="empty board-empty"><p>${esc(error.message || '榜单暂时取不到')}</p></div>`
      }
      foot.innerHTML = '<button type="button" class="btn btn-small" id="boardRetry">重新加载</button>'
      document.getElementById('boardRetry')?.addEventListener('click', loadNext)
    } finally {
      loading = false
    }
  }

  if (cached) {
    renderFoot()
    requestAnimationFrame(() => {
      if (token === state.boardToken) window.scrollTo({ top: cached.scroll || 0, behavior: 'instant' })
    })
  } else {
    loadNext()
  }
}

function boardNoteText(data) {
  return [data.note, data.total ? `共 ${data.total} 部` : '', data.provider === 'tmdb' ? 'TMDB' : '豆瓣']
    .filter(Boolean)
    .join(' · ')
}

function boardCard(item, index) {
  const referer = /^https:\/\/img\d*\.doubanio\.com\//i.test(item.cover || '') ? 'douban' : ''
  const cover = item.cover ? imageUrl(item.cover, referer) : ''
  const meta = [item.year, item.area || item.genres].filter(Boolean).join(' · ')
  const rank = Number(item.rank) || index + 1
  const tag = item.episodes || (item.kind === 'tv' ? '剧集' : '电影')
  return `
    <button type="button" class="shelf-card board-card" data-board-title="${escAttr(item.title)}" data-board-year="${escAttr(item.year || '')}" data-board-poster="${escAttr(item.cover || '')}" data-board-rate="${escAttr(item.rate || '')}" data-board-type="${escAttr(item.genres || '')}" data-board-area="${escAttr(item.area || '')}" data-board-remarks="${escAttr(item.episodes || '')}" style="animation-delay:${Math.min((index % 20) * 30, 300)}ms" aria-label="在片源里找《${escAttr(item.title)}》">
      <span class="shelf-poster">
        <span class="shelf-fallback">${esc(firstChar(item.title))}</span>
        ${cover ? `<img src="${escAttr(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <b class="shelf-rank">${rank}</b>
        ${item.rate ? `<b class="shelf-rate">${item.rate.toFixed(1)}</b>` : ''}
        <span class="shelf-tag">${esc(tag)}</span>
      </span>
      <span class="shelf-name">${esc(item.title)}</span>
      <span class="shelf-meta">${esc(meta || '年份未知')}</span>
    </button>
  `
}

function boardSkeleton(count) {
  return Array.from({ length: count }, (_, index) => (
    `<span class="skeleton-poster board-skeleton" style="animation-delay:${index * 40}ms"></span>`
  )).join('')
}

function goSearch(keyword) {
  const value = String(keyword || '').trim()
  if (!value) {
    showToast('先输入一个片名')
    return
  }
  rememberKeyword(value)
  const next = '#/search/' + encodeURIComponent(value)
  if (location.hash === next) {
    renderSearch(value, { force: true })
  } else {
    location.hash = next
  }
}

/* ---------------- search ---------------- */

function renderSearch(keyword, options = {}) {
  const query = String(keyword || '').trim()
  if (!query) {
    location.hash = '#/'
    return
  }

  const reuse = state.search && state.search.keyword === query && !options.force
  if (!reuse) {
    startSearch(query)
  }
  setTitle('搜索 ' + query)

  app.innerHTML = `
    <section class="search-view">
      <div class="search-head">
        <p class="kicker">搜索结果</p>
        <h1>${esc(query)}</h1>
      </div>

      <div class="search-meta">
        <p class="search-status" id="searchStatus"></p>
        <div class="source-dots" id="sourceDots"></div>
      </div>

      <div class="search-tools" id="filterBar" hidden></div>
      <div class="poster-grid" id="resultGrid" data-keyword="${escAttr(query)}"></div>
      <details class="error-box" id="errorBox" hidden></details>
    </section>
  `

  const grid = document.getElementById('resultGrid')
  grid.addEventListener('click', event => {
    const favorite = event.target.closest('[data-fav]')
    if (favorite) {
      const group = state.visibleGroups[Number(favorite.dataset.fav)]
      if (group) toggleFavorite(group)
      return
    }
    const card = event.target.closest('[data-group]')
    if (card) {
      const group = state.visibleGroups[Number(card.dataset.group)]
      if (group) openGroup(group)
    }
  })
  grid.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const card = event.target.closest('[data-group]')
    if (!card) return
    event.preventDefault()
    const group = state.visibleGroups[Number(card.dataset.group)]
    if (group) openGroup(group)
  })

  paintSearch(true)
}

function startSearch(keyword) {
  if (state.searchAbort) state.searchAbort.abort()
  const abort = new AbortController()
  state.searchAbort = abort
  const token = ++state.searchToken
  const sources = enabledSources()

  state.search = {
    keyword,
    items: [],
    errors: [],
    status: new Map(),
    done: 0,
    total: sources.length,
    startedAt: Date.now(),
    finished: sources.length === 0,
    fallbackQueries: new Set(),
    token
  }

  if (!sources.length) return

  runPool(sources, SEARCH_CONCURRENCY, async source => {
    if (token !== state.searchToken) return
    try {
      const data = await getJSON(searchPath(source, keyword), { signal: abort.signal })
      if (token !== state.searchToken) return
      if (data.fallbackQuery) state.search.fallbackQueries.add(data.fallbackQuery)
      for (const item of data.items || []) {
        if (!item || !item.name) continue
        state.search.items.push({ source, item })
      }
      state.search.status.set(source.id, (data.items || []).length ? 'ok' : 'empty')
    } catch (error) {
      if (error.name === 'AbortError' || token !== state.searchToken) return
      state.search.status.set(source.id, 'error')
      state.search.errors.push({ source, message: error.message || '请求失败', code: error.code || '' })
    } finally {
      if (token === state.searchToken) {
        state.search.done += 1
        paintSearch()
      }
    }
  }).then(() => {
    if (token !== state.searchToken) return
    state.search.finished = true
    state.search.elapsed = (Date.now() - state.search.startedAt) / 1000
    paintSearch(true)
  })
}

let paintFrame = 0

function paintSearch(immediate) {
  if (!state.search) return
  const grid = document.getElementById('resultGrid')
  if (!grid || grid.dataset.keyword !== state.search.keyword) return

  if (immediate) {
    if (paintFrame) cancelAnimationFrame(paintFrame)
    paintFrame = 0
    renderAll()
    return
  }

  if (paintFrame) return
  paintFrame = requestAnimationFrame(() => {
    paintFrame = 0
    renderAll()
  })
}

function renderAll() {
  state.groupsAll = buildGroups(state.search.items, state.search.keyword)
  const keywordKey = baseTitle(state.search.keyword)
  state.search.fuzzy = state.groupsAll.length > 0 && state.groupsAll.every(group => relevanceOf(group, keywordKey) >= 3)
  renderFilters()
  renderResults()
  renderSearchStatus()
  renderDots()
  renderErrors()
}

function buildGroups(entries, keyword) {
  const byTitle = new Map()
  for (const entry of entries) {
    if (!entry || !entry.item) continue
    const title = baseTitle(entry.item.name) || entry.item.name
    if (!byTitle.has(title)) byTitle.set(title, [])
    byTitle.get(title).push(entry)
  }

  const groups = []
  for (const list of byTitle.values()) {
    const years = [...new Set(list.map(entry => entry.item.year).filter(Boolean))]
    const buckets = new Map()
    for (const entry of list) {
      const year = entry.item.year || (years.length === 1 ? years[0] : '')
      const bucketKey = year || '?'
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, [])
      buckets.get(bucketKey).push(entry)
    }
    for (const [bucketKey, bucket] of buckets) {
      const group = makeGroup(bucket, bucketKey === '?' ? '' : bucketKey)
      if (group) groups.push(group)
    }
  }

  const keywordKey = baseTitle(keyword)
  const scored = groups.map(group => ({ group, relevance: relevanceOf(group, keywordKey) }))
  const precise = scored.filter(item => item.relevance < 3)
  const related = scored.filter(item => sharesKeyword(item.group.title, keyword))
  const list = precise.length ? precise : related

  list.sort((a, b) => {
    if (a.relevance !== b.relevance) return a.relevance - b.relevance
    if (b.group.sources.length !== a.group.sources.length) return b.group.sources.length - a.group.sources.length
    return (b.group.year || '').localeCompare(a.group.year || '')
  })

  return list.map(item => item.group)
}

function makeGroup(entries, year) {
  const bySource = new Map()
  for (const entry of entries) {
    const current = bySource.get(entry.source.id)
    if (!current || betterItem(entry.item, current.item)) bySource.set(entry.source.id, entry)
  }

  const sources = [...bySource.values()]
    .map(entry => ({ source: entry.source, item: entry.item }))
    .sort((a, b) => (a.source.priority || 99) - (b.source.priority || 99))

  if (!sources.length) return null

  const primary = sources
    .slice()
    .sort((a, b) => (b.item.episodes || 0) - (a.item.episodes || 0) || (a.source.priority || 99) - (b.source.priority || 99))[0]

  const posterEntry = sources.find(entry => entry.item.pic && /^https:/i.test(entry.item.pic)) || sources.find(entry => entry.item.pic)

  const type = sources.map(entry => entry.item.type).find(Boolean) || ''
  const area = sources.map(entry => entry.item.area).find(Boolean) || ''
  const remarks = primary.item.remarks || sources.map(entry => entry.item.remarks).find(Boolean) || ''

  return {
    title: primary.item.name,
    year: year || primary.item.year || '',
    type,
    area,
    remarks,
    poster: posterEntry ? posterEntry.item.pic : '',
    sources,
    primary
  }
}

function betterItem(next, current) {
  const nextEpisodes = next.episodes || 0
  const currentEpisodes = current.episodes || 0
  if (nextEpisodes !== currentEpisodes) return nextEpisodes > currentEpisodes
  return (next.lines || 0) > (current.lines || 0)
}

function relevanceOf(group, keywordKey) {
  if (!keywordKey) return 0
  const title = baseTitle(group.title)
  if (title === keywordKey) return 0
  if (title.startsWith(keywordKey)) return 1
  if (title.includes(keywordKey)) return 2
  if (String(group.title).toLowerCase().includes(keywordKey)) return 2
  return 3
}

// 没有精确结果时，至少要有片名片段重合，避免把完全无关的条目也摆上来。
function sharesKeyword(title, keyword) {
  const left = baseTitle(title)
  const right = baseTitle(keyword)
  if (!left || !right) return false
  if (left.includes(right) || right.includes(left)) return true
  if (right.length < 2) return false

  const grams = new Set()
  for (let index = 0; index + 2 <= right.length; index += 1) grams.add(right.slice(index, index + 2))

  let hits = 0
  for (let index = 0; index + 2 <= left.length; index += 1) {
    if (grams.has(left.slice(index, index + 2))) hits += 1
  }
  return right.length <= 4 ? hits >= 1 : hits >= 2
}

function renderSearchStatus() {
  const status = document.getElementById('searchStatus')
  if (!status || !state.search) return

  const total = state.search.total
  const done = state.search.done
  const count = state.groupsAll.length
  const seconds = state.search.finished
    ? ((state.search.elapsed || 0).toFixed(state.search.elapsed > 9 ? 0 : 1))
    : ((Date.now() - state.search.startedAt) / 1000).toFixed(1)
  const fallback = state.search.fallbackQueries && state.search.fallbackQueries.size
    ? ` · 已扩展「${esc([...state.search.fallbackQueries][0])}」`
    : ''

  if (!total) {
    status.innerHTML = '没有启用的片源，去 <a href="#/sources" style="color:var(--accent)">片源管理</a> 打开几个'
    return
  }

  if (state.search.finished) {
    status.innerHTML = count
      ? `找到 <strong>${count}</strong> 部 · ${done}/${total} 个片源 · ${seconds}s${fallback}`
      : `没有搜到《${esc(state.search.keyword)}》 · ${done}/${total} 个片源 · ${seconds}s`
  } else {
    status.innerHTML = `正在搜索 <strong>${done}/${total}</strong> 个片源 · 已找到 ${count} 部 · ${seconds}s${fallback}`
  }
}

function renderDots() {
  const box = document.getElementById('sourceDots')
  if (!box || !state.search) return
  const sources = enabledSources()
  // 只在片源列表变化时重建节点，其余情况原地改状态，避免整排点反复闪动
  const signature = sources.map(source => source.id).join('|')
  if (box.dataset.signature !== signature) {
    box.innerHTML = sources.map(source => `<span class="dot" title="${escAttr(source.name)}"></span>`).join('')
    box.dataset.signature = signature
  }
  sources.forEach((source, index) => {
    const node = box.children[index]
    if (!node) return
    const status = state.search.status.get(source.id) || 'pending'
    const className = `dot ${dotClass(status)}`
    if (node.className !== className) node.className = className
    const title = `${source.name}：${statusText(status)}`
    if (node.title !== title) node.title = title
  })
}

// empty 会与全局空状态样式 .empty 撞名，这里做一次映射
function dotClass(status) {
  return status === 'empty' ? 'noresult' : status
}

function statusText(status) {
  if (status === 'ok') return '有结果'
  if (status === 'empty') return '无结果'
  if (status === 'error') return '失败'
  return '搜索中'
}

const ERROR_REASON_LABELS = {
  timeout: '超时',
  network: '网络错误',
  upstream: '源站异常',
  bad_payload: '数据异常',
  too_large: '响应过大',
  not_found: '无此条目'
}

function errorReasonLabel(code) {
  return ERROR_REASON_LABELS[code] || '请求失败'
}

function renderErrors() {
  const box = document.getElementById('errorBox')
  if (!box || !state.search) return
  if (!state.search.errors.length) {
    box.hidden = true
    return
  }

  const counts = new Map()
  for (const item of state.search.errors) {
    const label = errorReasonLabel(item.code)
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  const summary = [...counts.entries()]
    .map(([label, count]) => (count > 1 ? `${label} ${count}` : label))
    .join(' · ')

  box.hidden = false
  box.innerHTML = `
    <summary>${state.search.errors.length} 个片源没有响应（${esc(summary)}）</summary>
    <ul>
      ${state.search.errors.map(item => `<li>${esc(item.source.name)} <code>${esc(item.message)}</code></li>`).join('')}
    </ul>
  `
}

function renderFilters() {
  const bar = document.getElementById('filterBar')
  if (!bar) return

  if (!state.groupsAll.length) {
    bar.hidden = true
    return
  }

  const typeCount = new Map()
  const yearCount = new Map()
  for (const group of state.groupsAll) {
    for (const type of groupTypes(group)) typeCount.set(type, (typeCount.get(type) || 0) + 1)
    if (group.year) yearCount.set(group.year, (yearCount.get(group.year) || 0) + 1)
  }

  const types = [...typeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(entry => entry[0])
  const years = [...yearCount.keys()].sort((a, b) => b.localeCompare(a)).slice(0, 10)

  if (state.filters.type && !types.includes(state.filters.type)) state.filters.type = ''
  if (state.filters.year && !years.includes(state.filters.year)) state.filters.year = ''

  bar.hidden = false
  bar.innerHTML = `
    <div class="filter-row">
      <span class="filter-label">类型</span>
      <div class="filter-scroll">
        ${chipButton('type', '', '全部', state.filters.type === '')}
        ${types.map(type => chipButton('type', type, type, state.filters.type === type)).join('')}
      </div>
    </div>
    <div class="filter-row">
      <span class="filter-label">年份</span>
      <div class="filter-scroll">
        ${chipButton('year', '', '全部', state.filters.year === '')}
        ${years.map(year => chipButton('year', year, year, state.filters.year === year)).join('')}
      </div>
      <label class="sort-wrap" for="sortSelect">
        <span class="filter-label">排序</span>
        <select class="sort-select" id="sortSelect">
          <option value="relevance"${state.sort === 'relevance' ? ' selected' : ''}>相关度</option>
          <option value="sources"${state.sort === 'sources' ? ' selected' : ''}>片源数</option>
          <option value="year"${state.sort === 'year' ? ' selected' : ''}>年份</option>
        </select>
      </label>
    </div>
  `

  bar.querySelectorAll('[data-filter]').forEach(button => {
    button.addEventListener('click', () => {
      state.filters[button.dataset.filter] = button.dataset.value
      renderFilters()
      renderResults()
    })
  })

  const sortSelect = document.getElementById('sortSelect')
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value
      renderResults()
    })
  }
}

function chipButton(filter, value, label, active) {
  return `<button type="button" class="filter-chip${active ? ' is-active' : ''}" data-filter="${filter}" data-value="${escAttr(value)}">${esc(label)}</button>`
}

function groupTypes(group) {
  return String(group.type || '')
    .split(/[,，/、\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

function renderResults() {
  const grid = document.getElementById('resultGrid')
  if (!grid || !state.search) return

  if (!state.groupsAll.length && !state.search.finished) {
    grid.innerHTML = Array.from({ length: 10 }, () => `
      <div class="poster-card skeleton-card">
        <div class="poster-frame"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line short"></div>
      </div>
    `).join('')
    return
  }

  let groups = state.groupsAll.slice()

  if (state.filters.type) {
    groups = groups.filter(group => groupTypes(group).includes(state.filters.type))
  }
  if (state.filters.year) {
    groups = groups.filter(group => group.year === state.filters.year)
  }

  if (state.sort === 'sources') {
    groups.sort((a, b) => b.sources.length - a.sources.length || (b.year || '').localeCompare(a.year || ''))
  } else if (state.sort === 'year') {
    groups.sort((a, b) => (b.year || '').localeCompare(a.year || '') || b.sources.length - a.sources.length)
  }

  state.visibleGroups = groups

  if (!groups.length) {
    if (!state.search.total) {
      grid.innerHTML = `
        <div class="empty" style="grid-column:1/-1">
          <span class="big">源</span>
          <h2>还没有启用片源</h2>
          <p>先打开片源管理，启用几个采集接口，再回来搜索。</p>
          <a class="btn btn-small" href="#/sources">去设置片源</a>
        </div>
      `
      return
    }

    if (!state.groupsAll.length) {
      grid.innerHTML = `
        <div class="empty" style="grid-column:1/-1">
          <span class="big">无</span>
          <h2>没有搜到《${esc(state.search.keyword)}》</h2>
          <p>换一个更短的关键词，或去「片源」页多开几个源再试。</p>
          <a class="btn btn-small" href="#/sources">管理片源</a>
        </div>
      `
      return
    }

    grid.innerHTML = `
      <div class="empty" style="grid-column:1/-1">
        <span class="big">空</span>
        <h2>没有符合筛选的片子</h2>
        <p>换个类型或年份，也可以清空筛选重新看。</p>
        <button type="button" class="btn btn-small" id="resetFilters">清空筛选</button>
      </div>
    `
    const reset = document.getElementById('resetFilters')
    if (reset) {
      reset.addEventListener('click', () => {
        state.filters = { type: '', year: '' }
        renderFilters()
        renderResults()
      })
    }
    return
  }

  const fuzzyNote = state.search.fuzzy
    ? '<div class="fuzzy-note"><b>没有精确匹配</b><span>下面是片名接近的结果，换个更短的关键词可能更准。</span></div>'
    : ''
  grid.innerHTML = fuzzyNote + groups.map((group, index) => posterCard(group, index)).join('')
}

function posterCard(group, index) {
  const image = posterSrc(group)
  const favorite = isFavorite(groupKey(group))
  const meta = [group.year, group.type, group.area].filter(Boolean).join(' · ')
  return `
    <article class="poster-card" data-group="${index}" tabindex="0" role="link" aria-label="打开 ${escAttr(group.title)}" style="animation-delay:${Math.min(index * 18, 220)}ms">
      <div class="poster-frame">
        <span class="poster-fallback">${esc(firstChar(group.title))}</span>
        ${image ? `<img class="poster-img" src="${escAttr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <div class="poster-shade"></div>
        <span class="badge">${group.sources.length} 源</span>
        <span class="play-hint">${ICONS.play} 播放</span>
        <button type="button" class="fav-btn${favorite ? ' is-on' : ''}" data-fav="${index}" aria-label="${favorite ? '取消收藏' : '收藏'}">${favorite ? '★' : '☆'}</button>
      </div>
      <div class="poster-info">
        <h3 class="poster-title">${esc(group.title)}</h3>
        <p class="poster-sub">${esc(meta || '年份未知')}</p>
        <p class="poster-remarks">${esc(group.remarks || '')}</p>
      </div>
    </article>
  `
}

function rememberListScroll() {
  if (location.hash.startsWith('#/search/') || location.hash === '#/library') {
    state.listScroll = window.scrollY
    state.listScrollHash = location.hash
  }
}

function openGroup(group) {
  rememberListScroll()
  state.pendingGroup = group
  const params = new URLSearchParams()
  if (group.year) params.set('year', group.year)
  const query = params.toString()
  location.hash = '#/detail/' + encodeURIComponent(group.title) + (query ? '?' + query : '')
}

function openTitle(title, year, meta) {
  rememberListScroll()
  state.pendingMeta = meta || null
  const params = new URLSearchParams()
  if (year) params.set('year', year)
  const query = params.toString()
  location.hash = '#/detail/' + encodeURIComponent(title) + (query ? '?' + query : '')
}

/* ---------------- detail ---------------- */

async function renderDetailRoute(title, year) {
  if (!title) {
    location.hash = '#/'
    return
  }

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

function persistWatch() {
  writeJSON(STORAGE.watch, state.watch.slice(0, 30))
}

/* ---------------- skip intro / outro ---------------- */

// 片头片尾按片名+年份记忆，与观看进度同一个 key；存的是绝对秒数。
function readSkip() {
  const value = readJSON(STORAGE.skip, null)
  const points = {}
  if (isRecord(value) && isRecord(value.points)) {
    for (const [key, point] of Object.entries(value.points)) {
      if (!key || !isRecord(point)) continue
      const intro = normalizeSkipSeconds(point.intro)
      const outro = normalizeSkipSeconds(point.outro)
      if (!intro && !outro) continue
      points[key] = { intro, outro }
    }
  }
  return { auto: !isRecord(value) || value.auto !== false, points }
}

function normalizeSkipSeconds(value) {
  const number = Math.floor(Number(value) || 0)
  return number > 0 && number < 86400 ? number : 0
}

function persistSkip() {
  const entries = Object.entries(state.skip.points)
  if (entries.length > 200) state.skip.points = Object.fromEntries(entries.slice(-200))
  writeJSON(STORAGE.skip, state.skip)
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

function isFavorite(key) {
  return state.favorites.some(item => item.key === key)
}

function toggleFavorite(group, fromDetail) {
  const key = groupKey(group)
  const index = state.favorites.findIndex(item => item.key === key)

  if (index >= 0) {
    state.favorites.splice(index, 1)
    showToast('已取消收藏')
  } else {
    state.favorites.unshift({
      key,
      title: group.title,
      year: group.year,
      poster: group.poster,
      type: group.type,
      remarks: group.remarks,
      sourceId: group.sources[0] ? group.sources[0].source.id : '',
      updatedAt: Date.now()
    })
    showToast('已加入收藏')
  }
  writeJSON(STORAGE.favorites, state.favorites)

  if (fromDetail) {
    const button = document.getElementById('detailFav')
    if (button) {
      const active = isFavorite(key)
      button.classList.toggle('is-on', active)
      button.textContent = active ? '★ 已收藏' : '☆ 收藏'
    }
  } else {
    renderResults()
  }
}

function renderLibrary() {
  setTitle('我的片匣')
  const watch = state.watch.slice()
  const favorites = state.favorites.slice()

  app.innerHTML = `
    <section class="library">
      <div class="page-head">
        <h1>我的片匣</h1>
        <p>收藏和进度只存在这台设备，换个浏览器就看不到了。</p>
      </div>

      <div class="lib-block">
        <h2>继续观看</h2>
        ${watch.length ? `<div class="lib-list">${watch.map((record, index) => watchRow(record, index)).join('')}</div>` : `
          <div class="empty">
            <p>还没有观看记录，去搜一部试试。</p>
          </div>
        `}
      </div>

      <div class="lib-block">
        <h2>收藏片单</h2>
        ${favorites.length ? `<div class="poster-grid" id="favoriteGrid">${favorites.map((record, index) => favoriteCard(record, index)).join('')}</div>` : `
          <div class="empty">
            <p>还没有收藏。搜索结果卡片左上角的星标就是收藏按钮。</p>
          </div>
        `}
      </div>
    </section>
  `

  app.querySelectorAll('.lib-row').forEach(row => {
    row.addEventListener('click', event => {
      if (event.target.closest('[data-remove-watch]')) return
      const record = state.watch[Number(row.dataset.index)]
      if (record) openTitle(record.title, record.year, {
        title: record.title,
        year: record.year,
        poster: record.poster,
        sourceId: record.sourceId,
        type: record.type,
        remarks: record.remarks
      })
    })
  })

  app.querySelectorAll('[data-remove-watch]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation()
      state.watch.splice(Number(button.dataset.removeWatch), 1)
      persistWatch()
      renderLibrary()
    })
  })

  const favoriteGrid = document.getElementById('favoriteGrid')
  if (favoriteGrid) {
    favoriteGrid.addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-fav]')
      if (remove) {
        state.favorites.splice(Number(remove.dataset.removeFav), 1)
        writeJSON(STORAGE.favorites, state.favorites)
        renderLibrary()
        return
      }
      const card = event.target.closest('[data-title]')
      if (card) {
        const record = state.favorites[Number(card.dataset.index)]
        if (!record) return
        openTitle(record.title, record.year, {
          title: record.title,
          year: record.year,
          poster: record.poster,
          sourceId: record.sourceId,
          type: record.type,
          remarks: record.remarks
        })
      }
    })
  }
}

function watchRow(record, index) {
  const percent = Math.round(Math.min(1, Math.max(0, record.progress || 0)) * 100)
  return `
    <div class="lib-row" data-index="${index}" role="button" tabindex="0">
      <div class="lib-thumb">
        ${record.poster ? `<img src="${escAttr(imageUrl(record.poster, record.sourceId))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <span>${esc(firstChar(record.title))}</span>
      </div>
      <div class="lib-main">
        <h3>${esc(record.title)}</h3>
        <p>${esc(record.episodeName || '正片')} · ${percent ? percent + '%' : '未开始'} · ${timeAgo(record.updatedAt)}</p>
      </div>
      <div class="lib-actions">
        <button type="button" class="icon-btn" data-remove-watch="${index}" aria-label="移除记录">×</button>
      </div>
    </div>
  `
}

function favoriteCard(record, index) {
  const image = record.poster ? imageUrl(record.poster, record.sourceId) : ''
  return `
    <article class="poster-card" data-index="${index}" data-title="${escAttr(record.title)}" data-year="${escAttr(record.year || '')}" tabindex="0" role="link" aria-label="打开 ${escAttr(record.title)}">
      <div class="poster-frame">
        <span class="poster-fallback">${esc(firstChar(record.title))}</span>
        ${image ? `<img class="poster-img" src="${escAttr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <div class="poster-shade"></div>
        <button type="button" class="fav-btn is-on" data-remove-fav="${index}" aria-label="取消收藏">★</button>
      </div>
      <div class="poster-info">
        <h3 class="poster-title">${esc(record.title)}</h3>
        <p class="poster-sub">${esc(record.year || '年份未知')}</p>
      </div>
    </article>
  `
}

/* ---------------- sources ---------------- */

function renderSources() {
  setTitle('片源管理')
  const enabled = enabledSources()
  const sorted = state.sources.slice().sort((a, b) => (a.priority || 99) - (b.priority || 99))

  app.innerHTML = `
    <section class="sources-page">
      <div class="page-head">
        <h1>片源管理</h1>
        <p>TVHub 通过苹果 CMS V10 采集接口取数据。排序靠前的片源会优先展示，也可以随时关掉不稳定的源。</p>
      </div>

      <div class="source-toolbar">
        <span>已启用 <b>${enabled.length}</b> / ${state.sources.length} 个片源 · 搜索时并发请求 6 个</span>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-small" id="resetSources">恢复默认</button>
          <a class="btn btn-small" href="#/">去搜索</a>
        </div>
      </div>

      ${state.sources.length ? `
        <div class="source-list">
          ${sorted.map((source, index) => sourceRow(source, index, sorted.length)).join('')}
        </div>
      ` : `
        <div class="empty">
          <h2>${state.sourcesError ? '片源列表加载失败' : '还没有片源'}</h2>
          <p>${esc(state.sourcesError || '可以手动添加一个采集接口。')}</p>
          <button type="button" class="btn btn-small" id="retrySources">重新加载</button>
        </div>
      `}

      <form class="add-source" id="addSourceForm">
        <input id="newSourceName" type="text" placeholder="名称，例如 我的片源" maxlength="24">
        <input id="newSourceUrl" type="url" placeholder="接口地址，例如 https://example.com/api.php/provide/vod/" required>
        <button type="submit">添加片源</button>
        <p class="source-tip">接口需要支持 ?ac=detail&wd=关键词 搜索和 ?ac=detail&ids=ID 取详情。只接受 http/https 地址。</p>
      </form>

      <form class="tvbox-import" id="tvboxImportForm">
        <div class="tvbox-head">
          <strong>从 TVBox 配置导入</strong>
          <p>粘贴 TVBox 配置地址，会挑出里面的 CMS 采集站点（type=1），勾选后加为自定义片源。默认片源不受影响。</p>
        </div>
        <div class="tvbox-input">
          <input id="tvboxConfigUrl" type="url" placeholder="配置地址，例如 https://example.com/tvbox.json" required>
          <button type="submit">读取配置</button>
        </div>
        <div class="tvbox-presets" id="tvboxPresets" hidden></div>
        <div class="tvbox-result" id="tvboxResult" hidden></div>
      </form>
    </section>
  `

  document.getElementById('resetSources')?.addEventListener('click', async () => {
    if (!confirm('恢复默认会丢弃自定义片源和启用状态，确定吗？')) return
    localStorage.removeItem(STORAGE.sources)
    await loadSources()
    renderSources()
    showToast('已恢复默认片源')
  })

  document.getElementById('retrySources')?.addEventListener('click', async () => {
    await loadSources()
    renderSources()
    showToast(state.sourcesError || '已重新加载')
  })

  const list = document.querySelector('.source-list')
  if (list) {
    list.addEventListener('click', event => {
      const test = event.target.closest('[data-test]')
      if (test) {
        const source = state.sources.find(item => item.id === test.dataset.test)
        if (source) testSource(source, test)
        return
      }

      const move = event.target.closest('[data-move]')
      if (move) {
        moveSource(move.dataset.moveId, Number(move.dataset.move))
        return
      }

      const remove = event.target.closest('[data-remove-source]')
      if (remove) {
        const source = state.sources.find(item => item.id === remove.dataset.removeSource)
        if (!source || !source.custom) return
        if (!confirm(`删除自定义片源「${source.name}」？`)) return
        state.sources = state.sources.filter(item => item.id !== source.id)
        persistSources()
        renderSources()
        showToast('已删除')
      }
    })

    list.addEventListener('change', event => {
      const input = event.target.closest('[data-toggle]')
      if (!input) return
      const source = state.sources.find(item => item.id === input.dataset.toggle)
      if (!source) return
      source.enabled = input.checked
      persistSources()
      input.closest('.source-row')?.classList.toggle('is-off', !input.checked)
      const enabled = enabledSources().length
      const text = document.querySelector('.source-toolbar span')
      if (text) text.innerHTML = `已启用 <b>${enabled}</b> / ${state.sources.length} 个片源 · 搜索时并发请求 6 个`
    })
  }

  const form = document.getElementById('addSourceForm')
  form.addEventListener('submit', event => {
    event.preventDefault()
    const nameInput = document.getElementById('newSourceName')
    const urlInput = document.getElementById('newSourceUrl')
    const url = urlInput.value.trim()
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      showToast('接口地址格式不对')
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      showToast('只支持 http/https 地址')
      return
    }
    if (state.sources.some(item => normalizeUrl(item.url) === normalizeUrl(parsed.toString()))) {
      showToast('这个地址已经添加过了')
      return
    }

    const name = (nameInput.value.trim() || parsed.hostname).slice(0, 24)
    state.sources.push({
      id: 'custom-' + Date.now(),
      name,
      url: parsed.toString(),
      priority: state.sources.length + 1,
      enabled: true,
      note: '自定义采集接口',
      custom: true
    })
    persistSources()
    renderSources()
    showToast('已添加片源')
  })

  const tvboxForm = document.getElementById('tvboxImportForm')
  const loadTvboxConfig = async raw => {
    const input = document.getElementById('tvboxConfigUrl')
    const submit = tvboxForm.querySelector('button[type="submit"]')
    const box = document.getElementById('tvboxResult')
    let parsed
    try {
      parsed = new URL(raw)
    } catch {
      showToast('配置地址格式不对')
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      showToast('只支持 http/https 地址')
      return
    }
    if (input && input.value !== parsed.toString()) input.value = parsed.toString()

    submit.disabled = true
    submit.textContent = '读取中…'
    box.hidden = false
    box.innerHTML = '<p class="tvbox-empty">正在读取配置…</p>'
    try {
      const data = await getJSON('/api/tvbox/import?' + new URLSearchParams({ url: parsed.toString() }))
      renderTvboxResult(box, data)
    } catch (error) {
      box.innerHTML = `<p class="tvbox-empty">${esc(error.message)}</p>`
    } finally {
      submit.disabled = false
      submit.textContent = '读取配置'
    }
  }

  tvboxForm?.addEventListener('submit', event => {
    event.preventDefault()
    loadTvboxConfig(document.getElementById('tvboxConfigUrl').value.trim())
  })

  let presetItems = []
  const presetBox = document.getElementById('tvboxPresets')
  presetBox?.addEventListener('click', event => {
    const chip = event.target.closest('[data-preset]')
    if (!chip) return
    const item = presetItems[Number(chip.dataset.preset)]
    if (!item) return
    presetBox.querySelectorAll('.tvbox-preset.is-active').forEach(el => el.classList.remove('is-active'))
    chip.classList.add('is-active')
    loadTvboxConfig(item.url)
  })

  ;(async () => {
    if (!presetBox) return
    try {
      const data = await getJSON('/api/tvbox/presets')
      presetItems = Array.isArray(data.presets) ? data.presets : []
      if (!presetItems.length) return
      const okCount = presetItems.filter(item => item.status === 'ok').length
      presetBox.hidden = false
      presetBox.innerHTML = `
        <p class="tvbox-presets-head">常用接口 <span>${okCount} 个已验证</span></p>
        <div class="tvbox-preset-list">
          ${presetItems.map((item, index) => `
            <button type="button" class="tvbox-preset${item.status === 'ok' ? '' : ' is-unknown'}" data-preset="${index}" title="${esc(item.url)}">${esc(item.name)}</button>
          `).join('')}
        </div>
      `
    } catch {
      // 接口清单拉不到时保持手工粘贴地址
    }
  })()

  document.getElementById('tvboxResult')?.addEventListener('click', event => {
    const toggleAll = event.target.closest('[data-tvbox-all]')
    if (toggleAll) {
      const box = document.getElementById('tvboxResult')
      const checked = toggleAll.dataset.tvboxAll === '1'
      box.querySelectorAll('input[data-tvbox-index]').forEach(input => {
        if (!input.disabled) input.checked = checked
      })
      updateTvboxCount()
      return
    }
    if (event.target.closest('[data-tvbox-import]')) importTvboxSites()
  })

  document.getElementById('tvboxResult')?.addEventListener('change', event => {
    if (event.target.closest('input[data-tvbox-index]')) updateTvboxCount()
  })
}

let tvboxSites = []

function renderTvboxResult(box, data) {
  tvboxSites = Array.isArray(data.sites) ? data.sites : []
  if (!tvboxSites.length) {
    box.innerHTML = `<p class="tvbox-empty">${esc(data.message || '这个配置里没有可导入的 CMS 站点')}</p>`
    return
  }

  const rows = tvboxSites.map((site, index) => {
    const exists = state.sources.some(item => tvboxKey(item.url) === tvboxKey(site.api))
    return `
      <label class="tvbox-row${exists ? ' is-exists' : ''}">
        <input type="checkbox" data-tvbox-index="${index}"${exists ? ' disabled' : ''}>
        <span class="tvbox-name">${esc(site.name)}</span>
        <code>${esc(site.host || '')}</code>
        <span class="tvbox-flag">${exists ? '已添加' : '可导入'}</span>
      </label>
    `
  }).join('')

  box.innerHTML = `
    <div class="tvbox-bar">
      <span>${data.name ? esc(data.name) + ' · ' : ''}找到 <b>${tvboxSites.length}</b> 个 CMS 站点</span>
      <div class="tvbox-actions">
        <button type="button" class="btn btn-small" data-tvbox-all="1">全选</button>
        <button type="button" class="btn btn-small" data-tvbox-all="0">清空</button>
        <button type="button" class="tvbox-submit" data-tvbox-import>导入选中</button>
      </div>
    </div>
    <div class="tvbox-list">${rows}</div>
  `
  updateTvboxCount()
}

function updateTvboxCount() {
  const box = document.getElementById('tvboxResult')
  const button = box && box.querySelector('[data-tvbox-import]')
  if (!box || !button) return
  const count = box.querySelectorAll('input[data-tvbox-index]:checked').length
  button.textContent = count ? `导入选中（${count}）` : '导入选中'
  button.disabled = count === 0
}

function importTvboxSites() {
  const box = document.getElementById('tvboxResult')
  if (!box) return
  const picks = []
  box.querySelectorAll('input[data-tvbox-index]:checked').forEach(input => {
    const site = tvboxSites[Number(input.dataset.tvboxIndex)]
    if (site) picks.push(site)
  })
  if (!picks.length) {
    showToast('先勾选要导入的站点')
    return
  }

  let added = 0
  for (const site of picks) {
    if (state.sources.some(item => tvboxKey(item.url) === tvboxKey(site.api))) continue
    state.sources.push({
      id: 'custom-' + Date.now() + '-' + added,
      name: (site.name || 'TVBox 片源').slice(0, 24),
      url: site.api,
      priority: state.sources.length + 1,
      enabled: true,
      note: '来自 TVBox 配置',
      custom: true
    })
    added += 1
  }

  if (!added) {
    showToast('选中的站点都已经添加过了')
    return
  }
  persistSources()
  renderSources()
  showToast(`已导入 ${added} 个片源`)
}

function sourceRow(source, index, total) {
  let host = ''
  let pathName = ''
  try {
    const parsed = new URL(source.url)
    host = parsed.hostname
    pathName = parsed.pathname
  } catch {
    host = source.url
  }
  const enabled = source.enabled !== false
  return `
    <div class="source-row${enabled ? '' : ' is-off'}" data-row="${escAttr(source.id)}">
      <label class="switch" aria-label="启用 ${escAttr(source.name)}">
        <input type="checkbox" data-toggle="${escAttr(source.id)}"${enabled ? ' checked' : ''}>
        <span></span>
      </label>
      <div class="source-main">
        <strong>${esc(source.name)}${source.custom ? '<span class="tag">自定义</span>' : ''}</strong>
        <code>${esc(host)}${esc(pathName)}</code>
        <p>${esc(source.note || '')}</p>
      </div>
      <span class="source-state" data-state="${escAttr(source.id)}">未测试</span>
      <div class="source-actions">
        <button type="button" data-move-id="${escAttr(source.id)}" data-move="-1"${index === 0 ? ' disabled' : ''} aria-label="上移">↑</button>
        <button type="button" data-move-id="${escAttr(source.id)}" data-move="1"${index === total - 1 ? ' disabled' : ''} aria-label="下移">↓</button>
        <button type="button" data-test="${escAttr(source.id)}">测速</button>
        ${source.custom ? `<button type="button" data-remove-source="${escAttr(source.id)}">删除</button>` : ''}
      </div>
    </div>
  `
}

function moveSource(id, delta) {
  const sorted = state.sources.slice().sort((a, b) => (a.priority || 99) - (b.priority || 99))
  const index = sorted.findIndex(item => item.id === id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= sorted.length) return

  const [item] = sorted.splice(index, 1)
  sorted.splice(target, 0, item)
  sorted.forEach((source, order) => { source.priority = order + 1 })
  state.sources = sorted
  persistSources()
  renderSources()
}

async function testSource(source, button) {
  const stateBox = document.querySelector(`[data-state="${cssEscape(source.id)}"]`)
  button.disabled = true
  if (stateBox) {
    stateBox.textContent = '测试中'
    stateBox.className = 'source-state'
  }

  try {
    const params = new URLSearchParams()
    if (source.custom) params.set('url', source.url)
    else params.set('source', source.id)
    const data = await getJSON('/api/ping?' + params)
    if (data.ok) {
      if (stateBox) {
        stateBox.textContent = data.ms + ' ms'
        stateBox.className = 'source-state ok'
      }
      showToast(`${source.name} 可用 · ${data.ms}ms`)
    } else {
      if (stateBox) {
        stateBox.textContent = '失败'
        stateBox.className = 'source-state bad'
      }
      showToast(`${source.name}：${data.error || '连接失败'}`)
    }
  } catch (error) {
    if (stateBox) {
      stateBox.textContent = '失败'
      stateBox.className = 'source-state bad'
    }
    showToast(`${source.name}：${error.message}`)
  } finally {
    button.disabled = false
  }
}

/* ---------------- data helpers ---------------- */

// 详情页不等待全部片源：每回来一个源就回调一次，先把能看到的摆上屏。
async function collectItemsProgressive(keyword, options = {}) {
  const sources = enabledSources()
  const items = []
  const errors = []
  let done = 0

  await runPool(sources, SEARCH_CONCURRENCY, async source => {
    const fresh = []
    try {
      const data = await getJSON(searchPath(source, keyword), { signal: options.signal })
      for (const item of data.items || []) {
        if (!item || !item.name) continue
        const entry = { source, item }
        items.push(entry)
        fresh.push(entry)
      }
    } catch (error) {
      if (error.name !== 'AbortError') errors.push({ source, message: error.message })
    } finally {
      done += 1
      if (options.onProgress) {
        options.onProgress({ done, total: sources.length, source, fresh, items, errors })
      }
    }
  })

  return { items, errors, total: sources.length }
}

function searchPath(source, keyword) {
  const params = new URLSearchParams()
  params.set('wd', keyword)
  params.set('page', '1')
  if (source.custom) params.set('url', source.url)
  else params.set('source', source.id)
  return '/api/search?' + params
}

function detailPath(entry) {
  const params = new URLSearchParams()
  params.set('id', entry.item.id)
  if (entry.source.custom) params.set('url', entry.source.url)
  else params.set('source', entry.source.id)
  return '/api/detail?' + params
}

async function getJSON(path, options = {}) {
  const response = await fetch(path, {
    signal: options.signal,
    headers: { Accept: 'application/json' }
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok || !data || data.ok === false) {
    const error = new Error((data && data.error) || `请求失败（${response.status}）`)
    error.status = response.status
    error.code = (data && data.code) || ''
    throw error
  }
  return data
}

async function runPool(items, limit, task) {
  const queue = items.slice()
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await task(item)
    }
  })
  await Promise.all(workers)
}

function enabledSources() {
  return state.sources
    .filter(source => source.enabled !== false)
    .sort((a, b) => (a.priority || 99) - (b.priority || 99))
}

function posterSrc(group) {
  if (!group || !group.poster) return ''
  const entry = group.sources.find(item => item.item.pic === group.poster)
  return imageUrl(group.poster, entry ? entry.source.id : '')
}

function imageUrl(url, sourceId) {
  if (!url) return ''
  const params = new URLSearchParams({ u: url, v: '2' })
  if (sourceId) params.set('r', sourceId)
  return '/api/img?' + params
}

function groupKey(group) {
  return (baseTitle(group.title) || group.title || '') + '|' + (group.year || '')
}

function baseTitle(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .toLowerCase()
    .replace(/[\[【(（](?:国语|粤语|英语|中字|中文字幕|双语|高清|超清|蓝光|4k|8k|2160p|1080p|720p|hd|bd|tc|ts|完整版|未删减|无删减)[\]】)）]/gi, '')
    .replace(/[\s·・:：\-—_.,，。!！?？'"“”‘’、/\\|$]/g, '')
    .replace(/(?:国语|粤语|英语|中字|中文字幕|双语|高清|超清|蓝光|完整版|未删减|无删减|4k|8k|2160p|1080p|720p|hd|bd)$/gi, '')
}

function titlesMatch(a, b) {
  const left = baseTitle(a)
  const right = baseTitle(b)
  if (!left || !right) return false
  return left === right || left.includes(right) || right.includes(left)
}

function episodeNumber(name) {
  const value = String(name || '').trim()
  const patterns = [
    /第\s*(\d{1,4})\s*[集话期]/,
    /(?:^|[^a-z])ep?\s*(\d{1,4})(?:[^0-9]|$)/i,
    /^(\d{1,4})$/
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(value)
    if (match) return Number(match[1])
  }
  return null
}

function rememberKeyword(keyword) {
  const value = String(keyword || '').trim()
  if (!value) return
  state.history = [value, ...state.history.filter(item => item !== value)].slice(0, 8)
  writeJSON(STORAGE.history, state.history)
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// localStorage 可能被旧版本或手动改成非数组，启动时先过滤，避免 .some/.slice 直接把页面带崩
function readList(key, isValid) {
  const value = readJSON(key, [])
  if (!Array.isArray(value)) return []
  return isValid ? value.filter(isValid) : value
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

function normalizeUrl(url) {
  try {
    const parsed = new URL(String(url || ''))
    return (parsed.origin + parsed.pathname).replace(/\/+$/, '').toLowerCase()
  } catch {
    return String(url || '').toLowerCase()
  }
}

// 导入 TVBox 配置时按「域名 + 路径」判重，http/https 视为同一个接口
function tvboxKey(url) {
  try {
    const parsed = new URL(String(url || ''))
    return (parsed.hostname + parsed.pathname).replace(/\/+$/, '').toLowerCase()
  } catch {
    return String(url || '').toLowerCase()
  }
}

/* ---------------- dom helpers ---------------- */

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function setTitle(text) {
  document.title = text ? `${text} · TVHub` : 'TVHub · 全网影视聚合搜索'
}

function escAttr(value) {
  return esc(value)
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function firstChar(value) {
  return String(value || '影').trim().charAt(0) || '影'
}

function timeAgo(timestamp) {
  if (!timestamp) return '刚刚'
  const diff = Date.now() - Number(timestamp)
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + ' 小时前'
  if (diff < 30 * 24 * 60 * 60 * 1000) return Math.floor(diff / 86400000) + ' 天前'
  const date = new Date(Number(timestamp))
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function cssEscape(value) {
  if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value))
  return String(value).replace(/["\\]/g, '\\$&')
}

let toastTimer = null

function showToast(message) {
  const toast = document.getElementById('toast')
  if (!toast) return
  toast.textContent = message
  toast.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400)
}
