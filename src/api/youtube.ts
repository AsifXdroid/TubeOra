import { invoke } from '@tauri-apps/api/core'
import {
  sampleChannel,
  sampleDetails,
  sampleHome,
  sampleMusicHome,
  sampleMusicRecommend,
  sampleMusicSearch,
  sampleSearch,
  sampleStreams,
  sampleSuggestions,
} from './sample'

export interface VideoDto {
  id: string
  title: string
  thumbnail: string | null
  duration_secs: number | null
  channel_id: string | null
  channel_name: string | null
  channel_avatar: string | null
  view_count: number | null
  published_text: string | null
  is_live: boolean
  is_short: boolean
}

export interface HomeDto {
  videos: VideoDto[]
  /** "trending" = real YouTube trending; "discover" = category-search fallback */
  source: string
  /** Opaque continuation for the next Home page; null when exhausted. */
  next_page: string | null
}

export interface ChannelHitDto {
  id: string
  name: string
  handle: string | null
  avatar: string | null
  subscriber_count: number | null
}

export interface SearchDto {
  videos: VideoDto[]
  channels: ChannelHitDto[]
  corrected_query: string | null
  next_page?: string | null
}

export interface VideoDetailsDto {
  id: string
  title: string
  description: string
  channel_id: string
  channel_name: string
  channel_avatar: string | null
  subscriber_count: number | null
  view_count: number
  like_count: number | null
  published_text: string | null
  is_live: boolean
  recommended: VideoDto[]
}

export interface StreamDto {
  url: string
  quality: string
  width: number
  height: number
  fps: number
  mime: string
  bitrate: number
  has_audio: boolean
}

export interface PlayerStreamsDto {
  progressive: StreamDto | null
  video_streams: StreamDto[]
  video_only_streams: StreamDto[]
  audio_streams: { url: string; mime: string; bitrate: number; language?: string | null; is_original?: boolean; is_default?: boolean }[]
  hls_manifest_url: string | null
  expires_in_seconds: number
  duration_secs?: number | null
}

export interface ChannelDto {
  id: string
  name: string
  handle: string | null
  avatar: string | null
  banner: string | null
  subscriber_count: number | null
  video_count: number | null
  description: string
  videos: VideoDto[]
  next_page?: string | null
}

export interface SongDto {
  id: string
  title: string
  artist: string
  artist_id: string | null
  album: string | null
  thumbnail: string | null
  duration_secs: number | null
  plays_text: string | null
}

export interface MusicSectionDto {
  title: string
  songs: SongDto[]
}

export interface MusicHomeDto {
  sections: MusicSectionDto[]
}

/** True when running inside the Tauri shell (real core available). */
export const inTauri =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** True inside the Android Tauri shell (NewPipe core + native player live there). */
export const isAndroid =
  inTauri && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
export const isAndroidTauri = isAndroid

/** Which extraction engine serves data commands (core switch, 2026-12-13). */
export type ExtractionBackend = 'newpipe' | 'rust'

/**
 * Live Lab dev bridge (see DEV_LOOP.md): when the page runs in a plain
 * browser AND VITE_TUBEORA_DEV_BRIDGE is set (`npm run dev:lab`), calls
 * go to the local dev bridge, which serves the real Rust core over
 * HTTP — real data and real playback in the browser. The variable is
 * absent in production builds, and bridge mode never activates inside
 * Tauri, so shipped behaviour is unchanged.
 */
const devBridgeRaw = !inTauri ? import.meta.env.VITE_TUBEORA_DEV_BRIDGE : undefined
export const devBridgeUrl: string | null = devBridgeRaw ? devBridgeRaw.replace(/\/+$/, '') : null
export let isDevBridge = devBridgeUrl !== null

const extraBridgesRaw = !inTauri ? import.meta.env.VITE_TUBEORA_FALLBACK_BRIDGES : undefined
const extraBridgeList: string[] = extraBridgesRaw
  ? String(extraBridgesRaw)
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  : []

