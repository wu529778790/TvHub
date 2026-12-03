import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../src/index.js'
import { jsonResponse, stubFetch, makeCtx, makeRequest, installCache, removeCache } from './helpers.mjs'

async function run(path, env = {}) {
  const ctx = makeCtx()
  const response = await worker.fetch(makeRequest(path), env, ctx)
  const copy = response.clone()
  const type = String(response.headers.get('Content-Type') || '')
  const body = type.includes('application/json') ? await response.json() : null
  return { response: copy, body, ctx }
}

test('搜索：归一化字段、去重、清洗标题', async t => {
  const stub = stubFetch(() => jsonResponse({
    total: 3,
    list: [
      {
        vod_id: 1,
        vod_name: ' 沙丘2 (2024) ',
        vod_pic: 'https://img.example.com/a.jpg',
        vod_year: '2024',
        vod_area: '美国',
        type_name: '科幻',
        vod_remarks: 'HD',
        vod_play_from: 'wjm3u8',
        vod_play_url: '第01集$https://cdn.example.com/1.m3u8#第02集$https://cdn.example.com/2.m3u8'
      },
      { vod_id: 1, vod_name: '重复条目' },
      { vod_id: 2, vod_name: '沙丘$另一个名字', vod_year: '2021' },
      { vod_id: 3, vod_name: '' }
    ]
  }))
  t.after(() => stub.restore())

  const { response, body } = await run('/api/search?source=bfzy&wd=沙丘')
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.items.length, 2)
  assert.equal(body.items[0].name, '沙丘2 (2024)')
  assert.equal(body.items[0].year, '2024')
  assert.equal(body.items[0].episodes, 2)
  assert.equal(body.items[0].lines, 1)
  assert.equal(body.items[1].name, '沙丘')
  assert.equal(body.items[1].year, '2021')
})

test('搜索：首轮无结果时用主标题重试一次', async t => {
  const seen = []
  const stub = stubFetch(url => {
    const wd = new URL(url).searchParams.get('wd')
    seen.push(wd)
    if (wd === '庆余年') {
      return jsonResponse({ list: [{ vod_id: 9, vod_name: '庆余年', vod_year: '2019' }] })
    }
    return jsonResponse({ list: [] })
  })
  t.after(() => stub.restore())

  const { body } = await run('/api/search?source=bfzy&wd=' + encodeURIComponent('庆余年 第二季 (2024)'))
  assert.deepEqual(seen, ['庆余年 第二季 (2024)', '庆余年'])
  assert.equal(body.fallbackQuery, '庆余年')
  assert.equal(body.items.length, 1)
})

test('详情：按 $$$ 与 # 解析线路和选集', async t => {
  const stub = stubFetch(() => jsonResponse({
    list: [{
      vod_id: 7,
      vod_name: '测试片',
      vod_play_from: 'wjm3u8$$$1080zyk',
      vod_play_url: '第01集$https://cdn.example.com/1/index.m3u8#第02集$https://cdn.example.com/2/index.m3u8$$$第01集$//cdn.example.com/a.m3u8#坏$ftp://x/y'
    }]
  }))
  t.after(() => stub.restore())

  const { body } = await run('/api/detail?source=bfzy&id=7')
  assert.equal(body.item.name, '测试片')
  assert.equal(body.lines.length, 2)
  assert.equal(body.lines[0].name, 'wjm3u8')
  assert.equal(body.lines[0].episodes.length, 2)
  assert.equal(body.lines[1].name, '1080zyk')
  assert.equal(body.lines[1].episodes.length, 1)
  assert.equal(body.lines[1].episodes[0].url, 'https://cdn.example.com/a.m3u8')
})

test('m3u8：相对地址补全，子清单继续走代理，分片直连', async t => {
  const stub = stubFetch(() => new Response([
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    '#EXT-X-MEDIA:TYPE=AUDIO,URI="audio/index.m3u8"',
    '#EXTINF:5,',
    'seg1.ts',
    '#EXTINF:5,',
    'https://cdn.example.com/sub/index.m3u8?token=1'
  ].join('\n'), { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }))
  t.after(() => stub.restore())

  const { response, body } = await run('/api/m3u8?u=' + encodeURIComponent('https://cdn.example.com/vod/index.m3u8') + '&r=bfzy')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Content-Type'), /mpegurl/)
  const text = await response.text()
  assert.match(text, /URI="https:\/\/cdn\.example\.com\/vod\/key\.bin"/)
  assert.match(text, /URI="\/api\/m3u8\?u=https%3A%2F%2Fcdn\.example\.com%2Fvod%2Faudio%2Findex\.m3u8&r=bfzy"/)
  assert.match(text, /https:\/\/cdn\.example\.com\/vod\/seg1\.ts/)
  assert.match(text, /\/api\/m3u8\?u=https%3A%2F%2Fcdn\.example\.com%2Fsub%2Findex\.m3u8%3Ftoken%3D1&r=bfzy/)
})

