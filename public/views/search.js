// 搜索页：多源并发、渐进渲染、筛选与排序。
import { state, rememberKeyword } from '../lib/store.js'
import { app, ICONS, setTitle, showToast } from '../lib/ui.js'
import { baseTitle, esc, escAttr, firstChar } from '../lib/text.js'
import { buildGroups, groupKey, groupTypes, relevanceOf } from '../lib/group.js'
import { SEARCH_CONCURRENCY, enabledSources, getJSON, posterSrc, runPool, searchPath } from '../lib/api.js'
import { openGroup } from '../lib/nav.js'
import { isFavorite, toggleFavorite } from '../lib/favorites.js'

export { goSearch, renderSearch, errorReasonLabel }

function goSearch(keyword) {
  const value = String(keyword || '').trim()
  if (!value) {
    showToast('先输入一个片名')
    return
  }
  rememberKeyword(value)
  const next = '#/search/' + encodeURIComponent(value)
  if (location.hash === next) {
    renderSearch(value, { force: true })
  } else {
    location.hash = next
  }
}

/* ---------------- search ---------------- */

function renderSearch(keyword, options = {}) {
  const query = String(keyword || '').trim()
  if (!query) {
    location.hash = '#/'
    return
  }

  const reuse = state.search && state.search.keyword === query && !options.force
  if (!reuse) {
    startSearch(query)
  }
  setTitle('搜索 ' + query)

  app.innerHTML = `
    <section class="search-view">
      <div class="search-head">
        <h1>${esc(query)}</h1>
      </div>

      <div class="search-meta">
        <p class="search-status" id="searchStatus"></p>
        <div class="source-dots" id="sourceDots"></div>
      </div>

      <div class="search-tools" id="filterBar" hidden></div>
      <div class="poster-grid" id="resultGrid" data-keyword="${escAttr(query)}"></div>
      <details class="error-box" id="errorBox" hidden></details>
    </section>
  `

  const grid = document.getElementById('resultGrid')
  grid.addEventListener('click', event => {
    const favorite = event.target.closest('[data-fav]')
    if (favorite) {
      const group = state.visibleGroups[Number(favorite.dataset.fav)]
      if (group) {
        toggleFavorite(group)
        renderResults()
      }
      return
    }
    const card = event.target.closest('[data-group]')
    if (card) {
      const group = state.visibleGroups[Number(card.dataset.group)]
      if (group) openGroup(group)
    }
  })
  grid.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const card = event.target.closest('[data-group]')
    if (!card) return
    event.preventDefault()
    const group = state.visibleGroups[Number(card.dataset.group)]
    if (group) openGroup(group)
  })

  paintSearch(true)
}

function startSearch(keyword) {
  if (state.searchAbort) state.searchAbort.abort()
  const abort = new AbortController()
  state.searchAbort = abort
  const token = ++state.searchToken
  const sources = enabledSources()

  state.search = {
    keyword,
    items: [],
    errors: [],
    status: new Map(),
    done: 0,
    total: sources.length,
    startedAt: Date.now(),
    finished: sources.length === 0,
    fallbackQueries: new Set(),
    token
  }

  if (!sources.length) return

  runPool(sources, state.searchConcurrency || SEARCH_CONCURRENCY, async source => {
    if (token !== state.searchToken) return
    try {
      const data = await getJSON(searchPath(source, keyword), { signal: abort.signal })
      if (token !== state.searchToken) return
      if (data.fallbackQuery) state.search.fallbackQueries.add(data.fallbackQuery)
      for (const item of data.items || []) {
        if (!item || !item.name) continue
        state.search.items.push({ source, item })
      }
      state.search.status.set(source.id, (data.items || []).length ? 'ok' : 'empty')
    } catch (error) {
      if (error.name === 'AbortError' || token !== state.searchToken) return
      state.search.status.set(source.id, 'error')
      state.search.errors.push({ source, message: error.message || '请求失败', code: error.code || '' })
    } finally {
      if (token === state.searchToken) {
        state.search.done += 1
        paintSearch()
      }
    }
  }).then(() => {
    if (token !== state.searchToken) return
    state.search.finished = true
    state.search.elapsed = (Date.now() - state.search.startedAt) / 1000
    paintSearch(true)
  })
}

let paintFrame = 0

function paintSearch(immediate) {
  if (!state.search) return
  const grid = document.getElementById('resultGrid')
  if (!grid || grid.dataset.keyword !== state.search.keyword) return

  if (immediate) {
    if (paintFrame) cancelAnimationFrame(paintFrame)
    paintFrame = 0
    renderAll()
    return
  }

  if (paintFrame) return
  paintFrame = requestAnimationFrame(() => {
    paintFrame = 0
    renderAll()
  })
}

