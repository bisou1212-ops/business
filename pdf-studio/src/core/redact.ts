import { zlibSync } from 'fflate'
import { PDFArray, type PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFObject, PDFObjectCopier, type PDFPageLeaf, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream } from 'pdf-lib'
import { cutArea, cutLines, flatten, type Line } from './cut'
import { apply, applyVec, type Box, invert, type Matrix, mul } from './geometry'
import { encodeJpeg } from './jpeg'
import { parseOps, type Tok } from './lexer'
import { type Bounds, contentBytes, type Glyph, latin, type PageText, type PathArt, readPageText, type Scope, type Show, type Unit } from './pageText'
import { collectGarbage, visibleBox } from './pageTree'
import { elsewhere, type Pixels, pixels, spaceOf } from './shrink'
import { hideOldText, rewrite, streamsOf } from './streamWrite'
import type { Point } from './types'

/** What to take out of one page: boxes in points on the unrotated page, top-left origin. */
export interface Marked { page: number; boxes: Bounds[] }
export interface RedactInput {
  marks: Marked[]
  color: 'black' | 'white'
  /** Words that were looked for: they must not stay in bookmarks either. */
  words: string[]
  tools: RedactTools
  progress?: (done: number, all: number) => void
  /** Called before each page; throws to stop. */
  wait?: () => Promise<void>
}
export interface RedactTools {
  /** Called with files of one or three colours. */
  readJpeg: (b: Uint8Array) => Promise<Pixels | null>
  /** Draws the only page of a file at one pixel per point on white; four bytes per pixel. */
  draw: (pdf: Uint8Array, w: number, h: number) => Promise<Uint8Array | Uint8ClampedArray>
  /** Draws a page of a file as it is stored, without annotations and rotation; four bytes per pixel. */
  drawPage: (pdf: Uint8Array, page: number, dpi: number) => Promise<{ data: Uint8Array | Uint8ClampedArray; w: number; h: number }>
}
export interface RedactResult {
  bytes: Uint8Array
  letters: number
  pictures: number
  /** Annotations, links and form fields. */
  extras: number
  /** Pages, from 0, that had to become pictures as a whole. */
  flattened: number[]
}

