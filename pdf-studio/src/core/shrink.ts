import { unzlibSync, zlibSync } from 'fflate'
import { decodePDFRawStream, PDFArray, type PDFContext, PDFDict, PDFDocument, PDFName, PDFNumber, type PDFObject, PDFRawStream, PDFRef, PDFStream } from 'pdf-lib'
import { type Matrix, mul } from './geometry'
import { encodeJpeg, jpegInfo } from './jpeg'
import { parseOps } from './lexer'
import { contentBytes } from './pageText'
import { collectGarbage } from './pageTree'

/** Makes a finished file smaller. Text, lines and fonts keep their quality; only pictures may lose detail. */
export type ShrinkLevel = 'lossless' | 'print' | 'normal' | 'small'
const PICTURES: Record<ShrinkLevel, { dpi: number; quality: number } | null> = {
  lossless: null,
  print: { dpi: 220, quality: 85 },
  normal: { dpi: 150, quality: 75 },
  small: { dpi: 100, quality: 60 },
}
export const shrinkDpi = (l: ShrinkLevel) => PICTURES[l]?.dpi ?? 0

export interface Pixels { data: Uint8Array; w: number; h: number; comps: 1 | 3 }
export interface ShrinkResult {
  bytes: Uint8Array
  /** Pictures in the file, those made smaller, and those of a kind that is left alone. */
  pictures: number
  changed: number
  skipped: number
}

const N = (s: string) => PDFName.of(s)
const dictOf = (o: PDFObject | undefined) => (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null)
const num = (d: PDFDict, key: string) => {
  const v = d.lookup(N(key))
  return v instanceof PDFNumber ? v.asNumber() : NaN
}
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : '')
const sub = (d: PDFDict | null | undefined, key: string) => dictOf(d?.lookup(N(key)))
const isPicture = (o: PDFObject | undefined): o is PDFRawStream => o instanceof PDFRawStream && nameOf(o.dict.lookup(N('Subtype'))) === 'Image'

const listOf = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((_, i) => o.lookup(i)) : o ? [o] : [])
const LONG: Record<string, string> = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode', DCT: 'DCTDecode' }
const filters = (d: PDFDict) => listOf(d.lookup(N('Filter'))).map((f) => LONG[nameOf(f)] ?? nameOf(f))
const parms = (d: PDFDict) => listOf(d.lookup(N('DecodeParms')) ?? d.lookup(N('DP'))).map(dictOf)
const PLAIN = ['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']

// ---------------------------------------------------------------- where pictures are shown

/** Largest size in points at which each picture appears on a page. */
function shownSizes(doc: PDFDocument): Map<PDFRef, [number, number]> {
  const ctx = doc.context
  const sizes = new Map<PDFRef, [number, number]>()
  let work = 0
  const run = (bytes: Uint8Array, resources: PDFDict | null, start: Matrix, depth: number) => {
    let m = start
    const stack: Matrix[] = []
    const objects = sub(resources, 'XObject')
    for (const { op, args } of parseOps(bytes)) {
      if (op === 'q') stack.push(m)
      else if (op === 'Q') m = stack.pop() ?? m
      else if (op === 'cm' && args.length >= 6) m = mul(m, args.slice(-6).map((a) => (a.t === 'num' ? a.v : 0)) as Matrix)
      else if (op === 'Do' && args[0]?.t === 'name' && objects) {
        const ref = objects.get(N(args[0].v))
        const x = ctx.lookup(ref)
        if (isPicture(x) && ref instanceof PDFRef) {
          const [w, h] = sizes.get(ref) ?? [0, 0]
          sizes.set(ref, [Math.max(w, Math.hypot(m[0], m[1])), Math.max(h, Math.hypot(m[2], m[3]))])
        } else if (x instanceof PDFRawStream && depth < 12 && work++ < 50000) {
          const inner = listOf(x.dict.lookup(N('Matrix'))).map((v) => (v instanceof PDFNumber ? v.asNumber() : 0))
          run(decodePDFRawStream(x).decode(), sub(x.dict, 'Resources') ?? resources, inner.length === 6 ? mul(m, inner as Matrix) : m, depth + 1)
        }
      }
    }
  }
  for (const p of doc.getPages()) {
    const unit = num(p.node, 'UserUnit') || 1
    run(contentBytes(ctx, p.node), dictOf(p.node.Resources()), [unit, 0, 0, unit, 0, 0], 0)
  }
  // Used in some other way too, at a size that is not looked into.
  for (const ref of elsewhere(ctx)) sizes.delete(ref)
  return sizes
}

