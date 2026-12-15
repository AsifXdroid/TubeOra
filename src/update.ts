import { invoke } from '@tauri-apps/api/core'

/**
 * TubeOra update check — GitHub Releases (Asif, 2026-12-13).
 *
 * Asks GitHub for the latest release of AsifXdroid/TubeOra, compares its
 * tag with the running app version, and if a newer APK asset exists,
 * surfaces it so the user can open the download in the system browser
 * and install over the current app (same debug signature across CI
 * builds, so install-over updates keep working).
 *
 * Design rules: silent on failure (offline = no banner, never an error
 * wall), auto-check once per app launch, then sleeps until the next
 * launch, no analytics, no extra
 * network calls beyond the one releases request.
 */

export interface UpdateInfo {
  /** Newer version, e.g. "0.3.1" (no leading v). */
  version: string
  /** Direct APK download URL (GitHub release asset). */
  url: string
  /** Release title, when present. */
  title: string
  /** Release notes (markdown, may be empty). */
  notes: string
}

const RELEASES_URL =
  'https://api.github.com/repos/AsifXdroid/TubeOra/releases/latest'
const LAST_CHECK_KEY = 'tubeora-update-last-check'
const AUTO_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000

/** Parse "v1.2.3" / "1.2.3" into [1,2,3]; null when unparseable. */
export function parseVersion(v: string): [number, number, number] | null {
  const m = v.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** True when `candidate` is strictly newer than `current`. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

/** Running app version; falls back to the build-time constant outside Tauri. */
export async function currentVersion(): Promise<string> {
  try {
    const { getVersion } = await import('@tauri-apps/api/app')
    return await getVersion()
  } catch {
    return '0.4.3'
  }
}

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

/**
 * Check GitHub for a newer release.
 * Returns UpdateInfo when an update is available, null when up to date,
 * and throws only on network/parse failure (callers decide how to show it).
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const res = await fetch(RELEASES_URL, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  if (!res.ok) throw new Error(`GitHub releases check failed: ${res.status}`)
  const data = (await res.json()) as {
    tag_name?: string
    name?: string
    body?: string
    html_url?: string
    assets?: ReleaseAsset[]
  }
  const tag = data.tag_name ?? ''
  const version = tag.replace(/^v/i, '')
  const current = await currentVersion()
  if (!isNewer(version, current)) return null

  const assets = data.assets ?? []
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
  const picked = isAndroid
    ? assets.find((a) => /\.apk$/i.test(a.name) && /arm64/i.test(a.name)) ??
      assets.find((a) => /\.apk$/i.test(a.name))
    : assets.find((a) => /\.(AppImage|deb|dmg|exe|msi)$/i.test(a.name))

  const url = picked?.browser_download_url ?? data.html_url
  if (!url) return null

  return {
    version,
    url,
    title: data.name ?? `TubeOra v${version}`,
    notes: data.body ?? '',
  }
}

/** True when the 12-hour auto-check window has elapsed (or never ran). */
export function autoCheckDue(): boolean {
  try {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0)
    return Date.now() - last >= AUTO_CHECK_INTERVAL_MS
  } catch {
    return true
  }
}

export function markChecked(): void {
  try {
    localStorage.setItem(LAST_CHECK_KEY, String(Date.now()))
  } catch {
    /* storage unavailable — auto-check simply runs again next launch */
  }
}

/** Open the release/APK download in the system browser. */
export async function openUpdate(url: string): Promise<void> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    await invoke('plugin:opener|open_url', { url })
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
