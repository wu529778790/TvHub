package com.shenzjd.tvhub

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.Util
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.Locale

/**
 * 电视原生播放页：整屏就是视频，遥控器操作走电视习惯。
 *
 * - 方向键：隐藏控制栏时左右快进/快退，上下唤出控制栏；显示时在按钮间移动
 * - OK：隐藏时唤出控制栏，显示时激活按钮；返回：先收起控制栏，再退出
 * - 控制栏：进度、播放/暂停、上一集/下一集、选集、线路、画面比例（放大/裁剪）、倍速、收藏
 *
 * 线路与选集数据随起播一起下发，换集/换线都在本页完成。电视壳里没有详情页，
 * 点卡片直接到这里，所以详情页原有的操作（选集、换线、收藏）都要在这一页找得到。
 */
class PlayerActivity : Activity() {

    private data class Episode(val name: String, val url: String)

    /** note 是网页试播出来的结论（耗时/清晰度/失败原因），线路面板里跟在线路名后面。 */
    private data class Line(val name: String, val sourceName: String, val note: String, val episodes: List<Episode>)

    private enum class Panel { NONE, EPISODES, LINES, ASPECT }

    private var playerView: PlayerView? = null
    private var root: FrameLayout? = null
    private var exo: ExoPlayer? = null

    private var osd: View? = null
    private var titleView: TextView? = null
    private var subtitleView: TextView? = null
    private var seekBar: SeekBar? = null
    private var timeView: TextView? = null
    private var playButton: TextView? = null
    private var speedButton: TextView? = null
    private var panelHost: FrameLayout? = null
    private var infoView: TextView? = null
    private var favoriteButton: TextView? = null

    private var lines: List<Line> = emptyList()
    private var lineIndex = 0
    private var episodeIndex = 0
    private var mediaTitle = ""
    private var mediaUrl = ""
    private var mediaSession = ""
    private var userAgent = ""
    private var playbackSpeed = 1f
    private var resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    // 收藏记录存在网页的 localStorage 里，壳只保存这次播放期间按钮该显示什么
    private var favorite = false

    private var osdVisible = false
    private var panel = Panel.NONE
    private var seeking = false
    private var announcedReady = false
    private var closed = false
    // 起播数据在进程里的编号（见 PlayPayloads），播放页销毁时按它清掉
    private var payloadToken = ""

    private val ticker = Handler(Looper.getMainLooper())

    private var longPressSeek = false
    private var seekKeyActive = false
    private var longSeekDirection = 0
    private val longSeek = Runnable {
        if (!seekKeyActive || longSeekDirection == 0) return@Runnable
        longPressSeek = true
        seekBy(if (longSeekDirection < 0) -LONG_SEEK_MS else LONG_SEEK_MS)
        longSeekDirection = 0
    }
    private val hideOsdTask = Runnable { hideOsd() }

    private val tick = object : Runnable {
        override fun run() {
            if (closed) return
            emit("time")
            updateOsdProgress()
            if (infoView?.isShown == true) updateInfo()
            ticker.postDelayed(this, APPEAR_TICK_MS)
        }
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_READY -> {
                    updateOsdProgress()
                    if (!announcedReady) {
                        announcedReady = true
                        emit("ready")
                        startTicker()
                        // 起播先把控制栏亮几秒，让用户知道片名、线路和进度的落点
                        if (!osdVisible && panel == Panel.NONE) showOsd(true)
                    }
                }
                Player.STATE_ENDED -> handleEnded()
                else -> Unit
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            playButton?.text = if (isPlaying) "暂停" else "播放"
            updateOsdProgress()
        }

        override fun onPlayerError(error: PlaybackException) {
            val detail = error.cause?.message ?: error.message ?: ""
            emit("error", "${error.errorCodeName} ${detail}".trim())
            close(false)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = this
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val view = PlayerView(this)
        view.useController = false
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
        view.setKeepContentOnPlayerReset(true)
        view.resizeMode = resizeMode
        view.setBackgroundColor(Color.BLACK)
        view.setShutterBackgroundColor(Color.BLACK)
        playerView = view

        val container = FrameLayout(this)
        container.setBackgroundColor(Color.BLACK)
        container.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        container.addView(buildOsd())
        container.addView(buildInfo())
        root = container
        setContentView(container)

        payloadToken = intent?.getStringExtra(EXTRA_PAYLOAD).orEmpty()
        val payload = PlayPayloads.peek(payloadToken)
        if (payload == null) {
            // 进程被系统回收后又恢复：线路表已经不在了，没有可播的东西
            Log.i(TAG, "起播数据不在了，关闭播放页")
            finish()
            return
        }
        open(payload)
    }

