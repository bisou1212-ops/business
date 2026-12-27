import type { Matrix } from './geometry'
import { rotatedSize } from './geometry'
import { layoutText, type Run } from './textLayout'
import type { Ttf } from './ttf'
import { type FontFamily, type Page, totalRot } from './types'

/** Where it stands: one of nine places, or repeated all over the page. */
export const PLACES = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export type Place = (typeof PLACES)[number] | 'tile'

/** A word or picture across the page. Sizes are relative, so that it suits pages of any size. */
export interface Watermark {
  kind: 'text' | 'image'
  text: string
  font: FontFamily
  bold: boolean
  color: string
  image: { asset: string; w: number; h: number } | null
  opacity: number
  /** Degrees, counterclockwise as seen on the page. */
  angle: number
  /** Share of the page that one of them takes up, 0..1. */
  scale: number
  place: Place
  /** Beneath the content of the page instead of over it. */
  under: boolean
  /** Chosen for the whole document or up to its end, so that pages added later get it too. */
  all: boolean
}

export const hasWatermark = (w: Watermark) => (w.kind === 'text' ? !!w.text.trim() : !!w.image)

const SIZE = 100
/** One mark, in a box of its own with y down. Letters are `SIZE` points high. */
export type Body = { w: number; h: number } & ({ size: number; runs: Run[] } | { asset: string })

export function bodyOf(w: Watermark, chain: (family: FontFamily, bold: boolean) => Ttf[]): Body | null {
  if (!hasWatermark(w)) return null
  if (w.kind === 'image') return { w: w.image!.w, h: w.image!.h, asset: w.image!.asset }
  const fonts = chain(w.font, w.bold)
  const text = w.text.replace(/^\s*\n|\s+$/g, '')
  const wide = Math.max(1, ...layoutText(text, SIZE, 1e9, 'left', fonts).runs.map((r) => r.x + r.glyphs.reduce((s, g) => s + (r.font.advance(g) * SIZE) / 1000, 0)))
  const { runs, height } = layoutText(text, SIZE, wide + 1, 'center', fonts)
  return { w: wide, h: height, size: SIZE, runs }
}

/** Where the marks go: from the box of one to the page as it is displayed, y down. */
export function spots(w: Watermark, body: Body, page: Page): Matrix[] {
  const [W, H] = rotatedSize(totalRot(page), page.width, page.height)
  const a = (w.angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(a), Math.sin(a)]
  const bw = body.w * Math.abs(cos) + body.h * Math.abs(sin)
  const bh = body.w * Math.abs(sin) + body.h * Math.abs(cos)
  const k = w.scale * Math.min(W / bw, H / bh)
  const at = (x: number, y: number): Matrix => {
    const [A, B, C, D] = [cos * k, -sin * k, sin * k, cos * k]
    return [A, B, C, D, x - (A * body.w + C * body.h) / 2, y - (B * body.w + D * body.h) / 2]
  }
  if (w.place !== 'tile') {
    const i = PLACES.indexOf(w.place)
    // A little room to the edge, unless the mark needs all of it.
    const along = (n: number, room: number, own: number) => {
      const gap = Math.min(28, Math.max(0, (room - own) / 2))
      return n === 0 ? gap + own / 2 : n === 1 ? room / 2 : room - gap - own / 2
    }
    return [at(along(i % 3, W, bw * k), along(Math.floor(i / 3), H, bh * k))]
  }
  // In rows along the text, every other one shifted by half.
  const least = Math.min(W, H) * 0.05
  const dx = body.w * k + Math.max(least, body.w * k * 0.25)
  const dy = body.h * k + Math.max(least, body.h * k * 0.6)
  const reach = Math.hypot(W, H) / 2
  const [cols, rows] = [Math.ceil(reach / dx) + 1, Math.ceil(reach / dy) + 1]
  const out: Matrix[] = []
  for (let r = -rows; r <= rows; r++) {
    for (let c = -cols; c <= cols; c++) {
      const [u, v] = [(c + (r & 1 ? 0.5 : 0)) * dx, r * dy]
      const [x, y] = [W / 2 + u * cos + v * sin, H / 2 - u * sin + v * cos]
      if (x + (bw * k) / 2 > 0 && x - (bw * k) / 2 < W && y + (bh * k) / 2 > 0 && y - (bh * k) / 2 < H) out.push(at(x, y))
    }
  }
  return out
}

/** Sets or removes (`mark: null`) the watermark. */
export const applyWatermark = (pages: Page[], mark: Watermark | null, on: (i: number) => boolean): Page[] =>
  pages.map((p, i) => {
    const { watermark: _, ...rest } = p
    return mark && on(i) ? { ...rest, watermark: mark } : p.watermark ? rest : p
  })
