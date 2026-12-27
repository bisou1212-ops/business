import { type PDFContext, PDFDict, PDFName, type PDFObject, type PDFPageLeaf, PDFRef, PDFStream } from 'pdf-lib'
import { type Box, frameToPdf, invert, type Matrix, mul, transformBox } from './geometry'
import { parseOps, type Tok } from './lexer'
import { type Bounds, contentBytes, latin, type PageText, type Scope, type Unit } from './pageText'
import type { Rot } from './types'

/** A picture that came with the file. Scans are often stored in strips, which then count as one. */
export interface Picture {
  id: string
  units: Unit[]
  /** Its part that is not cropped away, on the unrotated page. It can reach over the edge. */
  box: Bounds
  /** All of it, with the parts that are cropped away. */
  full: Bounds
  /** Neither level nor upright: can only be resized evenly. */
  slanted: boolean
}

/** What has been done to a picture of the file. Places are those of the page before any text has moved. */
export interface PictureEdit {
  picture: string
  box: Bounds
  gone?: boolean
  /** Shown instead of the original, upright on a page turned by `frame`. */
  asset?: string
  frame?: Rot
}

const path = (s: Scope): string => (s.parent ? `${path(s.parent)}${s.at}/` : '')
const unitId = (u: Unit) => `${path(u.scope)}${u.from}`
export const join = (a: Bounds, b: Bounds): Bounds => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
export const meet = (a: Bounds, b: Bounds): Bounds => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
const holds = (a: Bounds, b: Bounds) => a[0] <= b[0] + 0.5 && a[1] <= b[1] + 0.5 && a[2] >= b[2] - 0.5 && a[3] >= b[3] - 0.5

const known = new WeakMap<PageText, Picture[]>()
/** The pictures of a page in drawing order. */
export function findPictures(text: PageText): Picture[] {
  let out = known.get(text)
  if (out) return out
  out = []
  const page: Bounds = [0, 0, text.crop.w, text.crop.h]
  let last: Picture | null = null
  for (const u of text.units) {
    if (!u.full) continue
    const { box } = u
    const on = meet(box, page)
    if (!(on[2] - on[0] > 0.2) || !(on[3] - on[1] > 0.2) || !box.every(Number.isFinite)) continue
    const m = u.ctm
    const slanted = !(Math.abs(m[1]) + Math.abs(m[2]) < 1e-3 * (Math.abs(m[0]) + Math.abs(m[3])) || Math.abs(m[0]) + Math.abs(m[3]) < 1e-3 * (Math.abs(m[1]) + Math.abs(m[2])))
    if (last && !slanted && !last.slanted && last.units[0].scope === u.scope && continues(last, box)) {
      last.units.push(u)
      last.box = join(last.box, box)
      last.full = join(last.full, u.full)
    } else if (Math.max(box[2] - box[0], box[3] - box[1]) > 0.5) out.push((last = { id: unitId(u), units: [u], box, full: u.full, slanted }))
  }
  // Specks and hairlines are not what anyone would call a picture.
  out = out.filter((p) => {
    const on = meet(p.box, page)
    return Math.min(on[2] - on[0], on[3] - on[1]) > 2
  })
  known.set(text, out)
  return out
}
/** Whether a strip follows right after the ones before it. */
function continues(p: Picture, b: Bounds) {
  const [w, h] = [b[2] - b[0], b[3] - b[1]]
  const prev = meet(p.units[p.units.length - 1].box, p.box)
  const [pw, ph] = [prev[2] - prev[0], prev[3] - prev[1]]
  const near = (x: number, y: number) => Math.abs(x - y) < 0.75
  if (near(p.box[0], b[0]) && near(p.box[2], b[2])) return Math.min(w / h, pw / ph) > 4 && (near(p.box[3], b[1]) || near(p.box[1], b[3]))
  if (near(p.box[1], b[1]) && near(p.box[3], b[3])) return Math.min(h / w, ph / pw) > 4 && (near(p.box[2], b[0]) || near(p.box[0], b[2]))
  return false
}

