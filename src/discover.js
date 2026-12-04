// 首页内容：默认取豆瓣公开接口（m.douban.com rexxar）的榜单集合。
// 如果配置了 TMDB_API_KEY / TMDB_TOKEN，则改用 TMDB（电视盒子常用那套）。
// 这里只产出陈列用的元数据（标题、年份、评分、海报），播放仍走采集片源。

// 改返回结构或新增字段（比如 backdrop）时必须 +1：缓存 key 里带这个版本号，
// 否则边缘上旧结构的 6 小时缓存还会继续下发，首页 banner 会整块不出来。
export const DISCOVER_VERSION = 5

export const BOARDS = [
  { id: 'tvhot', title: '热播剧集', note: '这几天在追的', collection: 'tv_hot' },
  { id: 'top250', title: '豆瓣 Top 250', note: '值得反复看', collection: 'movie_top250' },
  { id: 'variety', title: '热门综艺', note: '下饭用', collection: 'tv_variety_show' },
  { id: 'animation', title: '动画番剧', note: '每周等更新', collection: 'tv_animation' }
]

const BOARD_LIMIT = 12
const BOARD_TIMEOUT_MS = 7000
const MAX_BOARD_PAGE = 50
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w342'
const TMDB_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w1280'

const TMDB_BOARDS = {
  tvhot: { path: '/tv/popular', kind: 'tv', title: '热门剧集', note: 'TMDB 热播榜' },
  top250: { path: '/movie/top_rated', kind: 'movie', title: '高分电影', note: 'TMDB 评分前列' },
  variety: { path: '/discover/tv?with_genres=10764&sort_by=popularity.desc', kind: 'tv', title: '热门综艺', note: '真人秀' },
  animation: { path: '/discover/tv?with_genres=16&sort_by=popularity.desc', kind: 'tv', title: '动画番剧', note: '每周等更新' }
}

export async function loadDiscover(env) {
  const token = String((env && (env.TMDB_TOKEN || env.TMDB_API_KEY)) || '').trim()

  let provider = 'douban'
  let sections = []

  if (token) {
    provider = 'tmdb'
    sections = await loadBoards(BOARDS.map(board => ({
      ...TMDB_BOARDS[board.id],
      id: board.id,
      loader: () => fetchTmdbBoard(token, TMDB_BOARDS[board.id])
    })))
  }

  // TMDB 被墙或 Key 失效时退回豆瓣，保证首页有内容可放
  if (sections.length < 3) {
    const doubanSections = await loadBoards(BOARDS.map(board => ({
      id: board.id,
      title: board.title,
      note: board.note,
      loader: () => fetchDoubanBoard(board.collection)
    })))
    if (doubanSections.length > sections.length) {
      sections = doubanSections
      provider = 'douban'
    }
  }

  return {
    version: DISCOVER_VERSION,
    provider,
    updatedAt: new Date().toISOString(),
    sections
  }
}

async function loadBoards(boards) {
  const results = await Promise.allSettled(boards.map(board => board.loader()))
  const sections = []

  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') return
    const value = result.value || {}
    const items = Array.isArray(value.items) ? value.items : []
    if (items.length < 3) return
    const board = boards[index]
    sections.push({
      id: board.id,
      title: board.title,
      note: board.note,
      total: Number(value.total) || items.length,
      items
    })
  })

  return sections
}

// 完整榜单页按页取，首页仍只取前 12 条。
export async function loadBoard(env, boardId, options = {}) {
  const board = BOARDS.find(item => item.id === boardId)
  if (!board) return null

  const page = Math.max(1, Number(options.page) || 1)
  const size = Math.min(60, Math.max(12, Number(options.size) || 60))
  const start = (page - 1) * size
  const token = String((env && (env.TMDB_TOKEN || env.TMDB_API_KEY)) || '').trim()

  if (token) {
    try {
      const result = await fetchTmdbBoard(token, TMDB_BOARDS[board.id], page)
      if (result.items.length) {
        return {
          version: DISCOVER_VERSION,
          provider: 'tmdb',
          id: board.id,
          title: TMDB_BOARDS[board.id].title,
          note: TMDB_BOARDS[board.id].note,
          page,
          size,
          total: result.total,
          hasMore: result.hasMore && page < MAX_BOARD_PAGE,
          items: result.items.map((item, index) => ({
            ...item,
            rank: item.rank || start + index + 1
          }))
        }
      }
    } catch {
      // 和首页一样，TMDB 不可用时退回豆瓣
    }
  }

  const result = await fetchDoubanBoard(board.collection, start, size)
  return {
    version: DISCOVER_VERSION,
    provider: 'douban',
    id: board.id,
    title: board.title,
    note: board.note,
    page,
    size,
    total: result.total,
    hasMore: page < MAX_BOARD_PAGE && start + result.items.length < result.total,
    items: result.items
  }
}

