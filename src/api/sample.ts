/**
 * SAMPLE DATA — used only when the UI runs outside Tauri (browser design
 * preview). Inside the app every screen is fed by the Rust core.
 * Entries are labelled "Sample" on purpose; nothing here is live data.
 */
import type { ChannelDto, PlayerStreamsDto, SearchDto, VideoDetailsDto, VideoDto } from './youtube'

function v(id: string, title: string, channel: string, views: number, dur: number, pub: string): VideoDto {
  return {
    id,
    title,
    thumbnail: null,
    duration_secs: dur,
    channel_id: `sample-${channel}`,
    channel_name: channel,
    channel_avatar: null,
    view_count: views,
    published_text: pub,
    is_live: false,
    is_short: false,
  }
}

export const sampleTrending: VideoDto[] = [
  v('sample1', 'Sample — Designing Liquid Glass interfaces', 'Sample Studio', 1284000, 754, '2 days ago'),
  v('sample2', 'Sample — Rust in 100 seconds, then in depth', 'Sample Code', 842000, 612, '5 hours ago'),
  v('sample3', 'Sample — How CT scanners build an image', 'Sample Science', 391000, 923, '1 week ago'),
  v('sample4', 'Sample — Lo-fi beats mix', 'Sample Waves', 5600000, 3600, '3 weeks ago'),
  v('sample5', 'Sample — Building a tiny video player', 'Sample Code', 203000, 488, '12 hours ago'),
  v('sample6', 'Sample — How X-ray imaging works', 'Sample Science', 97000, 655, '4 days ago'),
  v('sample7', 'Sample — Tauri apps on Android, honestly', 'Sample Studio', 456000, 831, '1 day ago'),
  v('sample8', 'Sample — InnerTube explained simply', 'Sample Waves', 678000, 702, '6 days ago'),
]

export function sampleSuggestions(q: string): string[] {
  if (!q.trim()) return []
  return [`${q} tutorial`, `${q} explained`, `${q} full video`, `${q} live`, `${q} review`]
}

export function sampleSearch(q: string): SearchDto {
  return {
    videos: sampleTrending.map((x) => ({ ...x, title: `Sample — ${q}: ${x.title.replace('Sample — ', '')}` })),
    channels: [
      { id: 'sample-Sample Studio', name: 'Sample Studio', handle: '@samplestudio', avatar: null, subscriber_count: 412000 },
    ],
    corrected_query: null,
  }
}

export function sampleDetails(id: string): VideoDetailsDto {
  const base = sampleTrending.find((x) => x.id === id) ?? sampleTrending[0]
  return {
    id: base.id,
    title: base.title,
    description:
      'Sample description shown only in the browser design preview.\n\nInside TubeOra this text, the view count and the recommendations all come live from the Rust core (RustyPipe).',
    channel_id: base.channel_id ?? 'sample',
    channel_name: base.channel_name ?? 'Sample',
    channel_avatar: null,
    subscriber_count: 412000,
    view_count: base.view_count ?? 0,
    like_count: 18200,
    published_text: base.published_text,
    is_live: false,
    recommended: sampleTrending.filter((x) => x.id !== base.id),
  }
}

export const sampleStreams: PlayerStreamsDto = {
  progressive: null,
  video_streams: [],
  video_only_streams: [],
  audio_streams: [],
  hls_manifest_url: null,
  expires_in_seconds: 0,
}

export function sampleChannel(id: string): ChannelDto {
  return {
    id,
    name: 'Sample Studio',
    handle: '@samplestudio',
    avatar: null,
    banner: null,
    subscriber_count: 412000,
    video_count: 128,
    description: 'Sample channel shown only in the browser design preview.',
    videos: sampleTrending,
  }
}
