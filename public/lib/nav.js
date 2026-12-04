// 路由跳转：只改 state 和 location.hash，具体渲染交给 app.js 的 route()。
import { state } from './store.js'
import { tvMode } from './tv.js'

export { rememberListScroll, openGroup, openTitle, resumeMeta, setDirectPlayHandler }

// 电视端点卡片直接进视频：具体取线路与起播由 detail.js 注入，nav 只负责分流。
let directPlayHandler = null

function setDirectPlayHandler(handler) {
  directPlayHandler = typeof handler === 'function' ? handler : null
}

function rememberListScroll() {
  if (location.hash.startsWith('#/search/') || location.hash === '#/library') {
    state.listScroll = window.scrollY
    state.listScrollHash = location.hash
  }
}

function openGroup(group) {
  const primary = group && (group.primary || (group.sources && group.sources[0]))
  if (tvMode && directPlayHandler && primary && primary.source && primary.item) {
    const meta = {
      title: group.title,
      year: group.year,
      poster: group.poster,
      type: group.type,
      area: group.area,
      remarks: group.remarks,
      sourceId: primary.source.id,
      sourceName: primary.source.name,
      sourceUrl: primary.source.url || '',
      itemId: primary.item.id,
      group
    }
    if (directPlayHandler(group.title, group.year, meta)) return
  }

  rememberListScroll()
  state.pendingGroup = group
  const params = new URLSearchParams()
  if (group.year) params.set('year', group.year)
  const query = params.toString()
  location.hash = '#/detail/' + encodeURIComponent(group.title) + (query ? '?' + query : '')
}

function openTitle(title, year, meta) {
  // 卡片带着片源与影片 ID 时不再进详情页：电视上直接全屏起播
  if (tvMode && directPlayHandler && meta && meta.itemId && meta.sourceId) {
    if (directPlayHandler(title, year, meta)) return
  }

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
