// TV 模式：1080p/4K 大屏布局 + 遥控器方向键焦点导航。
// 只在 ?tv=1 或壳注入 UA 标记时启用；普通网页不会加载任何焦点拦截逻辑。

export { tvMode, initTv, focusFirst }

const TV_UA = /TvHubTV|Android TV|Google TV|SmartTV|AFT[A-Z0-9]/i
// 首次进入页面时优先落焦的元素：播放遮罩、海报卡、继续观看、选集、线路。
const PREFERRED = '#playerOverlay, .poster-card, .shelf-card, .resume-card, .ep-btn, .sp-row, .player-actions .btn, .detail-actions .btn'
const SELECTOR = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
const DIRECTIONS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down'
}

const tvMode = detectTv()

let focusTimer = 0
let observer = null
// 记住每个路由最后一次落焦的元素，返回列表时回到原来那张卡片。
const focusMemory = new Map()

function detectTv() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (window.__TVHUB_TV__ === true) return true
  try {
    const value = new URLSearchParams(location.search).get('tv')
    if (value === '1') return true
    if (value === '0') return false
  } catch {}
  return TV_UA.test(navigator.userAgent || '')
}

function initTv() {
  if (!tvMode) return false
  document.documentElement.classList.add('tv')

  // 壳的物理返回键（Android）走这里：网页还能退一层就返回 true，壳据此不退出应用
  window.__tvhubBack = () => {
    if (window.__tvhubCloseLayer && window.__tvhubCloseLayer()) return true
    const hash = location.hash.replace(/^#/, '')
    if (!hash || hash === '/') return false
    const active = document.activeElement
    if (active && active !== document.body && active.blur) active.blur()
    if (history.length > 1) history.back()
    else location.hash = '#/'
    return true
  }

  document.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('focusin', event => {
    const target = event.target
    if (!target || !target.focus) return
    ensureVisible(target)
    if (target.closest && target.closest('#app') && target.matches(SELECTOR)) {
      const route = location.hash
      focusMemory.set(route, elementKey(target))
      if (focusMemory.size > 30) focusMemory.delete(focusMemory.keys().next().value)
    }
  }, true)

  // 播放开始后把焦点交给 video，遥控器的播放/暂停和左右快进才有落点。
  document.addEventListener('play', event => {
    if (event.target && event.target.id === 'mediaVideo') focusEl(event.target)
  }, true)

  const app = document.getElementById('app')
  if (app && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement || !active.isConnected) {
        scheduleFocus(150, false)
      }
    })
    observer.observe(app, { childList: true, subtree: true })
  }

  window.addEventListener('hashchange', () => scheduleFocus(60))
  scheduleFocus(0)
  return true
}

function onKeyDown(event) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
  const active = document.activeElement
  const editing = isEditable(active)

  if (event.key === 'Escape' || (event.key === 'Backspace' && !editing)) {
    if (editing) {
      if (event.key === 'Escape') {
        event.preventDefault()
        active.blur()
      }
      return
    }
    handleBack(event)
    return
  }

  if (editing) {
    // 电视遥控器的 OK 键发的是 Enter，复选框/单选框需要手动触发一次点击。
    if (event.key === 'Enter' && active && active.tagName === 'INPUT' &&
      (active.type === 'checkbox' || active.type === 'radio')) {
      event.preventDefault()
      active.click()
    }
    return
  }

  if (!active || active === document.body || !active.isConnected) {
    const direction = DIRECTIONS[event.key]
    if (direction) {
      event.preventDefault()
      focusFirst()
    }
    return
  }

  if (handlePlayerKey(event, active)) return

  // 遥控器 OK 键统一走 click，不依赖浏览器对按钮的默认激活（WebView 里并不总是可靠）。
  if (event.key === 'Enter' && active.matches('button, a[href], [role="button"], [role="link"]')) {
    event.preventDefault()
    active.click()
    return
  }

  const direction = DIRECTIONS[event.key]
  if (direction) {
    event.preventDefault()
    moveFocus(direction)
    return
  }

  // div/li 上用 Enter 模拟点击；原生 button/a 交给浏览器，搜索页自己的键盘处理也不受影响。
  if ((event.key === 'Enter' || event.key === ' ') && isCustomButton(active)) {
    event.preventDefault()
    active.click()
  }
}

function isEditable(element) {
  if (!element) return false
  const tag = element.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable
}

function isCustomButton(element) {
  if (!element || !element.matches) return false
  if (element.matches('button, a[href], input, select, textarea, [data-group]')) return false
  return element.matches('[role="button"], [role="link"], [tabindex="0"]')
}

