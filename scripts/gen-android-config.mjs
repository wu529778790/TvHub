// 生成电视壳内置的片源与公开配置。
// 片源清单只以 src/sources.js 为准，Android 构建不再手抄一份。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOURCES, SOURCES_VERSION, publicSources } from '../src/sources.js'
import { buildConfig } from '../src/lib/config.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// res/raw 不会走 WebViewAssetLoader，网页侧读不到完整上游地址。
const out = path.join(root, 'android/app/src/main/res/raw/tvhub_config.json')

const payload = {
  version: SOURCES_VERSION,
  // 壳内需要真实上游地址，Worker 的公开接口只发 id；这里不进 /api/sources 响应。
  sources: SOURCES.map(({ id, name, url, priority, enabled, note }) => ({
    id,
    name,
    url,
    priority,
    enabled,
    note
  })),
  publicSources: publicSources(),
  config: buildConfig()
}

const body = JSON.stringify(payload, null, 2) + '\n'

if (process.argv.includes('--check')) {
  const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''
  if (current !== body) {
    console.error('android/app/src/main/res/raw/tvhub_config.json 不是最新，请运行 npm run android:config')
    process.exit(1)
  }
  console.log('android 内置配置已是最新')
} else {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, body)
  console.log(`wrote ${path.relative(root, out)} (${payload.sources.length} sources)`)
}