function bridgeOrigins(): string[] {
  const primary = devBridgeUrl ?? ''
  const isLocalHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  const list = [
    primary,
    ...(isLocalHost && import.meta.env.DEV ? ['http://127.0.0.1:1422', 'http://127.0.0.1:1421'] : []),
    ...extraBridgeList,
  ]
  return [...new Set(list)]
}

let bridgeProbePromise: Promise<boolean> | null = null
async function hasBridge(): Promise<boolean> {
  if (isDevBridge) return true
  if (inTauri || !import.meta.env.DEV) return false
  if (!bridgeProbePromise) {
    bridgeProbePromise = (async () => {
      for (const origin of bridgeOrigins()) {
        try {
          const r = await fetch(`${origin}/api/health`)
          if (r.ok) {
            isDevBridge = true
            return true
          }
        } catch {
          /* try next bridge */
        }
      }
      bridgeProbePromise = null
      return false
    })()
  }
  return bridgeProbePromise
}

function bridgeBase(): string {
  return devBridgeUrl ?? ''
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function withAutoRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (i < retries) await sleep(500 * (i + 1) + (i > 0 ? 300 : 0))
    }
  }
  throw lastErr
}

async function bridgeGet<T>(path: string): Promise<T> {
  let lastErr: Error = new Error('All Live Lab bridges failed')
  for (const origin of bridgeOrigins()) {
    try {
      const res = await fetch(`${origin}${path}`)
      if (res.ok) {
        return (await res.json()) as T
      }
      let detail = ''
      try {
        const body = (await res.json()) as { error?: string }
        detail = body.error ? `: ${body.error}` : ''
      } catch { /* non-JSON error body */ }
      lastErr = new Error(`Live Lab bridge ${res.status}${detail}`)
      // Continue falling back across other bridges on 5xx / 404.
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastErr
}

export async function searchSuggestions(query: string): Promise<string[]> {
  try {
    if (await hasBridge()) return await bridgeGet<string[]>(`/api/suggestions?q=${encodeURIComponent(query)}`)
    if (!inTauri) return sampleSuggestions(query)
    return await invoke<string[]>('search_suggestions', { query })
  } catch {
    return []
  }
}

export type SearchFilterId = 'all' | 'videos' | 'channels' | 'newest' | 'views' | 'today' | 'short' | 'long' | 'live'

export async function search(
  query: string,
  filter: SearchFilterId = 'all',
  nextPage?: string | null,
): Promise<SearchDto> {
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      const nextQ = nextPage ? `&next=${encodeURIComponent(nextPage)}` : ''
      return bridgeGet<SearchDto>(
        `/api/search?q=${encodeURIComponent(query)}&filter=${filter}${nextQ}`,
      )
    }
    if (!inTauri) return sampleSearch(query, filter, nextPage)
    return invoke<SearchDto>('search', { query, filter, nextPage: nextPage ?? null })
  })
}

export async function trending(nextPage?: string | null): Promise<HomeDto> {
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      return bridgeGet<HomeDto>(nextPage ? `/api/home?next=${encodeURIComponent(nextPage)}` : '/api/home')
    }
    if (!inTauri) return sampleHome(nextPage)
    return invoke<HomeDto>('trending', { nextPage: nextPage ?? null })
  })
}

export async function videoDetails(id: string): Promise<VideoDetailsDto> {
  return withAutoRetry(async () => {
    if (await hasBridge()) return bridgeGet<VideoDetailsDto>(`/api/details?id=${encodeURIComponent(id)}`)
    if (!inTauri) return sampleDetails(id)
    return invoke<VideoDetailsDto>('video_details', { id })
  })
}

const streamsInFlight = new Map<string, Promise<PlayerStreamsDto>>()

export function playerStreams(id: string, fresh = false): Promise<PlayerStreamsDto> {
  if (!fresh) {
    const pending = streamsInFlight.get(id)
    if (pending) return pending
  }
  const req = withAutoRetry(async (): Promise<PlayerStreamsDto> => {
    if (await hasBridge()) {
      const fbQ = fresh ? '&fallback=1' : ''
      return bridgeGet<PlayerStreamsDto>(`/api/streams?id=${encodeURIComponent(id)}${fbQ}`)
    }
    if (!inTauri) return sampleStreams
    return invoke<PlayerStreamsDto>('player_streams', { id, preferFallback: fresh })
  }, 1)
  if (!fresh) streamsInFlight.set(id, req)
  const clear = () => { if (streamsInFlight.get(id) === req) streamsInFlight.delete(id) }
  req.then(clear, clear)
  return req
}

