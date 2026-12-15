import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  MoreVertical,
  Play,
  Share2,
  Trash2,
  User,
} from 'lucide-react'
import type { VideoDto } from '../api/youtube'
import { haptic } from '../haptics'
import { ACCENT_RED, fmtDur, statsLine, type SubChannel } from '../types/tubeora'
import { GlassButton, GlassDropdownMenu, toast, type DropdownAction } from './ui/GlassPrimitives'

/* -------------------------------------------------------------------------- */
/*  Shared Avatar & Thumbnail                                                 */
/* -------------------------------------------------------------------------- */

export function ChannelAvatar({
  src,
  name,
  size = 36,
}: {
  src: string | null | undefined
  name: string | null | undefined
  size?: number
}) {
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    setBroken(false)
  }, [src])

  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-white/[0.06] text-xs font-semibold text-neutral-200"
      style={{ width: size, height: size }}
    >
      {src && !broken ? (
        <img
          decoding="async"
          src={src}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        (name ?? '?').slice(0, 1).toUpperCase()
      )}
    </span>
  )
}

export function VideoThumb({
  v,
  radiusClass = 'rounded-2xl',
  loading = 'eager',
  small = false,
}: {
  v: VideoDto
  radiusClass?: string
  loading?: 'eager' | 'lazy'
  small?: boolean
}) {
  const [idx, setIdx] = useState(0)
  const [allFailed, setAllFailed] = useState(false)
  const candidates: string[] = []
  if (v.thumbnail) candidates.push(v.thumbnail)
  if (v.id && !v.id.startsWith('sample')) {
    candidates.push(`https://i.ytimg.com/vi/${v.id}/${small ? 'mqdefault' : 'hqdefault'}.jpg`)
  }
  const src = candidates[Math.min(idx, Math.max(0, candidates.length - 1))]
  const dur = fmtDur(v.duration_secs)

  useEffect(() => {
    setIdx(0)
    setAllFailed(false)
  }, [v.id, v.thumbnail])

  return (
    <div
      className={`poster-specular-frame relative aspect-video w-full overflow-hidden bg-[#12141A] ${radiusClass}`}
    >
      {src && !allFailed ? (
        <img
          decoding="async"
          src={src}
          alt=""
          loading={loading}
          onError={() => {
            if (idx < candidates.length - 1) setIdx((i) => i + 1)
            else setAllFailed(true)
          }}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center"
          style={{
            background:
              'radial-gradient(circle at 25% 20%, rgba(255,59,48,0.18), transparent 55%), radial-gradient(circle at 80% 80%, rgba(118,128,224,0.16), transparent 55%), linear-gradient(135deg, #13161f 0%, #0b0d12 100%)',
          }}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-white/75">
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          </span>
        </div>
      )}
      {v.is_live && (
        <span
          className="absolute bottom-2 right-2 rounded-md px-2 py-0.5 text-[11px] font-bold tracking-wide text-white shadow"
          style={{ backgroundColor: ACCENT_RED }}
        >
          LIVE
        </span>
      )}
      {!v.is_live && dur && (
        <span
          className={`absolute bottom-2 right-2 rounded-md bg-black/75 font-semibold tabular-nums text-white backdrop-blur-sm ${
            small ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
          }`}
        >
          {dur}
        </span>
      )}
    </div>
  )
}

export function SubscribePill({
  subscribed,
  onToggle,
  size = 'sm',
}: {
  subscribed: boolean
  onToggle: () => void
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        haptic(subscribed ? 'click' : 'thud')
        onToggle()
      }}
      className={`pressable shrink-0 rounded-full font-semibold transition-colors ${
        size === 'md' ? 'px-5 py-2.5 text-sm' : 'px-3.5 py-1.5 text-xs'
      } ${
        subscribed
          ? 'border border-white/15 bg-white/[0.12] text-white hover:bg-white/[0.18]'
          : 'bg-[#FF3B30] text-white shadow-[0_8px_22px_rgba(255,59,48,0.35)] hover:bg-[#ff5147]'
      }`}
    >
      {subscribed ? 'Subscribed' : 'Subscribe'}
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  Hero Showcase (Playora-style cinematic banner)                            */
/* -------------------------------------------------------------------------- */

