// 片库：按分类从已启用的片源里取「最新入库」，浏览器并发问多个源再合并。
// 每个源只取两个叶子类目（动作片、国产剧…），避免把整站最新列表拉一遍。
import { state } from '../lib/store.js'
import { app, ICONS, setTitle } from '../lib/ui.js'
import { baseTitle, esc, escAttr, firstChar } from '../lib/text.js'
import { enabledSources, getJSON, imageUrl, runPool } from '../lib/api.js'
import { openTitle } from '../lib/nav.js'

export { renderBrowse, CATEGORIES, fetchBrowsePage, browseCard, openBrowseCard }

const CATEGORIES = [
  { id: 'movie', title: '电影' },
  { id: 'series', title: '电视剧' },
  { id: 'anime', title: '动漫' },
  { id: 'variety', title: '综艺' },
  { id: 'short', title: '短剧' }
]

const PAGE_SOURCES = 8
const PAGE_CARDS = 48
const CONCURRENCY = 6

let token = 0

function renderBrowse(categoryId) {
  const category = CATEGORIES.find(item => item.id === categoryId) || CATEGORIES[0]
  const all = enabledSources()
  const sources = all.slice(0, PAGE_SOURCES)
  const myToken = ++token

  setTitle(category.title + '片源')
  app.innerHTML = `
    <section class="browse-page">
      <div class="browse-head">
        <h1 class="sr-only">TvHub 影视片源</h1>
        <p class="browse-note" id="browseNote">${all.length ? '正在取片…' : '还没有启用片源'}</p>
      </div>

      <div class="browse-tabs" role="tablist" aria-label="片库分类">
        ${CATEGORIES.map(item => `<a class="browse-tab${item.id === category.id ? ' is-active' : ''}" role="tab" aria-selected="${item.id === category.id}" href="#/browse/${item.id}">${esc(item.title)}</a>`).join('')}
      </div>

      <div class="board-grid" id="browseGrid">${skeletonCards(12)}</div>
      <div class="board-foot" id="browseFoot"></div>
    </section>
  `

  const grid = document.getElementById('browseGrid')
  const foot = document.getElementById('browseFoot')
  const note = document.getElementById('browseNote')

  if (!sources.length) {
    grid.innerHTML = '<div class="empty board-empty"><p>还没有启用片源。</p></div>'
    foot.innerHTML = '<a class="btn btn-small" href="#/sources">片源管理</a>'
    return
  }

  let page = 0
  let loading = false
  let hasMore = true
  let shown = 0
  let observer = null
  const seen = new Set()

  grid.addEventListener('click', event => {
    openBrowseCard(event.target.closest('[data-browse-title]'))
  })

  function stopObserve() {
    if (observer) {
      observer.disconnect()
      observer = null
    }
  }

  function observeMore() {
    if (typeof IntersectionObserver === 'undefined') return
    const button = document.getElementById('browseMore')
    if (!button) return
    if (!observer) {
      observer = new IntersectionObserver(entries => {
        if (!grid.isConnected) {
          stopObserve()
          return
        }
        if (entries.some(entry => entry.isIntersecting)) loadNext()
      }, { rootMargin: '500px 0px' })
    }
    observer.disconnect()
    observer.observe(button)
  }

  function renderFoot() {
    if (!foot) return
    if (hasMore) {
      foot.innerHTML = `<button type="button" class="btn btn-small" id="browseMore">加载更多（${shown} 部）</button>`
      document.getElementById('browseMore')?.addEventListener('click', loadNext)
      observeMore()
      return
    }
    stopObserve()
    foot.innerHTML = shown ? `<span class="board-done">已显示全部 ${shown} 部</span>` : ''
  }

  async function loadNext() {
    if (loading || !hasMore) return
    loading = true
    const nextPage = page + 1
    foot.innerHTML = `<span class="board-loading"><span class="spinner"></span>正在取片…</span>`

    let done = 0
    let failed = 0
    let ok = 0
    let anyMore = false
    const collected = []

    await runPool(sources, CONCURRENCY, async source => {
      try {
        const data = await getJSON(browsePath(source, category.id, nextPage))
        if (myToken !== token) return
        ok += 1
        if (data.hasMore) anyMore = true
        for (const item of data.items || []) {
          collected.push({ ...item, sourceId: source.id, sourceName: source.name })
        }
      } catch (error) {
        failed += 1
      } finally {
        done += 1
        if (myToken === token && foot && loading) {
          foot.innerHTML = `<span class="board-loading"><span class="spinner"></span>已取 ${done}/${sources.length}</span>`
        }
      }
    })

    if (myToken !== token || !grid.isConnected) return

    page = nextPage
    hasMore = anyMore
    const fresh = mergeItems(collected, seen)
    const cards = fresh.slice(0, PAGE_CARDS)
    if (cards.length) {
      if (!shown) grid.innerHTML = ''
      grid.insertAdjacentHTML('beforeend', cards.map((item, index) => browseCard(item, shown + index)).join(''))
      shown += cards.length
    }

    if (shown) {
      note.textContent = `${shown} 部${failed ? `（${failed} 个源未响应）` : ''}`
    } else if (failed === sources.length) {
      grid.innerHTML = '<div class="empty board-empty"><p>暂时没有内容。</p></div>'
      hasMore = false
    }

    loading = false
    renderFoot()
  }

  renderFoot()
  loadNext()
}

