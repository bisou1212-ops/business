import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFObject, type PDFPageLeaf, PDFRawStream, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import { zlibSync } from 'fflate'
import { apply, type Box, frameToPdf, invert, mul, transformBox } from './geometry'
import { type Marks, markTexts } from './marks'
import { visibleBox } from './pageTree'
import { type Asset, type Obj, type Page, uid } from './types'
import type { Watermark } from './watermark'

/**
 * What was added here can be changed again after saving. The data stands as comments inside the very
 * stream that draws it, with a checksum: a program that rewrites or deletes the drawing takes the
 * data along, and after any other change it is no longer used.
 */
export type Note = { obj: Obj } | { marks: Marks; texts: string[] } | { watermark: Watermark }
interface Head { v: 1; crop: number[]; sum: string; dict?: string }

const N = (s: string) => PDFName.of(s)
/** FNV-1a. */
const sum = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16)
}
/** Comments may only hold plain characters. */
const plain = (v: unknown) => JSON.stringify(v).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

export const noteLine = (n: Note) => `%keep ${plain(n)}`
export function withHead(body: string, crop: Box, dict?: string): string {
  const head: Head = { v: 1, crop: [crop.x, crop.y, crop.w, crop.h], sum: sum(body), ...(dict ? { dict } : {}) }
  return `%studio ${plain(head)}\n${body}`
}

const num = (...v: unknown[]) => v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e6)
const str = (...v: unknown[]) => v.every((s) => typeof s === 'string')
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const list = <T>(v: unknown, ok: (x: T) => boolean) => Array.isArray(v) && v.every(ok)
/** Files come from anywhere: only what this program would have written itself is taken over. */
function isSound(n: any): n is Note {
  if (!n || typeof n !== 'object') return false
  if ('marks' in n) {
    const m = n.marks
    return !!m && list(n.texts, (s) => str(s)) && [m.header, m.footer].every((x) => list(x, (s) => str(s)) && x.length === 3) && /^(sans|serif)$/.test(m.font) && color(m.color) && num(m.size, m.top, m.bottom, m.side, m.start) && m.size > 0
  }
  if ('watermark' in n) {
    const w = n.watermark
    return !!w && /^(text|image)$/.test(w.kind) && str(w.text, w.place) && /^(sans|serif)$/.test(w.font) && color(w.color) && num(w.opacity, w.angle, w.scale) && w.scale > 0 && (w.kind === 'text' || (!!w.image && num(w.image.w, w.image.h)))
  }
  const o = n.obj
  if (!o || typeof o !== 'object' || !num(o.x, o.y, o.w, o.h, o.opacity) || ![0, 90, 180, 270].includes(o.frame)) return false
  switch (o.type) {
    case 'text': return str(o.text) && color(o.color) && /^(sans|serif)$/.test(o.font) && num(o.size) && o.size > 0 && /^(left|center|right)$/.test(o.align) && (!o.cell || (num(o.cell.top, o.cell.h, o.cell.max, o.cell.y, o.cell.size) && /^(line|middle|top)$/.test(o.cell.how)))
    case 'image': return str(o.asset)
    case 'highlight': case 'underline': case 'strikeout': return color(o.color) && list(o.rects, (r: unknown[]) => Array.isArray(r) && r.length === 4 && num(...r))
    case 'note': return str(o.text) && color(o.color)
    case 'rect': case 'ellipse': return color(o.color) && (o.fill === null || color(o.fill)) && num(o.stroke)
    case 'line': case 'arrow': return color(o.color) && num(o.stroke) && list(o.from, (v) => v === 0 || v === 1) && o.from.length === 2
    case 'ink': case 'signature': return color(o.color) && num(o.stroke) && list(o.paths, (p: unknown) => list(p, (q: unknown[]) => Array.isArray(q) && q.length === 2 && num(...q)))
    default: return false
  }
}

