// 电视端容器内导航的纯逻辑测试。
// 这里只覆盖「按索引走一格」的规则，DOM 测量和滚动由浏览器冒烟覆盖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { groupStep } from '../public/lib/tv.js'

test('横向一行：左右逐格移动，到两端停住', () => {
  assert.deepEqual(groupStep({ kind: 'row', index: 1, count: 3, direction: 'right' }), { handled: true, index: 2 })
  assert.deepEqual(groupStep({ kind: 'row', index: 1, count: 3, direction: 'left' }), { handled: true, index: 0 })
  assert.deepEqual(groupStep({ kind: 'row', index: 2, count: 3, direction: 'right' }), { handled: true, index: -1 })
  assert.deepEqual(groupStep({ kind: 'row', index: 0, count: 3, direction: 'left' }), { handled: true, index: -1 })
})

test('横向一行：上下键交给跨容器逻辑', () => {
  assert.deepEqual(groupStep({ kind: 'row', index: 1, count: 3, direction: 'down' }), { handled: false, index: -1 })
  assert.deepEqual(groupStep({ kind: 'row', index: 1, count: 3, direction: 'up' }), { handled: false, index: -1 })
})

test('纵向一列：上下逐格移动，越界交给跨容器逻辑', () => {
  assert.deepEqual(groupStep({ kind: 'column', index: 0, count: 3, direction: 'down' }), { handled: true, index: 1 })
  assert.deepEqual(groupStep({ kind: 'column', index: 2, count: 3, direction: 'down' }), { handled: false, index: -1 })
  assert.deepEqual(groupStep({ kind: 'column', index: 0, count: 3, direction: 'up' }), { handled: false, index: -1 })
})

test('纵向一列：左右键交给跨容器逻辑', () => {
  assert.deepEqual(groupStep({ kind: 'column', index: 1, count: 3, direction: 'right' }), { handled: false, index: -1 })
})

test('网格：上下按列数跳行', () => {
  const base = { kind: 'grid', cols: 6, count: 24 }
  assert.deepEqual(groupStep({ ...base, index: 2, direction: 'down' }), { handled: true, index: 8 })
  assert.deepEqual(groupStep({ ...base, index: 8, direction: 'up' }), { handled: true, index: 2 })
})

test('网格：第一行向上、最后一行向下都交给跨容器逻辑', () => {
  const base = { kind: 'grid', cols: 6, count: 24 }
  assert.deepEqual(groupStep({ ...base, index: 3, direction: 'up' }), { handled: false, index: -1 })
  assert.deepEqual(groupStep({ ...base, index: 21, direction: 'down' }), { handled: false, index: -1 })
})

test('网格：左右逐格，列首列尾停住', () => {
  const base = { kind: 'grid', cols: 6, count: 24 }
  assert.deepEqual(groupStep({ ...base, index: 2, direction: 'right' }), { handled: true, index: 3 })
  assert.deepEqual(groupStep({ ...base, index: 0, direction: 'left' }), { handled: true, index: -1 })
  assert.deepEqual(groupStep({ ...base, index: 23, direction: 'right' }), { handled: true, index: -1 })
})

test('网格：最后一行不满时向下不跳到不存在的格子', () => {
  const base = { kind: 'grid', cols: 6, count: 20 }
  assert.deepEqual(groupStep({ ...base, index: 18, direction: 'down' }), { handled: false, index: -1 })
  assert.deepEqual(groupStep({ ...base, index: 13, direction: 'down' }), { handled: true, index: 19 })
})

test('越界索引与非正列数不产生非法结果', () => {
  assert.deepEqual(groupStep({ kind: 'grid', cols: 6, index: -1, count: 10, direction: 'down' }), { handled: false, index: -1 })
  assert.deepEqual(groupStep({ kind: 'grid', cols: 0, index: 0, count: 10, direction: 'down' }), { handled: true, index: 1 })
  assert.deepEqual(groupStep({ kind: 'row', index: 0, count: 0, direction: 'right' }), { handled: false, index: -1 })
})