const N = (s: string) => PDFName.of(s)
const f = (n: number) => String(+n.toFixed(6))
const PAGE_DPI = 200
/** Pictures larger than this are not worth the memory; the page becomes one instead. */
const MAX_PIXELS = 80e6
const TEXTS = ['ActualText', 'Alt', 'E']
const dictOf = (o: PDFObject | undefined) => (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null)
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : '')
export const overlaps = (a: Bounds, b: Bounds, by = 0) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > by && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > by
const boundsAt = (m: Matrix, [x1, y1, x2, y2]: Bounds): Bounds => {
  const c = ([[x1, y1], [x2, y1], [x2, y2], [x1, y2]] as Point[]).map((p) => apply(m, p))
  const [xs, ys] = [c.map((p) => p[0]), c.map((p) => p[1])]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
const baseOf = (crop: Box): Matrix => [1, 0, 0, -1, -crop.x, crop.y + crop.h]

/** Room a letter takes on the page, from a little below the baseline to a little above most letters. */
export function glyphBox(g: Glyph, crop: Box, low = -0.2, high = 0.88): Bounds {
  const { state, tm } = g.show
  const m = mul(mul(baseOf(crop), state.ctm), tm)
  const at: Matrix = [...applyVec(m, [state.size * state.th, 0]), ...applyVec(m, [0, state.size]), g.x, g.y]
  return boundsAt(at, [0, low, g.code.w || 0.5, high])
}

/** Whether enough of a letter is under a box. The very edge of its neighbours does not count. */
function covered(g: Glyph, crop: Box, boxes: Bounds[]) {
  const b = glyphBox(g, crop, -0.08, 0.72)
  return boxes.some((m) => [0, 1].every((i) => Math.min(b[i + 2], m[i + 2]) - Math.max(b[i], m[i]) > 0.2 * Math.min(b[i + 2] - b[i], m[i + 2] - m[i]) - 1e-9 && Math.min(b[i + 2], m[i + 2]) > Math.max(b[i], m[i])))
}

const chain = (s: Scope) => {
  const out: Scope[] = []
  for (let k: Scope | null = s; k; k = k.parent) out.push(k)
  return out
}
const resource = (s: Scope, kind: string, name: string) => {
  const d = s.resources?.lookup(N(kind))
  return d instanceof PDFDict ? d.get(N(name)) : undefined
}

/** Whether a stream shows anything that could be read. */
function tells(ctx: PDFContext, s: PDFObject | undefined, depth = 0): boolean {
  if (!(s instanceof PDFRawStream)) return s instanceof PDFStream
  const objects = dictOf(s.dict.lookup(N('Resources')))?.lookup(N('XObject'))
  return parseOps(decodePDFRawStream(s).decode()).some((o) => {
    if (['Tj', 'TJ', "'", '"', 'BI', 'ID'].includes(o.op)) return true
    if (o.op !== 'Do') return false
    const x = objects instanceof PDFDict && o.args[0]?.t === 'name' ? objects.lookup(N(o.args[0].v)) : undefined
    return depth > 4 || !(x instanceof PDFStream) || nameOf(x.dict.lookup(N('Subtype'))) !== 'Form' || tells(ctx, x, depth + 1)
  })
}

/** Content in places that cannot be changed piece by piece, so that only drawing the page anew is safe. */
function opaque(ctx: PDFContext, text: PageText, boxes: Bounds[]): boolean {
  const base = baseOf(text.crop)
  for (const s of text.shows) {
    const { state } = s
    const op = s.scope.ops[s.index]
    if (!state.font) {
      if (op.args.some((a) => a.t === 'str' || a.t === 'arr')) return true
      continue
    }
    if (!s.lost || !s.items.some((x) => typeof x !== 'number')) continue
    if (nameOf(dictOf(ctx.lookup(state.font.raw))?.lookup(N('Subtype'))) === 'Type3') return true
    // How far the text went is not known, but the line it is on is.
    const m = mul(mul(base, state.ctm), s.tm)
    const strip = boundsAt(m, [-1e5, -state.size * 1.1, 1e5, state.size * 1.4])
    if (![...m].every(Number.isFinite) || boxes.some((b) => overlaps(strip, b))) return true
  }
  const scopes = new Set([text.root, ...text.units.flatMap((u) => u.inner ?? [])])
  for (const s of scopes) {
    const deep = chain(s).length > 9
    for (const o of s.ops) {
      if (deep && o.op === 'Do') return true
      // Forms that draw themselves.
      if (o.op === 'Do' && o.args[0]?.t === 'name') {
        const x = ctx.lookup(resource(s, 'XObject', o.args[0].v))
        if (x && chain(s).some((k) => k.form === x)) return true
      }
      if (o.op !== 'gs' || o.args[0]?.t !== 'name') continue
      const mask = dictOf(ctx.lookup(resource(s, 'ExtGState', o.args[0].v)))?.lookup(N('SMask'))
      if (mask instanceof PDFDict && tells(ctx, mask.lookup(N('G')))) return true
    }
  }
  for (const p of text.paths) {
    if (!p.fill || !boxes.some((b) => overlaps(p.box, b))) continue
    const name = p.fill.match(/\/(\S+)$/)?.[1]
    if (!name) continue
    const pattern = ctx.lookup(resource(p.scope, 'Pattern', name.replace(/#([\da-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))))
    if (pattern instanceof PDFStream && tells(ctx, pattern)) return true
  }
  return false
}

// ---------------------------------------------------------------- lines and areas

/** The path on the page, curves as straight lines. */
function pathOf(p: PathArt, base: Matrix): Line[] {
  const m = mul(base, p.ctm)
  const out: Line[] = []
  let raw: Point = [0, 0]
  let start: Point = [0, 0]
  let line: Line | null = null
  const begin = (q: Point) => {
    start = raw = q
    out.push((line = { points: [apply(m, q)], closed: false }))
  }
  const last = p.paint
  for (let i = p.ops[0]; i < last; i++) {
    const { op, args } = p.scope.ops[i]
    const n = args.flatMap((a: Tok) => (a.t === 'num' ? [a.v] : []))
    if (op === 'm') begin([n[0], n[1]])
    else if (op === 're') {
      const [x, y, w, h] = n
      out.push({ points: ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Point[]).map((q) => apply(m, q)), closed: true })
      start = raw = [x, y]
      line = null
    } else if (op === 'h') {
      if (line) (line as Line).closed = true
      line = null
      raw = start
    } else if (['l', 'c', 'v', 'y'].includes(op)) {
      if (!line) begin(raw)
      const to: Point = [n[n.length - 2], n[n.length - 1]]
      if (op === 'l') line!.points.push(apply(m, to))
      else {
        const c1: Point = op === 'v' ? raw : [n[0], n[1]]
        const c2: Point = op === 'c' ? [n[2], n[3]] : op === 'v' ? [n[0], n[1]] : to
        line!.points.push(...flatten(apply(m, raw), apply(m, c1), apply(m, c2), apply(m, to)))
      }
      raw = to
    }
  }
  return out
}

const levelLine = (l: Line) => l.points.every((p, i) => {
  const q = l.points[i + 1] ?? (l.closed ? l.points[0] : p)
  return Math.abs(p[0] - q[0]) < 0.01 || Math.abs(p[1] - q[1]) < 0.01
})
const around = (l: Line): Bounds => {
  const [xs, ys] = [l.points.map((p) => p[0]), l.points.map((p) => p[1])]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
/** Grounds, frames and rules that go right across a box say nothing about what is in it. */
function plain(l: Line, m: Bounds, clip: boolean) {
  if (l.points.length > 5 || !levelLine(l)) return false
  if (clip && l.closed) return true
  const b = around(l)
  if (b[2] - b[0] > 3 && b[3] - b[1] > 3) return b[0] <= m[0] + 0.5 && b[1] <= m[1] + 0.5 && b[2] >= m[2] - 0.5 && b[3] >= m[3] - 0.5
  return (b[0] <= m[0] && b[2] >= m[2]) || (b[1] <= m[1] && b[3] >= m[3])
}

/** The operators for a path without what is under the boxes, null when nothing is. */
function cutPath(p: PathArt, base: Matrix, boxes: Bounds[]): string | null {
  const near = boxes.filter((b) => p.box[0] <= b[2] && p.box[2] >= b[0] && p.box[1] <= b[3] && p.box[3] >= b[1])
  if (!near.length) return null
  const op = p.scope.ops[p.paint].op
  const clip = p.scope.ops.slice(p.ops[0], p.paint).find((o) => o.op === 'W' || o.op === 'W*')?.op
  const fills = /^(f|F|f\*|B|B\*|b|b\*)$/.test(op)
  const strokes = /^(S|s|B|B\*|b|b\*)$/.test(op)
  const lines = pathOf(p, base)
  if (op === 's' || op.startsWith('b')) for (const l of lines.slice(-1)) l.closed = true
  const hit = (l: Line) => near.some((m) => {
    const b = around(l)
    return b[0] < m[2] && b[2] > m[0] && b[1] < m[3] && b[3] > m[1] && !plain(l, m, !p.painted)
  })
  const cut = lines.filter(hit)
  if (!cut.length) return null
  const keep = lines.filter((l) => !cut.includes(l))
  const back = invert(mul(base, p.ctm))
  const write = (list: Line[]) => list.filter((l) => l.points.length > 1 || l.closed).map((l) => `${l.points.map((q, i) => `${apply(back, q).map(f).join(' ')} ${i ? 'l' : 'm'}`).join(' ')}${l.closed ? ' h' : ''}`).join(' ')
  const whole = cut.filter((l) => l.points.length > 2).map((l) => l.points)
  const parts = near.reduce((a, m) => cutArea(a, m), whole)
  const strokesLeft = strokes ? near.reduce((a, m) => cutLines(a, m), cut) : cut
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i])
  if ((!(fills || clip) || same(parts, whole)) && same(strokesLeft, cut)) return null
  const areas: Line[] = [...keep, ...parts.map((points) => ({ points, closed: true }))]
  const out: string[] = []
  if (fills && areas.length) out.push(write(areas), op.endsWith('*') ? 'f*' : 'f')
  if (strokes) {
    const rest = write([...keep, ...strokesLeft])
    if (rest) out.push(rest, 'S')
  }
  if (clip) out.push(areas.length ? write(areas) : '0 0 0 0 re', clip, 'n')
  return out.join(' ')
}

// ---------------------------------------------------------------- pictures

/** The pixels of a picture that lie under boxes on the page. */
function underneath(ctm: Matrix, boxes: Bounds[], w: number, h: number, inset = 0): (each: (i: number) => void) => void {
  // Picture coordinates: pixels from the top left.
  const toPage = mul(ctm, [1 / w, 0, 0, -1 / h, 0, 1])
  const back = invert(toPage)
  const straight = Math.abs(back[1]) + Math.abs(back[2]) < 1e-6 * (Math.abs(back[0]) + Math.abs(back[3])) || Math.abs(back[0]) + Math.abs(back[3]) < 1e-6 * (Math.abs(back[1]) + Math.abs(back[2]))
  // Half the diagonal of a pixel, as seen on the page.
  const reach = (Math.hypot(toPage[0], toPage[1]) + Math.hypot(toPage[2], toPage[3])) / 2
  return (each) => {
    for (const m of boxes) {
      const b = boundsAt(back, m)
      const [x1, y1] = [Math.max(0, Math.floor(b[0] + 1e-6) + inset), Math.max(0, Math.floor(b[1] + 1e-6) + inset)]
      const [x2, y2] = [Math.min(w, Math.ceil(b[2] - 1e-6) - inset), Math.min(h, Math.ceil(b[3] - 1e-6) - inset)]
      for (let y = y1; y < y2; y++)
        for (let x = x1; x < x2; x++) {
          if (!straight) {
            const [px, py] = apply(toPage, [x + 0.5, y + 0.5])
            const r = reach * (inset ? -2 * inset : 1)
            if (px < m[0] - r || px > m[2] + r || py < m[1] - r || py > m[3] + r) continue
          }
          each(y * w + x)
        }
    }
  }
}

class Undoable extends Error {}

/** A file with nothing but one thing drawn over its page. */
async function aloneIn(ctx: PDFContext, resources: PDFObject | null, draw: string, w: number, h: number) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([w, h])
  const copier = PDFObjectCopier.for(ctx, doc.context)
  if (resources) page.node.set(N('Resources'), copier.copy(resources))
  page.node.set(N('Contents'), doc.context.register(doc.context.stream(Uint8Array.from(`0 g q ${w} 0 0 ${h} 0 0 cm ${draw} Q`, (c) => c.charCodeAt(0)))))
  return doc.save({ useObjectStreams: false })
}

const packed = (data: Uint8Array, w: number, h: number) => {
  const row = (w + 7) >> 3
  const out = new Uint8Array(row * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] > 127) out[y * row + (x >> 3)] |= 128 >> (x & 7)
  return out
}

