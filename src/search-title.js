// 片名降级搜索：把「庆余年 第二季 (2024)」压成「庆余年」。
// 只在主搜索零结果时使用，正常片名（如「名侦探柯南：黑铁的鱼影」）不会被拆成泛词。

// 只有片名里明显带了年份、季数或括号注释时才值得降级重试。
const FALLBACK_TRIGGER = /(?:19|20)\d{2}|第[一二三四五六七八九十百\d]+季|season\s*\d+|s\d{1,2}|[\[【(（]/i
const SEPARATORS = /[().,!?;:#&|/~\\、。，！？；：＃＆｜／＼～〜…\[\]【】〔〕]+/
const YEAR_ONLY = /^(?:19|20)\d{2}$/
const SEASON_SUFFIX = /(?:第[一二三四五六七八九十百\d]+季|season\s*\d+|s\d{1,2})$/i

export function fallbackQueryOf(keyword) {
  const normalized = String(keyword || '').normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (!normalized || !FALLBACK_TRIGGER.test(normalized)) return ''

  // 取最长的一段非年份片段作为主标题
  let main = ''
  for (const fragment of normalized.split(SEPARATORS)) {
    const part = fragment.trim()
    if (!part || YEAR_ONLY.test(part)) continue
    if ([...part].length > [...main].length) main = part
  }
  if (!main) return ''

  // 「庆余年 第二季」去掉季数，「沙丘2 2024」去掉尾部年份；采集站大多按主片名入库
  const stripped = main
    .replace(SEASON_SUFFIX, '')
    .replace(/[\s:：\-—_·]+(?:19|20)\d{2}$/, '')
    .trim()
  if ([...stripped].length >= 2) main = stripped
  return main !== normalized ? main : ''
}
