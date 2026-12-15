import React, { useCallback, useEffect, useState } from 'react'
import {
  ArrowLeft,
  Disc3,
  Heart,
  ListPlus,
  Loader2,
  Music2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  musicHome,
  musicRecommend,
  musicSearch,
  type MusicHomeDto,
  type SongDto,
} from '../api/youtube'
import { fmtDur, type SongAlbum } from '../types/tubeora'
import { GlassButton, GlassTabs, toast } from '../components/ui/GlassPrimitives'

type SongsSubTab = 'discover' | 'albums' | 'liked'

function songFallbackImg(id: string) {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
}

function handleSongImgError(id: string, img: HTMLImageElement) {
  const hq = songFallbackImg(id)
  const mq = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
  if (img.src !== hq && !img.dataset.fb) {
    img.dataset.fb = '1'
    img.src = hq
  } else if (img.src !== mq && img.dataset.fb === '1') {
    img.dataset.fb = '2'
    img.src = mq
  }
}

function SongArtwork({ song, size = 'md' }: { song: SongDto; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'h-12 w-12 rounded-xl' : 'h-14 w-14 rounded-xl'
  const src = song.thumbnail || songFallbackImg(song.id)
  return (
    <div className={`${dim} poster-specular-frame shrink-0 overflow-hidden bg-white/[0.06]`}>
      <img
        src={src}
        alt={song.title}
        loading="lazy"
        onError={(e) => handleSongImgError(song.id, e.currentTarget)}
        className="h-full w-full object-cover"
      />
    </div>
  )
}

function AlbumMosaic({ album }: { album: SongAlbum }) {
  const thumbs = album.songs
    .slice(0, 4)
    .map((s) => s.thumbnail || `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`)

  if (thumbs.length === 0) {
    return (
      <div className="flex aspect-square w-full items-center justify-center rounded-2xl bg-gradient-to-br from-white/[0.09] to-white/[0.02] text-[#8A8F98]">
        <Disc3 className="h-12 w-12 opacity-60" />
      </div>
    )
  }
  if (thumbs.length < 4) {
    return (
      <img
        src={thumbs[0]}
        alt={album.name}
        className="aspect-square w-full rounded-2xl object-cover"
      />
    )
  }
  return (
    <div className="grid aspect-square w-full grid-cols-2 grid-rows-2 overflow-hidden rounded-2xl">
      {thumbs.map((url, i) => (
        <img key={i} src={url} alt="" className="h-full w-full object-cover" />
      ))}
    </div>
  )
}

function SongListRow({
  song,
  playing,
  liked,
  onPlay,
  onToggleLike,
  onAddToAlbum,
  onRemove,
}: {
  song: SongDto
  playing: boolean
  liked: boolean
  onPlay: () => void
  onToggleLike: () => void
  onAddToAlbum: () => void
  onRemove?: () => void
}) {
  return (
    <div
      className={`group flex items-center gap-3 rounded-2xl border px-3 py-2.5 transition ${
        playing
          ? 'border-[#FF3B30]/45 bg-[#FF3B30]/10'
          : 'border-white/[0.06] bg-white/[0.025] hover:border-white/[0.14] hover:bg-white/[0.05]'
      }`}
    >
      <button type="button" onClick={onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <div className="relative">
          <SongArtwork song={song} size="sm" />
          <span
            className={`absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 transition ${
              playing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className={`truncate text-sm font-semibold ${playing ? 'text-[#FF3B30]' : 'text-white'}`}>
            {song.title}
          </p>
          <p className="truncate text-xs text-[#9EA4B0]">
            {song.artist}
            {song.album ? ` · ${song.album}` : ''}
          </p>
        </div>
      </button>

      <span className="hidden text-xs tabular-nums text-[#8A8F98] sm:inline">
        {fmtDur(song.duration_secs)}
      </span>

      <button
        type="button"
        onClick={onToggleLike}
        aria-label={liked ? 'Unlike song' : 'Like song'}
        className={`pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
          liked ? 'text-[#FF3B30]' : 'text-[#8A8F98] hover:bg-white/10 hover:text-white'
        }`}
      >
        <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
      </button>

      <button
        type="button"
        onClick={onAddToAlbum}
        aria-label="Add to album"
        title="Add to album"
        className="pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/10 hover:text-white"
      >
        <ListPlus className="h-4 w-4" />
      </button>

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove from album"
          title="Remove from album"
          className="pressable flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8A8F98] hover:bg-rose-500/20 hover:text-rose-300"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

export function SongsView({
  currentSongId,
  tasteSeeds,
  likedSongs,
  albums,
  onPlaySongs,
  onToggleLike,
  onCreateAlbum,
  onRenameAlbum,
  onDeleteAlbum,
  onAddSongToAlbum,
  onRemoveSongFromAlbum,
  onOpenAlbumPicker,
}: {
  currentSongId: string | null
  tasteSeeds: string[]
  likedSongs: SongDto[]
  albums: SongAlbum[]
  onPlaySongs: (songs: SongDto[], startIndex?: number) => void
  onToggleLike: (song: SongDto) => void
  onCreateAlbum: (name: string) => SongAlbum
  onRenameAlbum: (albumId: string, name: string) => void
  onDeleteAlbum: (albumId: string) => void
  onAddSongToAlbum: (albumId: string, song: SongDto) => void
  onRemoveSongFromAlbum: (albumId: string, songId: string) => void
  onOpenAlbumPicker: (song: SongDto) => void
}) {
  const [subTab, setSubTab] = useState<SongsSubTab>('discover')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchSongs, setSearchSongs] = useState<SongDto[] | null>(null)
  const [feed, setFeed] = useState<MusicHomeDto | null>(null)
  const [recs, setRecs] = useState<SongDto[]>([])
  const [recsLoading, setRecsLoading] = useState(false)
  const [openAlbumId, setOpenAlbumId] = useState<string | null>(null)
  const [newAlbumName, setNewAlbumName] = useState('')
  const [creatingAlbum, setCreatingAlbum] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')

  const likedIds = new Set(likedSongs.map((s) => s.id))
  const seedsKey = tasteSeeds.join(',')

  const refreshFeed = useCallback(() => {
    const seeds = seedsKey ? seedsKey.split(',') : []
    musicHome(seeds)
      .then(setFeed)
      .catch(() => {})
  }, [seedsKey])

  const refreshRecommendations = useCallback(() => {
    const seeds = seedsKey ? seedsKey.split(',') : []
    setRecsLoading(true)
    musicRecommend(seeds)
      .then(setRecs)
      .catch(() => {})
      .finally(() => setRecsLoading(false))
  }, [seedsKey])

  useEffect(() => {
    if (!feed) refreshFeed()
  }, [feed, refreshFeed])

  useEffect(() => {
    refreshRecommendations()
  }, [refreshRecommendations])

  const submitSongSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = query.trim()
    if (!clean) {
      setSearchSongs(null)
      return
    }
    setSearching(true)
    setSubTab('discover')
    musicSearch(clean)
      .then(setSearchSongs)
      .catch(() => setSearchSongs([]))
      .finally(() => setSearching(false))
  }

  const activeAlbum = openAlbumId ? albums.find((a) => a.id === openAlbumId) ?? null : null

  return (
    <div className="page-enter mx-auto max-w-6xl space-y-6">
      {/* Header & Songs-Only Search */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FF3B30]/20 text-[#FF3B30]">
              <Music2 className="h-4 w-4" />
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-white">Songs</h1>
          </div>
          <p className="mt-1 text-xs text-[#9EA4B0]">
            Songs-only catalog · custom albums · auto-recommendations from your likes
          </p>
        </div>

        <GlassTabs
          aria-label="Songs sections"
          value={subTab}
          onValueChange={(v) => {
            setSubTab(v)
            if (v !== 'albums') setOpenAlbumId(null)
          }}
          options={[
            { value: 'discover', label: 'Discover', icon: <Sparkles className="h-3.5 w-3.5" /> },
            {
              value: 'albums',
              label: `Albums${albums.length ? ` (${albums.length})` : ''}`,
              icon: <Disc3 className="h-3.5 w-3.5" />,
            },
            {
              value: 'liked',
              label: `Liked${likedSongs.length ? ` (${likedSongs.length})` : ''}`,
              icon: <Heart className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      {/* Songs-Only Search Bar */}
      <form onSubmit={submitSongSearch} className="relative flex items-center gap-2">
        <div className="liquid-glass-pill flex flex-1 items-center gap-2.5 rounded-full px-4 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#8A8F98]" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!e.target.value.trim()) setSearchSongs(null)
            }}
            placeholder="Search songs only (tracks, artists, Bollywood, lofi)…"
            className="w-full bg-transparent text-sm text-white placeholder-[#7C828D] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setSearchSongs(null)
              }}
              className="text-[#8A8F98] hover:text-white"
              aria-label="Clear song search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <GlassButton type="submit" variant="primary" size="md" disabled={searching}>
          {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Search'}
        </GlassButton>
      </form>

      {/* DISCOVER TAB */}
      {subTab === 'discover' && (
        <div className="space-y-8">
          {searchSongs !== null && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">
                  Songs for “{query}” ({searchSongs.length})
                </h2>
                {searchSongs.length > 0 && (
                  <GlassButton
                    variant="tinted"
                    size="sm"
                    onClick={() => onPlaySongs(searchSongs, 0)}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play All
                  </GlassButton>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {searchSongs.map((s, idx) => (
                  <SongListRow
                    key={s.id}
                    song={s}
                    playing={currentSongId === s.id}
                    liked={likedIds.has(s.id)}
                    onPlay={() => onPlaySongs(searchSongs, idx)}
                    onToggleLike={() => onToggleLike(s)}
                    onAddToAlbum={() => onOpenAlbumPicker(s)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Auto-Recommend Hero Mix based on what you like */}
          <section className="liquid-glass rounded-3xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#FF3B30]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Made For You
                </div>
                <h2 className="mt-1 text-xl font-bold text-white">
                  {likedSongs.length > 0
                    ? `Recommended from your ${likedSongs.length} liked ${likedSongs.length === 1 ? 'song' : 'songs'}`
                    : albums.some((a) => a.songs.length > 0)
                      ? 'Recommended from your albums'
                      : 'Fresh Mix · Like songs to personalize'}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <GlassButton
                  variant="tinted"
                  size="sm"
                  onClick={refreshRecommendations}
                  disabled={recsLoading}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${recsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </GlassButton>
                {recs.length > 0 && (
                  <GlassButton
                    variant="primary"
                    size="sm"
                    onClick={() => onPlaySongs(recs, 0)}
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play Mix
                  </GlassButton>
                )}
              </div>
            </div>

            {recsLoading && recs.length === 0 ? (
              <div className="mt-4 flex items-center gap-2 text-sm text-[#9EA4B0]">
                <Loader2 className="h-4 w-4 animate-spin" />
                Building personalized song recommendations…
              </div>
            ) : (
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {recs.slice(0, 8).map((s, idx) => (
                  <SongListRow
                    key={s.id}
                    song={s}
                    playing={currentSongId === s.id}
                    liked={likedIds.has(s.id)}
                    onPlay={() => onPlaySongs(recs, idx)}
                    onToggleLike={() => onToggleLike(s)}
                    onAddToAlbum={() => onOpenAlbumPicker(s)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Feed Sections */}
          {!feed ? (
            <div className="flex items-center gap-2 text-sm text-[#9EA4B0]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading songs…
            </div>
          ) : (
            feed.sections.map((sec) => (
              <section key={sec.title} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold text-white">{sec.title}</h2>
                  <button
                    type="button"
                    onClick={() => onPlaySongs(sec.songs, 0)}
                    className="text-xs font-medium text-[#9EA4B0] hover:text-white"
                  >
                    Play section
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {sec.songs.slice(0, 9).map((s, idx) => (
                    <SongListRow
                      key={s.id}
                      song={s}
                      playing={currentSongId === s.id}
                      liked={likedIds.has(s.id)}
                      onPlay={() => onPlaySongs(sec.songs, idx)}
                      onToggleLike={() => onToggleLike(s)}
                      onAddToAlbum={() => onOpenAlbumPicker(s)}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      )}

      {/* ALBUMS TAB */}
      {subTab === 'albums' && (
        <div className="space-y-6">
          {activeAlbum ? (
            <div className="space-y-6">
              <div className="liquid-glass flex flex-col gap-5 rounded-3xl p-5 sm:flex-row sm:items-end">
                <div className="w-40 shrink-0 sm:w-48">
                  <AlbumMosaic album={activeAlbum} />
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <button
                    type="button"
                    onClick={() => setOpenAlbumId(null)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9EA4B0] hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    All Albums
                  </button>
                  {renamingId === activeAlbum.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (renameText.trim()) onRenameAlbum(activeAlbum.id, renameText.trim())
                        setRenamingId(null)
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        autoFocus
                        className="rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-lg font-bold text-white focus:outline-none"
                      />
                      <GlassButton type="submit" variant="primary" size="sm">
                        Save
                      </GlassButton>
                    </form>
                  ) : (
                    <h2 className="text-2xl font-bold text-white">{activeAlbum.name}</h2>
                  )}
                  <p className="text-xs text-[#9EA4B0]">
                    {activeAlbum.songs.length} {activeAlbum.songs.length === 1 ? 'song' : 'songs'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <GlassButton
                      variant="primary"
                      size="sm"
                      disabled={activeAlbum.songs.length === 0}
                      onClick={() => onPlaySongs(activeAlbum.songs, 0)}
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Play Album
                    </GlassButton>
                    <GlassButton
                      variant="tinted"
                      size="sm"
                      disabled={activeAlbum.songs.length < 2}
                      onClick={() => {
                        const shuffled = activeAlbum.songs.slice().sort(() => Math.random() - 0.5)
                        onPlaySongs(shuffled, 0)
                      }}
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                      Shuffle
                    </GlassButton>
                    <GlassButton
                      variant="glass"
                      size="sm"
                      onClick={() => {
                        setRenamingId(activeAlbum.id)
                        setRenameText(activeAlbum.name)
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Rename
                    </GlassButton>
                    <GlassButton
                      variant="glass"
                      size="sm"
                      onClick={() => {
                        onDeleteAlbum(activeAlbum.id)
                        setOpenAlbumId(null)
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                      Delete
                    </GlassButton>
                  </div>
                </div>
              </div>

              {activeAlbum.songs.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 text-center text-sm text-[#9EA4B0]">
                  This album has no songs yet. Add tracks below or tap{' '}
                  <ListPlus className="mx-1 inline h-4 w-4 text-white" /> on any song.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeAlbum.songs.map((s, idx) => (
                    <SongListRow
                      key={s.id}
                      song={s}
                      playing={currentSongId === s.id}
                      liked={likedIds.has(s.id)}
                      onPlay={() => onPlaySongs(activeAlbum.songs, idx)}
                      onToggleLike={() => onToggleLike(s)}
                      onAddToAlbum={() => onOpenAlbumPicker(s)}
                      onRemove={() => onRemoveSongFromAlbum(activeAlbum.id, s.id)}
                    />
                  ))}
                </div>
              )}

              {/* Suggested songs to add to this album */}
              {recs.length > 0 && (
                <section className="space-y-3 pt-2">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-[#9EA4B0]">
                    Recommended to add
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {recs
                      .filter((r) => !activeAlbum.songs.some((x) => x.id === r.id))
                      .slice(0, 6)
                      .map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.025] px-3 py-2"
                        >
                          <SongArtwork song={r} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-white">{r.title}</p>
                            <p className="truncate text-xs text-[#8A8F98]">{r.artist}</p>
                          </div>
                          <GlassButton
                            variant="tinted"
                            size="sm"
                            onClick={() => {
                              onAddSongToAlbum(activeAlbum.id, r)
                              toast.success(`Added to ${activeAlbum.name}`)
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add
                          </GlassButton>
                        </div>
                      ))}
                  </div>
                </section>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-white">Your Albums</h2>
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => setCreatingAlbum(true)}
                >
                  <Plus className="h-4 w-4" />
                  Create Album
                </GlassButton>
              </div>

              {creatingAlbum && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const name = newAlbumName.trim()
                    if (!name) return
                    const created = onCreateAlbum(name)
                    setNewAlbumName('')
                    setCreatingAlbum(false)
                    setOpenAlbumId(created.id)
                  }}
                  className="liquid-glass flex flex-wrap items-center gap-2 rounded-2xl p-4"
                >
                  <input
                    type="text"
                    value={newAlbumName}
                    onChange={(e) => setNewAlbumName(e.target.value)}
                    placeholder="Album name (e.g. Late Night Drives, Gym Mix)…"
                    autoFocus
                    className="min-w-[200px] flex-1 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-sm text-white placeholder-[#7C828D] focus:outline-none"
                  />
                  <GlassButton type="submit" variant="primary" size="sm">
                    Create
                  </GlassButton>
                  <GlassButton
                    type="button"
                    variant="glass"
                    size="sm"
                    onClick={() => setCreatingAlbum(false)}
                  >
                    Cancel
                  </GlassButton>
                </form>
              )}

              {albums.length === 0 ? (
                <div className="liquid-glass rounded-3xl p-8 text-center">
                  <Disc3 className="mx-auto h-10 w-10 text-[#8A8F98]" />
                  <p className="mt-3 text-base font-semibold text-white">No albums created yet</p>
                  <p className="mt-1 text-sm text-[#9EA4B0]">
                    Create your own music albums and collect your favorite songs in one place.
                  </p>
                  <GlassButton
                    variant="primary"
                    size="sm"
                    className="mt-4"
                    onClick={() => setCreatingAlbum(true)}
                  >
                    <Plus className="h-4 w-4" />
                    Create Your First Album
                  </GlassButton>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                  {albums.map((alb) => (
                    <div
                      key={alb.id}
                      className="liquid-glass group cursor-pointer rounded-2xl p-3 transition hover:scale-[1.01]"
                      onClick={() => setOpenAlbumId(alb.id)}
                    >
                      <div className="relative">
                        <AlbumMosaic album={alb} />
                        {alb.songs.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onPlaySongs(alb.songs, 0)
                            }}
                            aria-label={`Play ${alb.name}`}
                            className="pressable absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-[#FF3B30] text-white shadow-lg opacity-0 transition group-hover:opacity-100"
                          >
                            <Play className="ml-0.5 h-4 w-4 fill-current" />
                          </button>
                        )}
                      </div>
                      <p className="mt-2.5 truncate text-sm font-semibold text-white">
                        {alb.name}
                      </p>
                      <p className="text-xs text-[#8A8F98]">
                        {alb.songs.length} {alb.songs.length === 1 ? 'song' : 'songs'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* LIKED SONGS TAB */}
      {subTab === 'liked' && (
        <div className="space-y-4">
          <div className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5">
            <div>
              <h2 className="text-xl font-bold text-white">Liked Songs</h2>
              <p className="mt-0.5 text-xs text-[#9EA4B0]">
                {likedSongs.length} {likedSongs.length === 1 ? 'song' : 'songs'} · automatically drives your Discover Mix
              </p>
            </div>
            {likedSongs.length > 0 && (
              <div className="flex items-center gap-2">
                <GlassButton
                  variant="tinted"
                  size="sm"
                  onClick={() => {
                    const sh = likedSongs.slice().sort(() => Math.random() - 0.5)
                    onPlaySongs(sh, 0)
                  }}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  Shuffle
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => onPlaySongs(likedSongs, 0)}
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play All
                </GlassButton>
              </div>
            )}
          </div>

          {likedSongs.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-8 text-center text-sm text-[#9EA4B0]">
              Tap the <Heart className="mx-1 inline h-4 w-4 text-[#FF3B30]" /> button on any song to like it and tailor recommendations to your taste.
            </div>
          ) : (
            <div className="space-y-2">
              {likedSongs.map((s, idx) => (
                <SongListRow
                  key={s.id}
                  song={s}
                  playing={currentSongId === s.id}
                  liked
                  onPlay={() => onPlaySongs(likedSongs, idx)}
                  onToggleLike={() => onToggleLike(s)}
                  onAddToAlbum={() => onOpenAlbumPicker(s)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