function renderAll() {
  state.groupsAll = buildGroups(state.search.items, state.search.keyword)
  const keywordKey = baseTitle(state.search.keyword)
  state.search.fuzzy = state.groupsAll.length > 0 && state.groupsAll.every(group => relevanceOf(group, keywordKey) >= 3)
  // 搜索中先给筛选栏占好位置，避免第一批发结果时把网格整体顶下去
  const view = document.querySelector('.search-view')
  if (view) view.classList.toggle('is-searching', !state.search.finished)
  renderFilters()
  renderResults()
  renderSearchStatus()
  renderDots()
  renderErrors()
}

function renderSearchStatus() {
  const status = document.getElementById('searchStatus')
  if (!status || !state.search) return

  const total = state.search.total
  const done = state.search.done
  const count = state.groupsAll.length
  const seconds = state.search.finished
    ? ((state.search.elapsed || 0).toFixed(state.search.elapsed > 9 ? 0 : 1))
    : ((Date.now() - state.search.startedAt) / 1000).toFixed(1)
  const fallback = state.search.fallbackQueries && state.search.fallbackQueries.size
    ? ` · 已扩展「${esc([...state.search.fallbackQueries][0])}」`
    : ''

  if (!total) {
    status.innerHTML = '没有启用的片源，去 <a href="#/sources" style="color:var(--accent)">片源管理</a> 打开几个'
    return
  }

  if (state.search.finished) {
    status.innerHTML = count
      ? `找到 <strong>${count}</strong> 部 · ${done}/${total} 个片源 · ${seconds}s${fallback}`
      : `没有搜到《${esc(state.search.keyword)}》 · ${done}/${total} 个片源 · ${seconds}s`
  } else {
    status.innerHTML = `正在搜索 <strong>${done}/${total}</strong> 个片源 · 已找到 ${count} 部 · ${seconds}s${fallback}`
  }
}

function renderDots() {
  const box = document.getElementById('sourceDots')
  if (!box || !state.search) return
  const sources = enabledSources()
  // 只在片源列表变化时重建节点，其余情况原地改状态，避免整排点反复闪动
  const signature = sources.map(source => source.id).join('|')
  if (box.dataset.signature !== signature) {
    box.innerHTML = sources.map(source => `<span class="dot" title="${escAttr(source.name)}"></span>`).join('')
    box.dataset.signature = signature
  }
  sources.forEach((source, index) => {
    const node = box.children[index]
    if (!node) return
    const status = state.search.status.get(source.id) || 'pending'
    const className = `dot ${dotClass(status)}`
    if (node.className !== className) node.className = className
    const title = `${source.name}：${statusText(status)}`
    if (node.title !== title) node.title = title
  })
}

// empty 会与全局空状态样式 .empty 撞名，这里做一次映射
function dotClass(status) {
  return status === 'empty' ? 'noresult' : status
}

function statusText(status) {
  if (status === 'ok') return '有结果'
  if (status === 'empty') return '无结果'
  if (status === 'error') return '失败'
  return '搜索中'
}

const ERROR_REASON_LABELS = {
  timeout: '超时',
  network: '网络错误',
  upstream: '源站异常',
  bad_payload: '数据异常',
  too_large: '响应过大',
  not_found: '无此条目'
}

function errorReasonLabel(code) {
  return ERROR_REASON_LABELS[code] || '请求失败'
}

