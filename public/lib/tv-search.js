// 电视端搜索输入层。
//
// 电视没有物理键盘，所以这里放一个真实的 <input>，聚焦后交给系统输入法：
// Android TV 的输入法可以用遥控器选字，也支持语音键；浏览器里则是直接打字。
// 输入法不可用的盒子仍然能用搜索入口页的「最近搜索」纯遥控器操作，
// 这个层不是唯一的路。

import { pushTvLayer, popTvLayer, focusFirst } from './tv.js'
import { escAttr } from './text.js'

export { openTvSearch }

let closeCurrent = null

function openTvSearch(options = {}) {
  if (typeof document === 'undefined') return false
  // 同一时间只留一层输入，避免重复打开叠在一起
  if (closeCurrent) closeCurrent(false)

  const lastFocus = document.activeElement
  const submit = typeof options.onSubmit === 'function' ? options.onSubmit : () => {}
  const initial = String(options.initial || '')

  const layer = document.createElement('div')
  layer.className = 'tv-search-layer'
  layer.innerHTML = `
    <div class="tv-search-panel" role="dialog" aria-modal="true" aria-label="搜索影视">
      <label class="tv-search-label" for="tvSearchInput">搜索片名、剧名或演员</label>
      <div class="tv-search-field">
        <input id="tvSearchInput" type="search" autocomplete="off" spellcheck="false" enterkeyhint="search"
          placeholder="片名 / 剧名 / 演员" value="${escAttr(initial)}" aria-label="搜索片名">
        <button type="button" class="tv-search-submit" data-tv-submit>搜索</button>
      </div>
      <p class="tv-search-tip">按 OK 唤起输入法，输入后按 OK 搜索；返回键关闭</p>
    </div>
  `

  const input = layer.querySelector('#tvSearchInput')
  const submitButton = layer.querySelector('[data-tv-submit]')

  const close = (restoreFocus = true) => {
    if (!layer.isConnected) return false
    layer.remove()
    document.documentElement.classList.remove('tv-search-open')
    popTvLayer(layerClose)
    if (closeCurrent === close) closeCurrent = null
    if (restoreFocus) {
      if (lastFocus && lastFocus !== document.body && lastFocus.isConnected) {
        try {
          lastFocus.focus({ preventScroll: true })
        } catch {}
      } else {
        // 打开输入层时焦点在 body 或已被移除的元素上，关层后按页面规则重新落焦
        focusFirst()
      }
    }
    return true
  }
  const layerClose = () => close(true)
  closeCurrent = close

  const doSubmit = () => {
    const value = input.value.trim()
    if (!value) {
      input.focus()
      return
    }
    close(false)
    submit(value)
  }

  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      doSubmit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  })
  input.addEventListener('search', doSubmit)
  submitButton.addEventListener('click', doSubmit)
  layer.addEventListener('click', event => {
    if (event.target === layer) close()
  })

  pushTvLayer(layerClose)
  document.body.appendChild(layer)
  document.documentElement.classList.add('tv-search-open')

  // 等一帧再聚焦：刚插入节点就 focus，部分 WebView 不会弹输入法
  requestAnimationFrame(() => {
    try {
      input.focus({ preventScroll: true })
    } catch {
      input.focus()
    }
    input.select()
  })
  return true
}
