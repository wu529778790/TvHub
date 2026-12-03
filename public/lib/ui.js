// 全局 UI 常量与 DOM 小工具：图标、#app 容器、标题、轻提示。
// 不依赖其他模块，任何视图都可以直接用。

export { ICONS, app, setTitle, showToast }

const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.4v13.2L19 12z"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
}

const app = document.getElementById('app')

function setTitle(text) {
  document.title = text ? `${text} · TvHub` : 'TvHub · 全网影视聚合搜索'
}

let toastTimer = null

function showToast(message) {
  const toast = document.getElementById('toast')
  if (!toast) return
  toast.textContent = message
  toast.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400)
}
