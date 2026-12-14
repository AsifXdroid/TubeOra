/**
 * Liquid Glass press runtime, following bilalgursen/liquid-glass (MIT)
 * controls/glass/runtime.ts structure: global pointer listeners wake a
 * shared rAF loop; the loop steps each pressed control's springs and
 * stops again when nothing moves. Their renderer writes WebGL uniforms;
 * TubeOra's glass is CSS/SVG, so the same pressedLens() optics are
 * written as CSS custom properties (Adaptation A1, GLASS_ADOPT_NOTES.md).
 *
 * Per frame, per pressed element:
 *   press spring (PRESS 16/0.6)      → pressedLens() optics vars
 *   X spring (HOVER_X 17/0.42)       → --lg-sx (liquid swell, out of phase)
 *   Y spring (HOVER_Y 12/0.34)       → --lg-sy
 * Optics vars consumed by index.css glass layers; --lg-refract-mult /
 * --lg-blur-mult consumed by LiquidGlass's SVG filter.
 */
import { useCallback, useRef } from 'react'
import {
  HOVER_X,
  HOVER_Y,
  PRESS,
  pressedLens,
  scaleOptics,
  sliderOptics,
  stepSpring,
  type Spring,
} from './glassPhysics'

/** CLEAR glass is already clear; their slider rests frostier (Adaptation A6). */
const FROST_AT_REST = 0.12

export type GlassPressVars = {
  press: number
  refractMult: number
  blurMult: number
}

type GlassPressState = {
  el: HTMLElement
  press: Spring
  sx: Spring
  sy: Spring
  held: boolean
  pointerId: number
  swellX: number
  swellY: number
  scale: boolean
  restRefract: number
  restBlurCenter: number
  onFrame?: (vars: GlassPressVars) => void
}

const states = new Map<HTMLElement, GlassPressState>()
let raf = 0
let lastT = 0
let listenersInstalled = false

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function writeVars(s: GlassPressState) {
  const rect = s.el.getBoundingClientRect()
  const w = Math.max(rect.width, 1)
  const h = Math.max(rect.height, 1)
  // Their scaleOptics: spatial optics designed for a 120-unit lens.
  const optics = scaleOptics(sliderOptics, h / 120)
  const lens = pressedLens(s.press.x, { w, h }, { w, h }, FROST_AT_REST, optics)
  const st = s.el.style
  st.setProperty('--lg-press', s.press.x.toFixed(4))
  if (s.scale) {
    st.setProperty('--lg-sx', (1 + s.sx.x * s.swellX).toFixed(4))
    st.setProperty('--lg-sy', (1 + s.sy.x * s.swellY).toFixed(4))
  }
  st.setProperty('--lg-frost-a', (lens.frost * 0.5).toFixed(4))
  st.setProperty('--lg-rim-o', (lens.rim / sliderOptics.rimIntensity).toFixed(4))
  st.setProperty('--lg-caustic-a', (lens.caustic * 1.6).toFixed(4))
  st.setProperty('--lg-toprefl-a', (lens.topRefl * 0.5).toFixed(4))
  st.setProperty('--lg-inner-a', (lens.inner * 2.2).toFixed(4))
  st.setProperty('--lg-sh-a', (lens.shadowOpacity * 1.6).toFixed(4))
  st.setProperty('--lg-sh-blur', `${lens.shadowSoftness.toFixed(1)}px`)
  st.setProperty('--lg-sh-y', `${lens.shadowOffset.toFixed(1)}px`)
  // Adaptation A3: clamp the refraction multiplier (fixed-size DOM
  // element cannot grow like their canvas lens).
  const refractMult = Math.min(Math.max(lens.refract / s.restRefract, 1), 2.5)
  // Adaptation A4: blur anchored so rest = the approved CLEAR blur.
  const blurMult = lens.blurCenter / s.restBlurCenter
  st.setProperty('--lg-refract-mult', refractMult.toFixed(4))
  st.setProperty('--lg-blur-mult', blurMult.toFixed(4))
  s.onFrame?.({ press: s.press.x, refractMult, blurMult })
}

function tick(t: number) {
  raf = 0
  const dt = Math.min((t - lastT) / 1000 || 0.016, 0.05)
  lastT = t
  let moving = false
  for (const s of states.values()) {
    const target = s.held ? 1 : 0
    const a = stepSpring(s.press, target, PRESS.omega, PRESS.zeta, dt)
    const b = stepSpring(s.sx, target, HOVER_X.omega, HOVER_X.zeta, dt)
    const c = stepSpring(s.sy, target, HOVER_Y.omega, HOVER_Y.zeta, dt)
    if (a || b || c) {
      moving = true
      writeVars(s)
    }
  }
  if (moving) raf = requestAnimationFrame(tick)
}

