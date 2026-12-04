// 刷新电视首屏精选清单。
//
// 候选来自公开 /api/discover 的榜单（综艺榜整榜不参与），但要先到片源里真搜一遍：至少几个片源搜得到、
// 而且取得到播放线路，才会写进清单。只按榜单热度取的话，TMDB 综艺榜上的「美国好声音」
// 这类采集站里根本没有的片也会占一张首屏 banner，点进去只能是「片源里没有找到这部片」。
//
// 只写入 TMDB 图片 CDN 的公开路径和展示文字，密钥始终留在 Worker 环境变量里。
//
// 用法：npm run tmdb:featured（跑完记得 npm run android:config，清单才能进壳）
//   TVHUB_DISCOVER_URL    榜单接口，默认线上 Worker
//   TVHUB_VERIFY_SOURCES  参与验证的片源数，按优先级取前 N 个（默认 14）
//   TVHUB_VERIFY_MIN      至少几个片源搜到才算有片源（默认 2）
//   TVHUB_SKIP_VERIFY=1   跳过片源验证。只在本地起不了片源时应急，没片源的片也会被写进去
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseTitle, titlesMatch } from '../public/lib/text.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const endpoint = process.env.TVHUB_DISCOVER_URL || 'https://tvhub.shenzjd.workers.dev/api/discover'
const verifySources = Math.max(1, Number(process.env.TVHUB_VERIFY_SOURCES) || 14)
const verifyMin = Math.max(1, Number(process.env.TVHUB_VERIFY_MIN) || 2)
const skipVerify = process.env.TVHUB_SKIP_VERIFY === '1'
const TMDB_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:w342|w780|w1280|original)\//
const LIMIT = 8
// 首屏只放得下 6 张卡，清单至少要有这么多，不然要明确告警
const MIN_ITEMS = 6
const VERIFY_TIMEOUT_MS = 15000
const VERIFY_CONCURRENCY = 6
// 综艺榜整榜不进首屏：TMDB 的综艺多是欧美、韩国的长寿周更节目（美国好声音、WWE、Running Man），
// 采集站里要么没有，要么按单期收录、片名年份和 TMDB 对不上。剧集 / 电影 / 动画三个榜已经够挑。
const EXCLUDED_BOARDS = new Set(['variety'])

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function getJson(url, timeoutMs = VERIFY_TIMEOUT_MS) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

// 验证要走和网页、电视同一套搜索接口：起一个本地开发服务器，直接调 Worker 代码
function startLocalServer() {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const child = spawn(process.execPath, ['scripts/dev-server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore'
  })
  return {
    base: `http://127.0.0.1:${port}`,
    stop: () => child.kill('SIGKILL')
  }
}

async function waitHttp(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url)
      await response.arrayBuffer()
      if (response.ok) return
    } catch {}
    await sleep(500)
  }
  throw new Error('本地开发服务器没有启动：' + url)
}

async function runPool(items, limit, task) {
  const queue = items.slice()
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await task(queue.shift())
  }))
}

// 按优先级一个个片源搜，够数就停：有片源的片通常前两三个源就能确认，不用把 N 个都问一遍
async function searchTitle(base, candidate, sources) {
  let hits = 0
  let sample = null
  for (const source of sources) {
    let data = null
    try {
      data = await getJson(`${base}/api/search?wd=${encodeURIComponent(candidate.title)}&source=${source.id}`)
    } catch {
      continue
    }
    const found = (Array.isArray(data && data.items) ? data.items : [])
      .filter(row => row && titlesMatch(row.name, candidate.title))
    if (!found.length) continue
    hits += 1
    // 片名完全一致的那条最有代表性，拿去确认播放线路
    if (!sample || baseTitle(found[0].name) === baseTitle(candidate.title)) {
      sample = { sourceId: source.id, id: found[0].id }
    }
    if (hits >= verifyMin) break
  }
  return { hits, sample }
}

async function hasPlayableLines(base, sample) {
  if (!sample || !sample.id) return false
  try {
    const data = await getJson(`${base}/api/detail?id=${encodeURIComponent(sample.id)}&source=${sample.sourceId}`)
    return (Array.isArray(data && data.lines) ? data.lines : [])
      .some(line => line && Array.isArray(line.episodes) && line.episodes.length)
  } catch {
    return false
  }
}

