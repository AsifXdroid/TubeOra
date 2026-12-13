import { invoke } from '@tauri-apps/api/core'
import { sampleChannel, sampleDetails, sampleHome, sampleSearch, sampleStreams, sampleSuggestions } from './sample'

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
export const isDevBridge = devBridgeUrl !== null

async function bridgeGet<T>(path: string): Promise<T> {
  const res = await fetch(`${devBridgeUrl}${path}`)
  if (!res.ok) {
    let detail = ''
    try {
      const body = (await res.json()) as { error?: string }
      detail = body.error ? `: ${body.error}` : ''
    } catch { /* non-JSON error body */ }
    throw new Error(`Live Lab bridge ${res.status}${detail}`)
  }
  return (await res.json()) as T
}

/**
 * When not in Tauri and no dev bridge is configured (plain browser /
 * design preview), serve the bundled sample data so the UI can be
 * reviewed. Sample data is clearly labelled in the UI; inside Tauri
 * every call goes to the Rust core.
 */
export async function searchSuggestions(query: string): Promise<string[]> {
  if (isDevBridge) return bridgeGet<string[]>(`/api/suggestions?q=${encodeURIComponent(query)}`)
  if (!inTauri) return sampleSuggestions(query)
  return invoke<string[]>('search_suggestions', { query })
}

export type SearchFilterId = 'all' | 'videos' | 'channels' | 'newest' | 'views' | 'today' | 'short' | 'long' | 'live'

export async function search(query: string, filter: SearchFilterId = 'all'): Promise<SearchDto> {
  if (isDevBridge) return bridgeGet<SearchDto>(`/api/search?q=${encodeURIComponent(query)}&filter=${filter}`)
  if (!inTauri) return sampleSearch(query, filter)
  return invoke<SearchDto>('search', { query, filter })
}

export async function trending(nextPage?: string | null): Promise<HomeDto> {
  if (isDevBridge) {
    return bridgeGet<HomeDto>(nextPage ? `/api/home?next=${encodeURIComponent(nextPage)}` : '/api/home')
  }
  if (!inTauri) return sampleHome(nextPage)
  return invoke<HomeDto>('trending', { nextPage: nextPage ?? null })
}

export async function videoDetails(id: string): Promise<VideoDetailsDto> {
  if (isDevBridge) return bridgeGet<VideoDetailsDto>(`/api/details?id=${encodeURIComponent(id)}`)
  if (!inTauri) return sampleDetails(id)
  return invoke<VideoDetailsDto>('video_details', { id })
}

// Fix G18: dedupe in-flight stream requests per video. React
// StrictMode double-invokes effects in dev and the player may
// retry while a fetch is pending; without this, /api/streams
// fired 2–3× per load. Concurrent callers share one request;
// the entry clears when it settles (stream URLs expire, so no
// long-lived caching here).
const streamsInFlight = new Map<string, Promise<PlayerStreamsDto>>()

export function playerStreams(id: string): Promise<PlayerStreamsDto> {
  const pending = streamsInFlight.get(id)
  if (pending) return pending
  const req = (async (): Promise<PlayerStreamsDto> => {
    if (isDevBridge) return bridgeGet<PlayerStreamsDto>(`/api/streams?id=${encodeURIComponent(id)}`)
    if (!inTauri) return sampleStreams
    return invoke<PlayerStreamsDto>('player_streams', { id })
  })()
  streamsInFlight.set(id, req)
  const clear = () => { if (streamsInFlight.get(id) === req) streamsInFlight.delete(id) }
  req.then(clear, clear)
  return req
}

export async function channelVideos(id: string): Promise<ChannelDto> {
  if (isDevBridge) return bridgeGet<ChannelDto>(`/api/channel?id=${encodeURIComponent(id)}`)
  if (!inTauri) return sampleChannel(id)
  return invoke<ChannelDto>('channel_videos', { id })
}

/** Route a stream URL through TubeOra's local proxy (Tauri or Live Lab bridge). */
export async function proxyUrl(url: string): Promise<string> {
  if (isDevBridge) return `${devBridgeUrl}/api/proxy?url=${encodeURIComponent(url)}`
  if (!inTauri) return url
  return invoke<string>('proxy_url', { url })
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
  if (isDevBridge) return `${devBridgeUrl}/api/mux?video=${encodeURIComponent(videoUrl)}&audio=${encodeURIComponent(audioUrl)}&start=${start.toFixed(3)}`
  if (!inTauri) return videoUrl
  return invoke<string>('mux_url', { videoUrl, audioUrl, startSecs: start })
}