function readNotes(s: PDFObject | undefined): { head: Head; notes: Note[] } | null {
  if (!(s instanceof PDFStream)) return null
  try {
    const body = new TextDecoder('latin1').decode(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents())
    if (!body.startsWith('%studio ')) return null
    const cut = body.indexOf('\n')
    const head = JSON.parse(body.slice(8, cut)) as Head
    const rest = body.slice(cut + 1)
    if (head.v !== 1 || head.sum !== sum(rest)) return null
    const notes = rest.split('\n').flatMap((l) => (l.startsWith('%keep ') ? [JSON.parse(l.slice(6)) as unknown] : []))
    return list(head.crop, (v) => num(v)) && head.crop.length === 4 && notes.every(isSound) ? { head, notes } : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- annotations

const WRITTEN = ['Type', 'Subtype', 'Rect', 'P', 'F', 'NM', 'M', 'CreationDate', 'CA', 'C', 'BS', 'QuadPoints', 'Name', 'Contents', 'IC', 'L', 'LE', 'InkList', 'AP']
/** Everything about an annotation that shows, except its text. */
export function looks(d: PDFDict): string {
  const show = (o: PDFObject | undefined): string =>
    o instanceof PDFNumber ? o.asNumber().toFixed(2)
      : o instanceof PDFArray ? `[${o.asArray().map((v) => show(d.context.lookup(v))).join(' ')}]`
        : o instanceof PDFDict ? show(o.lookup(N('W'))) : String(o ?? '')
  return sum(['Subtype', 'Rect', 'CA', 'C', 'BS', 'QuadPoints', 'IC', 'L', 'LE', 'InkList'].map((k) => show(d.lookup(N(k)))).join('|'))
}

// ---------------------------------------------------------------- cropping

const CROP = N('PdfStudioCrop')
/** Remembers what was visible before a page was cropped. */
export function rememberCrop(leaf: PDFPageLeaf, before: Box) {
  const now = visibleBox(leaf)
  const box = (b: Box) => [b.x, b.y, b.w, b.h]
  leaf.set(CROP, leaf.context.register(leaf.context.stream('', { PdfStudio: 'Crop', Before: box(before), After: box(now) })))
}
function uncrop(leaf: PDFPageLeaf): Box | undefined {
  const s = leaf.lookup(CROP)
  leaf.delete(CROP)
  if (!(s instanceof PDFStream)) return
  const read = (k: string) => {
    const a = s.dict.lookup(N(k))
    const v = a instanceof PDFArray ? a.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN)) : []
    return v.length === 4 && v.every(Number.isFinite) ? v : null
  }
  const [before, after, now] = [read('Before'), read('After'), visibleBox(leaf)]
  if (!before || !after || [now.x, now.y, now.w, now.h].some((v, i) => Math.abs(v - after[i]) > 0.02)) return
  const [x, y, w, h] = before
  leaf.set(N('CropBox'), leaf.context.obj([x, y, x + w, y + h]))
  return { x: now.x - x, y: y + h - now.y - now.h, w: now.w, h: now.h }
}

// ---------------------------------------------------------------- pictures

