import { type PDFContext, PDFArray, PDFDict, PDFName, PDFNumber, type PDFObject, PDFPageLeaf, PDFStream } from 'pdf-lib'
import { apply, applyVec, type Box, invert, type Matrix, mul } from './geometry'
import { type Op, parseOps, type Tok } from './lexer'
import { visibleBox } from './pageTree'
import type { Align } from './textEdit'
import { type Code, PdfFont, streamBytes } from './pdfFont'

const N = (s: string) => PDFName.of(s)
const ID: Matrix = [1, 0, 0, 1, 0, 0]

/** One content stream: the page's, or that of a form it draws. */
export interface Scope {
  parent: Scope | null
  /** Index of the `Do` operator in the parent. */
  at: number
  bytes: Uint8Array
  ops: Op[]
  resources: PDFDict | null
  form: PDFStream | null
}

/** x1, y1, x2, y2 on the page. */
export type Bounds = [number, number, number, number]

/** Lines and areas drawn or used for clipping. */
export interface PathArt {
  scope: Scope
  /** Operators that build it. */
  ops: number[]
  ctm: Matrix
  subs: { box: Bounds; curved: boolean; /** Has lines that are neither level nor upright. */ slant: boolean; /** Number of those that are. */ sides: number }[]
  box: Bounds
  painted: boolean
  /** The part that hides what was drawn before, if it is filled. */
  cover: Bounds | null
  /** Colour of the filling, null when there is none or it cannot be told. */
  color: string | null
  /** The operator that ends it. */
  paint: number
  /** What it is filled with, as written. */
  fill?: string
}
/** Images, shadings and forms: things that move as a whole. */
export interface Unit {
  scope: Scope
  from: number
  to: number
  ctm: Matrix
  box: Bounds
  /** Set for forms whose content was read as well. */
  inner: Scope | null
  /** Corners of a form's own box, in its coordinates, and its matrix to the page. */
  bbox?: { box: Bounds; ctm: Matrix }
  /** Set for pictures: where all of it would be, were it not for clipping. */
  full?: Bounds
  /** Clipping around it, and whether letters are part of that. */
  clip: Bounds
  odd: boolean
  /** The states saved by each `q` that is still open, outermost first. */
  levels: { q: number; clip: Bounds; ctm: Matrix; odd: boolean }[]
}

interface State {
  ctm: Matrix
  font: PdfFont | null
  fontName: string
  size: number
  tc: number
  tw: number
  th: number
  tl: number
  rise: number
  mode: number
  /** Operators that set the fill colour, and what it looks like (null = cannot tell). */
  fill: { space: string; paint: string; op: string }
  color: string | null
  components: number
  gs: string
  /** Bounds of the clipping path on the page. */
  clip: Bounds
  /** Letters clip as well. */
  odd: boolean
}

/** One text-showing operator. */
export interface Show {
  scope: Scope
  index: number
  state: State
  /** Text matrix at the start, and the line matrix that later Td operators start from. */
  tm: Matrix
  tlm: Matrix
  /** Distance moved in text space by the end. */
  end: number
  items: (number | Glyph)[]
  /** Operators opening the marked content around it. */
  marked: number[]
  /** Its position could not be worked out. */
  lost: boolean
}

/** Positions are in points on the unrotated page, top-left origin, y down. */
export interface Glyph {
  code: Code
  show: Show
  x: number
  y: number
}

export interface LineStyle {
  /** Equal for characters that look the same. */
  key: string
  show: Show
  font: PdfFont
  /** Height of the em on the page, and how wide an em is relative to that. */
  size: number
  hscale: number
  color: string | null
  /** Extra space between letters, in em. */
  tracking: number
  /** Distance above the line's baseline. */
  rise: number
  /** Drawn a second time with this small shift, the poor man's bold. */
  shift: [number, number] | null
}
export interface LineChar {
  ch: string
  /** null = a gap that reads as a space but has no glyph. */
  glyph: Glyph | null
  style: number
  /** Position along the baseline. */
  at: number
  /** Advance the glyph has on its own. */
  adv: number
}
export interface TextLine {
  id: string
  x: number
  y: number
  /** Unit vector along the baseline, and the one pointing up from it. */
  dir: [number, number]
  up: [number, number]
  width: number
  size: number
  chars: LineChar[]
  styles: LineStyle[]
  /** Second copies, removed together with the line. */
  extra: Glyph[]
  editable: boolean
  anchor: Align
}
export interface PageText {
  lines: TextLine[]
  fonts: PdfFont[]
  crop: Box
  root: Scope
  shows: Show[]
  paths: PathArt[]
  units: Unit[]
}

