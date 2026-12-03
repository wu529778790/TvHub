// 线路获取、合并与试播编排：片源回来一条就合并一条，试完自动选最快的。
import { state, findWatch } from '../lib/store.js'
import { showToast } from '../lib/ui.js'
import { episodeNumber } from '../lib/text.js'
import { getJSON, detailPath } from '../lib/api.js'
import { mediaKind, lineScore, lineTest, lineTestRank, resumeStubIndex, shortSourceName } from '../lib/media.js'
import { warmHls } from '../lib/hls.js'
import { renderAltSources, refreshLineViews, updateOverlayLabel, playbackStarted } from './line-panel.js'
import { renderEpisodes, mappedEpisodeIndex, selectLine, playInitial, playEpisode, setMessage } from './player.js'
import { stopMediaTests, probeMedia } from './media-test.js'

const DETAIL_CONCURRENCY = 8

export { loadLines, loadMoreLines, testLines, pickAndPlayLine, resetLineTesting, seedResumeLine }

function loadLines(group, subset) {
  const session = state.lineToken
  const target = Math.min(group.sources.length, DETAIL_CONCURRENCY)
  const entries = (subset || group.sources)
    .slice(0, DETAIL_CONCURRENCY)
    .filter(entry => !state.requestedSources.has(entry.source.id))

  if (!entries.length) {
    finishLines(group, target)
    return
  }

  for (const entry of entries) {
    state.requestedSources.add(entry.source.id)
    state.linePending.add(entry.source.id)
  }
  renderAltSources(group)

  for (const entry of entries) {
    getJSON(detailPath(entry))
      .then(data => {
        if (session !== state.lineToken) return
        const fresh = []
        for (const line of data.lines || []) {
          if (!line || !Array.isArray(line.episodes) || !line.episodes.length) continue
          fresh.push({
            sourceId: entry.source.id,
            sourceName: entry.source.name,
            lineName: line.name || '线路',
            episodes: line.episodes,
            priority: entry.source.priority || 99
          })
        }
        removeLineFailure(entry.source.id)
        if (fresh.length) mergeLines(fresh)
        else pushLineFailure(entry, '没有可播放线路', 'no_line')
      })
      .catch(error => {
        if (session !== state.lineToken) return
        pushLineFailure(entry, (error && error.message) || '取不到播放地址', error && error.code)
      })
      .finally(() => {
        if (session !== state.lineToken) return
        state.linePending.delete(entry.source.id)
        renderAltSources(state.group)
        finishLines(state.group, Math.min(state.group.sources.length, DETAIL_CONCURRENCY))
      })
  }
}

function loadMoreLines(group) {
  if (!group) return
  // 已经有线路时只补满首屏的 8 个名额；一条都没取到时继续往后试，别让用户对着空列表等
  const budget = state.lines.length ? DETAIL_CONCURRENCY - state.requestedSources.size : DETAIL_CONCURRENCY
  if (budget <= 0) return
  const entries = group.sources
    .filter(entry => !state.requestedSources.has(entry.source.id))
    .slice(0, budget)
  if (entries.length) loadLines(group, entries)
}

function finishLines(group, target) {
  if (!group || state.linePending.size) return
  if (state.requestedSources.size < target) return
  if (state.lines.length) return

  const rest = group.sources.filter(entry => !state.requestedSources.has(entry.source.id))
  if (rest.length) {
    loadLines(group, rest)
    return
  }

  if (!state.detailSearchDone) {
    renderAltSources(group)
    return
  }

  setMessage('没有取到播放地址，返回换一部或稍后再试')
  state.playIntent = false
  updateOverlayLabel()
  renderAltSources(group)
}

function pushLineFailure(entry, message, code) {
  if (state.lineFailures.some(item => item.entry.source.id === entry.source.id)) return
  state.lineFailures.push({ entry, message, code: code || '' })
}

function removeLineFailure(sourceId) {
  const index = state.lineFailures.findIndex(item => item.entry.source.id === sourceId)
  if (index >= 0) state.lineFailures.splice(index, 1)
}