/** A picture as a file of its own again; null for kinds that are not written here. */
export function pictureOf(s: PDFObject | undefined): Asset | null {
  if (!(s instanceof PDFRawStream)) return null
  const num = (d: PDFDict, k: string) => (d.lookup(N(k)) instanceof PDFNumber ? (d.lookup(N(k)) as PDFNumber).asNumber() : 0)
  const [width, height] = [num(s.dict, 'Width'), num(s.dict, 'Height')]
  const filter = s.dict.lookup(N('Filter'))
  if (!width || !height) return null
  if (filter === N('DCTDecode')) return s.dict.has(N('SMask')) || s.dict.has(N('Mask')) ? null : { bytes: s.contents, mime: 'image/jpeg', width, height }
  const planes = (p: PDFRawStream) => {
    const color = p.dict.lookup(N('ColorSpace'))
    const n = color === N('DeviceRGB') ? 3 : color === N('DeviceGray') ? 1 : 0
    if (!n || num(p.dict, 'BitsPerComponent') !== 8 || num(p.dict, 'Width') !== width || num(p.dict, 'Height') !== height || !/^(\[ (0 1 ?)+\])?$/.test(String(p.dict.lookup(N('Decode')) ?? '')) || p.dict.has(N('Mask'))) return null
    const data = decodePDFRawStream(p).decode()
    return data.length >= width * height * n ? { data, n } : null
  }
  if (filter !== N('FlateDecode')) return null
  const color = planes(s)
  const mask = s.dict.lookup(N('SMask'))
  const alpha = mask instanceof PDFRawStream ? planes(mask) : null
  if (!color || (mask && alpha?.n !== 1)) return null
  const n = color.n + (alpha ? 1 : 0)
  const rows = new Uint8Array(height * (width * n + 1))
  for (let y = 0, o = 0; y < height; y++) {
    o++
    if (!alpha) {
      rows.set(color.data.subarray(y * width * n, (y + 1) * width * n), o)
      o += width * n
    } else for (let x = 0; x < width; x++) {
      const i = y * width + x
      for (let k = 0; k < color.n; k++) rows[o++] = color.data[i * color.n + k]
      rows[o++] = alpha.data[i]
    }
  }
  const head = new Uint8Array(13)
  const v = new DataView(head.buffer)
  v.setUint32(0, width)
  v.setUint32(4, height)
  head.set([8, (color.n === 3 ? 2 : 0) + (alpha ? 4 : 0)], 8)
  return { bytes: png([['IHDR', head], ['IDAT', zlibSync(rows, { level: 3 })], ['IEND', new Uint8Array(0)]]), mime: 'image/png', width, height }
}

let table: Uint32Array | null = null
function png(chunks: [string, Uint8Array][]): Uint8Array {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
    return n
  })
  const out = new Uint8Array(8 + chunks.reduce((s, [, b]) => s + b.length + 12, 0))
  const v = new DataView(out.buffer)
  out.set([137, 80, 78, 71, 13, 10, 26, 10])
  let at = 8
  for (const [name, b] of chunks) {
    v.setUint32(at, b.length)
    for (let i = 0; i < 4; i++) out[at + 4 + i] = name.charCodeAt(i)
    out.set(b, at + 8)
    let c = 0xffffffff
    for (let i = at + 4; i < at + 8 + b.length; i++) c = table[(c ^ out[i]) & 255] ^ (c >>> 8)
    v.setUint32(at + 8 + b.length, ~c >>> 0)
    at += b.length + 12
  }
  return out
}

// ---------------------------------------------------------------- reading it back

/** Whether a file may hold something added here. Saves loading every file a second time. */
export function mayHaveKept(file: Uint8Array): boolean {
  const text = new TextDecoder('latin1')
  const step = 1 << 22
  for (let i = 0; i < file.length; i += step) if (/\/PdfStudio\s*\/(Added|Crop)/.test(text.decode(file.subarray(i, i + step + 40)))) return true
  return false
}

export type Kept = Pick<Page, 'objects' | 'marks' | 'watermark' | 'trim'>
interface Layer { name: string; under: boolean; parts: [PDFObject, PDFObject]; found: ReturnType<typeof readNotes>; form: PDFObject | undefined }

