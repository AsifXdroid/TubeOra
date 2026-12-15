import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import {
  hlsUrl,
  inTauri,
  isDevBridge,
  musicRecommend,
  playerStreams,
  proxyCapabilities,
  proxyUrl,
  type PlayerStreamsDto,
  type SongDto,
} from '../api/youtube'
import { haptic } from '../haptics'
import { ACCENT_RED, fmtDur, type MusicRepeatMode } from '../types/tubeora'
import { syncMediaSession } from '../utils/mediaSession'
import { GlassButton } from './ui/GlassPrimitives'

export interface SongPlayerHandle {
  pause: () => void
}

async function buildAudioCandidates(
  p: PlayerStreamsDto,
  preferDirect = false,
): Promise<string[]> {
  const candidates: string[] = []
  const push = async (raw: string | null | undefined, isHls = false) => {
    if (!raw) return
    let resolved = raw
    if (inTauri || isDevBridge) {
      if (isHls) {
        const caps = await proxyCapabilities()
        const probe = typeof document !== 'undefined' ? document.createElement('audio') : null
        const nativeHls = probe?.canPlayType('application/vnd.apple.mpegurl') !== ''
        resolved = caps.has_ffmpeg && !nativeHls ? await hlsUrl(raw) : await proxyUrl(raw)
      } else {
        resolved = await proxyUrl(raw)
      }
    }
    if (!candidates.includes(resolved)) candidates.push(resolved)
  }

  const audioSorted = p.audio_streams
    .slice()
    .sort((a, b) => {
      const score = (x: PlayerStreamsDto['audio_streams'][number]) =>
        (x.is_original === false || x.url.includes('dubbed-auto') ? -1_000_000_000 : 0) +
        (x.mime.includes('mp4a') ? 100_000_000 : 0) +
        (x.is_default ? 10_000_000 : 0) +
        x.bitrate
      return score(b) - score(a)
    })

  if (!preferDirect) {
    for (const a of audioSorted.slice(0, 3)) await push(a.url)
  }
  if (p.progressive?.url) await push(p.progressive.url)
  for (const v of p.video_streams.slice(0, 2)) await push(v.url)
  if (preferDirect) {
    for (const a of audioSorted.slice(0, 2)) await push(a.url)
  }
  if (p.hls_manifest_url) await push(p.hls_manifest_url, true)

  return candidates
}

export const SongPlayerBar = React.forwardRef<
  SongPlayerHandle,
  {
    queue: SongDto[]
    index: number
    bgPlayEnabled: boolean
    autoRecommendEnabled: boolean
    tasteSeeds: string[]
    likedIds: Set<string>
    onChangeIndex: (idx: number) => void
    onAppendQueue: (songs: SongDto[]) => void
    onClose: () => void
    onToggleLike: (song: SongDto) => void
    onAddToAlbum: (song: SongDto) => void
    onWillPlay?: () => void
  }