async function main() {
  const response = await fetch(endpoint, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`读取公开榜单失败：${response.status}`)
  const data = await response.json()
  if (data.provider !== 'tmdb') throw new Error('公开榜单当前不是 TMDB，未刷新')

  const candidates = []
  const seen = new Set()
  const sections = (data.sections || [])
    .filter(section => !EXCLUDED_BOARDS.has(section.id))
    .map(section => section.items || [])
  // 候选按各榜单轮流排：验证通过后照这个顺序取，首屏才不会全是同一类剧集
  const depth = Math.max(0, ...sections.map(items => items.length))
  for (let index = 0; index < depth; index += 1) {
    for (const items of sections) {
      const item = items[index]
      if (!item || !item.title || !item.backdrop) continue
      if (!TMDB_IMAGE.test(item.backdrop) || item.backdrop.includes('?')) continue
      const key = item.title + '|' + item.year
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push({
        title: String(item.title).slice(0, 80),
        year: String(item.year || '').slice(0, 10),
        rate: Number(item.rate) || 0,
        kind: item.kind === 'tv' ? 'tv' : 'movie',
        cover: item.cover && TMDB_IMAGE.test(item.cover) ? item.cover : '',
        backdrop: item.backdrop
      })
    }
  }
  if (!candidates.length) throw new Error('公开榜单里没有可用的 TMDB 横图')

  const picked = []
  if (skipVerify) {
    candidates.slice(0, LIMIT).forEach(item => picked.push(item))
    console.log(`已跳过片源验证，直接取榜单前 ${picked.length} 条（不建议）`)
  } else {
    const server = startLocalServer()
    const dropped = []
    try {
      await waitHttp(server.base + '/')
      const { sources = [] } = await getJson(server.base + '/api/sources')
      const enabled = sources
        .filter(source => source.enabled !== false)
        .sort((a, b) => (a.priority || 99) - (b.priority || 99))
        .slice(0, verifySources)
      console.log(`候选 ${candidates.length} 条，逐个到前 ${enabled.length} 个片源里搜（至少 ${verifyMin} 个搜到才算有片源）`)

      let done = 0
      const verified = new Map()
      await runPool(candidates, VERIFY_CONCURRENCY, async candidate => {
        const result = await searchTitle(server.base, candidate, enabled)
        verified.set(candidate, result)
        done += 1
        const label = `${candidate.title}（${candidate.year}）`
        if (result.hits) console.log(`  ✓ ${label}  ${result.hits}${result.hits >= verifyMin ? '+' : ''} 个片源`)
        else console.log(`  ✗ ${label}  没有片源搜到  [${done}/${candidates.length}]`)
      })

      // 照候选顺序确认播放线路，够了就停
      for (const candidate of candidates) {
        if (picked.length >= LIMIT) break
        const result = verified.get(candidate)
        const label = `${candidate.title}（${candidate.year}）`
        if (result.hits < verifyMin) {
          dropped.push(`${label}：只有 ${result.hits} 个片源搜到`)
          continue
        }
        if (!(await hasPlayableLines(server.base, result.sample))) {
          dropped.push(`${label}：搜得到但取不到播放线路`)
          continue
        }
        picked.push({ ...candidate, sources: result.hits })
      }
    } finally {
      server.stop()
    }

    for (const line of dropped) console.log(`  跳过 ${line}`)
    if (picked.length < MIN_ITEMS) {
      console.warn(`警告：验证通过的只有 ${picked.length} 条，不够首屏的 ${MIN_ITEMS} 张；可以调大 TVHUB_VERIFY_SOURCES 后重跑`)
    }
  }

  if (!picked.length) throw new Error('没有一条候选在片源里搜得到，未改写清单')

  const out = path.join(root, 'src/tv-featured.js')
  const body = [
    '// 由 npm run tmdb:featured 生成：候选来自公开 /api/discover，逐个到片源里验证过确实搜得到、取得到播放线路。',
    '// sources 是验证时搜到这部片的片源数。只含公开图片路径，不含 TMDB 密钥。',
    `export const TV_FEATURED = ${JSON.stringify(picked, null, 2)}`,
    ''
  ].join('\n')
  fs.writeFileSync(out, body)
  console.log(`wrote ${path.relative(root, out)} (${picked.length} items)`)
  console.log('接着运行 npm run android:config，清单才会进电视壳的内置配置')
}

main().catch(error => {
  console.error(error.message)
  process.exit(1)
})