    /** 换片复用同一个播放页，避免黑屏闪一下。 */
    fun open(payload: JSONObject) {
        lines = parseLines(payload.optJSONArray("lines"))
        val url = payload.optString("url")
        if (lines.isEmpty() && url.isNotBlank()) {
            lines = listOf(
                Line(
                    payload.optString("lineName").ifBlank { "线路" },
                    "",
                    "",
                    listOf(Episode(payload.optString("episodeName").ifBlank { "正片" }, url))
                )
            )
        }
        if (lines.isEmpty()) return

        mediaTitle = payload.optString("name").ifBlank { payload.optString("title") }
        mediaSession = payload.optString("session")
        userAgent = payload.optString("userAgent").ifBlank { Util.getUserAgent(this, "TvHub") }
        favorite = payload.optBoolean("favorite", false)
        favoriteButton?.text = favoriteLabel()
        lineIndex = payload.optInt("lineIndex", 0).coerceIn(0, lines.lastIndex)
        episodeIndex = payload.optInt("episodeIndex", 0).coerceIn(0, lines[lineIndex].episodes.lastIndex)

        // 起播地址以 payload 为准：网页已经算好续播点，这里只负责打开对应集合
        val named = findEpisode(url)
        if (named != null) {
            lineIndex = named.first
            episodeIndex = named.second
        }

        closed = false
        longPressSeek = false
        seekKeyActive = false
        closePanel()
        hideOsd(true)
        infoView?.visibility = View.GONE
        ensurePlayer()
        startEpisode(lineIndex, episodeIndex, (payload.optDouble("startTime", 0.0) * 1000.0).toLong(), false)
    }

    private fun parseLines(array: JSONArray?): List<Line> {
        if (array == null) return emptyList()
        val list = ArrayList<Line>()
        for (index in 0 until array.length()) {
            val row = array.optJSONObject(index) ?: continue
            val episodes = ArrayList<Episode>()
            val items = row.optJSONArray("episodes")
            if (items != null) {
                for (position in 0 until items.length()) {
                    val item = items.optJSONObject(position) ?: continue
                    val url = item.optString("url")
                    if (url.isBlank()) continue
                    episodes.add(Episode(item.optString("name").ifBlank { "第${position + 1}集" }, url))
                }
            }
            if (episodes.isEmpty()) continue
            list.add(
                Line(
                    row.optString("name").ifBlank { "线路${list.size + 1}" },
                    row.optString("sourceName"),
                    row.optString("note"),
                    episodes
                )
            )
        }
        return list
    }

    private fun findEpisode(url: String): Pair<Int, Int>? {
        if (url.isBlank()) return null
        lines.forEachIndexed { line, item ->
            val episode = item.episodes.indexOfFirst { it.url == url }
            if (episode >= 0) return line to episode
        }
        return null
    }