/** The forms put over or under a page here, from the outermost inwards. */
function layersOf(leaf: PDFPageLeaf): Layer[] {
  const { context: ctx } = leaf
  const res = leaf.lookup(N('Resources'))
  const forms = res instanceof PDFDict ? res.lookup(N('XObject')) : null
  const contents = leaf.lookup(N('Contents'))
  if (!(forms instanceof PDFDict) || !(contents instanceof PDFArray)) return []
  const list = contents.asArray()
  const text = (o: PDFObject) => {
    const s = ctx.lookup(o)
    if (!(s instanceof PDFStream) || s.getContentsSize() > 400) return ''
    try {
      return new TextDecoder('latin1').decode(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()).trim().replace(/\s+/g, ' ')
    } catch {
      return ''
    }
  }
  const out: Layer[] = []
  for (let i = 0; i < list.length - 1 - i; i++) {
    const [a, b] = [text(list[i]), text(list[list.length - 1 - i])]
    const over = a === 'q' && /^Q q (?:[-\d. ]+cm )?\/(PdfStudiox*) Do Q$/.exec(b)
    const under = b === 'Q' && /^q \/(PdfStudiox*) Do Q q$/.exec(a)
    const hit = over || under
    if (!hit) break
    const form = forms.lookup(N(hit[1]))
    out.push({ name: hit[1], under: !!under, parts: [list[i], list[list.length - 1 - i]], found: readNotes(form), form })
  }
  return out
}

