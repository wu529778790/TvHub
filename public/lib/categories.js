// 片库分类：顶层 type 与榜单 id 的唯一映射。
// 首页的分类 tab 用 id / title 过滤最新入库，排行 tab 用 board / boardLabel 取榜单。
// boardLabel 要自带类别（热播剧 / 热门综艺），单看「热播」「热门」分不出是剧还是综艺。
const CATEGORIES = [
  { id: 'movie', title: '电影', board: 'top250', boardLabel: 'Top 250' },
  { id: 'uhd', title: '4K' },
  { id: 'series', title: '电视剧', board: 'tvhot', boardLabel: '热播剧' },
  { id: 'anime', title: '动漫', board: 'animation', boardLabel: '番剧' },
  { id: 'variety', title: '综艺', board: 'variety', boardLabel: '热门综艺' },
  { id: 'short', title: '短剧', board: '', boardLabel: '' }
]

function categoryById(categoryId) {
  return CATEGORIES.find(item => item.id === categoryId) || CATEGORIES[0]
}

function categoryForBoard(boardId) {
  return CATEGORIES.find(item => item.board === boardId) || null
}

export { CATEGORIES, categoryById, categoryForBoard }
