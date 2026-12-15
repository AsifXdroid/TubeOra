#!/usr/bin/env node
/**
 * TubeOra YouTube.js (youtubei.js) extraction worker.
 * Speaks TubeOra's exact JSON DTO contracts over a local HTTP server (127.0.0.1:0)
 * managed by Rust, and exits cleanly when stdin closes so no orphan process remains.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { Innertube, Log, Platform } from 'youtubei.js';

Log.setLevel(Log.Level.NONE);

// Required by youtubei.js v16+ for deciphering player n-sig & signatureCipher URLs.
Platform.shim.eval = async (data, _env) => {
  const fn = new Function(data.output);
  return fn();
};

const MAX_SESSIONS = 32;
const sessions = new Map();

function storeSession(value) {
  const token = `yj_${crypto.randomUUID()}`;
  sessions.set(token, value);
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest !== undefined) sessions.delete(oldest);
    else break;
  }
  return token;
}

let ytPromise = null;
async function getYt(forceReset = false) {
  if (forceReset) ytPromise = null;
  if (!ytPromise) {
    ytPromise = Innertube.create({
      generate_session_locally: true,
      retrieve_player: true,
    }).catch((err) => {
      ytPromise = null;
      throw err;
    });
  }
  return ytPromise;
}

function asText(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return String(val);
  if (typeof val.text === 'string') return val.text;
  if (typeof val.toString === 'function') {
    const s = val.toString();
    if (s && s !== '[object Object]' && s !== 'N/A') return s;
  }
  return '';
}

function parseCompactCount(raw) {
  const s = asText(raw).trim();
  if (!s) return null;
  const m = s.match(/([\d.,]+)\s*([KMBkmb])?/);
  if (!m) return null;
  const num = Number.parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  const suffix = (m[2] || '').toUpperCase();
  const mult = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1;
  return Math.round(num * mult);
}

function parseDurationText(raw) {
  const s = asText(raw).trim();
  if (!s) return null;
  const parts = s.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

function pickThumb(item) {
  const arr =
    item?.thumbnails ||
    item?.best_thumbnail?.url ||
    item?.thumbnail ||
    item?.content_image?.image;
  if (typeof arr === 'string') return arr;
  if (Array.isArray(arr) && arr.length > 0) {
    return arr[0]?.url || arr[arr.length - 1]?.url || null;
  }
  return null;
}

function normalizeVideoId(input) {
  const s = String(input || '').trim();
  const m =
    s.match(/[?&]v=([a-zA-Z0-9_-]{11})/) ||
    s.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
    s.match(/\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : s;
}

function mapVideoItem(item) {
  if (!item || typeof item !== 'object') return null;
  const t = item.type || '';

  if (t === 'LockupView') {
    const id = item.content_id || '';
    const ctype = String(item.content_type || '').toUpperCase();
    if (!id || (ctype && ctype !== 'VIDEO' && ctype !== 'SHORTS')) return null;
    const title = asText(item.metadata?.title);
    if (!title) return null;
    const rows = item.metadata?.metadata?.metadata_rows || [];
    const row0 = rows[0]?.metadata_parts?.map((p) => asText(p?.text)).filter(Boolean) || [];
    const row1 = rows[1]?.metadata_parts?.map((p) => asText(p?.text)).filter(Boolean) || [];
    const overlays = item.content_image?.overlays || [];
    let durText = '';
    let isLive = false;
    for (const ov of overlays) {
      for (const b of ov?.badges || []) {
        const bt = asText(b?.text).trim();
        if (/live/i.test(bt)) isLive = true;
        else if (/^\d+:\d+/.test(bt)) durText = bt;
      }
      if (!durText && ov?.text) durText = asText(ov.text);
    }
    const viewsStr = row1.find((x) => /view|\d+[KMB]?$/i.test(x)) || '';
    const pubStr = row1.find((x) => /ago|streamed/i.test(x)) || (row1.length > 1 ? row1[1] : '');
    const channelAvatar =
      item.metadata?.image?.avatar?.image?.[0]?.url ||
      item.metadata?.image?.image?.[0]?.url ||
      null;
    const channelId =
      item.metadata?.image?.renderer_context?.command_context?.on_tap?.payload?.browseId || null;

    return {
      id,
      title,
      thumbnail: pickThumb(item) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration_secs: parseDurationText(durText),
      channel_id: channelId,
      channel_name: row0[0] || null,
      channel_avatar: channelAvatar,
      view_count: parseCompactCount(viewsStr),
      published_text: pubStr || null,
      is_live: isLive || item.content_image?.overlays?.some((o) => o?.style === 'LIVE') || false,
      is_short: ctype === 'SHORTS',
    };
  }

  if (
    t === 'Video' ||
    t === 'CompactVideo' ||
    t === 'GridVideo' ||
    t === 'PlaylistVideo' ||
    t === 'PlaylistPanelVideo'
  ) {
    const id = item.id || item.video_id || '';
    const title = asText(item.title);
    if (!id || !title) return null;
    const durSecs =
      typeof item.duration?.seconds === 'number' && item.duration.seconds > 0
        ? Math.round(item.duration.seconds)
        : parseDurationText(item.duration?.text || item.length_text);
    const isLive = Boolean(item.is_live || item.badges?.some?.((b) => /live/i.test(asText(b))));
    return {
      id,
      title,
      thumbnail: pickThumb(item) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration_secs: isLive ? null : durSecs,
      channel_id: item.author?.id || item.author?.channel_id || null,
      channel_name: asText(item.author?.name) || null,
      channel_avatar: item.author?.thumbnails?.[0]?.url || null,
      view_count: parseCompactCount(item.view_count || item.short_view_count),
      published_text: asText(item.published) || null,
      is_live: isLive,
      is_short: Boolean(item.is_short),
    };
  }

  if (t === 'ShortsLockupView' || t === 'ReelItem') {
    const id = item.on_tap_endpoint?.payload?.videoId || item.id || item.video_id || '';
    const title = asText(item.overlay_metadata?.primary_text || item.headline || item.title);
    if (!id || !title) return null;
    return {
      id,
      title,
      thumbnail:
        item.thumbnail?.[0]?.url ||
        item.thumbnails?.[0]?.url ||
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration_secs: null,
      channel_id: null,
      channel_name: null,
      channel_avatar: null,
      view_count: parseCompactCount(item.overlay_metadata?.secondary_text || item.views),
      published_text: null,
      is_live: false,
      is_short: true,
    };
  }

  return null;
}

function collectVideos(items) {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(items) ? items : [];
  for (const item of list) {
    if (item?.type === 'ReelShelf' || item?.type === 'Shelf' || item?.type === 'RichSection') {
      const nested = item.items || item.contents || item.content?.items || [];
      for (const nv of collectVideos(nested)) {
        if (!seen.has(nv.id)) {
          seen.add(nv.id);
          out.push(nv);
        }
      }
      continue;
    }
    const v = mapVideoItem(item);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  }
  return out;
}

function mapChannelHit(item) {
  if (!item || item.type !== 'Channel') return null;
  const id = item.id || item.author?.id || '';
  const name = asText(item.author?.name || item.title);
  if (!id || !name) return null;
  return {
    id,
    name,
    handle: asText(item.subscriber_count) || null,
    avatar: item.author?.thumbnails?.[0]?.url || item.thumbnails?.[0]?.url || null,
    subscriber_count: parseCompactCount(item.video_count || item.subscriber_count),
  };
}

function collectChannels(items) {
  const out = [];
  const seen = new Set();
  for (const item of items || []) {
    const ch = mapChannelHit(item);
    if (ch && !seen.has(ch.id)) {
      seen.add(ch.id);
      out.push(ch);
    }
  }
  return out;
}

async function handleSuggestions(q) {
  if (!q.trim()) return [];
  const yt = await getYt();
  const list = await yt.getSearchSuggestions(q);
  return Array.isArray(list) ? list.filter((s) => typeof s === 'string') : [];
}

const DISCOVER_QUERIES = ['music trending', 'tech gaming news', 'popular podcasts', 'live concerts'];

async function handleHome(nextToken) {
  const yt = await getYt();
  if (nextToken && sessions.has(nextToken)) {
    const state = sessions.get(nextToken);
    if (state.kind === 'feed' && state.feed?.has_continuation) {
      const nextFeed = await state.feed.getContinuation();
      const videos = collectVideos(nextFeed.videos || nextFeed.contents || []);
      const next = nextFeed.has_continuation
        ? storeSession({ kind: 'feed', feed: nextFeed })
        : null;
      return { videos, source: state.source, next_page: next };
    }
    if (state.kind === 'discover') {
      const idx = state.idx || 0;
      if (idx < DISCOVER_QUERIES.length) {
        const res = await yt.search(DISCOVER_QUERIES[idx], { type: 'video', sort_by: 'relevance' });
        const videos = collectVideos(res.videos || res.results || []);
        const next = idx + 1 < DISCOVER_QUERIES.length
          ? storeSession({ kind: 'discover', idx: idx + 1 })
          : null;
        return { videos, source: 'discover', next_page: next };
      }
      return { videos: [], source: 'discover', next_page: null };
    }
  }

  try {
    const feed = await yt.getHomeFeed();
    const videos = collectVideos(feed.videos || feed.contents || []);
    if (videos.length > 0) {
      const next = feed.has_continuation ? storeSession({ kind: 'feed', feed, source: 'trending' }) : null;
      return { videos, source: 'trending', next_page: next };
    }
  } catch {
    // Fall through to discover pool when anonymous home feed is empty.
  }

  // Try Trending browse first, then category discover search.
  const results = await Promise.allSettled([
    yt.search(DISCOVER_QUERIES[0], { type: 'video' }),
    yt.search(DISCOVER_QUERIES[1], { type: 'video' }),
  ]);
  const merged = [];
  const seen = new Set();
  for (const r of results) {
    if (r.status === 'fulfilled') {
      for (const v of collectVideos(r.value.videos || r.value.results || [])) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          merged.push(v);
        }
      }
    }
  }
  if (merged.length === 0) throw new Error('YouTube.js home feed returned 0 videos');
  const next = storeSession({ kind: 'discover', idx: 2 });
  return { videos: merged, source: 'discover', next_page: next };
}

function searchFiltersFor(filter) {
  switch (filter) {
    case 'videos':
      return { type: 'video' };
    case 'channels':
      return { type: 'channel' };
    case 'newest':
      return { type: 'video', sort_by: 'upload_date' };
    case 'views':
      return { type: 'video', sort_by: 'view_count' };
    case 'today':
      return { type: 'video', upload_date: 'today' };
    case 'short':
      return { type: 'video', duration: 'short' };
    case 'long':
      return { type: 'video', duration: 'long' };
    case 'live':
      return { type: 'video', features: ['live'] };
    default:
      return { type: 'all' };
  }
}

async function handleSearch(q, filter = 'all', nextToken = null) {
  const yt = await getYt();
  if (nextToken && sessions.has(nextToken)) {
    const prev = sessions.get(nextToken);
    if (prev?.has_continuation) {
      const cont = await prev.getContinuation();
      const videos = collectVideos(cont.videos || cont.results || []);
      const channels = collectChannels(cont.channels || cont.results || []);
      const next = cont.has_continuation ? storeSession(cont) : null;
      return { videos, channels, corrected_query: null, next_page: next };
    }
  }

  const res = await yt.search(q, searchFiltersFor(filter));
  const videos = collectVideos(res.videos || res.results || []);
  const channels = collectChannels(res.channels || res.results || []);
  const next = res.has_continuation ? storeSession(res) : null;
  const corrected = res.corrected_query ? asText(res.corrected_query) || null : null;
  return {
    videos,
    channels,
    corrected_query: corrected,
    next_page: next,
  };
}

async function handleDetails(videoId) {
  const id = normalizeVideoId(videoId);
  const yt = await getYt();
  let info = null;
  for (const fetcher of [
    () => yt.getInfo(id),
    () => yt.getBasicInfo(id, { client: 'MWEB' }),
    () => yt.getBasicInfo(id, { client: 'TV_EMBEDDED' }),
    () => yt.getBasicInfo(id, { client: 'IOS' }),
  ]) {
    try {
      const candidate = await fetcher();
      if (candidate?.basic_info?.title) {
        info = candidate;
        break;
      }
      if (!info) info = candidate;
    } catch {
      /* try next client */
    }
  }
  if (!info) {
    throw new Error(`Could not resolve details for ${id}`);
  }

  const bi = info.basic_info || {};
  const owner = info.secondary_info?.owner;
  const channelId = bi.channel_id || owner?.author?.id || '';
  const channelName = bi.channel?.name || owner?.author?.name || 'Unknown';
  const channelAvatar = owner?.author?.thumbnails?.[0]?.url || null;
  const subscriberCount = parseCompactCount(owner?.subscriber_count);
  const viewCount = Number(bi.view_count || 0) || 0;
  const likeCount = typeof bi.like_count === 'number' ? bi.like_count : null;
  const publishedText =
    asText(info.primary_info?.published) ||
    asText(info.primary_info?.relative_date) ||
    null;
  const recommended = collectVideos(info.watch_next_feed || []);

  return {
    id,
    title: bi.title || 'Untitled',
    description: info.secondary_info?.description?.text || bi.short_description || '',
    channel_id: channelId,
    channel_name: channelName,
    channel_avatar: channelAvatar,
    subscriber_count: subscriberCount,
    view_count: viewCount,
    like_count: likeCount,
    published_text: publishedText,
    is_live: Boolean(bi.is_live),
    recommended,
  };
}