// 首页分类 tab 翻页复用：单页取数 + 合并 + hasMore，口径与片库 loadNext 一致。
async function fetchBrowsePage(category, page, options = {}) {
  const sources = enabledSources().slice(0, PAGE_SOURCES)
  const collected = []
  let anyMore = false
  await runPool(sources, CONCURRENCY, async source => {
    try {
      const data = await getJSON(browsePath(source, category, page), { signal: options.signal })
      if (data.hasMore) anyMore = true
      for (const item of data.items || []) {
        collected.push({ ...item, sourceId: source.id, sourceName: source.name })
      }
    } catch {}
  })
  return { items: mergeItems(collected, new Set()), hasMore: anyMore }
}

function openBrowseCard(card) {
  if (!card || !card.dataset.browseTitle) return
  openTitle(card.dataset.browseTitle, card.dataset.browseYear, {
    title: card.dataset.browseTitle,
    year: card.dataset.browseYear,
    poster: card.dataset.browsePoster,
    type: card.dataset.browseType,
    area: card.dataset.browseArea,
    remarks: card.dataset.browseRemarks,
    sourceId: card.dataset.browseSource
  })
}

function browsePath(source, category, page) {
  const params = new URLSearchParams({ cat: category, page: String(page) })
  if (source.custom) params.set('url', source.url)
  else params.set('source', source.id)
  return '/api/browse?' + params
}

function mergeItems(items, seen) {
  const byKey = new Map()
  for (const item of items) {
    if (!item || !item.name) continue
    const key = mergeKey(item)
    if (seen.has(key)) continue
    const hit = byKey.get(key)
    if (!hit || betterItem(item, hit)) byKey.set(key, item)
  }
  const list = [...byKey.values()]
  list.sort((a, b) => (b.year || '').localeCompare(a.year || '') || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'))
  list.forEach(item => seen.add(mergeKey(item)))
  return list
}

// 有的源把年份写进片名（「奥德赛2026」），和另一条「奥德赛」+ 年份 2026 会并成两张卡。
// 合并时用归一化标题，展示时只剥掉与年份一致的尾部数字，保留原片名的大小写和空格。
function displayTitle(item) {
  const raw = String(item.name || '').trim()
  const year = String(item.year || '')
  if (!year || !raw.endsWith(year) || raw.length <= year.length) return raw
  return raw.slice(0, -year.length).replace(/[\s·:：\-—_]+$/, '') || raw
}

function mergeTitle(item) {
  let title = baseTitle(item.name) || String(item.name || '')
  const year = String(item.year || '')
  if (year && title.endsWith(year) && title.length > year.length) title = title.slice(0, -year.length)
  return (title.replace(/(?:19|20)\d{2}$/, '') || title)
}

function mergeKey(item) {
  return mergeTitle(item) + '|' + String(item.year || '')
}

function betterItem(next, current) {
  if ((next.episodes || 0) !== (current.episodes || 0)) return (next.episodes || 0) > (current.episodes || 0)
  return (next.lines || 0) > (current.lines || 0)
}

function browseCard(item, index) {
  const title = displayTitle(item)
  const cover = item.pic ? imageUrl(item.pic, item.sourceId) : ''
  const meta = [item.year, item.area || item.type].filter(Boolean).join(' · ')
  const tag = item.remarks || (item.episodes > 1 ? `${item.episodes} 集` : '')
  return `
    <button type="button" class="shelf-card board-card" data-browse-title="${escAttr(title)}" data-browse-year="${escAttr(item.year || '')}" data-browse-poster="${escAttr(item.pic || '')}" data-browse-type="${escAttr(item.type || '')}" data-browse-area="${escAttr(item.area || '')}" data-browse-remarks="${escAttr(item.remarks || '')}" data-browse-source="${escAttr(item.sourceId || '')}" style="animation-delay:${Math.min((index % 20) * 30, 300)}ms" aria-label="在片源里找《${escAttr(title)}》">
      <span class="shelf-poster">
        <span class="shelf-fallback">${esc(firstChar(title))}</span>
        ${cover ? `<img src="${escAttr(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        ${tag ? `<span class="shelf-tag">${esc(tag)}</span>` : ''}
      </span>
      <span class="shelf-name">${esc(title)}</span>
      <span class="shelf-meta">${esc(meta || item.sourceName || '年份未知')}</span>
    </button>
  `
}

function skeletonCards(count) {
  return Array.from({ length: count }, (_, index) => (
    `<span class="skeleton-poster board-skeleton" style="animation-delay:${index * 40}ms"></span>`
  )).join('')
}
