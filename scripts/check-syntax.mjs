// 语法检查：src / public / scripts / tests 下的 JS 全部过一遍 node --check。
// 以前只查两个文件，views/ 里写错一个括号 CI 照样是绿的，要等电视上白屏才发现。
import { spawnSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(import.meta.url), '..', '..')
const ROOTS = ['src', 'public', 'scripts', 'tests']

function list(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    // 第三方压缩包（public/vendor）不归我们改；点开头的临时脚本（.tmp-xxx.mjs）也不算
    if (name === 'node_modules' || name === 'vendor' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...list(full))
    else if (/\.(?:js|mjs)$/.test(name)) out.push(full)
  }
  return out
}

const files = ROOTS.flatMap(name => list(join(root, name))).sort()
const broken = []
for (const file of files) {
  // node --check 只做解析不执行，页面模块里引用的 document / window 都不会碰
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (result.status !== 0) broken.push(`${relative(root, file)}\n${(result.stderr || '').trim()}`)
}

if (broken.length) {
  console.error(`语法检查失败（${broken.length}/${files.length} 个文件）：\n\n${broken.join('\n\n')}`)
  process.exit(1)
}
console.log(`语法检查通过：${files.length} 个 JS 文件`)
