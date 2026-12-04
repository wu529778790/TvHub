import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cacheRead, cacheWrite, cacheRemove, cacheClear, cacheStats } from '../public/lib/cache.js'

const KEY = '/api/browse?cat=movie&page=1'

test('缓存：写入能读回，不同 key 互不影响', () => {
  cacheClear()
  cacheWrite(KEY, { items: [{ name: '测试' }] })
  cacheWrite('/api/detail?id=1&source=mg', { lines: [] })
  assert.deepEqual(cacheRead(KEY, 60_000), { items: [{ name: '测试' }] })
  assert.deepEqual(cacheRead('/api/detail?id=1&source=mg', 60_000), { lines: [] })
  assert.equal(cacheRead('/api/browse?cat=series&page=1', 60_000), null)
})

test('缓存：ttl 过期后读不到，ttl 传 0 表示不判过期', () => {
  cacheClear()
  cacheWrite(KEY, { ok: 1 })
  assert.deepEqual(cacheRead(KEY, 0), { ok: 1 })
  assert.equal(cacheRead(KEY, -1), null)
  assert.equal(cacheRead(KEY, 0), null)
})

test('缓存：重复写覆盖旧值，删除与清空生效', () => {
  cacheClear()
  cacheWrite(KEY, { v: 1 })
  cacheWrite(KEY, { v: 2 })
  assert.deepEqual(cacheRead(KEY, 0), { v: 2 })
  cacheRemove(KEY)
  assert.equal(cacheRead(KEY, 0), null)
  cacheWrite(KEY, { v: 3 })
  cacheClear()
  assert.equal(cacheRead(KEY, 0), null)
  assert.equal(cacheStats().entries, 0)
})

test('缓存：超长路径也能命中（key 用哈希压缩）', () => {
  cacheClear()
  const long = '/api/browse?cat=movie&page=1&url=' + 'x'.repeat(4000)
  cacheWrite(long, { hit: true })
  assert.deepEqual(cacheRead(long, 60_000), { hit: true })
})
