// 路由跳转：只改 state 和 location.hash，具体渲染交给 app.js 的 route()。
import { state } from './store.js'

export { rememberListScroll, openGroup, openTitle, resumeMeta }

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

// 继续观看入口带上去上次线路和播放地址，详情页据此直接续播，不必先全源重找。
function resumeMeta(record) {
  return {
    title: record.title,
    year: record.year,
    poster: record.poster,
    type: record.type,
    remarks: record.remarks,
    sourceId: record.sourceId,
    sourceName: record.sourceName,
    sourceUrl: record.sourceUrl,
    itemId: record.itemId,
    lineName: record.lineName,
    episodeIndex: record.episodeIndex,
    episodeName: record.episodeName,
    episodeUrl: record.episodeUrl,
    time: record.time,
    duration: record.duration,
    progress: record.progress,
    resume: true
  }
}