function qualityLabel(fmt) {
  if (fmt.quality_label) return fmt.quality_label;
  if (fmt.height > 0) return `${fmt.height}p`;
  return fmt.quality || 'auto';
}

async function mapStreamingData(yt, info, dtoAccum) {
  const sd = info?.streaming_data;
  if (!sd) return;

  const decipher = async (fmt) => {
    try {
      return await fmt.decipher(yt.session.player);
    } catch {
      return fmt.url || null;
    }
  };

  const allVideo = [...(sd.formats || []), ...(sd.adaptive_formats || [])].filter((f) => f.has_video);
  const allAudio = (sd.adaptive_formats || []).filter((f) => f.has_audio && !f.has_video);

  await Promise.all(
    allVideo.map(async (f) => {
      const url = await decipher(f);
      if (!url) return;
      const key = `${f.itag || 0}:${Boolean(f.has_audio)}:${f.mime_type || ''}`;
      if (dtoAccum.seenVideo.has(key)) return;
      dtoAccum.seenVideo.add(key);
      const dto = {
        url,
        itag: f.itag || 0,
        quality: qualityLabel(f),
        width: f.width || 0,
        height: f.height || 0,
        fps: f.fps || 30,
        mime: f.mime_type || 'video/mp4',
        bitrate: f.bitrate || f.average_bitrate || 0,
        has_audio: Boolean(f.has_audio),
      };
      if (dto.has_audio) dtoAccum.videoStreams.push(dto);
      else dtoAccum.videoOnlyStreams.push(dto);
    }),
  );

  await Promise.all(
    allAudio.map(async (f) => {
      const url = await decipher(f);
      if (!url) return;
      const key = `${f.itag || 0}:${f.mime_type || ''}:${f.language || ''}`;
      if (dtoAccum.seenAudio.has(key)) return;
      dtoAccum.seenAudio.add(key);
      dtoAccum.audioStreams.push({
        url,
        mime: f.mime_type || 'audio/mp4',
        bitrate: f.bitrate || f.average_bitrate || 0,
        language: f.language || null,
        is_original: f.is_original ?? !f.is_dubbed,
        is_default: f.is_original ?? !f.is_dubbed,
      });
    }),
  );

  if (!dtoAccum.hlsManifestUrl && sd.hls_manifest_url) {
    dtoAccum.hlsManifestUrl = sd.hls_manifest_url;
  }
  if (!dtoAccum.durationSecs && typeof info.basic_info?.duration === 'number' && info.basic_info.duration > 0) {
    dtoAccum.durationSecs = Math.round(info.basic_info.duration);
  }
  if (sd.expires_in_seconds) {
    dtoAccum.expires = Number(sd.expires_in_seconds) || 21600;
  }
}

