import { History, Loader2, Search, X } from 'lucide-react'
import type { SearchDto, SearchFilterId, VideoDto } from '../api/youtube'
import { haptic, tick } from '../haptics'
import type { LibraryState } from '../types/tubeora'
import { GlassButton } from '../components/ui/GlassPrimitives'
import { ChannelAvatar, ErrorBox, RowListSkeleton, VideoRow } from '../components/VideoCards'

const SEARCH_FILTERS: [SearchFilterId, string][] = [
  ['all', 'All'],
  ['videos', 'Videos'],
  ['channels', 'Channels'],
  ['newest', 'Newest'],
  ['views', 'Most viewed'],
  ['today', 'Today'],
  ['short', 'Short'],
  ['long', 'Long'],
  ['live', 'Live'],
]

export function SearchView({
  mode,
  query,
  onQueryChange,
  onSubmit,
  suggestions,
  results,
  searchErr,
  loadingMore,
  onLoadMore,
  searchFilter,
  onFilterChange,
  onOpen,
  onChannel,
  library,
  onToggleSave,
}: {
  mode: 'suggest' | 'results'
  query: string
  onQueryChange: (q: string) => void
  onSubmit: (q: string) => void
  suggestions: string[]
  results: SearchDto | null
  searchErr: string | null
  loadingMore: boolean
  onLoadMore: () => void
  searchFilter: SearchFilterId
  onFilterChange: (f: SearchFilterId) => void
  onOpen: (id: string) => void
  onChannel: (id: string) => void
  library: LibraryState
  onToggleSave: (v: VideoDto) => void
}) {
  return (
    <div className="page-enter mx-auto max-w-4xl space-y-6">
      {/* Playora Liquid Glass Search Bar */}
      <div className="liquid-glass-pill flex items-center gap-2 rounded-full p-1.5 pl-4">
        <Search className="h-4 w-4 shrink-0 text-[#8A8F98]" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onSubmit(query)}
          placeholder="Search videos, channels, topics…"
          aria-label="Search query"
          data-testid="search-results-input"
          autoFocus={mode === 'suggest'}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-white placeholder:text-[#8A8F98] focus:outline-none sm:text-base"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            aria-label="Clear"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            haptic('click')
            onSubmit(query)
          }}
          aria-label="Search"
          className="pressable flex h-10 items-center justify-center rounded-full bg-[#FF3B30] px-5 text-sm font-semibold text-white shadow-[0_8px_22px_rgba(255,59,48,0.4)] hover:bg-[#ff5147]"
        >
          Search
        </button>
      </div>

      {mode === 'suggest' ? (
        <div className="space-y-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#8A8F98]">
              Popular topics
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {['music', 'gaming', 'technology', 'podcasts', 'live', 'trailers'].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    haptic('tick')
                    onSubmit(query.trim() ? `${query.trim()} ${chip}` : chip)
                  }}
                  className="pressable liquid-glass-pill rounded-full px-4 py-2 text-xs font-medium text-neutral-200 hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#8A8F98]">
              Suggestions
            </p>
            {suggestions.length > 0 ? (
              <div className="mt-2 divide-y divide-white/[0.06]">
                {suggestions.map((s) => {
                  const q = query.trim().toLowerCase()
                  const bold = q && s.toLowerCase().startsWith(q) ? s.slice(0, q.length) : ''
                  const rest = bold ? s.slice(q.length) : s
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        tick()
                        onSubmit(s)
                      }}
                      className="pressable flex w-full items-center gap-3.5 py-3.5 text-left hover:bg-white/[0.03] px-2 rounded-xl"
                    >
                      <History className="h-4 w-4 shrink-0 text-[#8A8F98]" />
                      <span className="min-w-0 flex-1 truncate text-sm text-neutral-300">
                        {bold && <span className="font-semibold text-white">{bold}</span>}
                        {rest}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-[#8A8F98]">
                {query.trim()
                  ? 'Press Enter or tap Search to see results.'
                  : 'Start typing to see search suggestions.'}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Filter Chips */}
          <div
            className="scroll-row flex gap-2 overflow-x-auto pb-1"
            role="group"
            aria-label="Search filters"
          >
            {SEARCH_FILTERS.map(([id, label]) => {
              const active = searchFilter === id
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`filter-${id}`}
                  aria-pressed={active}
                  onClick={() => {
                    haptic('tick')
                    onFilterChange(id)
                  }}
                  className={`pressable shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#FF3B30] text-white shadow-[0_6px_18px_rgba(255,59,48,0.35)]'
                      : 'border border-white/10 bg-white/[0.06] text-[#8A8F98] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>

          {results?.corrected_query && (
            <p className="text-xs text-[#8A8F98]">
              Showing results for “{results.corrected_query}”
            </p>
          )}

          {searchErr ? (
            <ErrorBox msg={searchErr} onRetry={() => onSubmit(query)} />
          ) : !results ? (
            <RowListSkeleton count={6} />
          ) : (
            <>
              {results.channels.length > 0 && (
                <div className="flex flex-wrap gap-2.5">
                  {results.channels.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onChannel(c.id)}
                      className="pressable liquid-glass-pill flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4"
                    >
                      <ChannelAvatar src={c.avatar} name={c.name} size={34} />
                      <span className="text-left">
                        <span className="block text-xs font-semibold text-white">{c.name}</span>
                        {c.handle && (
                          <span className="block text-[11px] text-[#8A8F98]">{c.handle}</span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {results.videos.length === 0 && results.channels.length === 0 ? (
                <div className="liquid-glass rounded-2xl p-10 text-center">
                  <p className="text-sm font-medium text-white">No results found</p>
                  <p className="mt-1 text-xs text-[#8A8F98]">
                    Try another filter or a different search query.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1">
                    {results.videos.map((v) => (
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
                  {results.next_page && (
                    <div className="flex justify-center pt-2">
                      <GlassButton
                        variant="tinted"
                        size="md"
                        disabled={loadingMore}
                        onClick={onLoadMore}
                      >
                        {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                        {loadingMore ? 'Loading more…' : 'Load more results'}
                      </GlassButton>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
