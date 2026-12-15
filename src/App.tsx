import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Disc3, Home, Library, Music2, Play, Plus, Search, Settings, X } from 'lucide-react'
import {
  channelVideos,
  extractVideoId,
  getBackend,
  playerStreams,
  search,
  searchSuggestions,
  setBackend,
  trending,
  videoDetails,
  type ChannelDto,
  type ExtractionBackend,
  type HomeDto,
  type SearchDto,
  type SearchFilterId,
  type SongDto,
  type VideoDetailsDto,
  type VideoDto,
} from './api/youtube'
import { click, haptic, hapticsEnabled, success, tick, warning } from './haptics'
import {
  autoCheckDue,
  checkForUpdate,
  currentVersion,
  markChecked,
  openUpdate,
  type UpdateInfo,
} from './update'
import {
  buildTasteSeeds,
  loadBgPlayEnabled,
  loadLibrary,
  loadLikedSongs,
  loadLikes,
  loadRecentSongs,
  loadSongAlbums,
  loadSubsMap,
  saveBgPlayEnabled,
  saveLibrary,
  saveLikedSongs,
  saveLikes,
  saveRecentSongs,
  saveSongAlbums,
  saveSubsMap,
  type LibraryState,
  type NavTab,
  type Screen,
  type SongAlbum,
  type SubChannel,
} from './types/tubeora'
import { GlassButton, GlassTabs, ToastContainer, toast } from './components/ui/GlassPrimitives'
import { SongPlayerBar, type SongPlayerHandle } from './components/SongPlayerBar'
import { VideoPlayer, type VideoPlayerHandle } from './components/VideoPlayer'
import { HomeView } from './views/HomeView'
import { SongsView } from './views/SongsView'
import { SearchView } from './views/SearchView'
import { WatchView } from './views/WatchView'
import { ChannelView } from './views/ChannelView'
import { LibraryView } from './views/LibraryView'
import { SettingsView } from './views/SettingsView'

