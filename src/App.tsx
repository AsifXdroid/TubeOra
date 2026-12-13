import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Download,
  Flame,
  History,
  Home,
  Library,
  Loader2,
  Maximize2,
  MoreVertical,
  Pause,
  Play,
  Search,
  Settings,
  Share2,
  SkipBack,
  SkipForward,
  User,
  Volume2,
  X,
} from 'lucide-react'
import { LiquidGlass } from './components/LiquidGlass'
import { click, haptic, hapticsEnabled, setHapticsEnabled, success, thud, tick, warning } from './haptics'
import { autoCheckDue, checkForUpdate, currentVersion, markChecked, openUpdate, type UpdateInfo } from './update'
import {
  channelVideos,
  inTauri,
  muxUrl,
  playerStreams,
  proxyUrl,
  search,
  searchSuggestions,
  trending,
  videoDetails,
  type ChannelDto,
  type HomeDto,
  type PlayerStreamsDto,
  type SearchDto,
  type StreamDto,
  type VideoDetailsDto,
  type VideoDto,
} from './api/youtube'

/*
 * TubeOra — v3 design (ported from the approved preview, 2026-12-13).
 * UX structure from Asif's reference image; DARK theme + restrained pure
 * glass (glass only on floating chrome: top nav, bottom search pill,
 * mini-player, player controls). Content surfaces are solid charcoal.
 * Mobile/Android only — desktop deferred by Asif (2026-12-13).
 * Screens for shots: ?screen=home|suggest|search|watch|library (&q=, &id=)
 */

type Screen =
  | { kind: 'home' }
  | { kind: 'suggest'; query: string }
  | { kind: 'search'; query: string }
  | { kind: 'watch'; id: string }
  | { kind: 'channel'; id: string }
  | { kind: 'library' }

const urlParams = new URLSearchParams(window.location.search)
const SHOT = false

/*
 * v3.2 tint variants (2026-12-13 — Asif: "reduce the darkness inside the
 * glass"; he then picked "Clearer glass", so CLEAR is the main variant).
 * ?tint=clear (default) | balanced | v31. BALANCED is kept for the
 * compare strip reference only. Tokens live in index.css (.tint-*).
 */
type TintId = 'clear' | 'balanced' | 'v31'
const TINT: TintId = (['clear', 'balanced', 'v31'] as const).includes(urlParams.get('tint') as TintId)
  ? (urlParams.get('tint') as TintId)
  : 'clear'
const TINT_GLASS: Record<TintId, { brightness: number; blurPx: number; scaleBoost: number; label: string }> = {
  clear: { brightness: 1.1, blurPx: 12, scaleBoost: 1.15, label: 'Clear glass' },
  balanced: { brightness: 1.06, blurPx: 13, scaleBoost: 1.07, label: 'Balanced glass' },
  v31: { brightness: 1.04, blurPx: 14, scaleBoost: 1, label: 'v3.1 glass' },
}
const GLASS = TINT_GLASS[TINT]

/*
 * v3.3 scroll-driven chrome (Asif, 2026-12-13 16:05 IST): scrolling
 * deeper into the feed hides the top bar and squeezes the search
 * pill into a corner circle; dragging back down reveals both.
 * ?chrome=hidden|shown locks the state for screenshot renders only.
 * ?squeeze=left|right picks the corner. Default LEFT (Asif,
 * 2026-12-13 16:07 IST): he is a right-thumb user, but the
 * mini-player's controls live on the right, so stacking the search
 * circle there too would crowd the thumb zone — frequent action
 * (play/pause) stays right under his thumb, occasional search sits
 * left. Real app: settings toggle "Search button side", default Left.
 * ?mini=1 forces the mini-player visible for renders (proves the
 * two never crowd); in live use it appears after playback starts.
 */
const CHROME_LOCK: string | null = null
const SQUEEZE_SIDE: 'left' | 'right' = 'left'
const FORCE_MINI = false
const initialScreen: Screen = { kind: 'home' }

const RED = '#e11d2e'

function fmtViews(n: number | null): string {
  if (n == null) return ''
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M views`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K views`
  return `${n} views`
}