interface Read extends Pixels { space: PDFObject | null; lossy: boolean }
/** Pixels of a picture in the file, whatever way it is stored. */
async function read(ctx: PDFContext, s: PDFRawStream, tools: RedactTools): Promise<Read> {
  const d = s.dict
  const value = (k: string) => (d.lookup(N(k)) instanceof PDFNumber ? (d.lookup(N(k)) as PDFNumber).asNumber() : NaN)
  const [w, h] = [value('Width'), value('Height')]
  if (!(w * h > 0) || w * h > MAX_PIXELS || d.lookup(N('Mask')) instanceof PDFArray) throw new Undoable()
  const mask = String(d.lookup(N('ImageMask'))) === 'true'
  const filter = d.lookup(N('Filter'))
  const lossy = ['DCTDecode', 'DCT', 'JPXDecode'].includes(nameOf(filter instanceof PDFArray ? filter.lookup(filter.size() - 1) : filter))
  const space = mask ? null : spaceOf(ctx, d.get(N('ColorSpace')))
  if (space && !d.has(N('Decode')) && value('BitsPerComponent') === 8) {
    try {
      const p = await pixels(s, space, tools.readJpeg)
      if (p && p.w === w && p.h === h) return { ...p, data: p.data.slice(0, w * h * p.comps), space: space.base, lossy }
    } catch (e) {
      console.warn(e)
    }
  }
  const only = d.clone(ctx)
  for (const k of ['SMask', 'Mask', 'SMaskInData', 'OC', 'Metadata', 'Alternates']) only.delete(N(k))
  const image = PDFRawStream.of(only, s.contents)
  const res = ctx.obj({ XObject: {} }) as PDFDict
  ;(res.lookup(N('XObject')) as PDFDict).set(N('I'), ctx.register(image))
  const rgba = await tools.draw(await aloneIn(ctx, res, '/I Do', w, h), w, h)
  return { ...fromScreen(rgba, w, h, mask), space: null, lossy }
}
function fromScreen(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, mask: boolean): Pixels {
  let grey = true
  for (let i = 0; i < w * h * 4 && grey; i += 4) grey = rgba[i] === rgba[i + 1] && rgba[i] === rgba[i + 2]
  if (mask && !grey) throw new Undoable()
  const comps = grey ? 1 : 3
  const data = new Uint8Array(w * h * comps)
  for (let i = 0; i < w * h; i++) for (let c = 0; c < comps; c++) data[i * comps + c] = rgba[i * 4 + c]
  return { data, w, h, comps }
}