test('m3u8：非清单内容直接 415', async t => {
  const stub = stubFetch(() => new Response('<html>not a playlist</html>'))
  t.after(() => stub.restore())
  const { response, body } = await run('/api/m3u8?u=' + encodeURIComponent('https://cdn.example.com/x.m3u8'))
  assert.equal(response.status, 415)
  assert.equal(body.code, 'not_playlist')
})

test('SSRF：内网/回环地址一律拒绝', async t => {
  const stub = stubFetch(() => jsonResponse({ list: [] }))
  t.after(() => stub.restore())

  const cases = [
    '/api/probe?u=' + encodeURIComponent('http://127.0.0.1/a.mp4'),
    '/api/probe?u=' + encodeURIComponent('http://10.0.0.8/a.mp4'),
    '/api/img?u=' + encodeURIComponent('http://192.168.1.2/x.png'),
    '/api/m3u8?u=' + encodeURIComponent('http://169.254.169.254/latest.m3u8')
  ]
  for (const path of cases) {
    const { response } = await run(path)
    assert.equal(response.status, 400, path)
  }

  const custom = await run('/api/search?url=' + encodeURIComponent('http://127.0.0.1/api.php') + '&wd=x')
  assert.equal(custom.response.status, 403)
  assert.equal(stub.calls.length, 0)
})

test('自定义片源：ALLOWED_SOURCE_HOSTS 白名单', async t => {
  const stub = stubFetch(() => jsonResponse({ list: [{ vod_id: 1, vod_name: '片' }] }))
  t.after(() => stub.restore())

  const blocked = await run('/api/search?url=' + encodeURIComponent('https://other.example/api.php') + '&wd=x', {
    ALLOWED_SOURCE_HOSTS: 'allowed.example'
  })
  assert.equal(blocked.response.status, 403)

  const allowed = await run('/api/search?url=' + encodeURIComponent('https://allowed.example/api.php') + '&wd=x', {
    ALLOWED_SOURCE_HOSTS: 'allowed.example'
  })
  assert.equal(allowed.response.status, 200)
  assert.equal(allowed.body.items.length, 1)
})

test('自定义片源：不配环境变量时不限制域名', async t => {
  const stub = stubFetch(() => jsonResponse({ list: [{ vod_id: 1, vod_name: '片' }] }))
  t.after(() => stub.restore())

  const { response, body } = await run('/api/search?url=' + encodeURIComponent('https://other.example/api.php') + '&wd=x')
  assert.equal(response.status, 200)
  assert.equal(body.items.length, 1)
})

test('自定义片源：ALLOWED_SOURCE_HOSTS 设为 * 关闭限制', async t => {
  const stub = stubFetch(() => jsonResponse({ list: [{ vod_id: 1, vod_name: '片' }] }))
  t.after(() => stub.restore())

  const { response } = await run('/api/search?url=' + encodeURIComponent('https://any.example/api.php') + '&wd=x', {
    ALLOWED_SOURCE_HOSTS: '*'
  })
  assert.equal(response.status, 200)
})

test('图片代理：只放行位图并带安全头，SVG 返回 415', async t => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  const stub = stubFetch(url => {
    if (url.endsWith('.svg')) return new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } })
    return new Response(png, { headers: { 'Content-Type': 'image/png' } })
  })
  t.after(() => stub.restore())

  const { response } = await run('/api/img?u=' + encodeURIComponent('https://img.example.com/a.png'))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Content-Type'), 'image/png')
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.match(response.headers.get('Content-Security-Policy'), /sandbox/)

  const svg = await run('/api/img?u=' + encodeURIComponent('https://img.example.com/a.svg'))
  assert.equal(svg.response.status, 415)
})

test('TVBox 订阅：未配置 403，口令错误 401，正确返回启用片源', async () => {
  const off = await run('/api/tvbox/config')
  assert.equal(off.response.status, 403)

  const wrong = await run('/api/tvbox/config?pwd=nope', { TVBOX_PASSWORD: 'secret' })
  assert.equal(wrong.response.status, 401)

  const ok = await run('/api/tvbox/config?pwd=secret', { TVBOX_PASSWORD: 'secret' })
  assert.equal(ok.response.status, 200)
  assert.ok(ok.body.sites.length > 0)
  assert.ok(ok.body.sites.every(site => site.api))
})

test('并发同 key 搜索只回源一次', async t => {
  let calls = 0
  const stub = stubFetch(async () => {
    calls += 1
    await new Promise(resolve => setTimeout(resolve, 5))
    return jsonResponse({ list: [{ vod_id: 1, vod_name: '片' }] })
  })
  t.after(() => stub.restore())

  const path = '/api/search?source=bfzy&wd=' + encodeURIComponent('并发')
  const [a, b] = await Promise.all([run(path), run(path)])
  assert.equal(calls, 1)
  assert.equal(a.body.items.length, 1)
  assert.equal(b.body.items.length, 1)
})