/** Without the lines that lie outside the visible part of the page. */
export function onPage(t: PageText): PageText {
  const lines = t.lines.filter((l) => {
    const at = (d: number, u: number) => [l.x + l.dir[0] * d + l.up[0] * u, l.y + l.dir[1] * d + l.up[1] * u]
    const [a, b] = [at(0, l.size * 0.3), at(l.width, l.size * 0.3)]
    const beyond = (k: 0 | 1, size: number) => Math.max(a[k], b[k]) < 0 || Math.min(a[k], b[k]) > size
    return !beyond(0, t.crop.w) && !beyond(1, t.crop.h)
  })
  return lines.length === t.lines.length ? t : { ...t, lines }
}

const nums = (args: Tok[]) => args.flatMap((a) => (a.t === 'num' ? [a.v] : []))
const hex = (v: number[]) => `#${v.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('')}`
const toHex = (v: number[]) =>
  v.length === 1 ? hex([v[0], v[0], v[0]]) : v.length === 3 ? hex(v) : v.length === 4 ? hex([0, 1, 2].map((i) => (1 - v[i]) * (1 - v[3]))) : null

export function contentBytes(ctx: PDFContext, leaf: PDFDict) {
  const c = ctx.lookup(leaf.get(N('Contents')))
  const list = c instanceof PDFArray ? c.asArray().map((x) => ctx.lookup(x)) : [c]
  const parts = list.map((s) => streamBytes(s) ?? new Uint8Array())
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
    out[at++] = 10
  }
  return out
}