export default function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'home' })
  const screenRef = useRef<Screen>({ kind: 'home' })
  screenRef.current = screen

  const navStackRef = useRef<{ screen: Screen; y: number }[]>([])
  const pushedRef = useRef(0)

  const navigate = useCallback((next: Screen) => {
    navStackRef.current.push({ screen: screenRef.current, y: window.scrollY })
    try {
      window.history.pushState({ tubeora: true }, '')
      pushedRef.current++
    } catch {
      /* history unavailable */
    }
    setScreen(next)
    requestAnimationFrame(() => window.scrollTo(0, 0))
  }, [])

  const goBack = useCallback(() => {
    const prev = navStackRef.current.pop()
    const target: Screen = prev ? prev.screen : { kind: 'home' }
    const y = prev ? prev.y : 0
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
    setScreen(next)
    requestAnimationFrame(() => window.scrollTo(0, 0))
  }, [])

  useEffect(() => {
    const onPop = () => {
      if (pushedRef.current > 0) pushedRef.current--
      goBack()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [goBack])

  // Data state
  const [query, setQuery] = useState('')
  const [searchFilter, setSearchFilter] = useState<SearchFilterId>('all')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [home, setHome] = useState<HomeDto | null>(null)
  const [homeErr, setHomeErr] = useState<string | null>(null)
  const [homeLoadingMore, setHomeLoadingMore] = useState(false)
  const [homeMoreErr, setHomeMoreErr] = useState<string | null>(null)
  const homeLoadingMoreRef = useRef(false)
  const homeSentinelRef = useRef<HTMLDivElement | null>(null)

  const [results, setResults] = useState<SearchDto | null>(null)
  const [searchErr, setSearchErr] = useState<string | null>(null)
  const [searchLoadingMore, setSearchLoadingMore] = useState(false)

  const [details, setDetails] = useState<VideoDetailsDto | null>(null)
  const [watchErr, setWatchErr] = useState<string | null>(null)

  // Persistent active player (survives leaving Watch so mini-player is truly live)
  const [activeWatchId, setActiveWatchId] = useState<string | null>(null)
  const playerRef = useRef<VideoPlayerHandle | null>(null)

  const [channel, setChannel] = useState<ChannelDto | null>(null)
  const [channelErr, setChannelErr] = useState<string | null>(null)
  const [channelLoadingMore, setChannelLoadingMore] = useState(false)

  const [library, setLibrary] = useState<LibraryState>(loadLibrary)
  const [likes, setLikes] = useState<Set<string>>(loadLikes)
  const [subs, setSubs] = useState<Record<string, SubChannel>>(loadSubsMap)
  const [shareCopied, setShareCopied] = useState(false)
  const [hapticsOn, setHapticsOn] = useState(hapticsEnabled)
  const [bgPlayEnabled, setBgPlayEnabled] = useState(loadBgPlayEnabled)

  // Music player, albums & taste recommendations state
  const [songQueue, setSongQueue] = useState<SongDto[]>([])
  const [songIndex, setSongIndex] = useState(0)
  const [songAlbums, setSongAlbums] = useState<SongAlbum[]>(loadSongAlbums)
  const [likedSongs, setLikedSongs] = useState<SongDto[]>(loadLikedSongs)
  const [recentSongs, setRecentSongs] = useState<SongDto[]>(loadRecentSongs)
  const [albumPickerSong, setAlbumPickerSong] = useState<SongDto | null>(null)
  const [pickerAlbumName, setPickerAlbumName] = useState('')
  const songPlayerRef = useRef<SongPlayerHandle | null>(null)

  const [backend, setBackendState] = useState<ExtractionBackend>('rust')
  const [backendErr, setBackendErr] = useState<string | null>(null)

  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'latest' | 'error'>('idle')
  const [appVersion, setAppVersion] = useState('')

  const sugTimer = useRef<number | undefined>(undefined)
  const dtoCacheRef = useRef<Map<string, VideoDto>>(new Map())

  useEffect(() => {
    getBackend()
      .then(setBackendState)
      .catch(() => {})
  }, [])

  const applyBackend = useCallback(async (b: ExtractionBackend) => {
    tick()
    try {
      const applied = await setBackend(b)
      const next = applied === 'newpipe' ? 'newpipe' : 'rust'
      setBackendState(next)
      setBackendErr(null)
      toast.success(`Switched engine to ${next === 'newpipe' ? 'NewPipe' : 'Rust'}`)
    } catch (e) {
      setBackendErr(String(e))
      warning()
    }
  }, [])

  useEffect(() => {
    void currentVersion().then(setAppVersion)
    if (!autoCheckDue()) return
    void checkForUpdate()
      .then((info) => {
        markChecked()
        if (info) setUpdateInfo(info)
      })
      .catch(() => {})
  }, [])

  const runUpdateCheck = useCallback(async () => {
    setUpdateState('checking')
    try {
      const info = await checkForUpdate()
      markChecked()
      if (info) {
        setUpdateInfo(info)
        setUpdateState('idle')
        success()
      } else {
        setUpdateState('latest')
        toast.success('You are on the latest version')
        tick()
      }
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

  // Cache DTOs for instant duration/thumbnail in Watch & Mini-player
  useEffect(() => {
    for (const v of home?.videos ?? []) dtoCacheRef.current.set(v.id, v)
  }, [home])
  useEffect(() => {
    for (const v of results?.videos ?? []) dtoCacheRef.current.set(v.id, v)
  }, [results])
  useEffect(() => {
    for (const v of details?.recommended ?? []) dtoCacheRef.current.set(v.id, v)
  }, [details])
  useEffect(() => {
    for (const v of channel?.videos ?? []) dtoCacheRef.current.set(v.id, v)
  }, [channel])
  useEffect(() => {
    for (const v of library.history) dtoCacheRef.current.set(v.id, v)
    for (const v of library.favorites) dtoCacheRef.current.set(v.id, v)
  }, [library])

  // Load Home feed
  const fetchHome = useCallback(() => {
    setHomeErr(null)
    trending()
      .then(setHome)
      .catch((e) => setHomeErr(String(e)))
  }, [])

  useEffect(() => {
    if (screen.kind === 'home' && !home && !homeErr) {
      fetchHome()
    }
  }, [screen.kind, home, homeErr, fetchHome])

  const loadMoreHome = useCallback(async () => {
    if (!home?.next_page || homeLoadingMoreRef.current) return
    homeLoadingMoreRef.current = true
    setHomeLoadingMore(true)
    setHomeMoreErr(null)
    try {
      const next = await trending(home.next_page)
      setHome((cur) => {
        if (!cur) return next
        const seen = new Set(cur.videos.map((v) => v.id))
        return {
          ...cur,
          videos: [...cur.videos, ...next.videos.filter((v) => !seen.has(v.id))],
          next_page: next.next_page,
        }
      })
    } catch (e) {
      setHomeMoreErr(String(e))
    } finally {
      homeLoadingMoreRef.current = false
      setHomeLoadingMore(false)
    }
  }, [home?.next_page])

  useEffect(() => {
    if (screen.kind !== 'home' || !home?.next_page) return
    const el = homeSentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreHome()
      },
      { rootMargin: '600px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [screen.kind, home?.next_page, loadMoreHome])

  // Load Search results cleanly without double-fetching on query change
  const searchQuery = screen.kind === 'search' ? screen.query : null
  useEffect(() => {
    if (searchQuery === null) return
    setQuery(searchQuery)
    setSearchLoadingMore(false)
    let alive = true
    setResults(null)
    setSearchErr(null)
    search(searchQuery, searchFilter)
      .then((r) => {
        if (alive) setResults(r)
      })
      .catch((e) => {
        if (alive) setSearchErr(String(e))
      })
    return () => {
      alive = false
    }
  }, [searchQuery, searchFilter])

  const loadMoreSearch = useCallback(async () => {
    if (screen.kind !== 'search' || !results?.next_page || searchLoadingMore) return
    setSearchLoadingMore(true)
    try {
      const next = await search(screen.query, searchFilter, results.next_page)
      setResults((cur) => {
        if (!cur) return next
        const seenV = new Set(cur.videos.map((v) => v.id))
        const seenC = new Set(cur.channels.map((c) => c.id))
        return {
          ...cur,
          videos: [...cur.videos, ...next.videos.filter((v) => !seenV.has(v.id))],
          channels: [...cur.channels, ...next.channels.filter((c) => !seenC.has(c.id))],
          next_page: next.next_page ?? null,
        }
      })
    } catch (e) {
      toast.error(`Could not load more results: ${String(e)}`)
    } finally {
      setSearchLoadingMore(false)
    }
  }, [screen, results?.next_page, searchLoadingMore, searchFilter])

  // Load Watch details (avoid re-fetching if already showing details for this video)
  const fetchDetails = useCallback((id: string) => {
    setDetails(null)
    setWatchErr(null)
    setShareCopied(false)
    videoDetails(id)
      .then((d) => {
        setDetails(d)
        const cached = dtoCacheRef.current.get(d.id)
        const entry: VideoDto = {
          id: d.id,
          title: d.title,
          thumbnail: cached?.thumbnail ?? (!d.id.startsWith('sample') ? `https://i.ytimg.com/vi/${d.id}/hqdefault.jpg` : null),
          duration_secs: cached?.duration_secs ?? null,
          channel_id: d.channel_id,
          channel_name: d.channel_name,
          channel_avatar: d.channel_avatar,
          view_count: d.view_count,
          published_text: d.published_text,
          is_live: d.is_live,
          is_short: false,
        }
        setLibrary((cur) => {
          const next: LibraryState = {
            ...cur,
            history: [entry, ...cur.history.filter((x) => x.id !== d.id)].slice(0, 40),
          }
          saveLibrary(next)
          return next
        })
      })
      .catch((e) => {
        const cached = dtoCacheRef.current.get(id)
        if (cached) {
          setDetails({
            id: cached.id,
            title: cached.title,
            description: '',
            channel_id: cached.channel_id ?? '',
            channel_name: cached.channel_name ?? 'YouTube',
            channel_avatar: cached.channel_avatar ?? null,
            subscriber_count: null,
            view_count: cached.view_count ?? 0,
            like_count: null,
            published_text: cached.published_text ?? null,
            is_live: cached.is_live,
            recommended: [],
          })
          return
        }
        setWatchErr(String(e))
      })
  }, [])

  const watchScreenId = screen.kind === 'watch' ? screen.id : null
  useEffect(() => {
    if (!watchScreenId) return
    setActiveWatchId(watchScreenId)
    if (details?.id !== watchScreenId) {
      fetchDetails(watchScreenId)
    }
  }, [watchScreenId, details?.id, fetchDetails])

  // Load Channel
  const fetchChannel = useCallback((id: string) => {
    setChannel(null)
    setChannelErr(null)
    setChannelLoadingMore(false)
    channelVideos(id)
      .then(setChannel)
      .catch((e) => setChannelErr(String(e)))
  }, [])

  const loadMoreChannel = useCallback(async () => {
    if (!channel?.next_page || channelLoadingMore) return
    setChannelLoadingMore(true)
    try {
      const next = await channelVideos(channel.id, channel.next_page)
      setChannel((cur) => {
        if (!cur) return next
        const seen = new Set(cur.videos.map((v) => v.id))
        return {
          ...cur,
          videos: [...cur.videos, ...next.videos.filter((v) => !seen.has(v.id))],
          next_page: next.next_page ?? null,
        }
      })
    } catch (e) {
      toast.error(`Could not load more videos: ${String(e)}`)
    } finally {
      setChannelLoadingMore(false)
    }
  }, [channel, channelLoadingMore])

  const channelScreenId = screen.kind === 'channel' ? screen.id : null
  useEffect(() => {
    if (!channelScreenId) return
    fetchChannel(channelScreenId)
  }, [channelScreenId, fetchChannel])

  const open = (id: string) => {
    songPlayerRef.current?.pause()
    setSongQueue([])
    if (id !== activeWatchId) void playerStreams(id).catch(() => {})
    navigate({ kind: 'watch', id })
  }

  const openChannel = (id: string) => navigate({ kind: 'channel', id })

  const onQueryChange = (v: string) => {
    setQuery(v)
    window.clearTimeout(sugTimer.current)
    if (!v.trim()) {
      setSuggestions([])
      return
    }
    sugTimer.current = window.setTimeout(() => {
      searchSuggestions(v)
        .then(setSuggestions)
        .catch(() => {})
    }, 180)
  }

  const submitSearch = (q: string) => {
    const t = q.trim()
    if (!t) return
    const directId = extractVideoId(t)
    if (directId) {
      open(directId)
      return
    }
    setQuery(t)
    setSearchFilter('all')
    navigate({ kind: 'search', query: t })
  }

  const toggleSub = (ch: SubChannel) => {
    if (!ch.id) return
    setSubs((cur) => {
      const next = { ...cur }
      const removing = ch.id in next
      if (removing) {
        delete next[ch.id]
      } else {
        next[ch.id] = ch
      }
      saveSubsMap(next)
      toast.success(removing ? 'Unsubscribed' : `Subscribed to ${ch.name}`)
      return next
    })
  }

  const toggleSaveVideo = (v: VideoDto) => {
    const exists = library.favorites.some((x) => x.id === v.id)
    setLibrary((cur) => {
      const next: LibraryState = {
        ...cur,
        favorites: exists ? cur.favorites.filter((x) => x.id !== v.id) : [v, ...cur.favorites],
      }
      saveLibrary(next)
      return next
    })
    toast.success(exists ? 'Removed from Saved' : 'Saved to Library')
  }

  const toggleFav = () => {
    if (!details) return
    haptic('click')
    const cached = dtoCacheRef.current.get(details.id)
    toggleSaveVideo({
      id: details.id,
      title: details.title,
      thumbnail:
        cached?.thumbnail ??
        (!details.id.startsWith('sample')
          ? `https://i.ytimg.com/vi/${details.id}/hqdefault.jpg`
          : null),
      duration_secs: cached?.duration_secs ?? null,
      channel_id: details.channel_id,
      channel_name: details.channel_name,
      channel_avatar: details.channel_avatar,
      view_count: details.view_count,
      published_text: details.published_text,
      is_live: details.is_live,
      is_short: false,
    })
  }

  const shareVideo = async () => {
    const id = activeWatchId
    if (!id) return
    haptic('click')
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
    setShareCopied(true)
    toast.success('Link copied to clipboard')
    window.setTimeout(() => setShareCopied(false), 2000)
  }

  const removeFromHistory = (v: VideoDto) => {
    setLibrary((cur) => {
      const next: LibraryState = {
        ...cur,
        history: cur.history.filter((x) => x.id !== v.id),
      }
      saveLibrary(next)
      return next
    })
    toast.show('Removed from history')
  }

  const clearHistory = () => {
    setLibrary((cur) => {
      const next: LibraryState = { ...cur, history: [] }
      saveLibrary(next)
      return next
    })
    toast.success('Watch history cleared')
  }

  const activeTab: NavTab | null =
    screen.kind === 'home'
      ? 'home'
      : screen.kind === 'songs'
        ? 'songs'
        : screen.kind === 'library'
          ? 'library'
          : screen.kind === 'settings'
            ? 'settings'
            : null

  const handleTabChange = (tab: NavTab) => {
    if (tab === 'home') goRoot({ kind: 'home' })
    else if (tab === 'songs') goRoot({ kind: 'songs' })
    else if (tab === 'library') goRoot({ kind: 'library' })
    else goRoot({ kind: 'settings' })
  }

  const toggleBgPlay = useCallback((next: boolean) => {
    saveBgPlayEnabled(next)
    setBgPlayEnabled(next)
    toast.show(next ? 'Background play enabled' : 'Background play paused when hidden')
  }, [])

  const recordSongPlay = useCallback((song: SongDto) => {
    setRecentSongs((cur) => {
      const next = [song, ...cur.filter((x) => x.id !== song.id)].slice(0, 30)
      saveRecentSongs(next)
      return next
    })
  }, [])

  const playSongsQueue = useCallback(
    (songs: SongDto[], startIdx = 0) => {
      if (!songs.length) return
      const idx = Math.max(0, Math.min(startIdx, songs.length - 1))
      playerRef.current?.pause()
      setActiveWatchId(null)
      setSongQueue(songs)
      setSongIndex(idx)
      recordSongPlay(songs[idx])
    },
    [recordSongPlay],
  )

  const handleSongIndexChange = useCallback(
    (idx: number) => {
      setSongIndex(idx)
      const item = songQueue[idx]
      if (item) recordSongPlay(item)
    },
    [songQueue, recordSongPlay],
  )

  const appendSongsQueue = useCallback((more: SongDto[]) => {
    setSongQueue((cur) => {
      const seen = new Set(cur.map((s) => s.id))
      const add = more.filter((s) => !seen.has(s.id))
      return add.length ? [...cur, ...add] : cur
    })
  }, [])

  const toggleLikeSong = useCallback((song: SongDto) => {
    haptic('click')
    setLikedSongs((cur) => {
      const exists = cur.some((x) => x.id === song.id)
      const next = exists ? cur.filter((x) => x.id !== song.id) : [song, ...cur]
      saveLikedSongs(next)
      toast.show(exists ? 'Removed from Liked Songs' : 'Added to Liked Songs · tuning recommendations')
      return next
    })
  }, [])

  const createAlbum = useCallback((name: string): SongAlbum => {
    const album: SongAlbum = {
      id: `alb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: Date.now(),
      songs: [],
    }
    setSongAlbums((cur) => {
      const next = [album, ...cur]
      saveSongAlbums(next)
      return next
    })
    toast.success(`Created album “${name}”`)
    return album
  }, [])

  const renameAlbum = useCallback((albumId: string, name: string) => {
    setSongAlbums((cur) => {
      const next = cur.map((a) => (a.id === albumId ? { ...a, name } : a))
      saveSongAlbums(next)
      return next
    })
  }, [])

  const deleteAlbum = useCallback((albumId: string) => {
    setSongAlbums((cur) => {
      const next = cur.filter((a) => a.id !== albumId)
      saveSongAlbums(next)
      return next
    })
    toast.show('Album deleted')
  }, [])

  const addSongToAlbum = useCallback((albumId: string, song: SongDto) => {
    setSongAlbums((cur) => {
      const next = cur.map((a) => {
        if (a.id !== albumId) return a
        if (a.songs.some((x) => x.id === song.id)) return a
        return { ...a, songs: [...a.songs, song] }
      })
      saveSongAlbums(next)
      return next
    })
  }, [])

  const removeSongFromAlbum = useCallback((albumId: string, songId: string) => {
    setSongAlbums((cur) => {
      const next = cur.map((a) =>
        a.id === albumId ? { ...a, songs: a.songs.filter((x) => x.id !== songId) } : a,
      )
      saveSongAlbums(next)
      return next
    })
  }, [])

  const tasteSeeds = buildTasteSeeds(likedSongs, songAlbums, recentSongs)
  const likedSongIds = new Set(likedSongs.map((s) => s.id))
  const currentSong = songQueue[songIndex] ?? null

  const pauseSongsForVideo = useCallback(() => {
    songPlayerRef.current?.pause()
  }, [])

  const pauseVideoForSong = useCallback(() => {
    playerRef.current?.pause()
  }, [])

  const lastWatched = library.history[0] ?? home?.videos[0] ?? null
  const activeDto = activeWatchId ? dtoCacheRef.current.get(activeWatchId) : undefined
  const activeMiniMeta = activeWatchId
    ? {
        title:
          activeDto?.title ??
          (details?.id === activeWatchId ? details.title : undefined) ??
          library.history.find((v) => v.id === activeWatchId)?.title ??
          'Playing',
        channel:
          activeDto?.channel_name ??
          (details?.id === activeWatchId ? details.channel_name : undefined) ??
          library.history.find((v) => v.id === activeWatchId)?.channel_name ??
          '',
        onExpand: () => open(activeWatchId),
        onClose: () => {
          playerRef.current?.pause()
          setActiveWatchId(null)
        },
      }
    : undefined

  const activePlayerNode = activeWatchId ? (
    <VideoPlayer
      ref={playerRef}
      id={activeWatchId}
      dtoDuration={activeDto?.duration_secs ?? null}
      dtoThumbnail={activeDto?.thumbnail ?? null}
      mediaTitle={activeMiniMeta?.title}
      mediaArtist={activeMiniMeta?.channel}
      bgPlayEnabled={bgPlayEnabled}
      minimized={screen.kind !== 'watch'}
      miniMeta={activeMiniMeta}
      onWillPlay={pauseSongsForVideo}
    />
  ) : null

  return (
    <div className="min-h-dvh w-full flex flex-col linear-canvas text-[#F7F8F8] relative">
      {/* Playora Static Ambient Light Orbs */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          className="absolute -top-40 left-1/2 h-[420px] w-[780px] -translate-x-1/2 rounded-full opacity-55"
          style={{
            background:
              'radial-gradient(circle, rgba(118, 128, 224, 0.2) 0%, rgba(72, 85, 160, 0.05) 48%, transparent 72%)',
          }}
        />
        <div
          className="absolute left-[18%] top-[44%] h-[460px] w-[460px] rounded-full opacity-35"
          style={{
            background: 'radial-gradient(circle, rgba(95, 130, 210, 0.12) 0%, transparent 68%)',
          }}
        />
        <div
          className="absolute right-[14%] top-[35%] h-[420px] w-[420px] rounded-full opacity-30"
          style={{
            background: 'radial-gradient(circle, rgba(255, 59, 48, 0.09) 0%, transparent 68%)',
          }}
        />
      </div>

      <ToastContainer />

      {/* Top Brand Bar on Desktop / Safe-Area Top Header */}
      <div className="relative z-20 mx-auto flex w-full max-w-6xl items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pt-5">
        <button
          type="button"
          onClick={() => goRoot({ kind: 'home' })}
          data-testid="wordmark"
          className="pressable inline-flex items-center gap-2.5 text-left"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#FF3B30] shadow-[0_6px_18px_rgba(255,59,48,0.4)]">
            <Play className="ml-0.5 h-4 w-4 fill-white text-white" />
          </span>
          <span className="text-lg font-bold tracking-tight text-white">
            Tube<span className="text-[#FF3B30]">Ora</span>
          </span>
        </button>

        {/* Desktop Floating Navigation Pill */}
        <header className="hidden sm:flex items-center gap-2.5">
          <GlassTabs
            aria-label="Main navigation"
            value={activeTab}
            onValueChange={handleTabChange}
            showActiveLabelOnly
            options={[
              { value: 'home', label: 'Home', icon: <Home className="h-4 w-4" /> },
              { value: 'songs', label: 'Songs', icon: <Music2 className="h-4 w-4" /> },
              { value: 'library', label: 'Library', icon: <Library className="h-4 w-4" /> },
              {
                value: 'settings',
                label: 'Settings',
                icon: <Settings className="h-4 w-4" />,
                badge: !!updateInfo,
              },
            ]}
          />
          <button
            type="button"
            onClick={() => lastWatched && open(lastWatched.id)}
            disabled={!lastWatched}
            title={lastWatched ? `Resume ${lastWatched.title}` : 'Nothing to play'}
            aria-label="Resume last watched"
            className="pressable flex h-12 w-12 items-center justify-center rounded-full bg-[#FF3B30] text-white shadow-[0_10px_28px_rgba(255,59,48,0.45)] hover:bg-[#ff5147] disabled:opacity-40"
          >
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </button>
        </header>

        <div className="flex items-center gap-2 sm:w-[116px] sm:justify-end">
          <button
            type="button"
            onClick={() => goRoot({ kind: 'suggest', query })}
            aria-label="Search"
            className="pressable liquid-glass-pill flex h-10 w-10 items-center justify-center rounded-full text-white"
          >
            <Search className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="relative z-10 flex-1 px-4 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pb-12 sm:pt-7">
        {screen.kind === 'home' && (
          <HomeView
            home={home}
            homeErr={homeErr}
            onRetryHome={fetchHome}
            onRefreshHome={() => {
              setHome(null)
              fetchHome()
            }}
            homeLoadingMore={homeLoadingMore}
            homeMoreErr={homeMoreErr}
            onLoadMore={() => void loadMoreHome()}
            sentinelRef={homeSentinelRef}
            onOpen={open}
            onChannel={openChannel}
            subs={subs}
            onToggleSub={toggleSub}
            library={library}
            onToggleSave={toggleSaveVideo}
          />
        )}

        {screen.kind === 'songs' && (
          <SongsView
            currentSongId={currentSong?.id ?? null}
            tasteSeeds={tasteSeeds}
            likedSongs={likedSongs}
            albums={songAlbums}
            onPlaySongs={playSongsQueue}
            onToggleLike={toggleLikeSong}
            onCreateAlbum={createAlbum}
            onRenameAlbum={renameAlbum}
            onDeleteAlbum={deleteAlbum}
            onAddSongToAlbum={addSongToAlbum}
            onRemoveSongFromAlbum={removeSongFromAlbum}
            onOpenAlbumPicker={(song) => setAlbumPickerSong(song)}
          />
        )}

        {(screen.kind === 'suggest' || screen.kind === 'search') && (
          <SearchView
            mode={screen.kind === 'suggest' ? 'suggest' : 'results'}
            query={query}
            onQueryChange={onQueryChange}
            onSubmit={(q) => {
              const t = q.trim()
              if (!t) return
              if (screen.kind === 'search' && t === screen.query) {
                setResults(null)
                setSearchErr(null)
                search(t, searchFilter)
                  .then(setResults)
                  .catch((e) => setSearchErr(String(e)))
              } else {
                submitSearch(t)
              }
            }}
            suggestions={suggestions}
            results={results}
            searchErr={searchErr}
            loadingMore={searchLoadingMore}
            onLoadMore={() => void loadMoreSearch()}
            searchFilter={searchFilter}
            onFilterChange={setSearchFilter}
            onOpen={open}
            onChannel={openChannel}
            library={library}
            onToggleSave={toggleSaveVideo}
          />
        )}

        {/* Keep WatchView + VideoPlayer mounted in one stable slot while activeWatchId is set;
            when minimized, WatchView unmounts its blurred backdrop and VideoPlayer renders as the PiP mini-player */}
        {activeWatchId && (
          <WatchView
            active={screen.kind === 'watch'}
            id={activeWatchId}
            dtoThumbnail={activeDto?.thumbnail ?? null}
            playerSlot={activePlayerNode}
            details={details?.id === activeWatchId ? details : null}
            watchErr={watchErr}
            onRetry={() => fetchDetails(activeWatchId)}
            onBack={goBackUI}
            onOpen={open}
            onChannel={openChannel}
            subs={subs}
            onToggleSub={toggleSub}
            isLiked={likes.has(activeWatchId)}
            onToggleLike={() => {
              haptic('click')
              setLikes((cur) => {
                const n = new Set(cur)
                if (n.has(activeWatchId)) n.delete(activeWatchId)
                else n.add(activeWatchId)
                saveLikes(n)
                return n
              })
            }}
            isFav={library.favorites.some((x) => x.id === activeWatchId)}
            onToggleFav={toggleFav}
            shareCopied={shareCopied}
            onShare={() => void shareVideo()}
            library={library}
            onToggleSave={toggleSaveVideo}
          />
        )}

        {screen.kind === 'channel' && (
          <ChannelView
            channel={channel}
            channelErr={channelErr}
            loadingMore={channelLoadingMore}
            onLoadMore={() => void loadMoreChannel()}
            onRetry={() => fetchChannel(screen.id)}
            onBack={goBackUI}
            onOpen={open}
            onChannel={openChannel}
            subs={subs}
            onToggleSub={toggleSub}
            library={library}
            onToggleSave={toggleSaveVideo}
          />
        )}

        {screen.kind === 'library' && (
          <LibraryView
            library={library}
            subs={subs}
            onToggleSub={toggleSub}
            onOpen={open}
            onChannel={openChannel}
            onToggleSave={toggleSaveVideo}
            onRemoveFromHistory={removeFromHistory}
            onClearHistory={clearHistory}
          />
        )}

        {screen.kind === 'settings' && (
          <SettingsView
            hapticsOn={hapticsOn}
            setHapticsOn={setHapticsOn}
            bgPlayEnabled={bgPlayEnabled}
            onToggleBgPlay={toggleBgPlay}
            backend={backend}
            backendErr={backendErr}
            onApplyBackend={(b) => void applyBackend(b)}
            appVersion={appVersion}
            updateInfo={updateInfo}
            updateState={updateState}
            onCheckUpdate={() => void runUpdateCheck()}
            onApplyUpdate={() => void applyUpdate()}
          />
        )}
      </main>

      {/* Persistent Song Player Bar & Background Audio Engine */}
      {songQueue.length > 0 && (
        <SongPlayerBar
          ref={songPlayerRef}
          queue={songQueue}
          index={songIndex}
          bgPlayEnabled={bgPlayEnabled}
          autoRecommendEnabled
          tasteSeeds={tasteSeeds}
          likedIds={likedSongIds}
          onChangeIndex={handleSongIndexChange}
          onAppendQueue={appendSongsQueue}
          onClose={() => {
            songPlayerRef.current?.pause()
            setSongQueue([])
          }}
          onToggleLike={toggleLikeSong}
          onAddToAlbum={(s) => setAlbumPickerSong(s)}
          onWillPlay={pauseVideoForSong}
        />
      )}

      {/* Add-to-Album Liquid Glass Modal */}
      {albumPickerSong && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-md sm:items-center"
          onClick={() => setAlbumPickerSong(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass w-full max-w-md rounded-3xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Add to Album</h3>
              <button
                type="button"
                onClick={() => setAlbumPickerSong(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#8A8F98] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="truncate text-xs text-[#9EA4B0]">
              {albumPickerSong.title} · {albumPickerSong.artist}
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                const name = pickerAlbumName.trim()
                if (!name) return
                const created = createAlbum(name)
                addSongToAlbum(created.id, albumPickerSong)
                toast.success(`Added to “${created.name}”`)
                setPickerAlbumName('')
                setAlbumPickerSong(null)
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={pickerAlbumName}
                onChange={(e) => setPickerAlbumName(e.target.value)}
                placeholder="New album name…"
                className="flex-1 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder-[#7C828D] focus:outline-none"
              />
              <GlassButton type="submit" variant="primary" size="sm">
                <Plus className="h-3.5 w-3.5" />
                New
              </GlassButton>
            </form>

            {songAlbums.length > 0 && (
              <div className="max-h-60 space-y-1.5 overflow-y-auto">
                {songAlbums.map((alb) => {
                  const has = alb.songs.some((x) => x.id === albumPickerSong.id)
                  return (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => {
                        if (!has) {
                          addSongToAlbum(alb.id, albumPickerSong)
                          toast.success(`Added to “${alb.name}”`)
                        }
                        setAlbumPickerSong(null)
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-white/10"
                    >
                      <Disc3 className="h-4 w-4 shrink-0 text-[#9EA4B0]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">{alb.name}</p>
                        <p className="text-[11px] text-[#8A8F98]">{alb.songs.length} songs</p>
                      </div>
                      {has && <Check className="h-4 w-4 text-[#FF3B30]" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Bottom Floating Liquid Glass Navigation */}
      <header className="pointer-events-none fixed inset-x-3 bottom-3 z-30 flex items-center justify-center pb-[env(safe-area-inset-bottom)] sm:hidden">
        <div className="pointer-events-auto flex items-center gap-2">
          <GlassTabs
            aria-label="Mobile navigation"
            value={activeTab}
            onValueChange={handleTabChange}
            showActiveLabelOnly
            options={[
              { value: 'home', label: 'Home', icon: <Home className="h-4 w-4" /> },
              { value: 'songs', label: 'Songs', icon: <Music2 className="h-4 w-4" /> },
              { value: 'library', label: 'Library', icon: <Library className="h-4 w-4" /> },
              {
                value: 'settings',
                label: 'Settings',
                icon: <Settings className="h-4 w-4" />,
                badge: !!updateInfo,
              },
            ]}
          />
          <button
            type="button"
            onClick={() => lastWatched && open(lastWatched.id)}
            disabled={!lastWatched}
            aria-label="Resume last watched"
            className="pressable flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#FF3B30] text-white shadow-[0_10px_28px_rgba(255,59,48,0.45)] disabled:opacity-40"
          >
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </button>
        </div>
      </header>
    </div>
  )
}