function write(ctx: PDFContext, from: PDFDict, p: Read, mask: boolean): PDFRawStream {
  const { w, h, comps, data } = p
  const two = comps === 1 && (mask || (!p.space && data.every((v) => v === 0 || v === 255)))
  const flat = zlibSync(two ? packed(data, w, h) : data, { level: 6 })
  const jpeg = p.lossy && !two ? encodeJpeg(data, w, h, comps, 92) : null
  const small = jpeg && jpeg.length < flat.length ? jpeg : null
  const dict = from.clone(ctx)
  for (const k of ['Filter', 'DecodeParms', 'DP', 'Decode', 'Length', 'ColorSpace', 'Metadata', 'PieceInfo', 'Alternates', 'OPI', 'Name', 'SMaskInData']) dict.delete(N(k))
  dict.set(N('Type'), N('XObject'))
  dict.set(N('Subtype'), N('Image'))
  dict.set(N('Width'), PDFNumber.of(w))
  dict.set(N('Height'), PDFNumber.of(h))
  dict.set(N('BitsPerComponent'), PDFNumber.of(two ? 1 : 8))
  dict.set(N('Filter'), N(small ? 'DCTDecode' : 'FlateDecode'))
  if (!mask) dict.set(N('ColorSpace'), p.space ?? N(comps === 1 ? 'DeviceGray' : 'DeviceRGB'))
  return PDFRawStream.of(dict, small ?? flat)
}

