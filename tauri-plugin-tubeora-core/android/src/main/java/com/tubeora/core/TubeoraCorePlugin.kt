// SPDX-License-Identifier: GPL-3.0-or-later

package com.tubeora.core

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject
import org.jsoup.Jsoup
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.ListExtractor
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.Page
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.channel.ChannelInfoItem
import org.schabi.newpipe.extractor.channel.tabs.ChannelTabs
import org.schabi.newpipe.extractor.exceptions.AgeRestrictedContentException
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException
import org.schabi.newpipe.extractor.exceptions.GeographicRestrictionException
import org.schabi.newpipe.extractor.exceptions.PaidContentException
import org.schabi.newpipe.extractor.exceptions.PrivateContentException
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException
import org.schabi.newpipe.extractor.exceptions.SignInConfirmNotBotException
import org.schabi.newpipe.extractor.localization.DateWrapper
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.Description
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import org.schabi.newpipe.extractor.stream.VideoStream
import java.util.concurrent.Executors

@InvokeArg
class QueryArgs {
    var query: String = ""
}

@InvokeArg
class SearchArgs {
    var query: String = ""
    var filter: String? = null
    var next_page: String? = null
}

@InvokeArg
class IdArgs {
    var id: String = ""
}

@InvokeArg
class ChannelArgs {
    var id: String = ""
    var next_page: String? = null
}

@InvokeArg
class BgMediaArgs {
    var title: String = ""
    var artist: String = ""
    var playing: Boolean = true
}

@InvokeArg
class HomeArgs {
    var next_page: String? = null
}

/**
 * TubeOra extraction core: NewPipeExtractor behind the frontend DTO contract
 * (`app/src/api/youtube.ts`). Every command runs extraction on a background
 * executor and resolves with a [JSObject] whose keys are the exact snake_case
 * DTO fields; nulls are emitted as JSON null.
 *
 * Suggestions resolve as `{"suggestions": [...]}` because Tauri Android
 * invokes resolve with a JSObject — the Rust side unwraps the array.
 */
@TauriPlugin
class TubeoraCorePlugin(private val activity: Activity) : Plugin(activity) {

    private val executor = Executors.newFixedThreadPool(4)

    // Fix #7: stateful Home pagination. A token identifies one feed
    // session; its pools keep their extractor + next Page so scrolling
    // can continue the same category searches, deduped.
    private class HomePool(
        val extractor: ListExtractor<*>,
        var nextPage: Page?,
        val buffer: ArrayDeque<JSObject> = ArrayDeque()
    )

    private class HomeState(
        val pools: MutableList<HomePool>,
        val seen: MutableSet<String>,
        var source: String,
        var discoverStarted: Boolean
    )

