import { type PDFContext, PDFDocument, type PDFImage, PDFName, type PDFRef, PDFString } from 'pdf-lib'
import { embedFont, type Subsetter } from '../fontEmbed'
import type { Ttf } from '../ttf'

const f = (v: number) => (Number.isFinite(v) ? String(+v.toFixed(3)) : '0')
const N = (s: string) => PDFName.of(s)
const colour = (c: string) => [1, 3, 5].map((i) => f(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ')

export interface Picture {
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
}
export interface Stroke {
  color: string
  width: number
  dash?: number[]
}
export type Seg = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z']
export interface Gradient {
  stops: { at: number; color: string }[]
  /** Direction in degrees, clockwise from left to right. */
  angle: number
  /** Goes outwards from this point, given as parts of the width and height. */
  centre?: [number, number]
}
export type Fill = string | Gradient
export interface GlyphRun {
  font: Ttf
  size: number
  color: string
  glyphs: { gid: number; ch: string }[]
  /** Extra space after each glyph, in points. */
  spacing: number
  /** Width in percent of the usual. */
  stretch: number
  slant: boolean
  thick: boolean
}
type Matrix = [number, number, number, number, number, number]

/** Writes a PDF page by page. Coordinates are points from the top left corner. */
export class PdfWriter {
  private fonts = new Map<Ttf, { name: string; used: Map<number, string> }>()
  private images = new Map<Picture, { name: string }>()
  readonly pages: Sheet[] = []

  page(width: number, height: number): Sheet {
    const s = new Sheet(this, Math.min(14400, Math.max(10, width)), Math.min(14400, Math.max(10, height)))
    this.pages.push(s)
    return s
  }
  font(font: Ttf) {
    let e = this.fonts.get(font)
    if (!e) this.fonts.set(font, (e = { name: `F${this.fonts.size}`, used: new Map() }))
    return e
  }
  image(p: Picture) {
    let e = this.images.get(p)
    if (!e) this.images.set(p, (e = { name: `I${this.images.size}` }))
    return e.name
  }
  async save(subset: Subsetter, title: string, step: (done: number) => Promise<void>): Promise<Uint8Array> {
    const doc = await PDFDocument.create()
    doc.setTitle(title)
    doc.setProducer('PDF Studio')
    const ctx = doc.context
    const fontDict = ctx.obj({})
    for (const [font, { name, used }] of this.fonts) fontDict.set(N(name), embedFont(ctx, font, used, subset))
    const imageDict = ctx.obj({})
    let i = 0
    for (const [p, { name }] of this.images) {
      await step((i++ / this.images.size) * 0.8)
      let img: PDFImage | null = null
      try {
        img = p.mime === 'image/png' ? await doc.embedPng(p.bytes) : await doc.embedJpg(p.bytes)
        await img.embed()
      } catch (e) {
        console.warn(e)
      }
      if (img) imageDict.set(N(name), img.ref)
    }
    const fonts = ctx.register(fontDict)
    const images = ctx.register(imageDict)
    for (const s of this.pages) {
      const page = doc.addPage([s.width, s.height])
      const states = ctx.obj({})
      for (const [k, name] of s.alphas) states.set(N(name), ctx.obj({ ca: k, CA: k }))
      const shadings = ctx.obj({})
      s.shadings.forEach((g, k) => shadings.set(N(`S${k}`), shading(ctx, g)))
      const res = ctx.obj({})
      res.set(N('Font'), fonts)
      res.set(N('XObject'), images)
      res.set(N('ExtGState'), states)
      res.set(N('Shading'), shadings)
      page.node.set(N('Resources'), res)
      page.node.set(N('Contents'), ctx.register(ctx.flateStream(s.content())))
      if (s.links.length)
        page.node.set(N('Annots'), ctx.obj(s.links.map((l) => ctx.register(ctx.obj({
          Type: 'Annot', Subtype: 'Link', Rect: [l.x, s.height - l.y - l.h, l.x + l.w, s.height - l.y], Border: [0, 0, 0],
          A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(decodeSafe(l.url)).replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)) },
        })))))
    }
    await step(0.9)
    return doc.save()
  }
}
const decodeSafe = (u: string) => {
  try {
    return decodeURI(u)
  } catch {
    return u.replace(/%(?![\da-f]{2})/gi, '%25')
  }
}