const seen = new WeakMap<PictureEdit[], { text: PageText; out: PageText }>()
/** The page as it is laid out once its pictures have been changed. */
export function withPictures(text: PageText, edits: PictureEdit[] | undefined): PageText {
  if (!edits?.length) return text
  const had = seen.get(edits)
  if (had?.text === text) return had.out
  const places = placesOf(text, edits)
  const out = { ...text, units: text.units.flatMap((u) => {
    if (!places.has(u)) return [u]
    const box = places.get(u)
    return box ? [{ ...u, box }] : []
  }) }
  seen.set(edits, { text, out })
  return out
}
/** Where changed pictures are now; null for those taken out. */
export function placesOf(text: PageText, edits: PictureEdit[]): Map<Unit, Bounds | null> {
  const out = new Map<Unit, Bounds | null>()
  for (const e of edits) for (const u of findPictures(text).find((p) => p.id === e.picture)?.units ?? []) out.set(u, e.gone ? null : e.box)
  return out
}

export const boxOf = ([x1, y1, x2, y2]: Bounds): Box => ({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 })
export const boundsOf = ({ x, y, w, h }: Box): Bounds => [x, y, x + w, y + h]
/** The largest box with these proportions in the middle of another. */
export function fitInto(b: Bounds, ratio: number): Bounds {
  const [w, h] = [b[2] - b[0], b[3] - b[1]]
  const [nw, nh] = w / h > ratio ? [h * ratio, h] : [w, w / ratio]
  const [x, y] = [(b[0] + b[2] - nw) / 2, (b[1] + b[3] - nh) / 2]
  return [x, y, x + nw, y + nh]
}

/** Moved along with content that has made way: by how much, and the form that already does so, if any. */
export interface Shift {
  v: [number, number]
  carrier: Scope | null
}

export interface PictureOut {
  /** Operators as they are written by now. */
  current(scope: Scope, i: number): string | undefined
  replace(scope: Scope, i: number, text: string): void
  after(scope: Scope, i: number, text: string): void
  resource(scope: Scope, kind: string, value: PDFObject): string
  asset(id: string): PDFRef
  /** Resources of a stream, limited to these names. */
  resources(scope: Scope, names: Set<string>): PDFDict
}

const f = (n: number) => String(+n.toFixed(7))
const cm = (m: Matrix) => `${m.map(f).join(' ')} cm`
const PATH = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're'])
const PAINT = new Set(['n', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's'])
const STATE = new Set(['cm', 'w', 'J', 'j', 'M', 'd', 'ri', 'i', 'gs', 'Tf', 'Tc', 'Tw', 'Tz', 'TL', 'Ts', 'Tr', 'cs', 'CS', 'sc', 'SC', 'scn', 'SCN', 'g', 'G', 'rg', 'RG', 'k', 'K'])
const numbers = (args: Tok[]) => args.flatMap((a) => (a.t === 'num' ? [a.v] : []))

/** The settings made between two operators, without anything being drawn, and how many `q` are left open. */
function replay(scope: Scope, from: number, to: number, clip: boolean, current: PictureOut['current']): { text: string; open: number } {
  // What was saved and restored again in between has left no trace.
  const opens: number[] = []
  const skip = new Map<number, number>()
  for (let i = from; i < to; i++) {
    if (scope.ops[i].op === 'q') opens.push(i)
    else if (scope.ops[i].op === 'Q' && opens.length) skip.set(opens.pop()!, i)
  }
  const out: string[] = []
  let shape: string[] = []
  let clips = false
  const src = (i: number) => current(scope, i) ?? latin(scope.bytes.subarray(scope.ops[i].s, scope.ops[i].e))
  for (let i = from; i < to; i++) {
    const { op, args } = scope.ops[i]
    const end = skip.get(i)
    if (end !== undefined) {
      i = end
      continue
    }
    if (op === 'q') out.push('q')
    else if (STATE.has(op)) out.push(src(i))
    else if (op === 'TD') out.push(`${f(-(numbers(args)[1] ?? 0))} TL`)
    else if (op === '"') out.push(`${f(numbers(args)[0] ?? 0)} Tw ${f(numbers(args)[1] ?? 0)} Tc`)
    else if (PATH.has(op)) shape.push(src(i))
    else if (op === 'W' || op === 'W*') {
      shape.push(op)
      clips = true
    } else if (PAINT.has(op)) {
      if (clips && clip) out.push(...shape, 'n')
      shape = []
      clips = false
    }
  }
  return { text: out.join(' '), open: opens.length }
}

