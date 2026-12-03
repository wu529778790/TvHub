// 片源管理：启停、排序、测速、自定义片源与 TVBox 导入。
import { state, STORAGE, persistSkip } from '../lib/store.js'
import { app, setTitle, showToast } from '../lib/ui.js'
import { cssEscape, esc, escAttr, normalizeUrl, tvboxKey } from '../lib/text.js'
import { enabledSources, getJSON } from '../lib/api.js'
import { loadSources, persistSources } from '../lib/source-list.js'

export { renderSources }

/* ---------------- sources ---------------- */

function renderSources() {
  setTitle('设置')
  const enabled = enabledSources()
  const sorted = state.sources.slice().sort((a, b) => (a.priority || 99) - (b.priority || 99))
  const skipCount = Object.keys(state.skip.points).length

  app.innerHTML = `
    <section class="sources-page">
      <div class="page-head">
        <h1>设置</h1>
        <p>片源与播放偏好都只保存在当前浏览器，换设备后需要重新设置。</p>
      </div>

      <div class="settings-section-head">
        <h2>片源管理</h2>
        <p>TvHub 通过苹果 CMS V10 采集接口取数据。排序靠前的片源会优先展示，也可以随时关掉不稳定的源。</p>
      </div>

      <div class="source-toolbar">
        <span>已启用 <b>${enabled.length}</b> / ${state.sources.length} 个片源 · 搜索时并发请求 ${state.searchConcurrency || 6} 个</span>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-small" id="resetSources">恢复默认</button>
          <a class="btn btn-small" href="#/">去搜索</a>
        </div>
      </div>

      ${state.sources.length ? `
        <div class="source-list">
          ${sorted.map((source, index) => sourceRow(source, index, sorted.length)).join('')}
        </div>
      ` : `
        <div class="empty">
          <h2>${state.sourcesError ? '片源列表加载失败' : '还没有片源'}</h2>
          <p>${esc(state.sourcesError || '可以手动添加一个采集接口。')}</p>
          <button type="button" class="btn btn-small" id="retrySources">重新加载</button>
        </div>
      `}

      <form class="add-source" id="addSourceForm">
        <input id="newSourceName" type="text" placeholder="名称，例如 我的片源" maxlength="24">
        <input id="newSourceUrl" type="url" placeholder="接口地址，例如 https://example.com/api.php/provide/vod/" required>
        <button type="submit">添加片源</button>
        <p class="source-tip">接口需要支持 ?ac=detail&wd=关键词 搜索和 ?ac=detail&ids=ID 取详情。只接受 http/https 地址。</p>
      </form>

      <form class="tvbox-import" id="tvboxImportForm">
        <div class="tvbox-head">
          <strong>从 TVBox 配置导入</strong>
          <p>粘贴 TVBox 配置地址，会挑出里面的 CMS 采集站点（type=1），勾选后加为自定义片源。默认片源不受影响。</p>
        </div>
        <div class="tvbox-input">
          <input id="tvboxConfigUrl" type="url" placeholder="配置地址，例如 https://example.com/tvbox.json" required>
          <button type="submit">读取配置</button>
        </div>
        <div class="tvbox-presets" id="tvboxPresets" hidden></div>
        <div class="tvbox-result" id="tvboxResult" hidden></div>
      </form>

      <section class="preference-panel" aria-labelledby="playPreferenceTitle">
        <h2 id="playPreferenceTitle">播放偏好</h2>
        <p>片头片尾时间点由播放器里的「片头设为此处」「片尾设为此处」记录。</p>
        <div class="source-row preference-row">
          <label class="switch" aria-label="自动跳过片头片尾">
            <input type="checkbox" id="settingsSkipAuto"${state.skip.auto !== false ? ' checked' : ''}>
            <span></span>
          </label>
          <div class="source-main">
            <strong>自动跳过片头片尾</strong>
            <p id="skipPointCount">已记录 ${skipCount} 部影片的片头或片尾</p>
          </div>
          <div class="source-actions">
            <button type="button" id="clearSkipPoints"${skipCount ? '' : ' disabled'}>清除标记</button>
          </div>
        </div>
      </section>
    </section>
  `

  document.getElementById('resetSources')?.addEventListener('click', async () => {
    if (!confirm('恢复默认会丢弃自定义片源和启用状态，确定吗？')) return
    localStorage.removeItem(STORAGE.sources)
    await loadSources()
    renderSources()
    showToast('已恢复默认片源')
  })

  document.getElementById('retrySources')?.addEventListener('click', async () => {
    await loadSources()
    renderSources()
    showToast(state.sourcesError || '已重新加载')
  })

  document.getElementById('settingsSkipAuto')?.addEventListener('change', event => {
    state.skip.auto = !!event.target.checked
    persistSkip()
    showToast(state.skip.auto ? '已开启自动跳过' : '已关闭自动跳过')
  })

  document.getElementById('clearSkipPoints')?.addEventListener('click', event => {
    const count = Object.keys(state.skip.points).length
    if (!count) return
    if (!confirm(`清除全部 ${count} 部影片的片头片尾标记？收藏和观看记录不会受影响。`)) return
    state.skip.points = {}
    persistSkip()
    const countText = document.getElementById('skipPointCount')
    if (countText) countText.textContent = '已记录 0 部影片的片头或片尾'
    event.currentTarget.disabled = true
    showToast('已清除片头片尾标记')
  })

  const list = document.querySelector('.source-list')
  if (list) {
    list.addEventListener('click', event => {
      const test = event.target.closest('[data-test]')
      if (test) {
        const source = state.sources.find(item => item.id === test.dataset.test)
        if (source) testSource(source, test)
        return
      }

      const move = event.target.closest('[data-move]')
      if (move) {
        moveSource(move.dataset.moveId, Number(move.dataset.move))
        return
      }

      const remove = event.target.closest('[data-remove-source]')
      if (remove) {
        const source = state.sources.find(item => item.id === remove.dataset.removeSource)
        if (!source || !source.custom) return
        if (!confirm(`删除自定义片源「${source.name}」？`)) return
        state.sources = state.sources.filter(item => item.id !== source.id)
        persistSources()
        renderSources()
        showToast('已删除')
      }
    })

    list.addEventListener('change', event => {
      const input = event.target.closest('[data-toggle]')
      if (!input) return
      const source = state.sources.find(item => item.id === input.dataset.toggle)
      if (!source) return
      source.enabled = input.checked
      persistSources()
      input.closest('.source-row')?.classList.toggle('is-off', !input.checked)
      const enabled = enabledSources().length
      const text = document.querySelector('.source-toolbar span')
      if (text) text.innerHTML = `已启用 <b>${enabled}</b> / ${state.sources.length} 个片源 · 搜索时并发请求 ${state.searchConcurrency || 6} 个`
    })
  }

  const form = document.getElementById('addSourceForm')
  form.addEventListener('submit', event => {
    event.preventDefault()
    const nameInput = document.getElementById('newSourceName')
    const urlInput = document.getElementById('newSourceUrl')
    const url = urlInput.value.trim()
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      showToast('接口地址格式不对')
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      showToast('只支持 http/https 地址')
      return
    }
    if (state.sources.some(item => normalizeUrl(item.url) === normalizeUrl(parsed.toString()))) {
      showToast('这个地址已经添加过了')
      return
    }

    const name = (nameInput.value.trim() || parsed.hostname).slice(0, 24)
    state.sources.push({
      id: 'custom-' + Date.now(),
      name,
      url: parsed.toString(),
      priority: state.sources.length + 1,
      enabled: true,
      note: '自定义采集接口',
      custom: true
    })
    persistSources()
    renderSources()
    showToast('已添加片源')
  })

  const tvboxForm = document.getElementById('tvboxImportForm')
  const loadTvboxConfig = async raw => {
    const input = document.getElementById('tvboxConfigUrl')
    const submit = tvboxForm.querySelector('button[type="submit"]')
    const box = document.getElementById('tvboxResult')
    let parsed
    try {
      parsed = new URL(raw)
    } catch {
      showToast('配置地址格式不对')
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      showToast('只支持 http/https 地址')
      return
    }
    if (input && input.value !== parsed.toString()) input.value = parsed.toString()

    submit.disabled = true
    submit.textContent = '读取中…'
    box.hidden = false
    box.innerHTML = '<p class="tvbox-empty">正在读取配置…</p>'
    try {
      const data = await getJSON('/api/tvbox/import?' + new URLSearchParams({ url: parsed.toString() }))
      renderTvboxResult(box, data)
    } catch (error) {
      box.innerHTML = `<p class="tvbox-empty">${esc(error.message)}</p>`
    } finally {
      submit.disabled = false
      submit.textContent = '读取配置'
    }
  }

  tvboxForm?.addEventListener('submit', event => {
    event.preventDefault()
    loadTvboxConfig(document.getElementById('tvboxConfigUrl').value.trim())
  })

  let presetItems = []
  const presetBox = document.getElementById('tvboxPresets')
  presetBox?.addEventListener('click', event => {
    const chip = event.target.closest('[data-preset]')
    if (!chip) return
    const item = presetItems[Number(chip.dataset.preset)]
    if (!item) return
    presetBox.querySelectorAll('.tvbox-preset.is-active').forEach(el => el.classList.remove('is-active'))
    chip.classList.add('is-active')
    loadTvboxConfig(item.url)
  })

  ;(async () => {
    if (!presetBox) return
    try {
      const data = await getJSON('/api/tvbox/presets')
      presetItems = Array.isArray(data.presets) ? data.presets : []
      if (!presetItems.length) return
      const okCount = presetItems.filter(item => item.status === 'ok').length
      presetBox.hidden = false
      presetBox.innerHTML = `
        <p class="tvbox-presets-head">常用接口 <span>${okCount} 个已验证</span></p>
        <div class="tvbox-preset-list">
          ${presetItems.map((item, index) => `
            <button type="button" class="tvbox-preset${item.status === 'ok' ? '' : ' is-unknown'}" data-preset="${index}" title="${esc(item.url)}">${esc(item.name)}</button>
          `).join('')}
        </div>
      `
    } catch {
      // 接口清单拉不到时保持手工粘贴地址
    }
  })()

  document.getElementById('tvboxResult')?.addEventListener('click', event => {
    const toggleAll = event.target.closest('[data-tvbox-all]')
    if (toggleAll) {
      const box = document.getElementById('tvboxResult')
      const checked = toggleAll.dataset.tvboxAll === '1'
      box.querySelectorAll('input[data-tvbox-index]').forEach(input => {
        if (!input.disabled) input.checked = checked
      })
      updateTvboxCount()
      return
    }
    if (event.target.closest('[data-tvbox-import]')) importTvboxSites()
  })

  document.getElementById('tvboxResult')?.addEventListener('change', event => {
    if (event.target.closest('input[data-tvbox-index]')) updateTvboxCount()
  })
}