function shading(ctx: PDFContext, g: { line: number[]; stops: Gradient['stops'] }): PDFRef {
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
  const pair = (a: string, b: string) => ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: rgb(a), C1: rgb(b), N: 1 })
  const s = g.stops
  const fn = s.length === 2 ? pair(s[0].color, s[1].color)
    : ctx.obj({ FunctionType: 3, Domain: [0, 1], Functions: s.slice(1).map((x, i) => pair(s[i].color, x.color)), Bounds: s.slice(1, -1).map((x) => x.at), Encode: s.slice(1).flatMap(() => [0, 1]) })
  return ctx.register(ctx.obj({ ShadingType: g.line.length === 6 ? 3 : 2, ColorSpace: 'DeviceRGB', Coords: g.line, Function: fn, Extend: [true, true] }))
}

const CURVE = 0.5523
export const rectPath = (x: number, y: number, w: number, h: number): Seg[] => [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']]
export function roundPath(x: number, y: number, w: number, h: number, rx: number, ry = rx): Seg[] {
  const [a, b] = [Math.min(rx, w / 2), Math.min(ry, h / 2)]
  const [p, q] = [a * (1 - CURVE), b * (1 - CURVE)]
  const [r, d] = [x + w, y + h]
  return [['M', x + a, y], ['L', r - a, y], ['C', r - p, y, r, y + q, r, y + b], ['L', r, d - b], ['C', r, d - q, r - p, d, r - a, d], ['L', x + a, d], ['C', x + p, d, x, d - q, x, d - b], ['L', x, y + b], ['C', x, y + q, x + p, y, x + a, y], ['Z']]
}
export const ellipsePath = (x: number, y: number, w: number, h: number) => roundPath(x, y, w, h, w / 2, h / 2)

export class Sheet {
  private out: string[] = []
  readonly alphas = new Map<number, string>()
  readonly shadings: { line: number[]; stops: Gradient['stops'] }[] = []
  readonly links: { x: number; y: number; w: number; h: number; url: string }[] = []
  /** From the coordinates in use to the page, for links. */
  private ctm: Matrix = [1, 0, 0, 1, 0, 0]
  private saved: Matrix[] = []

  constructor(private pdf: PdfWriter, readonly width: number, readonly height: number) {}

  /** The whole page is turned upside down once, so that everything here can count from the top. */
  content() {
    return `1 0 0 -1 0 ${f(this.height)} cm\n${this.out.join('\n')}`
  }
  save() {
    this.out.push('q')
    this.saved.push(this.ctm)
  }
  restore() {
    this.out.push('Q')
    this.ctm = this.saved.pop() ?? this.ctm
  }
  transform(...m: Matrix) {
    this.out.push(`${m.map((v) => String(+v.toFixed(6))).join(' ')} cm`)
    const [a, b, c, d, e, g] = this.ctm
    this.ctm = [m[0] * a + m[1] * c, m[0] * b + m[1] * d, m[2] * a + m[3] * c, m[2] * b + m[3] * d, m[4] * a + m[5] * c + e, m[4] * b + m[5] * d + g]
  }
  /** Turns by degrees clockwise about a point, optionally mirrored. */
  turn(deg: number, x: number, y: number, flipH = false, flipV = false) {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
    const [h, v] = [flipH ? -1 : 1, flipV ? -1 : 1]
    const [a, b, k, d] = [c * h, s * h, -s * v, c * v]
    this.transform(a, b, k, d, x - a * x - k * y, y - b * x - d * y)
  }
  private path(p: Seg[]) {
    this.out.push(p.map((s) => (s[0] === 'Z' ? 'h' : `${(s.slice(1) as number[]).map(f).join(' ')} ${s[0] === 'M' ? 'm' : s[0] === 'L' ? 'l' : 'c'}`)).join(' '))
  }
  clip(p: Seg[]) {
    this.path(p)
    this.out.push('W n')
  }
  clipRect(x: number, y: number, w: number, h: number) {
    this.clip(rectPath(x, y, Math.max(0, w), Math.max(0, h)))
  }
  alpha(a: number) {
    if (a >= 0.999) return
    const k = +a.toFixed(2)
    if (!this.alphas.has(k)) this.alphas.set(k, `G${this.alphas.size}`)
    this.out.push(`/${this.alphas.get(k)} gs`)
  }
  fill(p: Seg[], fill: Fill, evenOdd = false) {
    const flat = typeof fill === 'string' ? fill : fill.stops.length < 2 ? (fill.stops[0]?.color ?? '#ffffff') : null
    if (flat) {
      this.out.push(`${colour(flat)} rg`)
      this.path(p)
      this.out.push(evenOdd ? 'f*' : 'f')
      return
    }
    const g = fill as Gradient
    const xs = p.flatMap((s) => (s.slice(1) as number[]).filter((_, i) => i % 2 === 0))
    const ys = p.flatMap((s) => (s.slice(1) as number[]).filter((_, i) => i % 2 === 1))
    const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const [c, s] = [Math.cos((g.angle * Math.PI) / 180), Math.sin((g.angle * Math.PI) / 180)]
    const half = (Math.abs(c) * (x2 - x1) + Math.abs(s) * (y2 - y1)) / 2
    const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2]
    const [cx, cy] = [x1 + (g.centre?.[0] ?? 0) * (x2 - x1), y1 + (g.centre?.[1] ?? 0) * (y2 - y1)]
    const far = Math.hypot(Math.max(cx - x1, x2 - cx), Math.max(cy - y1, y2 - cy))
    this.shadings.push({ line: g.centre ? [cx, cy, 0, cx, cy, Math.max(0.1, far)] : [mx - c * half, my - s * half, mx + c * half, my + s * half], stops: g.stops })
    this.save()
    this.clip(p)
    this.out.push(`/S${this.shadings.length - 1} sh`)
    this.restore()
  }
  stroke(p: Seg[], s: Stroke) {
    this.out.push(`${colour(s.color)} RG ${f(Math.max(0.1, s.width))} w [${(s.dash ?? []).map(f).join(' ')}] 0 d`)
    this.path(p)
    this.out.push('S')
  }
  rect(x: number, y: number, w: number, h: number, fill: Fill) {
    if (w > 0 && h > 0) this.fill(rectPath(x, y, w, h), fill)
  }
  line(x1: number, y1: number, x2: number, y2: number, s: Stroke) {
    this.stroke([['M', x1, y1], ['L', x2, y2]], s)
  }
  /** `crop` are the parts cut off at the left, top, right and bottom, from 0 to 1. */
  image(p: Picture, x: number, y: number, w: number, h: number, crop: [number, number, number, number] = [0, 0, 0, 0]) {
    const [l, t, r, b] = crop
    const [fw, fh] = [w / Math.max(0.001, 1 - l - r), h / Math.max(0.001, 1 - t - b)]
    this.save()
    if (l || t || r || b) this.clipRect(x, y, w, h)
    this.out.push(`${f(fw)} 0 0 ${f(-fh)} ${f(x - l * fw)} ${f(y - t * fh + fh)} cm /${this.pdf.image(p)} Do`)
    this.restore()
  }
  text(r: GlyphRun, x: number, baseline: number) {
    if (!r.glyphs.length) return
    const { name, used } = this.pdf.font(r.font)
    for (const g of r.glyphs) if (!used.has(g.gid)) used.set(g.gid, g.ch)
    const hex = r.glyphs.map((g) => g.gid.toString(16).padStart(4, '0')).join('')
    const c = colour(r.color)
    this.out.push(
      `BT ${c} rg ${r.thick ? `${c} RG [] 0 d ${f(r.size * 0.03)} w 2 Tr` : '0 Tr'} /${name} ${f(r.size)} Tf ${f(r.spacing)} Tc ${f(r.stretch)} Tz 1 0 ${r.slant ? '0.2126' : '0'} -1 ${f(x)} ${f(baseline)} Tm <${hex}> Tj ET`,
    )
  }
  link(x: number, y: number, w: number, h: number, url: string) {
    if (!/^(https?|mailto|ftp):/i.test(url) || w <= 0) return
    const [a, b, c, d, e, g] = this.ctm
    const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([p, q]) => [p * a + q * c + e, p * b + q * d + g])
    const [x1, y1] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))]
    this.links.push({ x: x1, y: y1, w: Math.max(...pts.map((p) => p[0])) - x1, h: Math.max(...pts.map((p) => p[1])) - y1, url })
  }
}