/**
 * Writes changed pictures at the place in the stream where they were, so that what covers them
 * still does. Clipping goes along with a picture; where it would cut off its new place, the
 * picture is drawn outside of it and the settings are made again afterwards.
 */
export function writePictures(ctx: PDFContext, text: PageText, edits: PictureEdit[], shiftOf: (u: Unit) => Shift | null, out: PictureOut) {
  const base: Matrix = [1, 0, 0, -1, -text.crop.x, text.crop.y + text.crop.h]
  const page: Bounds = [0, 0, text.crop.w, text.crop.h]
  const units = new Map(text.units.flatMap((u) => (u.inner ? [[u.inner, u]] : [])))
  const drop = (u: Unit) => {
    for (let i = u.from; i <= u.to; i++) out.replace(u.scope, i, '')
  }

  for (const e of edits) {
    const picture = findPictures(text).find((p) => p.id === e.picture)
    if (!picture) throw new Error(`Picture ${e.picture} not found`)
    const old = picture.box
    const [sx, sy] = [(e.box[2] - e.box[0]) / (old[2] - old[0]), (e.box[3] - e.box[1]) / (old[3] - old[1])]
    const scale: Matrix = [sx, 0, 0, sy, e.box[0] - old[0] * sx, e.box[1] - old[1] * sy]
    for (const [n, u] of picture.units.entries()) {
      const shift = e.gone ? null : shiftOf(u)
      // One picture takes the place of all strips.
      if (!shift || (e.asset && n < picture.units.length - 1)) {
        drop(u)
        continue
      }
      const wanted = boundsOf(transformBox(scale, boxOf(e.asset ? old : picture.full)))
      let scope: Scope = u.scope
      /** The operator that draws the picture here: itself, or the form it is in. */
      let at = u
      /** What to draw, from the point of view of `scope`. */
      let draw = latin(scope.bytes.subarray(scope.ops[u.from].s, scope.ops[u.to].e))
      for (;;) {
        let inside = false
        for (let s: Scope | null = scope; s; s = s.parent) inside ||= s === shift.carrier
        const [dx, dy] = inside ? [0, 0] : shift.v
        const place = meet([wanted[0] + dx, wanted[1] + dy, wanted[2] + dx, wanted[3] + dy], page)
        const levels = [...at.levels, { q: -1, clip: at.clip, ctm: at.ctm, odd: at.odd }]
        // Letters used for clipping cannot be put back.
        const free = levels.findLastIndex((l) => !l.odd !== !at.odd) + 1
        // Where it is cropped, the crop has to come along, too.
        let k = levels.findLastIndex((l, i) => i >= free && holds(l.clip, place) && (e.asset || holds(l.clip, picture.full)))
        if (k < 0 && scope.parent) {
          const parent = units.get(scope)!
          if (!e.asset) draw = `/${out.resource(scope.parent, 'XObject', alone(ctx, scope, at, draw, out))} Do`
          at = parent
          scope = scope.parent
          continue
        }
        if (k < 0) k = free
        const level = levels[k]
        const same = level.q < 0
        const again = same ? { text: '', open: 0 } : replay(scope, level.q, at.from, true, out.current)
        const body: string[] = []
        if (e.asset) {
          const settings = same ? again : replay(scope, level.q, at.from, false, out.current)
          const b = transformBox(frameToView0(e.frame ?? 0, text.crop), { x: e.box[0] + dx, y: e.box[1] + dy, w: e.box[2] - e.box[0], h: e.box[3] - e.box[1] })
          const m = mul(frameToPdf(e.frame ?? 0, text.crop), [b.w, 0, 0, -b.h, b.x, b.y + b.h])
          body.push(settings.text, `/${out.resource(scope, 'ExtGState', plainMask(ctx))} gs`, cm(mul(invert(at.ctm), m)), `/${out.resource(scope, 'XObject', out.asset(e.asset))} Do`, 'Q '.repeat(settings.open))
        } else {
          const to = mul(base, level.ctm)
          const move = mul([1, 0, 0, 1, dx, dy], scale)
          body.push(cm(mul(invert(to), mul(move, to))), again.text, draw, 'Q '.repeat(again.open))
        }
        const written = `${'Q '.repeat(again.open)}q ${body.join(' ')} Q ${again.text}`
        drop(u)
        if (at === u) out.replace(scope, u.from, written)
        else out.after(scope, at.from, written)
        break
      }
    }
  }
}