function handleBack(event) {
  if (window.__tvhubCloseLayer && window.__tvhubCloseLayer()) {
    event.preventDefault()
    return
  }
  const hash = location.hash.replace(/^#/, '')
  if (!hash || hash === '/') return
  event.preventDefault()
  history.back()
}

function handlePlayerKey(event, active) {
  const video = document.getElementById('mediaVideo')
  if (!video || video.hidden) return false
  const shell = document.getElementById('playerShell')
  const engaged = active === video || (shell && shell.contains(active))
  if (!engaged) return false

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 10 : -10
    try {
      video.currentTime = Math.max(0, (video.currentTime || 0) + step)
    } catch {}
    return true
  }
  if (event.key === ' ') {
    event.preventDefault()
    if (video.paused) video.play().catch(() => {})
    else video.pause()
    return true
  }
  return false
}

function candidates(root) {
  const scope = root || document
  const list = []
  for (const element of scope.querySelectorAll(SELECTOR)) {
    if (element.disabled) continue
    if (element.getAttribute('aria-hidden') === 'true') continue
    if (element.closest('[hidden]')) continue
    // 明确标成不可聚焦的元素（比如左上角 logo）不要参与遥控器焦点
    if (element.getAttribute('tabindex') === '-1') continue
    const rect = element.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) continue
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue
    list.push(element)
  }
  return list
}

function focusFirst() {
  const app = document.getElementById('app')
  const pool = candidates(app)
  if (!pool.length) return false
  const remembered = focusMemory.get(location.hash)
  const target = (remembered && pool.find(element => elementKey(element) === remembered)) ||
    pool.find(element => element.hasAttribute('data-tv-autofocus')) ||
    pool.find(element => element.matches(PREFERRED)) ||
    pool[0]
  focusEl(target)
  return true
}

function elementKey(element) {
  return element.getAttribute('aria-label') ||
    element.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)
}

function focusEl(element) {
  if (!element) return
  try {
    element.focus({ preventScroll: true })
  } catch {
    element.focus()
  }
  // 首屏 Banner 这类占满视口的焦点不再做 ensureVisible，否则会被底部留白判断拉走页面
  if (!element.hasAttribute || !element.hasAttribute('data-tv-no-scroll')) ensureVisible(element)
}

// 只滚到刚好露出即可：上下保持当前行，横向片单只滚一列的距离。
function ensureVisible(element) {
  const safe = 88
  // 底部多留一截：海报下面的片名和年份也要留在屏幕上，别贴着电视边缘
  const bottomRoom = 64
  let rect = element.getBoundingClientRect()
  if (
    rect.top >= safe &&
    rect.bottom <= window.innerHeight - bottomRoom &&
    rect.left >= safe &&
    rect.right <= window.innerWidth - safe
  ) return
  element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' })
  // scrollIntoView 的 nearest 只保证「刚好露出」，这里再补回上下留白
  rect = element.getBoundingClientRect()
  if (rect.top < safe) window.scrollBy(0, rect.top - safe)
  else if (rect.bottom > window.innerHeight - bottomRoom) window.scrollBy(0, rect.bottom - (window.innerHeight - bottomRoom))
}

function moveFocus(direction) {
  const active = document.activeElement
  if (!active || active === document.body) {
    focusFirst()
    return
  }
  const pool = candidates()
  if (!pool.length) return
  const from = active.getBoundingClientRect()
  const startX = from.left + from.width / 2
  const startY = from.top + from.height / 2

  let best = null
  let bestScore = Infinity
  for (const element of pool) {
    if (element === active) continue
    const rect = element.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    const dx = x - startX
    const dy = y - startY

    let primary = 0
    let secondary = 0
    if (direction === 'left') {
      if (dx > -4) continue
      primary = -dx
      secondary = Math.abs(dy)
    } else if (direction === 'right') {
      if (dx < 4) continue
      primary = dx
      secondary = Math.abs(dy)
    } else if (direction === 'up') {
      if (dy > -4) continue
      primary = -dy
      secondary = Math.abs(dx)
    } else {
      if (dy < 4) continue
      primary = dy
      secondary = Math.abs(dx)
    }

    // 斜向距离按比例惩罚，保证网格里横竖移动都落在同一条轴线上。
    const score = primary + secondary * (secondary > primary ? 2.6 : 1.15)
    if (score < bestScore) {
      bestScore = score
      best = element
    }
  }

  if (best) focusEl(best)
}

function scheduleFocus(delay, reset = true) {
  if (!reset && focusTimer) return
  clearTimeout(focusTimer)
  focusTimer = setTimeout(() => {
    focusTimer = 0
    const active = document.activeElement
    if (!active || active === document.body || active === document.documentElement || !active.isConnected) focusFirst()
  }, delay)
}