/** Pictures in patterns, glyphs, soft masks and annotations. */
export function elsewhere(ctx: PDFContext): Set<PDFRef> {
  const found = new Set<PDFRef>()
  const seen = new Set<PDFObject>()
  const under = (o: PDFObject | undefined) => {
    const x = o instanceof PDFRef ? ctx.lookup(o) : o
    if (o instanceof PDFRef && isPicture(x)) return void found.add(o)
    const d = dictOf(x)
    if (!d || seen.has(d)) return
    seen.add(d)
    for (const key of ['N', 'R', 'D', 'G', 'CharProcs']) under(d.get(N(key)))
    const objects = sub(sub(d, 'Resources'), 'XObject')
    if (objects) for (const v of objects.values()) under(v)
    // States of an appearance, or glyphs, by name.
    if (!(x instanceof PDFStream)) for (const v of d.values()) if (ctx.lookup(v) instanceof PDFStream) under(v)
  }
  for (const [, o] of ctx.enumerateIndirectObjects()) {
    const visit = (d: PDFDict | null, depth: number) => {
      if (!d) return
      if (d.has(N('PatternType')) || nameOf(d.lookup(N('Subtype'))) === 'Type3') under(d === dictOf(o) ? o : d)
      if (d.has(N('AP'))) under(d.get(N('AP')))
      if (sub(d, 'SMask') && !isPicture(d.lookup(N('SMask')))) under(d.get(N('SMask')))
      if (depth < 5) for (const v of d.values()) if (v instanceof PDFDict) visit(v, depth + 1)
    }
    visit(dictOf(o), 0)
    if (o instanceof PDFArray) for (const v of o.asArray()) if (v instanceof PDFDict) visit(v, 1)
  }
  return found
}

// ---------------------------------------------------------------- pixels

function unpredict(b: Uint8Array, p: PDFDict | null, w: number, comps: number): Uint8Array | null {
  const kind = p && p.has(N('Predictor')) ? num(p, 'Predictor') : 1
  if (kind === 1) return b
  const columns = p!.has(N('Columns')) ? num(p!, 'Columns') : 1
  if (columns !== w || (p!.has(N('Colors')) ? num(p!, 'Colors') : 1) !== comps || (p!.has(N('BitsPerComponent')) && num(p!, 'BitsPerComponent') !== 8)) return null
  const row = w * comps
  if (kind === 2) {
    const out = b.slice()
    for (let i = 0; i < out.length; i++) if (i % row >= comps) out[i] += out[i - comps]
    return out
  }
  if (kind < 10) return null
  const rows = Math.floor((b.length + row) / (row + 1))
  const out = new Uint8Array(rows * row)
  for (let y = 0; y < rows; y++) {
    const type = b[y * (row + 1)]
    const [from, to] = [y * (row + 1) + 1, y * row]
    for (let x = 0; x < row; x++) {
      const left = x >= comps ? out[to + x - comps] : 0
      const up = y ? out[to + x - row] : 0
      const corner = y && x >= comps ? out[to + x - row - comps] : 0
      let add = 0
      if (type === 1) add = left
      else if (type === 2) add = up
      else if (type === 3) add = (left + up) >> 1
      else if (type === 4) {
        const q = left + up - corner
        const [a, c, d] = [Math.abs(q - left), Math.abs(q - up), Math.abs(q - corner)]
        add = a <= c && a <= d ? left : c <= d ? up : corner
      }
      out[to + x] = b[from + x] + add
    }
  }
  return out
}

interface Space { comps: 1 | 3; /** Colours by number. */ palette?: Uint8Array; base: PDFObject }
export function spaceOf(ctx: PDFContext, raw: PDFObject | undefined): Space | null {
  const o = ctx.lookup(raw)
  if (!raw || !o) return null
  const name = nameOf(o)
  if (name === 'DeviceGray' || name === 'G') return { comps: 1, base: raw }
  if (name === 'DeviceRGB' || name === 'RGB') return { comps: 3, base: raw }
  if (!(o instanceof PDFArray)) return null
  const kind = nameOf(o.lookup(0))
  if (kind === 'CalGray') return { comps: 1, base: raw }
  if (kind === 'CalRGB') return { comps: 3, base: raw }
  if (kind === 'ICCBased') {
    const n = num(dictOf(o.lookup(1)) ?? ctx.obj({}), 'N')
    return n === 1 || n === 3 ? { comps: n, base: raw } : null
  }
  if (kind === 'Indexed' || kind === 'I') {
    const base = spaceOf(ctx, o.get(1))
    const table = o.lookup(3)
    if (!base || base.palette) return null
    const palette = table instanceof PDFRawStream ? decodePDFRawStream(table).decode() : (table as { asBytes?: () => Uint8Array }).asBytes?.()
    return palette ? { ...base, palette } : null
  }
  return null
}

