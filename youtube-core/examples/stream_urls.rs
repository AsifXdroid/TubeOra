use youtube_core::Core;
#[tokio::main]
async fn main() {
    let id = std::env::args().nth(1).unwrap_or_else(|| "5C_HPTJg5ek".into());
    let core = Core::new(None).unwrap();
    let p = core.player_streams(&id).await.unwrap();
    let v = p.video_only_streams.iter().filter(|s| s.mime.starts_with("video/mp4") && s.height <= 720).max_by_key(|s| s.height).unwrap();
    let a = p.audio_streams.iter().filter(|s| s.mime.contains("mp4a")).max_by_key(|s| s.bitrate).unwrap();
    println!("{}", serde_json::json!({"video": v.url, "audio": a.url, "quality": v.quality, "itag": v.itag}));
}