/** Unrotated page → the frame a picture is upright in. */
const frameToView0 = (frame: Rot, crop: Box) => mul(invert(frameToPdf(frame, crop)), frameToPdf(0, crop))

/** Pages often list the pictures of the whole document as theirs. What a page never draws is taken off its list. */
export function unlist(ctx: PDFContext, leaf: PDFPageLeaf, dropped: Set<PDFRef>) {
  const resources = ctx.lookup(leaf.getInheritableAttribute(PDFName.of('Resources')))
  const list = resources instanceof PDFDict ? resources.lookup(PDFName.of('XObject')) : null
  if (!(resources instanceof PDFDict) || !(list instanceof PDFDict)) return
  const names = list.entries().filter(([, v]) => v instanceof PDFRef && dropped.has(v)).map(([k]) => k)
  if (!names.length) return
  const drawn = new Set(parseOps(contentBytes(ctx, leaf)).flatMap((o) => (o.op === 'Do' && o.args[0]?.t === 'name' ? [PDFName.of(o.args[0].v)] : [])))
  // Forms without a list of their own use that of the page.
  for (const k of drawn) {
    const d = list.lookup(k)
    if (d instanceof PDFStream && d.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Form') && !d.dict.has(PDFName.of('Resources'))) return
  }
  const less = list.clone(ctx)
  for (const k of names) if (!drawn.has(k)) less.delete(k)
  const own = resources.clone(ctx)
  own.set(PDFName.of('XObject'), less)
  leaf.set(PDFName.of('Resources'), own)
}

const masks = new WeakMap<PDFContext, PDFRef>()
/** Fading made for the old picture does not fit the new one. */
function plainMask(ctx: PDFContext) {
  let ref = masks.get(ctx)
  if (!ref) masks.set(ctx, (ref = ctx.register(ctx.obj({ Type: 'ExtGState', SMask: 'None' }))))
  return ref
}

/** A form that shows nothing but the picture in it. */
function alone(ctx: PDFContext, scope: Scope, at: Unit, draw: string, out: PictureOut): PDFRef {
  const { text } = replay(scope, 0, at.from, true, out.current)
  const stream = ctx.flateStream(Uint8Array.from(`${text} ${draw}`, (c) => c.charCodeAt(0)))
  for (const [k, v] of scope.form!.dict.entries()) if (!['Filter', 'DecodeParms', 'Length', 'Resources', 'StructParents'].includes(k.decodeText())) stream.dict.set(k, v)
  // Only what is drawn: other pictures of the form are none of its business.
  const names = new Set([...`${text} ${draw}`.matchAll(/\/([^\s/<>[\]()]+)/g)].map((m) => m[1]))
  stream.dict.set(PDFName.of('Resources'), out.resources(scope, names))
  return ctx.register(stream)
}
