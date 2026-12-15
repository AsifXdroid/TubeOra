import React from 'react'
import { RefreshCw } from 'lucide-react'
import type { HomeDto, VideoDto } from '../api/youtube'
import type { LibraryState, SubChannel } from '../types/tubeora'
import { GlassButton } from '../components/ui/GlassPrimitives'
import {
  ErrorBox,
  HeroShowcase,
  HomeSkeleton,
  ShelfCard,
  VideoCard,
  VideoRow,
  RowListSkeleton,
} from '../components/VideoCards'

export function HomeView({
  home,
  homeErr,
  onRetryHome,
  onRefreshHome,
  homeLoadingMore,
  homeMoreErr,
  onLoadMore,
  sentinelRef,
  onOpen,
  onChannel,
  subs,
  onToggleSub,
  library,
  onToggleSave,
}: {
  home: HomeDto | null
  homeErr: string | null
  onRetryHome: () => void
  onRefreshHome: () => void
  homeLoadingMore: boolean
  homeMoreErr: string | null
  onLoadMore: () => void
  sentinelRef: React.RefObject<HTMLDivElement>
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  subs: Record<string, SubChannel>
  onToggleSub: (ch: SubChannel) => void
  library: LibraryState
  onToggleSave: (v: VideoDto) => void
}) {
  if (homeErr) {
    return (
      <div className="mx-auto max-w-2xl pt-4">
        <ErrorBox msg={homeErr} onRetry={onRetryHome} />
      </div>
    )
  }

  if (!home) {
    return (
      <div className="mx-auto max-w-6xl">
        <HomeSkeleton />
      </div>
    )
  }

  const featured = home.videos[0]
  const shelf = home.videos.slice(1, 9)
  const discover = home.videos.slice(9, 15)
  const more = home.videos.slice(15)

  return (
    <div className="page-enter mx-auto max-w-6xl space-y-10">
      {featured && (
        <HeroShowcase
          v={featured}
          onOpen={onOpen}
          subscribed={!!featured.channel_id && featured.channel_id in subs}
          onToggleSub={onToggleSub}
        />
      )}

      {shelf.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-white">Top picks</h2>
            <GlassButton variant="tinted" size="sm" onClick={onRefreshHome} aria-label="Refresh feed">
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </GlassButton>
          </div>
          <div className="scroll-row -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
            {shelf.map((v, i) => (
              <ShelfCard key={v.id} v={v} onOpen={onOpen} eager={i < 2} />
            ))}
          </div>
        </section>
      )}

      {discover.length > 0 && (
        <section id="home-discover" className="space-y-5">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold tracking-tight text-white">Discover</h2>
            <span className="h-px flex-1 bg-white/[0.08]" />
          </div>
          <div className="grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {discover.map((v, i) => (
              <VideoCard
                key={v.id}
                v={v}
                onOpen={onOpen}
                onChannel={onChannel}
                subscribed={!!v.channel_id && v.channel_id in subs}
                onToggleSub={onToggleSub}
                thumbLoading={i < 3 ? 'eager' : 'lazy'}
                saved={library.favorites.some((x) => x.id === v.id)}
                onToggleSave={onToggleSave}
              />
            ))}
          </div>
        </section>
      )}

      {more.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold tracking-tight text-white">More to explore</h2>
            <span className="h-px flex-1 bg-white/[0.08]" />
          </div>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {more.map((v) => (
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
        </section>
      )}

      <div ref={sentinelRef} data-testid="home-tail" className="pt-2">
        {homeLoadingMore && <RowListSkeleton count={3} />}
        {homeMoreErr && !homeLoadingMore && (
          <div className="liquid-glass rounded-2xl p-4 text-center">
            <p className="text-xs text-[#8A8F98]">
              More videos could not load. Check your connection and try again.
            </p>
            <GlassButton variant="tinted" size="sm" onClick={onLoadMore} className="mt-3">
              Try again
            </GlassButton>
          </div>
        )}
        {!home.next_page && !homeLoadingMore && !homeMoreErr && home.videos.length > 15 && (
          <p className="py-6 text-center text-xs text-[#8A8F98]">You are all caught up</p>
        )}
      </div>
    </div>
  )
}