function lineDedupeKey(line) {
  return String((line.episodes[0] && line.episodes[0].url) || '') + '|' + line.episodes.length
}

function lineKey(line) {
  return line.sourceId + '|' + line.lineName + '|' + String((line.episodes[0] && line.episodes[0].url) || '')
}

function currentLineKey() {
  const line = state.lines[state.lineIndex]
  return line ? lineKey(line) : ''
}

function mergeLines(fresh) {
  let keepLine = state.lines[state.lineIndex]
  const firstLoad = state.lines.length === 0
  const seen = new Set(state.lines.map(lineDedupeKey))
  const added = []
  let changed = false
  let replacedActive = false

  for (const line of fresh) {
    const stubIndex = resumeStubIndex(state.lines, line)
    if (stubIndex >= 0) {
      const stub = state.lines[stubIndex]
      const full = { ...line, priority: line.priority ?? stub.priority }
      state.lines[stubIndex] = full
      seen.delete(lineDedupeKey(stub))
      seen.add(lineDedupeKey(full))
      if (stubIndex === state.lineIndex) {
        keepLine = full
        replacedActive = true
      }
      changed = true
      continue
    }
    const key = lineDedupeKey(line)
    if (seen.has(key)) continue
    seen.add(key)
    added.push(line)
  }
  if (!changed && !added.length) return

  state.lines = state.lines.concat(added).sort((a, b) => lineScore(b) - lineScore(a))

  const kept = keepLine ? state.lines.indexOf(keepLine) : -1
  if (kept >= 0) state.lineIndex = kept
  else if (state.lineIndex >= state.lines.length) state.lineIndex = 0

  if (firstLoad) {
    state.episodeIndex = 0
    if (!state.resumeApplied) {
      state.resumeApplied = true
      applyResumePoint()
    }
    const episodeSection = document.getElementById('episodeSection')
    if (episodeSection) episodeSection.hidden = false
  } else if (replacedActive && state.resumeRecord && !state.lineManual) {
    // 单集占位被完整线路替换后，按记录里的集数重新定位，别停在原来的第 1 格。
    state.resumeApplied = true
    applyResumePoint()
  }

  // 继续观看的那条线路可能比首个响应晚到，用户还没点播放时补一次定位
  if (!firstLoad && state.resumePending && !state.player.playing) applyResumePoint()

  renderEpisodes()
  updateOverlayLabel()
  renderAltSources(state.group)
  scheduleLineTests()

  // 线路已经确定是 m3u8 后，趁用户看图的时间把 hls.js 预热好，别让它挤进点击播放的关键路径
  if (added.some(line => mediaKind((line.episodes[0] && line.episodes[0].url) || '') === 'm3u8')) warmHls()

  if (state.playIntent && !state.player.playing && state.lines.length && !state.lineTesting) {
    playInitial({ auto: true })
  }
}

function applyResumePoint() {
  const record = findWatch(state.group)
  if (!record) {
    state.resumePending = false
    return
  }
  let lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId && line.lineName === record.lineName)
  if (lineIndex < 0) lineIndex = state.lines.findIndex(line => line.sourceId === record.sourceId)
  if (lineIndex < 0) {
    // 记录的那条线路可能还没返回，等它到了再定位，别让用户从头开始
    state.resumePending = true
    return
  }

  const episodes = state.lines[lineIndex].episodes
  const number = episodeNumber(record.episodeName)
  let episodeIndex = number != null ? episodes.findIndex(episode => episodeNumber(episode.name) === number) : -1
  if (episodeIndex < 0) episodeIndex = episodes.findIndex(episode => episode.name === record.episodeName)
  if (episodeIndex < 0) episodeIndex = Math.min(record.episodeIndex || 0, episodes.length - 1)

  state.resumePending = false
  state.lineIndex = lineIndex
  state.episodeIndex = Math.max(0, episodeIndex)
}

