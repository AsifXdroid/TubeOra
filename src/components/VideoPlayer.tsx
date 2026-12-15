import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  Check,
  Maximize2,
  Pause,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import {
  hlsUrl,
  inTauri,
  isDevBridge,
  muxUrl,
  playerStreams,
  proxyCapabilities,
  proxyUrl,
  type PlayerStreamsDto,
  type StreamDto,
} from '../api/youtube'
import { haptic, warning } from '../haptics'
import {
  ACCENT_RED,
  fmtDur,
  loadPlaybackProgress,
  savePlaybackProgress,
} from '../types/tubeora'
import { syncMediaSession } from '../utils/mediaSession'
import { LiquidSwitch } from './ui/GlassPrimitives'

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

function loadSessionSpeed(): number {
  try {
    const v = Number(localStorage.getItem('tubeora-speed'))
    if (SPEED_OPTIONS.includes(v)) return v
  } catch {
    /* storage unavailable */
  }
  return 1
}

function loadSessionLoop(): boolean {
  try {
    return localStorage.getItem('tubeora-loop') === '1'
  } catch {
    /* storage unavailable */
  }
  return false
}

let sessionSpeed = loadSessionSpeed()
let sessionLoop = loadSessionLoop()

export interface VideoPlayerHandle {
  togglePlay: () => void
  pause: () => void
}

export interface PlaybackStatus {
  playing: boolean
  position: number
  duration: number | null
}

type StreamPick =
  | {
      mode: 'direct'
      quality: string
      directUrl: string
    }
  | {
      mode: 'mux'
      quality: string
      videoUrl: string
      audioUrl: string
    }
  | {
      mode: 'dual'
      quality: string
      videoProxyUrl: string
      audioProxyUrl: string
    }

export interface MiniPlayerMeta {
  title: string
  channel: string
  onExpand: () => void
  onClose: () => void
}

export const VideoPlayer = React.forwardRef<
  VideoPlayerHandle,
  {
    id: string
    dtoDuration: number | null
    dtoThumbnail?: string | null
    mediaTitle?: string
    mediaArtist?: string
    bgPlayEnabled?: boolean
    minimized?: boolean
    miniMeta?: MiniPlayerMeta
    onWillPlay?: () => void
    onStatusChange?: (status: PlaybackStatus) => void
  }
