//! Live smoke test for youtube-core. Prints a JSON report and, when given a
//! path argument, writes the same JSON there (used to seed the design preview
//! with real data).
//!
//! Usage: cargo run -p youtube-core --example smoke -- [out.json]

use serde_json::json;
use youtube_core::Core;

#[tokio::main]
async fn main() {
    let out_path = std::env::args().nth(1);
    let storage = std::env::temp_dir().join("playoratube-core-smoke");
    let core = Core::new(Some(storage)).expect("core init");

    let mut report = json!({ "generated_at": "live-run" });

    match core.search_suggestions("lofi").await {
        Ok(s) => {
            println!("suggestions: {:?}", &s[..s.len().min(5)]);
            report["suggestions"] = json!(s);
        }
        Err(e) => {
            println!("suggestions FAILED: {e}");
            report["suggestions_error"] = json!(e.to_string());
        }
    }

    match core.home_feed().await {
        Ok(home) => {
            println!("home_feed ({}): {} videos", home.source, home.videos.len());
            for item in home.videos.iter().take(3) {
                println!("  - {} [{}]", item.title, item.id);
            }
            report["home"] = json!(home);
        }
        Err(e) => {
            println!("home_feed FAILED: {e}");
            report["home_error"] = json!(e.to_string());
        }
    }

    let mut first_id: Option<String> = None;
    match core.search("rust programming", "all").await {
        Ok(s) => {
            println!("search: {} videos, {} channels", s.videos.len(), s.channels.len());
            for item in s.videos.iter().take(3) {
                println!("  - {} [{}]", item.title, item.id);
            }
            first_id = s.videos.first().map(|v| v.id.clone());
            report["search"] = json!(s);
        }
        Err(e) => {
            println!("search FAILED: {e}");
            report["search_error"] = json!(e.to_string());
        }
    }

    if let Some(id) = first_id {
        match core.video_details(&id).await {
            Ok(d) => {
                println!("details: {} ({} views, {} recommended)", d.title, d.view_count, d.recommended.len());
                report["details"] = json!(d);
            }
            Err(e) => {
                println!("details FAILED: {e}");
                report["details_error"] = json!(e.to_string());
            }
        }
        match core.player_streams(&id).await {
            Ok(p) => {
                println!(
                    "streams: {} progressive-combined, {} video-only, {} audio; progressive pick: {}",
                    p.video_streams.len(),
                    p.video_only_streams.len(),
                    p.audio_streams.len(),
                    p.progressive.as_ref().map(|s| s.quality.as_str()).unwrap_or("none")
                );
                report["streams_summary"] = json!({
                    "combined": p.video_streams.len(),
                    "video_only": p.video_only_streams.len(),
                    "audio": p.audio_streams.len(),
                    "progressive_quality": p.progressive.map(|s| s.quality),
                    "expires_in_seconds": p.expires_in_seconds,
                });
            }
            Err(e) => {
                println!("streams FAILED: {e}");
                report["streams_error"] = json!(e.to_string());
            }
        }
    }

    if let Some(path) = out_path {
        std::fs::write(&path, serde_json::to_string_pretty(&report).unwrap())
            .expect("write report");
        println!("report written to {path}");
    }
}