// 继续观看先用上次那条线路占住位置，避免去等全源结果；失败时再让后续线路接管。
function seedResumeLine(meta) {
  const record = state.resumeRecord || findWatch(state.group)
  const sourceId = meta.sourceId || (record && record.sourceId)
  const url = meta.episodeUrl || (record && record.episodeUrl)
  if (!state.group || !sourceId || !url) return -1

  const lineName = meta.lineName || (record && record.lineName) || '上次线路'
  const episodeName = meta.episodeName || (record && record.episodeName) || '正片'
  const sourceName = meta.sourceName || (record && record.sourceName) || '上次片源'
  mergeLines([{
    sourceId,
    sourceName,
    lineName,
    episodes: [{ name: episodeName, url }],
    priority: 0,
    stub: true
  }])

  const index = state.lines.findIndex(line => line.sourceId === sourceId && line.lineName === lineName)
  if (index >= 0) state.lineIndex = index
  return index
}

let testTimer = null

// 线路陆续回来时先让详情请求和 hls.js 下载占住连接，试播晚半秒再统一排队
function scheduleLineTests(delay = 500) {
  clearTimeout(testTimer)
  testTimer = setTimeout(() => {
    testTimer = null
    testLines()
  }, delay)
}

async function testLines() {
  stopMediaTests()
  const token = state.testToken
  const seen = new Set()
  const usedSources = new Set()
  // 当前选中的线路可能因为排序落在第 8 条之后，但它最需要先试出结果
  const candidates = state.lines.slice(0, DETAIL_CONCURRENCY)
  const active = state.lines[state.lineIndex]
  if (active) candidates.unshift(active)

  const targets = []
  for (const line of candidates) {
    const url = line.episodes[0] && line.episodes[0].url
    if (!url || seen.has(url)) continue
    seen.add(url)
    // 网页线路交给 iframe，本地试不了
    if (mediaKind(url) === 'frame') continue
    if (Object.prototype.hasOwnProperty.call(state.tests, url)) continue
    if (state.testing.has(url)) continue
    // 同一个片源先试一条就够，别让爱蛋的 6 条线路占满名额，漏掉别的片源
    if (line !== active && usedSources.has(line.sourceId)) continue
    usedSources.add(line.sourceId)
    targets.push({ line, url, sourceId: line.sourceId })
    if (targets.length >= DETAIL_CONCURRENCY) break
  }
  if (!targets.length) {
    state.lineTesting = false
    sortLinesByTest()
    refreshLineViews()
    settleBestLine()
    return
  }

  state.lineTesting = true
  for (const target of targets) state.testing.add(target.url)
  refreshLineViews()

  // 一次只试 2 条，别把带宽和播放抢光
  const queue = targets.slice()
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length) {
      if (token !== state.testToken) return
      const target = queue.shift()
      await runLineTest(target, token)
      if (token !== state.testToken) return
      state.testing.delete(target.url)
      state.testedCount += 1
      refreshLineViews()
      // 试出第一条能播的就先起播，别让用户对着 8 条线路的 10 秒试播干等
      if ((state.autoPlayOnTest || state.playIntent) && !state.player.playing) {
        // 有观看记录时先等记录里的线路到位，不能让别的源抢播后丢掉集数和进度
        if (state.resumePending) return
        if (state.resumeRecord) {
          playInitial({ auto: true })
          return
        }
        const first = state.lines.findIndex(line => {
          const test = lineTest(line)
          return !!test && test.ok
        })
        if (first >= 0) {
          state.autoPlayOnTest = false
          state.playIntent = false
          playEpisode(first, mappedEpisodeIndex(first), { auto: true, scroll: true })
          return
        }
      }
    }
  }))
  if (token !== state.testToken) {
    state.lineTesting = false
    refreshLineViews()
    return
  }

  state.lineTesting = false
  sortLinesByTest()
  refreshLineViews()
  settleBestLine()
}

async function runLineTest(target, token) {
  const started = performance.now()
  try {
    const result = await probeMedia(target.url, token, target.sourceId)
    if (token !== state.testToken) return
    state.tests[target.url] = {
      ok: true,
      ms: Math.max(1, Math.round(result.ms || performance.now() - started)),
      height: Number(result.height) || 0,
      at: Date.now()
    }
  } catch (error) {
    if (token !== state.testToken) return
    state.tests[target.url] = {
      ok: false,
      ms: Math.round(performance.now() - started),
      height: 0,
      reason: (error && error.message) || '无法播放',
      at: Date.now()
    }
  }
}

