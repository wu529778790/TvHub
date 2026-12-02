// 上游文本清洗：控制字符、折叠空白、长度上限、去 HTML 标签。
export function cleanText(value, maxLength) {
  if (value == null) return ''
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

export function stripTags(value) {
  return String(value || '').replace(/<[^>]*>/g, '').trim()
}

// 采集站偶尔把两个片名用 $ 拼在一起（如「A$B」），展示时只取第一个；
// 同时清掉标题尾部残留的 $ / # 分隔符，避免脏数据直接上屏。
export function cleanTitle(raw) {
  let text = stripTags(cleanText(raw, 160))
  const cut = text.indexOf('$')
  if (cut > 0) text = text.slice(0, cut)
  return text.replace(/[\s$#]+$/, '').trim()
}
