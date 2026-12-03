// 我的片匣：继续观看与收藏片单。
import { state, persistWatch, persistFavorites } from '../lib/store.js'
import { app, setTitle } from '../lib/ui.js'
import { esc, escAttr, firstChar, timeAgo } from '../lib/text.js'
import { imageUrl } from '../lib/api.js'
import { openTitle } from '../lib/nav.js'

export { renderLibrary }

function renderLibrary() {
  setTitle('我的片匣')
  const watch = state.watch.slice()
  const favorites = state.favorites.slice()

  app.innerHTML = `
    <section class="library">
      <div class="page-head">
        <h1>我的片匣</h1>
        <p>收藏和进度只存在这台设备，换个浏览器就看不到了。</p>
      </div>

      <div class="lib-block">
        <h2>继续观看</h2>
        ${watch.length ? `<div class="lib-list">${watch.map((record, index) => watchRow(record, index)).join('')}</div>` : `
          <div class="empty">
            <p>还没有观看记录，去搜一部试试。</p>
          </div>
        `}
      </div>

      <div class="lib-block">
        <h2>收藏片单</h2>
        ${favorites.length ? `<div class="poster-grid" id="favoriteGrid">${favorites.map((record, index) => favoriteCard(record, index)).join('')}</div>` : `
          <div class="empty">
            <p>还没有收藏。搜索结果卡片左上角的星标就是收藏按钮。</p>
          </div>
        `}
      </div>
    </section>
  `

  app.querySelectorAll('.lib-row').forEach(row => {
    row.addEventListener('click', event => {
      if (event.target.closest('[data-remove-watch]')) return
      const record = state.watch[Number(row.dataset.index)]
      if (record) openTitle(record.title, record.year, {
        title: record.title,
        year: record.year,
        poster: record.poster,
        sourceId: record.sourceId,
        type: record.type,
        remarks: record.remarks
      })
    })
  })

  app.querySelectorAll('[data-remove-watch]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation()
      state.watch.splice(Number(button.dataset.removeWatch), 1)
      persistWatch()
      renderLibrary()
    })
  })

  const favoriteGrid = document.getElementById('favoriteGrid')
  if (favoriteGrid) {
    favoriteGrid.addEventListener('click', event => {
      const remove = event.target.closest('[data-remove-fav]')
      if (remove) {
        state.favorites.splice(Number(remove.dataset.removeFav), 1)
        persistFavorites()
        renderLibrary()
        return
      }
      const card = event.target.closest('[data-title]')
      if (card) {
        const record = state.favorites[Number(card.dataset.index)]
        if (!record) return
        openTitle(record.title, record.year, {
          title: record.title,
          year: record.year,
          poster: record.poster,
          sourceId: record.sourceId,
          type: record.type,
          remarks: record.remarks
        })
      }
    })
  }
}

function watchRow(record, index) {
  const percent = Math.round(Math.min(1, Math.max(0, record.progress || 0)) * 100)
  return `
    <div class="lib-row" data-index="${index}" role="button" tabindex="0">
      <div class="lib-thumb">
        ${record.poster ? `<img src="${escAttr(imageUrl(record.poster, record.sourceId))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <span>${esc(firstChar(record.title))}</span>
      </div>
      <div class="lib-main">
        <h3>${esc(record.title)}</h3>
        <p>${esc(record.episodeName || '正片')} · ${percent ? percent + '%' : '未开始'} · ${timeAgo(record.updatedAt)}</p>
      </div>
      <div class="lib-actions">
        <button type="button" class="icon-btn" data-remove-watch="${index}" aria-label="移除记录">×</button>
      </div>
    </div>
  `
}

function favoriteCard(record, index) {
  const image = record.poster ? imageUrl(record.poster, record.sourceId) : ''
  return `
    <article class="poster-card" data-index="${index}" data-title="${escAttr(record.title)}" data-year="${escAttr(record.year || '')}" tabindex="0" role="link" aria-label="打开 ${escAttr(record.title)}">
      <div class="poster-frame">
        <span class="poster-fallback">${esc(firstChar(record.title))}</span>
        ${image ? `<img class="poster-img" src="${escAttr(image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <div class="poster-shade"></div>
        <button type="button" class="fav-btn is-on" data-remove-fav="${index}" aria-label="取消收藏">★</button>
      </div>
      <div class="poster-info">
        <h3 class="poster-title">${esc(record.title)}</h3>
        <p class="poster-sub">${esc(record.year || '年份未知')}</p>
      </div>
    </article>
  `
}
