import { invoke } from '@tauri-apps/api/core'
import { sampleChannel, sampleDetails, sampleSearch, sampleStreams, sampleSuggestions, sampleTrending } from './sample'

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
  audio_streams: { url: string; mime: string; bitrate: number }[]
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

/**
 * When not in Tauri (plain browser / design preview), serve the bundled
 * sample data so the UI can be reviewed. Sample data is clearly labelled
 * in the UI; inside Tauri every call goes to the Rust core.
 */
export async function searchSuggestions(query: string): Promise<string[]> {
  if (!inTauri) return sampleSuggestions(query)
  return invoke<string[]>('search_suggestions', { query })
}

export async function search(query: string): Promise<SearchDto> {
  if (!inTauri) return sampleSearch(query)
  return invoke<SearchDto>('search', { query })
}

export async function trending(): Promise<HomeDto> {
  if (!inTauri) return { videos: sampleTrending, source: 'discover' }
  return invoke<HomeDto>('trending')
}

export async function videoDetails(id: string): Promise<VideoDetailsDto> {
  if (!inTauri) return sampleDetails(id)
  return invoke<VideoDetailsDto>('video_details', { id })
}

export async function playerStreams(id: string): Promise<PlayerStreamsDto> {
  if (!inTauri) return sampleStreams
  return invoke<PlayerStreamsDto>('player_streams', { id })
}

export async function channelVideos(id: string): Promise<ChannelDto> {
  if (!inTauri) return sampleChannel(id)
  return invoke<ChannelDto>('channel_videos', { id })
}

/** Route a stream URL through TubeOra's local proxy (Tauri only). */
export async function proxyUrl(url: string): Promise<string> {
  if (!inTauri) return url
  return invoke<string>('proxy_url', { url })
}

/** Remux a video-only + audio-only pair through the local proxy (Tauri only). */
export async function muxUrl(videoUrl: string, audioUrl: string): Promise<string> {
  if (!inTauri) return videoUrl
  return invoke<string>('mux_url', { videoUrl, audioUrl })
}
