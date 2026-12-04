package com.shenzjd.tvhub

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.Util
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONObject

/**
 * 原生播放页：ExoPlayer 直接吃 m3u8/mp4，避开电视 WebView 的软解与 HLS 兼容问题。
 * 遥控器：左右 ±10s（PlayerView 内置），OK 播放/暂停，返回退出并把进度交回网页。
 */
class PlayerActivity : Activity() {

    private var playerView: PlayerView? = null
    private var infoView: TextView? = null
    private var exo: ExoPlayer? = null
    private val ticker = Handler(Looper.getMainLooper())
    private var announcedReady = false
    private var closed = false
    private var longPressSeek = false
    private var seekKeyActive = false
    private var longSeekDirection = 0
    private val longSeek = Runnable {
        if (!seekKeyActive || longSeekDirection == 0) return@Runnable
        longPressSeek = true
        seekBy(if (longSeekDirection < 0) -LONG_SEEK_MS else LONG_SEEK_MS)
        longSeekDirection = 0
    }
    private var mediaUrl = ""
    private var mediaTitle = ""
    private var mediaSession = ""

    private val tick = object : Runnable {
        override fun run() {
            if (closed) return
            emit("time")
            if (infoView?.isShown == true) updateInfo()
            ticker.postDelayed(this, TICK_MS)
        }
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_READY -> if (!announcedReady) {
                    announcedReady = true
                    emit("ready")
                    startTicker()
                }
                Player.STATE_ENDED -> emit("ended")
                else -> Unit
            }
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
        view.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        view.useController = true
        view.controllerShowTimeoutMs = 4000
        view.controllerAutoShow = true
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
        view.setKeepContentOnPlayerReset(true)
        view.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        view.setBackgroundColor(Color.BLACK)
        view.setShutterBackgroundColor(Color.BLACK)
        playerView = view