    private fun ensurePlayer() {
        if (exo != null) return

        // 每条线路的域名不同，Referer 按实际请求地址现算，换线也能带上正确来源
        val baseFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(userAgent)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setAllowCrossProtocolRedirects(true)
        val dataSource = ResolvingDataSource.Factory(
            baseFactory,
            object : ResolvingDataSource.Resolver {
                override fun resolveDataSpec(dataSpec: DataSpec): DataSpec {
                    val referer = originOf(dataSpec.uri.toString())
                    return if (referer.isEmpty()) dataSpec else dataSpec.withAdditionalHeaders(mapOf("Referer" to referer))
                }
            }
        )

        // 电视盒子换缓冲时容易顿一下：起播缓冲 2.5s，回缓冲 5s，最多吃 60s
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 2_500, 5_000)
            .build()

        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSource))
            .setLoadControl(loadControl)
            .setSeekBackIncrementMs(SEEK_MS)
            .setSeekForwardIncrementMs(SEEK_MS)
            .build()
        player.setWakeMode(C.WAKE_MODE_NETWORK)
        player.setHandleAudioBecomingNoisy(true)
        player.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build(),
            true
        )
        player.addListener(listener)
        player.setPlaybackSpeed(playbackSpeed)
        exo = player
        playerView?.player = player
        playerView?.requestFocus()
    }

    private fun startEpisode(line: Int, episode: Int, startMs: Long, announce: Boolean) {
        val target = lines.getOrNull(line) ?: return
        val item = target.episodes.getOrNull(episode) ?: return
        val player = exo ?: return

        lineIndex = line
        episodeIndex = episode
        mediaUrl = item.url
        announcedReady = false

        val mediaItem = MediaItem.Builder()
            .setUri(item.url)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(displayTitle()).build())
            .build()
        player.setMediaItem(mediaItem, startMs.coerceAtLeast(0L))
        player.prepare()
        player.playWhenReady = true

        updateOsdHeader()
        updateOsdProgress()
        if (announce) emit("switch")
    }

    private fun togglePlayback() {
        val player = exo ?: return
        if (player.isPlaying) {
            player.pause()
        } else {
            if (player.playbackState == Player.STATE_ENDED) {
                player.seekTo(0)
            }
            player.play()
        }
    }

    private fun seekBy(deltaMs: Long) {
        val player = exo ?: return
        val duration = player.duration
        val target = player.currentPosition + deltaMs
        player.seekTo(
            if (duration == C.TIME_UNSET || duration <= 0) target.coerceAtLeast(0)
            else target.coerceIn(0, duration)
        )
        updateOsdProgress()
    }

    private fun handleEnded() {
        emit("ended")
        val line = lines.getOrNull(lineIndex)
        if (line != null && episodeIndex + 1 < line.episodes.size) {
            startEpisode(lineIndex, episodeIndex + 1, 0, true)
            return
        }
        // 最后一集：停在结尾，把控制栏亮出来，用户可以直接选集重播或返回
        updateOsdProgress()
        showOsd(true)
    }

    private fun nextEpisode() {
        val line = lines.getOrNull(lineIndex) ?: return
        if (episodeIndex + 1 >= line.episodes.size) return
        startEpisode(lineIndex, episodeIndex + 1, 0, true)
    }

    private fun prevEpisode() {
        if (episodeIndex <= 0) return
        startEpisode(lineIndex, episodeIndex - 1, 0, true)
    }

    private fun switchLine(target: Int) {
        val next = lines.getOrNull(target) ?: return
        if (next.episodes.isEmpty()) return
        val currentName = currentEpisode()?.name.orEmpty()
        val mapped = mapEpisode(next, currentName)
        startEpisode(target, mapped, 0, true)
    }

    // 换线时按集数对齐：新线路里有同一集就放到同一集，没有就按原位置兜底
    private fun mapEpisode(line: Line, currentName: String): Int {
        val number = episodeNumber(currentName)
        if (number != null) {
            val index = line.episodes.indexOfFirst { episodeNumber(it.name) == number }
            if (index >= 0) return index
        }
        return episodeIndex.coerceIn(0, line.episodes.lastIndex)
    }

    private fun currentEpisode(): Episode? = lines.getOrNull(lineIndex)?.episodes?.getOrNull(episodeIndex)

    private fun currentLine(): Line? = lines.getOrNull(lineIndex)

    private fun displayTitle(): String {
        val episode = currentEpisode()?.name.orEmpty()
        return if (mediaTitle.isBlank()) episode else listOf(mediaTitle, episode).filter { it.isNotBlank() }.joinToString(" · ")
    }

    /* ---------------- 控制栏 ---------------- */

    private fun buildOsd(): View {
        val layer = FrameLayout(this)
        layer.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        layer.visibility = View.GONE
        osd = layer

        // 顶部标题
        val top = LinearLayout(this)
        top.orientation = LinearLayout.VERTICAL
        top.setPadding(dp(56), dp(32), dp(56), dp(40))
        top.background = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(Color.argb(200, 0, 0, 0), Color.TRANSPARENT)
        )

        val title = TextView(this)
        title.setTextColor(Color.WHITE)
        title.textSize = 22f
        title.maxLines = 1
        top.addView(title)
        titleView = title

        val subtitle = TextView(this)
        subtitle.setTextColor(Color.parseColor("#b8c2d4"))
        subtitle.textSize = 13f
        subtitle.setPadding(0, dp(6), 0, 0)
        top.addView(subtitle)
        subtitleView = subtitle

        layer.addView(
            top,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        )

        // 底部控制栏
        val bottom = LinearLayout(this)
        bottom.orientation = LinearLayout.VERTICAL
        bottom.setPadding(dp(56), dp(28), dp(56), dp(30))
        bottom.background = GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            intArrayOf(Color.argb(215, 0, 0, 0), Color.TRANSPARENT)
        )

        val progressRow = LinearLayout(this)
        progressRow.orientation = LinearLayout.HORIZONTAL
        progressRow.gravity = Gravity.CENTER_VERTICAL

        val time = TextView(this)
        time.setTextColor(Color.parseColor("#e6edf7"))
        time.textSize = 12f
        time.text = "--:-- / --:--"
        time.minWidth = dp(110)
        progressRow.addView(time)
        timeView = time

        val bar = SeekBar(this)
        bar.isFocusable = true
        bar.max = 1000
        bar.keyProgressIncrement = 4
        bar.progressTintList = ColorStateList.valueOf(ACCENT)
        bar.thumbTintList = ColorStateList.valueOf(ACCENT)
        bar.progressBackgroundTintList = ColorStateList.valueOf(Color.argb(70, 255, 255, 255))
        bar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                val player = exo ?: return
                val duration = player.duration
                if (duration == C.TIME_UNSET || duration <= 0) return
                seeking = true
                player.seekTo(duration * progress / 1000L)
                updateOsdProgress()
            }

            override fun onStartTrackingTouch(seekBar: SeekBar) {
                seeking = true
                ticker.removeCallbacks(hideOsdTask)
            }

            override fun onStopTrackingTouch(seekBar: SeekBar) {
                seeking = false
                armHideOsd()
            }
        })
        bar.setOnFocusChangeListener { view, focused ->
            seeking = false
            view.animate().scaleX(if (focused) 1.02f else 1f).scaleY(if (focused) 1.02f else 1f)
                .setDuration(120).start()
        }
        progressRow.addView(
            bar,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(18)
                marginEnd = dp(18)
            }
        )
        seekBar = bar

        bottom.addView(progressRow)

        val actions = LinearLayout(this)
        actions.orientation = LinearLayout.HORIZONTAL
        actions.gravity = Gravity.CENTER_VERTICAL
        actions.setPadding(0, dp(14), 0, 0)

        val play = actionButton("播放") { togglePlayback() }
        playButton = play
        actions.addView(play)

        actions.addView(actionButton("上一集") { prevEpisode() })
        actions.addView(actionButton("下一集") { nextEpisode() })
        actions.addView(actionButton("选集") { openPanel(Panel.EPISODES) })
        actions.addView(actionButton("线路") { openPanel(Panel.LINES) })
        actions.addView(actionButton("画面") { openPanel(Panel.ASPECT) })

        val speed = actionButton("倍速 1.0x") {
            cycleSpeed()
        }
        speedButton = speed
        actions.addView(speed)

        actions.addView(actionButton("信息") { toggleInfo() })

        // 收藏记录存在网页那边（片匣要读）：这里只翻转按钮状态，再把新状态回传
        val favoriteView = actionButton(favoriteLabel()) { toggleFavorite() }
        favoriteButton = favoriteView
        actions.addView(favoriteView)

        val scroller = HorizontalScrollView(this)
        scroller.isHorizontalScrollBarEnabled = false
        scroller.addView(
            actions,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        bottom.addView(scroller)

        layer.addView(
            bottom,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        )

        // 选集/线路/画面比例面板
        val host = FrameLayout(this)
        host.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        host.setBackgroundColor(Color.argb(150, 0, 0, 0))
        host.visibility = View.GONE
        host.isClickable = true
        layer.addView(host)
        panelHost = host

        return layer
    }

    private fun buildInfo(): View {
        val info = TextView(this)
        info.setTextColor(Color.WHITE)
        info.textSize = 14f
        info.gravity = Gravity.TOP or Gravity.START
        info.setPadding(dp(48), dp(40), dp(48), dp(20))
        info.setBackgroundColor(Color.argb(180, 0, 0, 0))
        info.isFocusable = false
        info.isClickable = false
        info.visibility = View.GONE
        info.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.START
        )
        infoView = info
        return info
    }

    private fun actionButton(label: String, onClick: () -> Unit): TextView {
        val view = TextView(this)
        view.text = label
        view.textSize = 14f
        view.gravity = Gravity.CENTER
        view.setPadding(dp(16), dp(9), dp(16), dp(9))
        view.isFocusable = true
        view.isClickable = true
        view.maxLines = 1
        view.ellipsize = TextUtils.TruncateAt.END
        view.setTextColor(buttonTextColors())
        view.background = buttonBackground()
        view.setOnFocusChangeListener { target, focused ->
            val scale = if (focused) 1.07f else 1f
            target.animate().scaleX(scale).scaleY(scale).setDuration(120).start()
        }
        view.setOnClickListener { onClick() }
        val params = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )
        params.marginEnd = dp(10)
        view.layoutParams = params
        return view
    }

    private fun buttonBackground(): StateListDrawable {
        val normal = GradientDrawable().apply {
            cornerRadius = dp(9).toFloat()
            setColor(Color.argb(46, 255, 255, 255))
        }
        val focused = GradientDrawable().apply {
            cornerRadius = dp(9).toFloat()
            setColor(ACCENT)
        }
        return StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focused)
            addState(intArrayOf(), normal)
        }
    }

    private fun buttonTextColors(): ColorStateList = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()),
        intArrayOf(Color.parseColor("#121722"), Color.parseColor("#e6edf7"))
    )

    // 当前集/当前线路平时用强调色，聚焦到黄色按钮上时必须换回深色文字
    private fun activeTextColors(): ColorStateList = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()),
        intArrayOf(Color.parseColor("#121722"), ACCENT)
    )

    private fun showOsd(focusPlay: Boolean = false) {
        val layer = osd ?: return
        layer.visibility = View.VISIBLE
        osdVisible = true
        updateOsdHeader()
        updateOsdProgress()
        if (focusPlay) playButton?.requestFocus()
        armHideOsd()
    }

    private fun hideOsd(force: Boolean = false) {
        if (panel != Panel.NONE && !force) return
        if (force) closePanel()
        ticker.removeCallbacks(hideOsdTask)
        osd?.visibility = View.GONE
        osdVisible = false
        playerView?.requestFocus()
    }

    private fun armHideOsd() {
        ticker.removeCallbacks(hideOsdTask)
        if (panel != Panel.NONE) return
        ticker.postDelayed(hideOsdTask, OSD_TIMEOUT_MS)
    }

    private fun updateOsdHeader() {
        titleView?.text = mediaTitle.ifBlank { displayTitle() }
        val line = currentLine()
        val pieces = ArrayList<String>()
        line?.sourceName?.takeIf { it.isNotBlank() }?.let { pieces.add(it) }
        line?.name?.takeIf { it.isNotBlank() }?.let { pieces.add(it) }
        currentEpisode()?.name?.takeIf { it.isNotBlank() }?.let { pieces.add(it) }
        subtitleView?.text = pieces.joinToString(" · ")
        speedButton?.text = "倍速 " + formatSpeed(playbackSpeed)
        playButton?.text = if (exo?.isPlaying == true) "暂停" else "播放"
    }

    private fun updateOsdProgress() {
        val player = exo ?: return
        val duration = player.duration
        val position = player.currentPosition.coerceAtLeast(0)
        // 焦点在进度条上时不要回写，否则会把用户刚按到的位置顶回去
        if (!seeking && seekBar?.isFocused != true) {
            val progress = if (duration != C.TIME_UNSET && duration > 0) {
                (position * 1000 / duration).coerceIn(0, 1000).toInt()
            } else {
                0
            }
            seekBar?.progress = progress
        }
        timeView?.text = buildString {
            append(formatClock(position))
            append(" / ")
            append(if (duration != C.TIME_UNSET && duration > 0) formatClock(duration) else "--:--")
        }
    }

    private fun formatClock(ms: Long): String {
        val total = (ms / 1000).coerceAtLeast(0)
        val hours = total / 3600
        val minutes = (total % 3600) / 60
        val seconds = total % 60
        return if (hours > 0) String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        else String.format(Locale.US, "%02d:%02d", minutes, seconds)
    }

    private fun formatSpeed(speed: Float): String {
        val value = String.format(Locale.US, "%.2f", speed).trimEnd('0').trimEnd('.')
        return "${value}x"
    }

    /* ---------------- 面板 ---------------- */

    private fun openPanel(kind: Panel) {
        val host = panelHost ?: return
        if (kind == Panel.EPISODES && lines.isEmpty()) return
        panel = kind
        ticker.removeCallbacks(hideOsdTask)
        host.removeAllViews()
        host.visibility = View.VISIBLE
        host.addView(buildPanelCard(kind), FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        ))
    }

    private fun closePanel() {
        val host = panelHost ?: return
        panel = Panel.NONE
        host.removeAllViews()
        host.visibility = View.GONE
        if (osdVisible) armHideOsd()
    }

    private fun buildPanelCard(kind: Panel): View {
        val card = LinearLayout(this)
        card.orientation = LinearLayout.VERTICAL
        card.setPadding(dp(28), dp(24), dp(28), dp(26))
        card.background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(Color.parseColor("#151b26"))
        }
        card.minimumWidth = dp(420)

        val head = TextView(this)
        head.setTextColor(Color.WHITE)
        head.textSize = 18f
        head.text = when (kind) {
            Panel.EPISODES -> "选集"
            Panel.LINES -> "线路"
            else -> "画面比例"
        }
        card.addView(head)

        val hint = TextView(this)
        hint.setTextColor(Color.parseColor("#8f9bb3"))
        hint.textSize = 12f
        hint.setPadding(0, dp(4), 0, dp(12))
        hint.text = "方向键选择 · OK 确认 · 返回关闭"
        card.addView(hint)

        val scroll = ScrollView(this)
        scroll.isVerticalScrollBarEnabled = false
        val body = LinearLayout(this)
        body.orientation = LinearLayout.VERTICAL
        scroll.addView(body)
        val scrollParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            dp(260)
        )
        card.addView(scroll, scrollParams)

        when (kind) {
            Panel.EPISODES -> fillEpisodes(body)
            Panel.LINES -> fillLines(body)
            Panel.ASPECT -> fillAspect(body)
            Panel.NONE -> Unit
        }
        // 只有几集时别撑出一大块空白；集数多时封顶 260dp 再滚动
        val rowHeight = if (kind == Panel.EPISODES) dp(58) else dp(54)
        scrollParams.height = minOf(dp(260), body.childCount * rowHeight + dp(12))
        return card
    }

    private fun fillEpisodes(body: LinearLayout) {
        val line = currentLine() ?: return
        val perRow = 7
        var row: LinearLayout? = null
        var focusTarget: TextView? = null
        line.episodes.forEachIndexed { index, episode ->
            if (index % perRow == 0) {
                row = LinearLayout(this)
                row?.orientation = LinearLayout.HORIZONTAL
                row?.setPadding(0, 0, 0, dp(8))
                body.addView(row)
            }
            val button = episodeButton(episode, index == episodeIndex)
            button.setOnClickListener {
                closePanel()
                startEpisode(lineIndex, index, 0, true)
            }
            if (index == episodeIndex) focusTarget = button
            row?.addView(button)
        }
        val target = focusTarget ?: (body.getChildAt(0) as? LinearLayout)?.getChildAt(0) as? TextView
        body.post { target?.requestFocus() }
    }

    private fun episodeButton(episode: Episode, active: Boolean): TextView {
        val view = actionButton(shortEpisodeName(episode.name)) {}
        val params = view.layoutParams as LinearLayout.LayoutParams
        params.width = ViewGroup.LayoutParams.WRAP_CONTENT
        view.minWidth = dp(58)
        params.gravity = Gravity.CENTER
        view.layoutParams = params
        if (active) view.text = "▶" + view.text
        if (active) view.setTextColor(activeTextColors())
        return view
    }

    private fun fillLines(body: LinearLayout) {
        lines.forEachIndexed { index, line ->
            val label = buildString {
                append(line.name)
                if (line.sourceName.isNotBlank() && line.sourceName != line.name) append("  ").append(line.sourceName)
                append("  ·  ").append(line.episodes.size).append(" 集")
                if (line.note.isNotBlank()) append("  ·  ").append(line.note)
                if (index == lineIndex) append("  ·  当前")
            }
            val button = actionButton(label) {
                closePanel()
                switchLine(index)
            }
            button.gravity = Gravity.START or Gravity.CENTER_VERTICAL
            val params = button.layoutParams as LinearLayout.LayoutParams
            params.width = ViewGroup.LayoutParams.WRAP_CONTENT
            button.minWidth = dp(420)
            params.marginEnd = 0
            params.bottomMargin = dp(8)
            button.layoutParams = params
            if (index == lineIndex) button.setTextColor(activeTextColors())
            body.addView(button)
        }
        body.post { (body.getChildAt(if (lineIndex in lines.indices) lineIndex else 0) as? TextView)?.requestFocus() }
    }

    // 画面比例：适配（黑边）/ 拉伸铺满 / 裁剪放大 / 16:9 / 4:3
    private fun fillAspect(body: LinearLayout) {
        val options = listOf(
            "自适应（保留黑边）" to AspectRatioFrameLayout.RESIZE_MODE_FIT,
            "拉伸铺满" to AspectRatioFrameLayout.RESIZE_MODE_FILL,
            "裁剪放大" to AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            "16:9" to AspectRatioFrameLayout.RESIZE_MODE_FIXED_WIDTH,
            "4:3" to AspectRatioFrameLayout.RESIZE_MODE_FIXED_HEIGHT
        )
        options.forEachIndexed { index, option ->
            val active = option.second == resizeMode
            val button = actionButton(if (active) "✓ ${option.first}" else option.first) {
                resizeMode = option.second
                playerView?.resizeMode = option.second
                closePanel()
                showOsd()
            }
            button.gravity = Gravity.START or Gravity.CENTER_VERTICAL
            val params = button.layoutParams as LinearLayout.LayoutParams
            params.width = ViewGroup.LayoutParams.WRAP_CONTENT
            button.minWidth = dp(420)
            params.marginEnd = 0
            params.bottomMargin = dp(8)
            button.layoutParams = params
            if (active) button.setTextColor(activeTextColors())
            body.addView(button)
        }
        body.post { (body.getChildAt(0) as? TextView)?.requestFocus() }
    }

    private fun cycleSpeed() {
        val speeds = listOf(1f, 1.25f, 1.5f, 2f, 0.75f)
        val next = speeds[(speeds.indexOf(playbackSpeed).takeIf { it >= 0 }?.plus(1) ?: 0) % speeds.size]
        playbackSpeed = next
        exo?.setPlaybackSpeed(next)
        speedButton?.text = "倍速 " + formatSpeed(next)
        armHideOsd()
    }

    private fun shortEpisodeName(name: String): String {
        val number = episodeNumber(name)
        return if (number != null) String.format(Locale.US, "%02d", number) else name.take(6)
    }

    private fun episodeNumber(name: String): Int? {
        val match = Regex("(\\d{1,4})").find(name) ?: return null
        return match.groupValues[1].toIntOrNull()
    }

    /* ---------------- 信息层与遥控器 ---------------- */

    private fun favoriteLabel(): String = if (favorite) "已收藏" else "收藏"

    private fun toggleFavorite() {
        favorite = !favorite
        favoriteButton?.text = favoriteLabel()
        // 网页按回传的 favorite 字段落库；它自己的收藏状态以这里为准
        emit("favorite")
        armHideOsd()
    }

    private fun toggleInfo() {
        val info = infoView ?: return
        if (info.isShown) {
            info.visibility = View.GONE
        } else {
            updateInfo()
            info.visibility = View.VISIBLE
        }
    }

    private fun updateInfo() {
        val info = infoView ?: return
        val player = exo ?: return
        val format = player.videoFormat
        val width = format?.width ?: 0
        val height = format?.height ?: 0
        val duration = player.duration
        val state = when (player.playbackState) {
            Player.STATE_BUFFERING -> "缓冲中"
            Player.STATE_READY -> if (player.playWhenReady) "播放中" else "已暂停"
            Player.STATE_ENDED -> "已结束"
            else -> "准备中"
        }
        info.text = buildString {
            append(displayTitle())
            if (width > 0 && height > 0) append("  ").append(width).append('×').append(height)
            append("  ").append(player.currentPosition / 1000).append("s")
            if (duration != C.TIME_UNSET && duration > 0) append(" / ").append(duration / 1000).append("s")
            append("  缓冲 ").append(player.bufferedPercentage).append('%')
            append("  ").append(formatSpeed(player.playbackParameters.speed))
            append("  ").append(state)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val down = event.action == KeyEvent.ACTION_DOWN
        val keyCode = event.keyCode

        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
            if (down) toggleInfo()
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE && down) {
            togglePlayback()
            return true
        }

        // 面板打开时，方向键在面板里移动，返回键只关面板
        if (panel != Panel.NONE) {
            if (keyCode == KeyEvent.KEYCODE_BACK && down) {
                closePanel()
                return true
            }
            if (down) ticker.removeCallbacks(hideOsdTask)
            return super.dispatchKeyEvent(event)
        }

        // 控制栏显示时交给焦点系统；返回键先收起控制栏
        if (osdVisible) {
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                if (down) hideOsd(true)
                return true
            }
            if (down) armHideOsd()
            return super.dispatchKeyEvent(event)
        }

        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (down) {
                    if (event.repeatCount == 0) {
                        seekKeyActive = true
                        longPressSeek = false
                        longSeekDirection = if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -1 else 1
                        ticker.postDelayed(longSeek, LONG_PRESS_MS)
                    }
                    return true
                }
                ticker.removeCallbacks(longSeek)
                if (seekKeyActive && !longPressSeek) {
                    seekBy(if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -SEEK_MS else SEEK_MS)
                }
                seekKeyActive = false
                longPressSeek = false
                longSeekDirection = 0
                return true
            }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                if (down) showOsd(true)
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (down) showOsd()
                return true
            }
            KeyEvent.KEYCODE_BACK -> {
                if (down) close(true)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    @Suppress("DEPRECATION", "OverridingDeprecatedMember")
    override fun onBackPressed() {
        close(true)
    }

    override fun onPause() {
        super.onPause()
        exo?.pause()
        emit("time")
    }

    override fun onDestroy() {
        releasePlayer()
        // 真正退出才释放起播数据；配置变化引起的重建还要照着它再起播
        if (isFinishing) PlayPayloads.drop(payloadToken)
        if (current === this) current = null
        super.onDestroy()
    }

    private fun close(notifyClosed: Boolean) {
        if (closed) return
        closed = true
        if (notifyClosed) emit("closed")
        if (current === this) current = null
        releasePlayer()
        finish()
    }

    private fun startTicker() {
        ticker.removeCallbacks(tick)
        ticker.postDelayed(tick, APPEAR_TICK_MS)
    }

    private fun releasePlayer() {
        ticker.removeCallbacks(tick)
        ticker.removeCallbacks(longSeek)
        ticker.removeCallbacks(hideOsdTask)
        seekKeyActive = false
        longPressSeek = false
        longSeekDirection = 0
        exo?.let { player ->
            player.removeListener(listener)
            player.release()
        }
        exo = null
        playerView?.player = null
    }

    private fun emit(event: String, message: String? = null) {
        val payload = JSONObject()
        payload.put("type", "player")
        payload.put("event", event)
        payload.put("url", mediaUrl)
        payload.put("session", mediaSession)
        payload.put("lineIndex", lineIndex)
        payload.put("episodeIndex", episodeIndex)
        payload.put("favorite", favorite)
        exo?.let { player ->
            payload.put("position", player.currentPosition / 1000.0)
            val duration = player.duration
            payload.put("duration", if (duration == C.TIME_UNSET || duration < 0) 0.0 else duration / 1000.0)
            payload.put(
                "playing",
                player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playbackState != Player.STATE_IDLE
            )
        }
        if (message != null) payload.put("message", message)
        ShellBridge.current?.emit(payload)
    }

    private fun originOf(raw: String): String {
        return try {
            val uri = URI(raw)
            val scheme = uri.scheme ?: return ""
            val host = uri.host ?: return ""
            if (scheme != "http" && scheme != "https") return ""
            val port = if (uri.port > 0) ":${uri.port}" else ""
            "$scheme://$host$port/"
        } catch (error: Exception) {
            ""
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "TvHubPlayer"
        private const val EXTRA_PAYLOAD = "payload"
        private const val SEEK_MS = 10_000L
        private const val LONG_SEEK_MS = 60_000L
        private const val LONG_PRESS_MS = 550L
        private const val APPEAR_TICK_MS = 500L
        private const val OSD_TIMEOUT_MS = 5_000L
        private val ACCENT: Int = Color.parseColor("#f5c451")

        @Volatile
        var current: PlayerActivity? = null
            private set

        // Intent 里只放起播数据的编号：线路表本身在 PlayPayloads 里，不走 Binder
        fun intentFor(context: Context, payloadToken: String): Intent =
            Intent(context, PlayerActivity::class.java).putExtra(EXTRA_PAYLOAD, payloadToken)

        fun closeCurrent() {
            current?.let { activity ->
                activity.runOnUiThread { activity.close(true) }
            }
        }
    }
}
