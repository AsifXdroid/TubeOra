import type { SongDto, VideoDto } from '../api/youtube'

export type Screen =
  | { kind: 'home' }
  | { kind: 'songs' }
  | { kind: 'suggest'; query: string }
  | { kind: 'search'; query: string }
  | { kind: 'watch'; id: string }
  | { kind: 'channel'; id: string }
  | { kind: 'library' }
  | { kind: 'settings' }

export type NavTab = 'home' | 'songs' | 'library' | 'settings'

export type LibraryState = {
  history: VideoDto[]
  favorites: VideoDto[]
}

export interface SongAlbum {
  id: string
  name: string
  createdAt: number
  songs: SongDto[]
}

export type MusicRepeatMode = 'off' | 'all' | 'one'

export const ACCENT_RED = '#FF3B30'

export function fmtViews(n: number | null | undefined): string {
  if (n == null) return ''
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B views`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M views`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K views`
  return `${n} views`
}

export function fmtCount(n: number | null | undefined): string {
  if (n == null) return ''
  return fmtViews(n).replace(' views', '')
}

export function fmtDur(s: number | null | undefined): string {
  if (s == null) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`
}

export function statsLine(v: VideoDto): string {
  return [fmtViews(v.view_count), v.published_text].filter(Boolean).join(' · ')
}

export function loadLibrary(): LibraryState {
  try {
    const raw = localStorage.getItem('tubeora-library')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && Array.isArray(parsed.history) && Array.isArray(parsed.favorites)) {
        return parsed
      }
    }
  } catch {
    /* storage unavailable */
  }
  return { history: [], favorites: [] }
}

export function saveLibrary(lib: LibraryState): void {
  try {
    localStorage.setItem('tubeora-library', JSON.stringify(lib))
  } catch {
    /* storage unavailable */
  }
}

export function loadLikes(): Set<string> {
  try {
    const raw = localStorage.getItem('tubeora-likes')
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) return new Set(arr)
    }
  } catch {
    /* storage unavailable */
  }
  return new Set()
}

export function saveLikes(likes: Set<string>): void {
  try {
    localStorage.setItem('tubeora-likes', JSON.stringify([...likes]))
  } catch {
    /* storage unavailable */
  }
}

export interface SubChannel {
  id: string
  name: string
  avatar: string | null
  handle: string | null
}

export function loadSubsMap(): Record<string, SubChannel> {
  try {
    const rawV2 = localStorage.getItem('tubeora-subs-v2')
    if (rawV2) {
      const parsed = JSON.parse(rawV2)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, SubChannel>
      }
    }
    const raw = localStorage.getItem('tubeora-subs')
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) {
        const migrated: Record<string, SubChannel> = {}
        for (const id of arr) {
          if (typeof id === 'string' && id) {
            migrated[id] = { id, name: id, avatar: null, handle: null }
          }
        }
        return migrated
      }
    }
  } catch {
    /* storage unavailable */
  }
  return {}
}

export function saveSubsMap(map: Record<string, SubChannel>): void {
  try {
    localStorage.setItem('tubeora-subs-v2', JSON.stringify(map))
    localStorage.setItem('tubeora-subs', JSON.stringify(Object.keys(map)))
  } catch {
    /* storage unavailable */
  }
}

export interface PlaybackProgress {
  position: number
  duration: number
  updatedAt: number
}

export function loadAllProgress(): Record<string, PlaybackProgress> {
  try {
    const raw = localStorage.getItem('tubeora-progress')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, PlaybackProgress>
    }
  } catch {
    /* storage unavailable */
  }
  return {}
}

export function loadPlaybackProgress(id: string): number {
  const entry = loadAllProgress()[id]
  if (!entry || !Number.isFinite(entry.position)) return 0
  if (entry.duration > 10 && entry.position >= entry.duration - 5) return 0
  return Math.max(0, entry.position)
}

export function savePlaybackProgress(id: string, position: number, duration: number): void {
  if (!id || !Number.isFinite(position) || position < 2) return
  try {
    const map = loadAllProgress()
    map[id] = { position, duration: Number.isFinite(duration) ? duration : 0, updatedAt: Date.now() }
    const entries = Object.entries(map)
    if (entries.length > 60) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      localStorage.setItem('tubeora-progress', JSON.stringify(Object.fromEntries(entries.slice(0, 60))))
    } else {
      localStorage.setItem('tubeora-progress', JSON.stringify(map))
    }
  } catch {
    /* storage unavailable */
  }
}

export function loadBgPlayEnabled(): boolean {
  try {
    const v = localStorage.getItem('tubeora-bg-play')
    return v === null ? true : v === '1'
  } catch {
    return true
  }
}

export function saveBgPlayEnabled(on: boolean): void {
  try {
    localStorage.setItem('tubeora-bg-play', on ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
}

export function loadSongAlbums(): SongAlbum[] {
  try {
    const raw = localStorage.getItem('tubeora-song-albums')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {
    /* storage unavailable */
  }
  return []
}

export function saveSongAlbums(albums: SongAlbum[]): void {
  try {
    localStorage.setItem('tubeora-song-albums', JSON.stringify(albums))
  } catch {
    /* storage unavailable */
  }
}

export function loadLikedSongs(): SongDto[] {
  try {
    const raw = localStorage.getItem('tubeora-liked-songs')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {
    /* storage unavailable */
  }
  return []
}

export function saveLikedSongs(songs: SongDto[]): void {
  try {
    localStorage.setItem('tubeora-liked-songs', JSON.stringify(songs))
  } catch {
    /* storage unavailable */
  }
}

export function loadRecentSongs(): SongDto[] {
  try {
    const raw = localStorage.getItem('tubeora-recent-songs')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {
    /* storage unavailable */
  }
  return []
}

export function saveRecentSongs(songs: SongDto[]): void {
  try {
    localStorage.setItem('tubeora-recent-songs', JSON.stringify(songs.slice(0, 30)))
  } catch {
    /* storage unavailable */
  }
}

export function buildTasteSeeds(
  likedSongs: SongDto[],
  albums: SongAlbum[],
  recentSongs: SongDto[],
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (id?: string) => {
    if (id && id.length === 11 && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  for (const s of likedSongs) push(s.id)
  for (const alb of albums) {
    for (const s of alb.songs) push(s.id)
  }
  for (const s of recentSongs) push(s.id)
  return out.slice(0, 6)
}
