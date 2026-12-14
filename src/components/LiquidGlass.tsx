import React, { useEffect, useId, useRef, useState } from 'react'
import { generateGlassDisplacementMap, type RefractionMap } from '../utils/glassSdf'
import { registerGlassPress } from '../utils/glassPress'

interface LiquidGlassProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
  radius?: number
  bezelWidth?: number
  refractionScale?: number
  refract?: boolean
  interactive?: boolean
  /** v3.2 tint variants: backdrop brightness / blur in the refraction chain */
  brightness?: number
  blurPx?: number
}

let cachedSupportsUrlBackdrop: boolean | null = null
function supportsUrlBackdropFilter(): boolean {
  if (cachedSupportsUrlBackdrop !== null) return cachedSupportsUrlBackdrop
  if (typeof CSS === 'undefined' || !CSS.supports) {
    cachedSupportsUrlBackdrop = false
    return false
  }
  // Chromium supports SVG url(#id) inside backdrop-filter; WebKit/Firefox do not
  const isChromium =
    typeof navigator !== 'undefined' && /Chrome|Chromium|Edg\//.test(navigator.userAgent)
  cachedSupportsUrlBackdrop =
    isChromium && CSS.supports('backdrop-filter', 'url(#x) blur(10px)')
  return cachedSupportsUrlBackdrop
}

/**
 * Liquid Glass container. Material adopted from bilalgursen/liquid-glass
 * (MIT, 2026-12-14): SDF refraction map with their ratio^8 falloff
 * (glassSdf.ts), press spring morph driving refraction/blur/optics
 * (glassPress.ts + glassPhysics.ts). Chromatic dispersion keeps
 * TubeOra's existing 1 / 0.88 / 0.76 channel ratios. Specular rim +
 * caustic/top-reflection/inner-shading layers live in index.css and
 * read the press CSS vars this component's registration writes.
 */
export function LiquidGlass({
  children,
  className = '',
  radius = 22,
  bezelWidth = 16,
  refractionScale = 18,
  refract = true,
  interactive = true,
  brightness = 1.04,
  blurPx = 14,
  style,
  onMouseMove,
  ...rest
}: LiquidGlassProps) {
  const ref = useRef<HTMLDivElement>(null)
  const dispRRef = useRef<SVGFEDisplacementMapElement>(null)
  const dispGRef = useRef<SVGFEDisplacementMapElement>(null)
  const dispBRef = useRef<SVGFEDisplacementMapElement>(null)
  const rawId = useId()
  const filterId = `lg-refract-${rawId.replace(/:/g, '')}`
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [map, setMap] = useState<RefractionMap | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || !refract || !supportsUrlBackdropFilter()) return

    const update = () => {
      const rect = el.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w > 10 && h > 10) {
        setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
      }
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [refract])

  useEffect(() => {
    if (!refract || !supportsUrlBackdropFilter() || size.w === 0 || size.h === 0) return
    setMap(generateGlassDisplacementMap(size.w, size.h, radius, bezelWidth))
  }, [refract, size.w, size.h, radius, bezelWidth])

  const useSvgRefraction = refract && Boolean(map) && supportsUrlBackdropFilter()
  // Their map scale decodes offsets to px; refractionScale keeps its
  // TubeOra meaning as a strength trim around the 18px reference.
  const baseScale = map ? map.scale * (refractionScale / 18) : refractionScale

  // Press spring morph: refraction rises and frost blur clears while
  // pressed (their pressedLens), written straight to the SVG filter +
  // backdrop blur so no React re-render happens per frame.
  const baseScaleRef = useRef(baseScale)
  baseScaleRef.current = baseScale
  const blurRef = useRef(blurPx)
  blurRef.current = blurPx
  const brightnessRef = useRef(brightness)
  brightnessRef.current = brightness
  const filterIdRef = useRef(filterId)
  filterIdRef.current = filterId
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return registerGlassPress(el, {
      swellX: 0.012,
      swellY: 0.01,
      onFrame: ({ refractMult, blurMult }) => {
        const s = baseScaleRef.current * refractMult
        dispRRef.current?.setAttribute('scale', String(s))
        dispGRef.current?.setAttribute('scale', String(s * 0.88))
        dispBRef.current?.setAttribute('scale', String(s * 0.76))
        if (supportsUrlBackdropFilter()) {
          el.style.backdropFilter = `url(#${filterIdRef.current}) blur(${(blurRef.current * blurMult).toFixed(2)}px) saturate(165%) brightness(${brightnessRef.current})`
        }
      },
    })
  }, [])

  return (
    <div
      ref={ref}
      onMouseMove={onMouseMove}
      style={{
        borderRadius: `${radius}px`,
        ...(useSvgRefraction
          ? { backdropFilter: `url(#${filterId}) blur(${blurPx}px) saturate(165%) brightness(${brightness})` }
          : {}),
        ...style,
      }}
      data-glass-press="liquid"
      className={`liquid-glass glass-press ${interactive ? 'glass-interactive group/glass' : ''} overflow-hidden ${className}`}
      {...rest}
    >
      {useSvgRefraction && (
        <svg
          width="0"
          height="0"
          className="absolute pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            <filter
              id={filterId}
              x="0%"
              y="0%"
              width="100%"
              height="100%"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                href={map!.href}
                x="0"
                y="0"
                width={size.w}
                height={size.h}
                preserveAspectRatio="none"
                result="sdfMap"
              />
              {/* Subtle RGB Chromatic Dispersion across curved bezel */}
              <feDisplacementMap
                ref={dispRRef}
                in="SourceGraphic"
                in2="sdfMap"
                scale={baseScale}
                xChannelSelector="R"
                yChannelSelector="G"
                result="dispR"
              />
              <feColorMatrix
                in="dispR"
                type="matrix"
                values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                result="onlyR"
              />
              <feDisplacementMap
                ref={dispGRef}
                in="SourceGraphic"
                in2="sdfMap"
                scale={baseScale * 0.88}
                xChannelSelector="R"
                yChannelSelector="G"
                result="dispG"
              />
              <feColorMatrix
                in="dispG"
                type="matrix"
                values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
                result="onlyG"
              />
              <feDisplacementMap
                ref={dispBRef}
                in="SourceGraphic"
                in2="sdfMap"
                scale={baseScale * 0.76}
                xChannelSelector="R"
                yChannelSelector="G"
                result="dispB"
              />
              <feColorMatrix
                in="dispB"
                type="matrix"
                values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
                result="onlyB"
              />
              <feBlend in="onlyR" in2="onlyG" mode="screen" result="rg" />
              <feBlend in="rg" in2="onlyB" mode="screen" />
            </filter>
          </defs>
        </svg>
      )}

      {interactive && (
        <div className="pointer-events-none absolute inset-0 opacity-0 group-hover/glass:opacity-100 transition-opacity duration-500 glass-interactive-glow z-[1]" />
      )}
      <div className="relative z-[3] h-full w-full">{children}</div>
    </div>
  )
}