async function handleStreams(videoId) {
  const id = normalizeVideoId(videoId);
  const yt = await getYt();
  const accum = {
    videoStreams: [],
    videoOnlyStreams: [],
    audioStreams: [],
    seenVideo: new Set(),
    seenAudio: new Set(),
    hlsManifestUrl: null,
    durationSecs: null,
    expires: 21600,
  };

  // Query MWEB (progressive MP4 on nearly all videos), IOS (HD adaptive + HLS),
  // and ANDROID concurrently so streams start in ~0.3s without forced ffmpeg remuxing.
  let lastErr = 'no playable streams';
  const primary = await Promise.allSettled([
    yt.getBasicInfo(id, { client: 'MWEB' }),
    yt.getBasicInfo(id, { client: 'IOS' }),
    yt.getBasicInfo(id, { client: 'ANDROID' }),
  ]);
  for (const res of primary) {
    if (res.status === 'fulfilled') {
      await mapStreamingData(yt, res.value, accum);
    } else {
      lastErr = res.reason?.message || String(res.reason);
    }
  }

  const haveAdaptive = accum.videoOnlyStreams.length > 0 && accum.audioStreams.length > 0;
  const haveProgressive = accum.videoStreams.length > 0;
  if (!haveProgressive || (!haveAdaptive && !accum.hlsManifestUrl)) {
    for (const client of ['WEB', 'TV_EMBEDDED', 'TV']) {
      try {
        const info = await yt.getBasicInfo(id, { client });
        await mapStreamingData(yt, info, accum);
        const nowAdaptive = accum.videoOnlyStreams.length > 0 && accum.audioStreams.length > 0;
        const nowProg = accum.videoStreams.length > 0;
        if (nowProg && (nowAdaptive || accum.hlsManifestUrl)) {
          break;
        }
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }
  }

  const progressive =
    accum.videoStreams
      .filter((s) => s.height <= 720)
      .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)[0] ||
    accum.videoStreams.sort((a, b) => a.height - b.height)[0] ||
    null;

  const usable =
    Boolean(progressive) ||
    accum.videoStreams.length > 0 ||
    (accum.videoOnlyStreams.length > 0 && accum.audioStreams.length > 0) ||
    Boolean(accum.hlsManifestUrl);

  if (!usable) {
    throw new Error(`YouTube.js streams failed for ${id}: ${lastErr}`);
  }

  return {
    progressive,
    video_streams: accum.videoStreams,
    video_only_streams: accum.videoOnlyStreams,
    audio_streams: accum.audioStreams,
    hls_manifest_url: accum.hlsManifestUrl,
    expires_in_seconds: accum.expires,
    duration_secs: accum.durationSecs,
  };
}