/** The picture as bytes per pixel, or null for kinds that are left as they are. */
export async function pixels(s: PDFRawStream, space: Space, readJpeg: (b: Uint8Array) => Promise<Pixels | null>): Promise<Pixels | null> {
  const d = s.dict
  const [w, h] = [num(d, 'Width'), num(d, 'Height')]
  const list = filters(d)
  const p = parms(d)
  if (list.at(-1) === 'DCTDecode') {
    if (space.palette || p.at(-1)?.has(N('ColorTransform'))) return null
    let b = s.contents
    if (list.length > 1) {
      if (list.length > 2 || list[0] !== 'FlateDecode') return null
      b = unzlibSync(b)
    }
    const info = jpegInfo(b)
    if (!info || info.odd || info.comps !== space.comps) return null
    const out = await readJpeg(b)
    return out && out.comps === space.comps ? out : null
  }
  if (num(d, 'BitsPerComponent') !== 8 || list.some((f) => !PLAIN.includes(f)) || p.slice(0, -1).some((x) => x?.has(N('Predictor')))) return null
  const n = space.palette ? 1 : space.comps
  const data = unpredict(decodePDFRawStream(s).decode(), p.at(-1) ?? null, w, n)
  if (!data || data.length < w * h * n) return null
  if (!space.palette) return { data, w, h, comps: space.comps }
  const out = new Uint8Array(w * h * space.comps)
  for (let i = 0; i < w * h; i++) for (let c = 0; c < space.comps; c++) out[i * space.comps + c] = space.palette[data[i] * space.comps + c] ?? 0
  return { data: out, w, h, comps: space.comps }
}

/** Every new pixel is the average of the area it covers. */
export function scaleDown({ data, w, h, comps }: Pixels, nw: number, nh: number): Pixels {
  const spans = (from: number, to: number) => Array.from({ length: to }, (_, i) => {
    const [a, b] = [(i * from) / to, ((i + 1) * from) / to]
    const first = Math.floor(a)
    const parts: number[] = []
    for (let k = first; k < Math.min(from, Math.ceil(b - 1e-9)); k++) parts.push((Math.min(b, k + 1) - Math.max(a, k)) / (b - a))
    return { first, parts }
  })
  const across = spans(w, nw)
  const mid = new Float32Array(nw * h * comps)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < nw; x++) {
      const { first, parts } = across[x]
      for (let c = 0; c < comps; c++) {
        let s = 0
        for (let k = 0; k < parts.length; k++) s += data[(y * w + first + k) * comps + c] * parts[k]
        mid[(y * nw + x) * comps + c] = s
      }
    }
  const row = nw * comps
  const out = new Uint8Array(row * nh)
  spans(h, nh).forEach(({ first, parts }, y) => {
    for (let i = 0; i < row; i++) {
      let s = 0
      for (let k = 0; k < parts.length; k++) s += mid[(first + k) * row + i] * parts[k]
      out[y * row + i] = Math.round(s)
    }
  })
  return { data: out, w: nw, h: nh, comps }
}

// ---------------------------------------------------------------- the file

export interface ShrinkInput {
  level: ShrinkLevel
  /** Called with files of one or three colours. */
  readJpeg: (b: Uint8Array) => Promise<Pixels | null>
  progress?: (done: number, all: number) => void
}

