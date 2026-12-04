// 首页（TMDB banner + 精选 + 继续观看 + 分类网格）与分类页的榜单视图。
import { state } from '../lib/store.js'
import { app, setTitle, showToast } from '../lib/ui.js'
import { esc, escAttr, firstChar, timeAgo, baseTitle } from '../lib/text.js'
import { getJSON, imageUrl } from '../lib/api.js'
import { fetchBrowsePage, browseCard, openBrowseCard } from './browse.js'
import { CATEGORIES, categoryById, categoryForBoard, categoryViewNav } from '../lib/categories.js'
import { openTitle, resumeMeta } from '../lib/nav.js'

export { renderHome, renderCategoryBoard }

// 首页：TMDB 横版剧照 banner + 精选横排 + 分类 tab 切换网格。
const FEATURED_LIMIT = 6
const FEATURED_INTERVAL_MS = 6500
let homeToken = 0
let homeAutoplay = null
let homeActiveIndex = 0
let homeCopyTimer = 0
let heroArtFront = 'heroArt'

function renderHome() {
  stopHomeAutoplay()
  clearTimeout(homeCopyTimer)
  homeActiveIndex = 0
  heroArtFront = 'heroArt'
  const myToken = ++homeToken
  setTitle('')
  // 顶栏在首页浮在 banner 上；拿不到 banner 时换回文档流，避免压住分类 tab
  document.body.classList.add('home-no-hero')
  app.innerHTML = `
    <section class="home-page" id="homePage">
      <div class="home-featured" id="homeFeatured" hidden>
        <div class="home-hero" id="homeHero">
          <div class="home-hero-art is-visible" id="heroArt" aria-hidden="true"></div>
          <div class="home-hero-art" id="heroArtAlt" aria-hidden="true"></div>
          <div class="home-hero-scrim" id="heroScrim" role="button" tabindex="0" aria-label="查看当前精选片源"></div>
          <div class="home-hero-copy">
            <h1 class="home-hero-title" id="heroTitle"></h1>
            <p class="home-hero-meta" id="heroMeta"></p>
            <button type="button" class="home-hero-btn" id="heroAction">查看片源</button>
          </div>
          <div class="home-featured-track" id="featuredTrack" role="tablist" aria-label="精选"></div>
        </div>
      </div>
      <div class="home-resume" id="homeResume" hidden></div>
      <div class="home-library" id="homeLibrary">
        <div class="browse-tabs" id="homeTabs" role="tablist" aria-label="分类与排行">
          ${CATEGORIES.map((category, index) => `<button type="button" class="browse-tab${index === 0 ? ' is-active' : ''}" role="tab" aria-selected="${index === 0}" data-category="${category.id}">${esc(category.title)}</button>`).join('')}
          <span class="tab-sep" aria-hidden="true"></span>
          <span class="tab-group" aria-hidden="true">排行</span>
          ${CATEGORIES.filter(category => category.board).map(category => `<button type="button" class="browse-tab" role="tab" aria-selected="false" data-board="${category.board}">${esc(category.boardLabel)}</button>`).join('')}
        </div>
        <div class="board-grid home-grid" id="homeGrid"></div>
        <div class="board-foot" id="homeGridFoot"></div>
      </div>
    </section>
  `

  if (state.sourcesError) setTimeout(() => showToast(state.sourcesError), 300)
  renderResumeShelf()
  loadHomeFeatured(myToken)
  bindHomeLibrary(myToken)
}

// 继续观看：本地观看记录铺一排竖版海报卡（样式与分类卡一致），
// 海报底边叠进度条、右下角集数角标，单击从上次集数和秒数续播。
// 数据都在本机，同步渲染，不依赖任何接口。
function renderResumeShelf() {
  const box = document.getElementById('homeResume')
  if (!box || !box.isConnected) return
  const watch = (state.watch || []).filter(record => record && record.title).slice(0, 12)
  if (!watch.length) return
  box.hidden = false
  box.innerHTML = `
    <section class="shelf resume-shelf">
      <div class="shelf-head">
        <h2>继续观看</h2>
        <a class="shelf-more" href="#/library">我的片匣</a>
      </div>
      <div class="shelf-track">
        ${watch.map(resumeCard).join('')}
      </div>
    </section>
  `
  box.addEventListener('click', event => {
    const card = event.target.closest('[data-resume-index]')
    if (!card) return
    const record = state.watch[Number(card.dataset.resumeIndex)]
    if (record) openTitle(record.title, record.year, resumeMeta(record))
  })
}