        // 信息层只在按 MENU/INFO 时出现，用来在电视上快速确认分辨率、缓冲和播放状态。
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.BLACK)
        root.addView(view)
        val info = TextView(this)
        info.setTextColor(Color.WHITE)
        info.textSize = 14f
        info.gravity = Gravity.TOP or Gravity.START
        info.setPadding(dp(32), dp(24), dp(32), dp(16))
        info.setBackgroundColor(Color.argb(170, 0, 0, 0))
        info.isFocusable = false
        info.isClickable = false
        info.visibility = android.view.View.GONE
        root.addView(info)
        infoView = info
        setContentView(root)

        val payload = readPayload(intent)
        if (payload == null || payload.optString("url").isBlank()) {
            finish()
            return
        }
        open(payload)
    }

    /** 换片复用同一个播放页，避免「下一集」时黑屏闪一下。 */
    fun open(payload: JSONObject) {
        val url = payload.optString("url")
        if (url.isBlank()) return
        mediaUrl = url
        mediaTitle = payload.optString("title")
        mediaSession = payload.optString("session")
        announcedReady = false
        closed = false
        longPressSeek = false
        seekKeyActive = false
        infoView?.visibility = android.view.View.GONE

        releasePlayer()

        val startMs = (payload.optDouble("startTime", 0.0) * 1000.0).toLong().coerceAtLeast(0L)
        val userAgent = payload.optString("userAgent").ifBlank { Util.getUserAgent(this, "TvHub") }
        val referer = payload.optString("referer")

        val headers = HashMap<String, String>()
        headers["User-Agent"] = userAgent
        if (referer.isNotBlank()) headers["Referer"] = referer

        // 不少片源校验 Referer/UA，且 302 到别的域名很常见，这里统一放开
        val dataSource = DefaultHttpDataSource.Factory()
            .setUserAgent(userAgent)
            .setDefaultRequestProperties(headers)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setAllowCrossProtocolRedirects(true)

        // 电视盒子换缓冲时容易顿一下：起播缓冲 2.5s，回缓冲 5s，最多吃 60s，别一卡就重新拉流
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
        exo = player

        playerView?.player = player
        playerView?.requestFocus()

        val item = MediaItem.Builder()
            .setUri(url)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(mediaTitle).build())
            .build()
        player.setMediaItem(item, startMs)
        player.prepare()
        player.playWhenReady = true
    }

    override fun onPause() {
        super.onPause()
        // 退到后台先暂停，避免只剩声音；回来由用户自己按播放
        exo?.pause()
        emit("time")
    }

    override fun onDestroy() {
        releasePlayer()
        if (current === this) current = null
        super.onDestroy()
    }

    @Suppress("DEPRECATION", "OverridingDeprecatedMember")
    override fun onBackPressed() {
        close(true)
    }

    /**
     * 电视遥控器：
     * - 控制条隐藏时，左右短按 ±10 秒、长按 ±60 秒；OK 播放/暂停；上下唤出控制条
     * - 控制条显示时，方向键交给 PlayerView 在按钮间移动焦点
     * - MENU/INFO 切换信息层（标题、分辨率、缓冲、状态）
     *
     * 必须在 dispatchKeyEvent 里拦：PlayerView 自己会把第一个方向键吃掉用于唤出控制条。
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val keyCode = event.keyCode
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
            if (event.action == KeyEvent.ACTION_DOWN) toggleInfo()
            return true
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE && event.action == KeyEvent.ACTION_DOWN) {
            togglePlayback()
            return true
        }

        val controllerVisible = playerView?.isControllerFullyVisible == true
        if (controllerVisible) return super.dispatchKeyEvent(event)

        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    if (event.repeatCount == 0) {
                        seekKeyActive = true
                        longPressSeek = false
                        longSeekDirection = if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -1 else 1
                        ticker.postDelayed(longSeek, LONG_PRESS_MS)
                    }
                    return true
                }
                if (event.action == KeyEvent.ACTION_UP) {
                    ticker.removeCallbacks(longSeek)
                    if (seekKeyActive && !longPressSeek) {
                        seekBy(if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) -SEEK_MS else SEEK_MS)
                    }
                    seekKeyActive = false
                    longPressSeek = false
                    longSeekDirection = 0
                    return true
                }
            }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                if (event.action == KeyEvent.ACTION_DOWN) togglePlayback()
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                if (event.action == KeyEvent.ACTION_DOWN) playerView?.showController()
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun togglePlayback() {
        val player = exo ?: return
        if (player.isPlaying) {
            player.pause()
        } else {
            if (player.playbackState == Player.STATE_ENDED) player.seekTo(0)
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
    }

    private fun toggleInfo() {
        val info = infoView ?: return
        if (info.isShown) {
            info.visibility = android.view.View.GONE
        } else {
            updateInfo()
            info.visibility = android.view.View.VISIBLE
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
            append(mediaTitle.ifBlank { "TvHub" })
            if (width > 0 && height > 0) append("  ").append(width).append('×').append(height)
            append("  ").append(player.currentPosition / 1000).append("s")
            if (duration != C.TIME_UNSET && duration > 0) append(" / ").append(duration / 1000).append("s")
            append("  缓冲 ").append(player.bufferedPercentage).append('%')
            append("  ").append(state)
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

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
        ticker.postDelayed(tick, TICK_MS)
    }

    private fun releasePlayer() {
        ticker.removeCallbacks(tick)
        ticker.removeCallbacks(longSeek)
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

    private fun readPayload(intent: Intent?): JSONObject? = try {
        val text = intent?.getStringExtra(EXTRA_PAYLOAD)
        if (text.isNullOrBlank()) null else JSONObject(text)
    } catch (error: Exception) {
        null
    }

    companion object {
        private const val EXTRA_PAYLOAD = "payload"
        private const val SEEK_MS = 10_000L
        private const val LONG_SEEK_MS = 60_000L
        private const val LONG_PRESS_MS = 550L
        private const val TICK_MS = 1000L

        @Volatile
        var current: PlayerActivity? = null
            private set

        fun intentFor(context: Context, payload: JSONObject): Intent =
            Intent(context, PlayerActivity::class.java).putExtra(EXTRA_PAYLOAD, payload.toString())

        fun closeCurrent() {
            current?.let { activity ->
                activity.runOnUiThread { activity.close(true) }
            }
        }
    }
}
