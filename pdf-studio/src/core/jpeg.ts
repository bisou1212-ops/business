/** Baseline JPEG encoder. Grey pictures stay grey, which the browser's own encoder cannot do. */

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]
// Tables of the standard's annex K.
const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
]
const CHROMA = Array.from({ length: 64 }, (_, i) => [[17, 18, 24, 47], [18, 21, 26, 66], [24, 26, 56, 99], [47, 66, 99, 99]][i >> 3]?.[i & 7] ?? 99)

const COS = Float64Array.from({ length: 64 }, (_, i) => Math.cos((((i & 7) * 2 + 1) * (i >> 3) * Math.PI) / 16) * ((i >> 3 ? 1 : Math.SQRT1_2) / 2))

interface Code { bits: Uint8Array; values: number[]; code: Uint16Array; len: Uint8Array }

/** Best code lengths for how often each symbol occurs, none longer than 16 bits. */
function huffman(freq: Uint32Array): Code {
  const f = [...freq, 1] // The extra symbol keeps the code of all ones free.
  const size = new Uint8Array(257)
  const other = new Int16Array(257).fill(-1)
  for (;;) {
    let [a, b] = [-1, -1]
    for (let i = 0; i <= 256; i++) if (f[i] && (a < 0 || f[i] <= f[a])) a = i
    for (let i = 0; i <= 256; i++) if (f[i] && i !== a && (b < 0 || f[i] <= f[b])) b = i
    if (b < 0) break
    f[a] += f[b]
    f[b] = 0
    let k = a
    for (size[k]++; other[k] >= 0; size[k]++) k = other[k]
    other[k] = b
    for (k = b, size[k]++; other[k] >= 0; size[k]++) k = other[k]
  }
  const count = new Uint32Array(258)
  for (const s of size) if (s) count[s]++
  for (let i = 257; i > 16; i--)
    while (count[i]) {
      let j = i - 2
      while (!count[j]) j--
      count[i] -= 2
      count[i - 1]++
      count[j + 1] += 2
      count[j]--
    }
  let last = 16
  while (!count[last]) last--
  count[last]--
  const values = Array.from({ length: 256 }, (_, i) => i).filter((i) => size[i]).sort((x, y) => size[x] - size[y] || x - y)
  const out: Code = { bits: Uint8Array.from(count.subarray(1, 17)), values, code: new Uint16Array(256), len: new Uint8Array(256) }
  let [code, k] = [0, 0]
  for (let l = 1; l <= 16; l++, code <<= 1)
    for (let n = 0; n < count[l]; n++, k++) {
      out.code[values[k]] = code++
      out.len[values[k]] = l
    }
  return out
}

const category = (v: number) => 32 - Math.clz32(Math.abs(v))

