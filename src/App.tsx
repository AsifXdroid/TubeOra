import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Check,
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
  ThumbsUp,
  Trash2,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { LiquidGlass } from './components/LiquidGlass'
import { useGlassPress } from './utils/glassPress'
import { HOVER_X, HOVER_Y, stepSpring } from './utils/glassPhysics'
import { click, haptic, hapticsEnabled, setHapticsEnabled, success, thud, tick, warning } from './haptics'
import { autoCheckDue, checkForUpdate, currentVersion, markChecked, openUpdate, type UpdateInfo } from './update'
import {
  backendSwitchSupported,
  channelVideos,
  getBackend,
  inTauri,
  isDevBridge,
  muxUrl,
  playerStreams,
  proxyUrl,
  search,
  searchSuggestions,
  type SearchFilterId,
  setBackend,
  trending,
  videoDetails,
  type ChannelDto,
  type ExtractionBackend,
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
 * glass (glass only on floating chrome: bottom nav bar, top-right
 * search circle, mini-player, player controls). Content surfaces are
 * solid charcoal. Chrome v2 (2026-12-13 18:12 IST): nav at the bottom,
 * squeezes to a Home circle on scroll; search top-right.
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
 * Chrome v2 (Asif, 2026-12-13 18:12 IST) — supersedes the v3.3
 * top-nav + bottom-search-pill chrome: the navigation bar lives at
 * the BOTTOM as a floating Liquid Glass bar; scrolling down squeezes
 * it into a single Home circle so media gets the full screen;
 * tapping the squeezed Home circle expands the bar again; scrolling
 * back to the top also expands it. Search is a compact glass circle
 * in the TOP-RIGHT corner. The squeezed Home circle sits LEFT
 * (SQUEEZED_NAV_SIDE — one-line changeable): Asif is a right-thumb
 * user and the mini-player's play/pause controls stay right under
 * his thumb, so the occasional expand-tap sits left.
 * CHROME_LOCK 'hidden' locks the squeezed state for screenshot
 * renders only. FORCE_MINI forces the mini-player visible for
 * renders; in live use it appears after playback starts.
 */
const CHROME_LOCK: string | null = null
const SQUEEZED_NAV_SIDE: 'left' | 'right' = 'left'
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

function Avatar({ v, size = 38 }: { v: VideoDto; size?: number }) {
  return (
    <span
      className="surface-3 flex shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-semibold text-neutral-200 ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      {v.channel_avatar ? <img decoding="async" src={v.channel_avatar} alt="" className="h-full w-full object-cover" loading="lazy" /> : (v.channel_name ?? '?').slice(0, 1)}
    </span>
  )
}

/*
 * Thumbnail with duration pill bottom-left (reference position) and a quiet
 * Live pill only for truly-live videos (v2 fix kept).
 */
function Thumb({ v, radius = 24, loading = 'eager', small = false }: { v: VideoDto; radius?: number; loading?: 'eager' | 'lazy'; small?: boolean }) {
  // Fix G4/G19: compact rows use the 320px mqdefault thumbnail
  // instead of the 1280px hq720; large cards keep the DTO image.
  const baseSrc = small && v.thumbnail?.includes('i.ytimg.com') ? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` : v.thumbnail
  // Fix G15: shimmer while the thumbnail loads, fall back through
  // smaller YouTube sizes on error, and only then show a soft
  // placeholder — never a flat grey box.
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const fallbacks = /^[\w-]{11}$/.test(v.id)
    ? [`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`]
    : []
  const src = attempt === 0 ? baseSrc : fallbacks[attempt - 1] ?? null
  return (
    <div className="surface-2 relative w-full overflow-hidden ring-1 ring-white/[0.07]" style={{ borderRadius: radius }}>
      <div className="relative aspect-video w-full">
        {src ? (
          <>
            {!loaded && <div aria-hidden="true" className="skeleton-soft absolute inset-0" />}
            <img
              decoding="async"
              src={src}
              alt=""
              loading={loading}
              onLoad={() => setLoaded(true)}
              onError={() => { setLoaded(false); setAttempt((a) => a + 1) }}
              className={`h-full w-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
            />
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center" style={{ background: 'radial-gradient(ellipse 80% 100% at 50% 0%, rgba(255,255,255,0.07), transparent 70%)' }}>
            <Play className="h-8 w-8 text-neutral-500" />
          </div>
        )}
      </div>
      {v.is_live ? (
        <span className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wide text-white" style={{ backgroundColor: RED }}>
          <span className="h-1.5 w-1.5 rounded-full bg-white" /> LIVE
        </span>
      ) : (
        v.duration_secs != null && (
          // Fix G10/G15: duration badge sits bottom-right.
          <span data-testid="duration-badge" className="absolute bottom-2.5 right-2.5 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white">
            {fmtDur(v.duration_secs)}
          </span>
        )
      )}
    </div>
  )
}

function SubscribePill({ subscribed, onToggle, quiet = false }: { subscribed: boolean; onToggle: () => void; quiet?: boolean }) {
  // v3.3: subscribing is a consequential confirm → medium impact (thud)
  // with the pill fill spring; unsubscribing is a light click.
  // Fix G15: feed cards use the quiet treatment (neutral pill) so a
  // column of cards is not a column of red buttons; Watch/Channel
  // keep the red primary pill.
  if (quiet) {
    return (
      <button
        onClick={(e) => { e.stopPropagation(); if (subscribed) click(); else thud(); onToggle() }}
        data-testid="subscribe-pill-quiet"
        className={`pill-fill shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold ring-1 ${subscribed ? 'surface-3 text-neutral-300 ring-white/10' : 'bg-white text-black ring-white'}`}
      >
        {subscribed ? 'Subscribed' : 'Subscribe'}
      </button>
    )
  }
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
function LargeCard({ v, onOpen, onChannel, subscribed, onToggleSub, thumbLoading = 'eager', channelCard = false, saved, onToggleSave }: {
  v: VideoDto
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subscribed: boolean
  onToggleSub: (channelId: string | null) => void
  thumbLoading?: 'eager' | 'lazy'
  /** Fix G5: on a channel's own page the avatar/Subscribe row is
   *  redundant (and channel fields are absent) — show views/date. */
  channelCard?: boolean
  saved?: boolean
  onToggleSave?: (v: VideoDto) => void
}) {
  // Fix G15: the card's 3-dot is a real menu (same actions as
  // CompactRow), not a decorative icon.
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyLink = async () => {
    const url = `https://www.youtube.com/watch?v=${v.id}`
    try { await navigator.clipboard.writeText(url) } catch { /* clipboard unavailable */ }
    setCopied(true)
    window.setTimeout(() => { setCopied(false); setMenuOpen(false) }, 900)
  }
  return (
    <article className="feed-card relative w-full">
      <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="pressable block w-full text-left">
        <Thumb v={v} radius={24} loading={thumbLoading} />
      </button>
      <div className="mt-3.5 flex items-start gap-2 px-0.5">
        <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="min-w-0 flex-1 text-left">
          <span className="line-clamp-2 text-[17px] font-bold leading-[1.3] tracking-[-0.01em] text-neutral-50">{v.title}</span>
        </button>
        <button
          onClick={() => { haptic('tick'); setMenuOpen(!menuOpen) }}
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="card-menu-btn"
          className="pressable -mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-400"
        >
          <MoreVertical className="h-5 w-5" />
        </button>
      </div>
      {menuOpen && (
        <>
          <button aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setMenuOpen(false)} />
          <div role="menu" data-testid="card-menu" className="surface-2 absolute right-0 top-[calc(56.25%+52px)] z-50 w-52 overflow-hidden rounded-[16px] py-1.5 shadow-[0_18px_44px_-12px_rgba(0,0,0,0.8)] ring-1 ring-white/10">
            {onToggleSave && (
              <button role="menuitem" onClick={() => { haptic('click'); onToggleSave(v); setMenuOpen(false) }} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
                {saved ? <BookmarkCheck className="h-4 w-4 shrink-0" /> : <Bookmark className="h-4 w-4 shrink-0" />}
                {saved ? 'Remove from Saved' : 'Save to Library'}
              </button>
            )}
            {!channelCard && v.channel_id && (
              <button role="menuitem" onClick={() => { haptic('tick'); setMenuOpen(false); onChannel(v.channel_id!) }} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
                <User className="h-4 w-4 shrink-0" /> Go to channel
              </button>
            )}
            <button role="menuitem" onClick={() => void copyLink()} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
              {copied ? <Check className="h-4 w-4 shrink-0" /> : <Share2 className="h-4 w-4 shrink-0" />}
              {copied ? 'Link copied' : 'Copy link'}
            </button>
          </div>
        </>
      )}
      {channelCard ? (
        statsLine(v) && <p className="mt-1.5 px-0.5 text-[12px] text-neutral-500">{statsLine(v)}</p>
      ) : (
        <div className="mt-2.5 flex items-center gap-3 px-0.5">
          <button onClick={() => v.channel_id && onChannel(v.channel_id)} className="flex min-w-0 items-center gap-2.5 text-left">
            <Avatar v={v} />
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-medium text-neutral-300">{v.channel_name ?? ''}</span>
              <span className="block truncate text-[12px] text-neutral-500">{statsLine(v)}</span>
            </span>
          </button>
          <span className="ml-auto"><SubscribePill quiet subscribed={subscribed} onToggle={() => onToggleSub(v.channel_id)} /></span>
        </div>
      )}
    </article>
  )
}

