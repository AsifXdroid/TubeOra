# TubeOra Live Lab — local dev/test loop + push gate

Asif's workflow (2026-12-13 17:55 IST): develop the UI, interact with the
app live in the browser, fix bugs there, and only then push to GitHub —
so bugs are found before installing instead of after.

**Scope update (2026-12-13 18:12–18:16 IST):** Asif dropped the
live-preview loop and all live-link/tunnel/preview-hosting work ("No
need to work on that live thing") and will share his own idea later.
What remains, and what this document covers, is local-only: the dev
bridge (real data for local/headless testing), the `dev:lab` /
`test:lab` scripts, and this push gate. The bridge binds 127.0.0.1
only and is never exposed publicly. Pushes happen only at Asif's
approved milestones.

## The loop (push gate)

1. **Edit + interact live.** Run the Live Lab (below), open
   http://localhost:1420 in the browser. The UI hot-reloads on every
   save. Work through the interaction checklist (below) with real
   YouTube data and real playback.
2. **Run the automated gate.** `npm run test:lab` — typecheck + build,
   Rust checks for app and bridge, and a live bridge smoke test
   (suggestions, search, home, details, streams, proxy). It fails
   loudly and names the failing check. Since the core switch
   (2026-12-13 18:04 IST, below), the gate also requires the
   **core-switch extraction smoke** — search, details and streams must
   return real, playable results from the active extraction backend
   before any push.
3. **Native-affecting changes get an extra smoke test.** If the change
   touches the Rust core, Tauri plugins, Android config, or
   WebView-sensitive CSS (e.g. `backdrop-filter` / SVG refraction),
   also install the CI/local APK in WasmDroid (browser phone) and run
   launch + basic flows there. Haptics and real scroll smoothness are
   still judged on Asif's real phone — an emulator cannot feel them.
4. **Only then push.** Push via the browser → GitHub Actions CI green →
   release. The in-app update check delivers it.

## How to run the Live Lab

```bash
cd ~/workspace/youtube-alt/app
npm run dev:lab
```

- Dev bridge (real data): http://127.0.0.1:1421
- Frontend (hot reload): http://localhost:1420
- `scripts/dev-lab.sh` builds and starts the bridge, starts Vite with
  `VITE_TUBEORA_DEV_BRIDGE=http://127.0.0.1:1421`, waits for both to be
  healthy, and shuts both down cleanly on Ctrl-C.
- A small **"Live Lab · real data"** badge shows in the UI whenever
  bridge mode is active, so real data is never confused with samples.

Modes, so nothing is ever ambiguous:

| Mode | How | Data |
| --- | --- | --- |
| Tauri app (shipped) | APK / `tauri dev` | Rust core via Tauri commands |
| Live Lab | `npm run dev:lab` | Rust core via dev bridge (real) |

Core-switch note (Step 1, 2026-12-13): the shipped Android app now
defaults to the NewPipeExtractor backend (Kotlin plugin
`tauri-plugin-tubeora-core`, vendored jars); DTOs are unchanged, so
the dev bridge still serves the same contract from the Rust core.
Bridge backend parity follow-up: the bridge cannot run the Kotlin
extractor — NewPipe parity is verified via the JVM extractor smoke
(`audit-shots/step1-smoke/`) + on-device tests, not the bridge. The
Library "Extraction core" toggle in bridge mode reflects the bridge
(Rust) backend.
| Sample preview | plain `npm run dev` | Bundled labelled sample data |

Production is unaffected: the bridge is only used when
`VITE_TUBEORA_DEV_BRIDGE` is set **and** the page is not running inside
Tauri. The variable is absent from production builds, and the bridge
crate is excluded from the app workspace (see below), so no bridge code
or dependency can reach the APK.

## Dev bridge

`dev-bridge/` is a standalone Cargo crate (its own `[workspace]` table
keeps it out of the app workspace in `Cargo.toml`, so `cargo check` at
the app root and the CI APK build never see it). It depends on
`../youtube-core` and exposes the same DTOs the frontend already
expects:

| Endpoint | Mirrors Tauri command |
| --- | --- |
| `GET /api/health` | — (liveness) |
| `GET /api/suggestions?q=` | `search_suggestions` |
| `GET /api/search?q=` | `search` |
| `GET /api/home` | `trending` (home_feed) |
| `GET /api/details?id=` | `video_details` |
| `GET /api/streams?id=` | `player_streams` |
| `GET /api/channel?id=` | `channel_videos` |
| `GET /api/proxy?url=` | `proxy_url` (range-capable, 1 MiB upstream chunks) |
| `GET /api/mux?video=&audio=` | `mux_url` (ffmpeg remux pipe) |

- Binds `127.0.0.1` only (port 1421, override with
  `TUBEORA_BRIDGE_PORT`). CORS allows `http://localhost:1420` (and
  `http://127.0.0.1:1420`).
- Hand-rolled HTTP on tokio; no web framework. Dependencies are only
  ones the app already uses (tokio, serde, serde_json, reqwest,
  futures) — and none of them ship, because the crate is dev-only.
- Run it alone: `cargo run --release --manifest-path dev-bridge/Cargo.toml`

## Interaction checklist (Live Lab, real data)

- [ ] Home loads real videos; scroll down → top bar hides, search pill
      squeezes to the left circle; scroll back up → both return.
- [ ] Glass stays legible over bright thumbnails (top nav, search pill,
      player controls).
- [ ] Search: typing shows real suggestions; submit shows real results
      and channel hits.
- [ ] Watch: video actually plays; pause/resume; seek on progressive
      streams; quality chips switch streams; fullscreen works.
- [ ] Mini-player appears and stays usable while scrolling.
- [ ] Channel screen loads real channel + videos.
- [ ] Library: history/favourites update; toggles work; update row
      renders (browser has no Tauri opener — the row state is what is
      being checked here).
- [ ] "Live Lab · real data" badge visible (confirms you are not
      looking at sample data).

## Core switch note (2026-12-13 18:04 IST)

Asif approved switching TubeOra's extraction core to NewPipeExtractor,
with the Rust backend retained behind the same DTO interface. The Live
Lab contract is unchanged: bridge endpoints and DTO JSON stay
identical, so UI testing in the Lab remains valid either way. The
bridge currently mirrors the Rust backend (`youtube-core`); a
NewPipeExtractor-backed bridge (JVM) is the parity follow-up once the
Android plugin lands, so the Lab can exercise the new extractor with
the same endpoints. Until then, extraction-specific verification of
the new core happens through the core-switch smoke in the push gate
(search/details/streams) plus the WasmDroid APK smoke.

## Known limits (honest)

- Browser playback goes through the bridge proxy. Progressive streams
  seek fully; muxed (split video+audio) streams are a live ffmpeg pipe
  and seeking inside them is limited, same as v1 in the app. The
  native Media3 merge remains the app-side fix.
- Livestreams are weak on the iOS InnerTube path (known RustyPipe
  limit) in both app and Lab.
- The Lab proves UI, data and playback logic. It cannot prove Android
  WebView rendering quirks, haptic feel, or real-device scroll
  smoothness — WasmDroid covers install/launch basics, Asif's phone
  decides feel.
- Sample mode (`npm run dev` without the env var) still exists for
  pure layout work; its data is labelled "Sample" everywhere.

## Build log (checkpointed as built)

- [x] Workspace layout checked: root workspace = `youtube-core` +
      `src-tauri`; bridge kept out via its own `[workspace]`.
- [x] Dev bridge crate + endpoints (`dev-bridge/`, hand-rolled HTTP on
      tokio, 127.0.0.1:1421, CORS for localhost:1420).
- [x] Frontend bridge mode + Live Lab badge (`src/api/youtube.ts`
      env-gated bridge calls; `src/App.tsx` real playback + badge in
      bridge mode only; `src/vite-env.d.ts`).
- [x] `dev:lab` / `test:lab` scripts (`scripts/dev-lab.sh`,
      `scripts/test-lab.sh`, `scripts/lab-smoke.mjs`).
- [x] End-to-end verification (2026-12-13): `npm run test:lab` ALL
      CHECKS PASSED — tsc + vite build, `cargo check` (app workspace
      and bridge), bridge release build, live smoke: 14 suggestions
      (first "rust colour"); search "rust" → 20 videos (first "I took
      the best build spot and upset a zerg in Rust...", `byvel5Q6_7s`);
      home → 40 videos, source=discover; details + 20
      recommendations; streams → 20 video-only + 95 audio (no
      progressive for that video, as expected on the iOS path); proxy
      range fetch → HTTP 206, `bytes 0-1023/42860684`. Also verified:
      `/api/channel` (Wally1k, 30 videos), `/api/mux` (valid
      fragmented MP4, `ftyp iso5`, 1440p60 video + mp4a audio), CORS
      header for `http://localhost:1420`, dev page HTTP 200 with the
      bridge URL present only under the env flag, and the production
      bundle contains zero bridge references (dead-code eliminated).
- Note: on this VM `/tmp` is a 512 MB tmpfs that fills during C
  builds; the scripts set `TMPDIR` to `.lab-tmp/` and locate the
  workspace Rust toolchain automatically.
