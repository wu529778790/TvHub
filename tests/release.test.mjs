import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../src/index.js'
import { compareVersions, normalizeRelease, parseReleaseAtom, pickApkAsset } from '../src/lib/release.js'
import { jsonResponse, stubFetch, makeCtx, makeRequest, installCache, removeCache } from './helpers.mjs'

async function run(path, env = {}) {
  const ctx = makeCtx()
  const response = await worker.fetch(makeRequest(path), env, ctx)
  const type = String(response.headers.get('Content-Type') || '')
  const body = type.includes('application/json') ? await response.clone().json() : null
  return { response, body, ctx }
}

function releasePayload(overrides = {}) {
  return {
    tag_name: 'v1.1.0',
    name: 'TvHub 1.1.0',
    published_at: '2026-12-10T10:00:00Z',
    body: '修复若干问题',
    prerelease: false,
    html_url: 'https://github.com/wu529778790/TvHub/releases/tag/v1.1.0',
    assets: [
      {
        name: 'tvhub-1.1.0-arm64.apk',
        size: 4_800_000,
        browser_download_url: 'https://github.com/wu529778790/TvHub/releases/download/v1.1.0/tvhub-1.1.0-arm64.apk',
        updated_at: '2026-12-10T10:00:00Z'
      },
      {
        name: 'tvhub-1.1.0-universal.apk',
        size: 5_200_000,
        browser_download_url: 'https://github.com/wu529778790/TvHub/releases/download/v1.1.0/tvhub-1.1.0-universal.apk',
        updated_at: '2026-12-10T10:01:00Z'
      },
      {
        name: 'tvhub-1.1.0-universal.apk.sha256',
        size: 64,
        browser_download_url: 'https://github.com/wu529778790/TvHub/releases/download/v1.1.0/tvhub-1.1.0-universal.apk.sha256'
      },
      {
        name: 'notes.txt',
        size: 32,
        browser_download_url: 'https://github.com/wu529778790/TvHub/releases/download/v1.1.0/notes.txt'
      }
    ],
    ...overrides
  }
}

test('版本：逐段比较，预发布版低于正式版', () => {
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1)
  assert.equal(compareVersions('v1.2.0', '1.2'), 0)
  assert.equal(compareVersions('2', '2.0.0'), 0)
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1)
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 1)
  assert.equal(compareVersions('', '1.0.0'), -1)
  assert.equal(compareVersions('1.0.0', '1.0.0.1'), -1)
})

test('发布包：优先 universal，忽略校验文件和普通附件', () => {
  const asset = pickApkAsset(releasePayload().assets)
  assert.equal(asset.name, 'tvhub-1.1.0-universal.apk')

  const debugFirst = pickApkAsset([
    { name: 'app-debug.apk', browser_download_url: 'https://x/debug.apk' },
    { name: 'app-release.apk', browser_download_url: 'https://x/release.apk' }
  ])
  assert.equal(debugFirst.name, 'app-release.apk')

  assert.equal(pickApkAsset([{ name: 'a.apk.sha256', browser_download_url: 'https://x' }]), null)
  assert.equal(pickApkAsset(null), null)
})

test('发布信息：版本号去 v 前缀，说明截断', () => {
  const release = normalizeRelease(releasePayload({ body: 'x'.repeat(5000) }))
  assert.equal(release.version, '1.1.0')
  assert.equal(release.tag, 'v1.1.0')
  assert.equal(release.name, 'TvHub 1.1.0')
  assert.equal(release.notes.length, 4000)
  assert.equal(release.apk.size, 5_200_000)
  assert.match(release.apk.url, /universal\.apk$/)

  const empty = normalizeRelease(null)
  assert.equal(empty.version, '')
  assert.equal(empty.apk, null)
})

test('更新检查：返回 apk 直链并判断是否有新版本', async t => {
  installCache()
  const stub = stubFetch(() => jsonResponse(releasePayload()))
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const { response, body } = await run('/api/tv/latest?current=1.0.0')
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.source, 'github')
  assert.equal(body.version, '1.1.0')
  assert.equal(body.updateAvailable, true)
  assert.equal(body.current, '1.0.0')
  assert.equal(body.cached, false)
  assert.equal(body.apk.name, 'tvhub-1.1.0-universal.apk')
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300')

  // GitHub API 没有 UA 会 403
  assert.match(String(stub.calls[0].init.headers['User-Agent']), /Mozilla|TvHub/)
  assert.equal(stub.calls[0].url, 'https://api.github.com/repos/wu529778790/TvHub/releases/latest')
})

