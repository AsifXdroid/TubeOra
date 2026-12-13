//! youtube-core: the pure-Rust YouTube engine for PlayoraTube (working name).
//!
//! Wraps RustyPipe (the Rust InnerTube client inspired by NewPipe) behind
//! small, stable DTOs so the Tauri frontend never depends on RustyPipe's
//! internal model types. Core capabilities: search suggestions, search,
//! trending/browse, video details (+ recommendations), player streams,
//! channel videos.

use std::path::PathBuf;

use rustypipe::client::RustyPipe;
use rustypipe::model::richtext::ToPlaintext;
use rustypipe::param::{Country, Language};
use rustypipe::model::{Thumbnail, VideoItem, YouTubeItem};
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("rustypipe error: {0}")]
    RustyPipe(#[from] rustypipe::error::Error),
    #[error("core init error: {0}")]
    Init(String),
}

pub type CoreResult<T> = Result<T, CoreError>;

// ---------- DTOs (the JSON contract with the frontend) ----------

#[derive(Debug, Clone, Serialize)]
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

#[derive(Debug, Clone, Serialize)]
pub struct HomeDto {
    pub videos: Vec<VideoDto>,
    /// "trending" (real YouTube trending) or "discover" (category-search mix fallback)
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChannelHitDto {
    pub id: String,
    pub name: String,
    pub handle: Option<String>,
    pub avatar: Option<String>,
    pub subscriber_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchDto {
    pub videos: Vec<VideoDto>,
    pub channels: Vec<ChannelHitDto>,
    pub corrected_query: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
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

#[derive(Debug, Clone, Serialize)]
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

#[derive(Debug, Clone, Serialize)]
pub struct AudioStreamDto {
    pub url: String,
    pub mime: String,
    pub bitrate: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct PlayerStreamsDto {
    /// Best progressive (audio+video) stream for plain HTML5 playback, if any.
    pub progressive: Option<StreamDto>,
    pub video_streams: Vec<StreamDto>,
    pub video_only_streams: Vec<StreamDto>,
    pub audio_streams: Vec<AudioStreamDto>,
    pub hls_manifest_url: Option<String>,
    pub expires_in_seconds: u32,
}

#[derive(Debug, Clone, Serialize)]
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
        channel_id: v.channel.as_ref().map(|c| c.id.clone()),
        channel_name: v.channel.as_ref().map(|c| c.name.clone()),
        channel_avatar: v.channel.as_ref().and_then(|c| best_thumb(&c.avatar)),
        view_count: v.view_count,
        published_text: v.publish_date_txt.clone(),
        is_live: v.is_live,
        is_short: v.is_short,
    }
}

// ---------- Core ----------

pub struct Core {
    rp: RustyPipe,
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
        Ok(Self { rp })
    }

    pub async fn search_suggestions(&self, query: &str) -> CoreResult<Vec<String>> {
        Ok(self.rp.query().search_suggestion(query).await?)
    }

    pub async fn search(&self, query: &str) -> CoreResult<SearchDto> {
        let res = self.rp.query().search::<YouTubeItem, _>(query).await?;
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

    /// Home feed: real trending when YouTube serves it; otherwise a
    /// "discover" mix built from broad category searches. The `source`
    /// field tells the UI which one it got so labelling stays honest.
    /// (Verified 2026-12-13: FEtrending browse currently returns
    /// HTTP 400 "invalid argument" for every client type.)
    pub async fn home_feed(&self) -> CoreResult<HomeDto> {
        match self.trending().await {
            Ok(videos) if !videos.is_empty() => {
                return Ok(HomeDto {
                    videos,
                    source: "trending".to_string(),
                })
            }
            _ => {}
        }
        const CATEGORIES: [&str; 5] = ["music", "gaming", "technology", "comedy", "news"];
        let mut pools: Vec<Vec<VideoDto>> = Vec::new();
        for cat in CATEGORIES {
            if let Ok(s) = self.search(cat).await {
                // Livestreams are weak on the iOS player path (0 streams in
                // spike tests) — keep them out of the playable home shelf.
                pools.push(s.videos.into_iter().filter(|v| !v.is_live).collect());
            }
        }
        // Round-robin merge with dedupe.
        let mut seen = std::collections::HashSet::new();
        let mut videos = Vec::new();
        let mut idx = 0;
        loop {
            let mut added = false;
            for pool in &pools {
                if let Some(v) = pool.get(idx) {
                    if seen.insert(v.id.clone()) {
                        videos.push(v.clone());
                    }
                    added = true;
                }
            }
            if !added || videos.len() >= 40 {
                break;
            }
            idx += 1;
        }
        if videos.is_empty() {
            return Err(CoreError::Init(
                "trending unavailable and discover fallback returned nothing".to_string(),
            ));
        }
        Ok(HomeDto {
            videos,
            source: "discover".to_string(),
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
            .map(|s| AudioStreamDto {
                url: s.url.clone(),
                mime: s.mime.clone(),
                bitrate: s.bitrate,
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
        Ok(ChannelDto {
            id: c.id.clone(),
            name: c.name.clone(),
            handle: c.handle.clone(),
            avatar: best_thumb(&c.avatar),
            banner: best_thumb(&c.banner),
            subscriber_count: c.subscriber_count,
            video_count: c.video_count,
            description: c.description.clone(),
            videos: c.content.items.iter().map(video_dto).collect(),
        })
    }
}