export async function channelVideos(
  id: string,
  nextPage?: string | null,
): Promise<ChannelDto> {
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      const nextQ = nextPage ? `&next=${encodeURIComponent(nextPage)}` : ''
      return bridgeGet<ChannelDto>(`/api/channel?id=${encodeURIComponent(id)}${nextQ}`)
    }
    if (!inTauri) return sampleChannel(id, nextPage)
    return invoke<ChannelDto>('channel_videos', { id, nextPage: nextPage ?? null })
  })
}

export async function musicHome(seeds: string[] = []): Promise<MusicHomeDto> {
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      const q = seeds.length ? `?seeds=${encodeURIComponent(seeds.join(','))}` : ''
      return bridgeGet<MusicHomeDto>(`/api/music/home${q}`)
    }
    if (!inTauri) return sampleMusicHome(seeds)
    return invoke<MusicHomeDto>('music_home', { seeds: seeds.length ? seeds : null })
  })
}

export async function musicSearch(query: string): Promise<SongDto[]> {
  if (!query.trim()) return []
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      return bridgeGet<SongDto[]>(`/api/music/search?q=${encodeURIComponent(query)}`)
    }
    if (!inTauri) return sampleMusicSearch(query)
    return invoke<SongDto[]>('music_search', { query })
  })
}

export async function musicRecommend(seeds: string[]): Promise<SongDto[]> {
  return withAutoRetry(async () => {
    if (await hasBridge()) {
      const q = seeds.length ? `?seeds=${encodeURIComponent(seeds.join(','))}` : ''
      return bridgeGet<SongDto[]>(`/api/music/recommend${q}`)
    }
    if (!inTauri) return sampleMusicRecommend(seeds)
    return invoke<SongDto[]>('music_recommend', { seeds: seeds.length ? seeds : null })
  })
}

export async function bgServiceUpdate(
  title: string,
  artist: string,
  playing: boolean,
): Promise<void> {
  if (!inTauri) return
  try {
    await invoke('bg_service_update', { title, artist, playing })
  } catch {
    /* non-fatal outside Android */
  }
}

export async function bgServiceStop(): Promise<void> {
  if (!inTauri) return
  try {
    await invoke('bg_service_stop')
  } catch {
    /* non-fatal outside Android */
  }
}

export interface ProxyCapabilities {
  has_ffmpeg: boolean
  port: number
}

let cachedCaps: Promise<ProxyCapabilities> | null = null
let cachedCapsAt = 0
let proxyBridgeOrigin: string | null = null

export function proxyCapabilities(): Promise<ProxyCapabilities> {
  if (!cachedCaps || Date.now() - cachedCapsAt > 10_000) {
    cachedCapsAt = Date.now()
    cachedCaps = (async () => {
      if (await hasBridge()) {
        for (const origin of bridgeOrigins()) {
          try {
            const res = await fetch(`${origin}/api/capabilities`)
            if (!res.ok) continue
            const caps = (await res.json()) as ProxyCapabilities
            if (caps.port > 0) {
              proxyBridgeOrigin = origin
              return caps
            }
          } catch {
            /* try next bridge */
          }
        }
        proxyBridgeOrigin = null
        return { has_ffmpeg: false, port: 0 }
      }
      if (!inTauri) return { has_ffmpeg: false, port: 0 }
      try {
        return await invoke<ProxyCapabilities>('proxy_capabilities')
      } catch {
        return { has_ffmpeg: false, port: 0 }
      }
    })()
  }
  return cachedCaps
}

/** Extract a YouTube video ID if the user pasted a watch/shorts/youtu.be URL. */
export function extractVideoId(input: string): string | null {
  const s = input.trim()
  if (!s) return null
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})/,
  ]
  for (const re of patterns) {
    const m = s.match(re)
    if (m?.[1]) return m[1]
  }
  return null
}

