package com.shenzjd.tvhub

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.Util
import androidx.media3.datasource.DefaultHttpDataSource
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
    private var exo: ExoPlayer? = null
    private val ticker = Handler(Looper.getMainLooper())
    private var announcedReady = false
    private var closed = false
    private var mediaUrl = ""
    private var mediaTitle = ""
    private var mediaSession = ""

    private val tick = object : Runnable {
        override fun run() {
            if (closed) return
            emit("time")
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
        view.layoutParams = ViewGroup.LayoutParams(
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
        setContentView(view)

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

        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSource))
            .setSeekBackIncrementMs(SEEK_MS)
            .setSeekForwardIncrementMs(SEEK_MS)
            .build()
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