function fmtDur(s: number | null): string {
  if (s == null) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

function statsLine(v: VideoDto): string {
  return [fmtViews(v.view_count), v.published_text].filter(Boolean).join(' · ')
}

/** TubeOra's own mark: red rounded square, white play. No borrowed branding. */
function LogoMark({ size = 34, round = 10 }: { size?: number; round?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center text-white"
      style={{ width: size, height: size, borderRadius: round, backgroundColor: RED }}
      aria-hidden="true"
    >
      <Play style={{ width: size * 0.52, height: size * 0.52 }} className="ml-[2px] fill-white" />
    </span>
  )
}

function Avatar({ v, size = 38 }: { v: VideoDto; size?: number }) {
  return (
    <span
      className="surface-3 flex shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-semibold text-neutral-200 ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      {v.channel_avatar ? <img decoding="async" src={v.channel_avatar} alt="" className="h-full w-full object-cover" loading="eager" /> : (v.channel_name ?? '?').slice(0, 1)}
    </span>
  )
}

/*
 * Thumbnail with duration pill bottom-left (reference position) and a quiet
 * Live pill only for truly-live videos (v2 fix kept).
 */
function Thumb({ v, radius = 24 }: { v: VideoDto; radius?: number }) {
  return (
    <div className="surface-2 relative w-full overflow-hidden ring-1 ring-white/[0.07]" style={{ borderRadius: radius }}>
      <div className="aspect-video w-full">
        {v.thumbnail ? (
          <img decoding="async" src={v.thumbnail} alt="" className="h-full w-full object-cover" loading="eager" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Play className="h-8 w-8 text-neutral-600" />
          </div>
        )}
      </div>
      {v.is_live ? (
        <span className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wide text-white" style={{ backgroundColor: RED }}>
          <span className="h-1.5 w-1.5 rounded-full bg-white" /> LIVE
        </span>
      ) : (
        v.duration_secs != null && (
          <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white">
            {fmtDur(v.duration_secs)}
          </span>
        )
      )}
    </div>
  )
}

function SubscribePill({ subscribed, onToggle }: { subscribed: boolean; onToggle: () => void }) {
  // v3.3: subscribing is a consequential confirm → medium impact (thud)
  // with the pill fill spring; unsubscribing is a light click.
  return subscribed ? (
    <button onClick={(e) => { e.stopPropagation(); click(); onToggle() }} className="pill-fill surface-3 shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold text-neutral-200 ring-1 ring-white/10">
      Subscribed
    </button>
  ) : (
    <button onClick={(e) => { e.stopPropagation(); thud(); onToggle() }} className="pill-fill shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold text-white" style={{ backgroundColor: RED }}>
      Subscribe
    </button>
  )
}

/** Large single-column video card (reference Home pattern). Solid surface — no glass behind cards. */
function LargeCard({ v, onOpen, onChannel, subscribed, onToggleSub }: {
  v: VideoDto
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subscribed: boolean
  onToggleSub: (channelId: string | null) => void
}) {
  return (
    <article className="w-full">
      <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="pressable block w-full text-left">
        <Thumb v={v} radius={24} />
      </button>
      <div className="mt-3.5 flex items-start gap-2 px-0.5">
        <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="min-w-0 flex-1 text-left">
          <span className="line-clamp-2 text-[17px] font-bold leading-[1.3] tracking-[-0.01em] text-neutral-50">{v.title}</span>
        </button>
        <span className="mt-0.5 shrink-0 text-neutral-500"><MoreVertical className="h-5 w-5" /></span>
      </div>
      <div className="mt-2.5 flex items-center gap-3 px-0.5">
        <button onClick={() => v.channel_id && onChannel(v.channel_id)} className="flex min-w-0 items-center gap-2.5 text-left">
          <Avatar v={v} />
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-medium text-neutral-300">{v.channel_name ?? ''}</span>
            <span className="block truncate text-[12px] text-neutral-500">{statsLine(v)}</span>
          </span>
        </button>
        <span className="ml-auto"><SubscribePill subscribed={subscribed} onToggle={() => onToggleSub(v.channel_id)} /></span>
      </div>
    </article>
  )
}

/** Compact list row (search results / Up next pattern from the reference). */
function CompactRow({ v, onOpen }: { v: VideoDto; onOpen: (id: string) => void }) {
  const stats = statsLine(v)
  return (
    <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="pressable flex w-full items-start gap-3.5 py-2.5 text-left">
      <span className="w-[136px] shrink-0"><Thumb v={v} radius={16} /></span>
      <span className="min-w-0 flex-1 pt-0.5">
        <span className="line-clamp-2 text-[15px] font-bold leading-[1.3] text-neutral-50">{v.title}</span>
        {v.channel_name && <span className="mt-1.5 block truncate text-[13px] text-neutral-400">{v.channel_name}</span>}
        {stats && <span className="block text-[12px] text-neutral-500">{stats}</span>}
      </span>
      <span className="mt-1 shrink-0 text-neutral-500"><MoreVertical className="h-[18px] w-[18px]" /></span>
    </button>
  )
}

// ---------- local library (history + favorites) ----------

interface LibraryState { history: VideoDto[]; favorites: VideoDto[] }

function loadLibrary(): LibraryState {
  try {
    const raw = localStorage.getItem('tubeora-library')
    if (raw) return JSON.parse(raw) as LibraryState
  } catch { /* fresh library */ }
  return { history: [], favorites: [] }
}

function saveLibrary(lib: LibraryState) {
  try { localStorage.setItem('tubeora-library', JSON.stringify(lib)) } catch { /* storage unavailable */ }
}

// ---------- Watch player (stream logic unchanged from v1/v2) ----------

function Player({ id }: { id: string }) {
  const [streams, setStreams] = useState<PlayerStreamsDto | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [quality, setQuality] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [muxed, setMuxed] = useState(false)

  const options = (p: PlayerStreamsDto) => {
    // One entry per quality LABEL (v2 fix: dedupe by label, prefer H.264).
    const dedupe = (list: StreamDto[]) => {
      const byLabel = new Map<string, StreamDto>()
      for (const s of list) {
        const cur = byLabel.get(s.quality)
        const score = (x: StreamDto) => (x.mime.includes('avc1') ? 1_000_000_000 : 0) + x.fps * 1_000_000 + x.bitrate
        if (!cur || score(s) > score(cur)) byLabel.set(s.quality, s)
      }
      return [...byLabel.values()].sort((a, b) => b.height - a.height)
    }
    if (p.video_streams.length) return { list: dedupe(p.video_streams), mux: false }
    const mp4 = p.video_only_streams.filter((x) => x.mime.startsWith('video/mp4'))
    return { list: dedupe(mp4.length ? mp4 : p.video_only_streams), mux: true }
  }
  const bestAudio = (p: PlayerStreamsDto) =>
    p.audio_streams.filter((a) => a.mime.includes('mp4a')).sort((a, b) => b.bitrate - a.bitrate)[0] ??
    p.audio_streams.slice().sort((a, b) => b.bitrate - a.bitrate)[0]

  const play = useCallback(async (p: PlayerStreamsDto, q?: string) => {
    const { list, mux } = options(p)
    if (!list.length) {
      if (p.hls_manifest_url) { setSrc(await proxyUrl(p.hls_manifest_url)); return }
      setError('No playable stream returned for this video.')
      return
    }
    const pick = list.find((x) => x.quality === q) ?? list.filter((x) => x.height <= 720).sort((a, b) => b.height - a.height)[0] ?? list[list.length - 1]
    setQuality(pick.quality)
    setMuxed(mux)
    if (mux) {
      const audio = bestAudio(p)
      if (!audio) { setError('This video has no audio stream to pair with the video.'); return }
      setSrc(await muxUrl(pick.url, audio.url))
    } else {
      setSrc(await proxyUrl(pick.url))
    }
  }, [])

  useEffect(() => {
    let alive = true
    setStreams(null); setSrc(null); setError(null)
    playerStreams(id).then(async (p) => { if (!alive) return; setStreams(p); await play(p) }).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [id, play])

  const list = streams ? options(streams).list : []
  const poster = inTauri ? `https://i.ytimg.com/vi/${id}/hq720.jpg` : `/preview-assets/poster-${id}.jpg`
  const posterFallback = `https://i.ytimg.com/vi/${id}/hq720.jpg`

  return (
    <div>
      {/* Restrained ambient artwork glow behind the player only */}
      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-4 -top-8 bottom-4 rounded-[32px]"
          style={{
            background:
              'radial-gradient(ellipse 85% 55% at 50% 0%, rgba(249,115,22,0.30), transparent 65%), radial-gradient(ellipse 60% 45% at 82% 12%, rgba(225,29,46,0.16), transparent 65%)',
          }}
        />
        <div className="soft-shadow relative aspect-video w-full overflow-hidden rounded-[24px] bg-black ring-1 ring-white/10">
          {inTauri && src ? (
            <video key={src} src={src} controls autoPlay playsInline className="h-full w-full" />
          ) : !inTauri ? (
            <>
              <img decoding="async" src={poster} alt="" className="h-full w-full object-cover" onError={(e) => { if (e.currentTarget.src !== posterFallback) e.currentTarget.src = posterFallback }} />
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/10" />
              <button onClick={() => haptic('click')} aria-label="Play" className="absolute left-1/2 top-1/2 flex h-[68px] w-[68px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-[0_16px_44px_-10px_rgba(0,0,0,0.8)]">
                <Play className="ml-1 h-8 w-8 fill-black" />
              </button>
              {/* True Liquid Glass on the floating player controls: static
                  surface over the poster, so SDF rim refraction is cheap
                  (v3.1 performance budget — refraction only here, the
                  suggestions bar and the top nav) */}
              <LiquidGlass radius={24} bezelWidth={12} refractionScale={Math.round(18 * GLASS.scaleBoost)} brightness={GLASS.brightness} blurPx={GLASS.blurPx} className="controls-fade absolute inset-x-3 bottom-3" style={{ position: 'absolute' }}>
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <Play className="h-4 w-4 shrink-0 fill-white text-white" />
                  <span className="text-xs tabular-nums text-neutral-300">0:00</span>
                  <span className="relative h-1 flex-1 rounded-full bg-white/20">
                    <span className="absolute inset-y-0 left-0 w-[8%] rounded-full" style={{ backgroundColor: RED }} />
                  </span>
                  <Volume2 className="h-4 w-4 shrink-0 text-neutral-300" />
                  <Settings className="h-4 w-4 shrink-0 text-neutral-300" />
                  <Maximize2 className="h-4 w-4 shrink-0 text-neutral-300" />
                </div>
              </LiquidGlass>
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              {error ? <p className="max-w-md px-6 text-center text-sm text-neutral-400">{error}</p> : <Loader2 className="h-8 w-8 animate-spin text-neutral-500" />}
            </div>
          )}
        </div>
      </div>
      {streams && list.length > 1 && (
        <div className="mt-3.5">
          <div className="shelf-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="mr-0.5 shrink-0 text-xs font-medium text-neutral-500">Quality</span>
            {list.map((s) => (
              <button
                key={s.quality}
                onClick={() => { haptic('tick'); inTauri ? streams && play(streams, s.quality) : setQuality(s.quality) }}
                className={`chip-settle shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-medium tabular-nums ring-1 ${quality === s.quality ? 'bg-white text-black ring-white' : 'surface-2 text-neutral-300 ring-white/[0.08]'}`}
              >
                {s.quality}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-right text-[11px] text-neutral-500">
            {inTauri ? (muxed ? 'Video + audio remuxed locally · seeking limited in v1' : 'Direct stream via local proxy') : 'Preview — playback runs in the app'}
          </p>
        </div>
      )}
    </div>
  )
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-16 text-neutral-400">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span className="text-sm">{label}</span>
    </div>
  )
}

function ErrorBox({ msg }: { msg: string }) {
  // v3.3: warning haptic lands with the visible error state (paired
  // feedback — never a buzz without a perceivable change).
  useEffect(() => { warning() }, [])
  return (
    <div className="surface-2 soft-shadow max-w-xl rounded-[20px] p-5 ring-1 ring-white/[0.07]">
      <p className="text-sm font-medium text-neutral-100">Couldn’t load this</p>
      <p className="mt-1 break-words text-[13px] text-neutral-400">{msg}</p>
    </div>
  )
}

/*
 * v3.1 close-up proof (preview-only): the same pill over the same test
 * backdrop — a thumbnail with straight vertical lines crossing the pill
 * rim. OLD = glassmorphism (even blur, uniform border, lines just fade).
 * NEW = Liquid Glass (lines kink at the rim, stay straight in the clear
 * centre, directional specular rim bright at the light corner).
 */
export default function App() {
  const [screen, setScreen] = useState<Screen>(initialScreen)
  const [query, setQuery] = useState(initialScreen.kind === 'suggest' ? initialScreen.query : initialScreen.kind === 'search' ? initialScreen.query : '')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [home, setHome] = useState<HomeDto | null>(null)
  const [homeErr, setHomeErr] = useState<string | null>(null)
  const [results, setResults] = useState<SearchDto | null>(null)
  const [searchErr, setSearchErr] = useState<string | null>(null)
  const [details, setDetails] = useState<VideoDetailsDto | null>(null)
  const [watchErr, setWatchErr] = useState<string | null>(null)
  const [channel, setChannel] = useState<ChannelDto | null>(null)
  const [channelErr, setChannelErr] = useState<string | null>(null)
  const [descOpen, setDescOpen] = useState(false)
  const [library, setLibrary] = useState<LibraryState>(loadLibrary)
  const [subs, setSubs] = useState<Set<string>>(new Set())
  const [miniPlaying, setMiniPlaying] = useState(true)
  const [hapticsOn, setHapticsOn] = useState(hapticsEnabled())
  // Squeezed search circle side (Asif 16:05 IST): LEFT default so the
  // right thumb keeps mini-player play/pause; user can flip in settings.
  const [squeezeSide, setSqueezeSide] = useState<'left' | 'right'>(() => {
    try { return localStorage.getItem('tubeora-search-side') === 'right' ? 'right' : SQUEEZE_SIDE } catch { return SQUEEZE_SIDE }
  })
  const sugTimer = useRef<number | undefined>(undefined)
  // In-app updates (Asif, 2026-12-13): quiet auto-check against GitHub
  // Releases at most once per 12h; failures stay silent (no banner).
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'latest' | 'error'>('idle')
  const [appVersion, setAppVersion] = useState('')
  useEffect(() => {
    void currentVersion().then(setAppVersion)
    if (!autoCheckDue()) return
    void checkForUpdate()
      .then((info) => { markChecked(); if (info) setUpdateInfo(info) })
      .catch(() => { /* offline or GitHub unreachable — stay silent */ })
  }, [])
  const runUpdateCheck = useCallback(async () => {
    setUpdateState('checking')
    try {
      const info = await checkForUpdate()
      markChecked()
      if (info) { setUpdateInfo(info); setUpdateState('idle'); success() }
      else { setUpdateState('latest'); tick() }
    } catch {
      setUpdateState('error')
      warning()
    }
  }, [])
  const applyUpdate = useCallback(async () => {
    if (!updateInfo) return
    try {
      await openUpdate(updateInfo.url)
      success()
    } catch {
      setUpdateState('error')
      warning()
    }
  }, [updateInfo])

  /*
   * Scroll-driven chrome (v3.3). Rules from MOTION_HAPTICS_LEARNING.md:
   * 1:1 tracking with the gesture (WWDC18), interruptible at any
   * point (reverse scroll reverses chrome from its current value),
   * momentum settles to the nearest rest state, transform/opacity
   * only, passive + rAF-throttled scroll handling, no layout thrash
   * (styles written directly to refs, no React re-render per frame).
   * Thresholds: hide begins only after 120px of feed depth
   * (hysteresis so the top of the feed never flickers); reveal
   * begins on the first upward delta anywhere in the feed — tied to
   * the downward drag itself (Asif, 16:06 IST) — and completes
   * under 64px. Settle threshold: 45% of travel. LOW_TICK fires
   * once when the squeeze completes and once when the top bar fully
   * reveals; nothing during continuous scroll (WWDC19 utility).
   * Reduced motion: instant state swap, no slide.
   */
  const headerRef = useRef<HTMLElement | null>(null)
  const pillWrapRef = useRef<HTMLDivElement | null>(null)
  const pillBtnRef = useRef<HTMLButtonElement | null>(null)
  const pillLeadRef = useRef<HTMLSpanElement | null>(null)
  const pillIconRef = useRef<HTMLSpanElement | null>(null)
  const miniRef = useRef<HTMLDivElement | null>(null)
  const chromeOffsetRef = useRef(0)
  const chromeApplyRef = useRef<() => void>(() => {})
  const chromeSettleToRef = useRef<(target: number) => void>(() => {})

  useEffect(() => {
    const HIDE_PX = 92
    let offset = CHROME_LOCK === 'hidden' ? HIDE_PX : 0
    let lastY = window.scrollY
    let raf = 0
    let settleRaf = 0
    let settleTimer: number | undefined
    let squeezedDone = offset === HIDE_PX
    let revealedDone = offset === 0
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // Cached measurement: the scroll path performs NO layout reads.
    let pillFullWidth = 0
    const measure = () => { pillFullWidth = pillWrapRef.current?.clientWidth ?? pillFullWidth }
    measure()
    window.addEventListener('resize', measure)

    const apply = () => {
      chromeOffsetRef.current = offset
      const p = offset / HIDE_PX
      const header = headerRef.current
      if (header) {
        header.style.transform = `translateY(${-offset}px)`
        header.style.opacity = String(1 - p)
        header.style.pointerEvents = p > 0.5 ? 'none' : ''
        // Fully hidden → visibility:hidden so the nav's refraction
        // stops rasterising entirely while off-screen (perf budget).
        header.style.visibility = p >= 1 ? 'hidden' : 'visible'
        // will-change only while the chrome is actually moving.
        header.style.willChange = p > 0 && p < 1 ? 'transform, opacity' : ''
      }
      const btn = pillBtnRef.current
      if (btn && pillFullWidth > 0) {
        const full = pillFullWidth
        btn.style.width = `${full - (full - 56) * p}px`
        btn.style.height = `${62 - 6 * p}px`
        btn.style.paddingLeft = `${20 * (1 - p)}px`
        btn.style.paddingRight = `${20 * (1 - p)}px`
        btn.style.justifyContent = p > 0.6 ? 'center' : 'flex-start'
      }
      const lead = pillLeadRef.current
      if (lead) {
        lead.style.opacity = String(Math.max(0, 1 - p * 1.8))
        lead.style.width = p > 0.55 ? '0px' : ''
      }
      const icon = pillIconRef.current
      if (icon) icon.style.marginLeft = p > 0.6 ? '0px' : 'auto'
      const mini = miniRef.current
      if (mini) {
        // Mini-player is playback, not chrome: never hidden, compacts 3%.
        mini.style.transform = `scale(${1 - 0.03 * p})`
        mini.style.transformOrigin = 'bottom center'
      }
      if (p >= 1 && !squeezedDone) { squeezedDone = true; revealedDone = false; haptic('lowTick') }
      if (p <= 0 && !revealedDone) { revealedDone = true; squeezedDone = false; haptic('lowTick') }
    }
    chromeApplyRef.current = apply

    const settleTo = (target: number) => {
      cancelAnimationFrame(settleRaf)
      if (reduced) { offset = target; apply(); return }
      const from = offset
      const start = performance.now()
      const dur = 240 // spatial spring settle (standard scheme)
      const step = (t: number) => {
        const k = Math.min(1, (t - start) / dur)
        offset = from + (target - from) * (1 - Math.pow(1 - k, 3))
        apply()
        if (k < 1) settleRaf = requestAnimationFrame(step)
      }
      settleRaf = requestAnimationFrame(step)
    }
    chromeSettleToRef.current = settleTo

    let scrollIdleTimer: number | undefined
    const onScroll = () => {
      if (CHROME_LOCK) { apply(); return }
      // While scrolling, the top bar drops its SVG refraction for
      // specular-solid (backdrop-filter would repaint every frame
      // over the moving backdrop); refraction returns at rest.
      headerRef.current?.classList.add('chrome-scrolling')
      window.clearTimeout(scrollIdleTimer)
      scrollIdleTimer = window.setTimeout(() => headerRef.current?.classList.remove('chrome-scrolling'), 150)
      cancelAnimationFrame(settleRaf) // interruptible: new gesture wins
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const y = window.scrollY
        const delta = y - lastY
        lastY = y
        if (y < 64) offset = 0
        else if (y > 120 || offset > 0) offset = Math.min(HIDE_PX, Math.max(0, offset + delta))
        apply()
        window.clearTimeout(settleTimer)
        settleTimer = window.setTimeout(() => settleTo(offset > HIDE_PX * 0.45 ? HIDE_PX : 0), 130)
      })
    }

    apply()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', measure)
      cancelAnimationFrame(raf)
      cancelAnimationFrame(settleRaf)
      window.clearTimeout(settleTimer)
      window.clearTimeout(scrollIdleTimer)
    }
  }, [])

  // Re-apply chrome state when screens mount/unmount chrome elements.
  useEffect(() => { chromeApplyRef.current() }, [screen])

  const open = useCallback((id: string) => setScreen({ kind: 'watch', id }), [])
  const openChannel = useCallback((id: string) => setScreen({ kind: 'channel', id }), [])
  const toggleSub = useCallback((channelId: string | null) => {
    if (!channelId) return
    setSubs((prev) => { const next = new Set(prev); if (next.has(channelId)) next.delete(channelId); else next.add(channelId); return next })
  }, [])

  useEffect(() => {
    if (screen.kind !== 'home' || home) return
    trending().then(setHome).catch((e) => setHomeErr(String(e)))
  }, [screen.kind, home])

  useEffect(() => {
    if (screen.kind !== 'search') return
    setResults(null); setSearchErr(null)
    search(screen.query).then(setResults).catch((e) => setSearchErr(String(e)))
  }, [screen])

  useEffect(() => {
    if (screen.kind !== 'suggest') return
    searchSuggestions(screen.query).then(setSuggestions).catch(() => setSuggestions([]))
  }, [screen])

  useEffect(() => {
    if (screen.kind !== 'watch') return
    setDetails(null); setWatchErr(null); setDescOpen(false)
    videoDetails(screen.id)
      .then((d) => {
        setDetails(d)
        setLibrary((prev) => {
          const entry: VideoDto = { id: d.id, title: d.title, thumbnail: null, duration_secs: null, channel_id: d.channel_id, channel_name: d.channel_name, channel_avatar: d.channel_avatar, view_count: d.view_count, published_text: d.published_text, is_live: d.is_live, is_short: false }
          const next = { ...prev, history: [entry, ...prev.history.filter((x) => x.id !== d.id)].slice(0, 60) }
          saveLibrary(next)
          return next
        })
      })
      .catch((e) => setWatchErr(String(e)))
  }, [screen])

  useEffect(() => {
    if (screen.kind !== 'channel') return
    setChannel(null); setChannelErr(null)
    channelVideos(screen.id).then(setChannel).catch((e) => setChannelErr(String(e)))
  }, [screen])

  const onSuggestQuery = (q: string) => {
    setQuery(q)
    window.clearTimeout(sugTimer.current)
    if (!q.trim()) { setSuggestions([]); return }
    sugTimer.current = window.setTimeout(() => {
      searchSuggestions(q).then(setSuggestions).catch(() => setSuggestions([]))
    }, 180)
  }

  const submitSearch = (q: string) => {
    const queryText = q.trim()
    if (!queryText) return
    setQuery(queryText)
    setScreen({ kind: 'search', query: queryText })
  }

  const isFav = details ? library.favorites.some((x) => x.id === details.id) : false
  const toggleFav = () => {
    if (!details) return
    // v3.3: save-complete is a task success; unsave is a light click.
    if (isFav) click(); else success()
    setLibrary((prev) => {
      const entry: VideoDto = { id: details.id, title: details.title, thumbnail: null, duration_secs: null, channel_id: details.channel_id, channel_name: details.channel_name, channel_avatar: details.channel_avatar, view_count: details.view_count, published_text: details.published_text, is_live: details.is_live, is_short: false }
      const next = { ...prev, favorites: isFav ? prev.favorites.filter((x) => x.id !== details.id) : [entry, ...prev.favorites] }
      saveLibrary(next)
      return next
    })
  }

  const miniVideo: VideoDto | null = screen.kind === 'search' && results?.videos.length ? results.videos[0] : FORCE_MINI && home?.videos.length ? home.videos[0] : null
  const showBottomChrome = screen.kind !== 'suggest'
  const contentPad = miniVideo ? 'pb-48' : 'pb-32'

  // v3.3: mini-player landing — soft thud timed to the slide-up settle
  // (collision feel). Fires once per newly appearing mini-player video.
  // v3.3 shelf snap: tick only when scrolling settles on a NEW poster
  // (throttled, threshold-based — never continuous scroll buzz).
  const shelfSnapTimer = useRef<number | undefined>(undefined)
  const shelfSnapIndex = useRef(0)
  const onShelfScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    window.clearTimeout(shelfSnapTimer.current)
    shelfSnapTimer.current = window.setTimeout(() => {
      const idx = Math.round(el.scrollLeft / 274)
      if (idx !== shelfSnapIndex.current) {
        shelfSnapIndex.current = idx
        tick('shelf-snap', 120)
      }
    }, 120)
  }

  const miniLandedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!miniVideo) { miniLandedRef.current = null; return }
    if (miniLandedRef.current === miniVideo.id) return
    miniLandedRef.current = miniVideo.id
    const t = window.setTimeout(() => thud(), 300)
    return () => window.clearTimeout(t)
  }, [miniVideo])

  const navIcon = (active: boolean) =>
    `nav-tab flex h-10 w-10 items-center justify-center rounded-full ${active ? '' : 'text-neutral-400 hover:text-neutral-100'}`

  return (
    <div className={`tint-${TINT} mx-auto min-h-screen w-full max-w-[480px] bg-[#0a0a0c] text-neutral-50 shadow-[0_0_80px_rgba(0,0,0,0.8)]`}>
      {/* Top navigation — floating glass chrome (reference: icon row + active pill) */}
      {screen.kind !== 'suggest' && (
        <header ref={headerRef} className="sticky top-3 z-40 px-4">
          {/* Top nav: true Liquid Glass refraction (one of ≤3 backdrop
              surfaces per screen in the v3.1 performance budget) */}
          <LiquidGlass radius={28} bezelWidth={16} refractionScale={Math.round(16 * GLASS.scaleBoost)} brightness={GLASS.brightness} blurPx={GLASS.blurPx}>
          <nav className="flex items-center justify-between py-2 pl-2 pr-3" aria-label="Primary">
            <button
              onClick={() => { haptic('tick'); setScreen({ kind: 'home' }) }}
              className={`nav-tab flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-semibold ${screen.kind === 'home' ? 'text-white' : 'text-neutral-400'}`}
              style={screen.kind === 'home' ? { backgroundColor: 'rgba(225,29,46,0.22)', color: '#ff8f9a', boxShadow: 'inset 0 0 0 1px rgba(225,29,46,0.35)' } : undefined}
            >
              <Home className="h-[18px] w-[18px]" /> Home
            </button>
            <button onClick={() => { haptic('tick'); setScreen({ kind: 'home' }) }} className={navIcon(false)} aria-label="Discover"><Flame className="h-5 w-5" /></button>
            <button onClick={() => { haptic('tick'); setScreen({ kind: 'library' }) }} className={`${navIcon(screen.kind === 'library')} relative`} aria-label={updateInfo ? 'Library, update available' : 'Library'}><Library className="h-5 w-5" />{updateInfo && <span className="absolute right-1 top-1 h-2 w-2 rounded-full" style={{ backgroundColor: RED }} />}</button>
            <button onClick={() => { haptic('tick'); setScreen({ kind: 'library' }) }} className={navIcon(false)} aria-label="Saved"><Bookmark className="h-5 w-5" /></button>
            <button className={navIcon(false)} aria-label="Profile"><User className="h-5 w-5" /></button>
          </nav>
          </LiquidGlass>
        </header>
      )}


      <main className={`px-4 pt-4 ${contentPad}`}>
        {screen.kind === 'home' && (
          <>
            {homeErr ? <ErrorBox msg={homeErr} /> : !home ? <Spinner label="Loading your feed from the Rust core…" /> : (
              <>
                {/* v3.2 cinematic featured-video hero (Asif 16:00 IST:
                    "A bit Apple TV or Netflix type feel" — flavour, not a
                    redesign; his UX base structure stays). Full-bleed
                    artwork, gradient fade into the page, static ambient
                    glow sampled from the artwork (gradients only — no live
                    blur, performance budget), large tight-tracked title,
                    Play + Subscribe pills. Resolves promo-vs-featured in
                    favour of featured video. */}
                <div className="relative">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-x-4 -top-8 h-64"
                    style={{
                      background:
                        'radial-gradient(ellipse 70% 90% at 28% 0%, rgba(236,72,153,0.20), transparent 62%), radial-gradient(ellipse 65% 90% at 76% 0%, rgba(249,115,22,0.18), transparent 62%)',
                    }}
                  />
                  <section className="hero-settle soft-shadow relative overflow-hidden rounded-[28px] bg-black ring-1 ring-white/10">
                    <div className="relative aspect-[3/4] w-full">
                      {home.videos[0]?.thumbnail && (
                        <img decoding="async" src={home.videos[0].thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover" loading="eager" />
                      )}
                      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black via-black/25 to-transparent" />
                      <div className="absolute inset-x-0 bottom-0 p-6">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-300">Featured</p>
                        <h1 className="mt-2.5 text-[30px] font-bold leading-[1.14] tracking-[-0.02em] text-white">
                          {home.videos[0]?.title}
                        </h1>
                        {home.videos[0] && (
                          <p className="mt-2 text-[13px] text-neutral-300">
                            {home.videos[0].channel_name}
                            {statsLine(home.videos[0]) ? ` · ${statsLine(home.videos[0])}` : ''}
                          </p>
                        )}
                        <div className="mt-4 flex items-center gap-2.5">
                          <button
                            onClick={() => { thud(); home.videos[0] && open(home.videos[0].id) }}
                            className="pressable-expressive flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-[14px] font-semibold text-black hover:bg-neutral-200"
                          >
                            <Play className="h-4 w-4 fill-black" /> Play
                          </button>
                          {home.videos[0]?.channel_id && (
                            <button
                              onClick={() => { if (subs.has(home.videos[0].channel_id!)) click(); else thud(); toggleSub(home.videos[0].channel_id!) }}
                              className="pill-fill rounded-full px-5 py-2.5 text-[14px] font-semibold text-white"
                              style={{ backgroundColor: subs.has(home.videos[0].channel_id) ? 'rgba(255,255,255,0.16)' : RED }}
                            >
                              {subs.has(home.videos[0].channel_id) ? 'Subscribed' : 'Subscribe'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Netflix-style poster shelf above the large cards, so
                    both languages are visible for Asif to judge. Neutral
                    shelf title from the captured set — no invented
                    personalisation claims. */}
                <section className="mt-10">
                  <div className="mb-4 flex items-baseline gap-3">
                    <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-neutral-100">Top picks</h2>
                  </div>
                  <div onScroll={onShelfScroll} className="shelf-scroll -mx-4 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-1">
                    {home.videos.slice(1, 9).map((v) => (
                      <button key={v.id} onClick={() => { haptic('tick'); open(v.id) }} className="pressable w-[254px] shrink-0 snap-start text-left">
                        <span className="relative block aspect-video w-full overflow-hidden rounded-[18px] ring-1 ring-white/10">
                          {v.thumbnail && <img decoding="async" src={v.thumbnail} alt="" className="h-full w-full object-cover" loading="eager" />}
                          {fmtDur(v.duration_secs) && (
                            <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-white">
                              {fmtDur(v.duration_secs)}
                            </span>
                          )}
                        </span>
                        <span className="mt-2.5 line-clamp-2 block text-[14px] font-medium leading-snug text-neutral-50">{v.title}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-neutral-500">
                          {[v.channel_name, statsLine(v)].filter(Boolean).join(' · ')}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>

                <div className="mt-12 flex items-baseline gap-3">
                  <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-neutral-100">Discover</h2>
                </div>
                <div className="mt-5 flex flex-col gap-10">
                  {home.videos.slice(9, 14).map((v) => (
                    <LargeCard key={v.id} v={v} onOpen={open} onChannel={openChannel} subscribed={!!v.channel_id && subs.has(v.channel_id)} onToggleSub={toggleSub} />
                  ))}
                </div>

                <section className="mt-12">
                  <div className="mb-2 flex items-baseline gap-3">
                    <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-neutral-100">More to explore</h2>
                    <span className="text-[12px] text-neutral-500">{Math.max(0, home.videos.length - 14)} videos</span>
                    <span className="h-px flex-1 bg-white/[0.07]" />
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {home.videos.slice(14, 24).map((v) => <CompactRow key={v.id} v={v} onOpen={open} />)}
                  </div>
                </section>
              </>
            )}
          </>
        )}

        {screen.kind === 'suggest' && (
          <section>
            {/* Search bar — true Liquid Glass refraction (static surface),
                red circular search button stays solid. v3.3: spatial
                morph entrance as the bottom pill expands into search. */}
            <div className="searchbar-enter">
            <LiquidGlass radius={30} bezelWidth={16} refractionScale={Math.round(16 * GLASS.scaleBoost)} brightness={GLASS.brightness} blurPx={GLASS.blurPx}>
            <div className="flex items-center gap-2 py-2 pl-2 pr-2">
              <button onClick={() => setScreen({ kind: 'home' })} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-200" aria-label="Back">
                <ArrowLeft className="h-5 w-5" />
              </button>
              <input
                value={query}
                onChange={(e) => onSuggestQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitSearch(query)}
                placeholder="Search"
                className="min-w-0 flex-1 bg-transparent text-[16px] font-medium text-neutral-50 placeholder:text-neutral-500 focus:outline-none"
                autoFocus={!SHOT}
              />
              {query && (
                <button onClick={() => onSuggestQuery('')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-400" aria-label="Clear">
                  <X className="h-[18px] w-[18px]" />
                </button>
              )}
              <button onClick={() => { haptic('click'); submitSearch(query) }} className="pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: RED }} aria-label="Search">
                <Search className="h-5 w-5" />
              </button>
            </div>
            </LiquidGlass>
            </div>

            {/* Suggestion chips — quiet solid tint, kept clean (no glass plates) */}
            <div className="shelf-scroll mt-4 flex gap-2 overflow-x-auto pb-1">
              {['music', 'beats', 'radio', 'chill', 'hip hop', 'girl'].map((chip) => (
                <button key={chip} onClick={() => { haptic('tick'); submitSearch(`${query} ${chip}`.trim()) }} className="pressable surface-2 shrink-0 rounded-full px-4 py-2 text-[13px] font-medium text-neutral-300 ring-1 ring-white/[0.08]">
                  {chip}
                </button>
              ))}
            </div>

            <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500">Suggestions</p>
            <div className="mt-1 divide-y divide-white/[0.05]">
              {suggestions.map((s) => {
                const q = query.trim().toLowerCase()
                const bold = q && s.toLowerCase().startsWith(q) ? s.slice(0, q.length) : ''
                const rest = bold ? s.slice(q.length) : s
                return (
                  <button key={s} onClick={() => { tick(); submitSearch(s) }} className="pressable flex w-full items-center gap-4 py-4 text-left">
                    <History className="h-5 w-5 shrink-0 text-neutral-500" />
                    <span className="min-w-0 flex-1 truncate text-[16px] text-neutral-300">
                      {bold && <span className="font-bold text-neutral-50">{bold}</span>}{rest}
                    </span>
                  </button>
                )
              })}
            </div>
            {suggestions.length === 0 && <p className="py-10 text-center text-sm text-neutral-500">Start typing to see suggestions.</p>}

            <p className="mt-8 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500">Popular right now</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['songs', 'rust', 'gaming', 'news', 'comedy', 'technology'].map((chip) => (
                <button key={chip} onClick={() => { haptic('tick'); submitSearch(chip) }} className="pressable surface-2 rounded-full px-4 py-2 text-[13px] font-medium text-neutral-300 ring-1 ring-white/[0.08]">
                  {chip}
                </button>
              ))}
            </div>
          </section>
        )}

        {screen.kind === 'search' && (
          <section>
            <div className="flex items-baseline gap-3">
              <h1 className="text-[20px] font-bold tracking-tight text-neutral-50">Results for “{screen.query}”</h1>
              {results && <span className="text-[12px] text-neutral-500">{results.videos.length} videos</span>}
            </div>
            {results?.corrected_query && <p className="mt-1 text-sm text-neutral-500">Showing results for “{results.corrected_query}”</p>}
            <div className="mt-4">
              {searchErr ? <ErrorBox msg={searchErr} /> : !results ? <Spinner label="Searching…" /> : (
                <>
                  {results.channels.length > 0 && (
                    <div className="mb-4 flex flex-wrap gap-2">
                      {results.channels.map((c) => (
                        <button key={c.id} onClick={() => openChannel(c.id)} className="surface-2 flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 ring-1 ring-white/[0.08]">
                          <span className="surface-3 flex h-9 w-9 items-center justify-center overflow-hidden rounded-full text-sm font-semibold ring-1 ring-white/10">
                            {c.avatar ? <img decoding="async" src={c.avatar} alt="" className="h-full w-full object-cover" loading="eager" /> : c.name.slice(0, 1)}
                          </span>
                          <span className="text-left">
                            <span className="block text-sm font-semibold text-neutral-100">{c.name}</span>
                            <span className="block text-[11px] text-neutral-500">{c.handle ?? ''}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="divide-y divide-white/[0.05]">
                    {results.videos.map((v) => <CompactRow key={v.id} v={v} onOpen={open} />)}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {screen.kind === 'watch' && (
          <section>
            <Player id={screen.id} />
            {watchErr ? <div className="mt-6"><ErrorBox msg={watchErr} /></div> : !details ? <Spinner label="Loading video details…" /> : (
              <>
                <h1 className="mt-5 text-[21px] font-bold leading-[1.3] tracking-[-0.01em] text-neutral-50">{details.title}</h1>
                <p className="mt-2 text-[13px] tabular-nums text-neutral-500">
                  {[fmtViews(details.view_count), details.published_text].filter(Boolean).join(' · ')}
                  {details.like_count != null ? ` · ${details.like_count.toLocaleString()} likes` : ''}
                </p>
                <div className="mt-4 flex items-center gap-3">
                  <button onClick={() => openChannel(details.channel_id)} className="flex min-w-0 items-center gap-3 text-left">
                    <span className="surface-3 flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-semibold ring-1 ring-white/10">
                      {details.channel_avatar ? <img decoding="async" src={details.channel_avatar} alt="" className="h-full w-full object-cover" loading="eager" /> : details.channel_name.slice(0, 1)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold text-neutral-100">{details.channel_name}</span>
                      <span className="block text-[12px] text-neutral-500">{details.subscriber_count ? `${fmtViews(details.subscriber_count).replace(' views', '')} subscribers` : ''}</span>
                    </span>
                  </button>
                  <span className="ml-auto"><SubscribePill subscribed={subs.has(details.channel_id)} onToggle={() => toggleSub(details.channel_id)} /></span>
                </div>
                <div className="mt-4 flex gap-2">
                  <button onClick={toggleFav} className={`pill-fill flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold ring-1 ${isFav ? 'bg-white text-black ring-white' : 'surface-2 text-neutral-200 ring-white/[0.08]'}`}>
                    {isFav ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />} {isFav ? 'Saved' : 'Save'}
                  </button>
                  <span className="surface-2 flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-neutral-200 ring-1 ring-white/[0.08]">
                    <Share2 className="h-4 w-4" /> Share
                  </span>
                </div>
                <div className="surface-1 soft-shadow mt-5 rounded-[20px] p-4 ring-1 ring-white/[0.06]">
                  <p className={`whitespace-pre-wrap text-sm leading-relaxed text-neutral-300 ${descOpen ? '' : 'line-clamp-3'}`}>{details.description}</p>
                  <button onClick={() => setDescOpen(!descOpen)} className="mt-2 flex items-center gap-1 text-[13px] font-semibold text-neutral-200">
                    {descOpen ? 'Show less' : 'Show more'} <ChevronDown className={`h-3.5 w-3.5 transition ${descOpen ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                <div className="mt-8">
                  <div className="mb-2 flex items-baseline gap-3">
                    <h2 className="text-[17px] font-bold tracking-tight text-neutral-50">Up next</h2>
                    <span className="text-[12px] text-neutral-500">{details.recommended.length} videos</span>
                    <span className="h-px flex-1 bg-white/[0.07]" />
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {details.recommended.slice(0, 12).map((v) => <CompactRow key={v.id} v={v} onOpen={open} />)}
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {screen.kind === 'channel' && (
          <section>
            {channelErr ? <ErrorBox msg={channelErr} /> : !channel ? <Spinner label="Loading channel…" /> : (
              <>
                {channel.banner && (
                  <div className="mb-5 h-32 w-full overflow-hidden rounded-[24px] ring-1 ring-white/10">
                    <img decoding="async" src={channel.banner} alt="" className="h-full w-full object-cover" loading="eager" />
                  </div>
                )}
                <div className="flex items-center gap-4">
                  <span className="surface-3 flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-full text-xl font-bold ring-1 ring-white/10">
                    {channel.avatar ? <img decoding="async" src={channel.avatar} alt="" className="h-full w-full object-cover" loading="eager" /> : channel.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <h1 className="truncate text-[22px] font-bold tracking-tight text-neutral-50">{channel.name}</h1>
                    <p className="mt-0.5 text-[13px] text-neutral-500">
                      {[channel.handle, channel.subscriber_count ? `${fmtViews(channel.subscriber_count).replace(' views', '')} subscribers` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className="ml-auto"><SubscribePill subscribed={subs.has(channel.id)} onToggle={() => toggleSub(channel.id)} /></span>
                </div>
                {channel.description && <p className="mt-4 line-clamp-2 text-sm leading-relaxed text-neutral-400">{channel.description}</p>}
                <div className="mt-8 flex flex-col gap-10">
                  {channel.videos.slice(0, 6).map((v) => (
                    <LargeCard key={v.id} v={v} onOpen={open} onChannel={openChannel} subscribed={!!v.channel_id && subs.has(v.channel_id)} onToggleSub={toggleSub} />
                  ))}
                </div>
              </>
            )}
          </section>
        )}


        {screen.kind === 'library' && (
          <section>
            <h1 className="text-[22px] font-bold tracking-tight text-neutral-50">Library</h1>
            {/* Update banner: only when GitHub has a newer release.
                Entrance uses the effects spring; reduced-motion users
                get the instant state (CSS handles it). */}
            {updateInfo && (
              <div className="miniplayer-enter mt-6 rounded-[20px] p-4 ring-1 ring-white/[0.1]" style={{ backgroundColor: 'rgba(229,9,20,0.12)' }}>
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: RED }}>
                    <Download className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-neutral-50">TubeOra v{updateInfo.version} available</span>
                    <span className="block text-[12px] text-neutral-400">You are on v{appVersion || '…'} — the download opens in your browser and installs over this app.</span>
                  </span>
                  <button onClick={() => void applyUpdate()} className="pressable shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold text-white" style={{ backgroundColor: RED }}>
                    Update
                  </button>
                </div>
              </div>
            )}
            {/* v3.3 settings: haptics toggle is separate from motion.
                Turning ON confirms with a click on the thumb landing;
                turning OFF is silent (feedback confirms, never decorates). */}
            <div className="surface-2 mt-6 rounded-[20px] p-4 ring-1 ring-white/[0.07]">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">Haptic feedback</span>
                  <span className="block text-[12px] text-neutral-500">Tactile confirms for taps, selections and landings. Motion follows your system reduced-motion setting.</span>
                </span>
                <button
                  role="switch"
                  aria-checked={hapticsOn}
                  aria-label="Haptic feedback"
                  onClick={() => {
                    const next = !hapticsOn
                    setHapticsEnabled(next)
                    setHapticsOn(next)
                    if (next) click()
                  }}
                  className="toggle-track relative h-8 w-[52px] shrink-0 rounded-full"
                  style={{ backgroundColor: hapticsOn ? RED : 'rgba(255,255,255,0.14)' }}
                >
                  <span className="toggle-thumb absolute top-1 h-6 w-6 rounded-full bg-white shadow" style={{ transform: hapticsOn ? 'translateX(24px)' : 'translateX(4px)', left: 0 }} />
                </button>
              </div>
              {/* Scroll-chrome setting (Asif 16:05 IST): squeezed search
                  circle side. Left default keeps the right thumb free
                  for mini-player play/pause. */}
              <div className="mt-4 flex items-center gap-3 border-t border-white/[0.06] pt-4">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">Search button side</span>
                  <span className="block text-[12px] text-neutral-500">Where the search circle sits while scrolling. Left keeps play/pause under your right thumb.</span>
                </span>
                <span className="surface-3 flex shrink-0 rounded-full p-1 ring-1 ring-white/10">
                  {(['left', 'right'] as const).map((side) => (
                    <button
                      key={side}
                      onClick={() => { tick(); setSqueezeSide(side); try { localStorage.setItem('tubeora-search-side', side) } catch { /* preview only */ } }}
                      className="chip-settle rounded-full px-3 py-1.5 text-[12px] font-semibold capitalize"
                      style={squeezeSide === side ? { backgroundColor: RED, color: '#fff' } : { color: '#a3a3a3' }}
                    >
                      {side}
                    </button>
                  ))}
                </span>
              </div>
              {/* Updates row: manual check against GitHub Releases. */}
              <div className="mt-4 flex items-center gap-3 border-t border-white/[0.06] pt-4">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">App updates</span>
                  <span className="block text-[12px] text-neutral-500">
                    {updateState === 'checking' && 'Checking GitHub…'}
                    {updateState === 'latest' && `You're on the latest version (v${appVersion}).`}
                    {updateState === 'error' && 'Could not reach GitHub — check your connection and try again.'}
                    {updateState === 'idle' && (updateInfo ? `v${updateInfo.version} is ready above.` : `TubeOra v${appVersion || '…'} · updates come from GitHub Releases.`)}
                  </span>
                </span>
                <button
                  onClick={() => void runUpdateCheck()}
                  disabled={updateState === 'checking'}
                  className="pressable surface-3 flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-semibold text-neutral-100 ring-1 ring-white/10 disabled:opacity-50"
                >
                  {updateState === 'checking' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Check
                </button>
              </div>
            </div>
            <h2 className="mb-1 mt-8 flex items-center gap-2 text-[16px] font-bold text-neutral-100"><History className="h-[18px] w-[18px] text-neutral-400" /> Watch history</h2>
            {library.history.length ? (
              <div className="divide-y divide-white/[0.05]">{library.history.map((v) => <CompactRow key={v.id} v={v} onOpen={open} />)}</div>
            ) : (
              <p className="py-4 text-sm text-neutral-500">Videos you watch will appear here, stored only on this device.</p>
            )}
            <h2 className="mb-1 mt-10 flex items-center gap-2 text-[16px] font-bold text-neutral-100"><Bookmark className="h-[18px] w-[18px] text-neutral-400" /> Saved</h2>
            {library.favorites.length ? (
              <div className="divide-y divide-white/[0.05]">{library.favorites.map((v) => <CompactRow key={v.id} v={v} onOpen={open} />)}</div>
            ) : (
              <p className="py-4 text-sm text-neutral-500">Tap Save on any video to keep it here.</p>
            )}
          </section>
        )}
      </main>

      {/* Floating bottom chrome — glass only here (mini-player + search pill) */}
      {showBottomChrome && (
        <div className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[480px] px-4 pb-4">
          {miniVideo && (
            /* Specular-solid pill: floats over scrolling rows, so no live
               backdrop blur (Playora Track 2 performance lesson) */
            <div ref={miniRef} className="miniplayer-enter liquid-glass-pill mb-3 overflow-hidden rounded-[22px]">
              <div className="h-[3px] w-full bg-white/10">
                <div className="h-full w-[38%] rounded-full" style={{ backgroundColor: RED }} />
              </div>
              <div className="flex items-center gap-3 px-3.5 py-3">
                <button onClick={() => open(miniVideo.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span className="surface-2 h-[52px] w-[52px] shrink-0 overflow-hidden rounded-[14px] ring-1 ring-white/10">
                    {miniVideo.thumbnail && <img decoding="async" src={miniVideo.thumbnail} alt="" className="h-full w-full object-cover" loading="eager" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-semibold text-neutral-50">{miniVideo.title}</span>
                    <span className="glass-subtext block truncate text-[12px] text-neutral-400">{miniVideo.channel_name ?? ''}</span>
                  </span>
                </button>
                <span className="flex shrink-0 items-center gap-1 text-neutral-100">
                  <button className="flex h-9 w-9 items-center justify-center rounded-full" aria-label="Previous"><SkipBack className="h-5 w-5 fill-current" /></button>
                  <button onClick={() => { haptic('click'); setMiniPlaying(!miniPlaying) }} className="pressable flex h-10 w-10 items-center justify-center rounded-full" aria-label={miniPlaying ? 'Pause' : 'Play'}>
                    <span key={String(miniPlaying)} className="icon-morph flex">{miniPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current" />}</span>
                  </button>
                  <button className="flex h-9 w-9 items-center justify-center rounded-full" aria-label="Next"><SkipForward className="h-5 w-5 fill-current" /></button>
                </span>
              </div>
            </div>
          )}
          {/* Scroll chrome: pill squeezes to a 56px corner circle on
              scroll-down (Clear specular-solid kept, no live blur);
              tapping the circle expands it, then opens search. */}
          <div ref={pillWrapRef} className={`flex ${squeezeSide === 'left' ? 'justify-start' : 'justify-end'}`}>
            <button
              ref={pillBtnRef}
              onClick={() => {
                haptic('tick')
                if (chromeOffsetRef.current > 55) {
                  chromeSettleToRef.current(0)
                  window.setTimeout(() => setScreen({ kind: 'suggest', query: '' }), 260)
                } else {
                  setScreen({ kind: 'suggest', query: '' })
                }
              }}
              className="pressable liquid-glass-pill flex items-center gap-3 overflow-hidden rounded-full text-left"
              style={{ width: '100%', height: 62 }}
              aria-label="Search"
            >
              <span ref={pillLeadRef} className="flex items-center gap-3 overflow-hidden">
                <LogoMark size={30} round={9} />
                <span className="glass-search-label whitespace-nowrap text-[15px] font-medium text-neutral-400">Search</span>
              </span>
              <span ref={pillIconRef} className="flex shrink-0" style={{ marginLeft: 'auto' }}>
                <Search className="h-5 w-5 text-neutral-200" />
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