export async function shrinkPdf(file: Uint8Array, { level, readJpeg, progress }: ShrinkInput): Promise<ShrinkResult> {
  const doc = await PDFDocument.load(file, { updateMetadata: false })
  const ctx = doc.context
  // Previews and private data of the programs the file was made with.
  for (const p of doc.getPages()) p.node.delete(N('Thumb'))
  for (const [, o] of ctx.enumerateIndirectObjects()) dictOf(o)?.delete(N('PieceInfo'))
  collectGarbage(ctx)

  const out = { pictures: 0, changed: 0, skipped: 0 }
  const settings = PICTURES[level]
  const objects = ctx.enumerateIndirectObjects()
  // A mask is part of the picture it belongs to.
  const masks = new Set<PDFObject>()
  for (const [, o] of objects) if (isPicture(o)) for (const k of ['SMask', 'Mask']) masks.add(o.dict.get(N(k))!)
  const pictures = objects.filter(([ref, o]) => isPicture(o) && !masks.has(ref)) as [PDFRef, PDFRawStream][]
  const streams = objects.filter(([, o]) => o instanceof PDFRawStream)
  out.pictures = pictures.length
  const total = streams.length + pictures.length * 10
  let done = 0
  const step = (n: number) => progress?.((done += n), total)

  if (settings) {
    const sizes = shownSizes(doc)
    const maskSizes = new Map<PDFRef, [number, number]>()
    for (const [ref, s] of pictures) {
      const size = sizes.get(ref)
      const mask = s.dict.get(N('SMask'))
      if (mask instanceof PDFRef) {
        const [w, h] = maskSizes.get(mask) ?? [0, 0]
        maskSizes.set(mask, size ? [Math.max(w, size[0]), Math.max(h, size[1])] : [Infinity, Infinity])
      }
    }
    const pick = async (ref: PDFRef, s: PDFRawStream, size: [number, number] | undefined, mask: boolean): Promise<'changed' | 'kept' | 'skipped'> => {
      const d = s.dict
      const [w, h] = [num(d, 'Width'), num(d, 'Height')]
      // Black-and-white scans have formats of their own that are hard to beat.
      if (s.contents.length < 4096 || num(d, 'BitsPerComponent') === 1 || String(d.lookup(N('ImageMask'))) === 'true') return 'kept'
      if (!size || !(w * h > 0) || w * h > 120e6) return 'skipped'
      const space = spaceOf(ctx, d.get(N('ColorSpace')))
      const decode = listOf(d.lookup(N('Decode'))).map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN))
      if (!space || decode.some((v, i) => v !== (i % 2 ? (space.palette ? 255 : 1) : 0)) || d.lookup(N('Mask')) instanceof PDFArray || d.has(N('Matte'))) return 'skipped'
      const dpi = Math.min(w / size[0], h / size[1]) * 72
      const k = dpi > settings.dpi * 1.2 ? settings.dpi / dpi : 1
      const lossy = filters(d).at(-1) === 'DCTDecode'
      if (mask && k === 1) return 'kept'
      const full = await pixels(s, space, readJpeg)
      if (!full) return 'skipped'
      const px = k < 1 ? scaleDown(full, Math.max(1, Math.round(full.w * k)), Math.max(1, Math.round(full.h * k))) : full
      const options: [string, Uint8Array][] = []
      if (!mask) options.push(['DCTDecode', encodeJpeg(px.data, px.w, px.h, px.comps, settings.quality)])
      if (k < 1 && (mask || !lossy)) options.push(['FlateDecode', zlibSync(px.data, { level: 9 })])
      options.sort((a, b) => a[1].length - b[1].length)
      const [filter, data] = options[0]
      // Encoding anew costs quality, so it has to be worth it. Sharp graphics suffer most.
      if (data.length > s.contents.length * (k < 1 ? 0.9 : lossy ? 0.75 : 0.5)) return 'kept'
      const dict = d.clone(ctx)
      for (const key of ['DecodeParms', 'DP', 'F', 'Decode', 'Length']) dict.delete(N(key))
      dict.set(N('Width'), PDFNumber.of(px.w))
      dict.set(N('Height'), PDFNumber.of(px.h))
      dict.set(N('BitsPerComponent'), PDFNumber.of(8))
      dict.set(N('ColorSpace'), space.base)
      dict.set(N('Filter'), N(filter))
      ctx.assign(ref, PDFRawStream.of(dict, data))
      return 'changed'
    }
    const safely = async (...a: Parameters<typeof pick>) => {
      try {
        return await pick(...a)
      } catch (e) {
        // Damaged or unusual: stays as it is.
        console.warn(e)
        return 'skipped'
      }
    }
    for (const [ref, s] of pictures) {
      const r = await safely(ref, s, sizes.get(ref), false)
      if (r !== 'kept') out[r]++
      step(10)
    }
    for (const [ref, size] of maskSizes) {
      const s = ctx.lookup(ref)
      if (isPicture(s) && Number.isFinite(size[0])) await safely(ref, s, size, true)
    }
  } else step(pictures.length * 10)

  for (const [ref] of streams) {
    const s = ctx.lookup(ref)
    if (s instanceof PDFRawStream) {
      const t = tighter(ctx, s)
      if (t) ctx.assign(ref, t)
    }
    step(1)
  }
  merge(ctx)
  collectGarbage(ctx)
  const bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false })
  return { bytes, ...out }
}