const blank = (p: Pixels, ctm: Matrix, boxes: Bounds[], value: number) => {
  const { comps, data, w, h } = p
  underneath(ctm, boxes, w, h)((i) => data.fill(value, i * comps, i * comps + comps))
}

/** The picture without what is under the boxes, and without its shape there. */
async function clean(ctx: PDFContext, s: PDFRawStream, ctm: Matrix, boxes: Bounds[], value: number, tools: RedactTools): Promise<PDFRef> {
  const mask = String(s.dict.lookup(N('ImageMask'))) === 'true'
  const p = await read(ctx, s, tools)
  // Of a stencil, white is what is not painted.
  blank(p, ctm, boxes, mask ? 255 : value)
  const out = write(ctx, s.dict, p, mask)
  for (const k of ['SMask', 'Mask']) {
    const m = s.dict.lookup(N(k))
    if (!(m instanceof PDFRawStream)) continue
    if (m.dict.has(N('Matte'))) throw new Undoable()
    const shape = await read(ctx, m, tools)
    const stencil = k === 'Mask'
    blank(shape, ctm, boxes, stencil ? 255 : 0)
    const made = write(ctx, m.dict, { ...shape, lossy: false }, stencil)
    if (!stencil) made.dict.set(N('ColorSpace'), N('DeviceGray'))
    out.dict.set(N(k), ctx.register(made))
  }
  return ctx.register(out)
}

// ---------------------------------------------------------------- the page

const touching = (u: Unit, boxes: Bounds[]) => !!u.full && boxes.some((b) => overlaps(u.full!, b))

/** Rewrites a page without what is under the boxes. Throws when that cannot be done piece by piece. */
async function cleanPage(ctx: PDFContext, leaf: PDFPageLeaf, boxes: Bounds[], value: number, tools: RedactTools, dropped: Set<PDFRef>) {
  const text = readPageText(ctx, leaf)
  if (opaque(ctx, text, boxes)) throw new Undoable()
  const base = baseOf(text.crop)
  const { touched, touch, addResource, finish } = streamsOf(ctx, leaf, text)
  const out = { letters: 0, pictures: 0 }
  const changed: [Scope, number][] = []

  const images: { u: Unit; made: string }[] = []
  for (const u of text.units) {
    if (!touching(u, boxes)) continue
    const m = mul(base, u.ctm)
    if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-9)) continue
    const op = u.scope.ops[u.from]
    let made: PDFRef
    if (op.op === 'Do') {
      const ref = resource(u.scope, 'XObject', (op.args[0] as { v: string }).v)
      const s = ctx.lookup(ref)
      if (!(s instanceof PDFRawStream)) throw new Undoable()
      made = await clean(ctx, s, m, boxes, value, tools)
      if (ref instanceof PDFRef) dropped.add(ref)
    } else {
      const source = latin(u.scope.bytes.subarray(op.s, u.scope.ops[u.to].e))
      const size = (k: string) => Number(source.slice(0, 600).match(new RegExp(`/${k}\\s+(\\d+)`))?.[1])
      const [w, h] = [size('(?:W|Width)'), size('(?:H|Height)')]
      if (!(w * h > 0)) throw new Undoable()
      const mask = /\/(IM|ImageMask)\s+true/.test(source.slice(0, 600))
      const p = fromScreen(await tools.draw(await aloneIn(ctx, u.scope.resources, source, w, h), w, h), w, h, mask)
      blank(p, m, boxes, mask ? 255 : value)
      made = ctx.register(write(ctx, ctx.obj(mask ? { ImageMask: true } : {}) as PDFDict, { ...p, space: null, lossy: false }, mask))
    }
    images.push({ u, made: `/${addResource(u.scope, 'XObject', made)} Do` })
    out.pictures++
  }
  for (const { u, made } of images) {
    for (let i = u.from + 1; i <= u.to; i++) touch(u.scope).splices.set(i, '')
    touch(u.scope).splices.set(u.from, made)
    changed.push([u.scope, u.from])
  }

  for (const p of text.paths) {
    const cut = cutPath(p, base, boxes)
    if (cut === null) continue
    if (/NaN|Infinity/.test(cut)) throw new Undoable()
    const { splices } = touch(p.scope)
    for (let i = p.ops[0]; i < p.paint; i++) if (/^(m|l|c|v|y|h|re|W|W\*)$/.test(p.scope.ops[i].op)) splices.set(i, '')
    splices.set(p.paint, cut)
    changed.push([p.scope, p.paint])
  }

  for (const show of text.shows) {
    const gone = show.items.filter((g): g is Glyph => typeof g !== 'number' && covered(g, text.crop, boxes))
    if (!gone.length) continue
    out.letters += gone.length
    touch(show.scope).splices.set(show.index, rewrite(show, new Set(gone), []))
    changed.push([show.scope, show.index])
  }

  // The words may be there a second time, for copying and screen readers.
  const places = new Map<Scope, Set<number>>()
  for (const [scope, at] of changed) {
    let [s, i]: [Scope, number] = [scope, at]
    for (;;) {
      const set = places.get(s) ?? new Set()
      places.set(s, set)
      if (set.has(i)) break
      set.add(i)
      if (!s.parent) break
      ;[s, i] = [s.parent, s.at]
    }
  }
  for (const [scope, at] of places) {
    const open: number[] = []
    const around = new Set<number>()
    scope.ops.forEach(({ op }, i) => {
      if (op === 'BDC' || op === 'BMC') open.push(i)
      else if (op === 'EMC') open.pop()
      else if (at.has(i)) for (const k of open) around.add(k)
    })
    for (const i of around) if (scope.ops[i].op === 'BDC') hideOldText(scope, i, touch(scope))
  }
  for (const s of new Set(text.units.flatMap((u) => u.inner ?? []).concat(text.root))) {
    const list = s.resources?.lookup(N('Properties'))
    if (list instanceof PDFDict) for (const [k] of list.entries()) for (const t of TEXTS) dictOf(list.lookup(k))?.delete(N(t))
  }
  for (const s of touched.keys()) for (const k of chain(s)) {
    const ref = k.form && ctx.getObjectRef(k.form)
    if (ref) dropped.add(ref)
  }
  finish(dropped)
  return out
}

