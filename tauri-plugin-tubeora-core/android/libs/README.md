# Vendored extraction jars

TubeOra copies (does not fork) its extraction core. These jars are the
exact published artifacts, vendored because Gradle resolves the APK's
classpath against the app/root repositories — a JitPack repository
declared in this plugin would not apply to the app build.

| Jar | Source | License |
| --- | --- | --- |
| NewPipeExtractor-v0.27.1.jar | JitPack `com.github.TeamNewPipe:NewPipeExtractor:v0.27.1` (includes timeago-parser classes) | GPL-3.0-or-later |
| nanojson-e9d656dd.jar | JitPack `com.github.TeamNewPipe:nanojson:e9d656dd…` | MIT |
| jsoup-1.24.1.jar | Maven Central `org.jsoup:jsoup:1.24.1` | MIT |
| protobuf-javalite-4.36.2.jar | Maven Central `com.google.protobuf:protobuf-javalite:4.36.2` | BSD-3-Clause |
| rhino-1.8.1.jar | Maven Central `org.mozilla:rhino:1.8.1` | MPL-2.0 |
| rhino-engine-1.8.1.jar | Maven Central `org.mozilla:rhino-engine:1.8.1` | MPL-2.0 |
| jsr305-3.0.2.jar | Maven Central `com.google.code.findbugs:jsr305:3.0.2` | BSD |

Versions match NewPipeExtractor v0.27.1's `gradle/libs.versions.toml`.

## Updating the extractor

1. Pick the new NewPipeExtractor release tag.
2. Download its jar from JitPack:
   `https://jitpack.io/com/github/TeamNewPipe/NewPipeExtractor/<tag>/NewPipeExtractor-<tag>.jar`
3. Read the new release's `gradle/libs.versions.toml`; refresh any
   runtime jars whose versions changed (nanojson is pinned by commit
   on JitPack).
4. Replace the jars here, update the file list in
   `../build.gradle.kts`, rebuild the APK, and re-run the extraction
   smoke (search / details / streams / livestream).
