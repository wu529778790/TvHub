// 首页：继续观看、公开榜单、榜单详情页。
import { state } from '../lib/store.js'
import { app, ICONS, setTitle, showToast } from '../lib/ui.js'
import { esc, escAttr, firstChar } from '../lib/text.js'
import { enabledSources, getJSON, imageUrl } from '../lib/api.js'
import { openTitle, resumeMeta } from '../lib/nav.js'
import { tvMode } from '../lib/tv.js'
import { goSearch } from './search.js'

export { renderHome, renderBoard }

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

function renderHome() {
  setTitle('')
  const enabled = enabledSources()
  const hasSources = enabled.length > 0
  const resume = state.watch.slice(0, 12)

  app.innerHTML = `
    ${tvMode ? heroMarkup() : ''}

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

    <section class="section browse-entry">
      <div class="section-head">
        <div><p class="kicker">片库</p><h2>按分类逛片源</h2></div>
        <p class="section-note">不想搜？直接从片源的新入库里挑</p>
      </div>
      <div class="browse-links">
        <a class="filter-chip" href="#/browse/movie">电影</a>
        <a class="filter-chip" href="#/browse/series">电视剧</a>
        <a class="filter-chip" href="#/browse/anime">动漫</a>
        <a class="filter-chip" href="#/browse/variety">综艺</a>
        <a class="filter-chip" href="#/browse/short">短剧</a>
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
      openTitle(record.title, record.year, resumeMeta(record))
    })
  })

  if (!hasSources && state.sourcesError) {
    setTimeout(() => showToast(state.sourcesError), 300)
  }

  loadDiscover(document.getElementById('discoverBody'))
}

/* ---------------- TV 首屏：影院式大图 ---------------- */

// 竖版海报铺底 + 大标题，模仿 Apple TV 的「正在热播」：模糊底图给出氛围，
// 清晰的竖版海报负责识别，标题和按钮压在左下角。
function heroMarkup() {
  return `
    <section class="tv-hero" id="tvHero">
      <div class="tv-hero-art" id="tvHeroArt" aria-hidden="true"></div>
      <div class="tv-hero-scrim" aria-hidden="true"></div>
      <div class="tv-hero-inner">
        <div class="tv-hero-poster" id="tvHeroPoster" aria-hidden="true">
          <span class="tv-hero-initial" id="tvHeroInitial"></span>
        </div>
        <div class="tv-hero-copy">
          <p class="tv-hero-kicker" id="tvHeroKicker">排行榜</p>
          <h1 class="tv-hero-title" id="tvHeroTitle">正在取榜单…</h1>
          <p class="tv-hero-meta" id="tvHeroMeta"></p>
          <div class="tv-hero-actions">
            <button type="button" class="tv-btn tv-btn-primary" id="tvHeroAction">查看片源</button>
            <a class="tv-btn tv-btn-ghost" id="tvHeroMore" href="#/board/tvhot">完整榜单</a>
          </div>
        </div>
      </div>
    </section>
  `
}

// 首屏内容来自刚渲染出来的第一张海报卡，不用额外再取一次数据
function hydrateHero(container) {
  if (!tvMode) return
  const hero = document.getElementById('tvHero')
  const card = container && container.querySelector('.shelf-card:not(.shelf-more-card)')
  if (!hero || !card) return

  const shelf = card.closest('.shelf')
  const kicker = shelf && shelf.querySelector('.shelf-head-side > span')
  const title = card.dataset.title || ''
  const art = document.getElementById('tvHeroArt')
  const poster = document.getElementById('tvHeroPoster')
  const initial = document.getElementById('tvHeroInitial')
  const image = card.querySelector('img')
  const src = image ? image.getAttribute('src') : ''

  if (art) art.style.backgroundImage = src ? `url("${src}")` : ''
  if (poster) poster.classList.toggle('has-poster', Boolean(src))
  if (src && poster) {
    let node = poster.querySelector('img')
    if (!node) {
      node = document.createElement('img')
      node.alt = ''
      node.referrerPolicy = 'no-referrer'
      poster.insertBefore(node, initial)
    }
    node.src = src
  }
  if (initial) initial.textContent = title ? title.slice(0, 1) : ''

  const titleNode = document.getElementById('tvHeroTitle')
  if (titleNode) titleNode.textContent = title

  const kickerNode = document.getElementById('tvHeroKicker')
  if (kickerNode) kickerNode.textContent = (kicker && kicker.textContent) || '本周热播'

  const metaNode = document.getElementById('tvHeroMeta')
  if (metaNode) {
    const bits = [card.dataset.year, card.dataset.type || card.dataset.area]
    const rate = Number(card.dataset.rate) || 0
    if (rate > 0) bits.push(`★ ${rate.toFixed(1)}`)
    metaNode.textContent = bits.filter(Boolean).join(' · ')
  }

  const action = document.getElementById('tvHeroAction')
  if (action) {
    action.onclick = () => openTitle(title, card.dataset.year, {
      title,
      year: card.dataset.year,
      poster: card.dataset.poster,
      rate: Number(card.dataset.rate) || 0,
      type: card.dataset.type,
      area: card.dataset.area,
      remarks: card.dataset.remarks
    })
  }

  const more = document.getElementById('tvHeroMore')
  const link = shelf && shelf.querySelector('.shelf-more')
  if (more && link) more.setAttribute('href', link.getAttribute('href'))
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

// 骨架屏按默认榜单的 4 个 shelf 铺满，跟真实版式同高，榜单回来时不整页往下跳
const SKELETON_SHELVES = ['热播剧集', '豆瓣 Top 250', '热门综艺', '动画番剧']

function skeletonShelves() {
  return SKELETON_SHELVES.map((title, row) => `
    <div class="shelf shelf-skeleton" aria-hidden="true">
      <div class="shelf-head">
        <h3>${title}</h3>
        <div class="shelf-head-side"><span class="skeleton-bar skeleton-more"></span></div>
      </div>
      <div class="shelf-track">
        ${Array.from({ length: 8 }, (_, index) => `
          <span class="skeleton-item">
            <span class="skeleton-poster" style="animation-delay:${(row * 2 + index) * 50}ms"></span>
            <span class="skeleton-caption">
              <span class="skeleton-bar skeleton-name"></span>
              <span class="skeleton-bar skeleton-sub"></span>
            </span>
          </span>
        `).join('')}
      </div>
    </div>
  `).join('')
}

async function loadDiscover(container) {
  if (!container) return

  if (state.discoverHtml) {
    container.innerHTML = state.discoverHtml
    bindShelf(container)
    applyDiscoverNote()
    hydrateHero(container)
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
    hydrateHero(container)
  } catch {
    if (!container.isConnected) return
    container.innerHTML = `<div class="curated-grid">${CURATED.map(curatedCard).join('')}</div>`
    const note = document.getElementById('discoverNote')
    if (note) note.textContent = '榜单暂时取不到，先看编辑片单'
    container.querySelectorAll('[data-q]').forEach(button => {
      button.addEventListener('click', () => goSearch(button.dataset.q))
    })
    hydrateHeroFallback()
  }
}

// 榜单取不到时首屏也别空着，直接用编辑片单的第一部
function hydrateHeroFallback() {
  if (!tvMode) return
  const seed = CURATED[0]
  const kicker = document.getElementById('tvHeroKicker')
  const title = document.getElementById('tvHeroTitle')
  const meta = document.getElementById('tvHeroMeta')
  const initial = document.getElementById('tvHeroInitial')
  const action = document.getElementById('tvHeroAction')
  if (kicker) kicker.textContent = '编辑片单'
  if (title) title.textContent = seed.title
  if (meta) meta.textContent = seed.meta
  if (initial) initial.textContent = seed.title.slice(0, 1)
  if (action) action.textContent = '搜索这部'
  if (action) action.onclick = () => goSearch(seed.q)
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

  let moreObserver = null

  function stopObserveMore() {
    if (moreObserver) {
      moreObserver.disconnect()
      moreObserver = null
    }
  }

  // 滚到底自动加载；按钮保留给键盘操作和没有 IntersectionObserver 的环境
  function observeMore() {
    if (typeof IntersectionObserver === 'undefined') return
    const button = document.getElementById('boardMore')
    if (!button) return
    if (!moreObserver) {
      moreObserver = new IntersectionObserver(entries => {
        if (!grid.isConnected) {
          stopObserveMore()
          return
        }
        if (!entries.some(entry => entry.isIntersecting)) return
        loadNext()
      }, { rootMargin: '400px 0px' })
    }
    moreObserver.disconnect()
    moreObserver.observe(button)
  }

  function renderFoot() {
    if (!foot) return
    if (hasMore) {
      foot.innerHTML = `<button type="button" class="btn btn-small" id="boardMore">加载更多${total ? `（已显示 ${loaded} / ${total}）` : ''}</button>`
      document.getElementById('boardMore')?.addEventListener('click', loadNext)
      observeMore()
      return
    }
    stopObserveMore()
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
