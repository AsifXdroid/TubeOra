//! Multi-engine extraction cascade shared by Tauri commands and the Live Lab HTTP bridge.
//! Never fails while any desktop extractor (`YouTube.js`, `yt-dlp`, `RustyPipe`) can succeed.

#[cfg(not(target_os = "android"))]
use crate::{youtubejs_fallback, ytdlp_fallback};
use youtube_core::{
    ChannelDto, Core, HomeDto, MusicHomeDto, PlayerStreamsDto, SearchDto, SongDto,
    VideoDetailsDto,
};

pub fn has_playable_streams(p: &PlayerStreamsDto) -> bool {
    p.progressive.is_some()
        || !p.video_streams.is_empty()
        || (!p.video_only_streams.is_empty() && !p.audio_streams.is_empty())
        || p.hls_manifest_url.as_deref().is_some_and(|u| !u.is_empty())
}

#[cfg(not(target_os = "android"))]
fn is_youtubejs_token(next_page: Option<&str>) -> bool {
    next_page.is_some_and(|t| t.starts_with("yj_"))
}

pub async fn search_suggestions(core: &Core, query: &str) -> Result<Vec<String>, String> {
    #[cfg(not(target_os = "android"))]
    {
        if youtubejs_fallback::has_youtubejs() {
            if let Ok(list) = youtubejs_fallback::search_suggestions(query).await {
                if !list.is_empty() || query.trim().is_empty() {
                    return Ok(list);
                }
            }
        }
    }
    Ok(core.search_suggestions(query).await.unwrap_or_default())
}

pub async fn home_feed_page(core: &Core, next_page: Option<&str>) -> Result<HomeDto, String> {
    #[cfg(not(target_os = "android"))]
    {
        let mut last_err = String::new();
        let prefer_yj = next_page.is_none() || is_youtubejs_token(next_page);

        if prefer_yj && youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::home_feed_page(next_page).await {
                Ok(h) if !h.videos.is_empty() => return Ok(h),
                Ok(_) => last_err = "youtube.js returned empty home feed".to_string(),
                Err(e) => last_err = e,
            }
        }

        // Only pass non-yj tokens to RustyPipe's session store.
        let rp_next = if is_youtubejs_token(next_page) {
            None
        } else {
            next_page
        };
        match core.home_feed_page(rp_next).await {
            Ok(h) if !h.videos.is_empty() => return Ok(h),
            Ok(h) if next_page.is_some() => return Ok(h),
            Ok(_) => last_err = "rustypipe returned empty home feed".to_string(),
            Err(e) => last_err = format!("{last_err}; rustypipe: {e}"),
        }

        if !prefer_yj && youtubejs_fallback::has_youtubejs() {
            if let Ok(h) = youtubejs_fallback::home_feed_page(None).await {
                if !h.videos.is_empty() {
                    return Ok(h);
                }
            }
        }

        if next_page.is_none() && ytdlp_fallback::has_ytdlp() {
            if let Ok(s) = ytdlp_fallback::fetch_search("trending").await {
                if !s.videos.is_empty() {
                    return Ok(HomeDto {
                        videos: s.videos,
                        source: "discover".to_string(),
                        next_page: None,
                    });
                }
            }
        }

        return Err(if last_err.is_empty() {
            "all home feed engines failed".to_string()
        } else {
            last_err
        });
    }

    #[cfg(target_os = "android")]
    {
        core.home_feed_page(next_page)
            .await
            .map_err(|e| format!("rust: {e}"))
    }
}