function upgradeMusicThumb(url, id) {
  if (!url) return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
  // yt3.googleusercontent.com rate-limits bulk anonymous requests with 429/ORB;
  // i.ytimg.com video art loads reliably at high resolution everywhere.
  if (url.includes('yt3.googleusercontent.com/') && id) {
    return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  }
  return url;
}

function mapSongItem(item) {
  if (!item || typeof item !== 'object') return null;
  const id = item.id || item.video_id || '';
  if (!id || id.length !== 11) return null;
  const title = asText(item.title);
  if (!title) return null;
  const artistsArr = Array.isArray(item.artists) ? item.artists : item.author ? [item.author] : [];
  const artist =
    artistsArr.map((a) => asText(a?.name || a)).filter(Boolean).join(', ') ||
    asText(item.subtitle) ||
    'Artist';
  const artistId = artistsArr[0]?.channel_id || artistsArr[0]?.id || null;
  const album = asText(item.album?.name || item.album) || null;
  const rawThumb =
    item.thumbnail?.contents?.[0]?.url ||
    (Array.isArray(item.thumbnail) ? item.thumbnail[0]?.url : null) ||
    item.thumbnails?.[0]?.url ||
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  const durSecs =
    typeof item.duration?.seconds === 'number' && item.duration.seconds > 0
      ? Math.round(item.duration.seconds)
      : parseDurationText(item.duration?.text || item.duration);
  return {
    id,
    title,
    artist,
    artist_id: artistId,
    album,
    thumbnail: upgradeMusicThumb(rawThumb, id),
    duration_secs: durSecs,
    plays_text: album || null,
  };
}

