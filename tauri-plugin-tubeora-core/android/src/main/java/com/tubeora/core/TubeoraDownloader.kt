// SPDX-License-Identifier: GPL-3.0-or-later

package com.tubeora.core

import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * OkHttp-backed [Downloader] for NewPipeExtractor.
 *
 * Mirrors what the NewPipe app does: a Firefox-Android user agent, the
 * request's own headers applied verbatim (the extractor already folds the
 * localization `Accept-Language` header into [Request.headers] when
 * automatic localization headers are on), and HTTP 429 mapped to
 * [ReCaptchaException] so the extractor surfaces YouTube's bot check
 * instead of a generic failure.
 */
class TubeoraDownloader : Downloader() {

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(45, TimeUnit.SECONDS)
        .build()

    @Throws(IOException::class, ReCaptchaException::class)
    override fun execute(request: Request): Response {
        val builder = okhttp3.Request.Builder().url(request.url())

        val headers = request.headers()
        var hasUserAgent = false
        var hasAcceptLanguage = false
        for ((name, values) in headers) {
            if (name.equals("User-Agent", ignoreCase = true)) hasUserAgent = true
            if (name.equals("Accept-Language", ignoreCase = true)) hasAcceptLanguage = true
            for (value in values) {
                builder.addHeader(name, value)
            }
        }
        if (!hasUserAgent) {
            builder.header("User-Agent", USER_AGENT)
        }
        if (!hasAcceptLanguage) {
            // Request already carries Accept-Language when the extractor asked
            // for automatic localization headers; this covers requests built
            // without them but with a localization attached.
            request.localization()?.let { localization ->
                val language = localization.languageCode
                if (!language.isNullOrEmpty()) {
                    builder.header("Accept-Language", language)
                }
            }
        }

        val method = request.httpMethod().uppercase()
        val data = request.dataToSend()
        val body = when {
            method == "GET" || method == "HEAD" -> null
            data != null -> data.toRequestBody("application/octet-stream".toMediaTypeOrNull())
            else -> ByteArray(0).toRequestBody(null)
        }
        builder.method(method, body)

        client.newCall(builder.build()).execute().use { response ->
            if (response.code == 429) {
                throw ReCaptchaException("reCaptcha Challenge requested", request.url())
            }
            val responseBody = runCatching { response.body.string() }.getOrDefault("")
            return Response(
                response.code,
                response.message,
                response.headers.toMultimap(),
                responseBody,
                response.request.url.toString()
            )
        }
    }

    companion object {
        // Current Firefox for Android UA, same family NewPipe ships.
        const val USER_AGENT: String =
            "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0"
    }
}
