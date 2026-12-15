/**
 * SAMPLE DATA — used only when the UI runs outside Tauri (browser design
 * preview). Inside the app every screen is fed by the Rust core.
 * Entries are labelled "Sample" on purpose; nothing here is live data.
 */
import type { ChannelDto, HomeDto, MusicHomeDto, PlayerStreamsDto, SearchDto, SongDto, VideoDetailsDto, VideoDto } from './youtube'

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

export function sampleHome(nextPage?: string | null): HomeDto {
  const page = nextPage?.startsWith('sample:') ? Number(nextPage.slice('sample:'.length)) || 1 : 1
  const videos = sampleTrending.map((x, i) => {
    const base = sampleTrending[(i + (page - 1) * 3) % sampleTrending.length]
    return page === 1 ? base : { ...base, id: `${base.id}-p${page}`, title: `${base.title} · page ${page}` }
  })
  return { videos, source: 'discover', next_page: `sample:${page + 1}` }
}

export function sampleSuggestions(q: string): string[] {
  if (!q.trim()) return []
  return [`${q} tutorial`, `${q} explained`, `${q} full video`, `${q} live`, `${q} review`]
}

export function sampleSearch(
  q: string,
  filter: string = 'all',
  nextPage?: string | null,
): SearchDto {
  const page = nextPage?.startsWith('sample:') ? Number(nextPage.slice('sample:'.length)) || 1 : 1
  let videos = sampleTrending.map((x) => ({
    ...x,
    id: page === 1 ? x.id : `${x.id}-s${page}`,
    title: `Sample — ${q}: ${x.title.replace('Sample — ', '')}${page > 1 ? ` · page ${page}` : ''}`,
  }))
  if (filter === 'views') videos = [...videos].sort((a, b) => (b.view_count ?? 0) - (a.view_count ?? 0))
  if (filter === 'short') videos = videos.filter((v) => (v.duration_secs ?? 0) <= 240)
  if (filter === 'long') videos = videos.filter((v) => (v.duration_secs ?? 0) > 1200)
  if (filter === 'live') videos = videos.filter((v) => v.is_live)
  return {
    videos: filter === 'channels' ? [] : videos,
    channels:
      filter === 'videos' || page > 1
        ? []
        : [
            {
              id: 'sample-Sample Studio',
              name: 'Sample Studio',
              handle: '@samplestudio',
              avatar: null,
              subscriber_count: 412000,
            },
          ],
    corrected_query: null,
    next_page: page < 3 ? `sample:${page + 1}` : null,
  }
}

export function sampleDetails(id: string): VideoDetailsDto {
  const baseId = id.replace(/-p\d+$/, '')
  const base = sampleTrending.find((x) => x.id === baseId) ?? sampleTrending[0]
  return {
    id,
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

export function sampleChannel(id: string, nextPage?: string | null): ChannelDto {
  const page = nextPage?.startsWith('sample:') ? Number(nextPage.slice('sample:'.length)) || 1 : 1
  const matched = sampleTrending.filter((x) => x.channel_id === id)
  const name = matched[0]?.channel_name ?? (id.startsWith('sample-') ? id.slice('sample-'.length) : 'Sample Studio')
  const handle = `@${name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'samplestudio'}`
  const baseList = matched.length ? matched : sampleTrending
  const videos =
    page === 1
      ? baseList
      : baseList.map((x) => ({ ...x, id: `${x.id}-c${page}`, title: `${x.title} · page ${page}` }))
  return {
    id,
    name,
    handle,
    avatar: null,
    banner: null,
    subscriber_count: 412000,
    video_count: matched.length || sampleTrending.length,
    description: `${name} — sample channel shown in browser preview mode.`,
    videos,
    next_page: page < 3 ? `sample:${page + 1}` : null,
  }
}

const sampleSongsList: SongDto[] = [
  {
    id: 'sample-song-1',
    title: 'Midnight Glass',
    artist: 'Aria Nova',
    artist_id: 'sample-artist-1',
    album: 'Afterglow EP',
    thumbnail: null,
    duration_secs: 214,
    plays_text: 'Afterglow EP',
  },
  {
    id: 'sample-song-2',
    title: 'Neon Monsoon',
    artist: 'Kabir Sen',
    artist_id: 'sample-artist-2',
    album: 'City Lights',
    thumbnail: null,
    duration_secs: 196,
    plays_text: 'City Lights',
  },
  {
    id: 'sample-song-3',
    title: 'Horizon Drift',
    artist: 'LoFi Harbor',
    artist_id: 'sample-artist-3',
    album: 'Quiet Hours',
    thumbnail: null,
    duration_secs: 168,
    plays_text: 'Quiet Hours',
  },
]

export function sampleMusicHome(seeds: string[]): MusicHomeDto {
  return {
    sections: [
      ...(seeds.length
        ? [{ title: 'Recommended For You', songs: sampleSongsList.slice().reverse() }]
        : []),
      { title: 'Quick Picks', songs: sampleSongsList },
    ],
  }
}

export function sampleMusicSearch(query: string): SongDto[] {
  const q = query.trim().toLowerCase()
  const matched = sampleSongsList.filter(
    (s) => s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q),
  )
  return matched.length ? matched : sampleSongsList
}

export function sampleMusicRecommend(_seeds: string[]): SongDto[] {
  return sampleSongsList
}