/** `data`: one or three bytes per pixel. `quality`: 1 to 100, on the usual scale. */
export function encodeJpeg(data: Uint8Array, w: number, h: number, comps: 1 | 3, quality: number): Uint8Array {
  const k = quality < 50 ? 5000 / quality : 200 - quality * 2
  const tables = [LUMA, CHROMA].map((t) => t.map((q) => Math.min(255, Math.max(1, Math.floor((q * k + 50) / 100)))))
  // Colour at half the resolution, as is usual.
  const sub = comps === 3 && quality < 90 ? 2 : 1
  const mcu = 8 * sub
  const [mw, mh] = [Math.ceil(w / mcu), Math.ceil(h / mcu)]

  const plane = (pw: number, ph: number, at: (x: number, y: number) => number) => {
    const p = new Float32Array(pw * ph)
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) p[y * pw + x] = at(x, y) - 128
    return { p, pw, ph }
  }
  const [W, H] = [mw * mcu, mh * mcu]
  const src = (x: number, y: number) => ((y < h ? y : h - 1) * w + (x < w ? x : w - 1)) * comps
  const planes = [plane(W, H, comps === 1 ? (x, y) => data[src(x, y)] : (x, y) => {
    const i = src(x, y)
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  })]
  if (comps === 3)
    for (const [r, g, b] of [[-0.168736, -0.331264, 0.5], [0.5, -0.418688, -0.081312]])
      planes.push(plane(W / sub, H / sub, (x, y) => {
        let sum = 0
        for (let dy = 0; dy < sub; dy++)
          for (let dx = 0; dx < sub; dx++) {
            const i = src(x * sub + dx, y * sub + dy)
            sum += r * data[i] + g * data[i + 1] + b * data[i + 2]
          }
        return sum / (sub * sub) + 128
      }))

  // Transform and round, in the order in which blocks are written.
  const blocks = mw * mh * (comps === 1 ? 1 : sub * sub + 2)
  const coef = new Int16Array(blocks * 64)
  const kind = new Uint8Array(blocks)
  const tmp = new Float64Array(64)
  let n = 0
  const block = (c: number, bx: number, by: number) => {
    const { p, pw } = planes[c]
    const q = tables[c ? 1 : 0]
    for (let y = 0; y < 8; y++) {
      const row = (by * 8 + y) * pw + bx * 8
      for (let u = 0; u < 8; u++) {
        let s = 0
        for (let x = 0; x < 8; x++) s += p[row + x] * COS[u * 8 + x]
        tmp[y * 8 + u] = s
      }
    }
    kind[n] = c
    for (let i = 0; i < 64; i++) {
      const z = ZIGZAG[i]
      const [u, v] = [z & 7, z >> 3]
      let s = 0
      for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[v * 8 + y]
      coef[n * 64 + i] = Math.round(s / q[z])
    }
    n++
  }
  for (let my = 0; my < mh; my++)
    for (let mx = 0; mx < mw; mx++) {
      for (let y = 0; y < sub; y++) for (let x = 0; x < sub; x++) block(0, mx * sub + x, my * sub + y)
      if (comps === 3) {
        block(1, mx, my)
        block(2, mx, my)
      }
    }

  /** Calls back with each symbol and the bits that follow it. */
  const symbols = (emit: (table: number, symbol: number, value: number) => void) => {
    const dc = [0, 0, 0]
    for (let b = 0; b < n; b++) {
      const c = kind[b]
      const t = c ? 2 : 0
      const at = b * 64
      const diff = coef[at] - dc[c]
      dc[c] = coef[at]
      emit(t, category(diff), diff)
      let zeros = 0
      for (let i = 1; i < 64; i++) {
        const v = coef[at + i]
        if (!v) {
          zeros++
          continue
        }
        for (; zeros > 15; zeros -= 16) emit(t + 1, 0xf0, 0)
        emit(t + 1, (zeros << 4) | category(v), v)
        zeros = 0
      }
      if (zeros) emit(t + 1, 0, 0)
    }
  }
  const freq = Array.from({ length: 4 }, () => new Uint32Array(256))
  symbols((t, s) => freq[t][s]++)
  const codes = freq.slice(0, comps === 1 ? 2 : 4).map(huffman)

  let out = new Uint8Array(1024 + (w * h * comps) / 6)
  let len = 0
  const byte = (v: number) => {
    if (len === out.length) {
      const more = new Uint8Array(out.length * 2)
      more.set(out)
      out = more
    }
    out[len++] = v
  }
  const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body].forEach(byte)
  byte(0xff)
  byte(0xd8)
  segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])
  tables.slice(0, comps === 1 ? 1 : 2).forEach((t, i) => segment(0xdb, [i, ...ZIGZAG.map((z) => t[z])]))
  const ids = comps === 1 ? [1] : [1, 2, 3]
  segment(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, comps, ...ids.flatMap((id) => [id, id === 1 ? sub * 17 : 17, id === 1 ? 0 : 1])])
  codes.forEach((c, i) => segment(0xc4, [((i & 1) << 4) | (i >> 1), ...c.bits, ...c.values]))
  segment(0xda, [comps, ...ids.flatMap((id) => [id, id === 1 ? 0 : 17]), 0, 63, 0])
  let [acc, bits] = [0, 0]
  const put = (v: number, size: number) => {
    acc = (acc << size) | v
    for (bits += size; bits >= 8; bits -= 8) {
      const b = (acc >> (bits - 8)) & 255
      byte(b)
      if (b === 255) byte(0)
    }
    acc &= (1 << bits) - 1
  }
  symbols((t, s, v) => {
    put(codes[t].code[s], codes[t].len[s])
    const size = s & 15
    if (size) put(v < 0 ? v + (1 << size) - 1 : v, size)
  })
  if (bits) put((1 << (8 - bits)) - 1, 8 - bits)
  byte(0xff)
  byte(0xd9)
  return out.slice(0, len)
}

export interface JpegInfo { w: number; h: number; comps: number; /** The file says what its colours are, against the usual. */ odd: boolean }

export function jpegInfo(b: Uint8Array): JpegInfo | null {
  let odd = false
  for (let p = 2; p + 9 < b.length && b[p] === 0xff; ) {
    const m = b[p + 1]
    if (m === 0xff) {
      p++
      continue
    }
    const len = (b[p + 2] << 8) | b[p + 3]
    if (m === 0xee && len >= 14 && String.fromCharCode(...b.subarray(p + 4, p + 9)) === 'Adobe') odd = b[p + 15] !== 1
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[p + 5] << 8) | b[p + 6], w: (b[p + 7] << 8) | b[p + 8], comps: b[p + 9], odd: (odd && b[p + 9] === 3) || b[p + 4] !== 8 }
    if (m === 0xda) return null
    p += 2 + len
  }
  return null
}

/** Without notes on orientation and colour profile: a PDF ignores them, but a browser would act on them. */
export function plainJpeg(b: Uint8Array): Uint8Array {
  const keep = [b.subarray(0, 2)]
  let p = 2
  while (p + 4 < b.length && b[p] === 0xff && b[p + 1] !== 0xda) {
    const end = p + 2 + ((b[p + 2] << 8) | b[p + 3])
    const m = b[p + 1]
    if (m === 0xff) {
      p++
      continue
    }
    if (!((m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe)) keep.push(b.subarray(p, end))
    p = end
  }
  keep.push(b.subarray(p))
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0))
  let at = 0
  for (const k of keep) {
    out.set(k, at)
    at += k.length
  }
  return out
}
