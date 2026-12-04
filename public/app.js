// 入口：初始化本地数据、加载片源、路由分发和全局事件。
import { state, STORAGE, readList, readSkip } from './lib/store.js'
import { isRecord, safeDecode } from './lib/text.js'
import { loadSources } from './lib/source-list.js'
import { goSearch } from './views/search.js'
import { renderHome, renderCategoryBoard } from './views/home.js'
import { renderBrowse } from './views/browse.js'
import { categoryById, categoryForBoard } from './lib/categories.js'
import { renderSearch } from './views/search.js'
import { renderDetailRoute, stopPlayer, flushProgress } from './views/detail.js'
import { renderLibrary } from './views/library.js'
import { renderSources } from './views/sources.js'
import { initTv } from './lib/tv.js'

async function init() {
  initTv()
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
  state.favorites = readList(STORAGE.favorites, isRecord)
  state.watch = readList(STORAGE.watch, isRecord)
  state.history = readList(STORAGE.history, item => typeof item === 'string').slice(0, 8)
  state.skip = readSkip()
  bindGlobal()
  await loadSources()
  route()
}

function route() {
  const raw = location.hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = raw.split('?')
  const parts = pathPart.split('/').filter(Boolean).map(safeDecode)
  const view = parts[0] || 'home'
  const nav = view === 'library' ? 'library'
    : view === 'sources' ? 'sources'
    : view === 'browse' || view === 'discover' || view === 'board' ? 'categories'
    : 'home'

  // 顶部搜索框是全站唯一入口：搜索结果页回填当前关键词，其他页面清空
  const globalKeyword = document.getElementById('globalKeyword')
  if (globalKeyword) globalKeyword.value = view === 'search' ? parts[1] || '' : ''

  // 离开榜单前记下滚动位置，返回时连已加载的页一起还原
  if (state.boardCache && document.getElementById('boardGrid')) {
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
  document.body.classList.toggle('is-home', !parts.length)
  document.body.classList.remove('home-no-hero')
  document.body.classList.remove('drawer-open')

  document.querySelectorAll('.nav a, .avatar-btn').forEach(link => {
    link.classList.toggle('active', link.dataset.nav === nav)
  })

  const tab = view === 'search' ? 'search'
    : view === 'library' || view === 'sources' ? 'library'
    : view === 'browse' || view === 'discover' || view === 'board' ? 'categories'
    : 'home'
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
  if (view === 'discover') {
    location.replace('#/browse/movie?view=board')
    return
  }
  if (view === 'board') {
    const category = categoryForBoard(parts[1] || '')
    location.replace('#/browse/' + (category ? category.id : 'movie') + '?view=board')
    return
  }
  if (view === 'browse') {
    const category = categoryById(parts[1] || 'movie')
    const mode = new URLSearchParams(queryPart || '').get('view')
    if (mode === 'board') {
      if (!category.board) {
        location.replace('#/browse/' + category.id)
        return
      }
      return renderCategoryBoard(category.id)
    }
    return renderBrowse(category.id)
  }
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

init()