function renderErrors() {
  const box = document.getElementById('errorBox')
  if (!box || !state.search) return
  if (!state.search.errors.length) {
    box.hidden = true
    return
  }

  const counts = new Map()
  for (const item of state.search.errors) {
    const label = errorReasonLabel(item.code)
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  const summary = [...counts.entries()]
    .map(([label, count]) => (count > 1 ? `${label} ${count}` : label))
    .join(' · ')

  box.hidden = false
  box.innerHTML = `
    <summary>${state.search.errors.length} 个片源没有响应（${esc(summary)}）</summary>
    <ul>
      ${state.search.errors.map(item => `<li>${esc(item.source.name)} <code>${esc(item.message)}</code></li>`).join('')}
    </ul>
  `
}

function renderFilters() {
  const bar = document.getElementById('filterBar')
  if (!bar) return

  if (!state.groupsAll.length) {
    // 搜索中先摆一个不可见的占位块，免得结果回来时筛选栏突然插进来把网格顶下去
    const waiting = state.search && !state.search.finished
    bar.hidden = !waiting
    bar.classList.toggle('is-placeholder', !!waiting)
    if (waiting) bar.innerHTML = ''
    return
  }
  bar.hidden = false
  bar.classList.remove('is-placeholder')

  const typeCount = new Map()
  const yearCount = new Map()
  for (const group of state.groupsAll) {
    for (const type of groupTypes(group)) typeCount.set(type, (typeCount.get(type) || 0) + 1)
    if (group.year) yearCount.set(group.year, (yearCount.get(group.year) || 0) + 1)
  }

  const types = [...typeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(entry => entry[0])
  const years = [...yearCount.keys()].sort((a, b) => b.localeCompare(a)).slice(0, 10)

  if (state.filters.type && !types.includes(state.filters.type)) state.filters.type = ''
  if (state.filters.year && !years.includes(state.filters.year)) state.filters.year = ''

  bar.hidden = false
  bar.innerHTML = `
    <div class="filter-row">
      <span class="filter-label">类型</span>
      <div class="filter-scroll">
        ${chipButton('type', '', '全部', state.filters.type === '')}
        ${types.map(type => chipButton('type', type, type, state.filters.type === type)).join('')}
      </div>
    </div>
    <div class="filter-row">
      <span class="filter-label">年份</span>
      <div class="filter-scroll">
        ${chipButton('year', '', '全部', state.filters.year === '')}
        ${years.map(year => chipButton('year', year, year, state.filters.year === year)).join('')}
      </div>
      <label class="sort-wrap" for="sortSelect">
        <span class="filter-label">排序</span>
        <select class="sort-select" id="sortSelect">
          <option value="relevance"${state.sort === 'relevance' ? ' selected' : ''}>相关度</option>
          <option value="sources"${state.sort === 'sources' ? ' selected' : ''}>片源数</option>
          <option value="year"${state.sort === 'year' ? ' selected' : ''}>年份</option>
        </select>
      </label>
    </div>
  `

  bar.querySelectorAll('[data-filter]').forEach(button => {
    button.addEventListener('click', () => {
      state.filters[button.dataset.filter] = button.dataset.value
      renderFilters()
      renderResults()
    })
  })

  const sortSelect = document.getElementById('sortSelect')
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value
      renderResults()
    })
  }
}

function chipButton(filter, value, label, active) {
  return `<button type="button" class="filter-chip${active ? ' is-active' : ''}" data-filter="${filter}" data-value="${escAttr(value)}">${esc(label)}</button>`
}

function renderResults() {
  const grid = document.getElementById('resultGrid')
  if (!grid || !state.search) return

  if (!state.groupsAll.length && !state.search.finished) {
    if (grid.dataset.mode !== 'skeleton') {
      grid.dataset.mode = 'skeleton'
      grid.innerHTML = Array.from({ length: 10 }, () => `
        <div class="poster-card skeleton-card">
          <div class="poster-frame"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
      `).join('')
    }
    return
  }

  let groups = state.groupsAll.slice()

  if (state.filters.type) {
    groups = groups.filter(group => groupTypes(group).includes(state.filters.type))
  }
  if (state.filters.year) {
    groups = groups.filter(group => group.year === state.filters.year)
  }

  if (state.sort === 'sources') {
    groups.sort((a, b) => b.sources.length - a.sources.length || (b.year || '').localeCompare(a.year || ''))
  } else if (state.sort === 'year') {
    groups.sort((a, b) => (b.year || '').localeCompare(a.year || '') || b.sources.length - a.sources.length)
  }

  state.visibleGroups = groups

  if (!groups.length) {
    grid.dataset.mode = 'empty'
    if (!state.search.total) {
      grid.innerHTML = `
        <div class="empty" style="grid-column:1/-1">
          <span class="big">源</span>
          <h2>还没有启用片源</h2>
          <a class="btn btn-small" href="#/sources">片源管理</a>
        </div>
      `
      return
    }

    if (!state.groupsAll.length) {
      grid.innerHTML = `
        <div class="empty" style="grid-column:1/-1">
          <span class="big">无</span>
          <h2>没有搜到《${esc(state.search.keyword)}》</h2>
          <a class="btn btn-small" href="#/sources">管理片源</a>
        </div>
      `
      return
    }

    grid.innerHTML = `
      <div class="empty" style="grid-column:1/-1">
        <span class="big">空</span>
        <h2>没有符合筛选的片子</h2>
        <button type="button" class="btn btn-small" id="resetFilters">清空筛选</button>
      </div>
    `
    const reset = document.getElementById('resetFilters')
    if (reset) {
      reset.addEventListener('click', () => {
        state.filters = { type: '', year: '' }
        renderFilters()
        renderResults()
      })
    }
    return
  }

  grid.dataset.mode = 'results'

  // 按片名 + 年份复用旧卡片：每个片源回来都重建一遍 innerHTML 的话，
  // 所有海报会重新淡入一次、图片重新解码，看起来就是整块在跳。
  const existing = new Map()
  for (const node of Array.from(grid.children)) {
    const key = node.dataset && node.dataset.key
    if (key) existing.set(key, node)
  }

  const order = groups.map(group => groupKey(group))
  const current = Array.from(grid.children).map(node =>
    node.dataset.key || (node.classList.contains('fuzzy-note') ? '__note__' : '')
  )
  const sameOrder = current.length === order.length + (state.search.fuzzy ? 1 : 0) &&
    (!state.search.fuzzy || current[0] === '__note__') &&
    order.every((key, index) => current[index + (state.search.fuzzy ? 1 : 0)] === key)

  // 顺序没变就原地更新，别搬家：移出再插回会让 CSS 动画从头播
  if (sameOrder) {
    groups.forEach((group, index) => {
      const card = existing.get(groupKey(group))
      if (card) updatePosterCard(card, group, index)
    })
    return
  }

  const fragment = document.createDocumentFragment()
  if (state.search.fuzzy) fragment.append(fuzzyNoteNode())
  groups.forEach((group, index) => {
    const key = groupKey(group)
    let card = existing.get(key)
    existing.delete(key)
    if (!card) {
      card = createPosterCard(group, index)
      card.dataset.key = key
      card.classList.add('is-new')
      // 重排时节点会被移出再插回，动画会重头播；播完就摘掉类，旧卡片不再反复淡入
      card.addEventListener('animationend', () => card.classList.remove('is-new'), { once: true })
    }
    updatePosterCard(card, group, index)
    fragment.append(card)
  })
  grid.replaceChildren(fragment)
}

