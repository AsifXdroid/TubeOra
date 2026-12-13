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
}

// ---------- Mapping helpers ----------

fn best_thumb(thumbs: &[Thumbnail]) -> Option<String> {
    thumbs
        .iter()
        .max_by_key(|t| t.width)
        .map(|t| t.url.clone())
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

pub struct Core {
    rp: RustyPipe,
    home_pages: Mutex<HashMap<String, HomeFeedState>>,
    next_home_page_id: AtomicU64,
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
            home_pages: Mutex::new(HashMap::new()),
            next_home_page_id: AtomicU64::new(1),
        })
    }

    pub async fn search_suggestions(&self, query: &str) -> CoreResult<Vec<String>> {
        Ok(self.rp.query().search_suggestion(query).await?)
    }

    pub async fn search(&self, query: &str, filter: &str) -> CoreResult<SearchDto> {
        // Fix G8: search filter chips map onto RustyPipe's
        // SearchFilter (server-side filtering/sorting).
        use rustypipe::param::search_filter::{Feature, ItemType, Length, Order, SearchFilter, UploadDate};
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
        Ok(SearchDto {
            videos,
            channels,
            corrected_query: res.corrected_query,
        })
    }

    pub async fn trending(&self) -> CoreResult<Vec<VideoDto>> {
        let items = self.rp.query().trending().await?;
        Ok(items.iter().map(video_dto).collect())
    }

    async fn discover_pools(&self) -> Vec<HomePool> {
        const CATEGORIES: [&str; 5] = ["music", "gaming", "technology", "comedy", "news"];
        let mut pools = Vec::new();
        for cat in CATEGORIES {
            if let Ok(res) = self.rp.query().search::<YouTubeItem, _>(cat).await {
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
        let id = self.next_home_page_id.fetch_add(1, Ordering::Relaxed);
        let token = format!("home-{id}");
        let mut pages = self.home_pages.lock().expect("home pages mutex poisoned");
        if pages.len() >= 16 {
            pages.clear();
        }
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
        let d = self.rp.query().video_details(video_id).await?;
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
        // Default player() client order is [Ios, Tv] without the botguard
        // binary. The iOS InnerTube client needs no signature
        // deobfuscation and no PO token — it is the only client path that
        // works in rustypipe 0.11.4 (verified 2026-12-13). Do not switch
        // to Desktop/Android clients: their deobfuscation is broken
        // upstream. Livestreams return few/no streams on this path and
        // are treated as a later feature.
        let p = self.rp.query().player(video_id).await?;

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
        })
    }

    pub async fn channel_videos(&self, channel_id: &str) -> CoreResult<ChannelDto> {
        let c = self.rp.query().channel_videos(channel_id).await?;
        // Fix G3 (2026-12-13): the channel header's subscriber part
        // no longer survives RustyPipe's metadata deserialization
        // (only the "N videos" part does), so the header parse
        // reported the video count as subscribers. The about view
        // model carries explicit subscriber/video count texts —
        // use it as the single source of truth when available.
        let info = self.rp.query().channel_info(channel_id).await.ok();
        Ok(ChannelDto {
            id: c.id.clone(),
            name: c.name.clone(),
            handle: c.handle.clone(),
            avatar: best_thumb(&c.avatar),
            banner: best_thumb(&c.banner),
            subscriber_count: info
                .as_ref()
                .and_then(|i| i.subscriber_count)
                .or(c.subscriber_count),
            video_count: info
                .as_ref()
                .and_then(|i| i.video_count)
                .or(c.video_count),
            description: c.description.clone(),
            // Fix G5: channel-tab items carry no channel tag; fill
            // it from the channel itself so cards/history never
            // render a placeholder channel.
            videos: c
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
                        d.channel_avatar = best_thumb(&c.avatar);
                    }
                    d
                })
                .collect(),
        })
    }
}
