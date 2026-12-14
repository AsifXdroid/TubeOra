/**
 * Liquid Glass refraction map, adopted as-is from bilalgursen/liquid-glass
 * (MIT) — src/components/liquid-glass/controls/glass/refractionMap.ts
 * (fetched 2026-12-14): the liquid-glass.vercel.app edge refraction baked
 * into an feDisplacementMap image so a CSS backdrop-filter can bend the
 * live page behind a DOM element.
 *
 * Their formula, unchanged: offsets follow the reference shader
 * -dir · strength · ratio^8, masked by smoothstep(1.5, -0.5, d), encoded
 * (offset/scale + 0.5) * 255 with the returned scale decoding back to px.
 *
 * Adaptation A2 (see GLASS_ADOPT_NOTES.md): their `basis` is the reference
 * shader's full-window canvas; element-local we use a square basis of
 * min(w, h) with strength = bezelWidth / min(w, h), so the peak offset is
 * ≈ bezelWidth px — TubeOra's existing bezelWidth prop semantics.
 * Maps are cached per size/radius/bezel and regenerated only on resize,
 * never per frame.
 */

export type RefractionMap = {
  /** PNG data URL: R/G hold the x/y sample offset around 0.5. */
  href: string
  /** feDisplacementMap scale that decodes the offsets back to px. */
  scale: number
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1)
  return t * t * (3 - 2 * t)
}

function sdBox(px: number, py: number, bx: number, by: number) {
  const dx = Math.abs(px) - bx
  const dy = Math.abs(py) - by
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0)
}

/**
 * Their createRefractionMap for the 'rounded' shape (TubeOra's glass is
 * rounded-rect; circle/ellipse/rectangle shapes exist upstream but no
 * TubeOra surface needs them — not overdoing it).
 */
function createRefractionMap(
  width: number,
  height: number,
  radius: number,
  strength: number,
  basis: { width: number; height: number },
): RefractionMap | null {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const hx = width / 2
  const hy = height / 2
  const minHalf = Math.min(hx, hy)
  const r = Math.min(radius, minHalf)
  const offsets = new Float32Array(w * h * 2)
  let max = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx
      const py = y + 0.5 - hy
      const d = sdBox(px, py, hx - r, hy - r) - r
      const ratio = Math.min(Math.max(1 - Math.abs(d) / minHalf, 0), 1)
      const len = Math.max(Math.hypot(px, py), 0.0001)
      const k = strength * Math.pow(Math.min(ratio, 1), 8) * smoothstep(1.5, -0.5, d)
      const ox = (-px / len) * k * basis.width
      const oy = (-py / len) * k * basis.height
      offsets[(y * w + x) * 2] = ox
      offsets[(y * w + x) * 2 + 1] = oy
      max = Math.max(max, Math.abs(ox), Math.abs(oy))
    }
  }

  const scale = Math.max(max * 2, 1)
  const image = ctx.createImageData(w, h)
  for (let i = 0; i < w * h; i++) {
    image.data[i * 4] = Math.round((offsets[i * 2] / scale + 0.5) * 255)
    image.data[i * 4 + 1] = Math.round((offsets[i * 2 + 1] / scale + 0.5) * 255)
    image.data[i * 4 + 2] = 128
    image.data[i * 4 + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return { href: canvas.toDataURL(), scale }
}

const cache = new Map<string, RefractionMap>()

export function generateGlassDisplacementMap(
  width: number,
  height: number,
  cornerRadius: number,
  bezelWidth = 18,
): RefractionMap | null {
  const w = Math.max(32, Math.round(width))
  const h = Math.max(32, Math.round(height))
  const r = Math.min(cornerRadius, Math.min(w, h) / 2)
  const bw = Math.min(bezelWidth, Math.min(w, h) / 2)
  const key = `${w}x${h}:${Math.round(r)}:${Math.round(bw)}`

  const hit = cache.get(key)
  if (hit) return hit

  if (typeof document === 'undefined') return null

  // Adaptation A2: square element-local basis (see header).
  const minDim = Math.min(w, h)
  const map = createRefractionMap(w, h, r, bw / minDim, { width: minDim, height: minDim })
  if (!map) return null
  if (cache.size > 60) cache.clear()
  cache.set(key, map)
  return map
}
