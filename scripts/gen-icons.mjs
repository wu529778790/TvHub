// 生成安卓端图标：网页 logo（public/favicon.svg 的几何与配色）转成位图。
// 桌面图标走 PNG（老系统/第三方桌面认位图）、26+ 走自适应图标、电视走 320x180 横幅。
// 用法：npm run icons
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { chromium } from 'playwright-core'

const RES = 'android/app/src/main/res'
const BG = '#0d1017'
const GOLD = '#f7cc6b'
const GOLD_DEEP = '#e89a45'
const MUTED = '#8f9bb3'

const DENSITIES = {
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192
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

const defs = `<defs>
  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${GOLD}"/>
    <stop offset="1" stop-color="${GOLD_DEEP}"/>
  </linearGradient>
</defs>`

// 胶片框 + 齿孔 + 播放键，坐标与 favicon.svg 一致（64 网格）
const mark = `
  <rect x="9" y="14" width="46" height="36" rx="7" fill="none" stroke="url(#g)" stroke-width="3"/>
  <path d="M16 14v36M48 14v36" stroke="url(#g)" stroke-width="3"/>
  <path d="M16 22h6M16 30h6M16 38h6M16 46h6M42 22h6M42 30h6M42 38h6M42 46h6" stroke="${GOLD}" stroke-width="3" stroke-linecap="round"/>
  <path d="M28 24.5v15l12-7.5z" fill="url(#g)"/>`

// 桌面图标：深色圆角底 + logo，和浏览器标签页看到的一致
function iconSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    ${defs}
    <rect width="64" height="64" rx="16" fill="${BG}"/>
    ${mark}
  </svg>`
}

// 自适应图标前景：只留图形，缩到 108 网格的中间 66（安全区），底色交给 background
function foregroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432" viewBox="0 0 108 108">
    ${defs}
    <g transform="translate(21 21) scale(1.03125)">${mark}</g>
  </svg>`
}

// 电视横幅：320x180 的 2 倍图，左边 logo 右边名字
function bannerSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 320 180">
    ${defs}
    <rect width="320" height="180" fill="${BG}"/>
    <g transform="translate(30 42) scale(1.5)">${mark}</g>
    <text x="138" y="92" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif" font-size="34" font-weight="700" fill="#ffffff">TvHub</text>
    <text x="139" y="118" font-family="-apple-system, 'PingFang SC', 'Noto Sans SC', sans-serif" font-size="14" fill="${MUTED}">影视聚合搜索</text>
  </svg>`
}

async function shot(browser, svg, file, width, height, transparent) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`)
  await page.screenshot({ path: file, omitBackground: transparent })
  await page.close()
  console.log('✓ ' + file)
}

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking']
})

try {
  for (const [density, size] of Object.entries(DENSITIES)) {
    const dir = resolve(RES, 'mipmap-' + density)
    mkdirSync(dir, { recursive: true })
    await shot(browser, iconSvg(size), join(dir, 'ic_launcher.png'), size, size, true)
  }

  // 自适应图标前景只出最高密度，系统会自己缩放
  const xxx = resolve(RES, 'mipmap-xxxhdpi')
  mkdirSync(xxx, { recursive: true })
  await shot(browser, foregroundSvg(), join(xxx, 'ic_launcher_foreground.png'), 432, 432, true)

  const bannerDir = resolve(RES, 'drawable-xhdpi')
  mkdirSync(bannerDir, { recursive: true })
  await shot(browser, bannerSvg(), join(bannerDir, 'tv_banner.png'), 640, 360, false)
} finally {
  await browser.close()
}