/** Makes the whole page one picture. */
async function flattenPage(ctx: PDFContext, leaf: PDFPageLeaf, index: number, file: Uint8Array, boxes: Bounds[], value: number, tools: RedactTools) {
  const crop = visibleBox(leaf)
  const dpi = Math.min(PAGE_DPI, 72 * Math.sqrt(MAX_PIXELS / (crop.w * crop.h)))
  const { data: rgba, w, h } = await tools.drawPage(file, index, dpi)
  const p = fromScreen(rgba, w, h, false)
  blank(p, [crop.w, 0, 0, -crop.h, 0, crop.h], boxes, value)
  const image = ctx.register(write(ctx, ctx.obj({}) as PDFDict, { ...p, space: null, lossy: true }, false))
  leaf.set(N('Resources'), ctx.obj({ XObject: { I: image } }))
  leaf.set(N('Contents'), ctx.register(ctx.stream(`q ${f(crop.w)} 0 0 ${f(crop.h)} ${f(crop.x)} ${f(crop.y)} cm /I Do Q`)))
  leaf.delete(N('Group'))
}

function paintBoxes(ctx: PDFContext, leaf: PDFPageLeaf, boxes: Bounds[], value: number) {
  const { x, y, h } = visibleBox(leaf)
  const old = ctx.lookup(leaf.get(N('Contents')))
  const parts = old instanceof PDFArray ? old.asArray() : old ? [leaf.get(N('Contents'))!] : []
  const drawn = boxes.map((b) => `${f(x + b[0])} ${f(y + h - b[3])} ${f(b[2] - b[0])} ${f(b[3] - b[1])} re`).join(' ')
  leaf.set(N('Contents'), ctx.obj([ctx.register(ctx.stream('q\n')), ...parts, ctx.register(ctx.stream(`\nQ\nq ${value / 255} g ${drawn} f Q\n`))]))
}

const rectOf = (d: PDFDict): Bounds | null => {
  const r = d.lookup(N('Rect'))
  if (!(r instanceof PDFArray) || r.size() !== 4) return null
  const v = [0, 1, 2, 3].map((i) => (r.lookup(i) instanceof PDFNumber ? (r.lookup(i) as PDFNumber).asNumber() : NaN))
  return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])]
}
export function annotationsOf(leaf: PDFPageLeaf): { raw: PDFObject; d: PDFDict; box: Bounds | null }[] {
  const base = baseOf(visibleBox(leaf))
  const list = leaf.lookup(N('Annots'))
  if (!(list instanceof PDFArray)) return []
  return list.asArray().flatMap((raw, i) => {
    const d = list.lookup(i)
    if (!(d instanceof PDFDict)) return []
    const r = rectOf(d)
    return [{ raw, d, box: r && r.every(Number.isFinite) ? boundsAt(base, r) : null }]
  })
}