let tvboxSites = []

function renderTvboxResult(box, data) {
  tvboxSites = Array.isArray(data.sites) ? data.sites : []
  if (!tvboxSites.length) {
    box.innerHTML = `<p class="tvbox-empty">${esc(data.message || '这个配置里没有可导入的 CMS 站点')}</p>`
    return
  }

  const rows = tvboxSites.map((site, index) => {
    const exists = isKnownSite(site)
    return `
      <label class="tvbox-row${exists ? ' is-exists' : ''}">
        <input type="checkbox" data-tvbox-index="${index}"${exists ? ' disabled' : ''}>
        <span class="tvbox-name">${esc(site.name)}</span>
        <code>${esc(site.host || '')}</code>
        <span class="tvbox-flag">${exists ? '已添加' : '可导入'}</span>
      </label>
    `
  }).join('')

  box.innerHTML = `
    <div class="tvbox-bar">
      <span>${data.name ? esc(data.name) + ' · ' : ''}找到 <b>${tvboxSites.length}</b> 个 CMS 站点</span>
      <div class="tvbox-actions">
        <button type="button" class="btn btn-small" data-tvbox-all="1">全选</button>
        <button type="button" class="btn btn-small" data-tvbox-all="0">清空</button>
        <button type="button" class="tvbox-submit" data-tvbox-import>导入选中</button>
      </div>
    </div>
    <div class="tvbox-list">${rows}</div>
  `
  updateTvboxCount()
}