pub async fn search_page(
    core: &Core,
    query: &str,
    filter: &str,
    next_page: Option<&str>,
) -> Result<SearchDto, String> {
    #[cfg(not(target_os = "android"))]
    {
        let mut last_err = String::new();
        let prefer_yj = next_page.is_none() || is_youtubejs_token(next_page);

        if prefer_yj && youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::search_page(query, filter, next_page).await {
                Ok(s) if !s.videos.is_empty() || !s.channels.is_empty() => return Ok(s),
                Ok(_) => last_err = "youtube.js search returned no results".to_string(),
                Err(e) => last_err = e,
            }
        }

        let rp_next = if is_youtubejs_token(next_page) {
            None
        } else {
            next_page
        };
        match core.search_page(query, filter, rp_next).await {
            Ok(s) if !s.videos.is_empty() || !s.channels.is_empty() || next_page.is_some() => {
                return Ok(s)
            }
            Ok(empty) => {
                // Before accepting empty search, try alternate engines below.
                last_err = if last_err.is_empty() {
                    "rustypipe search returned no results".to_string()
                } else {
                    last_err
                };
                if next_page.is_some() {
                    return Ok(empty);
                }
            }
            Err(e) => last_err = format!("{last_err}; rustypipe: {e}"),
        }

        if next_page.is_none() && ytdlp_fallback::has_ytdlp() {
            if let Ok(s) = ytdlp_fallback::fetch_search(query).await {
                if !s.videos.is_empty() {
                    return Ok(s);
                }
            }
        }

        // If all engines agreed there were no results (without transport errors), return empty cleanly.
        if last_err.contains("returned no results") {
            return Ok(SearchDto {
                videos: Vec::new(),
                channels: Vec::new(),
                corrected_query: None,
                next_page: None,
            });
        }
        return Err(last_err);
    }

    #[cfg(target_os = "android")]
    {
        core.search_page(query, filter, next_page)
            .await
            .map_err(|e| format!("rust: {e}"))
    }
}

pub async fn video_details(core: &Core, id: &str) -> Result<VideoDetailsDto, String> {
    #[cfg(not(target_os = "android"))]
    {
        let mut last_err = String::new();
        if youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::video_details(id).await {
                Ok(d) => return Ok(d),
                Err(e) => last_err = e,
            }
        }
        match core.video_details(id).await {
            Ok(d) => return Ok(d),
            Err(e) => last_err = format!("{last_err}; rustypipe: {e}"),
        }
        if ytdlp_fallback::has_ytdlp() {
            match ytdlp_fallback::fetch_details(id).await {
                Ok(d) => return Ok(d),
                Err(e) => last_err = format!("{last_err}; ytdlp: {e}"),
            }
        }
        return Err(last_err);
    }

    #[cfg(target_os = "android")]
    {
        core.video_details(id)
            .await
            .map_err(|e| format!("rust: {e}"))
    }
}

pub async fn player_streams(core: &Core, id: &str) -> Result<PlayerStreamsDto, String> {
    player_streams_with_opts(core, id, false).await
}

pub async fn player_streams_with_opts(
    core: &Core,
    id: &str,
    prefer_fallback: bool,
) -> Result<PlayerStreamsDto, String> {
    #[cfg(not(target_os = "android"))]
    {
        let mut last_err = String::new();

        if !prefer_fallback && youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::fetch_streams(id).await {
                Ok(s) if has_playable_streams(&s) => return Ok(s),
                Ok(_) => last_err = "youtube.js returned no playable streams".to_string(),
                Err(e) => last_err = e,
            }
        }

        // yt-dlp (default client -> multi-client retry).
        if ytdlp_fallback::has_ytdlp() {
            match ytdlp_fallback::fetch_streams(id).await {
                Ok(s) if has_playable_streams(&s) => return Ok(s),
                Ok(_) => last_err = format!("{last_err}; yt-dlp empty"),
                Err(e) => last_err = format!("{last_err}; {e}"),
            }
        }

        // RustyPipe InnerTube.
        match core.player_streams(id).await {
            Ok(s) if has_playable_streams(&s) => return Ok(s),
            Ok(_) => last_err = format!("{last_err}; rustypipe returned no playable streams"),
            Err(e) => last_err = format!("{last_err}; rustypipe: {e}"),
        }

        if prefer_fallback && youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::fetch_streams(id).await {
                Ok(s) if has_playable_streams(&s) => return Ok(s),
                Ok(_) => last_err = format!("{last_err}; youtube.js empty"),
                Err(e) => last_err = format!("{last_err}; {e}"),
            }
        }

        return Err(last_err);
    }

    #[cfg(target_os = "android")]
    {
        let _ = prefer_fallback;
        core.player_streams(id)
            .await
            .map_err(|e| format!("rust: {e}"))
    }
}