/** Their wake(): any press or release starts the loop, which stops again if nothing moved. */
function wake() {
  if (!raf) {
    lastT = performance.now()
    raf = requestAnimationFrame(tick)
  }
}

function snap(s: GlassPressState) {
  // Reduced motion: no spring wobble — land on the target instantly.
  const target = s.held ? 1 : 0
  s.press.x = target
  s.press.v = 0
  s.sx.x = target
  s.sx.v = 0
  s.sy.x = target
  s.sy.v = 0
  writeVars(s)
}

function setHeld(s: GlassPressState, held: boolean) {
  if (s.held === held) return
  s.held = held
  if (reducedMotion()) snap(s)
  else wake()
}

function findState(target: EventTarget | null): GlassPressState | undefined {
  let node = target as HTMLElement | null
  while (node) {
    const s = states.get(node)
    if (s) return s
    node = node.parentElement
  }
  return undefined
}

function installListeners() {
  if (listenersInstalled || typeof window === 'undefined') return
  listenersInstalled = true
  // Their listener set: pointerdown / pointerup / pointercancel / pointerout
  // wake the loop; a held pointer lights the glass where the press landed.
  window.addEventListener(
    'pointerdown',
    (e) => {
      const s = findState(e.target)
      if (!s) return
      s.pointerId = e.pointerId
      setHeld(s, true)
    },
    { passive: true, capture: true },
  )
  const lift = (e: PointerEvent) => {
    for (const s of states.values()) {
      if (s.held && s.pointerId === e.pointerId) setHeld(s, false)
    }
  }
  window.addEventListener('pointerup', lift, { passive: true, capture: true })
  window.addEventListener('pointercancel', lift, { passive: true, capture: true })
  window.addEventListener(
    'pointerout',
    (e) => {
      const s = findState(e.target)
      if (s && s.held && !s.el.contains(e.relatedTarget as Node)) setHeld(s, false)
    },
    { passive: true, capture: true },
  )
  // Space / Enter on the focused control presses it too (their key light).
  window.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    const s = findState(e.target)
    if (s) setHeld(s, true)
  })
  window.addEventListener('keyup', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    const s = findState(e.target)
    if (s) setHeld(s, false)
  })
}

export type GlassPressOptions = {
  /** Swell amounts for the X/Y springs (their hover swell, as scale deltas). */
  swellX?: number
  swellY?: number
  /** false = optics only, no transform scale (elements whose transform is owned elsewhere). */
  scale?: boolean
  onFrame?: (vars: GlassPressVars) => void
}

export function registerGlassPress(el: HTMLElement, opts: GlassPressOptions = {}): () => void {
  installListeners()
  const rect = el.getBoundingClientRect()
  const optics = scaleOptics(sliderOptics, Math.max(rect.height, 1) / 120)
  const rest = pressedLens(0, { w: rect.width, h: rect.height }, { w: rect.width, h: rect.height }, FROST_AT_REST, optics)
  const s: GlassPressState = {
    el,
    press: { x: 0, v: 0 },
    sx: { x: 0, v: 0 },
    sy: { x: 0, v: 0 },
    held: false,
    pointerId: -1,
    swellX: opts.swellX ?? 0.05,
    swellY: opts.swellY ?? 0.04,
    scale: opts.scale ?? true,
    restRefract: rest.refract,
    restBlurCenter: rest.blurCenter,
    onFrame: opts.onFrame,
  }
  states.set(el, s)
  writeVars(s)
  return () => {
    states.delete(el)
  }
}

/** React hook: const ref = useGlassPress<HTMLButtonElement>() → ref={ref}.
 *  Callback ref so conditionally-rendered chrome (Watch controls)
 *  registers when it appears and unregisters when it leaves. */
export function useGlassPress<T extends HTMLElement>(opts: GlassPressOptions = {}) {
  const optsRef = useRef(opts)
  optsRef.current = opts
  const cleanupRef = useRef<(() => void) | null>(null)
  const elRef = useRef<T | null>(null)
  // Registration lives entirely in the ref callback: React calls it
  // with null on unmount (and cycles it under StrictMode), so register
  // and unregister stay paired. An effect cleanup here would unregister
  // during StrictMode's effect cycle without re-registering.
  const ref = useCallback((el: T | null) => {
    if (elRef.current && elRef.current !== el) {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
    elRef.current = el
    if (el && !cleanupRef.current) cleanupRef.current = registerGlassPress(el, optsRef.current)
    if (!el) {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [])
  return ref
}