function sortLinesByTest() {
  if (!state.lines.length || playbackStarted()) return
  if (!Object.keys(state.tests).length) return
  const activeKey = currentLineKey()
  const positions = new Map(state.lines.map((line, index) => [lineKey(line), index]))
  state.lines.sort((a, b) => {
    const delta = lineTestRank(b) - lineTestRank(a)
    if (delta) return delta
    const heightDelta = (lineTest(b)?.height || 0) - (lineTest(a)?.height || 0)
    if (heightDelta) return heightDelta
    return (positions.get(lineKey(a)) || 0) - (positions.get(lineKey(b)) || 0)
  })
  const active = activeKey ? state.lines.findIndex(line => lineKey(line) === activeKey) : -1
  state.lineIndex = active >= 0 ? active : 0
  renderEpisodes()
  updateOverlayLabel()
}

// 试播结果回来后，把默认线路换成真正能播的那条。
// 已经出画面就不动；还在转圈时允许换一次，免得用户对着死线路干等。
function settleBestLine() {
  if (state.lineManual || state.resumePending) return

  // 从列表点进来的，或者用户已经点了播放但还在等试播：这一批结束后直接起播最快的那条
  if ((state.autoPlayOnTest || state.playIntent) && !state.player.playing) {
    const best = state.lines.findIndex(line => {
      const test = lineTest(line)
      return !!test && test.ok
    })
    if (best >= 0) {
      state.autoPlayOnTest = false
      state.playIntent = false
      if (state.resumeRecord) playInitial({ auto: true })
      else playEpisode(best, mappedEpisodeIndex(best), { auto: true, scroll: true })
      return
    }

    // 全是网页线路、没有可试播的直链：直接播第一条
    const frameIndex = state.lines.findIndex(line => mediaKind((line.episodes[0] && line.episodes[0].url) || '') === 'frame')
    if (frameIndex >= 0) {
      state.autoPlayOnTest = false
      state.playIntent = false
      if (state.resumeRecord) playInitial({ auto: true })
      else playEpisode(frameIndex, mappedEpisodeIndex(frameIndex), { auto: true, scroll: true })
      return
    }

    // 一条都没通过试播：不要自动播死线路，把决定权交回用户
    state.autoPlayOnTest = false
    state.playIntent = false
    updateOverlayLabel()
    setMessage('线路都没通过试播，换一条线路或换个片源试试')
    return
  }

  // 打开时就有观看记录的，尊重上次看的那条线路，不要自作主张换掉
  if (state.resumeRecord) return

  const frame = document.getElementById('mediaFrame')
  if (state.player.kind === 'frame' && frame && !frame.hidden) return
  if (playbackStarted()) return

  const best = state.lines.findIndex(line => {
    const test = lineTest(line)
    return !!test && test.ok
  })
  if (best < 0 || best === state.lineIndex) return

  const bestTest = lineTest(state.lines[best])
  const currentTest = lineTest(state.lines[state.lineIndex])
  if (currentTest && currentTest.ok && currentTest.ms <= bestTest.ms + 300) return

  if (state.player.playing) {
    const next = state.lines[best]
    playEpisode(best, Math.min(state.episodeIndex, next.episodes.length - 1), { keepTried: true })
    showToast(`已切到可播放的线路：${shortSourceName(next.sourceName)} · ${bestTest.ms}ms`)
    return
  }
  selectLine(best)
}

function pickAndPlayLine(index) {
  if (!state.lines[index]) return
  clearTimeout(testTimer)
  testTimer = null
  state.linePicked = true
  state.lineManual = true
  stopMediaTests()
  playEpisode(index, mappedEpisodeIndex(index), { scroll: true })
}

// 换片/重测前先停掉后台试播和排队中的定时器，避免旧片源的试播结果写回新片。
function resetLineTesting() {
  stopMediaTests()
  clearTimeout(testTimer)
  testTimer = null
  state.lineTesting = false
  state.testedCount = 0
}
