//! youtube-core: the pure-Rust YouTube engine for PlayoraTube (working name).
//!
//! Wraps RustyPipe (the Rust InnerTube client inspired by NewPipe) behind
//! small, stable DTOs so the Tauri frontend never depends on RustyPipe's
//! internal model types. Core capabilities: search suggestions, search,
//! trending/browse, video details (+ recommendations), player streams,
//! channel videos.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use futures::future::join_all;
use rustypipe::client::RustyPipe;
use rustypipe::model::paginator::Paginator;
use rustypipe::model::richtext::ToPlaintext;
use rustypipe::param::{Country, Language};
use rustypipe::model::{Thumbnail, VideoItem, YouTubeItem};
use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("rustypipe error: {0}")]
    RustyPipe(#[from] rustypipe::error::Error),
    #[error("core init error: {0}")]
    Init(String),
}

pub type CoreResult<T> = Result<T, CoreError>;

// ---------- DTOs (the JSON contract with the frontend) ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoDto {
    pub id: String,
    pub title: String,
    pub thumbnail: Option<String>,
    pub duration_secs: Option<u32>,
    pub channel_id: Option<String>,
    pub channel_name: Option<String>,
    pub channel_avatar: Option<String>,
    pub view_count: Option<u64>,
    pub published_text: Option<String>,
    pub is_live: bool,
    pub is_short: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HomeDto {
    pub videos: Vec<VideoDto>,
    /// "trending" (real YouTube trending) or "discover" (category-search mix fallback)
    pub source: String,
    /// Opaque continuation for the next Home page; null when exhausted.
    #[serde(default)]
    pub next_page: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelHitDto {
    pub id: String,
    pub name: String,
    pub handle: Option<String>,
    pub avatar: Option<String>,
    pub subscriber_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchDto {
    pub videos: Vec<VideoDto>,
    pub channels: Vec<ChannelHitDto>,
    pub corrected_query: Option<String>,
    #[serde(default)]
    pub next_page: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoDetailsDto {
    pub id: String,
    pub title: String,
    pub description: String,
    pub channel_id: String,
    pub channel_name: String,
    pub channel_avatar: Option<String>,
    pub subscriber_count: Option<u64>,
    pub view_count: u64,
    pub like_count: Option<u32>,
    pub published_text: Option<String>,
    pub is_live: bool,
    pub recommended: Vec<VideoDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamDto {
    pub url: String,
    pub itag: u32,
    pub quality: String,
    pub width: u32,
    pub height: u32,
    pub fps: u8,
    pub mime: String,
    pub bitrate: u32,
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioStreamDto {
    pub url: String,
    pub mime: String,
    pub bitrate: u32,
    /// Fix G18: track language ("en", "de", …) when YouTube
    /// reports multiple audio tracks.
    pub language: Option<String>,
    /// True for the video's original audio (never an auto-dub).
    /// Single-track videos report no track → original.
    pub is_original: bool,
    /// YouTube's default track for the fetching client.
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerStreamsDto {
    /// Best progressive (audio+video) stream for plain HTML5 playback, if any.
    pub progressive: Option<StreamDto>,
    pub video_streams: Vec<StreamDto>,
    pub video_only_streams: Vec<StreamDto>,
    pub audio_streams: Vec<AudioStreamDto>,
    pub hls_manifest_url: Option<String>,
    pub expires_in_seconds: u32,
    #[serde(default)]
    pub duration_secs: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelDto {
    pub id: String,
    pub name: String,
    pub handle: Option<String>,
    pub avatar: Option<String>,
    pub banner: Option<String>,
    pub subscriber_count: Option<u64>,
    pub video_count: Option<u64>,
    pub description: String,
    pub videos: Vec<VideoDto>,
    #[serde(default)]
    pub next_page: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SongDto {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub artist_id: Option<String>,
    pub album: Option<String>,
    pub thumbnail: Option<String>,
    pub duration_secs: Option<u32>,
    pub plays_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MusicSectionDto {
    pub title: String,
    pub songs: Vec<SongDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MusicHomeDto {
    pub sections: Vec<MusicSectionDto>,
}

// ---------- Mapping helpers ----------

fn best_thumb(thumbs: &[Thumbnail]) -> Option<String> {
    thumbs
        .iter()
        .max_by_key(|t| t.width)
        .map(|t| t.url.clone())
}

/// Normalize a video ID or YouTube watch/shorts/live/youtu.be URL into a bare video ID.
pub fn normalize_video_id(input: &str) -> String {
    let trimmed = input.trim();
    if !trimmed.contains("://") && !trimmed.contains('/') && !trimmed.contains('?') {
        return trimmed.to_string();
    }
    if let Some(idx) = trimmed.find("v=") {
        let rest = &trimmed[idx + 2..];
        let id = rest.split(['&', '#', '/']).next().unwrap_or("");
        if !id.is_empty() {
            return id.to_string();
        }
    }
    for marker in ["youtu.be/", "/shorts/", "/live/", "/embed/"] {
        if let Some(idx) = trimmed.find(marker) {
            let rest = &trimmed[idx + marker.len()..];
            let id = rest.split(['?', '&', '#', '/']).next().unwrap_or("");
            if !id.is_empty() {
                return id.to_string();
            }
        }
    }
    trimmed.to_string()
}

/// Normalize a channel ID, @handle, or YouTube channel URL into an identifier RustyPipe accepts.
pub fn normalize_channel_id(input: &str) -> String {
    let trimmed = input.trim();
    if let Some(idx) = trimmed.find("/channel/") {
        let rest = &trimmed[idx + "/channel/".len()..];
        let id = rest.split(['?', '&', '#', '/']).next().unwrap_or("");
        if !id.is_empty() {
            return id.to_string();
        }
    }
    trimmed.to_string()
}

fn video_dto(v: &VideoItem) -> VideoDto {
    VideoDto {
        id: v.id.clone(),
        title: v.name.clone(),
        thumbnail: best_thumb(&v.thumbnail),
        duration_secs: v.duration,
        channel_id: v
            .channel
            .as_ref()
            .map(|c| c.id.clone())
            .filter(|id| !id.is_empty()),
        channel_name: v.channel.as_ref().map(|c| c.name.clone()),
        channel_avatar: v.channel.as_ref().and_then(|c| best_thumb(&c.avatar)),
        view_count: v.view_count,
        published_text: v.publish_date_txt.clone(),
        is_live: v.is_live,
        is_short: v.is_short,
    }
}

// ---------- Core ----------

struct HomePool {
    paginator: Paginator<YouTubeItem>,
    buffer: VecDeque<VideoDto>,
}

struct HomeFeedState {
    pools: Vec<HomePool>,
    seen: HashSet<String>,
    source: String,
    discover_started: bool,
}

struct SessionStore<V> {
    map: HashMap<String, V>,
    order: VecDeque<String>,
}

impl<V> Default for SessionStore<V> {
    fn default() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }
}

impl<V> SessionStore<V> {
    fn insert(&mut self, token: String, state: V) {
        if !self.map.contains_key(&token) {
            while self.order.len() >= 16 {
                if let Some(oldest) = self.order.pop_front() {
                    self.map.remove(&oldest);
                }
            }
            self.order.push_back(token.clone());
        }
        self.map.insert(token, state);
    }

    fn remove(&mut self, token: &str) -> Option<V> {
        let removed = self.map.remove(token);
        if removed.is_some() {
            self.order.retain(|t| t != token);
        }
        removed
    }
}

struct ChannelPageState {
    channel_id: String,
    channel_name: String,
    channel_avatar: Option<String>,
    paginator: Paginator<VideoItem>,
}

pub struct Core {
    rp: RustyPipe,
    home_pages: Mutex<SessionStore<HomeFeedState>>,
    search_pages: Mutex<SessionStore<Paginator<YouTubeItem>>>,
    channel_pages: Mutex<SessionStore<ChannelPageState>>,
    next_page_id: AtomicU64,
}

impl Core {
    /// `storage_dir` lets RustyPipe cache deobfuscation data between runs.
    pub fn new(storage_dir: Option<PathBuf>) -> CoreResult<Self> {
        // Country IN + English matches the verified spike configuration.
        let mut builder = RustyPipe::builder().country(Country::In).lang(Language::En);
        if let Some(dir) = storage_dir {
            builder = builder.storage_dir(dir);
        }
        let rp = builder
            .build()
            .map_err(|e| CoreError::Init(e.to_string()))?;
        Ok(Self {
            rp,
            home_pages: Mutex::new(SessionStore::default()),
            search_pages: Mutex::new(SessionStore::default()),
            channel_pages: Mutex::new(SessionStore::default()),
            next_page_id: AtomicU64::new(1),
        })
    }

    fn next_token(&self, prefix: &str) -> String {
        let id = self.next_page_id.fetch_add(1, Ordering::Relaxed);
        format!("{prefix}-{id}")
    }

    pub async fn search_suggestions(&self, query: &str) -> CoreResult<Vec<String>> {
        Ok(self.rp.query().search_suggestion(query).await?)
    }

    pub async fn search(&self, query: &str, filter: &str) -> CoreResult<SearchDto> {
        self.search_page(query, filter, None).await
    }

    pub async fn search_page(
        &self,
        query: &str,
        filter: &str,
        next_page: Option<&str>,
    ) -> CoreResult<SearchDto> {
        if let Some(token) = next_page.filter(|t| !t.is_empty()) {
            let paginator = self
                .search_pages
                .lock()
                .expect("search pages mutex poisoned")
                .remove(token);
            if let Some(pag) = paginator {
                let next_res = pag.next(&self.rp.query()).await?;
                if let Some(next_pag) = next_res {
                    let mut videos = Vec::new();
                    let mut channels = Vec::new();
                    for item in &next_pag.items {
                        match item {
                            YouTubeItem::Video(v) => videos.push(video_dto(v)),
                            YouTubeItem::Channel(c) => channels.push(ChannelHitDto {
                                id: c.id.clone(),
                                name: c.name.clone(),
                                handle: c.handle.clone(),
                                avatar: best_thumb(&c.avatar),
                                subscriber_count: c.subscriber_count,
                            }),
                            YouTubeItem::Playlist(_) => {}
                        }
                    }
                    let next_tok = if next_pag.ctoken.is_some() {
                        self.search_pages
                            .lock()
                            .expect("search pages mutex poisoned")
                            .insert(token.to_string(), next_pag);
                        Some(token.to_string())
                    } else {
                        None
                    };
                    return Ok(SearchDto {
                        videos,
                        channels,
                        corrected_query: None,
                        next_page: next_tok,
                    });
                }
                return Ok(SearchDto {
                    videos: Vec::new(),
                    channels: Vec::new(),
                    corrected_query: None,
                    next_page: None,
                });
            }
        }

        // Fix G8: search filter chips map onto RustyPipe's
        // SearchFilter (server-side filtering/sorting).
        use rustypipe::param::search_filter::{
            Feature, ItemType, Length, Order, SearchFilter, UploadDate,
        };
        let f = SearchFilter::new();
        let f = match filter {
            "videos" => f.item_type(ItemType::Video),
            "channels" => f.item_type(ItemType::Channel),
            "newest" => f.sort(Order::Date),
            "views" => f.sort(Order::Views),
            "today" => f.date(UploadDate::Day),
            "short" => f.length(Length::Short),
            "long" => f.length(Length::Long),
            "live" => f.feature(Feature::IsLive),
            _ => f,
        };
        let res = self.rp.query().search_filter::<YouTubeItem, _>(query, &f).await?;
        let mut videos = Vec::new();
        let mut channels = Vec::new();
        for item in &res.items.items {
            match item {
                YouTubeItem::Video(v) => videos.push(video_dto(v)),
                YouTubeItem::Channel(c) => channels.push(ChannelHitDto {
                    id: c.id.clone(),
                    name: c.name.clone(),
                    handle: c.handle.clone(),
                    avatar: best_thumb(&c.avatar),
                    subscriber_count: c.subscriber_count,
                }),
                YouTubeItem::Playlist(_) => {}
            }
        }
        let next_page = if res.items.ctoken.is_some() {
            let tok = self.next_token("search");
            self.search_pages
                .lock()
                .expect("search pages mutex poisoned")
                .insert(tok.clone(), res.items);
            Some(tok)
        } else {
            None
        };
        Ok(SearchDto {
            videos,
            channels,
            corrected_query: res.corrected_query,
            next_page,
        })
    }

    pub async fn trending(&self) -> CoreResult<Vec<VideoDto>> {
        let items = self.rp.query().trending().await?;
        Ok(items.iter().map(video_dto).collect())
    }

    async fn discover_pools(&self) -> Vec<HomePool> {
        const CATEGORIES: [&str; 5] = ["music", "gaming", "technology", "comedy", "news"];
        let q = self.rp.query();
        let results = join_all(
            CATEGORIES
                .iter()
                .map(|cat| q.search::<YouTubeItem, _>(*cat)),
        )
        .await;
        let mut pools = Vec::new();
        for res in results.into_iter().flatten() {
            let paginator = res.items;
            let buffer = paginator
                .items
                .iter()
                .filter_map(|item| match item {
                    YouTubeItem::Video(v) if !v.is_live => Some(video_dto(v)),
                    _ => None,
                })
                .collect();
            pools.push(HomePool { paginator, buffer });
        }
        pools
    }

    async fn refill_pool(&self, pool: &mut HomePool) -> bool {
        if !pool.buffer.is_empty() {
            return true;
        }
        match pool.paginator.next(&self.rp.query()).await {
            Ok(Some(next)) => {
                pool.buffer = next
                    .items
                    .iter()
                    .filter_map(|item| match item {
                        YouTubeItem::Video(v) if !v.is_live => Some(video_dto(v)),
                        _ => None,
                    })
                    .collect();
                pool.paginator = next;
                !pool.buffer.is_empty() || pool.paginator.ctoken.is_some()
            }
            _ => false,
        }
    }

    async fn fill_home_page(&self, state: &mut HomeFeedState, target: usize) -> Vec<VideoDto> {
        if !state.discover_started {
            state.pools = self.discover_pools().await;
            state.discover_started = true;
            if state.source == "trending" {
                state.source = "discover".to_string();
            }
        }
        let mut videos = Vec::new();
        while videos.len() < target {
            let mut progressed = false;
            for pool in &mut state.pools {
                if videos.len() >= target {
                    break;
                }
                if pool.buffer.is_empty() {
                    let _ = self.refill_pool(pool).await;
                }
                while let Some(video) = pool.buffer.pop_front() {
                    progressed = true;
                    if state.seen.insert(video.id.clone()) {
                        videos.push(video);
                        break;
                    }
                }
            }
            if !progressed {
                break;
            }
        }
        videos
    }

    fn home_has_more(state: &HomeFeedState) -> bool {
        !state.discover_started
            || state
                .pools
                .iter()
                .any(|pool| !pool.buffer.is_empty() || pool.paginator.ctoken.is_some())
    }

    fn store_home_state(&self, state: HomeFeedState) -> Option<String> {
        if !Self::home_has_more(&state) {
            return None;
        }
        let token = self.next_token("home");
        let mut pages = self.home_pages.lock().expect("home pages mutex poisoned");
        pages.insert(token.clone(), state);
        Some(token)
    }

    /// Home feed: real trending when YouTube serves it; otherwise a
    /// "discover" mix built from broad category searches. The `source`
    /// field tells the UI which one it got so labelling stays honest.
    /// (Verified 2026-12-13: FEtrending browse currently returns
    /// HTTP 400 "invalid argument" for every client type.)
    ///
    /// Fix #7: pages are stateful. The first page returns an opaque
    /// `next_page`; passing it back continues the same category
    /// paginators, round-robin and deduped, so Home can scroll
    /// endlessly instead of ending after the first mix.
    pub async fn home_feed(&self) -> CoreResult<HomeDto> {
        self.home_feed_page(None).await
    }

    pub async fn home_feed_page(&self, next_page: Option<&str>) -> CoreResult<HomeDto> {
        if let Some(token) = next_page.filter(|t| !t.is_empty()) {
            let state = self
                .home_pages
                .lock()
                .expect("home pages mutex poisoned")
                .remove(token);
            if let Some(mut state) = state {
                let videos = self.fill_home_page(&mut state, 20).await;
                let source = state.source.clone();
                let next = if videos.is_empty() {
                    None
                } else {
                    // Reinsert under the same token: it identifies the
                    // feed session, and the state has advanced.
                    if Self::home_has_more(&state) {
                        self.home_pages
                            .lock()
                            .expect("home pages mutex poisoned")
                            .insert(token.to_string(), state);
                        Some(token.to_string())
                    } else {
                        None
                    }
                };
                return Ok(HomeDto {
                    videos,
                    source,
                    next_page: next,
                });
            }
            // Unknown token (bridge/app restarted): fall through to a
            // fresh first page; the UI dedupes and continues from the
            // new token.
        }

        match self.trending().await {
            Ok(videos) if !videos.is_empty() => {
                let seen = videos.iter().map(|v| v.id.clone()).collect();
                let state = HomeFeedState {
                    pools: Vec::new(),
                    seen,
                    source: "trending".to_string(),
                    discover_started: false,
                };
                let next = self.store_home_state(state);
                return Ok(HomeDto {
                    videos,
                    source: "trending".to_string(),
                    next_page: next,
                });
            }
            _ => {}
        }

        let mut state = HomeFeedState {
            pools: Vec::new(),
            seen: HashSet::new(),
            source: "discover".to_string(),
            discover_started: false,
        };
        let videos = self.fill_home_page(&mut state, 24).await;
        if videos.is_empty() {
            return Err(CoreError::Init(
                "trending unavailable and discover fallback returned nothing".to_string(),
            ));
        }
        let next = self.store_home_state(state);
        Ok(HomeDto {
            videos,
            source: "discover".to_string(),
            next_page: next,
        })
    }

    pub async fn video_details(&self, video_id: &str) -> CoreResult<VideoDetailsDto> {
        let id = normalize_video_id(video_id);
        let d = self.rp.query().video_details(&id).await?;
        Ok(VideoDetailsDto {
            id: d.id.clone(),
            title: d.name.clone(),
            description: d.description.to_plaintext(),
            channel_id: d.channel.id.clone(),
            channel_name: d.channel.name.clone(),
            channel_avatar: best_thumb(&d.channel.avatar),
            subscriber_count: d.channel.subscriber_count,
            view_count: d.view_count,
            like_count: d.like_count,
            published_text: d.publish_date_txt.clone(),
            is_live: d.is_live,
            recommended: d.recommended.items.iter().map(video_dto).collect(),
        })
    }

    pub async fn player_streams(&self, video_id: &str) -> CoreResult<PlayerStreamsDto> {
        let id = normalize_video_id(video_id);
        // Default player() client order is [Ios, Tv] without the botguard
        // binary. The iOS InnerTube client needs no signature
        // deobfuscation and no PO token — it is the only client path that
        // works in rustypipe 0.11.4 (verified 2026-12-13). Do not switch
        // to Desktop/Android clients: their deobfuscation is broken
        // upstream. Livestreams return few/no streams on this path and
        // are treated as a later feature.
        let p = self.rp.query().player(&id).await?;

        let map_v = |s: &rustypipe::model::VideoStream, has_audio: bool| StreamDto {
            url: s.url.clone(),
            itag: s.itag,
            quality: s.quality.clone(),
            width: s.width,
            height: s.height,
            fps: s.fps,
            mime: s.mime.clone(),
            bitrate: s.bitrate,
            has_audio,
        };

        let video_streams: Vec<StreamDto> =
            p.video_streams.iter().map(|s| map_v(s, true)).collect();
        let video_only_streams: Vec<StreamDto> =
            p.video_only_streams.iter().map(|s| map_v(s, false)).collect();
        let audio_streams: Vec<AudioStreamDto> = p
            .audio_streams
            .iter()
            .map(|s| {
                use rustypipe::model::AudioTrackType;
                let (language, is_original, is_default) = match &s.track {
                    Some(t) => (
                        t.lang.clone(),
                        matches!(t.track_type, None | Some(AudioTrackType::Original)),
                        t.is_default,
                    ),
                    None => (None, true, true),
                };
                AudioStreamDto {
                    url: s.url.clone(),
                    mime: s.mime.clone(),
                    bitrate: s.bitrate,
                    language,
                    is_original,
                    is_default,
                }
            })
            .collect();

        // Progressive streams (audio+video in one file) play directly in an
        // HTML5 <video>. Prefer the tallest one up to 720p for fast start.
        let progressive = video_streams
            .iter()
            .filter(|s| s.height <= 720)
            .max_by_key(|s| (s.height, s.bitrate))
            .cloned()
            .or_else(|| video_streams.iter().min_by_key(|s| s.height).cloned());

        Ok(PlayerStreamsDto {
            progressive,
            video_streams,
            video_only_streams,
            audio_streams,
            hls_manifest_url: p.hls_manifest_url.clone(),
            expires_in_seconds: p.expires_in_seconds,
            duration_secs: if p.details.duration > 0 {
                Some(p.details.duration)
            } else {
                None
            },
        })
    }

    pub async fn channel_videos(&self, channel_id: &str) -> CoreResult<ChannelDto> {
        self.channel_videos_page(channel_id, None).await
    }

    pub async fn channel_videos_page(
        &self,
        channel_id: &str,
        next_page: Option<&str>,
    ) -> CoreResult<ChannelDto> {
        if let Some(token) = next_page.filter(|t| !t.is_empty()) {
            let state = self
                .channel_pages
                .lock()
                .expect("channel pages mutex poisoned")
                .remove(token);
            if let Some(st) = state {
                let next_res = st.paginator.next(&self.rp.query()).await?;
                if let Some(next_pag) = next_res {
                    let videos = next_pag
                        .items
                        .iter()
                        .map(|v| {
                            let mut d = video_dto(v);
                            if d.channel_id.is_none() {
                                d.channel_id = Some(st.channel_id.clone());
                            }
                            if d.channel_name.is_none() {
                                d.channel_name = Some(st.channel_name.clone());
                            }
                            if d.channel_avatar.is_none() {
                                d.channel_avatar = st.channel_avatar.clone();
                            }
                            d
                        })
                        .collect();
                    let next_tok = if next_pag.ctoken.is_some() {
                        self.channel_pages
                            .lock()
                            .expect("channel pages mutex poisoned")
                            .insert(
                                token.to_string(),
                                ChannelPageState {
                                    channel_id: st.channel_id.clone(),
                                    channel_name: st.channel_name.clone(),
                                    channel_avatar: st.channel_avatar.clone(),
                                    paginator: next_pag,
                                },
                            );
                        Some(token.to_string())
                    } else {
                        None
                    };
                    return Ok(ChannelDto {
                        id: st.channel_id,
                        name: st.channel_name,
                        handle: None,
                        avatar: st.channel_avatar,
                        banner: None,
                        subscriber_count: None,
                        video_count: None,
                        description: String::new(),
                        videos,
                        next_page: next_tok,
                    });
                }
            }
        }

        let cid = normalize_channel_id(channel_id);
        let q = self.rp.query();
        let (videos_res, info_res) = futures::join!(q.channel_videos(&cid), q.channel_info(&cid));
        let c = videos_res?;
        let info = info_res.ok();
        let avatar = best_thumb(&c.avatar);
        let videos = c
            .content
            .items
            .iter()
            .map(|v| {
                let mut d = video_dto(v);
                if d.channel_id.is_none() {
                    d.channel_id = Some(c.id.clone());
                }
                if d.channel_name.is_none() {
                    d.channel_name = Some(c.name.clone());
                }
                if d.channel_avatar.is_none() {
                    d.channel_avatar = avatar.clone();
                }
                d
            })
            .collect();

        let next_page = if c.content.ctoken.is_some() {
            let tok = self.next_token("chan");
            self.channel_pages
                .lock()
                .expect("channel pages mutex poisoned")
                .insert(
                    tok.clone(),
                    ChannelPageState {
                        channel_id: c.id.clone(),
                        channel_name: c.name.clone(),
                        channel_avatar: avatar.clone(),
                        paginator: c.content,
                    },
                );
            Some(tok)
        } else {
            None
        };

        Ok(ChannelDto {
            id: c.id,
            name: c.name,
            handle: c.handle,
            avatar,
            banner: best_thumb(&c.banner),
            subscriber_count: info
                .as_ref()
                .and_then(|i| i.subscriber_count)
                .or(c.subscriber_count),
            video_count: info
                .as_ref()
                .and_then(|i| i.video_count)
                .or(c.video_count),
            description: c.description,
            videos,
            next_page,
        })
    }

    pub async fn music_search(&self, query: &str) -> CoreResult<Vec<SongDto>> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let music_q = if q.to_lowercase().contains("song") || q.to_lowercase().contains("music") {
            q.to_string()
        } else {
            format!("{q} song")
        };
        let res = self.search(&music_q, "videos").await?;
        let songs = res
            .videos
            .into_iter()
            .filter(|v| !v.is_short && !v.is_live && v.duration_secs.unwrap_or(180) <= 900)
            .map(|v| SongDto {
                id: v.id,
                title: v.title,
                artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
                artist_id: v.channel_id,
                album: None,
                thumbnail: v.thumbnail,
                duration_secs: v.duration_secs,
                plays_text: v.published_text,
            })
            .collect();
        Ok(songs)
    }

    pub async fn music_home(&self) -> CoreResult<MusicHomeDto> {
        let (a, b, c) = futures::join!(
            self.music_search("top hit songs music"),
            self.music_search("chill lofi acoustic music"),
            self.music_search("popular pop hip hop songs"),
        );
        let mut sections = Vec::new();
        for (title, res) in [
            ("Quick Picks", a),
            ("Chill & Focus", b),
            ("Popular Hits", c),
        ] {
            if let Ok(songs) = res {
                if !songs.is_empty() {
                    sections.push(MusicSectionDto {
                        title: title.to_string(),
                        songs,
                    });
                }
            }
        }
        if sections.is_empty() {
            return Err(CoreError::Init("music home returned no songs".to_string()));
        }
        Ok(MusicHomeDto { sections })
    }

    pub async fn music_recommend(&self, seeds: &[String]) -> CoreResult<Vec<SongDto>> {
        let mut out = Vec::new();
        let mut seen: HashSet<String> = seeds.iter().cloned().collect();
        for seed in seeds.iter().take(2) {
            if let Ok(det) = self.video_details(seed).await {
                for v in det.recommended {
                    if !v.is_short
                        && !v.is_live
                        && v.duration_secs.unwrap_or(180) <= 900
                        && seen.insert(v.id.clone())
                    {
                        out.push(SongDto {
                            id: v.id,
                            title: v.title,
                            artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
                            artist_id: v.channel_id,
                            album: None,
                            thumbnail: v.thumbnail,
                            duration_secs: v.duration_secs,
                            plays_text: None,
                        });
                    }
                }
            }
        }
        if out.is_empty() {
            return self.music_search("recommended popular songs").await;
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_video_id_handles_ids_and_urls() {
        assert_eq!(normalize_video_id("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
        assert_eq!(
            normalize_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12s"),
            "dQw4w9WgXcQ"
        );
        assert_eq!(
            normalize_video_id("https://youtu.be/dQw4w9WgXcQ?si=abc"),
            "dQw4w9WgXcQ"
        );
        assert_eq!(
            normalize_video_id("https://youtube.com/shorts/abc12345678?feature=share"),
            "abc12345678"
        );
        assert_eq!(
            normalize_video_id("https://youtube.com/live/live9876543"),
            "live9876543"
        );
    }

    #[test]
    fn normalize_channel_id_handles_urls_and_handles() {
        assert_eq!(normalize_channel_id("UC_x5XG1OV2P6uZZ5FSM9Ttw"), "UC_x5XG1OV2P6uZZ5FSM9Ttw");
        assert_eq!(normalize_channel_id("@GoogleDevelopers"), "@GoogleDevelopers");
        assert_eq!(
            normalize_channel_id("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw/videos"),
            "UC_x5XG1OV2P6uZZ5FSM9Ttw"
        );
    }

    #[test]
    fn home_page_store_evicts_oldest_only() {
        let mut store = SessionStore::default();
        for i in 1..=20 {
            let state = HomeFeedState {
                pools: Vec::new(),
                seen: HashSet::new(),
                source: "discover".to_string(),
                discover_started: false,
            };
            store.insert(format!("home-{i}"), state);
        }
        assert_eq!(store.map.len(), 16);
        assert!(store.remove("home-1").is_none());
        assert!(store.remove("home-4").is_none());
        assert!(store.remove("home-5").is_some());
        assert!(store.remove("home-20").is_some());
    }
}