/** Reads every visible character of a page with its position, font and colour, grouped into lines. `hidden` reads the invisible text of scans instead. */
export function readPageText(ctx: PDFContext, leaf: PDFPageLeaf, hidden = false): PageText {
  const crop = visibleBox(leaf)
  const base: Matrix = [1, 0, 0, -1, -crop.x, crop.y + crop.h]
  const fonts: PdfFont[] = []
  const byObject = new Map<PDFObject, PdfFont>()
  const shows: Show[] = []
  const paths: PathArt[] = []
  const units: Unit[] = []

  const res = (r: PDFDict | null, kind: string, name: string) => {
    const d = r?.lookup(N(kind))
    return d instanceof PDFDict ? d.get(N(name)) : undefined
  }
  const fontOf = (raw: PDFObject | undefined) => {
    const dict = ctx.lookup(raw)
    if (!raw || !(dict instanceof PDFDict)) return null
    let f = byObject.get(dict)
    if (!f) {
      try {
        f = new PdfFont(`f${fonts.length}`, raw, dict)
      } catch {
        return null // damaged font
      }
      fonts.push(f)
      byObject.set(dict, f)
    }
    return f
  }

  const run = (scope: Scope, start: State, depth: number) => {
    let st = { ...start }
    const stack: State[] = []
    const saved: Unit['levels'] = []
    /** A thing drawn as a whole at this point. */
    const unitAt = (from: number, to: number, box: Bounds, full?: Bounds): Unit => ({ scope, from, to, ctm: st.ctm, box, inner: null, clip: st.clip, odd: st.odd, levels: [...saved], ...(full ? { full } : {}) })
    let letters = false
    const marked: number[] = []
    let tm = ID
    let tlm = ID
    /** After text whose width is uncertain, everything up to the next explicit position is too. */
    let lost = false
    let inText = false
    let art: PathArt | null = null
    let pen: [number, number] | null = null
    let clips = false
    let image = -1
    const point = (i: number, x: number, y: number, fresh = false, curved = false) => {
      art ??= { scope, ops: [], ctm: st.ctm, subs: [], box: NOWHERE, painted: false, cover: null, color: null, paint: i }
      if (art.ops[art.ops.length - 1] !== i) art.ops.push(i)
      if (fresh || !art.subs.length) art.subs.push({ box: NOWHERE, curved: false, slant: false, sides: 0 })
      const sub = art.subs[art.subs.length - 1]
      const [px, py] = apply(mul(base, st.ctm), [x, y])
      sub.box = around(sub.box, [px, py, px, py])
      if (!fresh && !curved && pen) {
        const level = Math.abs(px - pen[0]) < 1 || Math.abs(py - pen[1]) < 1
        if (level) sub.sides++
        else sub.slant = true
      }
      pen = [px, py]
      sub.curved ||= curved
    }
    const endPath = (i: number, painted: boolean, filled = false) => {
      if (art) {
        art.box = art.subs.reduce((b, s) => around(b, s.box), NOWHERE)
        art.painted = painted
        art.paint = i
        if (filled) Object.assign(art, { cover: within(st.clip, art.box), color: st.color, fill: st.fill.paint })
        if (clips) st = { ...st, clip: within(st.clip, art.box) }
        if (painted || clips) paths.push(art)
      }
      art = null
      clips = false
    }
    const boundsOf = (m: Matrix, [x1, y1, x2, y2]: Bounds) =>
      ([[x1, y1], [x2, y1], [x2, y2], [x1, y2]] as [number, number][]).map((c) => apply(m, c)).reduce<Bounds>((b, [x, y]) => around(b, [x, y, x, y]), NOWHERE)
    const nextLine = (x: number, y: number) => {
      tm = tlm = mul(tlm, [1, 0, 0, 1, x, y])
      lost = false
    }
    const show = (index: number, items: Tok[]) => {
      const s: Show = { scope, index, state: st, tm, tlm, end: 0, items: [], marked: [...marked], lost: false }
      const page = mul(base, st.ctm)
      let dx = 0
      for (const it of items) {
        if (it.t === 'num') {
          dx -= (it.v / 1000) * st.size * st.th
          s.items.push(it.v)
        } else if (it.t === 'str' && st.font) {
          for (const code of st.font.decode(it.v)) {
            const [x, y] = apply(page, apply(tm, [dx, st.rise]))
            if (code.unsure) lost = true
            s.items.push({ code, show: s, x, y })
            dx += (code.w * st.size + st.tc + (code.bytes.length === 1 && code.bytes[0] === 32 ? st.tw : 0)) * st.th
          }
        }
      }
      s.end = apply(invertible(tlm), apply(tm, [dx, 0]))[0]
      tm = mul(tm, [1, 0, 0, 1, dx, 0])
      if ((!st.font?.ok || !inText) && items.length) lost = true
      s.lost = lost
      if (st.mode >= 4) letters = true
      shows.push(s)
    }
    const paint = (o: Op, space: string, values: number[] | null) => {
      const src = (t: Tok) => latin(scope.bytes.subarray(t.s, t.e))
      st = { ...st, fill: { space, paint: o.args.map(src).join(' '), op: o.op }, color: values && toHex(values) }
    }
    scope.ops.forEach((o, i) => {
      const n = nums(o.args)
      switch (o.op) {
        case 'q': stack.push(st); saved.push({ q: i, clip: st.clip, ctm: st.ctm, odd: st.odd }); break
        case 'Q': st = stack.pop() ?? st; saved.pop(); break
        case 'cm': if (n.length >= 6) st = { ...st, ctm: mul(st.ctm, n.slice(-6) as Matrix) }; break
        case 'BT': tm = tlm = ID; lost = false; inText = true; break
        case 'ET': inText = false; if (letters) st = { ...st, odd: true }; letters = false; break
        case 'Tf': {
          const name = o.args.find((a) => a.t === 'name')?.v as string | undefined
          if (name !== undefined) st = { ...st, font: fontOf(res(scope.resources, 'Font', name)), fontName: name, size: n[n.length - 1] ?? 0 }
          break
        }
        case 'Tc': st = { ...st, tc: n[0] ?? 0 }; break
        case 'Tw': st = { ...st, tw: n[0] ?? 0 }; break
        case 'Tz': st = { ...st, th: (n[0] ?? 100) / 100 }; break
        case 'TL': st = { ...st, tl: n[0] ?? 0 }; break
        case 'Ts': st = { ...st, rise: n[0] ?? 0 }; break
        case 'Tr': st = { ...st, mode: n[0] ?? 0 }; break
        case 'Td': nextLine(n[0] ?? 0, n[1] ?? 0); break
        case 'TD': st = { ...st, tl: -(n[1] ?? 0) }; nextLine(n[0] ?? 0, n[1] ?? 0); break
        case 'Tm': if (n.length >= 6) { tm = tlm = n.slice(-6) as Matrix; lost = false } break
        case 'T*': nextLine(0, -st.tl); break
        case 'Tj': show(i, o.args); break
        case 'TJ': show(i, o.args.flatMap((a) => (a.t === 'arr' ? a.v : []))); break
        case "'": nextLine(0, -st.tl); show(i, o.args); break
        case '"': st = { ...st, tw: n[0] ?? 0, tc: n[1] ?? 0 }; nextLine(0, -st.tl); show(i, o.args.filter((a) => a.t === 'str')); break
        case 'g': case 'rg': case 'k': paint(o, '', n); break
        case 'cs': {
          const name = (o.args[0] as { v?: string })?.v ?? ''
          const c = components(ctx, res(scope.resources, 'ColorSpace', name), name)
          st = { ...st, fill: { space: `/${escapeName(name)}`, paint: '', op: '' }, components: c, color: c === 4 ? '#000000' : c ? toHex(new Array(c).fill(0)) : null }
          break
        }
        case 'sc': case 'scn': paint(o, st.fill.space, st.components && n.length === st.components ? n : null); break
        case 'gs': {
          const name = (o.args[0] as { v?: string })?.v ?? ''
          const d = ctx.lookup(res(scope.resources, 'ExtGState', name))
          const f = d instanceof PDFDict ? d.lookup(N('Font')) : undefined
          st = { ...st, gs: `${st.gs.slice(-40)}/${name}` }
          if (f instanceof PDFArray) st = { ...st, font: fontOf(f.get(0)), fontName: '', size: (f.lookup(1) as PDFNumber).asNumber() }
          break
        }
        case 'm': case 'l': if (n.length >= 2) point(i, n[0], n[1], o.op === 'm'); break
        case 'c': case 'v': case 'y': for (let k = 0; k + 1 < n.length; k += 2) point(i, n[k], n[k + 1], false, true); break
        case 're': if (n.length >= 4) { point(i, n[0], n[1], true); point(i, n[0] + n[2], n[1]); point(i, n[0] + n[2], n[1] + n[3]); point(i, n[0], n[1] + n[3]) } break
        case 'W': case 'W*': clips = true; break
        case 'n': endPath(i, false); break
        case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': endPath(i, true, true); break
        case 'S': case 's': endPath(i, true); break
        case 'sh': units.push(unitAt(i, i, st.clip)); break
        case 'BI': image = i; break
        case 'ID': if (image >= 0) {
          const full = boundsOf(mul(base, st.ctm), [0, 0, 1, 1])
          units.push(unitAt(image, i, within(st.clip, full), full))
          image = -1
        } break
        case 'BMC': case 'BDC': marked.push(i); break
        case 'EMC': marked.pop(); break
        case 'Do': {
          const form = ctx.lookup(res(scope.resources, 'XObject', (o.args[0] as { v?: string })?.v ?? ''))
          if (form instanceof PDFStream && form.dict.lookup(N('Subtype')) === N('Image')) {
            const full = boundsOf(mul(base, st.ctm), [0, 0, 1, 1])
            units.push(unitAt(i, i, within(st.clip, full), full))
          }
          if (!(form instanceof PDFStream) || form.dict.lookup(N('Subtype')) !== N('Form') || depth > 8) break
          for (let s: Scope | null = scope; s; s = s.parent) if (s.form === form) return
          const bytes = streamBytes(form)!
          const m = form.dict.lookup(N('Matrix'))
          const matrix = m instanceof PDFArray && m.size() === 6 ? (m.asArray().map((x) => (ctx.lookup(x) as PDFNumber).asNumber()) as Matrix) : ID
          const own = form.dict.lookup(N('Resources'))
          const inner: Scope = { parent: scope, at: i, bytes, ops: parseOps(bytes), resources: own instanceof PDFDict ? own : scope.resources, form }
          const bb = form.dict.lookup(N('BBox'))
          const ctm = mul(st.ctm, matrix)
          const unit: Unit = { ...unitAt(i, i, st.clip), inner }
          if (bb instanceof PDFArray && bb.size() === 4) {
            const box = bb.asArray().map((x) => (ctx.lookup(x) as PDFNumber).asNumber()) as Bounds
            unit.bbox = { box, ctm }
            unit.box = within(st.clip, boundsOf(mul(base, ctm), box))
          }
          units.push(unit)
          run(inner, { ...st, ctm, clip: unit.box }, depth + 1)
        }
      }
    })
  }

  const bytes = contentBytes(ctx, leaf)
  const resources = ctx.lookup(leaf.getInheritableAttribute(N('Resources')))
  const root: Scope = { parent: null, at: 0, bytes, ops: parseOps(bytes), resources: resources instanceof PDFDict ? resources : null, form: null }
  run(root, { ctm: ID, font: null, fontName: '', size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, mode: 0, fill: { space: '', paint: '0', op: 'g' }, color: '#000000', components: 1, gs: '', clip: [-1e6, -1e6, 1e6, 1e6], odd: false }, 0)
  return { lines: findLines(shows, base, crop, hidden), fonts, crop, root, shows, paths, units }
}