export function HeroShowcase({
  v,
  onOpen,
  subscribed,
  onToggleSub,
}: {
  v: VideoDto
  onOpen: (id: string) => void
  subscribed: boolean
  onToggleSub: (ch: SubChannel) => void
}) {
  return (
    <section className="poster-specular-frame relative overflow-hidden rounded-[26px] bg-[#0E1015] shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
      <div className="relative aspect-[4/3] w-full sm:aspect-[16/7] sm:min-h-[320px]">
        {v.thumbnail && (
          <img
            decoding="async"
            src={v.thumbnail}
            alt=""
            loading="eager"
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#08090A] via-[#08090A]/55 to-transparent"
        />
        <div
          aria-hidden="true"
          className="hidden sm:block absolute inset-0 bg-gradient-to-r from-[#08090A]/90 via-[#08090A]/40 to-transparent"
        />
        <div className="absolute inset-x-0 bottom-0 p-5 sm:max-w-2xl sm:p-8">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/90 backdrop-blur-md">
            Featured
          </span>
          <h1
            data-testid="hero-title"
            className="mt-3 line-clamp-2 text-2xl font-bold leading-tight tracking-tight text-white sm:text-3xl"
          >
            {v.title}
          </h1>
          <p className="mt-2 text-xs text-[#C8CDD6] sm:text-sm">
            {[v.channel_name, statsLine(v)].filter(Boolean).join(' · ')}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <GlassButton
              variant="primary"
              size="md"
              onClick={() => {
                haptic('thud')
                onOpen(v.id)
              }}
              className="px-6"
            >
              <Play className="h-4 w-4 fill-current" />
              Watch now
            </GlassButton>
            {v.channel_id && (
              <SubscribePill
                size="md"
                subscribed={subscribed}
                onToggle={() =>
                  onToggleSub({
                    id: v.channel_id!,
                    name: v.channel_name ?? v.channel_id!,
                    avatar: v.channel_avatar ?? null,
                    handle: null,
                  })
                }
              />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/* -------------------------------------------------------------------------- */
/*  Shelf Card (Horizontal Scroll Row)                                        */
/* -------------------------------------------------------------------------- */

export function ShelfCard({
  v,
  onOpen,
  eager = false,
}: {
  v: VideoDto
  onOpen: (id: string) => void
  eager?: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic('tick')
        onOpen(v.id)
      }}
      className="group pressable flex w-[248px] shrink-0 snap-start flex-col items-start text-left sm:w-[272px]"
    >
      <VideoThumb v={v} radiusClass="rounded-2xl" loading={eager ? 'eager' : 'lazy'} small />
      <span className="mt-2.5 line-clamp-2 block w-full text-sm font-semibold leading-snug text-[#F7F8F8] group-hover:text-white">
        {v.title}
      </span>
      <span className="mt-1 block w-full truncate text-xs text-[#8A8F98]">
        {[v.channel_name, statsLine(v)].filter(Boolean).join(' · ')}
      </span>
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  Grid Video Card (Discover & Channel)                                      */
/* -------------------------------------------------------------------------- */

async function copyVideoLink(id: string) {
  const url = `https://www.youtube.com/watch?v=${id}`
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
  toast.success('Link copied to clipboard')
}

export function VideoCard({
  v,
  onOpen,
  onChannel,
  subscribed,
  onToggleSub,
  thumbLoading = 'lazy',
  channelCard = false,
  saved,
  onToggleSave,
}: {
  v: VideoDto
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subscribed: boolean
  onToggleSub: (ch: SubChannel) => void
  thumbLoading?: 'eager' | 'lazy'
  channelCard?: boolean
  saved?: boolean
  onToggleSave?: (v: VideoDto) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)

  const menuItems: DropdownAction[] = [
    ...(onToggleSave
      ? [
          {
            label: saved ? 'Remove from Saved' : 'Save to Library',
            icon: saved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />,
            onSelect: () => onToggleSave(v),
          },
        ]
      : []),
    ...(!channelCard && v.channel_id
      ? [
          {
            label: 'Go to channel',
            icon: <User className="h-4 w-4" />,
            onSelect: () => onChannel(v.channel_id!),
          },
        ]
      : []),
    {
      label: 'Copy link',
      icon: <Share2 className="h-4 w-4" />,
      onSelect: () => void copyVideoLink(v.id),
    },
  ]

  return (
    <article className="feed-card group relative flex flex-col">
      <button
        type="button"
        onClick={() => {
          haptic('tick')
          onOpen(v.id)
        }}
        className="pressable block w-full text-left"
      >
        <VideoThumb v={v} radiusClass="rounded-2xl" loading={thumbLoading} />
      </button>

      <div className="mt-3 flex items-start gap-2">
        {!channelCard && (
          <button
            type="button"
            onClick={() => v.channel_id && onChannel(v.channel_id)}
            aria-label={v.channel_name ?? 'Channel'}
            className="mt-0.5 shrink-0"
          >
            <ChannelAvatar src={v.channel_avatar} name={v.channel_name} size={36} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              haptic('tick')
              onOpen(v.id)
            }}
            className="block w-full text-left"
          >
            <span className="line-clamp-2 text-[15px] font-semibold leading-snug text-[#F7F8F8] group-hover:text-white">
              {v.title}
            </span>
          </button>
          <div className="mt-1 flex items-center gap-2 text-xs text-[#8A8F98]">
            <span className="truncate">
              {channelCard
                ? statsLine(v)
                : [v.channel_name, statsLine(v)].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>

        <div className="relative flex shrink-0 items-center gap-1">
          {!channelCard && v.channel_id && (
            <SubscribePill
              subscribed={subscribed}
              onToggle={() =>
                onToggleSub({
                  id: v.channel_id!,
                  name: v.channel_name ?? v.channel_id!,
                  avatar: v.channel_avatar ?? null,
                  handle: null,
                })
              }
            />
          )}
          <button
            type="button"
            onClick={() => {
              haptic('tick')
              setMenuOpen((o) => !o)
            }}
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid="card-menu-btn"
            className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/[0.08] hover:text-white"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          <GlassDropdownMenu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            items={menuItems}
            testId="card-menu"
          />
        </div>
      </div>
    </article>
  )
}

/* -------------------------------------------------------------------------- */
/*  Compact Video Row (Search, Up Next, Library)                              */
/* -------------------------------------------------------------------------- */

export function VideoRow({
  v,
  onOpen,
  onChannel,
  saved,
  onToggleSave,
  onRemoveFromHistory,
}: {
  v: VideoDto
  onOpen: (id: string) => void
  onChannel?: (id: string) => void
  saved?: boolean
  onToggleSave?: (v: VideoDto) => void
  onRemoveFromHistory?: (v: VideoDto) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const stats = statsLine(v)

  const menuItems: DropdownAction[] = [
    ...(onToggleSave
      ? [
          {
            label: saved ? 'Remove from Saved' : 'Save to Library',
            icon: saved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />,
            onSelect: () => onToggleSave(v),
          },
        ]
      : []),
    ...(onChannel && v.channel_id
      ? [
          {
            label: 'Go to channel',
            icon: <User className="h-4 w-4" />,
            onSelect: () => onChannel(v.channel_id!),
          },
        ]
      : []),
    {
      label: 'Copy link',
      icon: <Share2 className="h-4 w-4" />,
      onSelect: () => void copyVideoLink(v.id),
    },
    ...(onRemoveFromHistory
      ? [
          {
            label: 'Remove from history',
            icon: <Trash2 className="h-4 w-4" />,
            danger: true,
            onSelect: () => onRemoveFromHistory(v),
          },
        ]
      : []),
  ]

  return (
    <div className="feed-row group relative flex w-full items-start gap-3.5 rounded-2xl p-2 transition-colors hover:bg-white/[0.04]">
      <button
        type="button"
        onClick={() => {
          haptic('tick')
          onOpen(v.id)
        }}
        className="pressable flex min-w-0 flex-1 items-start gap-3.5 text-left"
      >
        <span className="w-[136px] shrink-0 sm:w-[168px]">
          <VideoThumb v={v} radiusClass="rounded-xl" loading="lazy" small />
        </span>
        <span className="min-w-0 flex-1 pt-0.5">
          <span className="line-clamp-2 text-sm font-semibold leading-snug text-[#F7F8F8] group-hover:text-white sm:text-[15px]">
            {v.title}
          </span>
          {v.channel_name && (
            <span className="mt-1.5 block truncate text-xs text-[#8A8F98]">
              {v.channel_name}
            </span>
          )}
          {stats && <span className="mt-0.5 block text-xs text-[#6B7280]">{stats}</span>}
        </span>
      </button>

      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => {
            haptic('tick')
            setMenuOpen((o) => !o)
          }}
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="row-menu-btn"
          className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/[0.08] hover:text-white"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
        <GlassDropdownMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          items={menuItems}
          testId="row-menu"
        />
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Error & Skeletons                                                         */
/* -------------------------------------------------------------------------- */

export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="liquid-glass rounded-2xl border border-rose-500/20 p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-400">
          <AlertTriangle className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white">Something went wrong</p>
          <p className="mt-1 break-words text-xs leading-relaxed text-[#8A8F98]">{msg}</p>
          {onRetry && (
            <GlassButton variant="tinted" size="sm" onClick={onRetry} className="mt-3">
              Try again
            </GlassButton>
          )}
        </div>
      </div>
    </div>
  )
}

export function HomeSkeleton() {
  return (
    <div role="status" aria-label="Loading home feed" className="space-y-10">
      <div className="skeleton aspect-[4/3] w-full rounded-[26px] sm:aspect-[16/7] sm:min-h-[320px]" />
      <div>
        <div className="skeleton mb-4 h-5 w-28 rounded-full" />
        <div className="flex gap-4 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="w-[248px] shrink-0 space-y-2.5 sm:w-[272px]">
              <div className="skeleton aspect-video w-full rounded-2xl" />
              <div className="skeleton h-4 w-4/5 rounded-full" />
              <div className="skeleton h-3 w-3/5 rounded-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="space-y-3">
            <div className="skeleton aspect-video w-full rounded-2xl" />
            <div className="flex gap-3">
              <div className="skeleton h-9 w-9 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-full rounded-full" />
                <div className="skeleton h-3 w-2/3 rounded-full" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function RowListSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading list" className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-start gap-3.5 p-2">
          <div className="skeleton aspect-video w-[136px] shrink-0 rounded-xl sm:w-[168px]" />
          <div className="flex-1 space-y-2 pt-1">
            <div className="skeleton h-4 w-4/5 rounded-full" />
            <div className="skeleton h-3 w-1/2 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}