function updateTvboxCount() {
  const box = document.getElementById('tvboxResult')
  const button = box && box.querySelector('[data-tvbox-import]')
  if (!box || !button) return
  const count = box.querySelectorAll('input[data-tvbox-index]:checked').length
  button.textContent = count ? `导入选中（${count}）` : '导入选中'
  button.disabled = count === 0
}

function importTvboxSites() {
  const box = document.getElementById('tvboxResult')
  if (!box) return
  const picks = []
  box.querySelectorAll('input[data-tvbox-index]:checked').forEach(input => {
    const site = tvboxSites[Number(input.dataset.tvboxIndex)]
    if (site) picks.push(site)
  })
  if (!picks.length) {
    showToast('先勾选要导入的站点')
    return
  }

  let added = 0
  for (const site of picks) {
    if (isKnownSite(site)) continue
    state.sources.push({
      id: 'custom-' + Date.now() + '-' + added,
      name: (site.name || 'TVBox 片源').slice(0, 24),
      url: site.api,
      priority: state.sources.length + 1,
      enabled: true,
      note: '来自 TVBox 配置',
      custom: true
    })
    added += 1
  }

  if (!added) {
    showToast('选中的站点都已经添加过了')
    return
  }
  persistSources()
  renderSources()
  showToast(`已导入 ${added} 个片源`)
}