pub async fn channel_videos_page(
    core: &Core,
    id: &str,
    next_page: Option<&str>,
) -> Result<ChannelDto, String> {
    #[cfg(not(target_os = "android"))]
    {
        let mut last_err = String::new();
        let prefer_yj = next_page.is_none() || is_youtubejs_token(next_page);

        if prefer_yj && youtubejs_fallback::has_youtubejs() {
            match youtubejs_fallback::channel_videos_page(id, next_page).await {
                Ok(c) if !c.videos.is_empty() || next_page.is_some() => return Ok(c),
                Ok(_) => last_err = "youtube.js channel returned no videos".to_string(),
                Err(e) => last_err = e,
            }
        }

        let rp_next = if is_youtubejs_token(next_page) {
            None
        } else {
            next_page
        };
        match core.channel_videos_page(id, rp_next).await {
            Ok(c) => return Ok(c),
            Err(e) => last_err = format!("{last_err}; rustypipe: {e}"),
        }

        if next_page.is_none() && ytdlp_fallback::has_ytdlp() {
            if let Ok(c) = ytdlp_fallback::fetch_channel(id).await {
                return Ok(c);
            }
        }

        return Err(last_err);
    }

    #[cfg(target_os = "android")]
    {
        core.channel_videos_page(id, next_page)
            .await
            .map_err(|e| format!("rust: {e}"))
    }
}

fn video_to_song(v: youtube_core::VideoDto) -> SongDto {
    SongDto {
        id: v.id,
        title: v.title,
        artist: v.channel_name.unwrap_or_else(|| "Artist".to_string()),
        artist_id: v.channel_id,
        album: None,
        thumbnail: v.thumbnail,
        duration_secs: v.duration_secs,
        plays_text: v.published_text,
    }
}

pub async fn music_home(core: &Core, seeds: &[String]) -> Result<MusicHomeDto, String> {
    let joined = seeds.join(",");
    #[cfg(not(target_os = "android"))]
    {
        if youtubejs_fallback::has_youtubejs() {
            if let Ok(m) = youtubejs_fallback::music_home(Some(&joined)).await {
                if !m.sections.is_empty() {
                    return Ok(m);
                }
            }
        }
    }
    if let Ok(m) = core.music_home().await {
        if !m.sections.is_empty() {
            return Ok(m);
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        if ytdlp_fallback::has_ytdlp() {
            if let Ok(s) = ytdlp_fallback::fetch_search("top hit songs music").await {
                let songs: Vec<SongDto> = s
                    .videos
                    .into_iter()
                    .filter(|v| !v.is_short && !v.is_live)
                    .map(video_to_song)
                    .collect();
                if !songs.is_empty() {
                    return Ok(MusicHomeDto {
                        sections: vec![youtube_core::MusicSectionDto {
                            title: "Quick Picks".to_string(),
                            songs,
                        }],
                    });
                }
            }
        }
    }
    Err("all music home engines failed".to_string())
}

pub async fn music_search(core: &Core, query: &str) -> Result<Vec<SongDto>, String> {
    #[cfg(not(target_os = "android"))]
    {
        if youtubejs_fallback::has_youtubejs() {
            if let Ok(list) = youtubejs_fallback::music_search(query).await {
                if !list.is_empty() {
                    return Ok(list);
                }
            }
        }
    }
    let rp_err = match core.music_search(query).await {
        Ok(list) if !list.is_empty() => return Ok(list),
        Ok(_) => None,
        Err(e) => Some(format!("rust: {e}")),
    };
    #[cfg(not(target_os = "android"))]
    {
        if ytdlp_fallback::has_ytdlp() {
            if let Ok(s) = ytdlp_fallback::fetch_search(&format!("{query} song")).await {
                return Ok(s
                    .videos
                    .into_iter()
                    .filter(|v| !v.is_short && !v.is_live)
                    .map(video_to_song)
                    .collect());
            }
        }
    }
    match rp_err {
        Some(e) => Err(e),
        None => Ok(Vec::new()),
    }
}

pub async fn music_recommend(core: &Core, seeds: &[String]) -> Result<Vec<SongDto>, String> {
    let joined = seeds.join(",");
    #[cfg(not(target_os = "android"))]
    {
        if youtubejs_fallback::has_youtubejs() {
            if let Ok(list) = youtubejs_fallback::music_recommend(&joined).await {
                if !list.is_empty() {
                    return Ok(list);
                }
            }
        }
    }
    if let Ok(list) = core.music_recommend(seeds).await {
        if !list.is_empty() {
            return Ok(list);
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        if ytdlp_fallback::has_ytdlp() {
            if let Ok(s) = ytdlp_fallback::fetch_search("trending popular songs").await {
                let songs: Vec<SongDto> = s
                    .videos
                    .into_iter()
                    .filter(|v| !v.is_short && !v.is_live)
                    .map(video_to_song)
                    .collect();
                if !songs.is_empty() {
                    return Ok(songs);
                }
            }
        }
    }
    Err("all music recommendation engines failed".to_string())
}
