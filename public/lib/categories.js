// 片库分类：顶层 type 与豆瓣/TMDB 榜单的唯一映射。
// 短剧暂时没有对应榜单，分类页只显示「最新」。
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

function categoryHref(category, view = 'latest') {
  const base = '#/browse/' + category.id
  return view === 'board' && category.board ? base + '?view=board' : base
}

function categoryViewNav(category, view = 'latest') {
  const current = categoryById(category.id)
  const categoryTabs = CATEGORIES.map(item => {
    const active = item.id === current.id
    return `<a class="browse-tab${active ? ' is-active' : ''}" role="tab" aria-selected="${active}" href="${categoryHref(item, view)}">${esc(item.title)}</a>`
  }).join('')

  const viewTabs = current.board
    ? `<div class="browse-tabs browse-views" role="tablist" aria-label="浏览方式">
        <a class="browse-tab${view === 'latest' ? ' is-active' : ''}" role="tab" aria-selected="${view === 'latest'}" href="${categoryHref(current, 'latest')}">最新</a>
        <a class="browse-tab${view === 'board' ? ' is-active' : ''}" role="tab" aria-selected="${view === 'board'}" href="${categoryHref(current, 'board')}">${esc(current.boardLabel || '榜单')}</a>
      </div>`
    : ''

  return `<div class="browse-tabs" role="tablist" aria-label="片库分类">${categoryTabs}</div>${viewTabs}`
}

export { CATEGORIES, categoryById, categoryForBoard, categoryHref, categoryViewNav }
