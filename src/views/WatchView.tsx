import React, { useEffect, useState } from 'react'
import { Bookmark, BookmarkCheck, Check, ChevronDown, Share2, ThumbsUp } from 'lucide-react'
import type { VideoDetailsDto, VideoDto } from '../api/youtube'
import { fmtCount, fmtViews, type LibraryState, type SubChannel } from '../types/tubeora'
import { GlassButton, ProminentBackButton } from '../components/ui/GlassPrimitives'
import {
  ChannelAvatar,
  ErrorBox,
  RowListSkeleton,
  SubscribePill,
  VideoRow,
} from '../components/VideoCards'

export function WatchView({
  active = true,
  id,
  dtoThumbnail,
  playerSlot,
  details,
  watchErr,
  onRetry,
  onBack,
  onOpen,
  onChannel,
  subs,
  onToggleSub,
  isLiked,
  onToggleLike,
  isFav,
  onToggleFav,
  shareCopied,
  onShare,
  library,
  onToggleSave,
}: {
  active?: boolean
  id: string
  dtoThumbnail: string | null
  playerSlot: React.ReactNode
  details: VideoDetailsDto | null
  watchErr: string | null
  onRetry: () => void
  onBack: () => void
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subs: Record<string, SubChannel>
  onToggleSub: (ch: SubChannel) => void
  isLiked: boolean
  onToggleLike: () => void
  isFav: boolean
  onToggleFav: () => void
  shareCopied: boolean
  onShare: () => void
  library: LibraryState
  onToggleSave: (v: VideoDto) => void
}) {
  const [descOpen, setDescOpen] = useState(false)
  useEffect(() => {
    setDescOpen(false)
  }, [id])
  const backdropUrl =
    dtoThumbnail || (!id.startsWith('sample') ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null)

  return (
    <div className={active ? 'page-enter relative mx-auto max-w-6xl' : 'pointer-events-none'}>
      {/* Playora-style full-viewport atmospheric blurred backdrop (ONLY when Watch is active!) */}
      {active && backdropUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        >
          <img
            src={backdropUrl}
            alt=""
            className="h-full w-full scale-110 object-cover object-center opacity-25 blur-2xl saturate-150"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#08090A]/60 via-[#08090A]/75 to-[#08090A]" />
        </div>
      )}

      <div className={active ? 'relative z-10 space-y-6' : ''}>
        {active && (
          <div className="flex items-center justify-between gap-3">
            <ProminentBackButton onBack={onBack} />
            <div className="flex items-center gap-2">
              <GlassButton
                variant="tinted"
                size="md"
                onClick={onToggleFav}
                aria-label={isFav ? 'Remove from saved' : 'Save video'}
                className="px-3.5"
              >
                {isFav ? (
                  <BookmarkCheck className="h-4 w-4 text-[#FF3B30]" />
                ) : (
                  <Bookmark className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">{isFav ? 'Saved' : 'Save'}</span>
              </GlassButton>
              <GlassButton
                variant="tinted"
                size="md"
                onClick={onShare}
                aria-label="Share video"
                className="px-3.5"
              >
                {shareCopied ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Share2 className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">{shareCopied ? 'Copied' : 'Share'}</span>
              </GlassButton>
            </div>
          </div>
        )}

        <div className={active ? 'grid grid-cols-1 gap-8 lg:grid-cols-[1fr_360px] lg:items-start' : ''}>
          {/* Primary Column: Player + Metadata */}
          <div className={active ? 'min-w-0 space-y-5' : ''}>
            {playerSlot}

            {active && (
              watchErr ? (
                <ErrorBox msg={watchErr} onRetry={onRetry} />
              ) : !details ? (
                <div className="space-y-4">
                  <div className="skeleton h-7 w-4/5 rounded-full" />
                  <div className="skeleton h-4 w-1/3 rounded-full" />
                  <div className="skeleton h-16 w-full rounded-2xl" />
                </div>
              ) : (
                <>
                  <div>
                    <h1
                      data-video-title={details.title}
                      className="text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl"
                    >
                      {details.title}
                    </h1>
                    <p className="mt-1.5 text-xs tabular-nums text-[#8A8F98] sm:text-sm">
                      {[fmtViews(details.view_count), details.published_text]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  {/* Channel & Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onChannel(details.channel_id)}
                        className="flex min-w-0 items-center gap-3 text-left"
                      >
                        <ChannelAvatar
                          src={details.channel_avatar}
                          name={details.channel_name}
                          size={42}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-white">
                            {details.channel_name}
                          </span>
                          {details.subscriber_count != null && (
                            <span className="block text-xs text-[#8A8F98]">
                              {fmtCount(details.subscriber_count)} subscribers
                            </span>
                          )}
                        </span>
                      </button>
                      <SubscribePill
                        size="md"
                        subscribed={details.channel_id in subs}
                        onToggle={() =>
                          onToggleSub({
                            id: details.channel_id,
                            name: details.channel_name,
                            avatar: details.channel_avatar ?? null,
                            handle: null,
                          })
                        }
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <GlassButton
                        data-testid="like-btn"
                        variant={isLiked ? 'primary' : 'tinted'}
                        size="md"
                        aria-pressed={isLiked}
                        onClick={onToggleLike}
                      >
                        <ThumbsUp className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`} />
                        <span className="tabular-nums">
                          {details.like_count != null
                            ? fmtCount(details.like_count + (isLiked ? 1 : 0))
                            : 'Like'}
                        </span>
                      </GlassButton>
                      <GlassButton
                        data-testid="save-btn"
                        variant="tinted"
                        size="md"
                        onClick={onToggleFav}
                      >
                        {isFav ? (
                          <BookmarkCheck className="h-4 w-4 text-[#FF3B30]" />
                        ) : (
                          <Bookmark className="h-4 w-4" />
                        )}
                        {isFav ? 'Saved' : 'Save'}
                      </GlassButton>
                      <GlassButton
                        data-testid="share-btn"
                        variant="tinted"
                        size="md"
                        onClick={onShare}
                      >
                        {shareCopied ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Share2 className="h-4 w-4" />
                        )}
                        {shareCopied ? 'Link copied' : 'Share'}
                      </GlassButton>
                    </div>
                  </div>

                  {/* Description Glass Card */}
                  {details.description && (
                    <div className="liquid-glass rounded-2xl p-4 sm:p-5">
                      <p
                        className={`whitespace-pre-wrap text-sm leading-relaxed text-neutral-300 ${
                          descOpen ? '' : 'line-clamp-3'
                        }`}
                      >
                        {details.description}
                      </p>
                      <button
                        type="button"
                        onClick={() => setDescOpen((o) => !o)}
                        className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-white hover:underline"
                      >
                        {descOpen ? 'Show less' : 'Show more'}
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            descOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  )}
                </>
              )
            )}
          </div>

          {/* Secondary Column: Up Next */}
          {active && (
            <aside className="min-w-0 space-y-3">
              <div className="flex items-center gap-3">
                <h2 className="text-base font-semibold tracking-tight text-white">Up next</h2>
                <span className="h-px flex-1 bg-white/[0.08]" />
              </div>
              {!details && !watchErr ? (
                <RowListSkeleton count={5} />
              ) : details ? (
                <div className="space-y-1">
                  {details.recommended.slice(0, 12).map((v) => (
                    <VideoRow
                      key={v.id}
                      v={v}
                      onOpen={onOpen}
                      onChannel={onChannel}
                      saved={library.favorites.some((x) => x.id === v.id)}
                      onToggleSave={onToggleSave}
                    />
                  ))}
                </div>
              ) : null}
            </aside>
          )}
        </div>
      </div>
    </div>
  )
}