function resumeCard(record, index) {
  const percent = Math.round(Math.min(1, Math.max(0, record.progress || 0)) * 100)
  const ep = record.episodeName || (record.episodeIndex > 0 ? `第 ${record.episodeIndex + 1} 集` : '')
  const meta = [percent ? `看到 ${percent}%` : '未开始', timeAgo(record.updatedAt)].filter(Boolean).join(' · ')
  const image = record.poster ? imageUrl(record.poster, record.sourceId) : ''
  return `
    <button type="button" class="shelf-card resume-card" data-resume-index="${index}" style="animation-delay:${Math.min(index * 40, 320)}ms" aria-label="继续观看《${escAttr(record.title)}》${ep}">
      <span class="shelf-poster">
        <span class="shelf-fallback">${esc(firstChar(record.title))}</span>
        ${image ? `<img src="${escAttr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        ${ep ? `<span class="shelf-tag">${esc(ep)}</span>` : ''}
        <span class="resume-progress"><span style="width:${percent}%"></span></span>
      </span>
      <span class="shelf-name">${esc(record.title)}</span>
      <span class="shelf-meta">${esc(meta)}</span>
    </button>
  `
}

// 分类 tab：点哪个分类，下面整片网格切换成该分类；滚到底自动取下一页
// （与片库同口径）。每个分类已取页数留在缓存里，切回来保留结果和位置。
const HOME_GRID_LIMIT = 48
let homeCategoryToken = 0
let homeMoreObserver = null
const homeCategoryCache = new Map()
const homeBoardCache = new Map()

function bindHomeLibrary(myToken) {
  const tabs = document.getElementById('homeTabs')
  const grid = document.getElementById('homeGrid')
  if (!tabs || !grid) return

  tabs.addEventListener('click', event => {
    const boardTab = event.target.closest('[data-board]')
    if (boardTab) {
      if (boardTab.classList.contains('is-active')) return
      switchHomeBoard(boardTab.dataset.board, myToken)
      return
    }
    const tab = event.target.closest('[data-category]')
    if (!tab || tab.dataset.category === activeHomeCategory()) return
    switchHomeCategory(tab.dataset.category, myToken)
  })
  grid.addEventListener('click', event => {
    const browse = event.target.closest('[data-browse-title]')
    if (browse) {
      openBrowseCard(browse)
      return
    }
    openBoardCard(event.target.closest('[data-board-title]'))
  })

  switchHomeCategory(CATEGORIES[0].id, myToken)
}

function activeHomeCategory() {
  return document.querySelector('#homeTabs [data-category].is-active')?.dataset.category || ''
}

// 分类 tab 和排行 tab 共用一个选中态：同一时间只有一组生效
function setHomeTabActive(kind, value) {
  const tabs = document.getElementById('homeTabs')
  if (!tabs) return
  tabs.querySelectorAll('[data-category]').forEach(tab => {
    const active = kind === 'category' && tab.dataset.category === value
    tab.classList.toggle('is-active', active)
    tab.setAttribute('aria-selected', String(active))
  })
  tabs.querySelectorAll('[data-board]').forEach(tab => {
    const active = kind === 'board' && tab.dataset.board === value
    tab.classList.toggle('is-active', active)
    tab.setAttribute('aria-selected', String(active))
  })
}

function openBoardCard(card) {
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
}

function itemKey(item) {
  return baseTitle(item.name) + '|' + String(item.year || '')
}

function switchHomeCategory(categoryId, myToken) {
  const category = CATEGORIES.find(item => item.id === categoryId) || CATEGORIES[0]
  const tabs = document.getElementById('homeTabs')
  const grid = document.getElementById('homeGrid')
  const foot = document.getElementById('homeGridFoot')
  if (!tabs || !grid || !foot) return

  setHomeTabActive('category', category.id)

  if (homeMoreObserver) {
    homeMoreObserver.disconnect()
    homeMoreObserver = null
  }
  const token = ++homeCategoryToken

  let entry = homeCategoryCache.get(category.id)
  if (!entry) {
    entry = { items: [], page: 0, hasMore: true, loading: false, seen: new Set() }
    homeCategoryCache.set(category.id, entry)
  }

  const fresh = () => {
    if (token !== homeCategoryToken || myToken !== homeToken || !grid.isConnected) return false
    return true
  }
  const renderGrid = () => {
    grid.innerHTML = entry.items.length
      ? entry.items.map((item, index) => browseCard(item, index)).join('')
      : '<div class="empty board-empty"><p>暂时没有内容。</p></div>'
  }
  const renderFoot = () => {
    if (entry.loading) foot.innerHTML = '<span class="board-loading"><span class="spinner"></span>加载更多…</span>'
    else if (!entry.hasMore) foot.innerHTML = entry.items.length ? '<span class="board-done">已经到底了</span>' : ''
    else foot.innerHTML = '<button type="button" class="btn btn-small" id="homeMore">加载更多</button>'
    document.getElementById('homeMore')?.addEventListener('click', loadNext)
  }

  const loadNext = async () => {
    if (entry.loading || !entry.hasMore || !fresh()) return
    entry.loading = true
    renderFoot()
    try {
      const data = await fetchBrowsePage(category.id, entry.page + 1)
      if (!fresh()) {
        entry.loading = false
        return
      }
      entry.page += 1
      entry.hasMore = !!data.hasMore
      const pageItems = data.items.slice(0, HOME_GRID_LIMIT).filter(item => {
        const key = itemKey(item)
        if (entry.seen.has(key)) return false
        entry.seen.add(key)
        return true
      })
      const firstPage = entry.items.length === 0
      const freshCards = () => pageItems.map((item, index) => browseCard(item, entry.items.length - pageItems.length + index)).join('')
      entry.items = entry.items.concat(pageItems)
      if (pageItems.length) {
        // 首屏骨架只是占位，真实卡片回来后要整体替换，不能追加在骨架后面
        if (firstPage) grid.innerHTML = ''
        grid.insertAdjacentHTML('beforeend', freshCards())
      } else {
        renderGrid()
      }
      entry.loading = false
      renderFoot()
      // 内容变长后重新观察，短页留在视口里也能继续触发下一页
      if (homeMoreObserver) {
        homeMoreObserver.unobserve(foot)
        homeMoreObserver.observe(foot)
      }
    } catch {
      entry.loading = false
      entry.hasMore = false
      if (fresh()) renderFoot()
    }
  }

  if (entry.items.length || entry.loading) {
    renderGrid()
    renderFoot()
    if (entry.hasMore && !entry.loading) loadNext()
  } else {
    grid.innerHTML = Array.from({ length: 12 }, (_, index) => `<span class="skeleton-poster" style="animation-delay:${index * 40}ms"></span>`).join('')
    foot.innerHTML = ''
    loadNext()
  }

  if (typeof IntersectionObserver !== 'undefined') {
    homeMoreObserver = new IntersectionObserver(entries => {
      if (entries.some(item => item.isIntersecting)) loadNext()
    }, { rootMargin: '400px 0px' })
    homeMoreObserver.observe(foot)
  }
}

// 排行 tab：取第一页榜单铺进同一个网格，页脚给完整榜单入口
function switchHomeBoard(boardId, myToken) {
  const category = categoryForBoard(boardId)
  const grid = document.getElementById('homeGrid')
  const foot = document.getElementById('homeGridFoot')
  if (!category || !grid || !foot) return

  setHomeTabActive('board', boardId)
  if (homeMoreObserver) {
    homeMoreObserver.disconnect()
    homeMoreObserver = null
  }
  const token = ++homeCategoryToken
  const boardHref = '#/browse/' + category.id + '?view=board'
  const fresh = () => token === homeCategoryToken && myToken === homeToken && grid.isConnected

  const renderItems = items => {
    grid.innerHTML = items.length
      ? items.map((item, index) => boardCard(item, index)).join('')
      : `<div class="empty board-empty"><p>这个榜单暂时没有内容。</p><a class="btn btn-small" href="${boardHref}">去分类页看看</a></div>`
    foot.innerHTML = `<a class="btn btn-small" href="${boardHref}">查看完整${esc(category.title)}榜单</a>`
  }

  const cached = homeBoardCache.get(boardId)
  if (cached) {
    renderItems(cached.items)
    return
  }

  grid.innerHTML = boardSkeleton(12)
  foot.innerHTML = ''

  getJSON('/api/board?board=' + encodeURIComponent(boardId) + '&page=1&size=60')
    .then(data => {
      if (!fresh()) return
      const items = Array.isArray(data.items) ? data.items : []
      homeBoardCache.set(boardId, { items })
      renderItems(items)
    })
    .catch(error => {
      if (!fresh()) return
      grid.innerHTML = `<div class="empty board-empty"><p>${esc(error.message || '榜单加载失败')}</p><a class="btn btn-small" href="${boardHref}">去分类页看榜单</a></div>`
      foot.innerHTML = ''
    })
}

async function loadHomeFeatured(myToken) {
  try {
    const data = await getJSON('/api/discover')
    if (myToken !== homeToken || data.provider !== 'tmdb') return

    const picked = []
    for (const section of data.sections || []) {
      for (const item of section.items || []) {
        if (!item || !item.backdrop || !item.title) continue
        if (picked.some(row => row.title === item.title)) continue
        picked.push(item)
        if (picked.length >= FEATURED_LIMIT) break
      }
      if (picked.length >= FEATURED_LIMIT) break
    }
    if (!picked.length) return

    const featured = document.getElementById('homeFeatured')
    const track = document.getElementById('featuredTrack')
    if (!featured || !track || !track.isConnected) return
    featured.hidden = false
    document.body.classList.remove('home-no-hero')
    track.innerHTML = picked.map((item, index) => featuredCard(item, index)).join('')
    track.addEventListener('click', event => {
      const card = event.target.closest('[data-featured]')
      if (!card) return
      const index = Number(card.dataset.featured)
      const item = picked[index]
      if (!item) return
      if (index === homeActiveIndex) {
        stopHomeAutoplay()
        openFeatured(item)
        return
      }
      selectFeatured(picked, index, myToken)
      startHomeAutoplay(picked, myToken)
    })
    const scrim = document.getElementById('heroScrim')
    scrim?.addEventListener('click', () => document.getElementById('heroAction')?.click())
    scrim?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      document.getElementById('heroAction')?.click()
    })
    selectFeatured(picked, 0, myToken, false)
    startHomeAutoplay(picked, myToken)
  } catch {}
}

function openFeatured(item) {
  openTitle(item.title, item.year, {
    title: item.title,
    year: item.year,
    poster: item.cover,
    rate: item.rate,
    type: item.genres,
    area: item.area
  })
}

function featuredCard(item, index) {
  const art = item.backdrop || item.cover
  return `
    <button type="button" class="featured-card${index === 0 ? ' is-active' : ''}" role="tab" aria-selected="${index === 0}" data-featured="${index}" aria-label="${escAttr(item.title)}">
      <span class="featured-banner">
        ${art ? `<img src="${escAttr(imageUrl(art))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span>${esc(firstChar(item.title))}</span>`}
        <span class="featured-progress" aria-hidden="true"></span>
      </span>
    </button>
  `
}

function stopHomeAutoplay() {
  if (homeAutoplay) clearInterval(homeAutoplay)
  homeAutoplay = null
  document.getElementById('featuredTrack')?.classList.remove('is-autoplaying')
}

function startHomeAutoplay(items, myToken) {
  stopHomeAutoplay()
  const track = document.getElementById('featuredTrack')
  if (!track || items.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  track.style.setProperty('--featured-interval', `${FEATURED_INTERVAL_MS}ms`)
  track.classList.add('is-autoplaying')
  homeAutoplay = setInterval(() => {
    if (myToken !== homeToken || !document.getElementById('homeFeatured')) {
      stopHomeAutoplay()
      return
    }
    if (document.hidden) return
    selectFeatured(items, (homeActiveIndex + 1) % items.length, myToken)
  }, FEATURED_INTERVAL_MS)
}

function setHeroArt(url, animate) {
  const front = document.getElementById(heroArtFront)
  const backId = heroArtFront === 'heroArt' ? 'heroArtAlt' : 'heroArt'
  const back = document.getElementById(backId)
  if (!front || !back) return

  const image = url ? `url(${JSON.stringify(url)})` : ''
  if (!animate) {
    front.style.backgroundImage = image
    front.classList.add('is-visible')
    back.style.backgroundImage = ''
    back.classList.remove('is-visible')
    return
  }

  back.style.backgroundImage = image
  back.classList.add('is-visible')
  front.classList.remove('is-visible')
  heroArtFront = backId
}

function setHeroCopy(item, animate, myToken) {
  const copy = document.querySelector('.home-hero-copy')
  const title = document.getElementById('heroTitle')
  const meta = document.getElementById('heroMeta')
  const action = document.getElementById('heroAction')
  if (!copy || !title || !meta || !action) return

  const update = () => {
    if (myToken !== homeToken || !copy.isConnected) return
    title.textContent = item.title
    meta.textContent = [item.year, item.rate ? `★ ${item.rate.toFixed(1)}` : '', item.kind === 'tv' ? '剧集' : '电影']
      .filter(Boolean).join(' · ')
    action.onclick = () => openTitle(item.title, item.year, {
      title: item.title,
      year: item.year,
      poster: item.cover,
      rate: item.rate,
      type: item.genres,
      area: item.area
    })
    copy.classList.remove('is-changing')
  }

  clearTimeout(homeCopyTimer)
  if (!animate) {
    update()
    return
  }
  copy.classList.add('is-changing')
  homeCopyTimer = setTimeout(update, 220)
}

function selectFeatured(items, activeIndex, myToken = homeToken, animate = true) {
  const item = items[activeIndex]
  if (!item) return
  if (activeIndex === homeActiveIndex && animate) return
  homeActiveIndex = activeIndex

  setHeroArt(item.backdrop ? imageUrl(item.backdrop) : '', animate)
  setHeroCopy(item, animate, myToken)

  const track = document.getElementById('featuredTrack')
  track?.querySelectorAll('.featured-card').forEach(card => {
    const active = card.dataset.featured === String(activeIndex)
    card.classList.toggle('is-active', active)
    card.setAttribute('aria-selected', String(active))
  })
  const activeCard = track?.querySelector(`[data-featured="${activeIndex}"]`)
  if (track && activeCard && track.scrollWidth > track.clientWidth) {
    const left = track.scrollLeft + activeCard.getBoundingClientRect().left - track.getBoundingClientRect().left
      - (track.clientWidth - activeCard.clientWidth) / 2
    track.scrollTo({ left, behavior: animate ? 'smooth' : 'auto' })
  }
}

/* ---------------- boards ---------------- */

// 分类页的「榜单」视图：把分类映射到豆瓣/TMDB 的榜单 id。
function renderCategoryBoard(categoryId) {
  const category = categoryById(categoryId)
  if (!category.board) {
    location.replace('#/browse/' + category.id)
    return
  }
  renderBoard(category.board, { category })
}

function renderBoard(boardId, options = {}) {
  const id = String(boardId || '').trim()
  if (!id) {
    location.hash = '#/'
    return
  }

  const category = options.category || categoryForBoard(id)
  const boardCategory = category && category.board === id ? category : null
  const fallbackTitle = boardCategory
    ? `${boardCategory.title} · ${boardCategory.boardLabel || '榜单'}`
    : '榜单'
  const token = ++state.boardToken
  const cached = state.boardCache && state.boardCache.id === id ? state.boardCache : null
  setTitle(cached && cached.title ? cached.title : fallbackTitle)

  app.innerHTML = `
    <section class="board-page">
      ${boardCategory ? categoryViewNav(boardCategory, 'board') : '<a class="back-btn" href="#/browse/movie?view=board">← 分类</a>'}
      <div class="page-head board-head">
        <h1 id="boardTitle">${esc((cached && cached.title) || fallbackTitle)}</h1>
        <p id="boardNote">${cached ? esc(boardNoteText(cached)) : '加载中…'}</p>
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
    openBoardCard(event.target.closest('[data-board-title]'))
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
      foot.innerHTML = `<button type="button" class="btn btn-small" id="boardMore">加载更多${total ? `（${loaded} / ${total}）` : ''}</button>`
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
        grid.innerHTML = '<div class="empty board-empty"><p>暂时没有内容。</p></div>'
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