/** Route a stream URL through TubeOra's local proxy (Tauri or Live Lab bridge). */
export async function proxyUrl(url: string): Promise<string> {
  if (await hasBridge()) {
    const caps = await proxyCapabilities()
    if (caps.port > 0 && proxyBridgeOrigin !== null) {
      return `${proxyBridgeOrigin}/api/proxy?url=${encodeURIComponent(url)}`
    }
    return url
  }
  if (!inTauri) return url
  return invoke<string>('proxy_url', { url })
}

export async function hlsUrl(url: string): Promise<string> {
  if (await hasBridge()) {
    const caps = await proxyCapabilities()
    if (caps.port > 0 && proxyBridgeOrigin !== null) {
      return `${proxyBridgeOrigin}/api/hls?url=${encodeURIComponent(url)}`
    }
    return url
  }
  if (!inTauri) return url
  return invoke<string>('hls_url', { url })
}

/**
 * Extraction-core switch. The Rust router persists the choice in
 * `backend.txt` (NewPipe default on Android, Rust on desktop).
 * Dev bridge always serves the Rust core; sample preview echoes the
 * requested value so the settings toggle stays reviewable.
 */
/** The switch only takes effect inside the app (Android NewPipe /
 *  desktop Rust router). Web builds always serve the Rust core, so
 *  the control is disabled there with a plain explanation (G2). */
export const backendSwitchSupported = inTauri

export async function getBackend(): Promise<ExtractionBackend> {
  if (!inTauri) return 'rust'
  const b = await invoke<string>('get_backend')
  return b === 'newpipe' ? 'newpipe' : 'rust'
}

export async function setBackend(b: ExtractionBackend): Promise<string> {
  if (isDevBridge) return 'rust'
  if (!inTauri) return b
  return invoke<string>('set_backend', { backend: b })
}

/*
 * Native Media3 player bridge (Step 2). The Rust commands are
 * registered stubs in Step 1 ("Media3 playback phase pending"), and
 * nothing calls these yet — the WebView <video> path stays the only
 * playback path until Step 2 wires them. Rect coordinates are
 * physical pixels: callers multiply CSS px by devicePixelRatio.
 */
export async function nativePlayerPlay(videoUrl: string | null, audioUrl: string | null, hlsUrl: string | null): Promise<void> {
  if (!isAndroid) return
  await invoke('player_play', { videoUrl, audioUrl, hlsUrl })
}

export async function nativePlayerPause(): Promise<void> {
  if (!isAndroid) return
  await invoke('player_pause')
}

export async function nativePlayerResume(): Promise<void> {
  if (!isAndroid) return
  await invoke('player_resume')
}

export async function nativePlayerSeek(positionMs: number): Promise<void> {
  if (!isAndroid) return
  await invoke('player_seek', { positionMs: Math.max(0, Math.round(positionMs)) })
}

export async function nativePlayerStop(): Promise<void> {
  if (!isAndroid) return
  await invoke('player_stop')
}

export async function nativePlayerSetRect(x: number, y: number, width: number, height: number, visible: boolean): Promise<void> {
  if (!isAndroid) return
  await invoke('player_set_rect', { x, y, width, height, visible })
}

/**
 * Remux a video-only + audio-only pair through the local proxy (Tauri or
 * Live Lab bridge). `startSecs` (Fix A) remuxes from that offset — the
 * seek/resume path for muxed streams; 0 starts at the beginning.
 */
export async function muxUrl(videoUrl: string, audioUrl: string, startSecs = 0): Promise<string> {
  const start = Math.max(0, startSecs)
  if (await hasBridge()) {
    const caps = await proxyCapabilities()
    if (caps.port > 0 && proxyBridgeOrigin !== null) {
      return `${proxyBridgeOrigin}/api/mux?video=${encodeURIComponent(videoUrl)}&audio=${encodeURIComponent(audioUrl)}&start=${start.toFixed(3)}`
    }
    return videoUrl
  }
  if (!inTauri) return videoUrl
  return invoke<string>('mux_url', { videoUrl, audioUrl, startSecs: start })
}
