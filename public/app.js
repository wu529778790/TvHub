// 入口：初始化本地数据、加载片源、路由分发和全局事件。
import { state, STORAGE, readList, readSkip } from './lib/store.js'
import { isRecord, safeDecode } from './lib/text.js'
import { loadSources } from './lib/source-list.js'
import { goSearch } from './views/search.js'
import { renderHome } from './views/home.js'
import { renderSearch } from './views/search.js'
import { renderDetailRoute, stopPlayer, flushProgress, playDirect } from './views/detail.js'
import { renderLibrary } from './views/library.js'
import { renderSources } from './views/sources.js'
import { initTv, tvMode } from './lib/tv.js'
import { openTvSearch } from './lib/tv-search.js'
import { setDirectPlayHandler } from './lib/nav.js'
import { shell } from './lib/shell.js'

// 电视端点卡片直连播放器；网页端保持原来的详情页流程。
setDirectPlayHandler(playDirect)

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
  // 到这里首屏已经画出来。壳在等这一声：等不到就说明脚本没跑起来，它会给出提示
  shell.booted()
}

function route() {
  const raw = location.hash.replace(/^#/, '') || '/'
  const [pathPart, queryPart] = raw.split('?')
  const parts = pathPart.split('/').filter(Boolean).map(safeDecode)
  const view = parts[0] || 'home'
  const nav = view === 'library' ? 'library'
    : view === 'sources' ? 'sources'
    : 'home'

  // 顶部搜索框是全站唯一入口：搜索结果页回填当前关键词，其他页面清空
  const globalKeyword = document.getElementById('globalKeyword')
  if (globalKeyword) globalKeyword.value = view === 'search' ? parts[1] || '' : ''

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

  document.querySelectorAll('.nav a, .header-icon').forEach(link => {
    link.classList.toggle('active', link.dataset.nav === nav)
  })

  const tab = view === 'search' ? 'search'
    : view === 'library' || view === 'sources' ? 'library'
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
  // 分类页和榜单页都已经并进首页（分类 tab + 排行 tab），旧入口统一回首页
  if (view === 'browse' || view === 'discover' || view === 'board') {
    location.replace('#/')
    return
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
  // 手机上顶栏还要放设置齿轮，搜索框变窄，占位文案跟着收短，免得被截成半个词
  if (globalKeyword) {
    const syncPlaceholder = () => {
      const width = window.innerWidth
      globalKeyword.placeholder = width <= 380 ? '搜片名'
        : width <= 640 ? '片名或剧名'
        : '片名、剧名或演员'
    }
    syncPlaceholder()
    window.addEventListener('resize', syncPlaceholder)
  }
  if (globalForm) {
    // 电视没有物理键盘：顶栏搜索框只是入口，按 OK 交给壳的原生输入框
    const openTvHeaderSearch = () => {
      openTvSearch({
        initial: globalKeyword ? globalKeyword.value : '',
        onSubmit: value => goSearch(value)
      })
    }
    globalForm.addEventListener('submit', event => {
      event.preventDefault()
      if (tvMode) {
        openTvHeaderSearch()
        return
      }
      goSearch(globalKeyword ? globalKeyword.value : '')
    })
    if (tvMode && globalKeyword) {
      // readonly 防止 WebView 自己抢着弹软键盘；真正的输入走原生对话框
      globalKeyword.setAttribute('readonly', 'readonly')
      globalKeyword.setAttribute('inputmode', 'none')
      globalForm.addEventListener('click', event => {
        event.preventDefault()
        openTvHeaderSearch()
      })
    }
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