    private val homeStates = mutableMapOf<String, HomeState>()
    private val searchStates = object : LinkedHashMap<String, Pair<ListExtractor<*>, Page?>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<ListExtractor<*>, Page?>>?): Boolean = size > 16
    }
    private val channelStates = object : LinkedHashMap<String, Pair<ListExtractor<*>, Page?>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<ListExtractor<*>, Page?>>?): Boolean = size > 16
    }
    private var nextHomeId = 1

    override fun load(webView: WebView) {
        ensureInit()
    }

    // ------------------------------------------------------------------
    // Commands
    // ------------------------------------------------------------------

    @Command
    fun searchSuggestions(invoke: Invoke) {
        val query = invoke.parseArgs(QueryArgs::class.java).query
        run(invoke) {
            val suggestions = service().suggestionExtractor.suggestionList(query)
            JSObject().put("suggestions", JSONArray(suggestions))
        }
    }

    @Command
    fun search(invoke: Invoke) {
        val args = invoke.parseArgs(SearchArgs::class.java)
        run(invoke) { searchJson(args.query, args.filter ?: "all", args.next_page) }
    }

    @Command
    fun homeFeed(invoke: Invoke) {
        val nextPage = invoke.parseArgs(HomeArgs::class.java).next_page
        run(invoke) { homeFeedJson(nextPage) }
    }

    @Command
    fun videoDetails(invoke: Invoke) {
        val id = invoke.parseArgs(IdArgs::class.java).id
        run(invoke) { videoDetailsJson(id) }
    }

    @Command
    fun playerStreams(invoke: Invoke) {
        val id = invoke.parseArgs(IdArgs::class.java).id
        run(invoke) { playerStreamsJson(id) }
    }

    @Command
    fun channelVideos(invoke: Invoke) {
        val args = invoke.parseArgs(ChannelArgs::class.java)
        run(invoke) { channelVideosJson(args.id, args.next_page) }
    }

    // ------------------------------------------------------------------
    // Extraction
    // ------------------------------------------------------------------

    private fun filterSearchStreams(
        items: List<StreamInfoItem>,
        filter: String
    ): List<StreamInfoItem> = when (filter) {
        "newest" -> items.sortedByDescending { it.uploadDate?.offsetDateTime() }
        "views" -> items.sortedByDescending { it.viewCount }
        "today" -> items.filter {
            val t = it.uploadDate?.offsetDateTime()
            if (t != null) {
                t.isAfter(java.time.OffsetDateTime.now().minusDays(1))
            } else {
                val txt = it.textualUploadDate?.lowercase().orEmpty()
                txt.contains("just now") ||
                    txt.contains("second") ||
                    txt.contains("minute") ||
                    txt.contains("hour")
            }
        }
        "short" -> items.filter { it.duration in 1..240 }
        "long" -> items.filter { it.duration > 1200 }
        "live" -> items.filter { it.streamType == org.schabi.newpipe.extractor.stream.StreamType.LIVE_STREAM }
        else -> items
    }

    private fun searchJson(query: String, filter: String, nextPage: String? = null): JSObject {
        if (!nextPage.isNullOrEmpty()) {
            val saved = synchronized(searchStates) { searchStates.remove(nextPage) }
            if (saved != null) {
                val (extractor, page) = saved
                val pageResult = extractor.getPage(page)
                val streams = filterSearchStreams(
                    pageResult.items.filterIsInstance<StreamInfoItem>(),
                    filter
                )
                val channels = JSONArray()
                for (item in pageResult.items) {
                    if (item is ChannelInfoItem) channels.put(channelHitDto(item))
                }
                val videos = JSONArray()
                for (item in streams) videos.put(videoDto(item))
                val nextTok = if (Page.isValid(pageResult.nextPage)) {
                    synchronized(searchStates) {
                        searchStates[nextPage] = extractor to pageResult.nextPage
                    }
                    nextPage
                } else {
                    null
                }
                return JSObject()
                    .put("videos", videos)
                    .put("channels", channels)
                    .putOrNull("corrected_query", null)
                    .putOrNull("next_page", nextTok)
            }
        }

        val contentFilter = when (filter) {
            "videos" -> listOf("videos")
            "channels" -> listOf("channels")
            else -> emptyList()
        }
        val extractor = service().getSearchExtractor(query, contentFilter, "")
        extractor.fetchPage()
        val streams = filterSearchStreams(
            extractor.initialPage.items.filterIsInstance<StreamInfoItem>(),
            filter
        )
        val channels = JSONArray()
        for (item in extractor.initialPage.items) {
            if (item is ChannelInfoItem) channels.put(channelHitDto(item))
        }
        val videos = JSONArray()
        for (item in streams) videos.put(videoDto(item))
        val corrected = try {
            if (extractor.isCorrectedSearch) extractor.searchSuggestion else null
        } catch (_: Exception) {
            null
        }
        val nextTok = if (Page.isValid(extractor.initialPage.nextPage)) {
            synchronized(searchStates) {
                val t = "search-${nextHomeId++}"
                searchStates[t] = extractor to extractor.initialPage.nextPage
                t
            }
        } else {
            null
        }
        return JSObject()
            .put("videos", videos)
            .put("channels", channels)
            .putOrNull("corrected_query", corrected)
            .putOrNull("next_page", nextTok)
    }

    private fun homeDiscoverPools(): MutableList<HomePool> {
        val pools = mutableListOf<HomePool>()
        for (category in DISCOVER_CATEGORIES) {
            try {
                val extractor = service().getSearchExtractor(category, emptyList<String>(), "")
                extractor.fetchPage()
                val pool = HomePool(extractor, extractor.initialPage.nextPage)
                extractor.initialPage.items
                    .filterIsInstance<StreamInfoItem>()
                    .filter { !isLive(it.streamType) }
                    .forEach { pool.buffer.add(videoDto(it)) }
                pools.add(pool)
            } catch (_: Exception) {
                // a failed category just contributes nothing
            }
        }
        return pools
    }

    private fun refillHomePool(pool: HomePool) {
        if (pool.buffer.isNotEmpty() || !Page.isValid(pool.nextPage)) return
        try {
            val page = pool.extractor.getPage(pool.nextPage)
            pool.nextPage = page.nextPage
            page.items
                .filterIsInstance<StreamInfoItem>()
                .filter { !isLive(it.streamType) }
                .forEach { pool.buffer.add(videoDto(it)) }
        } catch (_: Exception) {
            pool.nextPage = null
        }
    }

    private fun fillHomePage(state: HomeState, target: Int): JSONArray {
        if (!state.discoverStarted && state.pools.isEmpty()) {
            state.pools.addAll(homeDiscoverPools())
            state.discoverStarted = true
            if (state.source == "trending") state.source = "discover"
        }
        val merged = JSONArray()
        while (merged.length() < target) {
            var progressed = false
            for (pool in state.pools) {
                if (merged.length() >= target) break
                if (pool.buffer.isEmpty()) refillHomePool(pool)
                while (pool.buffer.isNotEmpty()) {
                    val video = pool.buffer.removeFirst()
                    progressed = true
                    if (state.seen.add(video.optString("id"))) {
                        merged.put(video)
                        break
                    }
                }
            }
            if (!progressed) {
                if (!state.discoverStarted) {
                    state.pools.addAll(homeDiscoverPools())
                    state.discoverStarted = true
                    state.source = "discover"
                    continue
                }
                break
            }
        }
        return merged
    }

    private fun homeHasMore(state: HomeState): Boolean =
        !state.discoverStarted || state.pools.any { it.buffer.isNotEmpty() || Page.isValid(it.nextPage) }

    private fun homeFeedJson(nextPage: String?): JSObject {
        synchronized(homeStates) {
            if (!nextPage.isNullOrEmpty()) {
                val state = homeStates.remove(nextPage)
                if (state != null) {
                    val videos = fillHomePage(state, 20)
                    val next = if (videos.length() > 0 && homeHasMore(state)) {
                        homeStates[nextPage] = state
                        nextPage
                    } else {
                        null
                    }
                    return JSObject()
                        .put("videos", videos)
                        .put("source", state.source)
                        .putOrNull("next_page", next)
                }
                // Unknown token (app restarted): fresh first page below.
            }

            // Trending kiosk first; category-search "discover" mix as
            // fallback (mirrors the Rust core's home_feed).
            try {
                val kiosk = service().kioskList.defaultKioskExtractor
                kiosk.fetchPage()
                val videos = kiosk.initialPage.items
                    .filterIsInstance<StreamInfoItem>()
                    .map { videoDto(it) }
                if (videos.isNotEmpty()) {
                    val state = HomeState(
                        mutableListOf(HomePool(kiosk, kiosk.initialPage.nextPage)),
                        videos.map { it.optString("id") }.toMutableSet(),
                        "trending",
                        false
                    )
                    val token = if (homeHasMore(state)) {
                        if (homeStates.size >= 16) homeStates.clear()
                        val t = "home-${nextHomeId++}"
                        homeStates[t] = state
                        t
                    } else {
                        null
                    }
                    return JSObject()
                        .put("videos", JSONArray(videos))
                        .put("source", "trending")
                        .putOrNull("next_page", token)
                }
            } catch (_: Exception) {
                // fall through to discover
            }

            val state = HomeState(mutableListOf(), mutableSetOf(), "discover", false)
            val videos = fillHomePage(state, 24)
            if (videos.length() == 0) {
                throw IllegalStateException(
                    "trending unavailable and discover fallback returned nothing"
                )
            }
            val token = if (homeHasMore(state)) {
                if (homeStates.size >= 16) homeStates.clear()
                val t = "home-${nextHomeId++}"
                homeStates[t] = state
                t
            } else {
                null
            }
            return JSObject()
                .put("videos", videos)
                .put("source", "discover")
                .putOrNull("next_page", token)
        }
    }

    private fun videoDetailsJson(id: String): JSObject {
        val extractor = service().getStreamExtractor(watchUrl(id))
        extractor.fetchPage()
        val recommended = JSONArray()
        try {
            for (item in extractor.relatedStreams?.items ?: emptyList()) {
                recommended.put(videoDto(item))
            }
        } catch (_: Exception) {
            // recommendations are best-effort; details still resolve
        }
        val subscriberCount = extractor.uploaderSubscriberCount
        val likeCount = extractor.likeCount
        return JSObject()
            .put("id", id)
            .put("title", extractor.name ?: "")
            .put("description", descriptionToPlainText(extractor.description))
            .put("channel_id", channelIdFromUrl(extractor.uploaderUrl) ?: "")
            .put("channel_name", extractor.uploaderName ?: "")
            .putOrNull("channel_avatar", bestImage(extractor.uploaderAvatars))
            .putLongOrNull("subscriber_count", if (subscriberCount > 0) subscriberCount else null)
            .put("view_count", maxOf(0L, extractor.viewCount))
            .putLongOrNull("like_count", if (likeCount >= 0) likeCount else null)
            .putOrNull("published_text", publishedText(extractor.textualUploadDate, extractor.uploadDate))
            .put("is_live", isLive(extractor.streamType))
            .put("recommended", recommended)
    }

    private fun playerStreamsJson(id: String): JSObject {
        val extractor = service().getStreamExtractor(watchUrl(id))
        extractor.fetchPage()

        val videoStreams = extractor.videoStreams
            .filter { it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
            .map { streamDto(it) }
        val videoOnlyStreams = extractor.videoOnlyStreams
            .filter { it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
            .map { streamDto(it) }
        val audioStreams = extractor.audioStreams
            .filter { it.isUrl && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
            .map { audioStreamDto(it) }

        // Progressive pick mirrors the Rust core: tallest up to 720p
        // (bitrate breaks ties), else the smallest available.
        val progressive = videoStreams
            .filter { it.height <= 720 }
            .maxWithOrNull(compareBy({ it.height }, { it.bitrate }))
            ?: videoStreams.minByOrNull { it.height }

        val firstUrl = progressive?.url
            ?: videoStreams.firstOrNull()?.url
            ?: videoOnlyStreams.firstOrNull()?.url
            ?: audioStreams.firstOrNull()?.url

        val hlsUrl = try {
            extractor.hlsUrl
        } catch (_: Exception) {
            null
        }

        val duration = try {
            extractor.length.takeIf { it > 0 }
        } catch (_: Exception) {
            null
        }

        return JSObject()
            .putOrNull("progressive", progressive?.toJson())
            .put("video_streams", JSONArray(videoStreams.map { it.toJson() }))
            .put("video_only_streams", JSONArray(videoOnlyStreams.map { it.toJson() }))
            .put("audio_streams", JSONArray(audioStreams.map { it.toJson() }))
            .putOrNull("hls_manifest_url", hlsUrl?.takeIf { it.isNotEmpty() })
            .put("expires_in_seconds", expiresInSeconds(firstUrl))
            .putLongOrNull("duration_secs", duration)
    }

    private fun channelVideosJson(id: String, nextPage: String? = null): JSObject {
        if (!nextPage.isNullOrEmpty()) {
            val saved = synchronized(channelStates) { channelStates.remove(nextPage) }
            if (saved != null) {
                val (tabExtractor, page) = saved
                val pageResult = tabExtractor.getPage(page)
                val videos = JSONArray()
                for (item in pageResult.items) {
                    if (item is StreamInfoItem) videos.put(videoDto(item))
                }
                val nextTok = if (Page.isValid(pageResult.nextPage)) {
                    synchronized(channelStates) {
                        channelStates[nextPage] = tabExtractor to pageResult.nextPage
                    }
                    nextPage
                } else {
                    null
                }
                return JSObject()
                    .put("id", id)
                    .put("name", "")
                    .putOrNull("handle", null)
                    .putOrNull("avatar", null)
                    .putOrNull("banner", null)
                    .putLongOrNull("subscriber_count", null)
                    .putLongOrNull("video_count", null)
                    .put("description", "")
                    .put("videos", videos)
                    .putOrNull("next_page", nextTok)
            }
        }

        val extractor = service().getChannelExtractor(channelUrl(id))
        extractor.fetchPage()
        val url = try {
            extractor.url
        } catch (_: Exception) {
            channelUrl(id)
        }
        val subscriberCount = extractor.subscriberCount
        val chanId = channelIdFromUrl(url) ?: id
        val chanName = extractor.name ?: ""
        val chanAvatar = bestImage(extractor.avatars)
        val videos = JSONArray()
        var nextTok: String? = null
        try {
            val tab = extractor.tabs.firstOrNull {
                it.contentFilters.contains(ChannelTabs.VIDEOS)
            }
            if (tab != null) {
                val tabExtractor = service().getChannelTabExtractor(tab)
                tabExtractor.fetchPage()
                for (item in tabExtractor.initialPage.items) {
                    if (item is StreamInfoItem) {
                        val dto = videoDto(item)
                        if (dto.isNull("channel_id") || dto.optString("channel_id").isEmpty()) {
                            dto.put("channel_id", chanId)
                        }
                        if (dto.isNull("channel_name") || dto.optString("channel_name").isEmpty()) {
                            dto.put("channel_name", chanName)
                        }
                        if (dto.isNull("channel_avatar") && chanAvatar != null) {
                            dto.put("channel_avatar", chanAvatar)
                        }
                        videos.put(dto)
                    }
                }
                if (Page.isValid(tabExtractor.initialPage.nextPage)) {
                    nextTok = synchronized(channelStates) {
                        val t = "chan-${nextHomeId++}"
                        channelStates[t] = tabExtractor to tabExtractor.initialPage.nextPage
                        t
                    }
                }
            }
        } catch (_: Exception) {
            // channel metadata still resolves without the videos tab
        }
        return JSObject()
            .put("id", chanId)
            .put("name", chanName)
            .putOrNull("handle", handleFromUrl(url))
            .putOrNull("avatar", chanAvatar)
            .putOrNull("banner", bestImage(extractor.banners))
            .putLongOrNull("subscriber_count", if (subscriberCount > 0) subscriberCount else null)
            // ChannelExtractor exposes no video count in v0.27.1.
            .putOrNull("video_count", null)
            .put("description", extractor.description ?: "")
            .put("videos", videos)
            .putOrNull("next_page", nextTok)
    }

    // ------------------------------------------------------------------
    // DTO mapping
    // ------------------------------------------------------------------

    private fun videoDto(item: StreamInfoItem): JSObject {
        val live = isLive(item.streamType)
        val duration = item.duration
        val viewCount = item.viewCount
        return JSObject()
            .put("id", videoIdFromUrl(item.url))
            .put("title", item.name)
            .putOrNull("thumbnail", bestImage(item.thumbnails))
            .putLongOrNull("duration_secs", if (!live && duration > 0) duration else null)
            .putOrNull("channel_id", channelIdFromUrl(item.uploaderUrl))
            .putOrNull("channel_name", item.uploaderName)
            .putOrNull("channel_avatar", bestImage(item.uploaderAvatars))
            .putLongOrNull("view_count", if (viewCount >= 0) viewCount else null)
            .putOrNull("published_text", publishedText(item.textualUploadDate, item.uploadDate))
            .put("is_live", live)
            .put("is_short", item.isShortFormContent)
    }

    private fun channelHitDto(item: ChannelInfoItem): JSObject {
        val subscriberCount = item.subscriberCount
        return JSObject()
            .put("id", channelIdFromUrl(item.url) ?: item.url)
            .put("name", item.name)
            .putOrNull("handle", handleFromUrl(item.url))
            .putOrNull("avatar", bestImage(item.thumbnails))
            .putLongOrNull("subscriber_count", if (subscriberCount > 0) subscriberCount else null)
    }

    private data class StreamData(
        val url: String,
        val itag: Int,
        val quality: String,
        val width: Int,
        val height: Int,
        val fps: Int,
        val mime: String,
        val bitrate: Int,
        val hasAudio: Boolean
    ) {
        fun toJson(): JSObject = JSObject()
            .put("url", url)
            .put("itag", itag)
            .put("quality", quality)
            .put("width", width)
            .put("height", height)
            .put("fps", fps)
            .put("mime", mime)
            .put("bitrate", bitrate)
            .put("has_audio", hasAudio)
    }

    private data class AudioData(
        val url: String,
        val mime: String,
        val bitrate: Int,
        val language: String?,
        val isOriginal: Boolean,
        val isDefault: Boolean
    ) {
        fun toJson(): JSObject = JSObject()
            .put("url", url)
            .put("mime", mime)
            .put("bitrate", bitrate)
            .put("language", language ?: org.json.JSONObject.NULL)
            .put("is_original", isOriginal)
            .put("is_default", isDefault)
    }

    private fun streamDto(stream: VideoStream): StreamData {
        val resolution = stream.resolution.orEmpty()
        val quality = when {
            resolution.matches(Regex("\\d+p.*")) -> resolution
            stream.height > 0 -> "${stream.height}p"
            else -> stream.quality.orEmpty()
        }
        val bitrate = when {
            stream.bitrate > 0 -> stream.bitrate
            else -> stream.itagItem?.bitrate?.takeIf { it > 0 } ?: 0
        }
        return StreamData(
            url = stream.content,
            itag = maxOf(0, stream.itag),
            quality = quality,
            width = maxOf(0, stream.width),
            height = maxOf(0, stream.height),
            fps = maxOf(0, stream.fps),
            mime = mimeWithCodec(stream.format?.mimeType ?: "video/mp4", stream.codec),
            bitrate = bitrate,
            hasAudio = !stream.isVideoOnly
        )
    }

    private fun audioStreamDto(stream: AudioStream): AudioData {
        // getBitrate() is the precise bits/s value from the player response;
        // getAverageBitrate() is the itag's nominal kbit/s.
        val bitrate = when {
            stream.bitrate > 0 -> stream.bitrate
            stream.averageBitrate > 0 -> stream.averageBitrate * 1000
            else -> 0
        }
        // Fix G18: carry track language/type so the player can
        // prefer the original audio over auto-dubs.
        val trackType = stream.audioTrackType
        return AudioData(
            url = stream.content,
            mime = mimeWithCodec(stream.format?.mimeType ?: "audio/mp4", stream.codec),
            bitrate = bitrate,
            language = stream.audioLocale?.toLanguageTag(),
            isOriginal = trackType == null || trackType == org.schabi.newpipe.extractor.stream.AudioTrackType.ORIGINAL,
            isDefault = trackType == null || trackType == org.schabi.newpipe.extractor.stream.AudioTrackType.ORIGINAL
        )
    }

    private fun mimeWithCodec(mimeType: String, codec: String?): String {
        val cleanCodec = codec?.trim().orEmpty()
        return if (cleanCodec.isEmpty()) mimeType else "$mimeType; codecs=\"$cleanCodec\""
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private fun run(invoke: Invoke, block: () -> JSObject) {
        executor.execute {
            try {
                ensureInit()
                invoke.resolve(block())
            } catch (e: Exception) {
                invoke.reject(describe(e), e)
            }
        }
    }

    /**
     * User-honest error text: known extractor failures map to a plain
     * sentence the UI can show as-is, with the exception class chain kept
     * appended for diagnosis (bot-check wording must stay recognisable).
     */
    private fun describe(e: Exception): String {
        val chain = generateSequence(e as Throwable) { it.cause }
            .map { t -> "${t.javaClass.simpleName}: ${t.message ?: ""}".trim() }
            .distinct()
            .joinToString(" <- ")
            .ifEmpty { e.javaClass.name }
        val honest = honestMessage(e)
        return if (honest != null) "$honest ($chain)" else chain
    }

    private fun honestMessage(e: Exception): String? {
        // Walk the cause chain; subclasses of ContentNotAvailableException
        // must be matched before the base class.
        var current: Throwable? = e
        while (current != null) {
            val message = when (current) {
                is SignInConfirmNotBotException, is ReCaptchaException ->
                    "YouTube blocked this IP with a bot check. Try again later or switch network."
                is AgeRestrictedContentException ->
                    "Age-restricted video. TubeOra has no YouTube account, so it cannot play this."
                is PrivateContentException -> "This video is private."
                is PaidContentException -> "This is paid content."
                is GeographicRestrictionException ->
                    "This video is not available in your region."
                is ContentNotAvailableException -> "Content unavailable."
                else -> null
            }
            if (message != null) return message
            current = current.cause
        }
        return null
    }

    private fun service(): StreamingService {
        ensureInit()
        return NewPipe.getService(YOUTUBE_SERVICE_ID)
    }

    private fun watchUrl(id: String): String =
        "https://www.youtube.com/watch?v=$id"

    private fun channelUrl(id: String): String = when {
        id.startsWith("http") -> id
        id.startsWith("@") -> "https://www.youtube.com/$id"
        else -> "https://www.youtube.com/channel/$id"
    }

    private fun videoIdFromUrl(url: String?): String {
        if (url.isNullOrEmpty()) return ""
        Regex("[?&]v=([^&#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("/shorts/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("/live/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("/embed/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("youtu\\.be/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        return url.substringAfterLast('/').substringBefore('?').substringBefore('#')
    }

    private fun channelIdFromUrl(url: String?): String? {
        if (url.isNullOrEmpty()) return null
        Regex("/channel/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("/@([^/?#]+)").find(url)?.let { return "@" + it.groupValues[1] }
        Regex("/user/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        Regex("/c/([^/?#]+)").find(url)?.let { return it.groupValues[1] }
        val segment = url.substringAfterLast('/').substringBefore('?').substringBefore('#')
        return segment.ifEmpty { null }
    }

    private fun handleFromUrl(url: String?): String? {
        if (url.isNullOrEmpty()) return null
        return Regex("/@([^/?#]+)").find(url)?.let { "@" + it.groupValues[1] }
    }

    private fun bestImage(images: List<Image>?): String? =
        images?.maxByOrNull { it.width }?.url?.takeIf { it.isNotEmpty() }

    private fun isLive(streamType: StreamType?): Boolean =
        streamType == StreamType.LIVE_STREAM || streamType == StreamType.AUDIO_LIVE_STREAM

    private fun publishedText(textual: String?, uploadDate: DateWrapper?): String? {
        if (!textual.isNullOrBlank()) return textual
        val instant = uploadDate?.instant ?: return null
        val diffSeconds = (System.currentTimeMillis() - instant.toEpochMilli()) / 1000
        if (diffSeconds < 0) return null
        return when {
            diffSeconds < 60 -> "just now"
            diffSeconds < 3600 -> plural(diffSeconds / 60, "minute")
            diffSeconds < 86400 -> plural(diffSeconds / 3600, "hour")
            diffSeconds < 604800 -> plural(diffSeconds / 86400, "day")
            diffSeconds < 2592000 -> plural(diffSeconds / 604800, "week")
            diffSeconds < 31536000 -> plural(diffSeconds / 2592000, "month")
            else -> plural(diffSeconds / 31536000, "year")
        }
    }

    private fun plural(value: Long, unit: String): String =
        if (value == 1L) "1 $unit ago" else "$value ${unit}s ago"

    private fun descriptionToPlainText(description: Description?): String {
        if (description == null) return ""
        val content = description.content
        if (content.isEmpty()) return ""
        return when (description.type) {
            Description.Type.PLAIN_TEXT -> content
            // HTML / MARKDOWN: jsoup (an extractor dependency) strips markup
            // to readable text, mirroring the Rust core's to_plaintext.
            else -> try {
                Jsoup.parse(content).body().wholeText().trim()
            } catch (_: Exception) {
                content
            }
        }
    }

    private fun expiresInSeconds(url: String?): Long {
        if (url.isNullOrEmpty()) return 0
        val expire = Regex("[?&]expire=(\\d+)").find(url)?.groupValues?.get(1)?.toLongOrNull()
            ?: return 0
        return maxOf(0L, expire - System.currentTimeMillis() / 1000)
    }

    @Command
    fun bgServiceUpdate(invoke: Invoke) {
        val args = invoke.parseArgs(BgMediaArgs::class.java)
        val intent = Intent(activity, BackgroundMediaService::class.java).apply {
            action = BackgroundMediaService.ACTION_UPDATE
            putExtra(BackgroundMediaService.EXTRA_TITLE, args.title)
            putExtra(BackgroundMediaService.EXTRA_ARTIST, args.artist)
            putExtra(BackgroundMediaService.EXTRA_PLAYING, args.playing)
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(intent)
            } else {
                activity.startService(intent)
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "failed to start background media service")
        }
    }

    @Command
    fun bgServiceStop(invoke: Invoke) {
        val intent = Intent(activity, BackgroundMediaService::class.java).apply {
            action = BackgroundMediaService.ACTION_STOP
        }
        try {
            activity.stopService(intent)
        } catch (_: Exception) {
        }
        invoke.resolve()
    }

    // JSONObject.NULL goes through the JSONObject static type: calling
    // JSObject.put(String, Any?) with it is ambiguous against
    // JSONObject.put(String, Object).
    private fun JSObject.putOrNull(key: String, value: Any?): JSObject {
        if (value != null) {
            put(key, value)
        } else {
            (this as JSONObject).put(key, JSONObject.NULL)
        }
        return this
    }

    private fun JSObject.putLongOrNull(key: String, value: Long?): JSObject {
        if (value != null) {
            put(key, value)
        } else {
            (this as JSONObject).put(key, JSONObject.NULL)
        }
        return this
    }

    companion object {
        private const val YOUTUBE_SERVICE_ID = 0
        private val DISCOVER_CATEGORIES = listOf("music", "gaming", "technology", "comedy", "news")

        @Volatile
        private var initialized = false

        private fun ensureInit() {
            if (initialized) return
            synchronized(this) {
                if (!initialized) {
                    // English / India matches the Rust core's verified config.
                    NewPipe.init(TubeoraDownloader(), Localization("en", "IN"))
                    initialized = true
                }
            }
        }
    }
}
