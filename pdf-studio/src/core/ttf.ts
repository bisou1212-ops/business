import { type Shape, shapes } from './outline'

/** Minimal TrueType reader: just the character map and widths needed to lay out and embed text. */
export class Ttf {
  readonly unitsPerEm: number
  readonly ascent: number
  readonly descent: number
  /** False when the font's licence flags forbid embedding. */
  readonly embeddable: boolean
  readonly shape: (gid: number) => Shape | null
  readonly bbox: [number, number, number, number]
  private cmap = new Map<number, number>()
  private hmtx: number
  private nHMetrics: number
  private view: DataView

  constructor(readonly bytes: Uint8Array, readonly name: string, readonly index = 0) {
    const v = (this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    const tables = new Map<string, number>()
    // A collection (.ttc) holds several fonts.
    const start = v.getUint32(0) === 0x74746366 ? v.getUint32(12 + index * 4) : 0
    for (let i = 0, n = v.getUint16(start + 4); i < n; i++) {
      const p = start + 12 + i * 16
      tables.set(String.fromCharCode(...bytes.subarray(p, p + 4)), v.getUint32(p + 8))
    }
    const at = (t: string) => {
      const o = tables.get(t)
      if (o === undefined) throw new Error(`Font ${name}: missing ${t}`)
      return o
    }
    // Only fonts with TrueType outlines: the writer embeds no others.
    this.shape = shapes(v, { glyf: at('glyf'), loca: at('loca'), head: at('head'), maxp: at('maxp') }).shape
    const os2 = tables.get('OS/2')
    this.embeddable = os2 === undefined || (v.getUint16(os2 + 8) & 0xf) !== 2
    const head = at('head')
    this.unitsPerEm = v.getUint16(head + 18)
    this.bbox = [36, 38, 40, 42].map((o) => v.getInt16(head + o)) as typeof this.bbox
    const hhea = at('hhea')
    this.ascent = v.getInt16(hhea + 4)
    this.descent = v.getInt16(hhea + 6)
    this.nHMetrics = v.getUint16(hhea + 34)
    this.hmtx = at('hmtx')
    this.readCmap(at('cmap'))
  }

  private readCmap(base: number) {
    const v = this.view
    const subtables: { offset: number; format: number }[] = []
    for (let i = 0, n = v.getUint16(base + 2); i < n; i++) {
      const offset = base + v.getUint32(base + 4 + i * 8 + 4)
      const platform = v.getUint16(base + 4 + i * 8)
      const format = v.getUint16(offset)
      if ((platform === 0 || platform === 3) && (format === 4 || format === 12)) subtables.push({ offset, format })
    }
    subtables.sort((a, b) => b.format - a.format)
    const t = subtables[0]
    if (!t) throw new Error(`Font ${this.name}: no usable cmap`)
    const o = t.offset
    const add = (cp: number, gid: number) => gid && this.cmap.set(cp, gid)
    if (t.format === 12) {
      for (let i = 0, n = v.getUint32(o + 12); i < n; i++) {
        const g = o + 16 + i * 12
        const start = v.getUint32(g)
        for (let cp = start, end = v.getUint32(g + 4), gid = v.getUint32(g + 8); cp <= end; cp++) add(cp, gid + cp - start)
      }
      return
    }
    const segX2 = v.getUint16(o + 6)
    for (let i = 0; i < segX2; i += 2) {
      const end = v.getUint16(o + 14 + i)
      const start = v.getUint16(o + 16 + segX2 + i)
      const delta = v.getUint16(o + 16 + segX2 * 2 + i)
      const rangePos = o + 16 + segX2 * 3 + i
      const range = v.getUint16(rangePos)
      for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
        const raw = range ? v.getUint16(rangePos + range + (cp - start) * 2) : cp
        add(cp, range && !raw ? 0 : (raw + delta) & 0xffff)
      }
    }
  }

  /** Glyph index, 0 when the font has no such character. */
  glyph(cp: number) {
    return this.cmap.get(cp) ?? 0
  }

  /** Advance width in 1/1000 em. */
  advance(gid: number) {
    return (this.view.getUint16(this.hmtx + Math.min(gid, this.nHMetrics - 1) * 4) * 1000) / this.unitsPerEm
  }
}