/** Moves an object along when another part of the page has become its origin. */
function moved(o: Obj, from: Box, to: Box): Obj {
  const [dx, dy] = apply(mul(invert(frameToPdf(o.frame, to)), frameToPdf(o.frame, from)), [0, 0])
  if (Math.hypot(dx, dy) < 0.01) return o
  const next = { ...o, x: o.x + dx, y: o.y + dy }
  if ('rects' in next) next.rects = next.rects.map(([x, y, w, h]) => [x + dx, y + dy, w, h])
  if (next.type === 'text' && next.cell) next.cell = { ...next.cell, top: next.cell.top + dy, y: next.cell.y + dy }
  return next
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Takes what was added here off the pages again and returns it as objects. `how`: 'all' for a file
 * that is opened, 'objects' where its pages join others, whose numbers they must not take part in.
 * null when there is nothing.
 */
export async function takeOff(file: Uint8Array, how: 'all' | 'objects', add: (a: Asset) => string): Promise<{ bytes: Uint8Array; pages: Map<number, Kept> } | null> {
  const doc = await PDFDocument.load(file, { updateMetadata: false })
  const ctx = doc.context
  const leaves = doc.getPages().map((p) => p.node)
  const pages = new Map<number, Kept>()
  const of = (i: number) => {
    if (!pages.has(i)) pages.set(i, { objects: [] })
    return pages.get(i)!
  }
  const assets = new Map<PDFObject, string | null>()
  const assetOf = (dict: PDFDict | undefined, name: string) => {
    const s = dict?.lookup(N(name))
    if (!s) return null
    if (!assets.has(s)) {
      const a = pictureOf(s)
      assets.set(s, a && add(a))
    }
    return assets.get(s)!
  }
  const xobjects = (form: PDFObject | undefined) => {
    const res = form instanceof PDFStream ? form.dict.lookup(N('Resources')) : undefined
    const x = res instanceof PDFDict ? res.lookup(N('XObject')) : undefined
    return x instanceof PDFDict ? x : undefined
  }
  const layers = leaves.map(layersOf)
  /** Pages share one object for the same settings, so that they are written once. */
  const same = new Map<string, Marks | Watermark>()
  const shared = <T extends Marks | Watermark>(v: T): T => {
    const key = JSON.stringify(v)
    if (!same.has(key)) same.set(key, v)
    return same.get(key) as T
  }

  // Numbers follow the position, so they are only taken over if all of them come out as they are.
  const marks = layers.map((l) => l.flatMap((x) => x.found?.notes ?? []).find((n) => 'marks' in n))
  const seen = marks.map((m) => ({ marks: m?.marks }))
  const number = how === 'all' && marks.every((m, i) => !m || markTexts(seen, i).flat().filter((s) => s.trim()).join('\n') === m.texts.join('\n'))

  for (const [i, leaf] of leaves.entries()) {
    const trim = uncrop(leaf)
    if (trim) of(i).trim = trim
    const crop = visibleBox(leaf)
    /** What stays on the page above the layer looked at; null = everywhere. */
    const above: (Box | null)[] = []
    const gone = new Set<Layer>()
    for (const layer of layers[i]) {
      const notes = layer.found?.notes ?? []
      const from = layer.found && { x: layer.found.head.crop[0], y: layer.found.head.crop[1], w: layer.found.head.crop[2], h: layer.found.head.crop[3] }
      const place = (o: Obj) => transformBox(frameToPdf(o.frame, crop), o)
      const objects = notes.flatMap((n) => ('obj' in n ? [moved(n.obj, from!, crop)] : []))
      const mark = notes.find((n) => 'watermark' in n)
      if (mark) {
        let w: Watermark | null = mark.watermark
        if (w.image) {
          const m = xobjects(layer.form)?.lookup(N('M'))
          const asset = assetOf(xobjects(m), 'I')
          w = asset ? { ...w, image: { ...w.image, asset } } : null
        }
        if (w && how === 'all' && !above.length) {
          of(i).watermark = shared(w)
          gone.add(layer)
          continue
        }
      } else if (notes.some((n) => 'marks' in n)) {
        if (number) {
          of(i).marks = shared(marks[i]!.marks)
          gone.add(layer)
          continue
        }
      } else if (objects.length && !objects.some((o) => o.type === 'signature' || (o.type === 'text' && o.pagination))) {
        const covered = objects.some((o) => above.some((b) => !b || overlap(b, place(o))))
        const own = covered ? [] : objects.flatMap((o): Obj[] => {
          if (o.type !== 'image') return [{ ...o, id: uid() }]
          const asset = assetOf(xobjects(layer.form), `I${o.asset}`)
          return asset ? [{ ...o, id: uid(), asset }] : []
        })
        if (!covered && own.length === objects.length) {
          of(i).objects.unshift(...own)
          gone.add(layer)
          continue
        }
      }
      if (!layer.under) above.push(...(objects.length ? objects.map(place) : [null]))
    }
    if (gone.size) {
      const parts = new Set([...gone].flatMap((l) => l.parts))
      leaf.set(N('Contents'), ctx.obj((leaf.lookup(N('Contents')) as PDFArray).asArray().filter((p) => !parts.has(p))))
      const res = (leaf.lookup(N('Resources')) as PDFDict).clone(ctx)
      const forms = (res.lookup(N('XObject')) as PDFDict).clone(ctx)
      for (const l of gone) forms.delete(N(l.name))
      res.set(N('XObject'), forms)
      leaf.set(N('Resources'), res)
    }

    const annots = leaf.lookup(N('Annots'))
    if (!(annots instanceof PDFArray)) continue
    const list = annots.asArray()
    const answered = new Set(list.flatMap((a) => {
      const d = ctx.lookup(a)
      return d instanceof PDFDict ? ['IRT', 'Parent'].map((k) => d.get(N(k))).filter((r) => r instanceof PDFRef) : []
    }))
    const left = list.filter((a) => {
      const d = ctx.lookup(a)
      if (!(d instanceof PDFDict) || answered.has(a as PDFRef) || d.keys().some((k) => !WRITTEN.includes(k.decodeText()))) return true
      const ap = d.lookup(N('AP'))
      const found = readNotes(ap instanceof PDFDict ? ap.lookup(N('N')) : undefined)
      const note = found?.notes[0]
      if (!found || !note || !('obj' in note) || found.head.dict !== looks(d)) return true
      const [x, y, w, h] = found.head.crop
      const o = { ...moved(note.obj, { x, y, w, h }, crop), id: uid() }
      // Other programs change the text of a note without touching anything else.
      const text = d.lookup(N('Contents'))
      if (o.type === 'note') o.text = text instanceof PDFString || text instanceof PDFHexString ? text.decodeText() : ''
      of(i).objects.push(o)
      return false
    })
    if (left.length === list.length) continue
    if (left.length) leaf.set(N('Annots'), ctx.obj(left))
    else leaf.delete(N('Annots'))
  }
  if (!pages.size) return null
  return { bytes: await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }), pages }
}
