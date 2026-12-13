# TubeOra

**TubeOra** is a pure-Rust YouTube alternative for modern Android phones
(Android 10 / API 29 and above, arm64): search with live suggestions,
a Discover home feed, channels, and in-app playback — no Google
account, no ads, no tracking.

- **Core:** [RustyPipe](https://codeberg.org/ThetaDev/rustypipe) (Rust
  InnerTube client inspired by NewPipe) vendored in the `youtube-core`
  crate behind stable DTOs, so the extractor can be patched in-house.
- **App:** Tauri 2 + React + TypeScript + Tailwind, Rust backend with a
  local range-capable stream proxy (Playora pattern). Dark Apple-TV-clean
  UI with true Liquid Glass on floating chrome only, spring motion and
  semantic haptics (Tauri haptics plugin, with fallbacks).
- **License:** GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE](NOTICE)
  for credits (RustyPipe, NewPipe).

## Download / Updates

- **APK:** every build is published on
  [GitHub Releases](https://github.com/AsifXdroid/TubeOra/releases)
  (Android 10+, arm64). Download the `.apk`, allow installs from your
  browser when Android asks, and install.
- **Updates:** the app checks GitHub Releases for a newer version
  (Library → App updates, plus a quiet check at most twice a day) and
  opens the download for you. New builds install over the old one —
  your library and settings stay.
- **Builds:** GitHub Actions (`.github/workflows/build-apk.yml`) builds
  the APK on demand, on version tags, and on version bumps. Builds are
  debug-signed with the committed CI debug key (`ci/debug.keystore.b64`,
  standard debug credentials) so signatures stay stable across builds;
  a production release key via GitHub Secrets is the later store step.

## Develop

```bash
npm install
npm run tauri dev        # desktop dev (Android is the target)
cargo run -p youtube-core --example smoke   # live core smoke test
npx tauri android build --debug --apk --target aarch64   # Android APK
```

App icons are generated from the text SVG source at build time:

```bash
npx tauri icon src-tauri/icons/icon.svg
```

## Status

v0.1: Home (Discover feed — YouTube retired Trending upstream), Search
(suggestions + results), Watch (player + quality picker +
recommendations), Channel, Library (on-device history + favorites),
scroll-driven chrome (top bar hides on scroll, search pill squeezes to
a corner circle), haptics + motion settings. Known limits: most
videos use split audio/video streams served via the iOS InnerTube
client path; livestreams are weak upstream; Android playback of split
streams needs the planned native Media3 merge (progressive streams
play today).
