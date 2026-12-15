import { useState } from 'react'
import { Bookmark, History, Trash2, Users } from 'lucide-react'
import type { VideoDto } from '../api/youtube'
import { haptic } from '../haptics'
import type { LibraryState, SubChannel } from '../types/tubeora'
import { GlassButton, GlassTabs } from '../components/ui/GlassPrimitives'
import { ChannelAvatar, SubscribePill, VideoRow } from '../components/VideoCards'

export function LibraryView({
  library,
  subs,
  onToggleSub,
  onOpen,
  onChannel,
  onToggleSave,
  onRemoveFromHistory,
  onClearHistory,
}: {
  library: LibraryState
  subs: Record<string, SubChannel>
  onToggleSub: (ch: SubChannel) => void
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  onToggleSave: (v: VideoDto) => void
  onRemoveFromHistory: (v: VideoDto) => void
  onClearHistory: () => void
}) {
  const [tab, setTab] = useState<'history' | 'saved' | 'subs'>('history')
  const [confirmClear, setConfirmClear] = useState(false)
  const subList = Object.values(subs)

  return (
    <div className="page-enter mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Library</h1>
          <p className="mt-0.5 text-sm text-[#8A8F98]">
            Watch history, saved videos, and subscribed channels.
          </p>
        </div>

        <GlassTabs
          aria-label="Library sections"
          value={tab}
          onValueChange={setTab}
          options={[
            {
              value: 'history',
              label: `History (${library.history.length})`,
              icon: <History className="h-4 w-4" />,
            },
            {
              value: 'saved',
              label: `Saved (${library.favorites.length})`,
              icon: <Bookmark className="h-4 w-4" />,
            },
            {
              value: 'subs',
              label: `Channels (${subList.length})`,
              icon: <Users className="h-4 w-4" />,
            },
          ]}
        />
      </header>

      {tab === 'history' && (
        <section className="space-y-4">
          {library.history.length > 0 && (
            <div className="flex justify-end">
              <GlassButton
                data-testid="clear-history"
                variant={confirmClear ? 'primary' : 'tinted'}
                size="sm"
                onClick={() => {
                  haptic('click')
                  if (confirmClear) {
                    onClearHistory()
                    setConfirmClear(false)
                  } else {
                    setConfirmClear(true)
                    window.setTimeout(() => setConfirmClear(false), 3000)
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmClear ? 'Tap again to clear' : 'Clear history'}
              </GlassButton>
            </div>
          )}

          {library.history.length ? (
            <div className="space-y-1">
              {library.history.map((v) => (
                <VideoRow
                  key={v.id}
                  v={v}
                  onOpen={onOpen}
                  onChannel={onChannel}
                  saved={library.favorites.some((x) => x.id === v.id)}
                  onToggleSave={onToggleSave}
                  onRemoveFromHistory={onRemoveFromHistory}
                />
              ))}
            </div>
          ) : (
            <div className="liquid-glass rounded-2xl p-10 text-center">
              <History className="mx-auto h-8 w-8 text-[#8A8F98]" />
              <p className="mt-3 text-sm font-medium text-white">No watch history yet</p>
              <p className="mt-1 text-xs text-[#8A8F98]">
                Videos you watch will appear here, stored only on this device.
              </p>
            </div>
          )}
        </section>
      )}

      {tab === 'saved' && (
        <section>
          {library.favorites.length ? (
            <div className="space-y-1">
              {library.favorites.map((v) => (
                <VideoRow
                  key={v.id}
                  v={v}
                  onOpen={onOpen}
                  onChannel={onChannel}
                  saved
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          ) : (
            <div className="liquid-glass rounded-2xl p-10 text-center">
              <Bookmark className="mx-auto h-8 w-8 text-[#8A8F98]" />
              <p className="mt-3 text-sm font-medium text-white">No saved videos</p>
              <p className="mt-1 text-xs text-[#8A8F98]">
                Tap Save on any video or use its menu to keep it here.
              </p>
            </div>
          )}
        </section>
      )}

      {tab === 'subs' && (
        <section>
          {subList.length ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {subList.map((ch) => (
                <div
                  key={ch.id}
                  className="liquid-glass flex items-center justify-between gap-3 rounded-2xl p-3.5"
                >
                  <button
                    type="button"
                    onClick={() => onChannel(ch.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <ChannelAvatar src={ch.avatar} name={ch.name} size={44} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-white">
                        {ch.name}
                      </span>
                      {ch.handle && (
                        <span className="block truncate text-xs text-[#8A8F98]">
                          {ch.handle}
                        </span>
                      )}
                    </span>
                  </button>
                  <SubscribePill subscribed onToggle={() => onToggleSub(ch)} />
                </div>
              ))}
            </div>
          ) : (
            <div className="liquid-glass rounded-2xl p-10 text-center">
              <Users className="mx-auto h-8 w-8 text-[#8A8F98]" />
              <p className="mt-3 text-sm font-medium text-white">No subscriptions yet</p>
              <p className="mt-1 text-xs text-[#8A8F98]">
                Tap Subscribe on any channel or video to follow it here.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
