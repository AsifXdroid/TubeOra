// SPDX-License-Identifier: GPL-3.0-or-later

package com.tubeora.core

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * Foreground media-playback service that keeps audio/WebView playback running
 * smoothly while the screen is off or TubeOra is backgrounded on Android.
 */
class BackgroundMediaService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            releaseWakeLock()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val title = intent?.getStringExtra(EXTRA_TITLE)?.ifBlank { "TubeOra" } ?: "TubeOra"
        val artist = intent?.getStringExtra(EXTRA_ARTIST)?.ifBlank { "Playing in background" }
            ?: "Playing in background"
        val playing = intent?.getBooleanExtra(EXTRA_PLAYING, true) ?: true

        ensureChannel()
        val notification = buildNotification(title, artist, playing)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (playing) {
            acquireWakeLock()
        } else {
            releaseWakeLock()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TubeOra::BackgroundAudio").apply {
            setReferenceCounted(false)
            acquire(60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    private fun ensureChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Background playback",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Keeps music and videos playing when TubeOra is in the background."
                setShowBadge(false)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(title: String, artist: String, playing: Boolean): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val contentPending = launchIntent?.let {
            PendingIntent.getActivity(
                this,
                0,
                it,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
        val statusSuffix = if (playing) "Playing" else "Paused"
        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText("$artist · $statusSuffix")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .apply {
                if (contentPending != null) setContentIntent(contentPending)
            }
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "tubeora_background_media"
        private const val NOTIFICATION_ID = 4201
        const val ACTION_UPDATE = "com.tubeora.core.BG_UPDATE"
        const val ACTION_STOP = "com.tubeora.core.BG_STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_PLAYING = "playing"
    }
}