/** Comments, links and fields under the boxes go as a whole, with what they say. */
function cleanAnnotations(doc: PDFDocument, leaf: PDFPageLeaf, boxes: Bounds[]) {
  const all = annotationsOf(leaf)
  const gone = new Set<PDFDict>(all.filter((a) => nameOf(a.d.lookup(N('Subtype'))) !== 'Popup' && a.box && boxes.some((b) => overlaps(a.box!, b, 0.5))).map((a) => a.d))
  const count = gone.size
  if (!count) return 0
  // Answers to a comment often repeat it.
  for (let grew = true; grew; ) {
    grew = false
    for (const { d } of all) {
      const to = [d.lookup(N('IRT')), nameOf(d.lookup(N('Subtype'))) === 'Popup' ? d.lookup(N('Parent')) : undefined]
      if (!gone.has(d) && to.some((x) => x instanceof PDFDict && gone.has(x))) {
        gone.add(d)
        grew = true
      }
    }
  }
  leaf.set(N('Annots'), doc.context.obj(all.filter((a) => !gone.has(a.d)).map((a) => a.raw)))
  const form = doc.catalog.lookup(N('AcroForm'))
  if (form instanceof PDFDict) {
    const seen = new Set<PDFObject>()
    /** Fields without any place left to show them go, too. */
    const prune = (owner: PDFDict, key: string): number => {
      const kids = owner.lookup(N(key))
      if (!(kids instanceof PDFArray)) return -1
      for (let i = kids.size() - 1; i >= 0; i--) {
        const kid = kids.lookup(i)
        if (!(kid instanceof PDFDict) || seen.has(kid)) continue
        seen.add(kid)
        if (gone.has(kid) || prune(kid, 'Kids') === 0) kids.remove(i)
      }
      return kids.size()
    }
    prune(form, 'Fields')
    const order = form.lookup(N('CO'))
    if (order instanceof PDFArray) for (let i = order.size() - 1; i >= 0; i--) if (gone.has(order.lookup(i) as PDFDict)) order.remove(i)
  }
  // Whatever still points to them finds nothing.
  for (const d of gone) for (const k of [...d.keys()]) d.delete(k)
  return count
}

// ---------------------------------------------------------------- the file

const stringOf = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null)
/** The same words, however they are spaced or written. */
export const loose = (word: string) => new RegExp([...word.normalize('NFKC').replace(/\s+/g, '')].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'giu')

/** Things about the document that are not seen on any page. */
function cleanDocument(doc: PDFDocument, words: string[], pages: Set<PDFPageLeaf>) {
  const ctx = doc.context
  const info = ctx.lookup(ctx.trailerInfo.Info)
  if (info instanceof PDFDict) for (const k of [...info.keys()]) if (!['CreationDate', 'ModDate', 'Producer'].includes(k.decodeText())) info.delete(k)
  for (const k of ['Metadata', 'PieceInfo', 'AF', 'Collection', 'SpiderInfo']) doc.catalog.delete(N(k))
  dictOf(doc.catalog.lookup(N('Names')))?.delete(N('EmbeddedFiles'))
  dictOf(doc.catalog.lookup(N('AcroForm')))?.delete(N('XFA'))
  for (const p of doc.getPages()) {
    const list = annotationsOf(p.node)
    const rest = list.filter((a) => nameOf(a.d.lookup(N('Subtype'))) !== 'FileAttachment')
    if (rest.length < list.length) p.node.set(N('Annots'), ctx.obj(rest.map((a) => a.raw)))
  }
  const find = words.filter((w) => w.replace(/\s/g, '').length > 1).map(loose)
  for (const [, o] of ctx.enumerateIndirectObjects()) {
    const d = dictOf(o)
    if (!d) continue
    for (const k of ['Metadata', 'PieceInfo', 'Thumb', 'LastModified', 'AF']) d.delete(N(k))
    // What screen readers are told about the parts of a page.
    if (d.has(N('S')) && d.has(N('P')) && !d.has(N('Rect'))) {
      const at = d.lookup(N('Pg'))
      if (!at || pages.has(at as PDFPageLeaf)) for (const k of [...TEXTS, 'T']) d.delete(N(k))
    }
    // Bookmarks.
    if (d.has(N('Title')) && d.has(N('Parent'))) {
      const title = stringOf(d.lookup(N('Title')))
      const now = title && find.reduce((s, w) => s.replace(w, (m) => '■'.repeat([...m].length)), title.normalize('NFKC'))
      if (title && now !== title.normalize('NFKC')) d.set(N('Title'), PDFHexString.fromText(now!))
    }
  }
}

