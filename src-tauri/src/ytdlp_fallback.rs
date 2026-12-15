//! Desktop-only resilient fallback via `yt-dlp` when RustyPipe's iOS
//! InnerTube client returns no playable streams (e.g. livestreams or
//! tightened client checks). Never compiled on Android.

use std::process::Stdio;
use std::sync::OnceLock;

use serde_json::Value;
use youtube_core::{
    normalize_channel_id, normalize_video_id, AudioStreamDto, ChannelDto, PlayerStreamsDto,
    SearchDto, StreamDto, VideoDetailsDto, VideoDto,
};

pub fn has_ytdlp() -> bool {
    static YTDLP_OK: OnceLock<bool> = OnceLock::new();
    *YTDLP_OK.get_or_init(|| {
        std::process::Command::new("yt-dlp")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    })
}

pub fn has_playable_streams(p: &PlayerStreamsDto) -> bool {
    p.progressive.is_some()
        || !p.video_streams.is_empty()
        || (!p.video_only_streams.is_empty() && !p.audio_streams.is_empty())
        || p.hls_manifest_url.as_deref().is_some_and(|u| !u.is_empty())
}

async fn run_ytdlp_json(args: &[&str], timeout_secs: u64) -> Result<Value, String> {
    if !has_ytdlp() {
        return Err("yt-dlp not available on PATH".to_string());
    }
    let fut = tokio::process::Command::new("yt-dlp")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();

    let output = tokio::time::timeout(std::time::Duration::from_secs(timeout_secs), fut)
        .await
        .map_err(|_| "yt-dlp timed out".to_string())?
        .map_err(|e| format!("yt-dlp spawn failed: {e}"))?;

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp failed: {}", err.trim()));
    }

    serde_json::from_slice(&output.stdout).map_err(|e| format!("yt-dlp json: {e}"))
}

fn parse_streams_json(root: &Value) -> Result<PlayerStreamsDto, String> {

    let mut video_streams = Vec::new();
    let mut video_only_streams = Vec::new();
    let mut audio_streams = Vec::new();
    let mut hls_manifest_url: Option<String> = root
        .get("manifest_url")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    if let Some(formats) = root.get("formats").and_then(|v| v.as_array()) {
        for f in formats {
            let Some(furl) = f.get("url").and_then(|v| v.as_str()) else {
                continue;
            };
            if furl.is_empty() {
                continue;
            }
            let protocol = f.get("protocol").and_then(|v| v.as_str()).unwrap_or("");
            if protocol.contains("m3u8") {
                if hls_manifest_url.is_none() {
                    hls_manifest_url = Some(furl.to_string());
                }
                continue;
            }
            if protocol == "mhtml" || protocol == "storyboard" {
                continue;
            }

            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            let ext = f.get("ext").and_then(|v| v.as_str()).unwrap_or("mp4");
            let has_v = vcodec != "none";
            let has_a = acodec != "none";

            let tbr_kbps = f
                .get("tbr")
                .or_else(|| f.get("abr"))
                .or_else(|| f.get("vbr"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let bitrate = (tbr_kbps * 1000.0).max(0.0) as u32;

            if has_v {
                let width = f.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let height = f.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                if height == 0 {
                    continue;
                }
                let fps = f.get("fps").and_then(|v| v.as_f64()).unwrap_or(30.0) as u8;
                let itag = f
                    .get("format_id")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<u32>().ok())
                    .unwrap_or(0);
                let quality = f
                    .get("format_note")
                    .and_then(|v| v.as_str())
                    .filter(|s| s.ends_with('p') || s.contains("p60"))
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("{height}p"));
                let container = if ext == "webm" { "video/webm" } else { "video/mp4" };
                let mime = if has_a {
                    format!("{container}; codecs=\"{vcodec}, {acodec}\"")
                } else {
                    format!("{container}; codecs=\"{vcodec}\"")
                };
                let dto = StreamDto {
                    url: furl.to_string(),
                    itag,
                    quality,
                    width,
                    height,
                    fps,
                    mime,
                    bitrate,
                    has_audio: has_a,
                };
                if has_a {
                    video_streams.push(dto);
                } else {
                    video_only_streams.push(dto);
                }
            } else if has_a {
                let container = if ext == "webm" || acodec.contains("opus") {
                    "audio/webm"
                } else {
                    "audio/mp4"
                };
                let mime = format!("{container}; codecs=\"{acodec}\"");
                let language = f
                    .get("language")
                    .and_then(|v| v.as_str())
                    .map(str::to_string);
                let format_note = f
                    .get("format_note")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                let is_original = !format_note.contains("dubbed") && !furl.contains("dubbed-auto");
                audio_streams.push(AudioStreamDto {
                    url: furl.to_string(),
                    mime,
                    bitrate,
                    language,
                    is_original,
                    is_default: is_original,
                });
            }
        }
    }

    let progressive = video_streams
        .iter()
        .filter(|s| s.height <= 720)
        .max_by_key(|s| (s.height, s.bitrate))
        .cloned()
        .or_else(|| video_streams.iter().min_by_key(|s| s.height).cloned());

    let duration_secs = root
        .get("duration")
        .and_then(|v| v.as_f64())
        .filter(|&d| d > 0.0)
        .map(|d| d.round() as u32);

    let dto = PlayerStreamsDto {
        progressive,
        video_streams,
        video_only_streams,
        audio_streams,
        hls_manifest_url,
        expires_in_seconds: 21600,
        duration_secs,
    };

    if !has_playable_streams(&dto) {
        return Err("yt-dlp returned no playable streams".to_string());
    }
    Ok(dto)
}