function collectSongs(items) {
  const out = [];
  const seen = new Set();
  for (const item of items || []) {
    const s = mapSongItem(item);
    if (s && !seen.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

async function handleMusicSearch(q) {
  const clean = String(q || '').trim();
  if (!clean) return [];
  const yt = await getYt();
  const res = await yt.music.search(clean, { type: 'song' });
  const list = res.songs?.contents || res.results || [];
  const songs = collectSongs(list);
  if (songs.length > 0) return songs;
  // Secondary search without strict song shelf if needed, filtering shorts/long docs
  const anyRes = await yt.music.search(clean);
  const all = collectSongs(anyRes.songs?.contents || anyRes.results || []);
  return all;
}

async function handleMusicHome(seedsCsv = '') {
  const yt = await getYt();
  const seeds = String(seedsCsv || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length === 11);

  const queries = [
    { title: 'Quick Picks', q: 'trending global top songs' },
    { title: 'Bollywood & Desi Hits', q: 'hindi bollywood hit songs' },
    { title: 'Chill & Lofi Vibes', q: 'chill lofi acoustic songs' },
  ];

  const [recsRes, ...feedResults] = await Promise.allSettled([
    seeds.length ? handleMusicRecommend(seeds.join(',')) : Promise.resolve([]),
    ...queries.map((item) => yt.music.search(item.q, { type: 'song' })),
  ]);

  const sections = [];
  if (recsRes.status === 'fulfilled' && recsRes.value.length > 0) {
    sections.push({
      title: 'Recommended For You',
      songs: recsRes.value.slice(0, 16),
    });
  }

  queries.forEach((item, idx) => {
    const r = feedResults[idx];
    if (r?.status === 'fulfilled') {
      const songs = collectSongs(r.value.songs?.contents || r.value.results || []).slice(0, 16);
      if (songs.length > 0) {
        sections.push({ title: item.title, songs });
      }
    }
  });

  if (sections.length === 0) {
    throw new Error('YouTube.js music home returned 0 songs');
  }
  return { sections };
}

async function handleMusicRecommend(seedsCsv = '') {
  const yt = await getYt();
  const seeds = String(seedsCsv || '')
    .split(',')
    .map((s) => normalizeVideoId(s))
    .filter((s) => s.length === 11);
  if (seeds.length === 0) {
    return handleMusicSearch('popular hit songs');
  }

  const seen = new Set(seeds);
  const out = [];
  const calls = await Promise.allSettled(seeds.slice(0, 3).map((id) => yt.music.getUpNext(id)));
  for (const r of calls) {
    if (r.status === 'fulfilled') {
      const items = r.value?.contents || [];
      for (const s of collectSongs(items)) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          out.push(s);
        }
      }
    }
  }
  if (out.length === 0) {
    return handleMusicSearch('top hits songs');
  }
  return out.slice(0, 30);
}

async function handleChannel(channelIdOrHandle, nextToken = null) {
  const yt = await getYt();
  if (nextToken && sessions.has(nextToken)) {
    const state = sessions.get(nextToken);
    if (state.tab?.has_continuation) {
      const nextTab = await state.tab.getContinuation();
      const videos = collectVideos(nextTab.videos || nextTab.contents || []);
      const next = nextTab.has_continuation
        ? storeSession({ ...state, tab: nextTab })
        : null;
      return {
        ...state.meta,
        videos,
        next_page: next,
      };
    }
  }

  let resolvedId = String(channelIdOrHandle || '').trim();
  if (resolvedId.startsWith('@') || resolvedId.includes('youtube.com/')) {
    const targetUrl = resolvedId.startsWith('http')
      ? resolvedId
      : `https://www.youtube.com/${resolvedId}`;
    const ep = await yt.resolveURL(targetUrl);
    if (ep?.payload?.browseId) resolvedId = ep.payload.browseId;
  }

  const ch = await yt.getChannel(resolvedId);
  const tab = await ch.getVideos();
  const metaRows = ch.header?.content?.metadata?.metadata_rows || [];
  let subscriberCount = null;
  let videoCount = null;
  for (const row of metaRows) {
    for (const part of row?.metadata_parts || []) {
      const txt = asText(part?.text);
      if (/subscriber/i.test(txt)) subscriberCount = parseCompactCount(txt);
      else if (/video/i.test(txt)) videoCount = parseCompactCount(txt);
    }
  }

  const vanity = ch.metadata?.vanity_channel_url || '';
  const handle = vanity.includes('@') ? '@' + vanity.split('@').pop() : null;
  const meta = {
    id: ch.metadata?.external_id || resolvedId,
    name: ch.metadata?.title || 'Channel',
    handle,
    avatar: ch.metadata?.avatar?.[0]?.url || null,
    banner: ch.header?.content?.banner?.image?.[0]?.url || null,
    subscriber_count: subscriberCount,
    video_count: videoCount,
    description: ch.metadata?.description || '',
  };

  const videos = collectVideos(tab.videos || tab.contents || []);
  const next = tab.has_continuation ? storeSession({ meta, tab }) : null;
  return {
    ...meta,
    videos,
    next_page: next,
  };
}

async function runSelfTest() {
  const [sug, home, srch, det, str, ch] = await Promise.all([
    handleSuggestions('rust'),
    handleHome(null),
    handleSearch('music', 'all', null),
    handleDetails('dQw4w9WgXcQ'),
    handleStreams('dQw4w9WgXcQ'),
    handleChannel('UCuAXFkgsw1L7xaCfnd5JJOw', null),
  ]);
  console.log(
    JSON.stringify(
      {
        ok: true,
        suggestions: sug.length,
        home: home.videos.length,
        search: srch.videos.length,
        details: det.title,
        progressive: str.progressive?.quality || null,
        video_only: str.video_only_streams.length,
        audio: str.audio_streams.length,
        channel: ch.name,
        channel_videos: ch.videos.length,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

if (process.argv.includes('--selftest')) {
  runSelfTest().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  const portArgIdx = process.argv.indexOf('--port');
  const requestedPort =
    portArgIdx >= 0 && process.argv[portArgIdx + 1]
      ? Number.parseInt(process.argv[portArgIdx + 1], 10)
      : Number.parseInt(process.env.TUBEORA_WORKER_PORT || '0', 10) || 0;

  const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Range',
  };

  const server = http.createServer(async (req, res) => {
    if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const p = url.searchParams;
      const rawPath = url.pathname;
      const route = rawPath.startsWith('/api/') ? rawPath.slice(4) : rawPath;
      let payload;
      switch (route) {
        case '/health':
          payload = { ok: true, engine: 'youtube.js' };
          break;
        case '/capabilities':
          payload = { ok: true, has_ffmpeg: false, has_youtubejs: true, has_ytdlp: false, port: 0 };
          break;
        case '/suggestions':
          payload = await handleSuggestions(p.get('q') || '');
          break;
        case '/home':
          payload = await handleHome(p.get('next') || null);
          break;
        case '/search':
          payload = await handleSearch(
            p.get('q') || '',
            p.get('filter') || 'all',
            p.get('next') || null,
          );
          break;
        case '/details':
          payload = await handleDetails(p.get('id') || '');
          break;
        case '/streams':
          payload = await handleStreams(p.get('id') || '');
          break;
        case '/channel':
          payload = await handleChannel(p.get('id') || '', p.get('next') || null);
          break;
        case '/music/home':
          payload = await handleMusicHome(p.get('seeds') || '');
          break;
        case '/music/search':
          payload = await handleMusicSearch(p.get('q') || '');
          break;
        case '/music/recommend':
          payload = await handleMusicRecommend(p.get('seeds') || '');
          break;
        default:
          res.writeHead(404, { ...CORS_HEADERS, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'not found' }));
          return;
      }
      const body = JSON.stringify(payload);
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
    } catch (err) {
      const msg = err?.message || String(err);
      if (/session|player|invalid/i.test(msg)) {
        void getYt(true).catch(() => {});
      }
      const body = JSON.stringify({ error: msg });
      res.writeHead(502, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
    }
  });

  server.listen(requestedPort, '127.0.0.1', () => {
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      process.stdout.write(`READY ${addr.port}\n`);
    }
  });

  // Exit cleanly when the Rust parent closes stdin (ephemeral child mode).
  if (requestedPort === 0) {
    process.stdin.resume();
    process.stdin.on('end', () => process.exit(0));
    process.stdin.on('close', () => process.exit(0));
  }
}
