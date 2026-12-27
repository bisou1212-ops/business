export type PictureKind = 'png' | 'jpg'
export interface PictureSettings {
  kind: PictureKind
  dpi: number
  /** Of a JPEG, 0 to 1. */
  quality: number
  /** All pages below each other. */
  joined: boolean
}
export const DPIS = [96, 150, 200, 300, 600]

/** What browsers draw reliably and other programs still open. */
export const MAX_SIDE = 30000
export const MAX_PIXELS = 140e6

export interface PictureSize { w: number; h: number; dpi: number }
/** Pixels of a page given in points. Huge pages get a lower resolution. */
export function pictureSize(w: number, h: number, dpi: number): PictureSize {
  const k = Math.min(dpi / 72, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)))
  const real = k * 72 < dpi ? Math.max(1, Math.floor(k * 72)) : dpi
  return { w: Math.max(1, Math.round((w * real) / 72)), h: Math.max(1, Math.round((h * real) / 72)), dpi: real }
}

/** Which pages go into one long picture; a new one starts where the next page would make it too large. */
export function strips(pages: { w: number; h: number }[]): number[][] {
  const out: number[][] = []
  let [w, h] = [0, 0]
  for (const [i, p] of pages.entries()) {
    const [nw, nh] = [Math.max(w, p.w), h + p.h]
    if (out.length && nh <= MAX_SIDE && nw * nh <= MAX_PIXELS) {
      out[out.length - 1].push(i)
      ;[w, h] = [nw, nh]
    } else {
      out.push([i])
      ;[w, h] = [p.w, p.h]
    }
  }
  return out
}

/** Names that sort in the order of the pages. `pages`: numbers from 1. */
export function pictureNames(stem: string, pages: number[], kind: PictureKind): string[] {
  const width = String(Math.max(...pages)).length
  return pages.map((n) => `${stem}_${String(n).padStart(width, '0')}.${kind}`)
}

/** Writes the resolution into the file, so that it prints and goes into documents at its real size. */
export function withDpi(b: Uint8Array, dpi: number): Uint8Array {
  if (b[0] === 0xff && b[1] === 0xd8) {
    // SOI, then the JFIF header canvases write.
    if (b[2] !== 0xff || b[3] !== 0xe0 || String.fromCharCode(...b.subarray(6, 10)) !== 'JFIF') return b
    const out = b.slice()
    out.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 13)
    return out
  }
  // PNG: signature (8), IHDR (25). A canvas may have written its own pHYs already.
  if (b[0] !== 0x89 || String.fromCharCode(...b.subarray(37, 41)) === 'pHYs') return b
  const chunk = new Uint8Array(21)
  const view = new DataView(chunk.buffer)
  const perMetre = Math.round(dpi / 0.0254)
  view.setUint32(0, 9)
  chunk.set([0x70, 0x48, 0x59, 0x73], 4)
  view.setUint32(8, perMetre)
  view.setUint32(12, perMetre)
  chunk[16] = 1
  view.setUint32(17, crc32(chunk.subarray(4, 17)))
  const out = new Uint8Array(b.length + 21)
  out.set(b.subarray(0, 33))
  out.set(chunk, 33)
  out.set(b.subarray(33), 54)
  return out
}
function crc32(b: Uint8Array): number {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return ~c >>> 0
}
