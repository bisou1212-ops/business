import type { Box } from '../geometry'

/** A page as pixels, `scale` for each point. */
export interface Raster {
  w: number
  h: number
  scale: number
  data: Uint8ClampedArray
}
/** What stands at height `y` is found on `page` of the other document, this far away. */
export interface Shift {
  y: number
  page: number
  dx: number
  dy: number
}

/** Size of the squares that are looked at, in pixels. */
const TILE = 8
/** Lighter than this counts as paper. */
const PAPER = 236
const CLOSE = 56
const NUDGE = [[0, -2], [0, 2], [-2, 0], [2, 0]]

/**
 * Finds what is drawn on a page but not in the other document, at the same place or where the
 * text around it has moved to. Text itself is left out on both sides.
 */
export function compareInk(own: Raster, text: Box[], shifts: Shift[], there: Map<number, { raster: Raster; text: Box[] }>, partner: number | null): { boxes: Box[]; share: number } {
  const mask = maskOf(own, text)
  const masks = new Map([...there].map(([page, t]) => [page, maskOf(t.raster, t.text)]))
  const [cols, rows] = [Math.ceil(own.w / TILE), Math.ceil(own.h / TILE)]
  const bad = new Uint16Array(cols * rows)
  let [ink, odd] = [0, 0]
  for (let ty = 0; ty < rows; ty++) {
    // The lines above and below, which can have moved differently.
    const y = ((ty + 0.5) * TILE) / own.scale
    const ways = candidates(shifts, y, own.scale)
    if (partner !== null) ways.push({ page: partner, dx: 0, dy: 0 })
    for (let tx = 0; tx < cols; tx++) {
      const pixels: number[] = []
      for (let py = ty * TILE; py < Math.min(own.h, (ty + 1) * TILE); py++) for (let px = tx * TILE; px < Math.min(own.w, (tx + 1) * TILE); px++) {
        const at = py * own.w + px
        if (!mask[at] && isInk(own.data, at * 4)) pixels.push(at)
      }
      if (!pixels.length) continue
      ink++
      let least = pixels.length
      for (const v of ways) {
        const t = there.get(v.page)
        if (!t) continue
        least = Math.min(least, misses(own, pixels, t.raster, masks.get(v.page)!, v.dx, v.dy, least))
        if (least < 3) break
      }
      // Programs round differently, so lines may stand a point off.
      if (least >= 3) near: for (const v of ways) for (const [x, y] of NUDGE) {
        const t = there.get(v.page)
        if (!t) continue
        least = Math.min(least, misses(own, pixels, t.raster, masks.get(v.page)!, v.dx + x, v.dy + y, least))
        if (least < 3) break near
      }
      if (least >= 3) {
        bad[ty * cols + tx] = least
        odd++
      }
    }
  }
  return { boxes: gather(bad, cols, rows, own), share: ink ? odd / ink : 0 }
}

function candidates(shifts: Shift[], y: number, scale: number) {
  const out: { page: number; dx: number; dy: number }[] = []
  const add = (list: Shift[]) => {
    let n = 0
    for (const s of list) {
      const v = { page: s.page, dx: Math.round(s.dx * scale), dy: Math.round(s.dy * scale) }
      // Pictures stay in place sideways while words move along their line.
      for (const c of [{ ...v, dx: 0 }, v]) if (!out.some((o) => o.page === c.page && Math.abs(o.dx - c.dx) < 2 && Math.abs(o.dy - c.dy) < 1)) out.push(c)
      if (++n >= 4) break
    }
  }
  const near = [...shifts].sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))
  add(near.filter((s) => s.y <= y))
  add(near.filter((s) => s.y > y))
  return out
}

const isInk = (d: Uint8ClampedArray, p: number) => d[p] < PAPER || d[p + 1] < PAPER || d[p + 2] < PAPER

/** How many of these pixels have nothing like them in the other picture, a pixel more or less. */
function misses(own: Raster, pixels: number[], other: Raster, mask: Uint8Array, dx: number, dy: number, stop: number): number {
  let n = 0
  for (const at of pixels) {
    const [x, y] = [(at % own.w) + dx, Math.floor(at / own.w) + dy]
    if (x < 0 || y < 0 || x >= other.w || y >= other.h) {
      if (++n >= stop) return n
      continue
    }
    if (mask[y * other.w + x]) continue
    let fits = true
    for (let c = 0; c < 3 && fits; c++) {
      let [lo, hi] = [255, 0]
      for (let v = Math.max(0, y - 1); v <= Math.min(other.h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(other.w - 1, x + 1); u++) {
        const k = other.data[(v * other.w + u) * 4 + c]
        if (k < lo) lo = k
        if (k > hi) hi = k
      }
      const k = own.data[at * 4 + c]
      fits = k >= lo - CLOSE && k <= hi + CLOSE
    }
    if (!fits && ++n >= stop) return n
  }
  return n
}

function maskOf(r: Raster, text: Box[]): Uint8Array {
  const out = new Uint8Array(r.w * r.h)
  for (const b of text) {
    const pad = 1.5 * r.scale
    const [x1, x2] = [Math.max(0, Math.floor(b.x * r.scale - pad)), Math.min(r.w, Math.ceil((b.x + b.w) * r.scale + pad))]
    for (let y = Math.max(0, Math.floor(b.y * r.scale - pad)); y < Math.min(r.h, Math.ceil((b.y + b.h) * r.scale + pad)); y++) if (x2 > x1) out.fill(1, y * r.w + x1, y * r.w + x2)
  }
  return out
}

/** Neighbouring squares become one frame. */
function gather(bad: Uint16Array, cols: number, rows: number, r: Raster): Box[] {
  const REACH = 2
  const out: Box[] = []
  const seen = new Uint8Array(bad.length)
  for (let s = 0; s < bad.length; s++) {
    if (!bad[s] || seen[s]) continue
    let [x1, y1, x2, y2, sum] = [cols, rows, 0, 0, 0]
    const stack = [s]
    seen[s] = 1
    while (stack.length) {
      const k = stack.pop()!
      const [x, y] = [k % cols, Math.floor(k / cols)]
      ;[x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)]
      sum += bad[k]
      for (let v = Math.max(0, y - REACH); v <= Math.min(rows - 1, y + REACH); v++) for (let u = Math.max(0, x - REACH); u <= Math.min(cols - 1, x + REACH); u++) {
        const n = v * cols + u
        if (bad[n] && !seen[n]) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    if (sum < 10) continue
    const k = TILE / r.scale
    out.push({ x: x1 * k, y: y1 * k, w: (Math.min(x2 + 1, r.w / TILE) - x1) * k, h: (Math.min(y2 + 1, r.h / TILE) - y1) * k })
  }
  // Frames inside or across each other say the same thing twice.
  for (let more = true; more; ) {
    more = false
    for (let i = 0; i < out.length && !more; i++) for (let j = i + 1; j < out.length && !more; j++) {
      const [a, b] = [out[i], out[j]]
      if (Math.min(a.x + a.w, b.x + b.w) <= Math.max(a.x, b.x) || Math.min(a.y + a.h, b.y + b.h) <= Math.max(a.y, b.y)) continue
      const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
      out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
      out.splice(j, 1)
      more = true
    }
  }
  return out
}

/** Pixels for each point; the same for pages of about the same size. */
export const rasterScale = (w: number, h: number) => Math.min(1.5, Math.round(Math.sqrt(4e6 / (Math.ceil(w / 20) * 20 * Math.ceil(h / 20) * 20)) * 20) / 20 || 0.05)