// 内建源公开时只带 host（不带协议和上游地址），自定义源才带 url。
function sourceAddress(source) {
  if (source.url) {
    try {
      const parsed = new URL(source.url)
      return { host: parsed.hostname, pathName: parsed.pathname }
    } catch {}
  }
  const value = String(source.host || '')
  const cut = value.indexOf('/')
  return cut >= 0
    ? { host: value.slice(0, cut), pathName: value.slice(cut) }
    : { host: value, pathName: '' }
}

// 导入 TVBox 配置时认重：完整接口地址 → 域名 → 站点 key，任一对上就算已存在。
function isKnownSite(site) {
  const apiKey = tvboxKey(site.api)
  const host = String(site.host || '').toLowerCase()
  return state.sources.some(item => {
    if (site.key && item.id === site.key) return true
    if (item.url && apiKey && tvboxKey(item.url) === apiKey) return true
    return !!(host && item.host && String(item.host).split('/')[0].toLowerCase() === host)
  })
}

function sourceRow(source, index, total) {
  const { host, pathName } = sourceAddress(source)
  const enabled = source.enabled !== false
  return `
    <div class="source-row${enabled ? '' : ' is-off'}" data-row="${escAttr(source.id)}">
      <label class="switch" aria-label="启用 ${escAttr(source.name)}">
        <input type="checkbox" data-toggle="${escAttr(source.id)}"${enabled ? ' checked' : ''}>
        <span></span>
      </label>
      <div class="source-main">
        <strong>${esc(source.name)}${source.custom ? '<span class="tag">自定义</span>' : ''}</strong>
        <code>${esc(host)}${esc(pathName)}</code>
        <p>${esc(source.note || '')}</p>
      </div>
      <span class="source-state" data-state="${escAttr(source.id)}">未测试</span>
      <div class="source-actions">
        <button type="button" data-move-id="${escAttr(source.id)}" data-move="-1"${index === 0 ? ' disabled' : ''} aria-label="上移">↑</button>
        <button type="button" data-move-id="${escAttr(source.id)}" data-move="1"${index === total - 1 ? ' disabled' : ''} aria-label="下移">↓</button>
        <button type="button" data-test="${escAttr(source.id)}">测速</button>
        ${source.custom ? `<button type="button" data-remove-source="${escAttr(source.id)}">删除</button>` : ''}
      </div>
    </div>
  `
}

function moveSource(id, delta) {
  const sorted = state.sources.slice().sort((a, b) => (a.priority || 99) - (b.priority || 99))
  const index = sorted.findIndex(item => item.id === id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= sorted.length) return

  const [item] = sorted.splice(index, 1)
  sorted.splice(target, 0, item)
  sorted.forEach((source, order) => { source.priority = order + 1 })
  state.sources = sorted
  persistSources()
  renderSources()
}

async function testSource(source, button) {
  const stateBox = document.querySelector(`[data-state="${cssEscape(source.id)}"]`)
  button.disabled = true
  if (stateBox) {
    stateBox.textContent = '测试中'
    stateBox.className = 'source-state'
  }

  try {
    const params = new URLSearchParams()
    if (source.custom) params.set('url', source.url)
    else params.set('source', source.id)
    const data = await getJSON('/api/ping?' + params)
    if (data.ok) {
      if (stateBox) {
        stateBox.textContent = data.ms + ' ms'
        stateBox.className = 'source-state ok'
      }
      showToast(`${source.name} 可用 · ${data.ms}ms`)
    } else {
      if (stateBox) {
        stateBox.textContent = '失败'
        stateBox.className = 'source-state bad'
      }
      showToast(`${source.name}：${data.error || '连接失败'}`)
    }
  } catch (error) {
    if (stateBox) {
      stateBox.textContent = '失败'
      stateBox.className = 'source-state bad'
    }
    showToast(`${source.name}：${error.message}`)
  } finally {
    button.disabled = false
  }
}