>(function SongPlayerBar(
  {
    queue,
    index,
    bgPlayEnabled,
    autoRecommendEnabled,
    tasteSeeds,
    likedIds,
    onChangeIndex,
    onAppendQueue,
    onClose,
    onToggleLike,
    onAddToAlbum,
    onWillPlay,
  },
  ref,
) {
  const current = queue[index] ?? null

  const [expanded, setExpanded] = useState(false)
  const [src, setSrc] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [wantPlay, setWantPlay] = useState(true)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState<number | null>(null)
  const [muted, setMuted] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<MusicRepeatMode>('off')
  const [queueOpen, setQueueOpen] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const candidatesRef = useRef<string[]>([])
  const candidateIdxRef = useRef(0)
  const freshRetriedRef = useRef(false)
  const wantPlayRef = useRef(true)
  wantPlayRef.current = wantPlay
  const autoFetchingRef = useRef(false)

  const currentId = current?.id ?? null

  useImperativeHandle(
    ref,
    () => ({
      pause: () => {
        wantPlayRef.current = false
        setWantPlay(false)
        setPlaying(false)
        audioRef.current?.pause()
      },
    }),
    [],
  )

  // Pause audio on hide only if user explicitly disabled Background Play.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && !bgPlayEnabled && wantPlayRef.current) {
        wantPlayRef.current = false
        setWantPlay(false)
        setPlaying(false)
        audioRef.current?.pause()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [bgPlayEnabled])

  // Load candidate streams for current song (with silent fallback & re-extract).
  useEffect(() => {
    if (!currentId) {
      setSrc(null)
      setPlaying(false)
      return
    }
    let alive = true
    setLoading(true)
    setPosition(0)
    setDuration(current?.duration_secs ?? null)
    candidatesRef.current = []
    candidateIdxRef.current = 0
    freshRetriedRef.current = false
    setWantPlay(true)
    wantPlayRef.current = true
    onWillPlay?.()

    const load = async (fresh = false) => {
      const p = await playerStreams(currentId, fresh)
      if (!alive) return
      if (p.duration_secs && !current?.duration_secs) setDuration(p.duration_secs)
      const list = await buildAudioCandidates(p)
      if (!alive) return
      if (list.length === 0) throw new Error('no audio streams')
      candidatesRef.current = list
      candidateIdxRef.current = 0
      setSrc(list[0])
      setLoading(false)
    }

    load(false).catch(() => {
      if (!alive) return
      load(true).catch(() => {
        if (alive) setLoading(false)
      })
    })

    return () => {
      alive = false
    }
  }, [currentId, current?.duration_secs, onWillPlay])

  // Auto-populate Up Next with recommended songs based on taste + current track.
  useEffect(() => {
    if (!currentId || !autoRecommendEnabled || autoFetchingRef.current) return
    const remaining = queue.length - 1 - index
    if (remaining > 2) return
    autoFetchingRef.current = true
    const seeds = [...new Set([currentId, ...tasteSeeds])].slice(0, 5)
    musicRecommend(seeds)
      .then((recs) => {
        const existing = new Set(queue.map((s) => s.id))
        const fresh = recs.filter((s) => !existing.has(s.id)).slice(0, 12)
        if (fresh.length) onAppendQueue(fresh)
      })
      .catch(() => {})
      .finally(() => {
        autoFetchingRef.current = false
      })
  }, [currentId, index, queue, autoRecommendEnabled, tasteSeeds, onAppendQueue])

  const togglePlay = useCallback(() => {
    const a = audioRef.current
    if (!a) return
    haptic('click')
    if (wantPlayRef.current && !a.paused) {
      wantPlayRef.current = false
      setWantPlay(false)
      a.pause()
    } else {
      wantPlayRef.current = true
      setWantPlay(true)
      onWillPlay?.()
      void a.play().catch(() => {})
    }
  }, [onWillPlay])

  const seekTo = useCallback((sec: number) => {
    const a = audioRef.current
    if (!a) return
    const max = duration ?? (Number.isFinite(a.duration) ? a.duration : 0)
    const target = Math.max(0, max > 0 ? Math.min(sec, max) : sec)
    a.currentTime = target
    setPosition(target)
  }, [duration])

  const goNext = useCallback(() => {
    if (!queue.length) return
    haptic('tick')
    if (repeat === 'one') {
      seekTo(0)
      void audioRef.current?.play().catch(() => {})
      return
    }
    if (shuffle && queue.length > 1) {
      let pick = Math.floor(Math.random() * queue.length)
      if (pick === index) pick = (index + 1) % queue.length
      onChangeIndex(pick)
      return
    }
    if (index + 1 < queue.length) {
      onChangeIndex(index + 1)
    } else if (repeat === 'all') {
      onChangeIndex(0)
    }
  }, [queue.length, repeat, shuffle, index, onChangeIndex, seekTo])

  const goPrev = useCallback(() => {
    if (!queue.length) return
    haptic('tick')
    if (position > 4) {
      seekTo(0)
      return
    }
    if (index > 0) {
      onChangeIndex(index - 1)
    } else if (repeat === 'all') {
      onChangeIndex(queue.length - 1)
    } else {
      seekTo(0)
    }
  }, [queue.length, position, index, repeat, onChangeIndex, seekTo])

  const handleAudioError = useCallback(async () => {
    if (!currentId) return
    const nextIdx = candidateIdxRef.current + 1
    if (nextIdx < candidatesRef.current.length) {
      candidateIdxRef.current = nextIdx
      setSrc(candidatesRef.current[nextIdx])
      return
    }
    if (!freshRetriedRef.current) {
      freshRetriedRef.current = true
      try {
        const fresh = await playerStreams(currentId, true)
        const list = await buildAudioCandidates(fresh, true)
        if (list.length) {
          candidatesRef.current = list
          candidateIdxRef.current = 0
          setSrc(list[0])
          return
        }
      } catch {
        /* ignore */
      }
    }
    // Advance cleanly to next song in queue rather than stalling on a broken track.
    if (index + 1 < queue.length) {
      onChangeIndex(index + 1)
    } else {
      setLoading(false)
      setPlaying(false)
    }
  }, [currentId, index, queue.length, onChangeIndex])

  // Wire OS MediaSession + Android BackgroundMediaService.
  useEffect(() => {
    if (!current) {
      syncMediaSession({
        active: false,
        bgPlayEnabled: false,
        title: '',
        artist: '',
        playing: false,
      })
      return
    }
    syncMediaSession({
      active: Boolean(playing || wantPlay),
      bgPlayEnabled,
      title: current.title,
      artist: current.artist,
      album: current.album ?? 'TubeOra Music',
      artwork: current.thumbnail ?? `https://i.ytimg.com/vi/${current.id}/hqdefault.jpg`,
      playing,
      duration,
      position,
      onPlay: () => {
        wantPlayRef.current = true
        setWantPlay(true)
        onWillPlay?.()
        void audioRef.current?.play().catch(() => {})
      },
      onPause: () => {
        wantPlayRef.current = false
        setWantPlay(false)
        audioRef.current?.pause()
      },
      onNext: goNext,
      onPrev: goPrev,
      onSeekTo: seekTo,
    })
  }, [current, playing, wantPlay, bgPlayEnabled, duration, position, goNext, goPrev, seekTo, onWillPlay])

  if (!current) return null

  const cover = current.thumbnail || `https://i.ytimg.com/vi/${current.id}/hqdefault.jpg`
  const liked = likedIds.has(current.id)
  const frac = duration && duration > 0 ? Math.min(1, position / duration) : 0

  return (
    <>
      <audio
        ref={audioRef}
        src={src ?? undefined}
        autoPlay
        muted={muted}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
          if (wantPlayRef.current) void e.currentTarget.play().catch(() => {})
        }}
        onPlay={() => {
          setPlaying(true)
          setLoading(false)
        }}
        onPlaying={() => {
          setPlaying(true)
          setLoading(false)
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onEnded={goNext}
        onError={() => void handleAudioError()}
      />

      {/* Compact Liquid Glass Audio Mini-Bar (above mobile nav / bottom-right on desktop) */}
      {!expanded && (
        <div className="pointer-events-auto fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-3 right-3 z-30 mx-auto max-w-md sm:bottom-5 sm:left-auto sm:right-6 sm:w-[360px]">
          <div className="liquid-glass-pill overflow-hidden rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.78)]">
            <div className="h-[2.5px] w-full bg-white/[0.08]">
              <div
                className="h-full transition-[width] duration-300"
                style={{ width: `${frac * 100}%`, backgroundColor: ACCENT_RED }}
              />
            </div>
            <div className="flex items-center gap-3 p-2.5">
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-white/5"
              >
                <img
                  src={cover}
                  alt={current.title}
                  onError={(e) => {
                    const fb = `https://i.ytimg.com/vi/${current.id}/hqdefault.jpg`
                    if (e.currentTarget.src !== fb) e.currentTarget.src = fb
                  }}
                  className="h-full w-full object-cover"
                />
              </button>
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="min-w-0 flex-1 text-left"
              >
                <span className="block truncate text-xs font-semibold text-white">
                  {current.title}
                </span>
                <span className="block truncate text-[11px] text-[#9EA4B0]">
                  {current.artist}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onToggleLike(current)}
                aria-label={liked ? 'Unlike song' : 'Like song'}
                className={`pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  liked ? 'text-[#FF3B30]' : 'text-[#8A8F98] hover:text-white'
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                className="pressable flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black shadow"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : playing ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Next song"
                className="pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-neutral-300 hover:bg-white/10 hover:text-white"
              >
                <SkipForward className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Stop music player"
                className="pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Apple Music / Playora Liquid Glass Now Playing Modal */}
      {expanded && (
        <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#08090A]">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <img
              src={cover}
              alt=""
              className="h-full w-full scale-125 object-cover opacity-35 blur-3xl saturate-150"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(8,9,10,0.45) 0%, rgba(8,9,10,0.82) 55%, #08090A 100%)',
              }}
            />
          </div>

          <div className="relative z-10 mx-auto flex h-full w-full max-w-2xl flex-col px-5 pb-8 pt-[max(1.25rem,env(safe-area-inset-top))]">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Minimize player"
                className="pressable liquid-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-white"
              >
                <ChevronDown className="h-5 w-5" />
              </button>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11px] font-medium text-[#D6DAE2]">
                <Disc3 className={`h-3.5 w-3.5 ${playing ? 'animate-spin' : ''}`} />
                {bgPlayEnabled ? 'Background Play Active' : 'Song Player'}
              </span>
              <button
                type="button"
                onClick={() => setQueueOpen((v) => !v)}
                aria-label="Toggle queue"
                className={`pressable liquid-glass-pill flex h-10 w-10 items-center justify-center rounded-full ${
                  queueOpen ? 'text-[#FF3B30]' : 'text-white'
                }`}
              >
                <ListMusic className="h-4 w-4" />
              </button>
            </div>

            {queueOpen ? (
              <div className="mt-5 flex-1 overflow-y-auto space-y-2 pr-1">
                <div className="flex items-center justify-between px-1 pb-2">
                  <p className="text-sm font-semibold text-white">Up Next ({queue.length})</p>
                  {autoRecommendEnabled && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#9EA4B0]">
                      <Sparkles className="h-3 w-3 text-[#FF3B30]" />
                      Auto-Recommend On
                    </span>
                  )}
                </div>
                {queue.map((item, i) => {
                  const active = i === index
                  return (
                    <button
                      key={`${item.id}-${i}`}
                      type="button"
                      onClick={() => {
                        onChangeIndex(i)
                        setQueueOpen(false)
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                        active ? 'bg-white/15' : 'hover:bg-white/[0.06]'
                      }`}
                    >
                      <img
                        src={item.thumbnail || `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`}
                        alt={item.title}
                        onError={(e) => {
                          const fb = `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`
                          if (e.currentTarget.src !== fb) e.currentTarget.src = fb
                        }}
                        className="h-11 w-11 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm font-medium ${active ? 'text-[#FF3B30]' : 'text-white'}`}>
                          {item.title}
                        </p>
                        <p className="truncate text-xs text-[#8A8F98]">{item.artist}</p>
                      </div>
                      <span className="text-xs tabular-nums text-[#8A8F98]">
                        {fmtDur(item.duration_secs)}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="my-auto flex flex-col items-center py-4">
                <div className="poster-specular-frame aspect-square w-64 overflow-hidden rounded-3xl bg-white/5 shadow-[0_28px_70px_rgba(0,0,0,0.8)] sm:w-72">
                  <img src={cover} alt={current.title} className="h-full w-full object-cover" />
                </div>

                <div className="mt-7 flex w-full items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-xl font-bold text-white">{current.title}</h2>
                    <p className="mt-0.5 truncate text-sm text-[#B8BEC9]">
                      {current.artist}
                      {current.album ? ` · ${current.album}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleLike(current)}
                    aria-label={liked ? 'Unlike' : 'Like'}
                    className={`pressable liquid-glass-pill flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                      liked ? 'text-[#FF3B30]' : 'text-white'
                    }`}
                  >
                    <Heart className={`h-5 w-5 ${liked ? 'fill-current' : ''}`} />
                  </button>
                  <GlassButton
                    variant="tinted"
                    size="sm"
                    onClick={() => onAddToAlbum(current)}
                  >
                    <Plus className="h-4 w-4" />
                    Album
                  </GlassButton>
                </div>

                {/* Scrubber */}
                <div className="mt-6 w-full">
                  <div
                    role="slider"
                    aria-label="Song progress"
                    aria-valuemin={0}
                    aria-valuemax={duration ?? 0}
                    aria-valuenow={Math.round(position)}
                    onPointerDown={(e) => {
                      if (!duration) return
                      const r = e.currentTarget.getBoundingClientRect()
                      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
                      seekTo(f * duration)
                    }}
                    className="relative h-6 w-full cursor-pointer"
                  >
                    <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-white/20" />
                    <span
                      className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full"
                      style={{ width: `${frac * 100}%`, backgroundColor: ACCENT_RED }}
                    />
                    <span
                      className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                      style={{ left: `${frac * 100}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-xs tabular-nums text-[#9EA4B0]">
                    <span>{fmtDur(Math.floor(position))}</span>
                    <span>{duration ? fmtDur(Math.round(duration)) : '--:--'}</span>
                  </div>
                </div>

                {/* Transport */}
                <div className="mt-5 flex w-full items-center justify-between px-2">
                  <button
                    type="button"
                    onClick={() => setShuffle((s) => !s)}
                    aria-label="Toggle shuffle"
                    className={`pressable flex h-10 w-10 items-center justify-center rounded-full ${
                      shuffle ? 'text-[#FF3B30]' : 'text-[#8A8F98] hover:text-white'
                    }`}
                  >
                    <Shuffle className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={goPrev}
                    aria-label="Previous"
                    className="pressable flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10"
                  >
                    <SkipBack className="h-6 w-6 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pause' : 'Play'}
                    className="pressable flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-[0_14px_40px_rgba(255,255,255,0.22)]"
                  >
                    {loading ? (
                      <Loader2 className="h-7 w-7 animate-spin" />
                    ) : playing ? (
                      <Pause className="h-7 w-7 fill-current" />
                    ) : (
                      <Play className="ml-1 h-7 w-7 fill-current" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    aria-label="Next"
                    className="pressable flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10"
                  >
                    <SkipForward className="h-6 w-6 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
                    }
                    aria-label="Repeat mode"
                    className={`pressable flex h-10 w-10 items-center justify-center rounded-full ${
                      repeat !== 'off' ? 'text-[#FF3B30]' : 'text-[#8A8F98] hover:text-white'
                    }`}
                  >
                    {repeat === 'one' ? (
                      <Repeat1 className="h-5 w-5" />
                    ) : (
                      <Repeat className="h-5 w-5" />
                    )}
                  </button>
                </div>

                <div className="mt-4 flex w-full items-center justify-between text-xs text-[#9EA4B0]">
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 hover:bg-white/10 hover:text-white"
                  >
                    {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    {muted ? 'Muted' : 'Audio'}
                  </button>
                  <span>
                    Track {index + 1} of {queue.length}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
})
