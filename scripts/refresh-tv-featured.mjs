// 从公开 /api/discover 刷新电视首屏精选清单。
// 只写入 TMDB 图片 CDN 的公开路径和展示文字，密钥始终留在 Worker 环境变量里。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const endpoint = process.env.TVHUB_DISCOVER_URL || 'https://tvhub.shenzjd.workers.dev/api/discover'
const TMDB_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:w342|w780|w1280|original)\//
const LIMIT = 8

async function main() {
  const response = await fetch(endpoint, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`读取公开榜单失败：${response.status}`)
  const data = await response.json()
  if (data.provider !== 'tmdb') throw new Error('公开榜单当前不是 TMDB，未刷新')

  const picked = []
  const seen = new Set()
  const sections = (data.sections || []).map(section => section.items || [])
  // 每个榜单轮流取，首屏才不会全是同一类剧集
  for (let index = 0; index < 20 && picked.length < LIMIT; index += 1) {
    for (const items of sections) {
      const item = items[index]
      if (!item || !item.title || !item.backdrop) continue
      if (!TMDB_IMAGE.test(item.backdrop) || item.backdrop.includes('?')) continue
      const key = item.title + '|' + item.year
      if (seen.has(key)) continue
      seen.add(key)
      picked.push({
        title: String(item.title).slice(0, 80),
        year: String(item.year || '').slice(0, 10),
        rate: Number(item.rate) || 0,
        kind: item.kind === 'tv' ? 'tv' : 'movie',
        cover: item.cover && TMDB_IMAGE.test(item.cover) ? item.cover : '',
        backdrop: item.backdrop
      })
      if (picked.length >= LIMIT) break
    }
  }
  if (!picked.length) throw new Error('公开榜单里没有可用的 TMDB 横图')

  const out = path.join(root, 'src/tv-featured.js')
  const body = [
    '// 由 npm run tmdb:featured 从公开 /api/discover 生成，只含公开图片路径，不含 TMDB 密钥。',
    `export const TV_FEATURED = ${JSON.stringify(picked, null, 2)}`,
    ''
  ].join('\n')
  fs.writeFileSync(out, body)
  console.log(`wrote ${path.relative(root, out)} (${picked.length} items)`)
}

main().catch(error => {
  console.error(error.message)
  process.exit(1)
})
