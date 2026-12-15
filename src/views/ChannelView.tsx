import { useEffect, useState } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import type { ChannelDto, VideoDto } from '../api/youtube'
import { fmtCount, type LibraryState, type SubChannel } from '../types/tubeora'
import { GlassButton, ProminentBackButton } from '../components/ui/GlassPrimitives'
import {
  ChannelAvatar,
  ErrorBox,
  SubscribePill,
  VideoCard,
} from '../components/VideoCards'

export function ChannelView({
  channel,
  channelErr,
  loadingMore,
  onLoadMore,
  onRetry,
  onBack,
  onOpen,
  onChannel,
  subs,
  onToggleSub,
  library,
  onToggleSave,
}: {
  channel: ChannelDto | null
  channelErr: string | null
  loadingMore: boolean
  onLoadMore: () => void
  onRetry: () => void
  onBack: () => void
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subs: Record<string, SubChannel>
  onToggleSub: (ch: SubChannel) => void
  library: LibraryState
  onToggleSave: (v: VideoDto) => void
}) {
  const [bannerBroken, setBannerBroken] = useState(false)
  const [descOpen, setDescOpen] = useState(false)

  useEffect(() => {
    setBannerBroken(false)
    setDescOpen(false)
  }, [channel?.id])

  return (
    <div className="page-enter mx-auto max-w-6xl space-y-6">
      <div>
        <ProminentBackButton onBack={onBack} />
      </div>

      {channelErr ? (
        <ErrorBox msg={channelErr} onRetry={onRetry} />
      ) : !channel ? (
        <div role="status" aria-label="Loading channel" className="space-y-6">
          <div className="skeleton aspect-[4/1] w-full rounded-[24px]" />
          <div className="flex items-center gap-4">
            <div className="skeleton h-16 w-16 rounded-full" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-6 w-48 rounded-full" />
              <div className="skeleton h-4 w-32 rounded-full" />
            </div>
          </div>
        </div>
      ) : (
        <>
          {channel.banner && !bannerBroken && (
            <div className="poster-specular-frame relative aspect-[4/1] w-full overflow-hidden rounded-[24px] bg-[#12141A]">
              <img
                decoding="async"
                src={channel.banner}
                alt=""
                loading="eager"
                onError={() => setBannerBroken(true)}
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="liquid-glass rounded-2xl p-5">
            <div className="flex flex-wrap items-center gap-4">
              <ChannelAvatar src={channel.avatar} name={channel.name} size={68} />
              <div className="min-w-0 flex-1">
                <h1 className="break-words text-xl font-bold tracking-tight text-white sm:text-2xl">
                  {channel.name}
                </h1>
                <p className="mt-1 text-xs text-[#8A8F98] sm:text-sm">
                  {[
                    channel.handle,
                    channel.subscriber_count != null
                      ? `${fmtCount(channel.subscriber_count)} subscribers`
                      : null,
                    channel.video_count != null
                      ? `${fmtCount(channel.video_count)} videos`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <SubscribePill
                size="md"
                subscribed={channel.id in subs}
                onToggle={() =>
                  onToggleSub({
                    id: channel.id,
                    name: channel.name,
                    avatar: channel.avatar ?? null,
                    handle: channel.handle ?? null,
                  })
                }
              />
            </div>

            {channel.description && (
              <div className="mt-4 border-t border-white/[0.08] pt-4">
                <p
                  className={`whitespace-pre-wrap text-sm leading-relaxed text-neutral-300 ${
                    descOpen ? '' : 'line-clamp-2'
                  }`}
                >
                  {channel.description}
                </p>
                <button
                  type="button"
                  onClick={() => setDescOpen((o) => !o)}
                  className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-white hover:underline"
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
          </div>

          <section className="space-y-4">
            <h2 className="text-lg font-semibold tracking-tight text-white">Videos</h2>
            <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {channel.videos.map((v) => (
                <VideoCard
                  key={v.id}
                  v={v}
                  onOpen={onOpen}
                  onChannel={onChannel}
                  subscribed={!!v.channel_id && v.channel_id in subs}
                  onToggleSub={onToggleSub}
                  thumbLoading="lazy"
                  channelCard
                  saved={library.favorites.some((x) => x.id === v.id)}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
            {channel.next_page && (
              <div className="flex justify-center pt-4">
                <GlassButton
                  variant="tinted"
                  size="md"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                  {loadingMore ? 'Loading more…' : 'Load more videos'}
                </GlassButton>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