/** Everything pages still draw, by reference. */
function drawn(doc: PDFDocument): Set<PDFRef> {
  const ctx = doc.context
  const out = elsewhere(ctx)
  const seen = new Set<PDFObject>()
  const visit = (bytes: Uint8Array, resources: PDFDict | null) => {
    const objects = resources?.lookup(N('XObject'))
    if (!(objects instanceof PDFDict)) return
    for (const o of parseOps(bytes)) {
      if (o.op !== 'Do' || o.args[0]?.t !== 'name') continue
      const ref = objects.get(N(o.args[0].v))
      const x = ctx.lookup(ref)
      if (!(x instanceof PDFRawStream) || !(ref instanceof PDFRef)) continue
      out.add(ref)
      for (const k of ['SMask', 'Mask']) if (x.dict.get(N(k)) instanceof PDFRef) out.add(x.dict.get(N(k)) as PDFRef)
      if (nameOf(x.dict.lookup(N('Subtype'))) !== 'Form' || seen.has(x)) continue
      seen.add(x)
      visit(decodePDFRawStream(x).decode(), dictOf(x.dict.lookup(N('Resources'))) ?? resources)
    }
  }
  for (const p of doc.getPages()) visit(contentBytes(ctx, p.node), dictOf(p.node.Resources()))
  return out
}

/**
 * Takes what is under the boxes out of a finished file: letters, also invisible ones, pixels,
 * drawings, annotations. Pages where that is not possible piece by piece become a picture.
 */
export async function redactPdf(file: Uint8Array, { marks, color, words, tools, progress, wait }: RedactInput): Promise<RedactResult> {
  const doc = await PDFDocument.load(file, { updateMetadata: false })
  const ctx = doc.context
  const value = color === 'white' ? 255 : 0
  const out = { letters: 0, pictures: 0, extras: 0, flattened: [] as number[] }
  const dropped = new Set<PDFRef>()
  const pages = doc.getPages()
  let n = 0
  for (const { page, boxes } of marks) {
    await wait?.()
    const leaf = pages[page].node
    try {
      const r = await cleanPage(ctx, leaf, boxes, value, tools, dropped)
      out.letters += r.letters
      out.pictures += r.pictures
    } catch (e) {
      if (!(e instanceof Undoable)) console.warn(e)
      // Still as it was: a page is only changed once all of it is known.
      await flattenPage(ctx, leaf, page, file, boxes, value, tools)
      out.flattened.push(page)
    }
    out.extras += cleanAnnotations(doc, leaf, boxes)
    paintBoxes(ctx, leaf, boxes, value)
    progress?.(++n, marks.length)
  }
  cleanDocument(doc, words, new Set(marks.map((m) => pages[m.page].node)))
  collectGarbage(ctx)
  // Lists of resources may still name what no page draws any more.
  const live = [...dropped].filter((r) => ctx.lookup(r))
  if (live.length) {
    const used = drawn(doc)
    for (const r of live) if (!used.has(r)) ctx.assign(r, ctx.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] }))
    collectGarbage(ctx)
  }
  return { bytes: await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }), ...out }
}

/** Reads the finished file again and throws if anything is left under a box. */
export async function checkRedacted(bytes: Uint8Array, { marks, color, tools, wait }: RedactInput) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const ctx = doc.context
  const value = color === 'white' ? 255 : 0
  for (const { page, boxes } of marks) {
    await wait?.()
    const leaf = doc.getPages()[page].node
    const left = (what: string) => new Error(`page ${page + 1}: ${what}`)
    const text = readPageText(ctx, leaf)
    const base = baseOf(text.crop)
    if (opaque(ctx, text, boxes)) throw left('unreadable')
    if (text.shows.some((s: Show) => s.items.some((g) => typeof g !== 'number' && covered(g, text.crop, boxes)))) throw left('text')
    const inner = boxes.map((b): Bounds => [b[0] + 0.1, b[1] + 0.1, b[2] - 0.1, b[3] - 0.1])
    // The boxes themselves come last.
    if (text.paths.slice(0, -1).some((p) => cutPath(p, base, inner) !== null)) throw left('drawing')
    if (annotationsOf(leaf).some((a) => nameOf(a.d.lookup(N('Subtype'))) !== 'Popup' && a.box && boxes.some((b) => overlaps(a.box!, b, 0.5)))) throw left('annotation')
    for (const u of text.units) {
      if (!touching(u, boxes)) continue
      const m = mul(base, u.ctm)
      if (!(Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-9)) continue
      const op = u.scope.ops[u.from]
      const s = op.op === 'Do' ? ctx.lookup(resource(u.scope, 'XObject', (op.args[0] as { v: string }).v)) : null
      if (!(s instanceof PDFRawStream)) throw left('picture')
      const p = await read(ctx, s, tools)
      const want = String(s.dict.lookup(N('ImageMask'))) === 'true' ? 255 : value
      let bad = 0
      // JPEG blocks at the edge carry a little of what is next to them.
      underneath(m, boxes, p.w, p.h, p.lossy ? 8 : 1)((i) => { if (Math.abs(p.data[i * p.comps] - want) > 24) bad++ })
      if (bad) throw left('picture')
    }
  }
}
