// GitHub Release 的归一化与版本比较：纯函数，方便在 Node 里测。
// 壳只认 apk 地址和版本号，不关心 GitHub 返回的一堆字段。

export function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '')
}

// 1.0.10 > 1.0.9；1.0.0 > 1.0.0-beta；补齐位数后逐段比较
export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  const size = Math.max(a.parts.length, b.parts.length)
  for (let index = 0; index < size; index += 1) {
    const x = a.parts[index] || 0
    const y = b.parts[index] || 0
    if (x !== y) return x > y ? 1 : -1
  }
  if (a.prerelease === b.prerelease) return 0
  // 预发布版排在正式版之前
  if (!a.prerelease) return 1
  if (!b.prerelease) return -1
  return a.prerelease > b.prerelease ? 1 : -1
}

function parseVersion(value) {
  const text = normalizeVersion(value)
  const [core, ...rest] = text.split('-')
  const parts = core.split('.').map(part => {
    const number = Number.parseInt(part, 10)
    return Number.isFinite(number) ? number : 0
  })
  return { parts, prerelease: rest.join('-') }
}

// 一个 release 里通常只有一两个 apk：优先 universal，其次 arm64，debug 包排最后
export function pickApkAsset(assets) {
  if (!Array.isArray(assets)) return null
  const apks = assets.filter(item => item &&
    typeof item.name === 'string' &&
    /\.apk$/i.test(item.name) &&
    typeof item.browser_download_url === 'string' &&
    item.browser_download_url)
  if (!apks.length) return null

  const score = item => {
    const name = item.name.toLowerCase()
    let value = 0
    if (name.includes('universal')) value += 8
    if (name.includes('arm64')) value += 4
    if (name.includes('arm')) value += 1
    if (name.includes('release')) value += 2
    if (name.includes('debug')) value -= 8
    return value
  }

  return apks.slice().sort((a, b) => score(b) - score(a))[0]
}

export function normalizeRelease(payload) {
  if (!payload || typeof payload !== 'object') {
    return { version: '', tag: '', name: '', publishedAt: '', notes: '', prerelease: false, htmlUrl: '', apk: null }
  }
  const tag = String(payload.tag_name || '')
  const version = normalizeVersion(tag || payload.name || '')
  const asset = pickApkAsset(payload.assets)
  return {
    version,
    tag,
    name: String(payload.name || tag || '').slice(0, 120),
    publishedAt: String(payload.published_at || ''),
    // 更新说明可能很长，壳里只展示一小段
    notes: String(payload.body || '').slice(0, 4000),
    prerelease: payload.prerelease === true,
    htmlUrl: String(payload.html_url || ''),
    apk: asset
      ? {
          name: asset.name,
          url: asset.browser_download_url,
          size: Number(asset.size) || 0,
          updatedAt: String(asset.updated_at || '')
        }
      : null
  }
}