function fuzzyNoteNode() {
  const node = document.createElement('div')
  node.className = 'fuzzy-note'
  const label = document.createElement('b')
  label.textContent = '没有精确匹配'
  node.append(label)
  return node
}

function createPosterCard(group, index) {
  const template = document.createElement('template')
  template.innerHTML = posterCard(group, index).trim()
  return template.content.firstElementChild
}

function updatePosterCard(card, group, index) {
  const meta = [group.year, group.type, group.area].filter(Boolean).join(' · ')
  card.dataset.group = index
  card.setAttribute('aria-label', `打开 ${group.title}`)
  card.querySelector('.poster-title').textContent = group.title
  card.querySelector('.poster-sub').textContent = meta || '年份未知'
  card.querySelector('.poster-remarks').textContent = group.remarks || ''
  card.querySelector('.badge').textContent = `${group.sources.length} 源`

  const image = posterSrc(group)
  const frame = card.querySelector('.poster-frame')
  const current = frame.querySelector('.poster-img')
  if (image) {
    if (!current) {
      const img = document.createElement('img')
      img.className = 'poster-img'
      img.alt = ''
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
      img.setAttribute('src', image)
      frame.insertBefore(img, frame.querySelector('.poster-shade'))
    } else if (current.getAttribute('src') !== image) {
      current.setAttribute('src', image)
    }
  } else if (current) {
    current.remove()
  }

  const favorite = isFavorite(groupKey(group))
  const fav = card.querySelector('.fav-btn')
  fav.dataset.fav = index
  fav.classList.toggle('is-on', favorite)
  fav.textContent = favorite ? '★' : '☆'
  fav.setAttribute('aria-label', favorite ? '取消收藏' : '收藏')
}

function posterCard(group, index) {
  const image = posterSrc(group)
  const favorite = isFavorite(groupKey(group))
  const meta = [group.year, group.type, group.area].filter(Boolean).join(' · ')
  return `
    <article class="poster-card" data-group="${index}" tabindex="0" role="link" aria-label="打开 ${escAttr(group.title)}" style="animation-delay:${Math.min(index * 18, 220)}ms">
      <div class="poster-frame">
        <span class="poster-fallback">${esc(firstChar(group.title))}</span>
        ${image ? `<img class="poster-img" src="${escAttr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <div class="poster-shade"></div>
        <span class="badge">${group.sources.length} 源</span>
        <span class="play-hint">${ICONS.play} 播放</span>
        <button type="button" class="fav-btn${favorite ? ' is-on' : ''}" data-fav="${index}" aria-label="${favorite ? '取消收藏' : '收藏'}">${favorite ? '★' : '☆'}</button>
      </div>
      <div class="poster-info">
        <h3 class="poster-title">${esc(group.title)}</h3>
        <p class="poster-sub">${esc(meta || '年份未知')}</p>
        <p class="poster-remarks">${esc(group.remarks || '')}</p>
      </div>
    </article>
  `
}