test('更新检查：配置了 GITHUB_TOKEN 就带上鉴权头，避免共享出口被限流', async t => {
  installCache()
  const stub = stubFetch(() => jsonResponse(releasePayload()))
  t.after(() => {
    stub.restore()
    removeCache()
  })

  await run('/api/tv/latest?current=1.0.0', { GITHUB_TOKEN: '  ghp_test  ' })
  assert.equal(stub.calls[0].init.headers.Authorization, 'Bearer ghp_test')
})

const ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes from TvHub</title>
  <entry>
    <id>tag:github.com,2008:Repository/1480090148/v1.0.0</id>
    <updated>2026-12-03T07:27:25Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/wu529778790/TvHub/releases/tag/v1.0.0"/>
    <title>TvHub 1.0.0</title>
    <content type="html">&lt;p&gt;首个版本&lt;/p&gt;</content>
  </entry>
</feed>`

test('更新检查：解析发布页 atom，取最新一条', () => {
  const release = parseReleaseAtom(ATOM_XML)
  assert.equal(release.version, '1.0.0')
  assert.equal(release.tag, 'v1.0.0')
  assert.equal(release.name, 'TvHub 1.0.0')
  assert.equal(release.notes, '首个版本')
  assert.equal(release.htmlUrl, 'https://github.com/wu529778790/TvHub/releases/tag/v1.0.0')
  assert.equal(parseReleaseAtom('<feed></feed>'), null)
})

test('更新检查：API 被匿名限流时退回 atom，并按固定命名拼出 apk 直链', async t => {
  installCache()
  const stub = stubFetch((url, init) => {
    if (url.includes('api.github.com')) return new Response('{"message":"API rate limit exceeded"}', { status: 403 })
    if (url.includes('releases.atom')) return new Response(ATOM_XML, { status: 200, headers: { 'Content-Type': 'application/atom+xml' } })
    if (init && init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': '3854143' } })
    return new Response('not found', { status: 404 })
  })
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const { response, body } = await run('/api/tv/latest?current=0.9.0')
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.source, 'github')
  assert.equal(body.version, '1.0.0')
  assert.equal(body.updateAvailable, true)
  assert.equal(body.apk.name, 'tvhub-1.0.0-universal.apk')
  assert.equal(body.apk.url, 'https://github.com/wu529778790/TvHub/releases/download/v1.0.0/tvhub-1.0.0-universal.apk')
  assert.equal(body.apk.size, 3854143)
})

test('更新检查：atom 兜底时产物还没传完就当成没有更新', async t => {
  installCache()
  const stub = stubFetch((url, init) => {
    if (url.includes('api.github.com')) return new Response('{"message":"API rate limit exceeded"}', { status: 403 })
    if (url.includes('releases.atom')) return new Response(ATOM_XML, { status: 200, headers: { 'Content-Type': 'application/atom+xml' } })
    if (init && init.method === 'HEAD') return new Response(null, { status: 404 })
    return new Response('not found', { status: 404 })
  })
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const { body } = await run('/api/tv/latest?current=0.9.0')
  assert.equal(body.source, 'none')
  assert.equal(body.apk, null)
  assert.equal(body.updateAvailable, false)
})

test('更新检查：同一版本不再提示，缓存命中后不回源', async t => {
  installCache()
  let calls = 0
  const stub = stubFetch(() => {
    calls += 1
    return jsonResponse(releasePayload())
  })
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const first = await run('/api/tv/latest?current=1.1.0')
  assert.equal(first.body.updateAvailable, false)

  const second = await run('/api/tv/latest?current=1.0.0')
  assert.equal(second.body.updateAvailable, true)
  assert.equal(second.body.cached, true)
  assert.equal(calls, 1)
})

test('更新检查：仓库还没有 Release 时给空结果', async t => {
  installCache()
  const stub = stubFetch(() => new Response('{"message":"Not Found"}', { status: 404 }))
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const { response, body } = await run('/api/tv/latest?current=1.0.0')
  assert.equal(response.status, 200)
  assert.equal(body.version, '')
  assert.equal(body.apk, null)
  assert.equal(body.source, 'none')
  assert.equal(body.updateAvailable, false)
})

test('更新检查：上游报错时返回 502，不写缓存', async t => {
  installCache()
  let calls = 0
  const stub = stubFetch(() => {
    calls += 1
    return new Response('boom', { status: 500 })
  })
  t.after(() => {
    stub.restore()
    removeCache()
  })

  const first = await run('/api/tv/latest')
  assert.equal(first.response.status, 502)
  assert.equal(first.body.code, 'upstream_500')

  // 失败不缓存，下一次仍会回源
  await run('/api/tv/latest')
  assert.equal(calls, 2)
})
