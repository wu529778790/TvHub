// 片库分类判定：4K 优先抽成独立分类，同时保留在原本的内容分类里。
import test from 'node:test'
import assert from 'node:assert/strict'
import { BROWSE_CATEGORIES, categoryOfType, matchesBrowseCategory } from '../src/lib/browse.js'

test('4K 类目优先于电影/剧集判断', () => {
  assert.equal(categoryOfType('4K电影'), 'uhd')
  assert.equal(categoryOfType('4K剧集'), 'uhd')
  assert.equal(categoryOfType('4k电影'), 'uhd')
  assert.equal(categoryOfType('2160P电影'), 'uhd')
  assert.equal(categoryOfType('UHD专区'), 'uhd')
})

test('蓝光不算 4K，仍按原内容分类', () => {
  assert.equal(categoryOfType('蓝光电影'), 'movie')
  assert.equal(categoryOfType('蓝光原盘'), '')
})

test('4K 内容保留在原本的内容分类里', () => {
  assert.equal(matchesBrowseCategory('4K电影', 'uhd'), true)
  assert.equal(matchesBrowseCategory('4K电影', 'movie'), true)
  assert.equal(matchesBrowseCategory('4K剧集', 'series'), true)
  assert.equal(matchesBrowseCategory('4K剧集', 'movie'), false)
  assert.equal(matchesBrowseCategory('动作片', 'uhd'), false)
  assert.equal(matchesBrowseCategory('动作片', 'movie'), true)
})

test('无内容归属的 4K 专区只进 4K 分类', () => {
  assert.equal(matchesBrowseCategory('4K专区', 'uhd'), true)
  assert.equal(matchesBrowseCategory('4K专区', 'movie'), false)
  assert.equal(matchesBrowseCategory('4K专区', 'series'), false)
})

test('片库分类表包含 4K', () => {
  assert.ok(BROWSE_CATEGORIES.some(item => item.id === 'uhd'))
  assert.equal(BROWSE_CATEGORIES.find(item => item.id === 'uhd').title, '4K')
})
