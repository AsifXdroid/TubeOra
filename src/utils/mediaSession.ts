import { bgServiceStop, bgServiceUpdate } from '../api/youtube'

export interface MediaSessionSyncOpts {
  active: boolean
  bgPlayEnabled: boolean
  title: string
  artist: string
  album?: string
  artwork?: string | null
  playing: boolean
  duration?: number | null
  position?: number
  onPlay?: () => void
  onPause?: () => void
  onPrev?: () => void
  onNext?: () => void
  onSeekTo?: (pos: number) => void
}

/**
 * Coordinates OS lock-screen/notification controls (`navigator.mediaSession`)
 * and the Android foreground media service (`bgServiceUpdate` / `bgServiceStop`).
 */
export function syncMediaSession(opts: MediaSessionSyncOpts): void {
  const {
    active,
    bgPlayEnabled,
    title,
    artist,
    album,
    artwork,
    playing,
    duration,
    position,
    onPlay,
    onPause,
    onPrev,
    onNext,
    onSeekTo,
  } = opts

  if (!active || !bgPlayEnabled) {
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'none'
    }
    void bgServiceStop()
    return
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      const artworkArr: MediaImage[] = artwork
        ? [
            { src: artwork, sizes: '512x512', type: 'image/jpeg' },
            { src: artwork, sizes: '256x256', type: 'image/jpeg' },
          ]
        : []
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title || 'TubeOra',
        artist: artist || 'TubeOra',
        album: album || '',
        artwork: artworkArr,
      })
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'

      if (
        typeof navigator.mediaSession.setPositionState === 'function' &&
        duration != null &&
        Number.isFinite(duration) &&
        duration > 0
      ) {
        const pos = Math.min(duration, Math.max(0, position ?? 0))
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: 1,
          position: pos,
        })
      }

      const ms = navigator.mediaSession
      ms.setActionHandler('play', onPlay ?? null)
      ms.setActionHandler('pause', onPause ?? null)
      ms.setActionHandler('previoustrack', onPrev ?? null)
      ms.setActionHandler('nexttrack', onNext ?? null)
      ms.setActionHandler(
        'seekto',
        onSeekTo
          ? (details) => {
              if (typeof details.seekTime === 'number') onSeekTo(details.seekTime)
            }
          : null,
      )
      ms.setActionHandler(
        'seekbackward',
        onSeekTo ? (d) => onSeekTo(Math.max(0, (position ?? 0) - (d.seekOffset ?? 10))) : null,
      )
      ms.setActionHandler(
        'seekforward',
        onSeekTo ? (d) => onSeekTo((position ?? 0) + (d.seekOffset ?? 10)) : null,
      )
    } catch {
      /* MediaSession unsupported or strict browser origin */
    }
  }

  void bgServiceUpdate(title || 'TubeOra', artist || 'TubeOra', playing)
}