pub async fn fetch_streams(video_id: &str) -> Result<PlayerStreamsDto, String> {
    let id = normalize_video_id(video_id);
    let url = format!("https://www.youtube.com/watch?v={id}");

    if let Ok(root) = run_ytdlp_json(
        &["-J", "--no-warnings", "--no-playlist", "--no-check-certificates", &url],
        20,
    )
    .await
    {
        if let Ok(dto) = parse_streams_json(&root) {
            return Ok(dto);
        }
    }

    // Second pass with alternate YouTube clients if the default client returned 403/empty.
    let root = run_ytdlp_json(
        &[
            "-J",
            "--no-warnings",
            "--no-playlist",
            "--no-check-certificates",
            "--extractor-args",
            "youtube:player_client=tv,android_vr,web_safari,ios",
            &url,
        ],
        20,
    )
    .await?;
    parse_streams_json(&root)
}

fn entry_to_video_dto(entry: &Value) -> Option<VideoDto> {
    let id = entry.get("id").and_then(|v| v.as_str())?.to_string();
    let title = entry.get("title").and_then(|v| v.as_str())?.to_string();
    let duration_secs = entry
        .get("duration")
        .and_then(|v| v.as_f64())
        .filter(|&d| d > 0.0)
        .map(|d| d.round() as u32);
    let thumb = entry
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| {
            entry
                .get("thumbnails")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.last())
                .and_then(|t| t.get("url"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .or_else(|| Some(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")));
    let channel_id = entry
        .get("channel_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let channel_name = entry
        .get("channel")
        .or_else(|| entry.get("uploader"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let view_count = entry.get("view_count").and_then(|v| v.as_u64());
    let is_live = entry
        .get("is_live")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Some(VideoDto {
        id,
        title,
        thumbnail: thumb,
        duration_secs,
        channel_id,
        channel_name,
        channel_avatar: None,
        view_count,
        published_text: entry
            .get("upload_date")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        is_live,
        is_short: false,
    })
}

pub async fn fetch_details(video_id: &str) -> Result<VideoDetailsDto, String> {
    let id = normalize_video_id(video_id);
    let url = format!("https://www.youtube.com/watch?v={id}");
    let root = run_ytdlp_json(
        &["-J", "--no-warnings", "--no-playlist", "--no-check-certificates", &url],
        20,
    )
    .await?;
    Ok(VideoDetailsDto {
        id,
        title: root
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        description: root
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        channel_id: root
            .get("channel_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        channel_name: root
            .get("channel")
            .or_else(|| root.get("uploader"))
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown")
            .to_string(),
        channel_avatar: None,
        subscriber_count: root.get("channel_follower_count").and_then(|v| v.as_u64()),
        view_count: root.get("view_count").and_then(|v| v.as_u64()).unwrap_or(0),
        like_count: root
            .get("like_count")
            .and_then(|v| v.as_u64())
            .map(|n| n.min(u32::MAX as u64) as u32),
        published_text: root
            .get("upload_date")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        is_live: root
            .get("is_live")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        recommended: Vec::new(),
    })
}

pub async fn fetch_search(query: &str) -> Result<SearchDto, String> {
    let spec = format!("ytsearch20:{query}");
    let root = run_ytdlp_json(
        &[
            "-J",
            "--flat-playlist",
            "--no-warnings",
            "--no-check-certificates",
            &spec,
        ],
        20,
    )
    .await?;
    let videos = root
        .get("entries")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(entry_to_video_dto).collect())
        .unwrap_or_default();
    Ok(SearchDto {
        videos,
        channels: Vec::new(),
        corrected_query: None,
        next_page: None,
    })
}

pub async fn fetch_channel(channel_id: &str) -> Result<ChannelDto, String> {
    let clean = normalize_channel_id(channel_id);
    let url = if clean.starts_with('@') {
        format!("https://www.youtube.com/{clean}/videos")
    } else {
        format!("https://www.youtube.com/channel/{clean}/videos")
    };
    let root = run_ytdlp_json(
        &[
            "-J",
            "--flat-playlist",
            "--playlist-items",
            "1:30",
            "--no-warnings",
            "--no-check-certificates",
            &url,
        ],
        20,
    )
    .await?;
    let videos = root
        .get("entries")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(entry_to_video_dto).collect())
        .unwrap_or_default();
    Ok(ChannelDto {
        id: root
            .get("channel_id")
            .and_then(|v| v.as_str())
            .unwrap_or(&clean)
            .to_string(),
        name: root
            .get("channel")
            .or_else(|| root.get("title"))
            .and_then(|v| v.as_str())
            .unwrap_or("Channel")
            .to_string(),
        handle: None,
        avatar: None,
        banner: None,
        subscriber_count: root.get("channel_follower_count").and_then(|v| v.as_u64()),
        video_count: None,
        description: root
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        videos,
        next_page: None,
    })
}
