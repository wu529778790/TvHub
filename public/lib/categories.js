// 片库分类：顶层 type 与榜单 id 的唯一映射。
// 首页的排行 tab 用 board / boardLabel 取榜单，分类页本身只给「最新」。
import { esc } from './text.js'

const CATEGORIES = [
  { id: 'movie', title: '电影', board: 'top250', boardLabel: 'Top 250' },
  { id: 'series', title: '电视剧', board: 'tvhot', boardLabel: '热播' },
  { id: 'anime', title: '动漫', board: 'animation', boardLabel: '番剧' },
  { id: 'variety', title: '综艺', board: 'variety', boardLabel: '热门' },
  { id: 'short', title: '短剧', board: '', boardLabel: '' }
]

function categoryById(categoryId) {
  return CATEGORIES.find(item => item.id === categoryId) || CATEGORIES[0]
}

function categoryForBoard(boardId) {
  return CATEGORIES.find(item => item.board === boardId) || null
}

function categoryHref(category) {
  return '#/browse/' + category.id
}

function categoryTabs(category) {
  const current = categoryById(category.id)
  const tabs = CATEGORIES.map(item => {
    const active = item.id === current.id
    return `<a class="browse-tab${active ? ' is-active' : ''}" role="tab" aria-selected="${active}" href="${categoryHref(item)}">${esc(item.title)}</a>`
  }).join('')

  return `<div class="browse-tabs" role="tablist" aria-label="片库分类">${tabs}</div>`
}

export { CATEGORIES, categoryById, categoryForBoard, categoryHref, categoryTabs }
