// 给 README 生成截图：起本地开发服务器 + headless Chrome，按 1280x900 截主要页面。
// 用法：npm run shots（CHROME_BIN 可指定浏览器路径，SHOTS_DIR 换输出目录）。
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const PORT = Number(process.env.SMOKE_PORT || 8792)
const BASE = `http://127.0.0.1:${PORT}`
const OUT_DIR = resolve(process.env.SHOTS_DIR || 'docs/screenshots')
const DETAIL_TITLE = '庆余年 第二季'

// dev-server 只读 process.env，不认 .dev.vars；这里补上，首页才会走 TMDB banner
function loadDevVars() {
  if (!existsSync('.dev.vars')) return {}
  const vars = {}
  for (const line of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/)
    if (match) vars[match[1]] = match[2].trim()
  }
  return vars
}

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
  return spawn(process.execPath, ['scripts/dev-server.mjs'], {
    env: { ...loadDevVars(), ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  })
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

async function hashTo(page, hash) {
  await page.evaluate(next => { location.hash = next }, hash)
}

// 等所有海报加载完（含失败），避免截到半空白卡片
async function waitImages(page, timeoutMs = 15000) {
  await page.waitForFunction(() => {
    const images = [...document.images]
    return images.length > 0 && images.every(img => img.complete)
  }, null, { timeout: timeoutMs }).catch(() => {})
}

// 图片加载失败会留下破图，截图前统一隐藏，README 里更干净
async function hideBrokenImages(page) {
  await page.evaluate(() => {
    for (const img of document.images) {
      if (img.complete && img.naturalWidth === 0) img.style.visibility = 'hidden'
    }
  })
}

async function shoot(page, name) {
  await page.waitForTimeout(400)
  await hideBrokenImages(page)
  // 直接输出 JPEG：README 里的图不需要透明度，PNG 会大一倍以上
  const file = join(OUT_DIR, name + '.jpg')
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 })
  console.log('✓ ' + file)
}

let server
let browser
process.on('exit', () => {
  try { server?.kill('SIGKILL') } catch {}
})

try {
  mkdirSync(OUT_DIR, { recursive: true })
  server = startServer()
  await waitHttp(BASE + '/')
  console.log(`本地服务已就绪：${BASE}`)

  browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking']
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
  page.on('pageerror', error => console.error('  JS 异常：' + error.message))

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => (document.getElementById('app')?.innerText || '').length > 20, null, { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('img').length > 3, null, { timeout: 20000 }).catch(() => {})
  await waitImages(page)
  await shoot(page, 'home')

  await hashTo(page, '#/search/' + encodeURIComponent('庆余年'))
  await page.waitForSelector('#resultGrid', { timeout: 15000 })
  await page.waitForFunction(() => {
    const text = document.getElementById('searchStatus')?.textContent || ''
    return !text.includes('正在搜索') && text.includes('个片源')
  }, null, { timeout: 45000 }).catch(() => {})
  await waitImages(page)
  await shoot(page, 'search')

  await hashTo(page, '#/detail/' + encodeURIComponent(DETAIL_TITLE) + '?year=2024')
  await page.waitForSelector('#playerShell', { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-line]').length > 0, null, { timeout: 25000 }).catch(() => {})
  await waitImages(page)
  await shoot(page, 'detail')

  await hashTo(page, '#/sources')
  await page.waitForFunction(() => document.querySelectorAll('[data-row]').length > 0, null, { timeout: 15000 })
  await shoot(page, 'sources')
} catch (error) {
  console.error('✗ 截图失败：' + error.message)
  process.exitCode = 1
} finally {
  try { await browser?.close() } catch {}
  if (server) {
    server.kill('SIGTERM')
    await new Promise(resolve => setTimeout(resolve, 300))
    try { server.kill('SIGKILL') } catch {}
  }
}
