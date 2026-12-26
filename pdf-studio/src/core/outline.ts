/** Size and amount of ink of a glyph, relative to the em. Enough to tell typefaces and weights apart. */
export interface Shape {
  box: [number, number, number, number]
  ink: number
}

/** Reads shapes from the tables of a TrueType font. */
export function shapes(v: DataView, t: { glyf: number; loca: number; head: number; maxp: number }) {
  const em = v.getUint16(t.head + 18)
  const long = v.getUint16(t.head + 50) === 1
  const count = v.getUint16(t.maxp + 4)
  const at = (i: number) => (long ? v.getUint32(t.loca + i * 4) : v.getUint16(t.loca + i * 2) * 2)
  const has = (gid: number) => gid > 0 && gid < count && at(gid + 1) > at(gid)

  /** Signed area of the control polygon, in font units. */
  const area = (gid: number, depth = 0): number => {
    if (!has(gid) || depth > 5) return 0
    let p = t.glyf + at(gid)
    const contours = v.getInt16(p)
    p += 10
    if (contours < 0) {
      let sum = 0
      for (let more = true; more; ) {
        const flags = v.getUint16(p)
        sum += area(v.getUint16(p + 2), depth + 1)
        p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 64 ? 4 : flags & 128 ? 8 : 0)
        more = !!(flags & 32)
      }
      return sum
    }
    const ends = Array.from({ length: contours }, (_, i) => v.getUint16(p + i * 2))
    p += contours * 2
    p += 2 + v.getUint16(p)
    const n = contours ? ends[contours - 1] + 1 : 0
    const flags: number[] = []
    while (flags.length < n) {
      const f = v.getUint8(p++)
      flags.push(f)
      if (f & 8) for (let r = v.getUint8(p++); r > 0; r--) flags.push(f)
    }
    const axis = (short: number, same: number) => {
      let c = 0
      return flags.slice(0, n).map((f) => {
        if (f & short) c += f & same ? v.getUint8(p++) : -v.getUint8(p++)
        else if (!(f & same)) {
          c += v.getInt16(p)
          p += 2
        }
        return c
      })
    }
    const x = axis(2, 16)
    const y = axis(4, 32)
    let sum = 0
    let start = 0
    for (const end of ends) {
      for (let i = start, j = end; i <= end; j = i++) sum += x[j] * y[i] - x[i] * y[j]
      start = end + 1
    }
    return sum / 2
  }

  const shape = (gid: number): Shape | null => {
    if (!has(gid)) return null
    const g = t.glyf + at(gid)
    try {
      return { box: [2, 4, 6, 8].map((o) => v.getInt16(g + o) / em) as Shape['box'], ink: Math.abs(area(gid)) / em / em }
    } catch {
      return null // cut off or damaged outline
    }
  }
  return { has, shape }
}