test('空结果写短缓存，命中后不再回源', async t => {
  removeCache()
  const store = installCache()
  t.after(() => removeCache())

  let calls = 0
  const stub = stubFetch(() => {
    calls += 1
    return jsonResponse({ list: [] })
  })
  t.after(() => stub.restore())

  const path = '/api/search?source=bfzy&wd=' + encodeURIComponent('冷门关键词')
  const first = await run(path)
  await first.ctx.flush()
  assert.equal(calls, 1)

  const keys = [...store.keys()]
  assert.equal(keys.length, 1)
  const cached = store.get(keys[0])
  assert.match(cached.headers.get('Cache-Control'), /max-age=120/)

  const second = await run(path)
  assert.equal(calls, 1)
  assert.equal(second.body.cached, true)
})

test('片库：按叶子类目取片并过滤分类/成人内容', async t => {
  const calls = []
  const stub = stubFetch(url => {
    const parsed = new URL(url)
    calls.push(parsed)
    if (parsed.searchParams.get('ac') === 'list') {
      return jsonResponse({
        class: [
          { type_id: 20, type_name: '电影片' },
          { type_id: 6, type_name: '动作片' },
          { type_id: 31, type_name: '国产剧' }
        ]
      })
    }
    return jsonResponse({
      pagecount: 3,
      list: [
        {
          vod_id: 1,
          vod_name: '动作片甲',
          type_name: '动作片',
          vod_year: '2026',
          vod_pic: 'https://img.example.com/1.jpg',
          vod_remarks: 'HD',
          vod_play_url: '正片$https://cdn.example.com/1.m3u8'
        },
        { vod_id: 1, vod_name: '动作片甲（重复）', type_name: '动作片' },
        { vod_id: 2, vod_name: '伦理片乙', type_name: '伦理片' },
        { vod_id: 3, vod_name: '短剧丙', type_name: '短剧' }
      ]
    })
  })
  t.after(() => stub.restore())

  const { response, body } = await run('/api/browse?source=bfzy&cat=movie&page=1')
  assert.equal(response.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.category, 'movie')
  assert.equal(body.via, 'class')
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].name, '动作片甲')
  assert.equal(body.items[0].episodes, 1)
  assert.equal(body.hasMore, true)

  // 顶层类目「电影片」不查，只查叶子类目；两个类目各请求一次
  assert.ok(!calls.some(call => call.searchParams.get('t') === '20'))
  assert.deepEqual(
    calls.filter(call => call.searchParams.get('ac') === 'videolist').map(call => call.searchParams.get('t')).sort(),
    ['6']
  )
})

test('片库：没有可用类目时退回最新列表过滤', async t => {
  const stub = stubFetch(url => {
    const parsed = new URL(url)
    if (parsed.searchParams.get('ac') === 'list') return jsonResponse({ class: [] })
    assert.equal(parsed.searchParams.get('pg'), '2')
    return jsonResponse({
      pagecount: 2,
      list: [
        { vod_id: 11, vod_name: '电影甲', type_name: '科幻片', vod_year: '2025' },
        { vod_id: 12, vod_name: '剧集乙', type_name: '国产剧', vod_year: '2024' }
      ]
    })
  })
  t.after(() => stub.restore())

  const { body } = await run('/api/browse?source=bfzy&cat=movie&page=2')
  assert.equal(body.via, 'latest')
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].name, '电影甲')
  assert.equal(body.hasMore, false)
})

test('片库：未知分类返回 400', async () => {
  const { response, body } = await run('/api/browse?source=bfzy&cat=xxx')
  assert.equal(response.status, 400)
  assert.equal(body.code, 'bad_category')
})

test('片库：空类目自动换下一批叶子类目', async t => {
  const stub = stubFetch(url => {
    const parsed = new URL(url)
    if (parsed.searchParams.get('ac') === 'list') {
      return jsonResponse({
        class: [
          { type_id: 24, type_name: '短剧' },
          { type_id: 60, type_name: '漫剧' }
        ]
      })
    }
    if (parsed.searchParams.get('t') === '24') return jsonResponse({ list: [] })
    return jsonResponse({
      pagecount: 2,
      list: [
        { vod_id: 21, vod_name: '漫剧甲', type_name: '漫剧', vod_year: '2026' }
      ]
    })
  })
  t.after(() => stub.restore())

  const { body } = await run('/api/browse?source=mg&cat=short&page=1')
  assert.equal(body.via, 'class')
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].name, '漫剧甲')
})

test('discover：TMDB 榜单带横版 backdrop', async t => {
  const stub = stubFetch(() => jsonResponse({
    page: 1,
    total_results: 3,
    total_pages: 1,
    results: [1, 2, 3].map(id => ({
      id,
      name: '热剧' + id,
      first_air_date: '2026-01-0' + id,
      vote_average: 8.5,
      poster_path: '/p' + id + '.jpg',
      backdrop_path: '/b' + id + '.jpg'
    }))
  }))
  t.after(() => stub.restore())

  const { body } = await run('/api/discover', { TMDB_API_KEY: 'test-key' })
  assert.equal(body.provider, 'tmdb')
  assert.equal(body.sections.length, 4)
  assert.equal(body.sections[0].items[0].backdrop, 'https://image.tmdb.org/t/p/w1280/b1.jpg')
  assert.equal(body.sections[0].items[0].cover, 'https://image.tmdb.org/t/p/w342/p1.jpg')
})