/** Compact list row (search results / Up next pattern from the reference). */
function CompactRow({ v, onOpen, onChannel, saved, onToggleSave, onRemoveFromHistory }: {
  v: VideoDto
  onOpen: (id: string) => void
  onChannel?: (id: string) => void
  saved?: boolean
  onToggleSave?: (v: VideoDto) => void
  onRemoveFromHistory?: (v: VideoDto) => void
}) {
  const stats = statsLine(v)
  // Fix G6: the 3-dot opens a real menu (save, channel, copy link).
  const [menuOpen, setMenuOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyLink = async () => {
    const url = `https://www.youtube.com/watch?v=${v.id}`
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = url
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    window.setTimeout(() => { setCopied(false); setMenuOpen(false) }, 900)
  }
  return (
    <div className="feed-row relative flex w-full scroll-mb-32 scroll-mt-24 items-start gap-3.5 py-2.5">
      <button onClick={() => { haptic('tick'); onOpen(v.id) }} className="pressable flex min-w-0 flex-1 items-start gap-3.5 text-left">
        <span className="w-[136px] shrink-0"><Thumb v={v} radius={16} loading="lazy" small /></span>
        <span className="min-w-0 flex-1 pt-0.5">
          <span className="line-clamp-2 text-[15px] font-bold leading-[1.3] text-neutral-50">{v.title}</span>
          {v.channel_name && <span className="mt-1.5 block truncate text-[13px] text-neutral-400">{v.channel_name}</span>}
          {stats && <span className="block text-[12px] text-neutral-500">{stats}</span>}
        </span>
      </button>
      <button
        onClick={() => { haptic('tick'); setMenuOpen(!menuOpen) }}
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        data-testid="row-menu-btn"
        className="pressable -mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-400"
      >
        <MoreVertical className="h-[18px] w-[18px]" />
      </button>
      {menuOpen && (
        <>
          <button aria-label="Close menu" className="fixed inset-0 z-40 cursor-default" onClick={() => setMenuOpen(false)} />
          <div role="menu" data-testid="row-menu" className="surface-2 absolute right-0 top-11 z-50 w-52 overflow-hidden rounded-[16px] py-1.5 shadow-[0_18px_44px_-12px_rgba(0,0,0,0.8)] ring-1 ring-white/10">
            {onToggleSave && (
              <button role="menuitem" onClick={() => { haptic('click'); onToggleSave(v); setMenuOpen(false) }} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
                {saved ? <BookmarkCheck className="h-4 w-4 shrink-0" /> : <Bookmark className="h-4 w-4 shrink-0" />}
                {saved ? 'Remove from Saved' : 'Save to Library'}
              </button>
            )}
            {onChannel && v.channel_id && (
              <button role="menuitem" onClick={() => { haptic('tick'); setMenuOpen(false); onChannel(v.channel_id!) }} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
                <User className="h-4 w-4 shrink-0" /> Go to channel
              </button>
            )}
            <button role="menuitem" onClick={() => void copyLink()} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10">
              {copied ? <Check className="h-4 w-4 shrink-0" /> : <Share2 className="h-4 w-4 shrink-0" />}
              {copied ? 'Link copied' : 'Copy link'}
            </button>
            {onRemoveFromHistory && (
              <button role="menuitem" data-testid="remove-from-history" onClick={() => { haptic('click'); onRemoveFromHistory(v); setMenuOpen(false) }} className="flex min-h-[44px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-red-300 active:bg-white/10">
                <Trash2 className="h-4 w-4 shrink-0" /> Remove from history
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ---------- local library (history + favorites) ----------

interface LibraryState { history: VideoDto[]; favorites: VideoDto[] }

function loadLibrary(): LibraryState {
  try {
    const raw = localStorage.getItem('tubeora-library')
    if (raw) {
      const lib = JSON.parse(raw) as LibraryState
      // Fix G10: older entries were stored with thumbnail: null
      // (grey play boxes in Library). Heal them from the video
      // id — YouTube's thumbnail URL is id-derived.
      const heal = (v: VideoDto): VideoDto =>
        v.thumbnail == null && /^[\w-]{11}$/.test(v.id)
          ? { ...v, thumbnail: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` }
          : v
      return { history: (lib.history ?? []).map(heal), favorites: (lib.favorites ?? []).map(heal) }
    }
  } catch { /* fresh library */ }
  return { history: [], favorites: [] }
}

function saveLibrary(lib: LibraryState) {
  try { localStorage.setItem('tubeora-library', JSON.stringify(lib)) } catch { /* storage unavailable */ }
}

// Fix G11: liked videos persist on-device (no account exists, so a
// like is a local mark; the shown count is YouTube's + yours).
function loadLikes(): Set<string> {
  try {
    const raw = localStorage.getItem('tubeora-likes')
    if (raw) return new Set(JSON.parse(raw) as string[])
  } catch { /* fresh likes */ }
  return new Set()
}

function saveLikes(likes: Set<string>) {
  try { localStorage.setItem('tubeora-likes', JSON.stringify([...likes])) } catch { /* storage unavailable */ }
}

// ---------- Watch player ----------

/*
 * Fix A (2026-12-13, Asif: a ~2-hour video showed ~15 seconds and
 * then died as "not available / corrupt"). Root cause: muxed
 * (video-only + audio-only) playback is a growing ffmpeg remux pipe,
 * so the <video> element's duration is only what has been remuxed so
 * far — native controls showed that partial duration as the total.
 * When the remux feed broke mid-stream (one failed proxy chunk
 * truncated it), the element fired a decode error / spurious end
 * and playback died with no recovery.
 *
 * Fix, player-agnostic where sensible (Step 2's Media3 path reuses
 * the same rules):
 * 1. Displayed total = DTO duration (VideoDto.duration_secs) when
 *    known; the element's duration is only a fallback for direct
 *    streams. The remux-grown partial duration is never the total.
 * 2. Custom controls with offset accounting: displayed position =
 *    offset + element.currentTime. Seeking a muxed stream re-muxes
 *    from the target (ffmpeg input seeking via mux start offset);
 *    direct streams seek natively.
 * 3. Spurious-end recovery: 'ended'/error/stall before the real end
 *    resumes from the current position (re-mux at that offset),
 *    up to 3 retries with backoff; only then an honest error with
 *    a Retry button. A real end (position within 3s of total)
 *    shows the replay state, never an error.
 * 4. Quality switches re-mux at the current position.
 */
/*
 * Fix #5 (2026-12-13, Asif: "The quality options should not be open
 * quality speed and all other things will be inside a settings panel
 * or 3 dots"). Quality, playback speed and loop live behind a gear
 * button in a settings sheet over the player — never as an open chip
 * row. Speed/loop persist for the session (module state, mirrored to
 * localStorage) so they carry to the next video. Opening the sheet
 * pushes one history entry; the phone/browser back button closes the
 * sheet first (App's popstate guard below checks for the open panel
 * and suppresses the pop that a UI close triggers itself).
 */
/*
 * Fix #8 (2026-12-13, Asif: player start showed a grey screen with
 * no loading animation). The player frame now holds the video
 * thumbnail (DTO thumbnail, hq720/hqdefault fallback) from the
 * first Watch render until the first frame is actually presented —
 * requestVideoFrameCallback where available, loadeddata/playing/
 * timeupdate fallbacks elsewhere — then crossfades it out (~200ms,
 * instant under reduced motion). One loading treatment: a centred
 * ring spinner (static dots under reduced motion, role="status")
 * while streams load, before the first frame, while buffering
 * ('waiting', or 'stalled' with no progress), and across recovery
 * re-muxes; never during normal playback, a user pause, the replay
 * state, or the error state (Fix A's Retry replaces it). Re-muxes
 * after the first frame (quality switch, seek, recovery) hold the
 * outgoing element's last frame on a canvas instead of the poster.
 * Switching videos resets the poster to the new thumbnail.
 */
const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
function loadSessionSpeed(): number {
  try {
    const v = Number(localStorage.getItem('tubeora-speed'))
    return SPEED_OPTIONS.includes(v) ? v : 1
  } catch { return 1 }
}
function loadSessionLoop(): boolean {
  try { return localStorage.getItem('tubeora-loop') === '1' } catch { return false }
}
let sessionSpeed = loadSessionSpeed()
let sessionLoop = loadSessionLoop()
let settingsPopSuppressUntil = 0

function Player({ id, dtoDuration, dtoThumbnail }: { id: string; dtoDuration: number | null; dtoThumbnail?: string | null }) {
  // Liquid Glass press morph on the Watch control buttons.
  const watchPlayPressRef = useGlassPress<HTMLButtonElement>()
  const watchMutePressRef = useGlassPress<HTMLButtonElement>()
  const watchBack10PressRef = useGlassPress<HTMLButtonElement>()
  const watchFwd10PressRef = useGlassPress<HTMLButtonElement>()
  const watchGearPressRef = useGlassPress<HTMLButtonElement>()
  const watchFullPressRef = useGlassPress<HTMLButtonElement>()
  const dockTogglePressRef = useGlassPress<HTMLButtonElement>()
  const [streams, setStreams] = useState<PlayerStreamsDto | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [srcNonce, setSrcNonce] = useState(0)
  const [quality, setQuality] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [muxed, setMuxed] = useState(false)
  const [position, setPosition] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [elementDuration, setElementDuration] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  // Fix #8: hold the video thumbnail until the first frame is
  // actually presented, so starting a stream never shows a grey
  // box. firstFrameShown is per video (drives the poster);
  // elementFrameReady is per <video> element instance (drives the
  // held last frame across re-muxes); wantPlay mirrors the play
  // intent ref so the spinner never shows over a user pause.
  const [firstFrameShown, setFirstFrameShown] = useState(false)
  const [elementFrameReady, setElementFrameReady] = useState(false)
  const [posterGone, setPosterGone] = useState(false)
  const [holdReady, setHoldReady] = useState(false)
  const [wantPlay, setWantPlayState] = useState(true)
  const [recovering, setRecovering] = useState(false)
  const [ended, setEnded] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  // Fix G11: mute/volume toggle in the player controls.
  const [muted, setMuted] = useState(false)
  // Fix #5: quality/speed live behind a settings panel, never open.
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [speed, setSpeedState] = useState(sessionSpeed)
  const [loop, setLoopState] = useState(sessionLoop)
  const loopRef = useRef(sessionLoop)
  const settingsOpenRef = useRef(false)
  const settingsEntryRef = useRef(false)
  const gearRef = useRef<HTMLButtonElement | null>(null)
  const barBtnRef = useRef<HTMLButtonElement | null>(null)
  const panelCloseRef = useRef<HTMLButtonElement | null>(null)
  const lastOpenerRef = useRef<'gear' | 'bar'>('gear')

  const setSpeed = useCallback((r: number) => {
    sessionSpeed = r
    try { localStorage.setItem('tubeora-speed', String(r)) } catch { /* storage unavailable */ }
    setSpeedState(r)
  }, [])
  const setLoop = useCallback((on: boolean) => {
    sessionLoop = on
    loopRef.current = on
    try { localStorage.setItem('tubeora-loop', on ? '1' : '0') } catch { /* storage unavailable */ }
    setLoopState(on)
  }, [])

  const openSettings = useCallback((opener: 'gear' | 'bar') => {
    lastOpenerRef.current = opener
    settingsOpenRef.current = true
    setSettingsOpen(true)
    try { window.history.pushState({ tubeoraSettings: true }, ''); settingsEntryRef.current = true } catch { /* history unavailable */ }
  }, [])

  /** Close the sheet; focus returns to the button that opened it. */
  const closeSettings = useCallback((fromPop = false) => {
    settingsOpenRef.current = false
    setSettingsOpen(false)
    requestAnimationFrame(() => {
      ;(lastOpenerRef.current === 'bar' ? barBtnRef.current : gearRef.current)?.focus()
    })
    if (!fromPop && settingsEntryRef.current) {
      settingsEntryRef.current = false
      settingsPopSuppressUntil = Date.now() + 1000
      window.history.back()
    } else if (fromPop) {
      settingsEntryRef.current = false
    }
  }, [])

  const toggleSettings = useCallback((opener: 'gear' | 'bar') => {
    haptic('click')
    if (settingsOpenRef.current) closeSettings()
    else openSettings(opener)
  }, [openSettings, closeSettings])

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const frameWrapRef = useRef<HTMLDivElement | null>(null)
  // Fix #9: scrolling down the Watch page docks the playing video
  // as a small player at the top-left (below the back button,
  // clear of the top-right search circle and the bottom-left
  // squeezed Home button); scrolling back up restores it. The
  // same <video> element moves, so playback never interrupts.
  const [docked, setDocked] = useState(false)
  const offsetRef = useRef(0)
  const lastPosRef = useRef(0)
  const retriesRef = useRef(0)
  const recoveringRef = useRef(false)
  const recoveryBasePosRef = useRef(0)
  const lastProgressAtRef = useRef(0)
  const lastCtRef = useRef(0)
  const wantPlayRef = useRef(true)
  const pickRef = useRef<{ quality: string; mux: boolean; videoUrl: string; audioUrl: string | null; directUrl: string | null } | null>(null)
  const hideTimerRef = useRef<number | undefined>(undefined)
  // Fix #8 refs: the held-frame canvas (drawn from the outgoing
  // element before a re-mux swaps it), first-frame bookkeeping for
  // the presented-frame detection, and the stalled-grace timer.
  const holdCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const firstFrameShownRef = useRef(false)
  const loadedDataAtRef = useRef(0)
  const stalledTimerRef = useRef<number | undefined>(undefined)
  const idRef = useRef(id)
  idRef.current = id

  /** Play intent lives in a ref for callbacks; mirror it to state
   *  so render-time gates (the loading spinner) can read it. */
  const setWantPlay = useCallback((v: boolean) => {
    wantPlayRef.current = v
    setWantPlayState(v)
  }, [])

  // Fix G11: mute survives element swaps (quality changes).
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted
  }, [muted, src])

  // Fix #5: playback speed applies immediately and survives reloads.
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed, src])

  // Fix #9: dock when the player's home slot has scrolled past;
  // undock (with hysteresis) when it comes back into view.
  useEffect(() => {
    if (!src) { setDocked(false); return }
    const onScroll = () => {
      const el = frameWrapRef.current
      if (!el) return
      const bottom = el.getBoundingClientRect().bottom
      setDocked((prev) => (prev ? bottom <= 220 : bottom < 150))
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [src])

  const scrollToPlayer = useCallback(() => {
    haptic('tick')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  /*
   * Fix #8 first-frame detection. 'loadeddata' alone can fire while
   * the surface still shows the element's empty (grey) background,
   * so the poster is held until a frame is actually presented:
   * requestVideoFrameCallback where available (fires on the first
   * frame handed to the compositor), with fallbacks for engines
   * without it — loadeddata + readyState/videoWidth on the next
   * animation frame, 'playing'/'timeupdate' once currentTime
   * advances, and a 1.5s safety mark after loadeddata so a paused
   * first frame (blocked autoplay) can never trap the poster.
   */
  const markFrameReady = useCallback(() => {
    firstFrameShownRef.current = true
    setElementFrameReady(true)
    setFirstFrameShown(true)
  }, [])

  /** Snapshot the outgoing element's frame so a re-mux (quality
   *  switch, seek, recovery) holds the last frame instead of
   *  flashing the thumbnail or a grey box. Drawing into a visible
   *  canvas works even for cross-origin streams (only readback is
   *  blocked), so no data URL is involved. */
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
    } catch { /* frame not capturable — poster/native fallback covers */ }
  }, [])

  useEffect(() => {
    if (!src) return
    const v = videoRef.current
    if (!v) return
    let cancelled = false
    let handle: number | undefined
    const rvfc = (v as unknown as { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback
    const cancelRvfc = (v as unknown as { cancelVideoFrameCallback?: (h: number) => void }).cancelVideoFrameCallback
    if (rvfc) {
      handle = rvfc.call(v, () => { if (!cancelled) markFrameReady() })
    }
    // Safety net: a decoded frame that never gets presented (e.g.
    // autoplay blocked while paused) still retires the poster.
    const safety = window.setInterval(() => {
      if (cancelled) return
      if (v.readyState >= 2 && v.videoWidth > 0 && loadedDataAtRef.current > 0 && performance.now() - loadedDataAtRef.current > 1500) {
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

  // Fix #8: once the first frame is presented, crossfade the poster
  // out (~200ms via .player-poster; instant under reduced motion),
  // then unmount it.
  useEffect(() => {
    if (!firstFrameShown) return
    let reduced = false
    try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { /* matchMedia unavailable */ }
    const t = window.setTimeout(() => setPosterGone(true), reduced ? 0 : 240)
    return () => window.clearTimeout(t)
  }, [firstFrameShown])

  // Fix #5: keep the controls (and the gear) visible while the
  // settings panel is open; focus lands on the panel's close button.
  useEffect(() => {
    if (settingsOpen) {
      window.clearTimeout(hideTimerRef.current)
      setControlsVisible(true)
      panelCloseRef.current?.focus()
    }
  }, [settingsOpen])

  // Fix #5: phone/browser back closes the sheet first (App's popstate
  // guard dispatches this instead of navigating); Escape closes too.
  useEffect(() => {
    const onClose = () => { if (settingsOpenRef.current) closeSettings(true) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && settingsOpenRef.current) closeSettings() }
    window.addEventListener('tubeora-close-settings', onClose)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('tubeora-close-settings', onClose)
      window.removeEventListener('keydown', onKey)
    }
  }, [closeSettings])

  // Total duration: DTO first; element duration only as a direct-stream
  // fallback (for muxed pipes it is the remuxed-so-far partial value).
  const total = dtoDuration != null && dtoDuration > 0 ? dtoDuration : !muxed ? elementDuration : null
  const totalRef = useRef<number | null>(null)
  totalRef.current = total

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
  // Fix G18: prefer the video's ORIGINAL audio track — never an
  // auto-dub (the old pick chose the highest-bitrate mp4a, which
  // could be a dubbed-auto track). Track flags come from the
  // cores; the URL check is a belt-and-braces fallback.
  const bestAudio = (p: PlayerStreamsDto) => {
    const score = (a: PlayerStreamsDto['audio_streams'][number]) =>
      (a.is_original === false || a.url.includes('dubbed-auto') ? -1_000_000_000 : 0) +
      (a.is_default ? 10_000_000 : 0) +
      (a.mime.includes('mp4a') ? 1_000_000 : 0) +
      a.bitrate
    return p.audio_streams.slice().sort((a, b) => score(b) - score(a))[0]
  }

  const pendingSeekRef = useRef(0)

  /** Load the current pick at an absolute position (seconds). */
  const loadAt = useCallback(async (pos: number) => {
    const pick = pickRef.current
    if (!pick) return
    // Fix #8: a re-mux swaps the element — hold its last frame
    // (poster only before this video's first frame) and treat the
    // incoming element as not-yet-presented.
    if (firstFrameShownRef.current) captureHoldFrame()
    loadedDataAtRef.current = 0
    setElementFrameReady(false)
    const target = Math.max(0, pos)
    offsetRef.current = pick.mux ? target : 0
    lastPosRef.current = target
    lastCtRef.current = 0
    lastProgressAtRef.current = performance.now()
    setPosition(target)
    setEnded(false)
    // Fix G18: a load triggered after a user pause (e.g. a
    // recovery timer racing the pause) must not resurrect the
    // Buffering badge.
    setBuffering(wantPlayRef.current)
    if (pick.mux) {
      if (!pick.audioUrl) { setError('This video has no audio stream to pair with the video.'); return }
      setSrc(await muxUrl(pick.videoUrl, pick.audioUrl, target))
    } else if (pick.directUrl) {
      setSrc(pick.directUrl)
      // Direct streams seek natively once metadata is in (see
      // onLoadedMetadata: pendingSeekRef).
      pendingSeekRef.current = target
    }
    setSrcNonce((n) => n + 1)
  }, [captureHoldFrame])

  const play = useCallback(async (p: PlayerStreamsDto, q?: string, startAt = 0) => {
    const { list, mux } = options(p)
    if (!list.length) {
      if (p.hls_manifest_url) {
        pickRef.current = { quality: '', mux: false, videoUrl: '', audioUrl: null, directUrl: await proxyUrl(p.hls_manifest_url) }
        setMuxed(false)
        await loadAt(startAt)
        return
      }
      setError('No playable stream returned for this video.')
      return
    }
    const pick = list.find((x) => x.quality === q) ?? list.filter((x) => x.height <= 720).sort((a, b) => b.height - a.height)[0] ?? list[list.length - 1]
    setQuality(pick.quality)
    setMuxed(mux)
    if (mux) {
      const audio = bestAudio(p)
      if (!audio) { setError('This video has no audio stream to pair with the video.'); return }
      pickRef.current = { quality: pick.quality, mux: true, videoUrl: pick.url, audioUrl: audio.url, directUrl: null }
    } else {
      pickRef.current = { quality: pick.quality, mux: false, videoUrl: pick.url, audioUrl: null, directUrl: await proxyUrl(pick.url) }
    }
    await loadAt(startAt)
  }, [loadAt])

  useEffect(() => {
    let alive = true
    setStreams(null); setSrc(null); setError(null)
    // Fix #8: a new video starts on its own thumbnail again.
    firstFrameShownRef.current = false
    loadedDataAtRef.current = 0
    setFirstFrameShown(false)
    setElementFrameReady(false)
    setPosterGone(false)
    setHoldReady(false)
    setBuffering(false)
    retriesRef.current = 0
    recoveringRef.current = false
    setRecovering(false)
    offsetRef.current = 0
    lastPosRef.current = 0
    setPosition(0)
    setEnded(false)
    // Fix #5: a new video starts with the settings sheet closed.
    settingsOpenRef.current = false
    settingsEntryRef.current = false
    setSettingsOpen(false)
    setWantPlay(true)
    playerStreams(id).then(async (p) => { if (!alive) return; setStreams(p); await play(p) }).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [id, play, setWantPlay])

  const currentPos = useCallback(() => {
    const v = videoRef.current
    if (!v) return lastPosRef.current
    return offsetRef.current + v.currentTime
  }, [])

  /** Resume from a position after a spurious end/error/stall. */
  const recover = useCallback((reason: string) => {
    if (recoveringRef.current) return
    const pos = Math.max(0, lastPosRef.current)
    const tot = totalRef.current
    if (tot != null && pos >= tot - 3) {
      // Real end. Fix #5 loop: restart from 0 through the same
      // position-preserving load path (works for muxed pipes too,
      // unlike element.loop which would loop the partial pipe).
      if (loopRef.current && wantPlayRef.current) {
        retriesRef.current = 0
        void loadAt(0)
        return
      }
      setEnded(true)
      setBuffering(false)
      setPlaying(false)
      return
    }
    if (retriesRef.current >= 3) {
      recoveringRef.current = false
      setRecovering(false)
      setBuffering(false)
      if (tot == null) {
        // Unknown total: repeated no-progress ends mean we are at
        // (or past) the real end — replay state, not an error.
        setEnded(true)
        setPlaying(false)
      } else {
        warning()
        setError('Playback stopped before the end of the video. Check your connection and try again.')
      }
      return
    }
    retriesRef.current += 1
    recoveringRef.current = true
    recoveryBasePosRef.current = pos
    setRecovering(true)
    setBuffering(true)
    // Fix #8: hold the last frame + spinner across the backoff and
    // the recovery re-mux (the errored element may show black).
    if (firstFrameShownRef.current) captureHoldFrame()
    setElementFrameReady(false)
    const backoff = 600 * Math.pow(2, retriesRef.current - 1)
    window.setTimeout(() => {
      recoveringRef.current = false
      setRecovering(false)
      // Fix G18: if the user paused during the backoff, do not
      // reload (and do not resurrect the Buffering badge).
      if (!wantPlayRef.current) { setBuffering(false); return }
      void loadAt(pos)
    }, backoff)
    void reason
  }, [loadAt, captureHoldFrame])

  const seekTo = useCallback((target: number) => {
    const tot = totalRef.current
    const clamped = Math.max(0, tot != null ? Math.min(target, Math.max(0, tot - 0.5)) : target)
    retriesRef.current = 0
    setEnded(false)
    setError(null)
    const pick = pickRef.current
    const v = videoRef.current
    if (!pick || !v) return
    if (!pick.mux) {
      v.currentTime = clamped
      lastPosRef.current = clamped
      setPosition(clamped)
      return
    }
    // Muxed: seek inside the buffered window natively, else re-mux.
    const local = clamped - offsetRef.current
    let inBuffer = false
    try {
      for (let i = 0; i < v.buffered.length; i++) {
        if (local >= v.buffered.start(i) && local <= v.buffered.end(i)) inBuffer = true
      }
    } catch { /* no buffered ranges yet */ }
    if (inBuffer) {
      v.currentTime = local
      lastPosRef.current = clamped
      setPosition(clamped)
    } else {
      void loadAt(clamped)
    }
    if (wantPlayRef.current) void v.play().catch(() => { /* autoplay policy */ })
  }, [loadAt])

  // Stall watchdog: playing intent but no progress for ~8s → resume.
  useEffect(() => {
    const t = window.setInterval(() => {
      const v = videoRef.current
      if (!v || !src || ended || error) return
      const pos = currentPos()
      if (Math.abs(pos - lastPosRef.current) > 0.05) {
        lastPosRef.current = pos
        setPosition(pos)
      }
      try {
        if (v.buffered.length) setBufferedEnd(offsetRef.current + v.buffered.end(v.buffered.length - 1))
      } catch { /* ignore */ }
      if (v.currentTime > lastCtRef.current + 0.05) {
        lastCtRef.current = v.currentTime
        lastProgressAtRef.current = performance.now()
        // Healthy playback for 10s past the recovery point resets retries.
        if (retriesRef.current > 0 && pos > recoveryBasePosRef.current + 10) retriesRef.current = 0
      }
      const stalled = wantPlayRef.current && !v.paused && !v.ended && !recoveringRef.current && performance.now() - lastProgressAtRef.current > 8000
      if (stalled) recover('stall')
    }, 500)
    return () => window.clearInterval(t)
  }, [src, ended, error, currentPos, recover])

  const showControls = useCallback(() => {
    setControlsVisible(true)
    window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => {
      // Fix #5: never auto-hide the controls under an open settings sheet.
      if (settingsOpenRef.current) return
      if (wantPlayRef.current && !videoRef.current?.paused) setControlsVisible(false)
    }, 3000)
  }, [])

  const togglePlay = useCallback(() => {
    const v = videoRef.current
    if (!v) return
    haptic('click')
    if (ended) {
      retriesRef.current = 0
      setWantPlay(true)
      void loadAt(0)
      return
    }
    // Fix #8: key off play intent, not v.paused alone — a loading
    // element still reports paused=true, so a Pause tap during
    // buffering used to read as Play and the spinner never cleared.
    // A paused element WITH a frame (blocked autoplay) still plays.
    if (wantPlayRef.current && (!v.paused || v.readyState < 2)) {
      setWantPlay(false)
      // A still-loading element fires no 'pause' event (already
      // paused), so reflect the pause in state directly — the
      // centre Play button keys off it. Fix G18: also clear
      // buffering here, or the Buffering badge sticks while
      // paused (no pause event arrives to clear it).
      setPlaying(false)
      setBuffering(false)
      v.pause()
    } else {
      setWantPlay(true)
      void v.play().catch(() => { /* autoplay policy */ })
    }
    showControls()
  }, [ended, loadAt, showControls, setWantPlay])

  /** Fix A error-state Retry: resume at the last position, or —
   *  when the streams fetch itself failed and no pick exists yet —
   *  refetch the streams so Retry is never a dead button. */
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
    playerStreams(forId).then(async (p) => {
      if (idRef.current !== forId) return
      setStreams(p)
      await play(p)
    }).catch((e) => { if (idRef.current === forId) setError(String(e)) })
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

  const list = streams ? options(streams).list : []
  // Live Lab (dev bridge) plays real streams in the browser, same as Tauri.
  const canPlay = inTauri || isDevBridge
  // Fix #8: poster candidates in order — the DTO thumbnail (the
  // exact image the card showed), then hq720 (404s for videos
  // without an HD thumbnail), then hqdefault (always exists). A
  // failed candidate advances to the next instead of leaving a
  // broken image over a black frame.
  const posterCandidates = canPlay
    ? [...new Set([dtoThumbnail, `https://i.ytimg.com/vi/${id}/hq720.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`].filter((x): x is string => !!x))]
    : [`/preview-assets/poster-${id}.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`]
  const [posterIdx, setPosterIdx] = useState(0)
  const posterKey = posterCandidates.join('|')
  useEffect(() => { setPosterIdx(0) }, [posterKey])
  const poster = posterCandidates[Math.min(posterIdx, posterCandidates.length - 1)]
  const onPosterError = () => setPosterIdx((i) => Math.min(i + 1, posterCandidates.length - 1))
  // Fix G18: a user pause always wins over buffering/recovering
  // in the reported state and the badge below.
  const playerState = error ? 'error' : ended ? 'ended' : !wantPlay ? 'paused' : recovering ? 'recovering' : buffering ? 'buffering' : playing ? 'playing' : 'paused'
  // Fix #8: one loading treatment — the spinner shows while streams
  // load, before the first presented frame, while buffering, and
  // across recovery re-muxes; never over normal playback, a user
  // pause, the replay state, or the error state. The held frame
  // covers re-muxes after this video's first frame; the poster
  // covers everything before it.
  const showSpinner = !error && !ended && wantPlay && (recovering || buffering || !elementFrameReady)
  const showHold = firstFrameShown && !elementFrameReady && holdReady && !error && !ended
  const progressFrac = total != null && total > 0 ? Math.min(1, position / total) : 0
  const bufferedFrac = total != null && total > 0 ? Math.min(1, bufferedEnd / total) : 0

  return (
    <div>
      {/* Restrained ambient artwork glow behind the player only */}
      <div ref={frameWrapRef} className="relative aspect-video w-full">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-4 -top-8 bottom-4 rounded-[32px]"
          style={{
            background:
              'radial-gradient(ellipse 85% 55% at 50% 0%, rgba(249,115,22,0.30), transparent 65%), radial-gradient(ellipse 60% 45% at 82% 12%, rgba(225,29,46,0.16), transparent 65%)',
          }}
        />
        <div
          ref={frameRef}
          data-testid="player-frame"
          data-docked={docked ? 'true' : 'false'}
          onPointerMove={showControls}
          onPointerDown={showControls}
          className={`soft-shadow overflow-hidden bg-black ring-1 ring-white/10 ${docked ? 'player-dock fixed z-40 aspect-video rounded-[14px]' : 'absolute inset-0 rounded-[24px]'}`}
          style={docked ? { left: 12, top: 'calc(env(safe-area-inset-top) + 72px)', width: 168 } : undefined}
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
                className="h-full w-full"
                onClick={docked ? scrollToPlayer : togglePlay}
                onLoadedData={(e) => {
                  // Fix #8: first-frame data is in; the poster stays
                  // until a frame is presented (rVFC effect). Without
                  // rVFC, a decoded frame on the next animation
                  // frame is the presentation signal.
                  loadedDataAtRef.current = performance.now()
                  const v = e.currentTarget
                  const hasRvfc = typeof (v as unknown as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === 'function'
                  if (!hasRvfc) requestAnimationFrame(() => { if (v.readyState >= 2 && v.videoWidth > 0) markFrameReady() })
                }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget
                  // Fix #5: session speed applies to every new element.
                  v.playbackRate = speed
                  if (Number.isFinite(v.duration)) setElementDuration(v.duration)
                  if (pendingSeekRef.current > 0) {
                    v.currentTime = pendingSeekRef.current
                    pendingSeekRef.current = 0
                  }
                  if (wantPlayRef.current) void v.play().catch(() => { /* autoplay policy */ })
                }}
                onDurationChange={(e) => { if (Number.isFinite(e.currentTarget.duration)) setElementDuration(e.currentTarget.duration) }}
                onTimeUpdate={(e) => {
                  const pos = currentPos()
                  lastPosRef.current = pos
                  setPosition(pos)
                  // Fix #8: advancing time means frames are being
                  // presented and playback is not buffering.
                  if (e.currentTarget.currentTime > 0.02) {
                    markFrameReady()
                    setBuffering(false)
                  }
                }}
                onPlay={() => { window.clearTimeout(stalledTimerRef.current); setPlaying(true); setBuffering(false); lastProgressAtRef.current = performance.now(); showControls() }}
                onPause={() => { window.clearTimeout(stalledTimerRef.current); setPlaying(false); setBuffering(false); setControlsVisible(true) }}
                onPlaying={(e) => { window.clearTimeout(stalledTimerRef.current); setPlaying(true); setBuffering(false); if (e.currentTarget.currentTime > 0) markFrameReady() }}
                onWaiting={() => { if (wantPlayRef.current) setBuffering(true) }}
                onStalled={(e) => {
                  // Fix #8: 'stalled' alone can fire while the buffer
                  // still covers playback — only call it buffering
                  // when progress actually stops.
                  const v = e.currentTarget
                  window.clearTimeout(stalledTimerRef.current)
                  stalledTimerRef.current = window.setTimeout(() => {
                    if (wantPlayRef.current && !v.paused && performance.now() - lastProgressAtRef.current > 1000) setBuffering(true)
                  }, 1200)
                }}
                onSeeking={() => { if (wantPlayRef.current) setBuffering(true) }}
                onSeeked={(e) => { if (e.currentTarget.readyState >= 3) setBuffering(false) }}
                onCanPlay={() => setBuffering(false)}
                onEnded={() => recover('ended')}
                onError={() => recover('error')}
              />
              {/* Fix #8 held frame: the outgoing element's last frame,
                  drawn before a re-mux swaps the element, so quality
                  switches / seeks / recoveries never flash the
                  thumbnail or a grey box. Crossfades out (~200ms)
                  when the new element presents a frame. */}
              <canvas
                ref={holdCanvasRef}
                aria-hidden="true"
                data-testid="player-hold-frame"
                className="player-hold-frame pointer-events-none absolute inset-0 h-full w-full object-cover"
                style={{ opacity: showHold ? 1 : 0 }}
              />
              {/* Fix #8 poster: the video thumbnail held over the
                  surface until the first frame is presented, then
                  crossfaded out. Decorative — the title is page text. */}
              {!posterGone && (
                <div
                  data-testid="player-poster-loading"
                  aria-hidden="true"
                  className="player-poster pointer-events-none absolute inset-0"
                  style={{ opacity: firstFrameShown ? 0 : 1 }}
                >
                  <img decoding="async" loading="eager" src={poster} alt="" aria-hidden="true" className="h-full w-full object-cover" onError={onPosterError} />
                  <div className="absolute inset-0 bg-black/25" />
                </div>
              )}
              {/* Fix #8 loading animation: centred over the poster /
                  held frame while starting, buffering, or re-muxing. */}
              {showSpinner && (
                <div data-testid="player-loading-spinner" role="status" aria-label={firstFrameShown ? 'Buffering' : 'Loading video'} className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <span className="player-spinner" aria-hidden="true" />
                </div>
              )}
              {/* Fix A custom controls: total comes from the DTO, never
                  the remux-grown element duration. */}
              <div
                data-testid="player-state"
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-neutral-300"
                style={{ opacity: wantPlay && (recovering || buffering) ? 1 : 0, transition: 'opacity 200ms' }}
              >
                {recovering ? 'Resuming…' : 'Buffering…'}
              </div>
              <span className="sr-only" data-player-state={playerState} />
              {error && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/70 px-6">
                  <div className="text-center">
                    <p className="mx-auto max-w-md text-sm text-neutral-200">{error}</p>
                    <button
                      data-testid="player-retry"
                      onClick={retryLoad}
                      className="mt-4 rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-black"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}
              {(!playing || ended) && !showSpinner && !docked && (
                <button onClick={togglePlay} aria-label={ended ? 'Replay' : 'Play'} data-testid="player-toggle" className="absolute left-1/2 top-1/2 flex h-[68px] w-[68px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-[0_16px_44px_-10px_rgba(0,0,0,0.8)]">
                  {ended ? <SkipBack className="h-8 w-8 fill-black" /> : <Play className="ml-1 h-8 w-8 fill-black" />}
                </button>
              )}
              {/* Fix #9 docked controls: play/pause on the right and a
                  thin progress line; tapping the video itself scrolls
                  back up to the full player. */}
              {docked && (
                <>
                  <button
                    onClick={(e) => { e.stopPropagation(); togglePlay() }}
                    aria-label={playing ? 'Pause' : 'Play'}
                    ref={dockTogglePressRef}
                    data-glass-press="watch"
                    data-testid="dock-toggle"
                    className="glass-press absolute bottom-1.5 right-1.5 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/20"
                  >
                    {playing ? <Pause className="h-4 w-4 fill-white" /> : <Play className="ml-0.5 h-4 w-4 fill-white" />}
                  </button>
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
                    <span className="block h-full" style={{ width: `${progressFrac * 100}%`, backgroundColor: RED }} />
                  </span>
                </>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3.5 pb-3 pt-10" style={{ opacity: !docked && (controlsVisible || !playing) ? 1 : 0, transition: 'opacity 250ms', pointerEvents: !docked && (controlsVisible || !playing) ? 'auto' : 'none' }}>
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
                  <span className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/40" style={{ width: `${bufferedFrac * 100}%` }} />
                  <span className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ width: `${progressFrac * 100}%`, backgroundColor: RED }} />
                  <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${progressFrac * 100}%` }} />
                </div>
                <div className="mt-1 flex items-center gap-3">
                  <button ref={watchPlayPressRef} data-glass-press="watch" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'} className="glass-press flex h-9 w-9 items-center justify-center rounded-full text-white">
                    {playing ? <Pause className="h-5 w-5 fill-white" /> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
                  </button>
                  <span data-testid="player-time" className="text-xs tabular-nums text-neutral-200">
                    {fmtDur(Math.floor(position))} / {total != null ? fmtDur(Math.round(total)) : '--:--'}
                  </span>
                  <span className="ml-auto flex items-center gap-1">
                    <button
                      onClick={() => { haptic('click'); const next = !muted; setMuted(next); if (videoRef.current) videoRef.current.muted = next }}
                      aria-label={muted ? 'Unmute' : 'Mute'}
                      aria-pressed={muted}
                      ref={watchMutePressRef}
                      data-glass-press="watch"
                      data-testid="player-mute"
                      className="glass-press flex h-9 w-9 items-center justify-center rounded-full text-neutral-200"
                    >
                      {muted ? <VolumeX className="h-[18px] w-[18px]" /> : <Volume2 className="h-[18px] w-[18px]" />}
                    </button>
                    <button ref={watchBack10PressRef} data-glass-press="watch" onClick={() => seekTo(position - 10)} aria-label="Back 10 seconds" className="glass-press flex h-9 w-9 items-center justify-center rounded-full text-neutral-200">
                      <SkipBack className="h-[18px] w-[18px]" />
                    </button>
                    <button ref={watchFwd10PressRef} data-glass-press="watch" onClick={() => seekTo(position + 10)} aria-label="Forward 10 seconds" className="glass-press flex h-9 w-9 items-center justify-center rounded-full text-neutral-200">
                      <SkipForward className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      ref={(el) => { gearRef.current = el; watchGearPressRef(el) }}
                      data-glass-press="watch"
                      onClick={() => toggleSettings('gear')}
                      aria-label="Settings"
                      aria-haspopup="dialog"
                      aria-expanded={settingsOpen}
                      data-testid="player-settings-gear"
                      className="glass-press flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-neutral-100 ring-1 ring-white/15"
                    >
                      <Settings className="h-5 w-5" />
                    </button>
                    <button
                      ref={watchFullPressRef}
                      data-glass-press="watch"
                      onClick={() => { haptic('click'); void frameRef.current?.requestFullscreen?.().catch(() => { /* unsupported */ }) }}
                      aria-label="Fullscreen"
                      className="glass-press flex h-9 w-9 items-center justify-center rounded-full text-neutral-200"
                    >
                      <Maximize2 className="h-[18px] w-[18px]" />
                    </button>
                  </span>
                </div>
              </div>
              {/* Fix #5: settings sheet — quality and speed live here,
                  behind the gear, never as an open chip row. */}
              {settingsOpen && !docked && (
                <>
                  <button aria-label="Close settings" data-testid="player-settings-backdrop" onClick={() => closeSettings()} className="absolute inset-0 z-10 cursor-default" />
                  <div
                    role="dialog"
                    aria-label="Playback settings"
                    data-testid="player-settings-panel"
                    className="settings-sheet absolute inset-x-0 bottom-0 z-20 max-h-[82%] overflow-y-auto rounded-t-[20px] border-t border-white/10 bg-[rgba(18,19,24,0.94)] px-4 pb-4 pt-3 backdrop-blur-md"
                  >
                    <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-white">Settings</span>
                      <button ref={panelCloseRef} onClick={() => closeSettings()} aria-label="Close settings" className="flex h-11 w-11 items-center justify-center rounded-full text-neutral-300">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    {list.length >= 1 && (
                      <>
                        <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Quality</p>
                        <div className="mt-1">
                          {list.map((s) => (
                            <button
                              key={s.quality}
                              data-testid={`quality-${s.quality}`}
                              aria-pressed={quality === s.quality}
                              onClick={() => { haptic('tick'); closeSettings(); if (canPlay && streams) { retriesRef.current = 0; void play(streams, s.quality, currentPos()) } else setQuality(s.quality) }}
                              className="flex min-h-[44px] w-full items-center justify-between rounded-xl px-2 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10"
                            >
                              <span className="tabular-nums">{s.quality}</span>
                              {quality === s.quality && <Check className="h-4 w-4 shrink-0 text-white" />}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <p className="mt-3 text-[11px] font-medium uppercase tracking-wide text-neutral-500">Playback speed</p>
                    <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                      {SPEED_OPTIONS.map((r) => (
                        <button
                          key={r}
                          data-testid={`speed-${r}`}
                          aria-pressed={speed === r}
                          onClick={() => { haptic('tick'); setSpeed(r) }}
                          className={`flex min-h-[44px] items-center justify-center gap-1 rounded-xl px-1 py-2.5 text-[13px] tabular-nums ${speed === r ? 'bg-white text-black' : 'bg-white/[0.07] text-neutral-100 ring-1 ring-white/[0.08] active:bg-white/15'}`}
                        >
                          {r === 1 ? 'Normal' : `${r}×`}
                          {speed === r && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      ))}
                    </div>
                    <button
                      role="switch"
                      aria-checked={loop}
                      data-testid="player-loop-toggle"
                      onClick={() => { haptic('tick'); setLoop(!loop) }}
                      className="mt-3 flex min-h-[44px] w-full items-center justify-between rounded-xl px-2 py-2.5 text-left text-[13.5px] text-neutral-100 active:bg-white/10"
                    >
                      <span>Loop video</span>
                      <span aria-hidden="true" className={`toggle-track relative h-6 w-11 shrink-0 rounded-full ${loop ? '' : 'bg-white/15'}`} style={loop ? { backgroundColor: RED } : undefined}>
                        <span className={`toggle-thumb absolute top-0.5 h-5 w-5 rounded-full bg-white ${loop ? 'left-[22px]' : 'left-0.5'}`} />
                      </span>
                    </button>
                  </div>
                </>
              )}
            </>
          ) : !canPlay ? (
            <>
              <img decoding="async" src={poster} alt="" className="h-full w-full object-cover" onError={onPosterError} />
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
            /* Fix #8: while streams load, hold the thumbnail with the
               loading spinner — never the grey skeleton box. */
            <div className="relative flex h-full w-full items-center justify-center">
              <div data-testid="player-poster-loading" aria-hidden="true" className="pointer-events-none absolute inset-0">
                <img decoding="async" loading="eager" src={poster} alt="" aria-hidden="true" className="h-full w-full object-cover" onError={onPosterError} />
                <div className="absolute inset-0 bg-black/25" />
              </div>
              {error ? (
                <div className="relative px-6 text-center">
                  <p className="mx-auto max-w-md text-sm text-neutral-100">{error}</p>
                  <button
                    data-testid="player-retry"
                    onClick={retryLoad}
                    className="mt-4 rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-black"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div role="status" aria-label="Loading video" data-testid="player-loading-spinner" className="relative flex items-center justify-center">
                  <span className="player-spinner" aria-hidden="true" />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {canPlay && !streams && !error && (
        /* Fix #3/#5: reserve the settings-bar geometry while streams
           load, so the title below does not jump when it arrives. */
        <div aria-hidden="true" className="mt-3.5 flex items-center justify-between">
          <div className="skeleton h-2 w-[140px] rounded-full" />
          <div className="skeleton h-[34px] w-[118px] shrink-0 rounded-full" />
        </div>
      )}
      {streams && (
        /* Fix #5/G11: one compact status line — plain words, current
           quality/speed at a glance. The single settings trigger is
           the gear in the player controls (the old bar button was a
           duplicate "720p60" trigger). */
        <div className="mt-3.5 flex items-center justify-between gap-3">
          <p className="text-[11px] text-neutral-500">
            {canPlay ? (muxed ? 'Seeking fills in as the video loads' : 'Ready to play') : 'Preview — playback runs in the app'}
          </p>
          <span data-testid="player-quality-status" className="shrink-0 text-[12.5px] font-medium tabular-nums text-neutral-400">
            {quality || 'Auto'}{speed !== 1 ? ` · ${speed}×` : ''}
          </span>
        </div>
      )}
    </div>
  )
}

/*
 * Fix #3 (2026-12-13, Asif's comment queue): loading states are
 * YouTube-style SKELETON placeholders — fake shadow cards matching the
 * real layout geometry — never a text message, and never engine
 * wording ("Rust core" etc.). Every skeleton mirrors its loaded
 * counterpart's classes, paddings, radii and line-box heights (text
 * lines are height-matched containers with a centred bar), so the
 * swap to real content causes zero layout shift. Shimmer is a
 * transform-only gradient sweep (.skeleton in index.css); reduced
 * motion gets static blocks. The loading region announces itself via
 * role="status" + aria-label; the fake cards are aria-hidden.
 */
function SkelLine({ height, width = '100%', bar = 11 }: { height: number; width?: number | string; bar?: number }) {
  return (
    <div className="flex items-center" style={{ height }}>
      <div className="skeleton rounded-full" style={{ height: bar, width }} />
    </div>
  )
}

function LargeCardSkeleton() {
  return (
    <article className="w-full">
      <div className="skeleton-soft aspect-video w-full rounded-[24px] ring-1 ring-white/[0.07]" />
      <div className="mt-3.5 flex items-start gap-2 px-0.5">
        <div className="min-w-0 flex-1">
          <SkelLine height={22.1} bar={13} />
          <SkelLine height={22.1} width="62%" bar={13} />
        </div>
        <span className="mt-0.5 shrink-0"><div className="skeleton h-5 w-5 rounded-full" /></span>
      </div>
      <div className="mt-2.5 flex items-center gap-3 px-0.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="skeleton h-[38px] w-[38px] shrink-0 rounded-full" />
          <div className="min-w-0">
            <SkelLine height={21} width={110} bar={10} />
            <SkelLine height={18} width={140} bar={9} />
          </div>
        </div>
        <span className="ml-auto"><div className="skeleton h-9 w-[104px] rounded-full" /></span>
      </div>
    </article>
  )
}

function CompactRowSkeleton() {
  return (
    <div className="flex w-full items-start gap-3.5 py-2.5">
      <span className="w-[136px] shrink-0"><div className="skeleton-soft aspect-video w-full rounded-[16px] ring-1 ring-white/[0.07]" /></span>
      <span className="min-w-0 flex-1 pt-0.5">
        <SkelLine height={19.5} bar={11} />
        <SkelLine height={19.5} width="55%" bar={11} />
        <div className="mt-1.5"><SkelLine height={19.5} width={96} bar={9} /></div>
        <SkelLine height={18} width={120} bar={9} />
      </span>
      <span className="mt-1 shrink-0"><div className="skeleton h-[18px] w-[18px] rounded-full" /></span>
    </div>
  )
}

function ShelfCardSkeleton() {
  return (
    <div className="w-[254px] shrink-0 snap-start">
      <span className="skeleton-soft relative block aspect-video w-full overflow-hidden rounded-[18px] ring-1 ring-white/10" />
      <div className="mt-2.5">
        <SkelLine height={19.25} bar={10} />
        <SkelLine height={19.25} width="70%" bar={10} />
      </div>
      <div className="mt-0.5"><SkelLine height={17.25} width="60%" bar={8} /></div>
    </div>
  )
}

function SkeletonHeader() {
  return (
    <div className="flex h-6 items-center">
      <div className="skeleton h-4 w-24 rounded-full" />
    </div>
  )
}

function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <div aria-hidden="true">
        <div className="relative">
          <div
            className="pointer-events-none absolute -inset-x-4 -top-8 h-64"
            style={{
              background:
                'radial-gradient(ellipse 70% 90% at 28% 0%, rgba(236,72,153,0.20), transparent 62%), radial-gradient(ellipse 65% 90% at 76% 0%, rgba(249,115,22,0.18), transparent 62%)',
            }}
          />
          <section className="soft-shadow relative overflow-hidden rounded-[28px] ring-1 ring-white/10">
            <div className="skeleton-soft relative aspect-[3/4] w-full">
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/25 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-6">
                <SkelLine height={16.5} width={72} bar={8} />
                <div className="mt-2.5">
                  <SkelLine height={34.2} width="92%" bar={20} />
                  <SkelLine height={34.2} width="64%" bar={20} />
                </div>
                <div className="mt-2"><SkelLine height={19.5} width={180} bar={9} /></div>
                <div className="mt-4 flex items-center gap-2.5">
                  <div className="skeleton h-[41px] w-[104px] rounded-full" />
                  <div className="skeleton h-[41px] w-[128px] rounded-full" />
                </div>
              </div>
            </div>
          </section>
        </div>

        <section className="mt-10">
          <div className="mb-4 flex items-baseline gap-3">
            <SkeletonHeader />
          </div>
          <div className="shelf-scroll -mx-4 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-1">
            {[0, 1, 2, 3].map((i) => <ShelfCardSkeleton key={i} />)}
          </div>
        </section>

        <div className="mt-12 flex items-baseline gap-3">
          <SkeletonHeader />
        </div>
        <div className="mt-5 flex flex-col gap-10">
          {[0, 1, 2, 3, 4].map((i) => <LargeCardSkeleton key={i} />)}
        </div>

        <section className="mt-12">
          <div className="mb-2 flex items-baseline gap-3">
            <SkeletonHeader />
            <span className="h-px flex-1 bg-white/[0.07]" />
          </div>
          <div className="divide-y divide-white/[0.05]">
            {[0, 1, 2, 3, 4, 5].map((i) => <CompactRowSkeleton key={i} />)}
          </div>
        </section>
      </div>
    </div>
  )
}

function SearchSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <div aria-hidden="true" className="divide-y divide-white/[0.05]">
        {[0, 1, 2, 3, 4, 5].map((i) => <CompactRowSkeleton key={i} />)}
      </div>
    </div>
  )
}

function WatchSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <div aria-hidden="true">
        <div className="mt-5">
          <SkelLine height={27.3} bar={15} />
          <SkelLine height={27.3} width="58%" bar={15} />
        </div>
        <div className="mt-2"><SkelLine height={19.5} width={200} bar={9} /></div>
        <div className="mt-4 flex items-center gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="skeleton h-11 w-11 shrink-0 rounded-full" />
            <div className="min-w-0">
              <SkelLine height={22.5} width={130} bar={11} />
              <SkelLine height={18} width={110} bar={9} />
            </div>
          </div>
          <span className="ml-auto"><div className="skeleton h-9 w-[104px] rounded-full" /></span>
        </div>
        <div className="mt-4 flex gap-2">
          <div className="skeleton w-[92px] rounded-full" style={{ height: 35.5 }} />
          <div className="skeleton w-[104px] rounded-full" style={{ height: 35.5 }} />
        </div>
        <div className="surface-1 soft-shadow mt-5 rounded-[20px] p-4 ring-1 ring-white/[0.06]">
          <SkelLine height={22.75} bar={10} />
          <SkelLine height={22.75} bar={10} />
          <SkelLine height={22.75} width="55%" bar={10} />
          <div className="mt-2"><SkelLine height={19.5} width={88} bar={9} /></div>
        </div>
        <div className="mt-8">
          <div className="mb-2 flex items-baseline gap-3">
            <div className="flex h-[25.5px] items-center">
              <div className="skeleton h-4 w-20 rounded-full" />
            </div>
            <span className="h-px flex-1 bg-white/[0.07]" />
          </div>
          <div className="divide-y divide-white/[0.05]">
            {[0, 1, 2, 3].map((i) => <CompactRowSkeleton key={i} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

function ChannelSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <div aria-hidden="true">
        <div className="skeleton-soft mb-5 h-32 w-full rounded-[24px] ring-1 ring-white/10" />
        <div className="flex items-center gap-4">
          <div className="skeleton h-[72px] w-[72px] shrink-0 rounded-full" />
          <div className="min-w-0">
            <SkelLine height={33} width={180} bar={14} />
            {/* Handle + subscribers wraps to 2 lines in this narrow
                column on most channels; reserve both line boxes. */}
            <div className="mt-0.5"><SkelLine height={39} width={150} bar={9} /></div>
          </div>
          <span className="ml-auto"><div className="skeleton h-9 w-[104px] rounded-full" /></span>
        </div>
        <div className="mt-4">
          <SkelLine height={22.75} bar={10} />
          <SkelLine height={22.75} width="70%" bar={10} />
        </div>
        <div className="mt-8 flex flex-col gap-10">
          {[0, 1, 2].map((i) => <LargeCardSkeleton key={i} />)}
        </div>
      </div>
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

  /*
   * Fix #6: real back navigation. Forward moves push the current
   * screen (+ its scroll position) onto a stack and add a browser
   * history entry, so the phone's back button (WebView history /
   * browser back) returns to the previous screen instead of exiting
   * the app. The visible back button uses the same path. Tab taps
   * are root switches: they clear the stack.
   */
  const screenRef = useRef<Screen>(initialScreen)
  screenRef.current = screen
  const navStackRef = useRef<{ screen: Screen; y: number }[]>([])
  const pushedRef = useRef(0)
  // Fix R (2026-12-13): programmatic-scroll guard. navigate/goBack/
  // goRoot scroll programmatically (Fix #12 top reset, Fix #6 scroll
  // restore); the chrome effect must not read those scroll events as
  // user gestures. Armed synchronously here — before setScreen, so
  // even the layout-clamp scroll from the incoming screen's skeleton
  // is covered — and implemented in the chrome effect below.
  const chromeProgrammaticScrollRef = useRef<(targetY: number, isWatch: boolean) => void>(() => {})

  const navigate = useCallback((next: Screen) => {
    navStackRef.current.push({ screen: screenRef.current, y: window.scrollY })
    try { window.history.pushState({ tubeora: true }, '') ; pushedRef.current++ } catch { /* history unavailable */ }
    chromeProgrammaticScrollRef.current(0, next.kind === 'watch')
    setScreen(next)
    requestAnimationFrame(() => window.scrollTo(0, 0))
  }, [])

  const goBack = useCallback(() => {
    const prev = navStackRef.current.pop()
    const target = prev ? prev.screen : { kind: 'home' } as Screen
    const y = prev ? prev.y : 0
    chromeProgrammaticScrollRef.current(y, target.kind === 'watch')
    setScreen(target)
    requestAnimationFrame(() => window.scrollTo(0, y))
  }, [])

  const goBackUI = useCallback(() => {
    haptic('tick')
    if (pushedRef.current > 0) window.history.back()
    else goBack()
  }, [goBack])

  const goRoot = useCallback((next: Screen) => {
    navStackRef.current = []
    chromeProgrammaticScrollRef.current(0, next.kind === 'watch')
    setScreen(next)
    requestAnimationFrame(() => window.scrollTo(0, 0))
  }, [])

  useEffect(() => {
    const onPop = () => {
      // Fix #5: the settings sheet pushes its own history entry on
      // top of the nav stack — back closes the sheet first. A pop
      // triggered by the sheet's own UI close is suppressed.
      if (Date.now() < settingsPopSuppressUntil) {
        settingsPopSuppressUntil = 0
        return
      }
      if (document.querySelector('[data-testid="player-settings-panel"]')) {
        window.dispatchEvent(new CustomEvent('tubeora-close-settings'))
        return
      }
      if (pushedRef.current > 0) pushedRef.current--
      goBack()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [goBack])
  const [query, setQuery] = useState(initialScreen.kind === 'suggest' ? initialScreen.query : initialScreen.kind === 'search' ? initialScreen.query : '')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [home, setHome] = useState<HomeDto | null>(null)
  const [homeErr, setHomeErr] = useState<string | null>(null)
  const [homeLoadingMore, setHomeLoadingMore] = useState(false)
  const [homeMoreErr, setHomeMoreErr] = useState<string | null>(null)
  const homeLoadingMoreRef = useRef(false)
  const homeSentinelRef = useRef<HTMLDivElement | null>(null)
  const [results, setResults] = useState<SearchDto | null>(null)
  const [searchErr, setSearchErr] = useState<string | null>(null)
  const [details, setDetails] = useState<VideoDetailsDto | null>(null)
  const [watchErr, setWatchErr] = useState<string | null>(null)
  const [channel, setChannel] = useState<ChannelDto | null>(null)
  const [channelErr, setChannelErr] = useState<string | null>(null)
  const [descOpen, setDescOpen] = useState(false)
  const [channelDescOpen, setChannelDescOpen] = useState(false)
  const [bannerBroken, setBannerBroken] = useState(false)
  const [library, setLibrary] = useState<LibraryState>(loadLibrary)
  const [likes, setLikes] = useState<Set<string>>(loadLikes)
  const [shareCopied, setShareCopied] = useState(false)
  const [subs, setSubs] = useState<Set<string>>(new Set())
  const [miniPlaying, setMiniPlaying] = useState(true)
  const [hapticsOn, setHapticsOn] = useState(hapticsEnabled())
  // Extraction core (core switch Step 1): NewPipe default on Android,
  // Rust on desktop; the Rust router persists the choice.
  const [backend, setBackendState] = useState<ExtractionBackend>('rust')
  const [backendErr, setBackendErr] = useState<string | null>(null)
  useEffect(() => {
    getBackend().then(setBackendState).catch(() => { /* preview/desktop fallback stays Rust */ })
  }, [])
  const applyBackend = useCallback(async (b: ExtractionBackend) => {
    tick()
    try {
      const applied = await setBackend(b)
      setBackendState(applied === 'newpipe' ? 'newpipe' : 'rust')
      setBackendErr(null)
    } catch (e) {
      setBackendErr(String(e))
      warning()
    }
  }, [])
  const sugTimer = useRef<number | undefined>(undefined)
  // Fix A: VideoDto cache by id (feeds the Watch player's DTO duration).
  const dtoCacheRef = useRef<Map<string, VideoDto>>(new Map())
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
   * Chrome v2 scroll mechanics (Asif, 2026-12-13 18:12 IST).
   * Rules carried over from v3.3 / MOTION_HAPTICS_LEARNING.md:
   * 1:1 tracking with the gesture (WWDC18), interruptible at any
   * point (reverse scroll reverses the morph from its current
   * value), momentum settles to the nearest rest state,
   * transform/opacity morph only (Fix #2), passive +
   * rAF-throttled scroll handling, no layout reads in the scroll
   * path (styles written directly to refs, no React re-render per
   * frame). Thresholds: squeeze begins only after 120px of feed
   * depth (hysteresis so the top of the feed never flickers);
   * expand begins on the first upward delta anywhere in the feed
   * and completes under 64px. Settle threshold: 45% of travel.
   * LOW_TICK fires once when the squeeze completes and once when
   * the bar fully expands; nothing during continuous scroll
   * (WWDC19 utility). Reduced motion: instant state swap.
   *
   * Morph (Fix #2, transform/opacity only): the bottom bar keeps
   * its full layout size and scaleX-squeezes toward
   * SQUEEZED_NAV_SIDE (origin on that side's bottom corner) while
   * a dedicated true-56px circle layer crossfades in over the
   * last 45% of travel; the non-Home destinations fade + scale
   * out early, the Home label fades, and the counter-scaled Home
   * icon lands exactly on the circle centre. The mini-player is
   * playback, not chrome: never hidden — it settles 16px lower
   * (transform only) so it sits just above the squeezed row,
   * full-width, controls right, never overlapping the Home circle.
   */
  const navWrapRef = useRef<HTMLDivElement | null>(null)
  const navBarRef = useRef<HTMLElement | null>(null)
  const navHomeRef = useRef<HTMLButtonElement | null>(null)
  const navHomeInnerRef = useRef<HTMLSpanElement | null>(null)
  const navHomePillRef = useRef<HTMLSpanElement | null>(null)
  const navHomeLabelRef = useRef<HTMLSpanElement | null>(null)
  const navCircleRef = useRef<HTMLButtonElement | null>(null)
  const navOthersRef = useRef<HTMLSpanElement | null>(null)
  const miniRef = useRef<HTMLDivElement | null>(null)
  const chromeOffsetRef = useRef(0)
  const chromeApplyRef = useRef<() => void>(() => {})
  const chromeSettleToRef = useRef<(target: number) => void>(() => {})
  // Fix #4 (2026-12-13, Asif: "When I am on a player page make the
  // navigation shrinked by default"): the chrome effect owns the
  // Watch-entry squeeze + hold state; these refs let screen changes
  // and the circle tap drive it from outside the effect.
  const chromeScreenChangeRef = useRef<(isWatch: boolean) => void>(() => {})
  const chromeReleaseWatchHoldRef = useRef<() => void>(() => {})

  useEffect(() => {
    const SQUEEZE_PX = 92
    let offset = CHROME_LOCK === 'hidden' ? SQUEEZE_PX : 0
    let lastY = window.scrollY
    let raf = 0
    let settleRaf = 0
    let settleTimer: number | undefined
    let squeezedDone = offset === SQUEEZE_PX
    let expandedDone = offset === 0
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    /*
     * Fix #4 (2026-12-13, Asif: "When I am on a player page make the
     * navigation shrinked by default"): entering Watch squeezes the
     * nav (settleTo, 240ms; instant under reduced motion) and arms
     * watchHold. The hold exists because the normal near-top rule
     * (scrollY < 64 forces offset 0) would undo the default the
     * moment the page sits or wiggles at the top. While the hold is
     * armed:
     *  - the near-top forced expand is suppressed: offset is pinned
     *    at SQUEEZE_PX for scrollY < 64, and idle settles go to
     *    SQUEEZE_PX (so a scroll event from layout clamping cannot
     *    cancel the entry settle into an expand);
     *  - scroll tracking at scrollY >= 64 is untouched: scrolling
     *    down stays squeezed, scrolling up expands 1:1 as usual.
     * The hold releases on the first genuine user takeover: tapping
     * the squeezed circle (chromeReleaseWatchHoldRef, called by
     * expandAndScrollTop before its scroll-to-top, so the hold can
     * never fight the tap), or an upward scroll after the user has
     * scrolled down into the up-next list (watchHoldSawDown, set
     * when a downward delta lands at scrollY >= 64) — an upward
     * delta while already deep (video opened from a scrolled feed)
     * also releases, since that is the up leg of the cycle. After
     * release, every existing rule applies unchanged, including
     * expand-at-top. Leaving Watch clears the hold and restores the
     * normal top rule; switching videos re-arms it.
     *
     * Fix R (2026-12-13, regression: Fix #12's scroll-to-top broke
     * the up-next switch): opening a video from a scrolled up-next
     * list expanded the nav instead of keeping it squeezed. Traced
     * event order (audit-shots/fixR-hold-race/probe-before.log):
     * tap at y=900 -> details reset renders the Watch skeleton, the
     * document shrinks (2145->1305px) and scrollY clamps 900->549;
     * that clamp is an upward delta landing at y>=64, which the
     * hold-release rule above reads as "up leg of a down-then-up
     * cycle" and releases the hold. navigate()'s scrollTo(0,0)
     * then animates (html scroll-behavior:smooth) through the
     * y>=64 zone as a stream of upward deltas, driving offset 1:1
     * to expanded, and the y<64 rule pins it there. onScroll also
     * cancelled the entry settle. Fix: a programmatic-scroll guard
     * (chromeProgrammaticScrollRef, armed by navigate/goBack/
     * goRoot before setScreen). While armed, scroll frames only
     * re-base lastY — they never release the hold, never move
     * offset, never cancel the entry settle. The guard ends when
     * scrollY reaches its target, when scrolling goes idle
     * (180ms; 450ms from arming, covering the no-scroll case), or
     * at a 2s cap; on end it re-bases lastY and re-arms the
     * destination screen's chrome default (Watch: hold + squeezed;
     * else expanded-at-top / squeezed-when-deep for back-restore).
     * A genuine user takeover (pointerdown/touchstart/wheel, or
     * the circle tap via chromeReleaseWatchHoldRef) cancels the
     * guard without re-arming, so the user's own down-then-up
     * cycle still releases the hold exactly as before.
     */
    let watchHold = false
    let watchHoldSawDown = false
    let programmaticTarget: number | null = null
    let programmaticWatch = false
    let programmaticIdleTimer: number | undefined
    let programmaticCapTimer: number | undefined

    // Cached measurement: the scroll path performs NO layout reads.
    let navFullWidth = 0
    // Fix G12: Home icon centre in the expanded layout, measured
    // (the five tabs now share the bar evenly, so the icon no
    // longer sits at a fixed 25px).
    let homeIconCx = 26
    const measure = () => {
      navFullWidth = navWrapRef.current?.clientWidth ?? navFullWidth
      const inner = navHomeInnerRef.current
      const btn = navHomeRef.current
      if (inner && btn) homeIconCx = btn.offsetLeft + inner.offsetLeft + 10
    }
    measure()
    // Fix #1 (2026-12-13, Asif: bar "scattered" at 396px): re-apply the
    // chrome state on resize. Previously measure() updated the cached
    // width but the bar kept its stale px width until the next scroll
    // frame, so after a Firefox toolbar/rotation resize the bar sat at
    // the wrong width (reproduced: widen 396->430 left navW=364 vs
    // wrapW=398). apply() is defined below; the handler runs later.
    const onResize = () => { measure(); apply() }
    window.addEventListener('resize', onResize)

    /*
     * Fix #2 (2026-12-13, Asif: "This animation is not smooth. The home
     * button is not properly aligned"): the squeeze morph is now
     * TRANSFORM/OPACITY ONLY — no animated width/height/padding (the
     * old morph animated all three, forcing layout every frame).
     * Technique: the bar keeps its full layout size (100% x 64) and
     * squeezes via scaleX toward the SQUEEZED_NAV_SIDE bottom corner
     * + scaleY for the 64->56 height settle. A non-uniformly scaled
     * pill cannot render a true circle (its corner radii distort),
     * so a dedicated 56x56 circle layer crossfades/scales in over
     * the last 45% of travel while the bar fades out beneath it;
     * at p=1 the bar's scaled box and the circle box coincide
     * exactly, so the swap is seamless and the rest state is a true
     * circle. The expanded Home content is counter-scaled around
     * the icon centre (inverse scale + compensating translate) so
     * the icon never distorts and travels 25px -> 28px into the
     * circle centre, coincident with the circle's icon at handoff.
     * Hit areas hand off at p=0.5: expanded Home stops taking taps,
     * the circle button starts (its transformed box is the true
     * 56x56 target; the bar itself stops intercepting then too).
     */
    const smoothstep = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
      return t * t * (3 - 2 * t)
    }

    const apply = () => {
      chromeOffsetRef.current = offset
      const p = offset / SQUEEZE_PX
      const moving = p > 0 && p < 1
      const bar = navBarRef.current
      if (bar && navFullWidth > 0) {
        const sxMin = 56 / navFullWidth
        const sx = 1 - (1 - sxMin) * p
        const sy = 1 - 0.125 * p // 64 -> 56 height settle, bottom-anchored
        bar.style.transformOrigin = SQUEEZED_NAV_SIDE === 'left' ? 'left bottom' : 'right bottom'
        bar.style.transform = `scale(${sx}, ${sy})`
        bar.style.opacity = String(1 - smoothstep(0.6, 1, p))
        bar.style.visibility = p >= 1 ? 'hidden' : 'visible'
        bar.style.pointerEvents = p > 0.5 ? 'none' : ''
        // will-change only while the chrome is actually moving.
        bar.style.willChange = moving ? 'transform, opacity' : ''

        // Counter-scale the expanded Home content around the icon
        // centre so the icon stays undistorted and lands exactly on
        // the circle centre (28px from the squeezed edge, 4px lower
        // than expanded — the scaleY settle supplies the 4px, so no
        // Y compensation is needed). The label keeps its layout
        // width and only fades, so the old gap-2 leftover beside a
        // zero-width label (icon 4px off-centre) cannot recur.
        const inner = navHomeInnerRef.current
        if (inner) {
          // Fix G12: travel from the measured expanded icon centre
          // to the squeezed circle centre (28px from the edge).
          const circleCx = SQUEEZED_NAV_SIDE === 'left' ? 28 : navFullWidth - 28
          const targetCx = homeIconCx + (circleCx - homeIconCx) * p
          const baseCx = SQUEEZED_NAV_SIDE === 'left' ? homeIconCx * sx : navFullWidth * (1 - sx) + homeIconCx * sx
          const tx = (targetCx - baseCx) / sx
          inner.style.transform = `translateX(${tx}px) scale(${1 / sx}, ${1 / sy})`
          inner.style.willChange = moving ? 'transform' : ''
        }
        const pill = navHomePillRef.current
        if (pill) pill.style.opacity = String(Math.max(0, 1 - p * 2.2))
        const homeBtn = navHomeRef.current
        if (homeBtn) {
          homeBtn.style.pointerEvents = p > 0.5 ? 'none' : ''
          homeBtn.tabIndex = p > 0.5 ? -1 : 0
        }
        const circle = navCircleRef.current
        if (circle) {
          const cp = smoothstep(0.55, 1, p)
          circle.style.opacity = String(cp)
          circle.style.transform = `scale(${0.72 + 0.28 * cp})`
          circle.style.pointerEvents = p > 0.5 ? 'auto' : 'none'
          circle.style.visibility = p > 0.5 ? 'visible' : 'hidden'
          circle.style.willChange = moving ? 'transform, opacity' : ''
          circle.tabIndex = p > 0.5 ? 0 : -1
          circle.setAttribute('aria-hidden', p > 0.5 ? 'false' : 'true')
        }
      }
      const others = navOthersRef.current
      if (others) {
        // Fix #1 (2026-12-13, Asif: bar "scattered", taps dead): fade
        // the non-Home destinations out faster and cut their pointer
        // events earlier. Reproduced mid-morph: the absolute right-2
        // group slides left with the shrinking bar, overlaps the Home
        // button by up to 24px, and stayed tappable at opacity ~0.15
        // (threshold was p>0.4), stealing/missing taps. Now opacity
        // reaches 0 by p~0.31 and hits stop at p>0.2, so the overlap
        // zone always lands on Home. (Transform-only morph: Fix #2.)
        others.style.opacity = String(Math.max(0, 1 - p * 3.2))
        others.style.transform = `translateX(${SQUEEZED_NAV_SIDE === 'left' ? 10 * p : -10 * p}px) scale(${1 - 0.12 * p})`
        others.style.pointerEvents = p > 0.2 ? 'none' : ''
        others.style.visibility = p >= 1 ? 'hidden' : 'visible'
      }
      const label = navHomeLabelRef.current
      if (label) {
        // Fix #2: opacity only — the label's layout width and the
        // button padding never animate; the counter-scaled inner
        // wrapper above places the icon, so no width collapse is
        // needed to centre it.
        label.style.opacity = String(Math.max(0, 1 - p * 1.8))
      }
      const mini = miniRef.current
      if (mini) {
        // Mini-player is playback, not chrome: never hidden. It
        // settles lower above the squeezed row (transform only).
        // Fix #2: the nav wrap now keeps its 64px layout height, so
        // the settle is 16px (the old 8px layout shrink + 8px
        // transform) — same squeezed end geometry as before.
        mini.style.transform = `translateY(${16 * p}px) scale(${1 - 0.02 * p})`
        mini.style.transformOrigin = 'bottom center'
      }
      if (p >= 1 && !squeezedDone) { squeezedDone = true; expandedDone = false; haptic('lowTick') }
      if (p <= 0 && !expandedDone) { expandedDone = true; squeezedDone = false; haptic('lowTick') }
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

    // Fix R: programmatic-scroll guard (see the Fix #4/R block
    // above). endProgrammatic(true) lands the destination default;
    // endProgrammatic(false) is a user takeover — just re-base and
    // hand scroll handling back to the gesture rules.
    const endProgrammatic = (landDefault: boolean) => {
      if (programmaticTarget == null) return
      programmaticTarget = null
      window.clearTimeout(programmaticIdleTimer)
      window.clearTimeout(programmaticCapTimer)
      window.clearTimeout(settleTimer)
      lastY = window.scrollY
      if (!landDefault) return
      if (programmaticWatch) {
        watchHold = true
        watchHoldSawDown = false
        settleTo(SQUEEZE_PX)
      } else {
        watchHold = false
        watchHoldSawDown = false
        settleTo(window.scrollY < 64 ? 0 : SQUEEZE_PX)
      }
    }
    const scheduleProgrammaticIdle = (ms: number) => {
      window.clearTimeout(programmaticIdleTimer)
      programmaticIdleTimer = window.setTimeout(() => endProgrammatic(true), ms)
    }
    const beginProgrammatic = (targetY: number, isWatch: boolean) => {
      if (CHROME_LOCK) return
      programmaticTarget = targetY
      programmaticWatch = isWatch
      window.clearTimeout(settleTimer)
      scheduleProgrammaticIdle(450)
      window.clearTimeout(programmaticCapTimer)
      programmaticCapTimer = window.setTimeout(() => endProgrammatic(true), 2000)
    }
    chromeProgrammaticScrollRef.current = beginProgrammatic
    const onUserTakeover = () => endProgrammatic(false)
    window.addEventListener('pointerdown', onUserTakeover, { passive: true })
    window.addEventListener('touchstart', onUserTakeover, { passive: true })
    window.addEventListener('wheel', onUserTakeover, { passive: true })

    // Fix #4: screen-entry chrome defaults. lastY is re-based on
    // every screen change so a scroll clamp from the new screen's
    // height is never read as a user scroll delta.
    const onScreenChange = (isWatch: boolean) => {
      if (CHROME_LOCK) return
      lastY = window.scrollY
      if (isWatch) {
        watchHold = true
        watchHoldSawDown = false
        settleTo(SQUEEZE_PX)
      } else {
        watchHold = false
        watchHoldSawDown = false
        if (window.scrollY < 64) settleTo(0)
      }
    }
    chromeScreenChangeRef.current = onScreenChange
    chromeReleaseWatchHoldRef.current = () => { endProgrammatic(false); watchHold = false }

    const onScroll = () => {
      if (CHROME_LOCK) { apply(); return }
      // Fix R: a programmatic scroll must not cancel the entry
      // settle; a user gesture still wins immediately.
      if (programmaticTarget == null) cancelAnimationFrame(settleRaf)
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const y = window.scrollY
        // Fix R: programmatic scroll (navigate reset / back
        // restore / skeleton clamp) — re-base only. Never release
        // the hold, never move offset; the guard's end lands the
        // destination default.
        if (programmaticTarget != null) {
          lastY = y
          if (Math.abs(y - programmaticTarget) <= 1) endProgrammatic(true)
          else scheduleProgrammaticIdle(180)
          return
        }
        const delta = y - lastY
        lastY = y
        // Fix #4: release the Watch hold on the first upward scroll
        // that completes a down-then-up cycle (or starts deep, where
        // the down leg already happened); until then the near-top
        // forced expand below is suppressed on Watch.
        if (watchHold) {
          if (delta > 0 && y >= 64) watchHoldSawDown = true
          if (delta < 0 && (watchHoldSawDown || y >= 64)) watchHold = false
        }
        if (watchHold && y < 64) offset = SQUEEZE_PX
        else if (y < 64) offset = 0
        else if (y > 120 || offset > 0) offset = Math.min(SQUEEZE_PX, Math.max(0, offset + delta))
        apply()
        window.clearTimeout(settleTimer)
        settleTimer = window.setTimeout(() => settleTo(watchHold ? SQUEEZE_PX : offset > SQUEEZE_PX * 0.45 ? SQUEEZE_PX : 0), 130)
      })
    }

    apply()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('pointerdown', onUserTakeover)
      window.removeEventListener('touchstart', onUserTakeover)
      window.removeEventListener('wheel', onUserTakeover)
      cancelAnimationFrame(raf)
      cancelAnimationFrame(settleRaf)
      window.clearTimeout(settleTimer)
      window.clearTimeout(programmaticIdleTimer)
      window.clearTimeout(programmaticCapTimer)
    }
  }, [])

  // Re-apply chrome state when screens mount/unmount chrome elements,
  // and apply the per-screen chrome default (Fix #4: Watch starts
  // squeezed; other screens restore the normal expanded-at-top rule).
  useEffect(() => {
    chromeApplyRef.current()
    chromeScreenChangeRef.current(screen.kind === 'watch')
  }, [screen])

  const open = useCallback((id: string) => navigate({ kind: 'watch', id }), [navigate])
  const openChannel = useCallback((id: string) => navigate({ kind: 'channel', id }), [navigate])
  const toggleSub = useCallback((channelId: string | null) => {
    if (!channelId) return
    setSubs((prev) => { const next = new Set(prev); if (next.has(channelId)) next.delete(channelId); else next.add(channelId); return next })
  }, [])

  useEffect(() => {
    if (screen.kind !== 'home' || home) return
    trending().then(setHome).catch((e) => setHomeErr(String(e)))
  }, [screen.kind, home])

  // Fix #7: endless Home scroll. A sentinel near the tail requests
  // the next continuation page; pages append deduped by video id,
  // with skeleton rows at the tail while a page loads.
  // Fix #11: a refresh bumps the feed generation; page loads from
  // before the refresh are discarded instead of appending to (and
  // re-chaining) the fresh first page.
  const homeGenRef = useRef(0)
  const loadMoreHome = useCallback(async () => {
    if (homeLoadingMoreRef.current) return
    const token = home?.next_page
    if (!token) return
    const gen = homeGenRef.current
    homeLoadingMoreRef.current = true
    setHomeLoadingMore(true)
    setHomeMoreErr(null)
    try {
      const page = await trending(token)
      if (gen !== homeGenRef.current) return
      setHome((prev) => {
        if (!prev) return page
        const seen = new Set(prev.videos.map((v) => v.id))
        const fresh = page.videos.filter((v) => !seen.has(v.id))
        return { ...prev, videos: [...prev.videos, ...fresh], next_page: page.next_page }
      })
    } catch (e) {
      if (gen === homeGenRef.current) setHomeMoreErr(String(e))
    } finally {
      if (gen === homeGenRef.current) {
        homeLoadingMoreRef.current = false
        setHomeLoadingMore(false)
      }
    }
  }, [home?.next_page])

  useEffect(() => {
    if (screen.kind !== 'home' || !home?.next_page) return
    const el = homeSentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMoreHome() },
      { rootMargin: '1200px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [screen.kind, home?.next_page, home?.videos.length, loadMoreHome])

  // Fixes #10/#11: pull-to-refresh. A downward pull from the very
  // top of Home or Watch refreshes that screen's data in place:
  // Watch refetches details/recommendations only (the Player and
  // its stream are untouched, so playback never closes); Home
  // refetches the first feed page and resets pagination. Content
  // stays on screen until fresh data arrives.
  const [pullDist, setPullDist] = useState(0)
  const [pullRefreshing, setPullRefreshing] = useState(false)
  const [pullErr, setPullErr] = useState<string | null>(null)
  const pullStartYRef = useRef<number | null>(null)
  const pullDistRef = useRef(0)
  const pullRefreshingRef = useRef(false)
  const pullErrTimerRef = useRef<number | undefined>(undefined)
  const refreshActionRef = useRef<() => Promise<void>>(async () => {})
  refreshActionRef.current = async () => {
    if (screen.kind === 'watch') {
      const d = await videoDetails(screen.id)
      setDetails(d)
      setWatchErr(null)
    } else if (screen.kind === 'home') {
      const fresh = await trending()
      homeGenRef.current += 1
      homeLoadingMoreRef.current = false
      setHomeLoadingMore(false)
      setHome(fresh)
      setHomeErr(null)
      setHomeMoreErr(null)
    }
  }
  useEffect(() => {
    const PULL_THRESHOLD = 56
    const onTouchStart = (e: TouchEvent) => {
      if (pullRefreshingRef.current) return
      pullStartYRef.current = window.scrollY <= 0 ? e.touches[0].clientY : null
    }
    const onTouchMove = (e: TouchEvent) => {
      if (pullStartYRef.current == null || pullRefreshingRef.current) return
      if (window.scrollY > 0) { pullStartYRef.current = null; pullDistRef.current = 0; setPullDist(0); return }
      const dy = e.touches[0].clientY - pullStartYRef.current
      if (dy <= 0) { pullDistRef.current = 0; setPullDist(0); return }
      // Resistance: the indicator travels at half the finger speed.
      const dist = Math.min(90, dy * 0.5)
      pullDistRef.current = dist
      setPullDist(dist)
      if (dy > 8) e.preventDefault()
    }
    const onTouchEnd = () => {
      if (pullStartYRef.current == null) return
      pullStartYRef.current = null
      const dist = pullDistRef.current
      pullDistRef.current = 0
      if (dist < PULL_THRESHOLD || pullRefreshingRef.current) { setPullDist(0); return }
      pullRefreshingRef.current = true
      setPullRefreshing(true)
      setPullDist(48)
      haptic('tick')
      refreshActionRef.current()
        .then(() => success())
        .catch(() => {
          setPullErr('Could not refresh. Check your connection and try again.')
          window.clearTimeout(pullErrTimerRef.current)
          pullErrTimerRef.current = window.setTimeout(() => setPullErr(null), 3500)
        })
        .finally(() => {
          pullRefreshingRef.current = false
          setPullRefreshing(false)
          setPullDist(0)
        })
    }
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  // Fix G8: filter chips + inline editable bar on results.
  const [searchFilter, setSearchFilter] = useState<SearchFilterId>('all')
  const [searchBarText, setSearchBarText] = useState('')
  const lastSearchQueryRef = useRef<string | null>(null)
  useEffect(() => {
    if (screen.kind !== 'search') return
    setSearchBarText(screen.query)
    if (lastSearchQueryRef.current !== screen.query) {
      lastSearchQueryRef.current = screen.query
      setSearchFilter('all')
      setResults(null)
    }
    setSearchErr(null)
    let alive = true
    search(screen.query, searchFilter)
      .then((r) => { if (alive) setResults(r) })
      .catch((e) => { if (alive) setSearchErr(String(e)) })
    return () => { alive = false }
  }, [screen, searchFilter])

  useEffect(() => {
    if (screen.kind !== 'suggest') return
    // Fix G9: the input, the screen query and the suggestions
    // must always agree. Sync the input to the screen's query on
    // entry (back-navigation used to leave a stale prefill like
    // "gaming" beside "Start typing…"), and fetch suggestions
    // for that same text.
    setQuery(screen.query)
    if (!screen.query.trim()) { setSuggestions([]); return }
    let alive = true
    searchSuggestions(screen.query)
      .then((s) => { if (alive) setSuggestions(s) })
      .catch(() => { if (alive) setSuggestions([]) })
    return () => { alive = false }
  }, [screen])

  useEffect(() => {
    if (screen.kind !== 'watch') return
    setDetails(null); setWatchErr(null); setDescOpen(false)
    videoDetails(screen.id)
      .then((d) => {
        setDetails(d)
        setLibrary((prev) => {
          const entry: VideoDto = { id: d.id, title: d.title, thumbnail: dtoCacheRef.current.get(d.id)?.thumbnail ?? `https://i.ytimg.com/vi/${d.id}/hqdefault.jpg`, duration_secs: dtoCacheRef.current.get(d.id)?.duration_secs ?? null, channel_id: d.channel_id, channel_name: d.channel_name, channel_avatar: d.channel_avatar, view_count: d.view_count, published_text: d.published_text, is_live: d.is_live, is_short: false }
          const next = { ...prev, history: [entry, ...prev.history.filter((x) => x.id !== d.id)].slice(0, 60) }
          saveLibrary(next)
          return next
        })
      })
      .catch((e) => setWatchErr(String(e)))
  }, [screen])

  useEffect(() => {
    if (screen.kind !== 'channel') return
    setChannel(null); setChannelErr(null); setChannelDescOpen(false); setBannerBroken(false)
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
    navigate({ kind: 'search', query: queryText })
  }

  // Fix G6: save/unsave any video from a row's 3-dot menu.
  const toggleSaveVideo = useCallback((v: VideoDto) => {
    setLibrary((prev) => {
      const isSaved = prev.favorites.some((x) => x.id === v.id)
      const next = { ...prev, favorites: isSaved ? prev.favorites.filter((x) => x.id !== v.id) : [v, ...prev.favorites] }
      saveLibrary(next)
      return next
    })
  }, [])
  // Fix G10: history management — remove one entry, or clear all
  // (two-tap confirm so a stray tap cannot wipe the list).
  const removeFromHistory = useCallback((v: VideoDto) => {
    setLibrary((prev) => {
      const next = { ...prev, history: prev.history.filter((x) => x.id !== v.id) }
      saveLibrary(next)
      return next
    })
  }, [])
  const [confirmClearHistory, setConfirmClearHistory] = useState(false)
  const clearHistory = useCallback(() => {
    setLibrary((prev) => {
      const next = { ...prev, history: [] }
      saveLibrary(next)
      return next
    })
    setConfirmClearHistory(false)
  }, [])
  const isFav = details ? library.favorites.some((x) => x.id === details.id) : false
  const isLiked = details ? likes.has(details.id) : false
  const toggleLike = () => {
    if (!details) return
    haptic('click')
    setLikes((prev) => {
      const next = new Set(prev)
      if (next.has(details.id)) next.delete(details.id); else next.add(details.id)
      saveLikes(next)
      return next
    })
  }
  // Fix G11: Share is a real button — system share sheet when the
  // device offers one, otherwise copy the link with feedback.
  const shareVideo = async () => {
    if (!details) return
    haptic('click')
    const url = `https://www.youtube.com/watch?v=${details.id}`
    try {
      if (navigator.share) { await navigator.share({ title: details.title, url }); return }
      throw new Error('no share sheet')
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      try { await navigator.clipboard.writeText(url) } catch { /* clipboard unavailable */ }
      setShareCopied(true)
      window.setTimeout(() => setShareCopied(false), 1600)
    }
  }
  const toggleFav = () => {
    if (!details) return
    // v3.3: save-complete is a task success; unsave is a light click.
    if (isFav) click(); else success()
    setLibrary((prev) => {
      const entry: VideoDto = { id: details.id, title: details.title, thumbnail: dtoCacheRef.current.get(details.id)?.thumbnail ?? `https://i.ytimg.com/vi/${details.id}/hqdefault.jpg`, duration_secs: dtoCacheRef.current.get(details.id)?.duration_secs ?? null, channel_id: details.channel_id, channel_name: details.channel_name, channel_avatar: details.channel_avatar, view_count: details.view_count, published_text: details.published_text, is_live: details.is_live, is_short: false }
      const next = { ...prev, favorites: isFav ? prev.favorites.filter((x) => x.id !== details.id) : [entry, ...prev.favorites] }
      saveLibrary(next)
      return next
    })
  }

  /*
   * Fix A: the Watch player needs the DTO duration (VideoDetailsDto
   * carries none — RustyPipe's details model has no duration field).
   * Cache every VideoDto the app has seen by id so Watch can hand
   * the player its real total duration from the first frame.
   */
  for (const v of [...(home?.videos ?? []), ...(results?.videos ?? []), ...(details?.recommended ?? []), ...(channel?.videos ?? []), ...library.history, ...library.favorites]) {
    if (v.duration_secs != null) {
      // Fix #8: merge, never overwrite a known thumbnail with null —
      // history/favourite entries carry thumbnail: null and used to
      // clobber the card thumbnail the player poster depends on.
      const prev = dtoCacheRef.current.get(v.id)
      dtoCacheRef.current.set(v.id, prev && v.thumbnail == null ? { ...v, thumbnail: prev.thumbnail } : v)
    }
  }
  const watchDtoDuration = screen.kind === 'watch' ? dtoCacheRef.current.get(screen.id)?.duration_secs ?? null : null
  const watchDtoThumbnail = screen.kind === 'watch' ? dtoCacheRef.current.get(screen.id)?.thumbnail ?? null : null

  const miniVideo: VideoDto | null = screen.kind === 'search' && results?.videos.length ? results.videos[0] : FORCE_MINI && home?.videos.length ? home.videos[0] : null
  const showBottomChrome = screen.kind !== 'suggest'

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

  // Fix #1 (2026-12-13): destination hit areas 40px -> 48px (Material
  // minimum). At 396px the bar is 364px wide: Home pill ~99px + group
  // 4*48 + 3*4 gap + right-2 = 212px -> 53px clear between them, no
  // overlap (verified 396/390; at 360px viewports the gap narrows to
  // ~17px, still clear).
  // Fix G1: every tab has a real destination and a visible active
  // state. Discover lands on Home's Discover section, Saved on
  // Library's Saved section, Profile on Library's settings block —
  // the five screens stay Home/Search/Watch/Channel/Library.
  type NavTab = 'home' | 'discover' | 'library' | 'saved' | 'profile'
  const [activeTab, setActiveTab] = useState<NavTab>('home')
  const goTab = useCallback((tab: NavTab) => {
    click()
    setActiveTab(tab)
    const scrollToAnchor = (id: string) => {
      window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 140)
    }
    if (tab === 'home') goRoot({ kind: 'home' })
    else if (tab === 'discover') { goRoot({ kind: 'home' }); scrollToAnchor('home-discover') }
    else if (tab === 'library') goRoot({ kind: 'library' })
    else if (tab === 'saved') { goRoot({ kind: 'library' }); scrollToAnchor('library-saved') }
    else { goRoot({ kind: 'library' }); scrollToAnchor('library-settings') }
  }, [goRoot])
  // Keep the highlight honest when navigation happens off-tab
  // (back button, mini-player, in-page links).
  useEffect(() => {
    if (screen.kind === 'home' && (activeTab === 'library' || activeTab === 'saved' || activeTab === 'profile')) setActiveTab('home')
    if (screen.kind === 'library' && (activeTab === 'home' || activeTab === 'discover')) setActiveTab('library')
  }, [screen.kind, activeTab])
  const navIcon = (active: boolean) =>
    `nav-tab relative flex h-12 w-12 items-center justify-center rounded-full ${active ? '' : 'text-neutral-400 hover:text-neutral-100'}`
  // Active highlight is the travelling lens capsule (.nav-lens);
  // the button itself only carries the white active label (G17).
  const navIconStyle = (active: boolean): React.CSSProperties | undefined =>
    active ? { color: '#ffffff' } : undefined

  // Liquid Glass press morph (bilalgursen/liquid-glass): spring swell +
  // optics vars on every pressable glass chrome surface.
  const searchCirclePressRef = useGlassPress<HTMLButtonElement>()
  const backBtnPressRef = useGlassPress<HTMLButtonElement>()
  const miniPlayPressRef = useGlassPress<HTMLButtonElement>()
  const navHomePressRef = useGlassPress<HTMLButtonElement>()
  const navDiscoverPressRef = useGlassPress<HTMLButtonElement>()
  const navLibraryPressRef = useGlassPress<HTMLButtonElement>()
  const navSavedPressRef = useGlassPress<HTMLButtonElement>()
  const navProfilePressRef = useGlassPress<HTMLButtonElement>()
  const navCirclePressRef = useGlassPress<HTMLButtonElement>({ scale: false })

  // Lens travel: the active capsule springs between tabs (their
  // GlassTabs lens), X/Y springs out of phase so it stretches like
  // liquid in flight. Targets are measured layout offsets (transform
  // -proof), so the squeeze morph keeps working untouched.
  const navTabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const lensStateRef = useRef({ x: { x: 0, v: 0 }, w: { x: 48, v: 0 }, tx: 0, tw: 48, raf: 0, init: false })
  useEffect(() => {
    const bar = navBarRef.current
    const lens = navHomePillRef.current
    const btn = navTabRefs.current[activeTab]
    if (!bar || !lens || !btn) return
    let left = 0
    let node: HTMLElement | null = btn
    while (node && node !== bar) { left += node.offsetLeft; node = node.offsetParent as HTMLElement | null }
    const st = lensStateRef.current
    st.tx = left + 4
    st.tw = Math.max(btn.offsetWidth - 8, 24)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const write = () => {
      const stretchX = 1 + Math.min(Math.abs(st.x.v) * 0.0016, 0.22)
      const stretchY = 1 - Math.min(Math.abs(st.x.v) * 0.0007, 0.08)
      lens.style.transform = `translateX(${st.x.x.toFixed(2)}px) scale(${(st.w.x / 48 * stretchX).toFixed(4)}, ${stretchY.toFixed(4)})`
    }
    if (!st.init || reduced) {
      st.x.x = st.tx; st.x.v = 0; st.w.x = st.tw; st.w.v = 0; st.init = true
      write()
      return
    }
    if (st.raf) cancelAnimationFrame(st.raf)
    let last = performance.now()
    lens.style.willChange = 'transform'
    const tickLens = (t: number) => {
      const dt = Math.min((t - last) / 1000 || 0.016, 0.05)
      last = t
      const a = stepSpring(st.x, st.tx, HOVER_X.omega, HOVER_X.zeta, dt)
      const b = stepSpring(st.w, st.tw, HOVER_Y.omega, HOVER_Y.zeta, dt)
      write()
      if (a || b) st.raf = requestAnimationFrame(tickLens)
      else { st.raf = 0; lens.style.willChange = '' }
    }
    st.raf = requestAnimationFrame(tickLens)
    return () => { if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0 }
  }, [activeTab])

  // Fix #2 (Asif's queue): tapping the squeezed Home circle expands
  // the bar AND scrolls back to the top (smooth, instant under
  // reduced motion). The scroll itself drives the expand 1:1 via
  // the scroll handler; settleTo(0) covers the case where the page
  // is already near the top. Expanded-state Home taps still just
  // navigate home, as before.
  const expandAndScrollTop = () => {
    // Fix #4: a tap is a user takeover — release the Watch hold
    // first so its near-top suppression cannot fight this expand.
    chromeReleaseWatchHoldRef.current()
    chromeSettleToRef.current(0)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
  }

  return (
    <div className={`tint-${TINT} mx-auto min-h-screen w-full max-w-[480px] bg-[#0a0a0c] text-neutral-50 shadow-[0_0_80px_rgba(0,0,0,0.8)]`}>
      {/* No Live Lab banner (Asif 2026-12-13: removed — preview stays
          clean; bridge mode still serves real data, see DEV_LOOP.md). */}
      {/* Chrome v2: no top nav bar — only the search circle floats
          top-right (safe-area aware), so the top of the screen is
          clean for hero media. Specular-solid glass (no live
          backdrop blur over scrolling content). */}
      {screen.kind !== 'suggest' && (
        <div
          className="pointer-events-none fixed inset-x-0 top-0 z-40 mx-auto flex w-full max-w-[480px] justify-between px-4"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}
        >
          {/* Fix #6: visible back button on pushed screens. */}
          {(screen.kind === 'watch' || screen.kind === 'channel' || screen.kind === 'search') ? (
            <button
              ref={backBtnPressRef}
              data-glass-press="back"
              onClick={goBackUI}
              data-testid="back-btn"
              className="pressable liquid-glass-pill glass-press pointer-events-auto flex h-[52px] w-[52px] items-center justify-center rounded-full text-neutral-100"
              aria-label="Back"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          ) : (
            /* Fix G14: the TubeOra wordmark fills the top-left on
               root screens (pushed screens keep the back button),
               so the header reads as a header, not empty space. */
            <span data-testid="wordmark" className="pointer-events-auto flex h-[52px] items-center gap-2 pl-1" aria-label="TubeOra">
              <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-[10px]" style={{ backgroundColor: RED }}>
                <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
              </span>
              <span className="text-[19px] font-bold tracking-[-0.02em] text-neutral-50">Tube<span style={{ color: '#ff4d5e' }}>Ora</span></span>
            </span>
          )}
          <button
            ref={searchCirclePressRef}
            data-glass-press="search"
            onClick={() => { haptic('tick'); navigate({ kind: 'suggest', query: '' }) }}
            className="pressable liquid-glass-pill glass-press pointer-events-auto flex h-[52px] w-[52px] items-center justify-center rounded-full text-neutral-100"
            aria-label="Search"
          >
            <Search className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Fixes #10/#11: pull-to-refresh indicator — follows the
          finger, spins while refreshing, then tucks away. */}
      {(screen.kind === 'home' || screen.kind === 'watch') && (pullDist > 4 || pullRefreshing) && (
        <div
          data-testid="pull-refresh-indicator"
          role="status"
          aria-label={pullRefreshing ? 'Refreshing' : pullDist >= 56 ? 'Release to refresh' : 'Pull to refresh'}
          className="pointer-events-none fixed inset-x-0 top-0 z-50 mx-auto flex w-full max-w-[480px] justify-center"
          style={{ paddingTop: `calc(env(safe-area-inset-top) + ${Math.max(0, pullDist - 6)}px)`, transition: pullRefreshing ? 'padding-top 200ms ease' : undefined }}
        >
          <span className="liquid-glass-pill flex items-center gap-2 rounded-full px-3.5 py-2 text-[12px] font-medium text-neutral-100">
            <Loader2 className={`h-4 w-4 ${pullRefreshing ? 'animate-spin' : ''}`} style={pullRefreshing ? undefined : { transform: `rotate(${Math.min(180, pullDist * 3)}deg)` }} />
            {pullRefreshing ? 'Refreshing…' : pullDist >= 56 ? 'Release to refresh' : 'Pull to refresh'}
          </span>
        </div>
      )}
      {pullErr && (
        <div data-testid="pull-refresh-error" className="pointer-events-none fixed inset-x-0 top-0 z-50 mx-auto flex w-full max-w-[480px] justify-center px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 72px)' }}>
          <p className="surface-2 rounded-full px-4 py-2 text-[12px] text-neutral-200 ring-1 ring-white/10">{pullErr}</p>
        </div>
      )}

      <main
        className="px-4"
        style={{
          // Fix G9/G14: content sits 8px under the floating header
          // row (circles/wordmark end at 64px) on every screen —
          // the old 76px hero clearance wasted ~12px of black.
          paddingTop: 'calc(env(safe-area-inset-top) + 72px)',
          // Fix G7: bottom clearance always clears the floating
          // nav/mini-player chrome, so the last controls on any
          // page stay tappable at maximum scroll.
          paddingBottom: `calc(${miniVideo ? '13rem' : '10rem'} + env(safe-area-inset-bottom))`,
        }}
      >
        {screen.kind === 'home' && (
          <>
            {homeErr ? <ErrorBox msg={homeErr} /> : !home ? <HomeSkeleton /> : (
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
                  {/* Fix G13: glow softened (audit called it muddy;
                      Asif approved a glow, so it stays but quieter
                      and lower), card height reduced, scrim made a
                      darker multi-stop gradient, title clamped to
                      two lines so bright thumbnail text can never
                      fight the words. */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-x-4 -top-6 h-48"
                    style={{
                      background:
                        'radial-gradient(ellipse 70% 90% at 28% 0%, rgba(236,72,153,0.10), transparent 62%), radial-gradient(ellipse 65% 90% at 76% 0%, rgba(249,115,22,0.09), transparent 62%)',
                    }}
                  />
                  <section className="hero-settle soft-shadow relative overflow-hidden rounded-[28px] bg-black ring-1 ring-white/10">
                    <div className="relative aspect-[4/5] w-full">
                      {home.videos[0]?.thumbnail && (
                        <img decoding="async" src={home.videos[0].thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover" loading="eager" />
                      )}
                      <div
                        aria-hidden="true"
                        data-testid="hero-scrim"
                        className="absolute inset-0"
                        style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.88) 22%, rgba(0,0,0,0.62) 42%, rgba(0,0,0,0.28) 62%, rgba(0,0,0,0.08) 78%, transparent 100%)' }}
                      />
                      <div className="absolute inset-x-0 bottom-0 p-6">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-300">Featured</p>
                        <h1 data-testid="hero-title" className="mt-2.5 line-clamp-2 text-[28px] font-bold leading-[1.16] tracking-[-0.02em] text-white">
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
                    {home.videos.slice(1, 9).map((v, i) => (
                      <button key={v.id} onClick={() => { haptic('tick'); open(v.id) }} className="pressable w-[254px] shrink-0 snap-start text-left">
                        <span className="relative block aspect-video w-full overflow-hidden rounded-[18px] ring-1 ring-white/10">
                          {/* Fix G19: first shelf card eager (likely
                              visible), the rest lazy; 254px cards
                              use the 320px mqdefault, not hq720. */}
                          {v.thumbnail && <img decoding="async" src={v.thumbnail.includes('i.ytimg.com') ? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` : v.thumbnail} alt="" className="h-full w-full object-cover" loading={i === 0 ? 'eager' : 'lazy'} />}
                          {fmtDur(v.duration_secs) && (
                            <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-white">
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

                <div id="home-discover" className="mt-12 flex scroll-mt-24 items-baseline gap-3">
                  <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-neutral-100">Discover</h2>
                </div>
                <div className="mt-5 flex flex-col gap-10">
                  {home.videos.slice(9, 14).map((v, i) => (
                    <LargeCard key={v.id} v={v} onOpen={open} onChannel={openChannel} subscribed={!!v.channel_id && subs.has(v.channel_id)} onToggleSub={toggleSub} thumbLoading={i === 0 ? 'eager' : 'lazy'} saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} />
                  ))}
                </div>

                <section className="mt-12">
                  <div className="mb-2 flex items-baseline gap-3">
                    <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-neutral-100">More to explore</h2>
                    <span className="h-px flex-1 bg-white/[0.07]" />
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {home.videos.slice(14).map((v) => <CompactRow key={v.id} v={v} onOpen={open} onChannel={openChannel} saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} />)}
                  </div>
                  <div ref={homeSentinelRef} data-testid="home-tail" className="pt-2">
                    {homeLoadingMore && (
                      <div role="status" aria-label="Loading more videos" className="divide-y divide-white/[0.05]">
                        {[0, 1, 2].map((i) => <CompactRowSkeleton key={i} />)}
                      </div>
                    )}
                    {homeMoreErr && !homeLoadingMore && (
                      <div className="surface-1 mt-4 rounded-[20px] p-4 ring-1 ring-white/[0.06]">
                        <p className="text-[13px] leading-relaxed text-neutral-300">More videos could not load. Check your connection and try again.</p>
                        <button
                          onClick={() => { haptic('tick'); void loadMoreHome() }}
                          className="pressable mt-3 rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black"
                        >
                          Try again
                        </button>
                      </div>
                    )}
                    {!home.next_page && !homeLoadingMore && !homeMoreErr && home.videos.length > 14 && (
                      <p className="py-6 text-center text-[12px] text-neutral-500">You are all caught up</p>
                    )}
                  </div>
                </section>
              </>
            )}
          </>
        )}

        {screen.kind === 'suggest' && (
          <section>
            {/* Search bar — true Liquid Glass refraction (static surface),
                red circular search button stays solid. Spatial morph
                entrance as the top-right search circle opens search. */}
            <div className="searchbar-enter">
            <LiquidGlass radius={30} bezelWidth={16} refractionScale={Math.round(16 * GLASS.scaleBoost)} brightness={GLASS.brightness} blurPx={GLASS.blurPx}>
            <div className="flex items-center gap-2 py-2 pl-2 pr-2">
              <button onClick={goBackUI} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-200" aria-label="Back">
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

            {/* Fix G9: refine chips get a heading and wrap instead
                of clipping mid-row. Quiet solid tint (no glass). */}
            <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500">Add a word</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['music', 'beats', 'radio', 'chill', 'hip hop', 'live'].map((chip) => (
                <button key={chip} onClick={() => { haptic('tick'); submitSearch(`${query} ${chip}`.trim()) }} className="pressable surface-2 rounded-full px-4 py-2 text-[13px] font-medium text-neutral-300 ring-1 ring-white/[0.08]">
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
            {suggestions.length === 0 && (
              <p className="py-10 text-center text-sm text-neutral-500">
                {query.trim() ? 'No suggestions yet — tap the red search button to see results.' : 'Start typing to see suggestions.'}
              </p>
            )}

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
            {/* Fix G8: inline editable search bar (same glass bar as
                the suggest screen) + filter chips; the old heading
                and its dead space are gone. */}
            <LiquidGlass radius={30} bezelWidth={16} refractionScale={Math.round(16 * GLASS.scaleBoost)} brightness={GLASS.brightness} blurPx={GLASS.blurPx}>
              <div className="flex items-center gap-2 py-2 pl-4 pr-2">
                <input
                  value={searchBarText}
                  onChange={(e) => setSearchBarText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submitSearch(searchBarText)}
                  placeholder="Search"
                  aria-label="Search query"
                  data-testid="search-results-input"
                  className="min-w-0 flex-1 bg-transparent text-[16px] font-medium text-neutral-50 placeholder:text-neutral-500 focus:outline-none"
                />
                {searchBarText && (
                  <button onClick={() => setSearchBarText('')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-400" aria-label="Clear">
                    <X className="h-[18px] w-[18px]" />
                  </button>
                )}
                <button onClick={() => { haptic('click'); submitSearch(searchBarText) }} className="pressable flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: RED }} aria-label="Search">
                  <Search className="h-5 w-5" />
                </button>
              </div>
            </LiquidGlass>
            <div className="shelf-scroll mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Search filters">
              {([['all', 'All'], ['videos', 'Videos'], ['channels', 'Channels'], ['newest', 'Newest'], ['views', 'Most viewed'], ['today', 'Today'], ['short', 'Short'], ['long', 'Long'], ['live', 'Live']] as [SearchFilterId, string][]).map(([id, label]) => (
                <button
                  key={id}
                  data-testid={`filter-${id}`}
                  aria-pressed={searchFilter === id}
                  onClick={() => { haptic('tick'); setSearchFilter(id) }}
                  className={`pressable shrink-0 rounded-full px-4 py-2 text-[13px] font-semibold ${searchFilter === id ? 'text-white' : 'surface-2 text-neutral-300 ring-1 ring-white/[0.08]'}`}
                  style={searchFilter === id ? { backgroundColor: RED } : undefined}
                >
                  {label}
                </button>
              ))}
            </div>
            {results?.corrected_query && <p className="mt-2 text-sm text-neutral-500">Showing results for “{results.corrected_query}”</p>}
            <div className="mt-3">
              {searchErr ? <ErrorBox msg={searchErr} /> : !results ? <SearchSkeleton /> : (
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
                  {results.videos.length === 0 && results.channels.length === 0 && (
                    <p className="py-10 text-center text-sm text-neutral-500">No results for this filter. Try another filter or a different search.</p>
                  )}
                  <div className="divide-y divide-white/[0.05]">
                    {results.videos.map((v) => <CompactRow key={v.id} v={v} onOpen={open} onChannel={openChannel} saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} />)}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {screen.kind === 'watch' && (
          <section>
            <Player id={screen.id} dtoDuration={watchDtoDuration} dtoThumbnail={watchDtoThumbnail} />
            {watchErr ? <div className="mt-6"><ErrorBox msg={watchErr} /></div> : !details ? <WatchSkeleton /> : (
              <>
                <h1 className="mt-5 text-[21px] font-bold leading-[1.3] tracking-[-0.01em] text-neutral-50">{details.title}</h1>
                <p className="mt-2 text-[13px] tabular-nums text-neutral-500">
                  {[fmtViews(details.view_count), details.published_text].filter(Boolean).join(' · ')}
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
                {/* Fix G11: Like / Save / Share are all real buttons
                    with 44px touch height. */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    onClick={toggleLike}
                    aria-pressed={isLiked}
                    data-testid="like-btn"
                    className={`pill-fill flex min-h-[44px] items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold tabular-nums ring-1 ${isLiked ? 'bg-white text-black ring-white' : 'surface-2 text-neutral-200 ring-white/[0.08]'}`}
                  >
                    <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-black' : ''}`} />
                    {details.like_count != null ? fmtViews(details.like_count + (isLiked ? 1 : 0)).replace(' views', '') : 'Like'}
                  </button>
                  <button onClick={toggleFav} data-testid="save-btn" className={`pill-fill flex min-h-[44px] items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold ring-1 ${isFav ? 'bg-white text-black ring-white' : 'surface-2 text-neutral-200 ring-white/[0.08]'}`}>
                    {isFav ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />} {isFav ? 'Saved' : 'Save'}
                  </button>
                  <button onClick={() => void shareVideo()} data-testid="share-btn" className="pill-fill surface-2 flex min-h-[44px] items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-neutral-200 ring-1 ring-white/[0.08]">
                    {shareCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />} {shareCopied ? 'Link copied' : 'Share'}
                  </button>
                </div>
                <div className="surface-1 soft-shadow mt-5 scroll-mb-40 rounded-[20px] p-4 ring-1 ring-white/[0.06]">
                  <p className={`whitespace-pre-wrap text-sm leading-relaxed text-neutral-300 ${descOpen ? '' : 'line-clamp-3'}`}>{details.description}</p>
                  <button onClick={() => setDescOpen(!descOpen)} className="mt-2 flex items-center gap-1 text-[13px] font-semibold text-neutral-200">
                    {descOpen ? 'Show less' : 'Show more'} <ChevronDown className={`h-3.5 w-3.5 transition ${descOpen ? 'rotate-180' : ''}`} />
                  </button>
                </div>
                <div className="mt-8">
                  <div className="mb-2 flex items-baseline gap-3">
                    <h2 className="text-[17px] font-bold tracking-tight text-neutral-50">Up next</h2>
                    <span className="h-px flex-1 bg-white/[0.07]" />
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {details.recommended.slice(0, 12).map((v) => <CompactRow key={v.id} v={v} onOpen={open} onChannel={openChannel} saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} />)}
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {screen.kind === 'channel' && (
          <section>
            {channelErr ? <ErrorBox msg={channelErr} /> : !channel ? <ChannelSkeleton /> : (
              <>
                {channel.banner && !bannerBroken && (
                  /* Fix G4: banner fills a 3:1 box (absolute img, no
                     sliver collapse); a failed banner hides the box
                     instead of leaving an empty frame. */
                  <div className="relative mb-5 aspect-[3/1] w-full overflow-hidden rounded-[24px] ring-1 ring-white/10">
                    <img decoding="async" src={channel.banner} alt="" className="absolute inset-0 block h-full w-full object-cover" loading="eager" onError={() => setBannerBroken(true)} />
                  </div>
                )}
                <div className="flex items-center gap-4">
                  <span className="surface-3 flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-full text-xl font-bold ring-1 ring-white/10">
                    {channel.avatar ? <img decoding="async" src={channel.avatar} alt="" className="h-full w-full object-cover" loading="eager" /> : channel.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    {/* Fix G3: full channel name (wraps, never truncated). */}
                    <h1 className="break-words text-[22px] font-bold leading-tight tracking-tight text-neutral-50">{channel.name}</h1>
                    <p className="mt-0.5 text-[13px] text-neutral-500">
                      {[channel.handle, channel.subscriber_count ? `${fmtViews(channel.subscriber_count).replace(' views', '')} subscribers` : null, channel.video_count ? `${fmtViews(channel.video_count).replace(' views', '')} videos` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className="ml-auto shrink-0"><SubscribePill subscribed={subs.has(channel.id)} onToggle={() => toggleSub(channel.id)} /></span>
                </div>
                {channel.description && (
                  <div className="mt-4">
                    <p className={`whitespace-pre-wrap text-sm leading-relaxed text-neutral-400 ${channelDescOpen ? '' : 'line-clamp-2'}`}>{channel.description}</p>
                    <button onClick={() => setChannelDescOpen(!channelDescOpen)} className="mt-1.5 flex items-center gap-1 text-[13px] font-semibold text-neutral-200" aria-expanded={channelDescOpen}>
                      {channelDescOpen ? 'Show less' : 'Show more'} <ChevronDown className={`h-3.5 w-3.5 transition ${channelDescOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                )}
                <div className="mt-8 flex flex-col gap-10">
                  {channel.videos.slice(0, 6).map((v) => (
                    <LargeCard key={v.id} v={v} onOpen={open} onChannel={openChannel} subscribed={!!v.channel_id && subs.has(v.channel_id)} onToggleSub={toggleSub} thumbLoading="lazy" channelCard saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} />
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
            <div className="mb-1 mt-8 flex items-center gap-2">
              <h2 className="flex items-center gap-2 text-[16px] font-bold text-neutral-100"><History className="h-[18px] w-[18px] text-neutral-400" /> Watch history</h2>
              {library.history.length > 0 && (
                <button
                  data-testid="clear-history"
                  onClick={() => { haptic('click'); if (confirmClearHistory) clearHistory(); else { setConfirmClearHistory(true); window.setTimeout(() => setConfirmClearHistory(false), 3000) } }}
                  className={`pressable ml-auto rounded-full px-3.5 py-2 text-[12px] font-semibold ring-1 ${confirmClearHistory ? 'bg-red-500/20 text-red-200 ring-red-400/40' : 'surface-2 text-neutral-300 ring-white/[0.08]'}`}
                >
                  {confirmClearHistory ? 'Tap again to clear' : 'Clear history'}
                </button>
              )}
            </div>
            {library.history.length ? (
              <div className="divide-y divide-white/[0.05]">{library.history.map((v) => <CompactRow key={v.id} v={v} onOpen={open} onChannel={openChannel} saved={library.favorites.some((x) => x.id === v.id)} onToggleSave={toggleSaveVideo} onRemoveFromHistory={removeFromHistory} />)}</div>
            ) : (
              <p className="py-4 text-sm text-neutral-500">Videos you watch will appear here, stored only on this device.</p>
            )}
            <h2 id="library-saved" className="mb-1 mt-10 flex scroll-mt-24 items-center gap-2 text-[16px] font-bold text-neutral-100"><Bookmark className="h-[18px] w-[18px] text-neutral-400" /> Saved</h2>
            {library.favorites.length ? (
              <div className="divide-y divide-white/[0.05]">{library.favorites.map((v) => <CompactRow key={v.id} v={v} onOpen={open} onChannel={openChannel} saved onToggleSave={toggleSaveVideo} />)}</div>
            ) : (
              <p className="py-4 text-sm text-neutral-500">Tap Save on any video to keep it here.</p>
            )}
            {/* Fix G16: settings live in their own section below
                Saved (Profile tab lands here), so Library opens on
                Watch history and Saved. */}
            <h2 id="library-settings-heading" className="mb-1 mt-12 flex items-center gap-2 text-[16px] font-bold text-neutral-100"><Settings className="h-[18px] w-[18px] text-neutral-400" /> Settings</h2>
            {/* v3.3 settings: haptics toggle is separate from motion.
                Turning ON confirms with a click on the thumb landing;
                turning OFF is silent (feedback confirms, never decorates). */}
            <div id="library-settings" className="surface-2 mt-4 scroll-mt-24 rounded-[20px] p-4 ring-1 ring-white/[0.07]">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">Vibration feedback</span>
                  <span className="block text-[12px] text-neutral-500">Small vibrations when you tap buttons and switches. Follows your phone’s reduce-motion setting.</span>
                </span>
                <button
                  role="switch"
                  aria-checked={hapticsOn}
                  aria-label="Vibration feedback"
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
              {/* Extraction core (core switch Step 1): which engine
                  fetches search/home/streams. Persisted by the Rust
                  router; NewPipe is the Android default. */}
              <div className="mt-4 flex items-center gap-3 border-t border-white/[0.06] pt-4">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">Video engine</span>
                  <span className="block text-[12px] text-neutral-500">
                    {backendSwitchSupported
                      ? 'The part that finds and plays videos. NewPipe plays more videos; Rust is the original. Switch if a video will not play.'
                      : 'The part that finds and plays videos. NewPipe runs in the Android app; this preview always uses Rust, so the switch is off here.'}
                  </span>
                  {backendErr && <span className="mt-1 block text-[12px] text-red-300">{backendErr}</span>}
                </span>
                <span className="surface-3 flex shrink-0 rounded-full p-1 ring-1 ring-white/10">
                  {([['newpipe', 'NewPipe'], ['rust', 'Rust']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      data-testid={`backend-${value}`}
                      disabled={!backendSwitchSupported}
                      aria-disabled={!backendSwitchSupported}
                      onClick={() => void applyBackend(value)}
                      className="chip-settle rounded-full px-3 py-1.5 text-[12px] font-semibold disabled:opacity-45"
                      style={backend === value ? { backgroundColor: RED, color: '#fff' } : { color: '#a3a3a3' }}
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              {/* Updates row: manual check against GitHub Releases. */}
              <div className="mt-4 flex items-center gap-3 border-t border-white/[0.06] pt-4">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-neutral-100">App updates</span>
                  <span className="block text-[12px] text-neutral-500">
                    {updateState === 'checking' && 'Checking for updates…'}
                    {updateState === 'latest' && `You have the latest version (v${appVersion}).`}
                    {updateState === 'error' && 'Could not check for updates — check your connection and try again.'}
                    {updateState === 'idle' && (updateInfo ? `v${updateInfo.version} is ready above.` : `TubeOra v${appVersion || '…'} · tap Check to look for a newer version.`)}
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
          </section>
        )}
      </main>

      {/* Floating bottom chrome — glass only here (mini-player + bottom nav bar).
          Fix #1 (2026-12-13): the fixed wrapper is pointer-events-none and
          only the mini-player / nav bar take hits. Before, the full-width
          wrapper box swallowed every tap in the bottom strip (reproduced:
          elementFromPoint beside the squeezed circle returned the wrapper
          div), so content taps near the bottom felt dead. */}
      {showBottomChrome && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[480px] px-4"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
        >
          {/* Fix G17: static bottom vignette under the floating
              chrome — a plain gradient (no blur, no scroll cost)
              so bright thumbnails dim before they reach the glass. */}
          <div
            aria-hidden="true"
            data-testid="chrome-vignette"
            className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-36"
            style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0.28) 45%, transparent 100%)' }}
          />
          {miniVideo && (
            /* Specular-solid pill: floats over scrolling rows, so no live
               backdrop blur (Playora Track 2 performance lesson) */
            <div ref={miniRef} className="miniplayer-enter liquid-glass-pill pointer-events-auto mb-3 overflow-hidden rounded-[22px]">
              {/* Fix G17: refined progress line — slimmer track,
                  gradient fill with a soft glow. */}
              <div className="h-[2.5px] w-full bg-white/[0.08]">
                <div className="h-full w-[38%] rounded-full" style={{ backgroundImage: 'linear-gradient(90deg, #e51d2e, #ff5a3c)', boxShadow: '0 0 8px rgba(229,29,46,0.55)' }} />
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
                  <button ref={miniPlayPressRef} data-glass-press="mini" onClick={() => { haptic('click'); setMiniPlaying(!miniPlaying) }} className="pressable glass-press flex h-10 w-10 items-center justify-center rounded-full" aria-label={miniPlaying ? 'Pause' : 'Play'}>
                    <span key={String(miniPlaying)} className="icon-morph flex">{miniPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current" />}</span>
                  </button>
                  <button className="flex h-9 w-9 items-center justify-center rounded-full" aria-label="Next"><SkipForward className="h-5 w-5 fill-current" /></button>
                </span>
              </div>
            </div>
          )}
          {/* Chrome v2 bottom navigation bar: floating Liquid Glass,
              specular-solid over scrolling content (no live backdrop
              blur). Scroll-down squeezes it into a single Home circle
              at SQUEEZED_NAV_SIDE (Fix #2: transform/opacity morph
              into a dedicated circle layer); tapping the squeezed
              circle expands it and scrolls to the top; tapping Home
              in the expanded bar navigates home as before.
              Destinations/behaviour unchanged from the old top nav. */}
          {/* Fix #2: the wrap keeps a fixed 64px layout height; the
              bar squeezes by transform inside it and the dedicated
              56px circle layer (below) crossfades in at the squeezed
              corner. No layout property animates. */}
          <div ref={navWrapRef} className="relative h-16 w-full">
            <nav
              ref={navBarRef}
              className="liquid-glass-pill pointer-events-auto absolute inset-0 flex items-center overflow-hidden rounded-full"
              // position inline: .liquid-glass-pill sets position:relative
              // later in the cascade than Tailwind's .absolute utility.
              style={{ position: 'absolute', height: 64 }}
              aria-label="Primary"
            >
              {/* Travelling lens capsule: springs between tabs with
                  liquid stretch; squeeze fade reuses navHomePillRef. */}
              <span ref={navHomePillRef} aria-hidden="true" data-testid="nav-home-pill" className="nav-lens" />
              <button
                ref={(el) => { navHomeRef.current = el; navTabRefs.current.home = el; navHomePressRef(el) }}
                onClick={() => {
                  if (chromeOffsetRef.current > 55) { expandAndScrollTop(); return }
                  goTab('home')
                }}
                className={`nav-tab glass-press relative flex h-full flex-1 items-center justify-center rounded-full text-[14px] font-semibold ${activeTab === 'home' ? 'text-white' : 'text-neutral-400'}`} data-glass-press="nav"
                style={activeTab === 'home' ? { color: '#ffffff' } : undefined}
                aria-label="Home"
                aria-current={activeTab === 'home' ? 'page' : undefined}
              >
                <span ref={navHomeInnerRef} className="relative flex items-center gap-2" style={{ transformOrigin: '10px 50%' }}>
                  <Home className="h-5 w-5 shrink-0" />
                  <span ref={navHomeLabelRef} className="overflow-hidden whitespace-nowrap">Home</span>
                </span>
              </button>
              {/* Fix G12: the four icon tabs share the remaining
                  width evenly (justify-around) instead of cramming
                  into an absolute right-2 group. */}
              <span ref={navOthersRef} className="relative flex h-full flex-[4] items-center justify-around">
                <button ref={(el) => { navTabRefs.current.discover = el; navDiscoverPressRef(el) }} data-glass-press="nav" onClick={() => goTab('discover')} className={`${navIcon(activeTab === 'discover')} glass-press`} style={navIconStyle(activeTab === 'discover')} aria-label="Discover" aria-current={activeTab === 'discover' ? 'page' : undefined}><Flame className="h-5 w-5" /></button>
                <button ref={(el) => { navTabRefs.current.library = el; navLibraryPressRef(el) }} data-glass-press="nav" onClick={() => goTab('library')} className={`${navIcon(activeTab === 'library')} glass-press`} style={navIconStyle(activeTab === 'library')} aria-label={updateInfo ? 'Library, update available' : 'Library'} aria-current={activeTab === 'library' ? 'page' : undefined}><Library className="h-5 w-5" />{updateInfo && <span className="absolute right-1 top-1 h-2 w-2 rounded-full" style={{ backgroundColor: RED }} />}</button>
                <button ref={(el) => { navTabRefs.current.saved = el; navSavedPressRef(el) }} data-glass-press="nav" onClick={() => goTab('saved')} className={`${navIcon(activeTab === 'saved')} glass-press`} style={navIconStyle(activeTab === 'saved')} aria-label="Saved" aria-current={activeTab === 'saved' ? 'page' : undefined}><Bookmark className="h-5 w-5" /></button>
                <button ref={(el) => { navTabRefs.current.profile = el; navProfilePressRef(el) }} data-glass-press="nav" onClick={() => goTab('profile')} className={`${navIcon(activeTab === 'profile')} glass-press`} style={navIconStyle(activeTab === 'profile')} aria-label="Profile" aria-current={activeTab === 'profile' ? 'page' : undefined}><User className="h-5 w-5" /></button>
              </span>
            </nav>
            {/* Fix #2 squeezed-state Home circle: a true 56x56 layer
                (a scaled pill's corners distort, so the circle is
                never a scaled bar). Crossfades/scales in over the
                last 45% of squeeze travel, icon flex-centred with
                no label/gap, so the icon sits on the circle centre.
                Takes taps only past the p=0.5 handoff; tapping it
                expands the bar and scrolls to the top. */}
            <button
              ref={(el) => { navCircleRef.current = el; navCirclePressRef(el) }}
              data-glass-press="circle"
              data-nav-circle="true"
              onClick={expandAndScrollTop}
              className={`nav-tab liquid-glass-pill glass-press group absolute bottom-0 flex h-14 w-14 items-center justify-center rounded-full ${SQUEEZED_NAV_SIDE === 'left' ? 'left-0' : 'right-0'} ${screen.kind === 'home' ? 'text-white' : 'text-neutral-300'}`}
              // position inline for the same cascade reason as the bar.
              style={{ position: 'absolute', opacity: 0, visibility: 'hidden', pointerEvents: 'none', ...(screen.kind === 'home' ? { color: '#ffffff' } : {}) }}
              aria-label="Home"
              aria-hidden="true"
              tabIndex={-1}
            >
              {screen.kind === 'home' && (
                <span aria-hidden="true" className="absolute inset-1 rounded-full" style={{ backgroundImage: 'linear-gradient(160deg, rgba(255,255,255,0.20), rgba(225,29,46,0.34) 55%, rgba(225,29,46,0.26))', boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,0.35), inset 0 0 0 1px rgba(255,120,130,0.45), 0 4px 14px -4px rgba(225,29,46,0.45)' }} />
              )}
              <span className="relative flex transition-transform duration-150 group-active:scale-90">
                <Home className="h-5 w-5 shrink-0" />
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
