// 路由跳转：只改 state 和 location.hash，具体渲染交给 app.js 的 route()。
import { state } from './store.js'

export { rememberListScroll, openGroup, openTitle }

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
