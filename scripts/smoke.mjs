// UI 冒烟：起本地开发服务器 + headless Chrome，把主要路由和详情页交互走一遍。
// 只把 JS 异常和页面骨架缺失当失败；片源是第三方，网络错误不算失败。
// 用法：npm run smoke（CHROME_BIN 可指定浏览器路径，SMOKE_PORT 换端口）。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const PORT = Number(process.env.SMOKE_PORT || 8791)
const BASE = `http://127.0.0.1:${PORT}`
const SEARCH_WAIT = Number(process.env.SMOKE_SEARCH_WAIT || 45000)
const DETAIL_TITLE = '庆余年 第二季'

const errors = []
const warnings = []

function findChrome() {
  if (process.env.CHROME_BIN) {
    if (existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN
    throw new Error(`CHROME_BIN 指向的文件不存在：${process.env.CHROME_BIN}`)
  }

  const roots = [
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright')
  ]
  const candidates = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    const versions = readdirSync(root)
      .filter(name => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of versions) {
      candidates.push(
        join(root, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        join(root, dir, 'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        join(root, dir, 'chrome-linux/chrome')
      )
    }
  }
  candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')

  const found = candidates.find(item => existsSync(item))
  if (found) return found
  const which = spawnSync('which', ['google-chrome'], { encoding: 'utf8' })
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim()
  throw new Error('找不到可用的 Chrome：请设置 CHROME_BIN')
}

function startServer() {
  const child = spawn(process.execPath, ['scripts/dev-server.mjs'], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stderr.on('data', data => {
    if (process.env.SMOKE_DEBUG) process.stderr.write(data)
  })
  return child
}

async function waitHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw new Error('本地开发服务器没有启动：' + url)
}

async function step(page, label, run) {
  const started = Date.now()
  await run()
  console.log(`✓ ${label}（${Date.now() - started}ms）`)
}

async function soft(label, run) {
  try {
    await run()
  } catch (error) {
    warnings.push(`${label}：${String(error.message || error).split('\n')[0]}`)
  }
}

async function hashTo(page, hash) {
  await page.evaluate(next => { location.hash = next }, hash)
}

async function count(page, selector) {
  return page.locator(selector).count()
}

let server
let browser
process.on('exit', () => {
  try { server?.kill('SIGKILL') } catch {}
})

try {
  server = startServer()
  await waitHttp(BASE + '/')
  console.log(`本地服务已就绪：${BASE}`)

  browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking']
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', error => errors.push('JS 异常：' + error.message))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const text = message.text()
    // 第三方片源/封面超时、跨域是常态，只关心脚本自身报错
    if (/Failed to load resource|net::ERR_|CORS policy|ERR_CONNECTION/.test(text)) return
    errors.push('console.error：' + text)
  })

  await step(page, '首页加载', async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => (document.getElementById('app')?.innerText || '').length > 20, null, { timeout: 20000 })
    const personal = await page.evaluate(() => {
      const link = document.querySelector('.header-icon[data-nav="sources"]')
      const nav = document.querySelector('.nav')
      return {
        ok: !!link && getComputedStyle(link).display !== 'none' && link.previousElementSibling?.classList.contains('header-search-form'),
        href: link ? link.getAttribute('href') : '',
        label: link ? link.getAttribute('aria-label') : '',
        nav: [...document.querySelectorAll('.nav a')].map(item => item.textContent.trim()),
        navHidden: !!nav && getComputedStyle(nav).display === 'none'
      }
    })
    if (!personal.ok) errors.push('桌面右上角没有改成一个设置入口')
    if (personal.href !== '#/sources' || personal.label !== '设置') errors.push('右上角入口不是打开设置页')
    if (!personal.navHidden) errors.push('网页端顶栏导航没有去掉')
    if (personal.nav.join('/') !== '片源') errors.push('顶栏导航没有清成只剩电视端的片源')

    // 首页顶栏：logo 在左上角、搜索在右上角，且 header 不能被 display:none 藏掉
    const chrome = await page.evaluate(() => {
      const rect = el => el.getBoundingClientRect()
      const header = document.querySelector('.site-header')
      const brand = document.querySelector('.brand')
      const search = document.querySelector('.header-search-form')
      const brandBox = brand ? rect(brand) : null
      const searchBox = search ? rect(search) : null
      return {
        header: !!header && getComputedStyle(header).display !== 'none',
        position: header ? getComputedStyle(header).position : '',
        brand: !!brandBox && brandBox.width > 0,
        search: !!searchBox && searchBox.width > 0,
        brandLeft: !!brandBox && brandBox.left < window.innerWidth * 0.3,
        searchRight: !!searchBox && searchBox.right > window.innerWidth * 0.5
      }
    })
    if (!chrome.header || !chrome.brand || !chrome.search) errors.push('网页首页顶栏缺少 logo 或搜索')
    if (!chrome.brandLeft) errors.push('网页首页 logo 不在左上角')
    if (!chrome.searchRight) errors.push('网页首页搜索框不在右上角')
    if (chrome.position !== 'fixed' && chrome.position !== 'sticky') errors.push('网页首页顶栏没有浮在内容上')
  })

  await step(page, '搜索页渲染', async () => {
    await hashTo(page, '#/search/' + encodeURIComponent('庆余年'))
    await page.waitForSelector('#resultGrid', { timeout: 15000 })
    await soft('搜索没有在超时前完成（第三方源慢，不影响冒烟结论）', () =>
      page.waitForFunction(() => {
        const text = document.getElementById('searchStatus')?.textContent || ''
        return !text.includes('正在搜索') && text.includes('个片源')
      }, null, { timeout: SEARCH_WAIT })
    )
  })

  await step(page, '进入详情页', async () => {
    if (await count(page, '#resultGrid a')) {
      await page.locator('#resultGrid a').first().click()
    } else {
      await hashTo(page, '#/detail/' + encodeURIComponent(DETAIL_TITLE) + '?year=2024')
    }
    await page.waitForSelector('#playerShell', { timeout: 20000 })
    await page.waitForFunction(() => !!document.getElementById('altSources'), null, { timeout: 10000 })
  })

  await step(page, '详情页结构', async () => {
    const shape = await page.evaluate(() => {
      const panel = document.getElementById('altSources')
      const main = document.querySelector('.watch-main')
      const panelBox = panel ? panel.getBoundingClientRect() : null
      const mainBox = main ? main.getBoundingClientRect() : null
      return {
        player: !!document.getElementById('mediaVideo'),
        overlay: !!document.getElementById('playerOverlay'),
        episodeGrid: !!document.getElementById('episodeGrid'),
        sourcesPanel: !!panel,
        layout: !!document.querySelector('.watch-layout > .watch-main') && !!document.querySelector('.watch-layout > .source-panel'),
        favInTitle: !!document.querySelector('.detail-title #detailFav'),
        episodeBelowPlayer: !!document.querySelector('.watch-main #episodeSection'),
        back: !!document.getElementById('detailBack'),
        drawers: document.querySelectorAll('.detail-drawer').length,
        panelRight: !!panelBox && !!mainBox && panelBox.left >= mainBox.right - 1,
        headerVisible: getComputedStyle(document.querySelector('.site-header')).display !== 'none'
      }
    })
    for (const key of ['player', 'overlay', 'episodeGrid', 'sourcesPanel', 'layout', 'favInTitle', 'episodeBelowPlayer', 'headerVisible']) {
      if (!shape[key]) errors.push(`详情页缺少 ${key}`)
    }
    if (shape.back) errors.push('网页详情页仍保留返回按钮')
    if (shape.drawers) errors.push('网页详情页不该出现抽屉')
    if (!shape.panelRight) errors.push('网页详情页线路面板没有在播放器右侧')
    if (!(await page.locator('.sp-head #retestBtn').count())) errors.push('测速按钮没有放到线路面板标题处')
    if (await page.locator('.player-actions #retestBtn').count()) errors.push('播放器操作栏仍保留测速按钮')
    if (await page.locator('.sp-manage').count()) errors.push('线路面板仍保留管理入口')
    await soft('hls.js 预加载标签没出现', () =>
      page.waitForFunction(() => !!document.querySelector('link[rel="preload"][href="/vendor/hls.light.min.js"]'), null, { timeout: 5000 })
    )
    await soft('线路没有在超时前返回（第三方源慢，不影响冒烟结论）', () =>
      page.waitForFunction(() => document.querySelectorAll('[data-line]').length > 0, null, { timeout: 20000 })
    )
  })

  await step(page, '详情页交互', async () => {
    await soft('线路少于 2 条，交互检查范围有限', () =>
      page.waitForFunction(() => document.querySelectorAll('[data-line]').length >= 2, null, { timeout: 10000 })
    )

    const hasLine = await count(page, '[data-line]')
    if (!hasLine) {
      warnings.push('没有可用线路，跳过换线/选集检查')
    } else {
      const picked = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-line]')]
        if (rows.length < 2) return null
        const active = rows.find(row => row.classList.contains('is-active'))
        const target = rows.find(row => row !== active)
        if (!target) return null
        target.click()
        return target.getAttribute('data-line')
      })
      if (picked != null) {
        await page.waitForFunction(index => {
          const row = document.querySelector(`[data-line="${index}"]`)
          return row && row.classList.contains('is-active')
        }, picked, { timeout: 10000 }).catch(() => warnings.push('点击线路后选中态没有切换：#' + picked))
      } else {
        warnings.push('只有一条线路，跳过换线检查')
      }

      const hasEpisode = await count(page, '[data-ep]')
      if (hasEpisode > 1) {
        await page.locator('[data-ep="1"]').click()
        await soft('选集后高亮没有更新', () =>
          page.waitForFunction(() => document.querySelector('.ep-btn.active')?.textContent === '02', null, { timeout: 5000 })
        )
      }

      const retest = page.locator('#retestBtn')
      if (await retest.count() && await retest.isEnabled()) {
        await retest.click()
        await soft('测速中没有变为不可点击提示', () =>
          page.waitForFunction(() => {
            const button = document.getElementById('retestBtn')
            return button && button.disabled && /测速中/.test(button.textContent || '')
          }, null, { timeout: 5000 })
        )
      }
    }

    if (await count(page, '#detailFav')) {
      await page.locator('#detailFav').click()
      await soft('收藏按钮状态没有更新', () =>
        page.waitForFunction(() => /已收藏/.test(document.getElementById('detailFav')?.textContent || ''), null, { timeout: 5000 })
      )
    }
  })

  await step(page, '我的片匣', async () => {
    await hashTo(page, '#/library')
    await page.waitForFunction(() => {
      const text = document.getElementById('app')?.innerText || ''
      return text.includes('观看记录') && text.includes('收藏')
    }, null, { timeout: 10000 })
    const layout = await page.evaluate(() => ({
      rows: document.querySelectorAll('.lib-row').length,
      grids: document.querySelectorAll('.lib-grid').length,
      headings: [...document.querySelectorAll('.lib-block-head h2')].map(item => item.textContent.trim())
    }))
    if (layout.rows) errors.push('我的片匣还在用一行一个的列表')
    if (layout.headings.join('/') !== '收藏/观看记录') errors.push('我的片匣区块顺序不是 收藏 / 观看记录')
    await soft('片匣页把右上角的设置入口也高亮了', () =>
      page.waitForFunction(() => !document.querySelector('.header-icon')?.classList.contains('active'), null, { timeout: 5000 })
    )
  })

  await step(page, '设置页', async () => {
    await hashTo(page, '#/sources')
    await page.waitForFunction(() => document.querySelectorAll('[data-row]').length > 0, null, { timeout: 15000 })
    await page.waitForFunction(() => {
      const nav = document.querySelector('.nav')
      return nav && getComputedStyle(nav).display === 'none' && !!document.getElementById('settingsSkipAuto')
    }, null, { timeout: 5000 })
    await page.waitForFunction(() => document.querySelector('.header-icon')?.classList.contains('active'), null, { timeout: 5000 })

    const github = await page.evaluate(() => {
      const link = document.querySelector('.gh-link')
      const footer = document.querySelector('.footer-github a')
      return {
        head: !!link && getComputedStyle(link).display !== 'none' && link.href.includes('github.com/wu529778790/TvHub'),
        footer: !!footer && footer.href.includes('github.com/wu529778790/TvHub')
      }
    })
    if (!github.head) errors.push('设置页没有 GitHub 入口')
    if (!github.footer) errors.push('页脚没有 GitHub 链接')

    const skipInput = page.locator('#settingsSkipAuto')
    const skipSwitch = page.locator('.preference-panel label.switch')
    const originalSkipAuto = await skipInput.isChecked()
    const changedSkipAuto = !originalSkipAuto
    await skipSwitch.click()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('#settingsSkipAuto', { timeout: 10000 })
    const persistedSkipAuto = await skipInput.isChecked()
    if (persistedSkipAuto !== changedSkipAuto) throw new Error('自动跳过片头片尾开关没有持久化')
    if (persistedSkipAuto !== originalSkipAuto) await skipSwitch.click()
  })

  await step(page, '分类与榜单旧路由回首页', async () => {
    for (const hash of ['#/browse/movie', '#/browse/series?view=board', '#/discover', '#/board/tvhot']) {
      await hashTo(page, hash)
      await page.waitForFunction(() => location.hash === '#/' && !!document.getElementById('homeTabs'), null, { timeout: 5000 })
    }
    const stale = await page.evaluate(() => ({
      browsePage: !!document.querySelector('.browse-page'),
      categoryTab: [...document.querySelectorAll('.tabbar [data-tab]')].some(item => item.dataset.tab === 'categories'),
      navCategory: [...document.querySelectorAll('.nav a')].some(item => item.textContent.trim() === '分类')
    }))
    if (stale.browsePage) errors.push('分类页标记还在页面上')
    if (stale.categoryTab) errors.push('底部导航还有分类')
    if (stale.navCategory) errors.push('顶栏导航还有分类')
  })

  await step(page, '首页分类货架', async () => {
    await hashTo(page, '#/')
    await page.waitForFunction(() => document.querySelectorAll('#homeGrid .board-card').length > 0, null, { timeout: 20000 })
    const home = await page.evaluate(() => ({
      categories: document.querySelectorAll('#homeTabs [data-category]').length,
      boards: document.querySelectorAll('#homeTabs [data-board]').length,
      boardLabels: [...document.querySelectorAll('#homeTabs [data-board]')].map(item => item.textContent.trim()),
      cards: document.querySelectorAll('#homeGrid .board-card').length,
      skeletons: document.querySelectorAll('#homeGrid .skeleton-poster').length,
      featured: document.querySelectorAll('.featured-card').length,
      hero: !document.getElementById('homeFeatured')?.hidden,
      tabbar: [...document.querySelectorAll('.tabbar [data-tab]')].map(item => item.textContent.trim()).filter(Boolean),
      nav: [...document.querySelectorAll('.nav a')].map(item => item.textContent.trim()).filter(Boolean)
    }))
    if (home.categories !== 5) errors.push('首页分类 tab 不是 5 个')
    if (home.boards !== 4) errors.push('首页排行 tab 不是 4 个')
    if (home.boardLabels.join('/') !== 'Top 250/热播剧/番剧/热门综艺') errors.push('排行 tab 名称没有带类别：' + home.boardLabels.join('/'))
    if (!home.cards) errors.push('首页分类网格没有内容')
    if (home.skeletons) errors.push('首页分类网格加载后仍有骨架占位')
    if (home.nav.join('/') !== '片源') errors.push('顶栏导航没有清成只剩电视端的片源')
    if (home.tabbar.join('/') !== '首页/搜索/我的') errors.push('底部导航不是 首页/搜索/我的')

    // 排行 tab：点一个榜单，分类选中态让位，网格切到榜单数据
    await page.locator('#homeTabs [data-board]').first().click()
    await page.waitForFunction(() => (
      document.querySelectorAll('#homeTabs [data-board].is-active').length === 1 &&
      document.querySelectorAll('#homeTabs [data-category].is-active').length === 0
    ), null, { timeout: 5000 })
    await soft('首页榜单没有在超时前返回（第三方源慢，不影响冒烟结论）', () =>
      page.waitForFunction(() => document.querySelectorAll('#homeGrid .board-card').length > 0, null, { timeout: 10000 })
    )
    const boardFootLinks = await page.evaluate(() => document.querySelectorAll('#homeGridFoot a').length)
    if (boardFootLinks) errors.push('首页排行 tab 还在给完整榜单跳转')
    await page.locator('#homeTabs [data-category]').first().click()
    await page.waitForFunction(() => document.querySelectorAll('#homeTabs [data-category].is-active').length === 1, null, { timeout: 5000 })

    // 分类 tab 放大并吸在顶栏下面（body 上的 overflow-x 不能退回 hidden，否则 sticky 失效）
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.waitForTimeout(300)
    const sticky = await page.evaluate(() => {
      const tabs = document.getElementById('homeTabs')
      const header = document.querySelector('.site-header')
      const tab = tabs?.querySelector('.browse-tab')
      if (!tabs || !header || !tab) return null
      return {
        top: Math.round(tabs.getBoundingClientRect().top),
        headerBottom: Math.round(header.getBoundingClientRect().bottom),
        font: parseFloat(getComputedStyle(tab).fontSize),
        bodyOverflow: getComputedStyle(document.body).overflowX
      }
    })
    if (!sticky) {
      errors.push('首页分类 tab 结构缺失')
    } else {
      if (Math.abs(sticky.top - sticky.headerBottom) > 3) errors.push('首页分类 tab 没有吸在顶栏下面')
      if (sticky.font < 16) errors.push('首页分类 tab 字号没有放大')
      if (sticky.bodyOverflow === 'hidden') errors.push('首页 body 仍是 overflow-x:hidden，会破坏吸顶')
    }
  })

  await step(page, '电视端详情页', async () => {
    await page.setViewportSize({ width: 960, height: 540 })
    await page.goto(BASE + '/?tv=1', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.documentElement.classList.contains('tv'), null, { timeout: 10000 })
    await hashTo(page, '#/detail/' + encodeURIComponent(DETAIL_TITLE) + '?year=2024')
    await page.waitForSelector('.detail', { timeout: 15000 })
    await soft('电视端线路没有在超时前返回（第三方源慢，不影响冒烟结论）', () =>
      page.waitForSelector('#detailPlay', { timeout: 20000 })
    )

    const tv = await page.evaluate(() => {
      const rect = selector => {
        const el = document.querySelector(selector)
        if (!el) return null
        const box = el.getBoundingClientRect()
        return { top: Math.round(box.top), bottom: Math.round(box.bottom), w: Math.round(box.width), h: Math.round(box.height) }
      }
      const info = rect('.detail-info:not(.detail-info-skeleton)')
      const player = rect('#playerShell') || rect('.loading-player-shell')
      const back = document.getElementById('detailBack')
      const poster = document.querySelector('.detail-poster-wrap')
      return {
        tv: document.documentElement.classList.contains('tv'),
        fits: document.documentElement.scrollHeight <= window.innerHeight + 2,
        player,
        infoAbove: info && player ? info.bottom <= player.top + 1 : true,
        backHidden: !back || getComputedStyle(back).display === 'none',
        posterHidden: !poster || getComputedStyle(poster).display === 'none'
      }
    })

    if (!tv.tv) errors.push('电视端没有启用 html.tv')
    if (!tv.fits) errors.push('电视端详情页超出一屏')
    if (!tv.player) {
      errors.push('电视端详情页没有播放器')
    } else {
      if (Math.abs(tv.player.w / tv.player.h - 16 / 9) > 0.05) errors.push('电视端播放器不是 16:9')
      if (tv.player.w > 960) errors.push('电视端播放器超出安全宽度')
    }
    if (!tv.infoAbove) errors.push('电视端标题与操作没有排在播放器上方')
    if (!tv.backHidden) errors.push('电视端仍显示网页端返回按钮')
    if (!tv.posterHidden) errors.push('电视端仍显示网页端竖版海报')

    // 电视端片源/选集走抽屉，网页端是常驻面板，这里只校验电视这套
    if (await count(page, '#detailSourcesBtn')) {
      await page.locator('#detailSourcesBtn').click()
      if (await page.evaluate(() => document.getElementById('sourceDrawer')?.hidden !== false)) {
        errors.push('电视端片源抽屉打不开')
      }
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => document.getElementById('sourceDrawer').hidden, null, { timeout: 5000 })
    }
  })

  console.log('')
  if (warnings.length) {
    console.log(`⚠ ${warnings.length} 条提示（不影响结论）：`)
    for (const warning of warnings) console.log('  - ' + warning)
  }
  if (errors.length) {
    console.error(`✗ 发现 ${errors.length} 个前端错误：`)
    for (const error of errors) console.error('  - ' + error)
    process.exitCode = 1
  } else {
    console.log('UI 冒烟通过：路由与详情页交互无 JS 异常')
  }
} catch (error) {
  console.error('✗ UI 冒烟失败：' + error.message)
  process.exitCode = 1
} finally {
  try { await browser?.close() } catch {}
  if (server) {
    server.kill('SIGTERM')
    await new Promise(resolve => setTimeout(resolve, 300))
    try { server.kill('SIGKILL') } catch {}
  }
}
