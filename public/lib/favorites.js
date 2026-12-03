// 收藏动作：只改 state 和 localStorage，页面重绘由调用方负责。
import { state, persistFavorites } from './store.js'
import { groupKey } from './group.js'
import { showToast } from './ui.js'

export { isFavorite, toggleFavorite }

function isFavorite(key) {
  return state.favorites.some(item => item.key === key)
}

function toggleFavorite(group, fromDetail) {
  const key = groupKey(group)
  const index = state.favorites.findIndex(item => item.key === key)

  if (index >= 0) {
    state.favorites.splice(index, 1)
    showToast('已取消收藏')
  } else {
    state.favorites.unshift({
      key,
      title: group.title,
      year: group.year,
      poster: group.poster,
      type: group.type,
      remarks: group.remarks,
      sourceId: group.sources[0] ? group.sources[0].source.id : '',
      updatedAt: Date.now()
    })
    showToast('已加入收藏')
  }
  persistFavorites()

  if (fromDetail) {
    const button = document.getElementById('detailFav')
    if (button) {
      const active = isFavorite(key)
      button.classList.toggle('is-on', active)
      button.textContent = active ? '★ 已收藏' : '☆ 收藏'
    }
  }
}