async function fetchDoubanBoard(collection, start = 0, count = BOARD_LIMIT) {
  const target = new URL(`https://m.douban.com/rexxar/api/v2/subject_collection/${collection}/items`)
  target.searchParams.set('start', String(start))
  target.searchParams.set('count', String(count))

  const data = await fetchJson(target.toString(), {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    'Referer': 'https://m.douban.com/'
  })

  const raw = Array.isArray(data && data.subject_collection_items) ? data.subject_collection_items : []
  return {
    items: collect(raw.map(normalizeDoubanItem)),
    total: Number(data && data.total) || 0
  }
}

async function fetchTmdbBoard(token, board, page = 1) {
  const target = new URL('https://api.themoviedb.org/3' + board.path)
  target.searchParams.set('language', 'zh-CN')
  target.searchParams.set('page', String(page))
  if (!token.startsWith('eyJ')) target.searchParams.set('api_key', token)

  const headers = {
    'Accept': 'application/json',
    ...(token.startsWith('eyJ') ? { 'Authorization': 'Bearer ' + token } : {})
  }
  const data = await fetchJson(target.toString(), headers)
  const raw = Array.isArray(data && data.results) ? data.results : []
  return {
    items: collect(raw.map(item => normalizeTmdbItem(item, board.kind))),
    total: Number(data && data.total_results) || 0,
    hasMore: Number(data && data.page) < Number(data && data.total_pages)
  }
}

async function fetchJson(url, headers) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), BOARD_TIMEOUT_MS)
  let response
  try {
    response = await fetch(url, {
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        ...headers
      },
      signal: controller.signal,
      cf: { cacheTtl: 1800, cacheEverything: true }
    })
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) throw new Error('片单接口返回 ' + response.status)
  return response.json()
}

function collect(list) {
  const items = []
  const seen = new Set()
  for (const item of list) {
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    items.push(item)
  }
  return items
}

function normalizeDoubanItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id || '').trim()
  const title = String(raw.title || '').trim().slice(0, 80)
  if (!id || !title) return null

  const subtitle = String(raw.card_subtitle || raw.info || '').trim()
  const parts = subtitle.split(' / ').map(part => part.trim()).filter(Boolean)

  let year = String(raw.year || '').trim()
  if (!/^\d{4}$/.test(year)) {
    const match = subtitle.match(/(?:^|\/)\s*(\d{4})\s*(?:\/|$)/)
    year = match ? match[1] : ''
  }

  const area = /^[\u4e00-\u9fa5A-Za-z·\s]{2,12}$/.test(parts[1] || '') ? parts[1] : ''
  const genres = (parts[2] || '').split(/\s+/).filter(Boolean).slice(0, 2).join(' ')
  const rating = raw.rating && Number(raw.rating.value)

  return {
    id,
    title,
    year,
    area,
    genres: genres.slice(0, 20),
    cover: pickDoubanCover(raw),
    rate: rating > 0 ? Math.round(rating * 10) / 10 : 0,
    episodes: String(raw.episodes_info || '').trim().slice(0, 16),
    rank: Number(raw.rank) || 0,
    kind: raw.type === 'tv' ? 'tv' : 'movie'
  }
}

function pickDoubanCover(raw) {
  const candidates = []
  if (raw.cover && raw.cover.url) candidates.push(raw.cover.url)
  if (raw.pic && raw.pic.large) candidates.push(raw.pic.large)
  if (raw.pic && raw.pic.normal) candidates.push(raw.pic.normal)
  if (raw.cover_url) candidates.push(raw.cover_url)
  for (const value of candidates) {
    const url = String(value || '').trim()
    if (/^https:\/\/img\d*\.doubanio\.com\//.test(url)) return url.replace('/m_ratio_poster/', '/s_ratio_poster/')
  }
  return ''
}

function normalizeTmdbItem(raw, kind) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id || '').trim()
  const title = String(raw.title || raw.name || '').trim().slice(0, 80)
  if (!id || !title) return null

  const date = String(raw.release_date || raw.first_air_date || '')
  const rating = Number(raw.vote_average)
  const cover = raw.poster_path ? TMDB_IMAGE_BASE + raw.poster_path : ''
  const backdrop = raw.backdrop_path ? TMDB_BACKDROP_BASE + raw.backdrop_path : ''

  return {
    id,
    title,
    year: /^\d{4}/.test(date) ? date.slice(0, 4) : '',
    area: Array.isArray(raw.origin_country) ? String(raw.origin_country[0] || '') : '',
    genres: '',
    cover,
    backdrop,
    rate: rating > 0 ? Math.round(rating * 10) / 10 : 0,
    episodes: '',
    kind
  }
}