>(function VideoPlayer(
  {
    id,
    dtoDuration,
    dtoThumbnail,
    mediaTitle,
    mediaArtist,
    bgPlayEnabled = true,
    minimized = false,
    miniMeta,
    onWillPlay,
    onStatusChange,
  },
  ref,
) {
  const [streams, setStreams] = useState<PlayerStreamsDto | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [dualAudioSrc, setDualAudioSrc] = useState<string | null>(null)
  const [srcNonce, setSrcNonce] = useState(0)
  const [quality, setQuality] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [playMode, setPlayMode] = useState<'direct' | 'mux' | 'dual'>('direct')
  const [position, setPosition] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [elementDuration, setElementDuration] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [firstFrameShown, setFirstFrameShown] = useState(false)
  const [elementFrameReady, setElementFrameReady] = useState(false)
  const [posterGone, setPosterGone] = useState(false)
  const [holdReady, setHoldReady] = useState(false)
  const [wantPlay, setWantPlayState] = useState(true)
  const [recovering, setRecovering] = useState(false)
  const [ended, setEnded] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [muted, setMuted] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [speed, setSpeedState] = useState(sessionSpeed)
  const [loop, setLoopState] = useState(sessionLoop)
  const [docked, setDocked] = useState(false)

  const loopRef = useRef(sessionLoop)
  const settingsOpenRef = useRef(false)
  const gearRef = useRef<HTMLButtonElement | null>(null)
  const panelCloseRef = useRef<HTMLButtonElement | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const frameWrapRef = useRef<HTMLDivElement | null>(null)
  const offsetRef = useRef(0)
  const lastPosRef = useRef(0)
  const lastSavedAtRef = useRef(0)
  const retriesRef = useRef(0)
  const recoveringRef = useRef(false)
  const recoveryBasePosRef = useRef(0)
  const lastProgressAtRef = useRef(0)
  const lastCtRef = useRef(0)
  const wantPlayRef = useRef(true)
  const pickRef = useRef<StreamPick | null>(null)
  const streamsRef = useRef<PlayerStreamsDto | null>(null)
  const failedQualitiesRef = useRef<Set<string>>(new Set())
  const freshRefetchedRef = useRef(false)
  const hideTimerRef = useRef<number | undefined>(undefined)
  const holdCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const firstFrameShownRef = useRef(false)
  const loadedDataAtRef = useRef(0)
  const stalledTimerRef = useRef<number | undefined>(undefined)
  const pendingSeekRef = useRef(0)
  const idRef = useRef(id)
  idRef.current = id

  const total =
    dtoDuration != null && dtoDuration > 0
      ? dtoDuration
      : streams?.duration_secs != null && streams.duration_secs > 0
        ? streams.duration_secs
        : playMode !== 'mux'
          ? elementDuration
          : null
  const totalRef = useRef<number | null>(null)
  totalRef.current = total

  useEffect(() => {
    onStatusChange?.({ playing, position, duration: total })
  }, [playing, position, total, onStatusChange])

  const setSpeed = useCallback((r: number) => {
    sessionSpeed = r
    try {
      localStorage.setItem('tubeora-speed', String(r))
    } catch {
      /* storage unavailable */
    }
    setSpeedState(r)
  }, [])

  const setLoop = useCallback((on: boolean) => {
    sessionLoop = on
    loopRef.current = on
    try {
      localStorage.setItem('tubeora-loop', on ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
    setLoopState(on)
  }, [])

  const openSettings = useCallback(() => {
    settingsOpenRef.current = true
    setSettingsOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    settingsOpenRef.current = false
    setSettingsOpen(false)
    requestAnimationFrame(() => gearRef.current?.focus())
  }, [])

  const toggleSettings = useCallback(() => {
    haptic('click')
    if (settingsOpenRef.current) closeSettings()
    else openSettings()
  }, [openSettings, closeSettings])

  const setWantPlay = useCallback((v: boolean) => {
    wantPlayRef.current = v
    setWantPlayState(v)
  }, [])

  // Sync mute & playback rate across video + optional dual audio element
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = playMode === 'dual' ? true : muted
    }
    if (audioRef.current) {
      audioRef.current.muted = muted
    }
  }, [muted, src, playMode])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
    if (audioRef.current) audioRef.current.playbackRate = speed
  }, [speed, src])

  // Dock player when scrolling down the Watch screen
  useEffect(() => {
    if (!src || minimized) {
      setDocked(false)
      return
    }
    const onScroll = () => {
      const el = frameWrapRef.current
      if (!el) return
      const bottom = el.getBoundingClientRect().bottom
      setDocked((prev) => (prev ? bottom <= 200 : bottom < 120))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [src, minimized])

  const scrollToPlayer = useCallback(() => {
    haptic('tick')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const markFrameReady = useCallback(() => {
    firstFrameShownRef.current = true
    setElementFrameReady(true)
    setFirstFrameShown(true)
  }, [])

  const captureHoldFrame = useCallback(() => {
    const v = videoRef.current
    const c = holdCanvasRef.current
    if (!v || !c || v.readyState < 2 || !v.videoWidth) return
    try {
      c.width = v.videoWidth
      c.height = v.videoHeight
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.drawImage(v, 0, 0, c.width, c.height)
      setHoldReady(true)
    } catch {
      /* frame not capturable */
    }
  }, [])

  useEffect(() => {
    if (!src) return
    const v = videoRef.current
    if (!v) return
    let cancelled = false
    let handle: number | undefined
    const rvfc = (v as unknown as { requestVideoFrameCallback?: (cb: () => void) => number })
      .requestVideoFrameCallback
    const cancelRvfc = (
      v as unknown as { cancelVideoFrameCallback?: (h: number) => void }
    ).cancelVideoFrameCallback
    if (rvfc) {
      handle = rvfc.call(v, () => {
        if (!cancelled) markFrameReady()
      })
    }
    const safety = window.setInterval(() => {
      if (cancelled) return
      if (
        v.readyState >= 2 &&
        v.videoWidth > 0 &&
        loadedDataAtRef.current > 0 &&
        performance.now() - loadedDataAtRef.current > 1500
      ) {
        markFrameReady()
        window.clearInterval(safety)
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearInterval(safety)
      if (handle != null && cancelRvfc) cancelRvfc.call(v, handle)
    }
  }, [src, srcNonce, markFrameReady])

  useEffect(() => {
    if (!firstFrameShown) return
    let reduced = false
    try {
      reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    } catch {
      /* matchMedia unavailable */
    }
    const t = window.setTimeout(() => setPosterGone(true), reduced ? 0 : 240)
    return () => window.clearTimeout(t)
  }, [firstFrameShown])

  useEffect(() => {
    if (settingsOpen) {
      window.clearTimeout(hideTimerRef.current)
      setControlsVisible(true)
      panelCloseRef.current?.focus()
    }
  }, [settingsOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && settingsOpenRef.current) closeSettings()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [closeSettings])

  // Merge progressive + video_only streams, preferring playable codecs & progressive streams
  const options = (p: PlayerStreamsDto): StreamDto[] => {
    const byLabel = new Map<string, StreamDto>()
    const probe = typeof document !== 'undefined' ? document.createElement('video') : null
    const score = (x: StreamDto) => {
      const canPlay = probe && x.mime ? probe.canPlayType(x.mime) !== '' : true
      return (
        (canPlay ? 100_000_000_000 : 0) +
        (x.has_audio ? 10_000_000_000 : 0) +
        (x.mime.includes('avc1') ? 1_000_000_000 : 0) +
        x.fps * 1_000_000 +
        x.bitrate
      )
    }

    const combined = [
      ...p.video_streams,
      ...p.video_only_streams.filter((x) => x.mime.startsWith('video/mp4')),
    ]
    const list = combined.length ? combined : p.video_only_streams

    for (const s of list) {
      const label = s.quality || `${s.height}p`
      const cur = byLabel.get(label)
      if (!cur || score(s) > score(cur)) byLabel.set(label, { ...s, quality: label })
    }
    return [...byLabel.values()].sort((a, b) => b.height - a.height || b.fps - a.fps)
  }

  const bestAudio = (p: PlayerStreamsDto, preferMp4 = true) => {
    const score = (a: PlayerStreamsDto['audio_streams'][number]) =>
      (a.is_original === false || a.url.includes('dubbed-auto') ? -1_000_000_000 : 0) +
      (preferMp4 && a.mime.includes('mp4a') ? 100_000_000 : 0) +
      (a.is_default ? 10_000_000 : 0) +
      a.bitrate
    return p.audio_streams.slice().sort((a, b) => score(b) - score(a))[0]
  }

  const buildHlsPick = useCallback(async (manifestUrl: string): Promise<StreamPick> => {
    const caps = await proxyCapabilities()
    const probe = typeof document !== 'undefined' ? document.createElement('video') : null
    const nativeHls = probe?.canPlayType('application/vnd.apple.mpegurl') !== ''
    return {
      mode: 'direct',
      quality: 'Auto',
      directUrl:
        caps.has_ffmpeg && !nativeHls
          ? await hlsUrl(manifestUrl)
          : await proxyUrl(manifestUrl),
    }
  }, [])

  const loadAt = useCallback(
    async (pos: number) => {
      const pick = pickRef.current
      if (!pick) return
      if (firstFrameShownRef.current) captureHoldFrame()
      loadedDataAtRef.current = 0
      setElementFrameReady(false)
      const target = Math.max(0, pos)
      offsetRef.current = pick.mode === 'mux' ? target : 0
      lastPosRef.current = target
      lastCtRef.current = 0
      lastProgressAtRef.current = performance.now()
      setPosition(target)
      setEnded(false)
      setBuffering(wantPlayRef.current)

      if (pick.mode === 'mux') {
        setPlayMode('mux')
        setDualAudioSrc(null)
        setSrc(await muxUrl(pick.videoUrl, pick.audioUrl, target))
      } else if (pick.mode === 'dual') {
        setPlayMode('dual')
        setDualAudioSrc(pick.audioProxyUrl)
        setSrc(pick.videoProxyUrl)
        pendingSeekRef.current = target
      } else {
        setPlayMode('direct')
        setDualAudioSrc(null)
        setSrc(pick.directUrl)
        pendingSeekRef.current = target
      }
      setSrcNonce((n) => n + 1)
    },
    [captureHoldFrame],
  )

  const play = useCallback(
    async (p: PlayerStreamsDto, q?: string, startAt = 0) => {
      const list = options(p)
      if (!list.length) {
        if (p.hls_manifest_url) {
          pickRef.current = await buildHlsPick(p.hls_manifest_url)
          setQuality('Auto')
          await loadAt(startAt)
          return
        }
        setError('No playable stream returned for this video.')
        return
      }

      const pick =
        list.find((x) => x.quality === q) ??
        list
          .filter((x) => x.height <= 720 && x.has_audio)
          .sort((a, b) => b.height - a.height)[0] ??
        list.filter((x) => x.height <= 720).sort((a, b) => b.height - a.height)[0] ??
        list[list.length - 1]

      setQuality(pick.quality)

      if (pick.has_audio) {
        pickRef.current = {
          mode: 'direct',
          quality: pick.quality,
          directUrl: await proxyUrl(pick.url),
        }
      } else {
        const audio = bestAudio(p, pick.mime.startsWith('video/mp4'))
        if (!audio) {
          // Try falling back to a progressive or HLS stream instead of erroring.
          const prog = p.progressive ?? p.video_streams.find((x) => x.has_audio)
          if (prog) {
            setQuality(prog.quality || `${prog.height}p`)
            pickRef.current = {
              mode: 'direct',
              quality: prog.quality || `${prog.height}p`,
              directUrl: await proxyUrl(prog.url),
            }
            await loadAt(startAt)
            return
          }
          if (p.hls_manifest_url) {
            pickRef.current = await buildHlsPick(p.hls_manifest_url)
            setQuality('Auto')
            await loadAt(startAt)
            return
          }
          setError('No playable stream returned for this video.')
          return
        }
        const caps = await proxyCapabilities()
        if (caps.has_ffmpeg) {
          pickRef.current = {
            mode: 'mux',
            quality: pick.quality,
            videoUrl: pick.url,
            audioUrl: audio.url,
          }
        } else {
          // Fallback when ffmpeg isn't available (Android or minimal desktop):
          // play video_only + audio_only in lockstep via /stream/.
          const [vProxy, aProxy] = await Promise.all([
            proxyUrl(pick.url),
            proxyUrl(audio.url),
          ])
          pickRef.current = {
            mode: 'dual',
            quality: pick.quality,
            videoProxyUrl: vProxy,
            audioProxyUrl: aProxy,
          }
        }
      }
      await loadAt(startAt)
    },
    [loadAt, buildHlsPick],
  )

  useEffect(() => {
    let alive = true
    setStreams(null)
    setSrc(null)
    setDualAudioSrc(null)
    setError(null)
    firstFrameShownRef.current = false
    loadedDataAtRef.current = 0
    setFirstFrameShown(false)
    setElementFrameReady(false)
    setPosterGone(false)
    setHoldReady(false)
    setBuffering(false)
    retriesRef.current = 0
    recoveringRef.current = false
    failedQualitiesRef.current.clear()
    freshRefetchedRef.current = false
    streamsRef.current = null
    setRecovering(false)
    const resumeFrom = loadPlaybackProgress(id)
    offsetRef.current = 0
    lastPosRef.current = resumeFrom
    setPosition(resumeFrom)
    setEnded(false)
    settingsOpenRef.current = false
    setSettingsOpen(false)
    setWantPlay(true)

    playerStreams(id)
      .then(async (p) => {
        if (!alive) return
        streamsRef.current = p
        setStreams(p)
        await play(p, undefined, resumeFrom)
      })
      .catch(async (e) => {
        if (!alive) return
        // Re-try extraction with fresh bypass once before reporting failure.
        try {
          const p = await playerStreams(id, true)
          if (!alive) return
          streamsRef.current = p
          setStreams(p)
          await play(p, undefined, resumeFrom)
        } catch {
          if (alive) setError(String(e))
        }
      })

    return () => {
      alive = false
    }
  }, [id, play, setWantPlay])

  const currentPos = useCallback(() => {
    const v = videoRef.current
    if (!v) return lastPosRef.current
    return offsetRef.current + v.currentTime
  }, [])

  const recover = useCallback(
    (reason: string) => {
      if (recoveringRef.current) return
      const v = videoRef.current
      const pos = Math.max(0, currentPos())
      lastPosRef.current = pos
      const tot = totalRef.current
      const mediaDuration =
        v && Number.isFinite(v.duration) && v.duration > 5 ? v.duration : null
      const atApiEnd = tot != null && pos >= tot - 6
      const atMediaEnd =
        reason === 'ended' &&
        playMode !== 'mux' &&
        mediaDuration != null &&
        v != null &&
        v.currentTime >= mediaDuration - 1.5
      if (atApiEnd || atMediaEnd) {
        if (loopRef.current && wantPlayRef.current) {
          retriesRef.current = 0
          void loadAt(0)
          return
        }
        setEnded(true)
        setBuffering(false)
        setPlaying(false)
        audioRef.current?.pause()
        return
      }
      if (retriesRef.current >= 5) {
        recoveringRef.current = false
        setRecovering(false)
        setBuffering(false)
        audioRef.current?.pause()
        if (tot == null) {
          setEnded(true)
          setPlaying(false)
        } else {
          warning()
          setError('Stream interrupted before completion. Tap Retry to resume.')
        }
        return
      }
      const attempt = retriesRef.current + 1
      retriesRef.current = attempt
      recoveringRef.current = true
      recoveryBasePosRef.current = pos
      setRecovering(true)
      setBuffering(true)
      if (firstFrameShownRef.current) captureHoldFrame()
      setElementFrameReady(false)
      const backoff = Math.min(1500, 350 * attempt)
      const activeId = idRef.current
      window.setTimeout(() => {
        recoveringRef.current = false
        setRecovering(false)
        if (!wantPlayRef.current || idRef.current !== activeId) {
          setBuffering(false)
          return
        }
        void (async () => {
          const curStreams = streamsRef.current
          const curPick = pickRef.current
          if (curPick) failedQualitiesRef.current.add(`${curPick.mode}:${curPick.quality}`)

          // Stage 1: quick resume at current offset for transient socket drops.
          if (attempt === 1) {
            await loadAt(pos)
            return
          }

          // Stage 2: switch to another available quality/codec (prefer progressive MP4).
          if (attempt === 2 && curStreams) {
            const list = options(curStreams)
            const alt =
              list.find(
                (s) =>
                  s.has_audio &&
                  !failedQualitiesRef.current.has(`direct:${s.quality || `${s.height}p`}`),
              ) ??
              list.find(
                (s) =>
                  !failedQualitiesRef.current.has(`mux:${s.quality || `${s.height}p`}`) &&
                  !failedQualitiesRef.current.has(`dual:${s.quality || `${s.height}p`}`) &&
                  !failedQualitiesRef.current.has(`direct:${s.quality || `${s.height}p`}`),
              )
            if (alt) {
              await play(curStreams, alt.quality, pos)
              return
            }
          }

          // Stage 3: force-refresh URLs from backend/fallback engines when URL expired/403d.
          if (!freshRefetchedRef.current) {
            freshRefetchedRef.current = true
            try {
              const fresh = await playerStreams(activeId, true)
              if (idRef.current !== activeId) return
              streamsRef.current = fresh
              failedQualitiesRef.current.clear()
              setStreams(fresh)
              const prog = fresh.progressive ?? fresh.video_streams.find((x) => x.has_audio)
              await play(fresh, prog?.quality, pos)
              return
            } catch {
              /* fall through to remaining local fallback */
            }
          }

          // Stage 4+: try any remaining stream or HLS from latest extraction.
          const latest = streamsRef.current
          if (latest) {
            const list = options(latest)
            const rem = list.find(
              (s) =>
                !failedQualitiesRef.current.has(`direct:${s.quality || `${s.height}p`}`) &&
                !failedQualitiesRef.current.has(`mux:${s.quality || `${s.height}p`}`) &&
                !failedQualitiesRef.current.has(`dual:${s.quality || `${s.height}p`}`),
            )
            if (rem) {
              await play(latest, rem.quality, pos)
              return
            }
            if (latest.hls_manifest_url && !failedQualitiesRef.current.has('direct:Auto')) {
              pickRef.current = await buildHlsPick(latest.hls_manifest_url)
              setQuality('Auto')
              await loadAt(pos)
              return
            }
          }

          await loadAt(pos)
        })()
      }, backoff)
      void reason
    },
    [loadAt, play, buildHlsPick, captureHoldFrame, currentPos, playMode],
  )

  const seekTo = useCallback(
    (target: number) => {
      const tot = totalRef.current
      const clamped = Math.max(0, tot != null ? Math.min(target, Math.max(0, tot - 0.5)) : target)
      retriesRef.current = 0
      setEnded(false)
      setError(null)
      const pick = pickRef.current
      const v = videoRef.current
      const a = audioRef.current
      if (!pick || !v) return
      if (pick.mode !== 'mux') {
        v.currentTime = clamped
        if (a && pick.mode === 'dual') a.currentTime = clamped
        lastPosRef.current = clamped
        setPosition(clamped)
        return
      }
      const local = clamped - offsetRef.current
      let inBuffer = false
      try {
        for (let i = 0; i < v.buffered.length; i++) {
          if (local >= v.buffered.start(i) && local <= v.buffered.end(i)) inBuffer = true
        }
      } catch {
        /* no buffered ranges */
      }
      if (inBuffer) {
        v.currentTime = local
        lastPosRef.current = clamped
        setPosition(clamped)
      } else {
        void loadAt(clamped)
      }
      if (wantPlayRef.current) {
        void v.play().catch(() => {})
      }
    },
    [loadAt],
  )

  // Progress polling, stall watchdog, dual-audio drift correction, and resume-position save
  useEffect(() => {
    const t = window.setInterval(() => {
      const v = videoRef.current
      if (!v || !src || ended || error) return
      const pos = currentPos()
      if (Math.abs(pos - lastPosRef.current) > 0.05) {
        lastPosRef.current = pos
        setPosition(pos)
        if (performance.now() - lastSavedAtRef.current > 3000) {
          lastSavedAtRef.current = performance.now()
          savePlaybackProgress(idRef.current, pos, totalRef.current ?? 0)
        }
      }
      if (playMode === 'dual' && audioRef.current && !v.paused) {
        const a = audioRef.current
        if (a.paused && wantPlayRef.current) {
          a.currentTime = v.currentTime
          void a.play().catch(() => {})
        } else if (Math.abs(a.currentTime - v.currentTime) > 0.25) {
          a.currentTime = v.currentTime
        }
      }
      try {
        if (v.buffered.length) {
          setBufferedEnd(offsetRef.current + v.buffered.end(v.buffered.length - 1))
        }
      } catch {
        /* ignore */
      }
      if (v.currentTime > lastCtRef.current + 0.05) {
        lastCtRef.current = v.currentTime
        lastProgressAtRef.current = performance.now()
        if (retriesRef.current > 0 && pos > recoveryBasePosRef.current + 10) {
          retriesRef.current = 0
        }
      }
      const stallBudgetMs = firstFrameShownRef.current ? 7000 : 4500
      const stalled =
        wantPlayRef.current &&
        !v.paused &&
        !v.ended &&
        !recoveringRef.current &&
        performance.now() - lastProgressAtRef.current > stallBudgetMs
      if (stalled) recover('stall')
    }, 500)
    return () => window.clearInterval(t)
  }, [src, ended, error, currentPos, recover, playMode])

  const showControls = useCallback(() => {
    setControlsVisible(true)
    window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => {
      if (settingsOpenRef.current) return
      if (wantPlayRef.current && !videoRef.current?.paused) setControlsVisible(false)
    }, 3000)
  }, [])

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    const a = audioRef.current
    if (!v) return
    haptic('click')
    if (ended) {
      retriesRef.current = 0
      setWantPlay(true)
      void loadAt(0)
      return
    }
    if (wantPlayRef.current && (!v.paused || v.readyState < 2)) {
      setWantPlay(false)
      setPlaying(false)
      setBuffering(false)
      v.pause()
      a?.pause()
    } else {
      setWantPlay(true)
      void v.play().catch(() => {})
      if (a && playMode === 'dual') {
        a.currentTime = v.currentTime
        void a.play().catch(() => {})
      }
    }
    showControls()
  }, [ended, loadAt, showControls, setWantPlay, playMode])

  useImperativeHandle(
    ref,
    () => ({
      togglePlay,
      pause: () => {
        setWantPlay(false)
        setPlaying(false)
        setBuffering(false)
        videoRef.current?.pause()
        audioRef.current?.pause()
      },
    }),
    [togglePlay, setWantPlay],
  )

  useEffect(() => {
    if (playing) onWillPlay?.()
  }, [playing, onWillPlay])

  // Pause on tab/app hide ONLY when Background Play is turned off.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && !bgPlayEnabled && wantPlayRef.current) {
        setWantPlay(false)
        setPlaying(false)
        videoRef.current?.pause()
        audioRef.current?.pause()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [bgPlayEnabled, setWantPlay])

  // Sync OS lock-screen controls & Android foreground service for video background playback.
  useEffect(() => {
    if (!src) return
    const v = videoRef.current
    const active = Boolean(v && !ended && (playing || wantPlay))
    syncMediaSession({
      active,
      bgPlayEnabled,
      title: mediaTitle || miniMeta?.title || 'TubeOra',
      artist: mediaArtist || miniMeta?.channel || 'TubeOra',
      artwork: dtoThumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      playing,
      duration: total,
      position,
      onPlay: () => {
        setWantPlay(true)
        onWillPlay?.()
        void videoRef.current?.play().catch(() => {})
        if (audioRef.current && playMode === 'dual') {
          void audioRef.current.play().catch(() => {})
        }
      },
      onPause: () => {
        setWantPlay(false)
        videoRef.current?.pause()
        audioRef.current?.pause()
      },
      onSeekTo: seekTo,
    })
  }, [
    src,
    ended,
    playing,
    wantPlay,
    bgPlayEnabled,
    mediaTitle,
    mediaArtist,
    miniMeta?.title,
    miniMeta?.channel,
    dtoThumbnail,
    id,
    total,
    position,
    playMode,
    seekTo,
    setWantPlay,
    onWillPlay,
  ])

  useEffect(() => {
    return () => {
      syncMediaSession({
        active: false,
        bgPlayEnabled: false,
        title: '',
        artist: '',
        playing: false,
      })
    }
  }, [])

  const retryLoad = useCallback(() => {
    haptic('click')
    retriesRef.current = 0
    setError(null)
    setWantPlay(true)
    if (pickRef.current) {
      void loadAt(lastPosRef.current)
      return
    }
    const forId = id
    playerStreams(forId, true)
      .then(async (p) => {
        if (idRef.current !== forId) return
        streamsRef.current = p
        failedQualitiesRef.current.clear()
        freshRefetchedRef.current = false
        setStreams(p)
        await play(p, undefined, lastPosRef.current)
      })
      .catch((e) => {
        if (idRef.current === forId) setError(String(e))
      })
  }, [id, loadAt, play, setWantPlay])

  const onSeekBar = (e: React.PointerEvent<HTMLDivElement>) => {
    const tot = totalRef.current
    if (tot == null || tot <= 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    haptic('tick')
    seekTo(frac * tot)
    showControls()
  }

  const list = streams ? options(streams) : []
  const canPlay = inTauri || isDevBridge || Boolean(src)
  const posterCandidates = canPlay
    ? [
        ...new Set(
          [
            dtoThumbnail,
            `https://i.ytimg.com/vi/${id}/hq720.jpg`,
            `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          ].filter((x): x is string => !!x),
        ),
      ]
    : [`https://i.ytimg.com/vi/${id}/hq720.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`]

  const [posterIdx, setPosterIdx] = useState(0)
  const posterKey = posterCandidates.join('|')
  useEffect(() => {
    setPosterIdx(0)
  }, [posterKey])
  const poster = posterCandidates[Math.min(posterIdx, posterCandidates.length - 1)]
  const onPosterError = () =>
    setPosterIdx((i) => Math.min(i + 1, posterCandidates.length - 1))

  const playerState = error
    ? 'error'
    : ended
      ? 'ended'
      : !wantPlay
        ? 'paused'
        : recovering
          ? 'recovering'
          : buffering
            ? 'buffering'
            : playing
              ? 'playing'
              : 'paused'

  const showSpinner =
    !error && !ended && wantPlay && (recovering || buffering || !elementFrameReady)
  const showHold = firstFrameShown && !elementFrameReady && holdReady && !error && !ended
  const progressFrac = total != null && total > 0 ? Math.min(1, position / total) : 0
  const bufferedFrac = total != null && total > 0 ? Math.min(1, bufferedEnd / total) : 0

  return (
    <div
      className={
        minimized
          ? 'pointer-events-auto fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-3 z-30 w-[184px] sm:bottom-5 sm:right-6 sm:w-[248px]'
          : ''
      }
    >
      <div>
        <div>
          <div ref={frameWrapRef} className="relative aspect-video w-full">
            <div
              ref={frameRef}
              data-testid="player-frame"
              data-docked={docked && !minimized ? 'true' : 'false'}
              onPointerMove={showControls}
              onPointerDown={showControls}
              onClick={minimized ? miniMeta?.onExpand : undefined}
              className={`poster-specular-frame overflow-hidden bg-black ${
                minimized
                  ? 'absolute inset-0 cursor-pointer rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.78)]'
                  : docked
                    ? 'fixed right-4 top-20 z-40 aspect-video w-[184px] rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.72)] sm:w-[240px]'
                    : 'absolute inset-0 rounded-[22px] shadow-[0_24px_60px_rgba(0,0,0,0.72)]'
              }`}
            >
          {canPlay && src ? (
            <>
              <video
                key={`${src}#${srcNonce}`}
                ref={videoRef}
                src={src}
                poster={poster}
                autoPlay
                playsInline
                muted={playMode === 'dual' ? true : muted}
                className={minimized ? 'h-full w-full object-cover' : 'h-full w-full'}
                onClick={minimized ? undefined : docked ? scrollToPlayer : togglePlay}
                onLoadedData={(e) => {
                  loadedDataAtRef.current = performance.now()
                  const v = e.currentTarget
                  const hasRvfc =
                    typeof (v as unknown as { requestVideoFrameCallback?: unknown })
                      .requestVideoFrameCallback === 'function'
                  if (!hasRvfc) {
                    requestAnimationFrame(() => {
                      if (v.readyState >= 2 && v.videoWidth > 0) markFrameReady()
                    })
                  }
                }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget
                  v.playbackRate = speed
                  if (Number.isFinite(v.duration)) setElementDuration(v.duration)
                  if (pendingSeekRef.current > 0) {
                    v.currentTime = pendingSeekRef.current
                    if (audioRef.current && playMode === 'dual') {
                      audioRef.current.currentTime = pendingSeekRef.current
                    }
                    pendingSeekRef.current = 0
                  }
                  if (wantPlayRef.current) {
                    void v.play().catch(() => {})
                    if (audioRef.current && playMode === 'dual') {
                      void audioRef.current.play().catch(() => {})
                    }
                  }
                }}
                onDurationChange={(e) => {
                  if (Number.isFinite(e.currentTarget.duration)) {
                    setElementDuration(e.currentTarget.duration)
                  }
                }}
                onTimeUpdate={(e) => {
                  const pos = currentPos()
                  lastPosRef.current = pos
                  setPosition(pos)
                  if (e.currentTarget.currentTime > 0.02) {
                    markFrameReady()
                    setBuffering(false)
                  }
                }}
                onPlay={() => {
                  window.clearTimeout(stalledTimerRef.current)
                  setPlaying(true)
                  setBuffering(false)
                  lastProgressAtRef.current = performance.now()
                  showControls()
                  if (audioRef.current && playMode === 'dual' && wantPlayRef.current) {
                    void audioRef.current.play().catch(() => {})
                  }
                }}
                onPause={() => {
                  window.clearTimeout(stalledTimerRef.current)
                  setPlaying(false)
                  setBuffering(false)
                  setControlsVisible(true)
                  audioRef.current?.pause()
                }}
                onPlaying={(e) => {
                  window.clearTimeout(stalledTimerRef.current)
                  setPlaying(true)
                  setBuffering(false)
                  if (e.currentTarget.currentTime > 0) markFrameReady()
                }}
                onWaiting={() => {
                  if (wantPlayRef.current) setBuffering(true)
                  audioRef.current?.pause()
                }}
                onStalled={(e) => {
                  const v = e.currentTarget
                  window.clearTimeout(stalledTimerRef.current)
                  stalledTimerRef.current = window.setTimeout(() => {
                    if (
                      wantPlayRef.current &&
                      !v.paused &&
                      performance.now() - lastProgressAtRef.current > 1000
                    ) {
                      setBuffering(true)
                    }
                  }, 1200)
                }}
                onSeeking={() => {
                  if (wantPlayRef.current) setBuffering(true)
                }}
                onSeeked={(e) => {
                  if (e.currentTarget.readyState >= 3) setBuffering(false)
                }}
                onCanPlay={() => setBuffering(false)}
                onEnded={() => recover('ended')}
                onError={() => recover('error')}
              />

              {playMode === 'dual' && dualAudioSrc && (
                <audio
                  key={`${dualAudioSrc}#${srcNonce}`}
                  ref={audioRef}
                  src={dualAudioSrc}
                  muted={muted}
                  preload="auto"
                  onError={() => recover('audio-error')}
                />
              )}

              <canvas
                ref={holdCanvasRef}
                aria-hidden="true"
                data-testid="player-hold-frame"
                className="player-hold-frame pointer-events-none absolute inset-0 h-full w-full object-cover"
                style={{ opacity: showHold ? 1 : 0 }}
              />

              {!posterGone && (
                <div
                  data-testid="player-poster-loading"
                  aria-hidden="true"
                  className="player-poster pointer-events-none absolute inset-0"
                  style={{ opacity: firstFrameShown ? 0 : 1 }}
                >
                  <img
                    decoding="async"
                    loading="eager"
                    src={poster}
                    alt=""
                    className="h-full w-full object-cover"
                    onError={onPosterError}
                  />
                  <div className="absolute inset-0 bg-black/25" />
                </div>
              )}

              {showSpinner && (
                <div
                  data-testid="player-loading-spinner"
                  role="status"
                  aria-label={firstFrameShown ? 'Buffering' : 'Loading video'}
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <span className="player-spinner" aria-hidden="true" />
                </div>
              )}

              {!minimized && (
                <div
                  data-testid="player-state"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-3 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-200 backdrop-blur-md"
                  style={{
                    opacity: wantPlay && (recovering || buffering) ? 1 : 0,
                    transition: 'opacity 200ms',
                  }}
                >
                  {recovering ? 'Resuming…' : 'Buffering…'}
                </div>
              )}
              <span className="sr-only" data-player-state={playerState} />

              {error && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/75 px-6 backdrop-blur-sm">
                  <div className="text-center">
                    <p className="mx-auto max-w-md text-sm text-neutral-200">{error}</p>
                    <button
                      type="button"
                      data-testid="player-retry"
                      onClick={retryLoad}
                      className="pressable mt-4 rounded-full bg-white px-5 py-2 text-xs font-semibold text-black"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}

              {(!playing || ended) && !showSpinner && !docked && !minimized && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={ended ? 'Replay' : 'Play'}
                  data-testid="player-toggle"
                  className="pressable absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-[0_16px_44px_rgba(0,0,0,0.8)]"
                >
                  {ended ? (
                    <SkipBack className="h-7 w-7 fill-black" />
                  ) : (
                    <Play className="ml-1 h-7 w-7 fill-black" />
                  )}
                </button>
              )}

              {(docked || minimized) && (
                <>
                  {minimized && miniMeta && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        miniMeta.onClose()
                      }}
                      aria-label="Close mini player"
                      data-testid="mini-close"
                      className="pressable liquid-glass-pill absolute right-2 top-2 z-20 flex h-7 w-7 items-center justify-center rounded-full text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      togglePlay()
                    }}
                    aria-label={playing ? 'Pause' : 'Play'}
                    data-testid={minimized ? 'mini-toggle' : 'dock-toggle'}
                    className="pressable liquid-glass-pill absolute bottom-2 right-2 z-20 flex h-8 w-8 items-center justify-center rounded-full text-white"
                  >
                    {playing ? (
                      <Pause className="h-3.5 w-3.5 fill-white" />
                    ) : (
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-white" />
                    )}
                  </button>
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 z-10 h-[3px] bg-white/20">
                    <span
                      className="block h-full"
                      style={{ width: `${progressFrac * 100}%`, backgroundColor: ACCENT_RED }}
                    />
                  </span>
                </>
              )}

              {/* Bottom Controls Overlay */}
              <div
                className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200"
                style={{
                  opacity: !minimized && !docked && (controlsVisible || !playing) ? 1 : 0,
                  pointerEvents: !minimized && !docked && (controlsVisible || !playing) ? 'auto' : 'none',
                }}
              >
                <div
                  data-testid="player-seek"
                  role="slider"
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={total ?? 0}
                  aria-valuenow={Math.round(position)}
                  className="relative h-6 w-full cursor-pointer"
                  onPointerDown={onSeekBar}
                >
                  <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25" />
                  <span
                    className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/40"
                    style={{ width: `${bufferedFrac * 100}%` }}
                  />
                  <span
                    className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full"
                    style={{ width: `${progressFrac * 100}%`, backgroundColor: ACCENT_RED }}
                  />
                  <span
                    className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                    style={{ left: `${progressFrac * 100}%` }}
                  />
                </div>

                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pause' : 'Play'}
                    className="pressable flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-white/10"
                  >
                    {playing ? (
                      <Pause className="h-5 w-5 fill-white" />
                    ) : (
                      <Play className="ml-0.5 h-5 w-5 fill-white" />
                    )}
                  </button>
                  <span
                    data-testid="player-time"
                    className="text-xs font-medium tabular-nums text-neutral-200"
                  >
                    {fmtDur(Math.floor(position))} / {total != null ? fmtDur(Math.round(total)) : '--:--'}
                  </span>

                  <span className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        haptic('click')
                        const next = !muted
                        setMuted(next)
                      }}
                      aria-label={muted ? 'Unmute' : 'Mute'}
                      aria-pressed={muted}
                      data-testid="player-mute"
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/10"
                    >
                      {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekTo(position - 10)}
                      aria-label="Back 10 seconds"
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/10"
                    >
                      <SkipBack className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => seekTo(position + 10)}
                      aria-label="Forward 10 seconds"
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/10"
                    >
                      <SkipForward className="h-4 w-4" />
                    </button>
                    <button
                      ref={gearRef}
                      type="button"
                      onClick={toggleSettings}
                      aria-label="Playback settings"
                      aria-haspopup="dialog"
                      aria-expanded={settingsOpen}
                      data-testid="player-settings-gear"
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                    >
                      <Settings className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        haptic('click')
                        void frameRef.current?.requestFullscreen?.().catch(() => {})
                      }}
                      aria-label="Fullscreen"
                      className="pressable flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-white/10"
                    >
                      <Maximize2 className="h-4 w-4" />
                    </button>
                  </span>
                </div>
              </div>

              {settingsOpen && !docked && !minimized && (
                <>
                  <button
                    type="button"
                    aria-label="Close settings"
                    data-testid="player-settings-backdrop"
                    onClick={closeSettings}
                    className="absolute inset-0 z-10 cursor-default"
                  />
                  <div
                    role="dialog"
                    aria-label="Playback settings"
                    data-testid="player-settings-panel"
                    className="settings-sheet absolute inset-x-0 bottom-0 z-20 max-h-[85%] overflow-y-auto rounded-t-[22px] border-t border-white/15 bg-[#101218]/95 px-4 pb-5 pt-3 backdrop-blur-xl"
                  >
                    <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-white">Playback settings</span>
                      <button
                        ref={panelCloseRef}
                        type="button"
                        onClick={closeSettings}
                        aria-label="Close settings"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-300 hover:bg-white/10"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {list.length >= 1 && (
                      <>
                        <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-[#8A8F98]">
                          Quality
                        </p>
                        <div className="mt-1 space-y-0.5">
                          {list.map((s) => (
                            <button
                              key={s.quality}
                              type="button"
                              data-testid={`quality-${s.quality}`}
                              aria-pressed={quality === s.quality}
                              onClick={() => {
                                haptic('tick')
                                closeSettings()
                                if (canPlay && streams) {
                                  retriesRef.current = 0
                                  void play(streams, s.quality, currentPos())
                                } else {
                                  setQuality(s.quality)
                                }
                              }}
                              className="flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm text-white hover:bg-white/[0.06]"
                            >
                              <span className="tabular-nums">{s.quality}</span>
                              {quality === s.quality && (
                                <Check className="h-4 w-4 shrink-0 text-[#FF3B30]" />
                              )}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    <p className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-[#8A8F98]">
                      Playback speed
                    </p>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {SPEED_OPTIONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          data-testid={`speed-${r}`}
                          aria-pressed={speed === r}
                          onClick={() => {
                            haptic('tick')
                            setSpeed(r)
                          }}
                          className={`flex min-h-[40px] items-center justify-center rounded-xl px-1 text-xs font-medium tabular-nums transition-colors ${
                            speed === r
                              ? 'bg-white text-black'
                              : 'border border-white/[0.08] bg-white/[0.06] text-neutral-200 hover:bg-white/[0.12]'
                          }`}
                        >
                          {r === 1 ? 'Normal' : `${r}×`}
                        </button>
                      ))}
                    </div>

                    <div className="mt-4 flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2.5">
                      <span className="text-sm font-medium text-white">Loop video</span>
                      <LiquidSwitch
                        checked={loop}
                        onChange={() => {
                          haptic('tick')
                          setLoop(!loop)
                        }}
                        label="Loop video"
                      />
                    </div>
                  </div>
                </>
              )}
            </>
          ) : !canPlay ? (
            <>
              {!id.startsWith('sample') ? (
                <img
                  decoding="async"
                  src={poster}
                  alt=""
                  className="h-full w-full object-cover"
                  onError={onPosterError}
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="h-full w-full"
                  style={{
                    background:
                      'radial-gradient(circle at 25% 20%, rgba(255,59,48,0.2), transparent 55%), radial-gradient(circle at 80% 80%, rgba(118,128,224,0.18), transparent 55%), linear-gradient(135deg, #13161f 0%, #0b0d12 100%)',
                  }}
                />
              )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
              {!minimized && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center">
                  <button
                    type="button"
                    onClick={() => haptic('click')}
                    aria-label="Play"
                    className="pressable flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-[0_16px_44px_rgba(0,0,0,0.8)]"
                  >
                    <Play className="ml-1 h-7 w-7 fill-black" />
                  </button>
                  <span className="liquid-glass-pill rounded-full px-3.5 py-1.5 text-xs font-medium text-white/90">
                    Preview mode — live playback runs in the Tauri app or Live Lab
                  </span>
                </div>
              )}
            </>
          ) : (
            <div className="relative flex h-full w-full items-center justify-center">
              <div
                data-testid="player-poster-loading"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
              >
                <img
                  decoding="async"
                  loading="eager"
                  src={poster}
                  alt=""
                  className="h-full w-full object-cover"
                  onError={onPosterError}
                />
                <div className="absolute inset-0 bg-black/30" />
              </div>
              {error ? (
                <div className="relative px-6 text-center">
                  <p className="mx-auto max-w-md text-sm text-neutral-100">{error}</p>
                  <button
                    type="button"
                    data-testid="player-retry"
                    onClick={retryLoad}
                    className="pressable mt-4 rounded-full bg-white px-5 py-2 text-xs font-semibold text-black"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div
                  role="status"
                  aria-label="Loading video"
                  data-testid="player-loading-spinner"
                  className="relative flex items-center justify-center"
                >
                  <span className="player-spinner" aria-hidden="true" />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  </div>

      {streams && !minimized && (
        <div className="mt-3 flex items-center justify-between gap-3 px-1">
          <p className="text-xs text-[#8A8F98]">
            {canPlay
              ? playMode === 'mux'
                ? 'Remuxed HD stream'
                : playMode === 'dual'
                  ? 'Synchronized HD stream'
                  : 'Ready to play'
              : 'Preview mode'}
          </p>
          <span
            data-testid="player-quality-status"
            className="shrink-0 text-xs font-medium tabular-nums text-[#8A8F98]"
          >
            {quality || 'Auto'}
            {speed !== 1 ? ` · ${speed}×` : ''}
          </span>
        </div>
      )}
    </div>
  )
})
