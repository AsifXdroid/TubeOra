# tauri-plugin-tubeora-core

TubeOra's extraction core plugin. On Android it wraps
[NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor) v0.27.1
and returns JSON matching TubeOra's frontend DTO contract
(`app/src/api/youtube.ts`), including the Rust-side `itag` stream field.
On desktop every call returns an unsupported error and the app uses the
Rust core instead.

## Commands (Rust API: `TubeoraCore`)

| Method | Kotlin command | Returns |
| --- | --- | --- |
| `search_suggestions(query)` | `searchSuggestions` | JSON array of strings (Kotlin resolves `{"suggestions":[...]}`, Rust unwraps) |
| `search(query)` | `search` | `SearchDto` |
| `home_feed()` | `homeFeed` | `HomeDto` (trending kiosk, discover fallback) |
| `video_details(id)` | `videoDetails` | `VideoDetailsDto` |
| `player_streams(id)` | `playerStreams` | `PlayerStreamsDto` |
| `channel_videos(id)` | `channelVideos` | `ChannelDto` |

Extraction runs on a background executor in Kotlin; the Rust methods are
async and offload the blocking plugin call to a blocking thread pool.
Extractor errors (including YouTube bot-check messages) surface verbatim
in the rejected error string.

## Notes

- NewPipeExtractor is fetched from JitPack
  (`com.github.TeamNewPipe:NewPipeExtractor:v0.27.1`); Rhino, jsoup, gson,
  nanojson and protobuf-javalite come in transitively. OkHttp 5.5.1 is the
  only other runtime dependency, keeping the plugin inside TubeOra's
  ≤50 MB release budget.
- The plugin manifest contributes `android:networkSecurityConfig`
  (`@xml/tubeora_network_security`) allowing cleartext only to
  127.0.0.1/localhost for the local stream proxy. If the app manifest ever
  sets its own network security config, merge these domains into it.
- Step 1 scope: extraction parity only. No playback/Media3, captions,
  playlists or comments (comments are out of TubeOra's scope entirely).

## License

GPL-3.0-or-later. This plugin links NewPipeExtractor
(GPL-3.0-or-later, © NewPipe contributors / NewPipe e.V.); see the app
NOTICE for full third-party credits.