const NOWHERE: Bounds = [Infinity, Infinity, -Infinity, -Infinity]
const around = (a: Bounds, b: Bounds): Bounds => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const within = (a: Bounds, b: Bounds): Bounds => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
const invertible = (m: Matrix) => (Math.abs(m[0] * m[3] - m[1] * m[2]) > 1e-12 ? invert(m) : ID)
export const latin = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return s
}
export const escapeName = (s: string) => s.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`)

/** Number of values of a plain colour space, 0 for special ones. */
function components(ctx: PDFContext, raw: PDFObject | undefined, name: string): number {
  const plain: Record<string, number> = { DeviceGray: 1, DeviceRGB: 3, DeviceCMYK: 4, CalGray: 1, CalRGB: 3, G: 1, RGB: 3, CMYK: 4 }
  const o = ctx.lookup(raw)
  if (o instanceof PDFName) return plain[o.decodeText()] ?? 0
  if (o instanceof PDFArray) {
    const kind = o.lookup(0)
    const k = kind instanceof PDFName ? kind.decodeText() : ''
    if (k !== 'ICCBased') return plain[k] ?? 0
    const s = o.lookup(1)
    const n = s instanceof PDFStream ? s.dict.lookup(N('N')) : undefined
    return n instanceof PDFNumber ? n.asNumber() : 0
  }
  return plain[name] ?? 0
}

interface Metric {
  size: number
  hscale: number
  dir: [number, number]
  up: [number, number]
}
function metric(show: Show, base: Matrix): Metric | null {
  const { ctm, size, th } = show.state
  const m = mul(mul(base, ctm), show.tm)
  const ex = applyVec(m, [size * th, 0])
  const ey = applyVec(m, [0, size])
  const w = Math.hypot(...ex)
  if (!(w > 0.01)) return null
  const dir: [number, number] = [ex[0] / w, ex[1] / w]
  // Height measured square to the baseline, so slanted text keeps its size.
  const cross = dir[0] * ey[1] - dir[1] * ey[0]
  const s = Math.abs(cross)
  if (!(s > 0.5) || s > 2000) return null
  return { size: s, hscale: w / s, dir, up: cross < 0 ? [dir[1], -dir[0]] : [-dir[1], dir[0]] }
}

/** Widest gap, in em, between separately written pieces of a line; beyond it is another column. */
const JOIN = 0.55

interface Seg {
  glyphs: Glyph[]
  m: Metric
  /** Along and across the baseline. */
  from: number
  to: number
  across: number
}

function findLines(shows: Show[], base: Matrix, crop: Box, hidden: boolean): TextLine[] {
  const metrics = new Map<Show, Metric>()
  const segs: Seg[] = []
  let seg: Seg | null = null
  const along = (m: Metric, g: Glyph) => g.x * m.dir[0] + g.y * m.dir[1]
  const across = (m: Metric, g: Glyph) => g.x * m.up[0] + g.y * m.up[1]
  const same = (a: Metric, b: Metric) => a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1] > 0.9998 && a.up[0] * b.up[0] + a.up[1] * b.up[1] > 0
  for (const show of shows) {
    const m = show.state.font ? metric(show, base) : null
    // Invisible text belongs to scans; clipping text is artwork.
    if (!m || (show.state.mode === 3) !== hidden || show.state.mode > 3) continue
    metrics.set(show, m)
    for (const g of show.items) {
      if (typeof g === 'number') continue
      if (g.x < -m.size || g.y < -m.size || g.x > crop.w + m.size || g.y > crop.h + m.size) continue
      const end = (k: Metric) => along(k, g) + g.code.w * m.size * m.hscale
      if (seg && same(seg.m, m)) {
        const big = Math.max(seg.m.size, m.size)
        const gap = along(seg.m, g) - seg.to
        if (Math.abs(across(seg.m, g) - seg.across) < big * 0.45 && gap > -big * 0.3 && gap < big * (seg.glyphs[seg.glyphs.length - 1].show === show ? 1 : JOIN)) {
          seg.glyphs.push(g)
          seg.to = end(seg.m)
          if (m.size > seg.m.size * 1.05) Object.assign(seg, { m, across: across(m, g) })
          continue
        }
      }
      seg = { glyphs: [g], m, from: along(m, g), to: end(m), across: across(m, g) }
      segs.push(seg)
    }
  }

  // The same words drawn twice almost on top of each other.
  const extra = new Map<Glyph, Glyph>()
  // Copies in another colour are shadows and outlines; those stay separate lines.
  const paintOf = (s: Seg) => { const { fill, mode, gs } = s.glyphs[0].show.state; return [fill.space, fill.paint, fill.op, mode, gs].join() }
  const textOf = (s: Seg) => s.glyphs.map((g) => g.code.ch).join('')
  const kept: Seg[] = []
  for (const s of segs) {
    const twin = kept.slice(-60).find((k) => same(k.m, s.m) && Math.abs(k.from - s.from) < s.m.size * 0.12 && Math.abs(k.across - s.across) < s.m.size * 0.12 && k.glyphs.length === s.glyphs.length && textOf(k) === textOf(s) && paintOf(k) === paintOf(s))
    if (twin && !extra.has(twin.glyphs[0])) twin.glyphs.forEach((g, i) => extra.set(g, s.glyphs[i]))
    else kept.push(s)
  }

  // Pieces of one line are not always written one after the other.
  const next = new Map<Seg, Seg>()
  const taken = new Set<Seg>()
  const order = [...kept].sort((a, b) => a.across - b.across)
  order.forEach((a, i) => {
    let best: Seg | null = null
    let bestGap = a.m.size * JOIN
    for (const step of [-1, 1])
      for (let k = i + step; k >= 0 && k < order.length && Math.abs(order[k].across - a.across) < a.m.size * 0.15; k += step) {
        const b = order[k]
        const gap = b.from - a.to
        if (!taken.has(b) && same(a.m, b.m) && gap > -a.m.size * 0.15 && gap < bestGap && b.from > a.from) [best, bestGap] = [b, gap]
      }
    if (!best) return
    next.set(a, best)
    taken.add(best)
  })

  const lines: TextLine[] = []
  for (const s of kept) {
    if (taken.has(s)) continue
    const parts: Seg[] = []
    for (let p: Seg | undefined = s; p; p = next.get(p)) parts.push(p)
    const line = makeLine(parts, metrics, extra)
    if (line) lines.push(line)
  }
  guessAnchors(lines)
  return lines
}

function makeLine(parts: Seg[], metrics: Map<Show, Metric>, twins: Map<Glyph, Glyph>): TextLine | null {
  const glyphs = parts.flatMap((p) => p.glyphs)
  if (!glyphs.some((g) => g.code.ch.trim())) return null
  const main = parts.reduce((a, b) => (b.m.size > a.m.size ? b : a))
  const { dir, up } = main.m
  const first = glyphs[0]
  const pos = (g: Glyph) => (g.x - first.x) * dir[0] + (g.y - first.y) * dir[1]
  const lift = (g: Glyph) => g.x * up[0] + g.y * up[1] - main.across

  const styles: LineStyle[] = []
  const keys = new Map<string, number>()
  const styleOf = (g: Glyph) => {
    const { state, tm } = g.show
    const m = metrics.get(g.show)!
    const twin = twins.get(g)
    const rise = Math.abs(lift(g)) < m.size * 0.02 ? 0 : lift(g)
    const linear = mul(state.ctm, tm).slice(0, 4).map((n) => (n * state.size).toFixed(2))
    const k = [state.font!.id, linear, state.th, state.fill.space, state.fill.paint, state.fill.op, state.mode, state.gs, rise.toFixed(1), g.show.scope.at, twins.has(g)].join('|')
    let i = keys.get(k)
    if (i === undefined) {
      keys.set(k, (i = styles.length))
      styles.push({ key: k, show: g.show, font: state.font!, size: m.size, hscale: m.hscale, color: state.color, tracking: 0, rise, shift: twin ? [twin.x - g.x, twin.y - g.y] : null })
    }
    return i
  }
  const style = glyphs.map(styleOf)
  const gaps = styles.map(() => [] as number[])
  glyphs.forEach((g, i) => {
    const b = glyphs[i + 1]
    const s = styles[style[i]]
    if (b && style[i] === style[i + 1] && g.code.ch !== ' ' && b.code.ch !== ' ') gaps[style[i]].push((pos(b) - pos(g)) / s.size - g.code.w * s.hscale)
  })
  styles.forEach((s, i) => {
    const g = gaps[i].sort((a, b) => a - b)
    const mid = g[g.length >> 1] ?? 0
    s.tracking = g.length >= 3 && Math.abs(mid) < 0.5 && Math.abs(mid) > 0.002 ? mid : g.length < 3 ? (s.show.state.tc / (s.show.state.size || 1)) * s.hscale : 0
  })

  const chars: LineChar[] = []
  glyphs.forEach((g, i) => {
    const s = styles[style[i]]
    const w = (g.code.w * s.hscale + s.tracking) * s.size
    chars.push({ ch: g.code.ch, glyph: g, style: style[i], at: pos(g), adv: w })
    const b = glyphs[i + 1]
    if (!b || g.code.ch === ' ' || b.code.ch === ' ') return
    const end = pos(g) + w
    if (pos(b) - end > s.size * 0.18) chars.push({ ch: ' ', glyph: null, style: style[i], at: end, adv: pos(b) - end })
  })
  const last = chars[chars.length - 1]
  const lastStyle = styles[last.style]
  const known = glyphs.filter((g) => g.code.ch !== '\ufffd').length
  const id: number[] = []
  for (let s: Scope | null = first.show.scope; s?.parent; s = s.parent) id.unshift(s.at)
  return {
    id: [...id, first.show.index, first.show.items.indexOf(first)].join('.'),
    x: first.x - up[0] * lift(first), y: first.y - up[1] * lift(first), dir, up,
    width: last.at + (last.glyph?.code.w ?? 0) * lastStyle.hscale * lastStyle.size,
    size: main.m.size, chars, styles, extra: glyphs.flatMap((g) => twins.get(g) ?? []),
    editable: glyphs.every((g) => g.show.state.font!.ok && !g.show.lost) && known >= glyphs.length * 0.7,
    anchor: 'left',
  }
}

/** Columns of figures are usually set flush right: changing their length should keep that edge. */
function guessAnchors(lines: TextLine[]) {
  const tidy = lines.filter((l) => l.dir[0] > 0.9998 && l.up[1] < 0)
  const ink = (l: TextLine) => {
    const c = l.chars.filter((x) => x.ch !== ' ')
    const z = c[c.length - 1]
    const s = l.styles[z.style]
    return [l.x + c[0].at, l.x + z.at + (z.glyph?.code.w ?? 0) * s.hscale * s.size]
  }
  const boxes = new Map(tidy.map((l) => [l, ink(l)]))
  for (const l of tidy) {
    const [a, b] = boxes.get(l)!
    const count = { left: 0, center: 0, right: 0 }
    for (const o of tidy) {
      if (o === l || Math.abs(o.y - l.y) > 160 || Math.abs(o.y - l.y) < 1) continue
      const [c, d] = boxes.get(o)!
      if (Math.abs(d - c - (b - a)) < 1) continue // equal widths tell nothing
      if (Math.abs(a - c) < 0.7) count.left++
      else if (Math.abs(b - d) < 0.7) count.right++
      else if (Math.abs(a + b - c - d) < 1) count.center++
    }
    if (count.right > count.left && count.right >= count.center) l.anchor = 'right'
    else if (count.center > count.left && count.center > 1) l.anchor = 'center'
  }
}