/** The same content in fewer bytes, or null. */
function tighter(ctx: PDFContext, s: PDFRawStream): PDFRawStream | null {
  // XMP is meant to be readable without a PDF program.
  if (nameOf(s.dict.lookup(N('Type'))) === 'Metadata' || s.dict.has(N('F'))) return null
  const list = filters(s.dict)
  const p = parms(s.dict)
  try {
    let plain: Uint8Array
    let keep: PDFDict | null = null
    if (list.length === 1 && list[0] === 'FlateDecode') {
      // Only the outer layer; how rows were prepared stays the same.
      plain = unzlibSync(s.contents)
      keep = p[0] ?? null
    } else if (list.every((f) => PLAIN.includes(f)) && !p.some((x) => x?.has(N('Predictor')))) plain = decodePDFRawStream(s).decode()
    else return null
    const data = zlibSync(plain, { level: 9 })
    if (data.length + 24 >= s.contents.length) return null
    const back = unzlibSync(data)
    if (back.length !== plain.length) return null
    const dict = s.dict.clone(ctx)
    for (const key of ['DecodeParms', 'DP', 'Length']) dict.delete(N(key))
    dict.set(N('Filter'), N('FlateDecode'))
    if (keep) dict.set(N('DecodeParms'), keep)
    return PDFRawStream.of(dict, data)
  } catch {
    return null
  }
}

const hash = (b: Uint8Array) => {
  let [x, y] = [0x811c9dc5, 5381]
  for (let i = 0; i < b.length; i++) {
    x = Math.imul(x ^ b[i], 0x01000193)
    y = (Math.imul(y, 33) + b[i]) | 0
  }
  return `${b.length}.${x >>> 0}.${y >>> 0}`
}
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

/** Pictures and fonts that are in the file several times, as after joining files, are kept once. */
function merge(ctx: PDFContext) {
  const hashes = new Map<PDFObject, string>()
  // Streams first, then what refers to them: descriptors, fonts.
  for (let round = 0; round < 5; round++) {
    const first = new Map<string, [PDFRef, PDFObject]>()
    const same = new Map<PDFRef, PDFRef>()
    for (const [ref, o] of ctx.enumerateIndirectObjects()) {
      const d = dictOf(o)
      const type = nameOf(d?.lookup(N('Type')))
      let key: string
      if (o instanceof PDFRawStream) {
        if (type === 'Metadata' || type === 'EmbeddedFile') continue
        let h = hashes.get(o)
        if (!h) hashes.set(o, (h = hash(o.contents)))
        key = `${h} ${entries(o.dict)}`
      } else if (o instanceof PDFDict && ['Font', 'FontDescriptor', 'Encoding', 'ExtGState'].includes(type)) key = entries(o)
      else if (o instanceof PDFArray && ['ICCBased', 'Indexed'].includes(nameOf(o.lookup(0)))) key = String(o)
      else continue
      const had = first.get(key)
      if (!had) first.set(key, [ref, o])
      else if (!(o instanceof PDFRawStream) || equal(o.contents, (had[1] as PDFRawStream).contents)) same.set(ref, had[0])
    }
    if (!same.size) return
    const point = (o: PDFObject) => {
      if (o instanceof PDFDict) {
        for (const [k, v] of o.entries()) if (v instanceof PDFRef) same.has(v) && o.set(k, same.get(v)!)
        else point(v)
      } else if (o instanceof PDFArray) o.asArray().forEach((v, i) => (v instanceof PDFRef ? same.has(v) && o.set(i, same.get(v)!) : point(v)))
      else if (o instanceof PDFStream) point(o.dict)
    }
    for (const ref of same.keys()) ctx.delete(ref)
    for (const [, o] of ctx.enumerateIndirectObjects()) point(o)
  }
}
const entries = (d: PDFDict) => d.entries().filter(([k]) => k !== N('Length')).map(([k, v]) => `${k} ${v}`).sort().join('\n')
