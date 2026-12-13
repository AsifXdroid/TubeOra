/**
 * TubeOra haptics (v3.3, 2026-12-13) — semantic feedback.
 *
 * Principles (Asif's sources: Apple HIG Playing Haptics & Motion;
 * Android Haptics Design Principles; Material 3 Motion; Google Design
 * Sound & Touch): haptics CONFIRM, never decorate; match haptic weight
 * to interaction weight; fire exactly with the visual change (80–200 ms
 * off feels disconnected); every haptic pairs with a visible state
 * change; prefer semantic/predefined effects over raw duration buzzes;
 * throttle continuous feedback to meaningful thresholds.
 *
 * Ladder (never breaks an interaction):
 *   1. Tauri plugin (@tauri-apps/plugin-haptics) — selectionFeedback /
 *      impactFeedback / notificationFeedback; Android plays distinct
 *      waveforms per style. Plugin installed in this preview copy
 *      (JS package + Rust crate + capabilities haptics:allow-*).
 *   2. navigator.vibrate — short tuned patterns only (crisp, no long
 *      buzzes), for the web preview / unsupported runtimes.
 *   3. No-op.
 * All calls are fire-and-forget: never awaited in interaction paths,
 * wrapped in try/catch, gated by the user's haptics setting (separate
 * from the motion/reduced-motion setting). Tauri caveat: Android has
 * no vibration standard — feedback may misbehave on some affordable
 * phones, so nothing here may throw or block.
 *
 * Weight map (Android primitives vocabulary):
 *   tick        ≈ PRIMITIVE_TICK / selection — nav, chips, detents
 *   click       ≈ PRIMITIVE_CLICK / light impact — taps, play/pause
 *   thud        ≈ PRIMITIVE_THUD / medium impact — collisions, landings,
 *                 consequential confirms (subscribe, hero Play)
 *   success     ≈ notification success — save completed
 *   warning     ≈ notification warning — error/empty state shown
 *   lowTick     ≈ LOW_TICK primitive — scroll-chrome thresholds
 *   heavyClick  ≈ EFFECT_HEAVY_CLICK — long-press menu open (real app)
 *   doubleClick ≈ EFFECT_DOUBLE_CLICK — unavailable, sparingly
 */

export type HapticKind =
  | 'tick'
  | 'click'
  | 'thud'
  | 'success'
  | 'warning'
  | 'lowTick'
  | 'heavyClick'
  | 'doubleClick'

const STORAGE_KEY = 'tubeora-haptics-enabled'

let enabledCache: boolean | null = null

export function hapticsEnabled(): boolean {
  if (enabledCache !== null) return enabledCache
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    enabledCache = raw === null ? true : raw === '1'
  } catch {
    enabledCache = true
  }
  return enabledCache
}

export function setHapticsEnabled(on: boolean): void {
  enabledCache = on
  try {
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0')
  } catch {
    /* storage unavailable — in-memory flag still applies */
  }
}

function inTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

type PluginModule = typeof import('@tauri-apps/plugin-haptics')

let pluginPromise: Promise<PluginModule | null> | null = null

function loadPlugin(): Promise<PluginModule | null> {
  if (!inTauriRuntime()) return Promise.resolve(null)
  if (!pluginPromise) {
    pluginPromise = import('@tauri-apps/plugin-haptics').catch(() => null)
  }
  return pluginPromise
}

const FALLBACK: Record<HapticKind, number | number[]> = {
  tick: 8,
  click: 12,
  thud: [18, 30, 12],
  success: [12, 40, 12],
  warning: [20, 50, 20],
  lowTick: 6,
  heavyClick: 25,
  doubleClick: [12, 60, 12],
}

function webVibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern)
    }
  } catch {
    /* actuator unavailable — haptics must never break the interaction */
  }
}

function pluginCall(p: PluginModule, kind: HapticKind): Promise<unknown> {
  switch (kind) {
    case 'tick':
    case 'lowTick':
      return p.selectionFeedback()
    case 'click':
      return p.impactFeedback('light')
    case 'thud':
      return p.impactFeedback('medium')
    case 'heavyClick':
      return p.impactFeedback('heavy')
    case 'success':
      return p.notificationFeedback('success')
    case 'warning':
    case 'doubleClick':
      return p.notificationFeedback('warning')
  }
}

/* Throttle: continuous feedback (shelf snap, scrub detents) may fire at
 * most once per window per channel — ticks at thresholds, never a drone. */
const lastFired = new Map<string, number>()

function throttled(channel: string, windowMs: number): boolean {
  const now = performance.now()
  const last = lastFired.get(channel) ?? -Infinity
  if (now - last < windowMs) return true
  lastFired.set(channel, now)
  return false
}

export function haptic(kind: HapticKind): void {
  if (!hapticsEnabled()) return
  try {
    void loadPlugin()
      .then((p) => {
        if (p) return pluginCall(p, kind)
        webVibrate(FALLBACK[kind])
        return undefined
      })
      .catch(() => webVibrate(FALLBACK[kind]))
  } catch {
    webVibrate(FALLBACK[kind])
  }
}

/** Selection changed — nav switch, chip select, quality change. */
export function tick(channel = 'tick', throttleMs = 0): void {
  if (throttleMs > 0 && throttled(channel, throttleMs)) return
  haptic('tick')
}

/** Light tap confirmed — card tap, play/pause, search submit. */
export function click(): void {
  haptic('click')
}

/** Collision / consequential confirm — mini-player lands, subscribe, hero Play. */
export function thud(): void {
  haptic('thud')
}

/** Task completed — saved to library. */
export function success(): void {
  haptic('success')
}

/** Something needs attention — error/empty state became visible. */
export function warning(): void {
  haptic('warning')
}
