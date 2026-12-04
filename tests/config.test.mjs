import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../src/index.js'
import { buildConfig, mergeConfigs, normalizeSubscriptionList, validateConfig } from '../src/lib/config.js'
import { TV_FEATURED } from '../src/tv-featured.js'
import { makeCtx, makeRequest } from './helpers.mjs'

async function run(path, env = {}, headers = {}) {
  const ctx = makeCtx()
  const response = await worker.fetch(makeRequest(path, headers), env, ctx)
  const copy = response.clone()
  const type = String(response.headers.get('Content-Type') || '')
  const body = response.status !== 304 && type.includes('application/json') ? await copy.json() : null
  return { response: copy, body, ctx }
}

function kvOf(value) {
  return {
    async get(key) {
      return key === 'config' ? value : null
    }
  }
}

test('配置：默认配置不包含上游地址', () => {
  const config = buildConfig()
  assert.equal(config.tvhub, 1)
  assert.ok(config.sites.length >= 20)
  assert.ok(config.home.boards.length)
  for (const site of config.sites) {
    assert.equal(site.id, site.key)
    assert.equal(site.url, undefined)
    assert.equal(site.api, undefined)
    assert.equal(site.type, 'cms')
    assert.equal(typeof site.weight, 'number')
    assert.equal(typeof site.host, 'string')
    assert.ok(site.host.includes('.'))
  }
  assert.deepEqual(validateConfig(config), [])
})

test('配置：电视精选只有公开 TMDB 图片路径', () => {
  const featured = buildConfig().featured
  assert.equal(featured.length, TV_FEATURED.length)
  assert.ok(featured.length >= 6)
  for (const item of featured) {
    assert.match(item.backdrop, /^https:\/\/image\.tmdb\.org\/t\/p\/w1280\//)
    assert.ok(!item.backdrop.includes('?'))
    assert.ok(!item.cover || item.cover.startsWith('https://image.tmdb.org/t/p/'))
    assert.ok(!JSON.stringify(item).match(/api_key|token|bearer/i))
  }
})

test('配置：KV 补丁按 key 合并，禁用生效，注入的 api 不会被带出来', async () => {
  const patch = {
    version: 99,
    name: '测试订阅',
    updatedAt: '2026-12-03T12:00:00Z',
    rules: { concurrency: 3 },
    sites: [
      { key: 'bfzy', name: '暴风改名', api: 'https://secret.example.com/api.php/provide/vod/' },
      { key: 'bdzy', enabled: false },
      { key: 'community', name: '社区源', api: 'https://community.example.com/api.php/provide/vod/' }
    ],
    disableSources: ['360zy']
  }
  const { response, body } = await run('/api/config', { TVHUB_CONFIG: kvOf(JSON.stringify(patch)) })
  assert.equal(response.status, 200)
  assert.equal(body.version, 99)
  assert.equal(body.name, '测试订阅')
  assert.equal(body.updatedAt, '2026-12-03T12:00:00Z')
  assert.equal(body.rules.concurrency, 3)
  assert.equal(body.rules.maxLines, 8)

  const bfzy = body.sites.find(site => site.key === 'bfzy')
  assert.equal(bfzy.name, '暴风改名')
  assert.equal(bfzy.id, 'bfzy')
  assert.equal(bfzy.api, undefined)

  const community = body.sites.find(site => site.key === 'community')
  assert.equal(community.api, 'https://community.example.com/api.php/provide/vod/')

  // 只写 key 的补丁也能关掉内建源，且不会把 host 弄丢
  const onlyKey = body.sites.find(site => site.key === 'bdzy')
  assert.equal(onlyKey.enabled, false)
  assert.equal(onlyKey.tv, false)
  assert.ok(onlyKey.host.includes('.'))

  const disabled = body.sites.find(site => site.key === '360zy')
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.tv, false)

  // 其余内建源仍在，说明是增量合并而不是整表替换
  assert.ok(body.sites.some(site => site.key === 'ikun'))
})

test('配置：坏 JSON 时回退默认配置，不影响可用性', async () => {
  const { response, body } = await run('/api/config', { TVHUB_CONFIG: kvOf('{oops') })
  assert.equal(response.status, 200)
  assert.ok(body.sites.length >= 20)
  assert.equal(body.version, buildConfig().version)
})

test('配置：ETag 命中返回 304，补丁变化后 ETag 变化', async () => {
  const first = await run('/api/config')
  const etag = first.response.headers.get('ETag')
  assert.match(etag, /^"cfg-[0-9a-f]{8}"$/)

  const again = await run('/api/config', {}, { 'If-None-Match': etag })
  assert.equal(again.response.status, 304)
  assert.equal(again.response.headers.get('ETag'), etag)
  assert.equal(again.body, null)

  const changed = await run('/api/config', { TVHUB_CONFIG: kvOf(JSON.stringify({ version: 100 })) })
  assert.notEqual(changed.response.headers.get('ETag'), etag)
})

test('配置：多订阅合并时先出现的优先，社区源只补位', () => {
  const official = {
    tvhub: 1,
    name: '官方',
    sites: [{ key: 'x', name: 'A', id: 'x' }],
    lives: [],
    pars: []
  }
  const community = {
    tvhub: 1,
    name: '社区',
    sites: [
      { key: 'x', name: 'B', api: 'https://b.example.com/api.php/provide/vod/' },
      { key: 'y', name: 'Y', api: 'https://y.example.com/api.php/provide/vod/' }
    ],
    lives: [{ name: '某直播源' }],
    pars: []
  }
  const merged = mergeConfigs([official, community])
  assert.equal(merged.sites.length, 2)

  const x = merged.sites.find(site => site.key === 'x')
  assert.equal(x.name, 'A')
  assert.equal(x.source, undefined)

  const y = merged.sites.find(site => site.key === 'y')
  assert.equal(y.name, 'Y')
  assert.equal(y.source, '社区')
  assert.equal(merged.lives.length, 1)
})

test('配置：多仓包装格式兼容 urls 与 repos，过滤非法地址', () => {
  const list = normalizeSubscriptionList({
    urls: [
      { name: '官方', url: 'https://tvhub.test/api/config' },
      'https://community.example.com/tvhub.json',
      { url: 'ftp://bad.example.com/config.json' }
    ]
  })
  assert.deepEqual(list, [
    { name: '官方', url: 'https://tvhub.test/api/config' },
    { name: '', url: 'https://community.example.com/tvhub.json' }
  ])
  assert.deepEqual(normalizeSubscriptionList({ repos: ['https://a.example.com/c.json'] }), [
    { name: '', url: 'https://a.example.com/c.json' }
  ])
})

test('片源列表：公开接口只给 host，不再下发上游地址', async () => {
  const { response, body } = await run('/api/sources')
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  for (const source of body.sources) {
    assert.equal(source.url, undefined)
    assert.equal(typeof source.host, 'string')
    assert.ok(source.host.includes('.'))
  }
})
