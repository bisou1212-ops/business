import type { Asset } from '../core/types'

/** EXIF orientation of a JPEG; 1 = upright. PDF ignores this tag, so rotated photos need redrawing. */
export function jpegOrientation(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let p = 2
  while (p + 4 < b.length && b[p] === 0xff && b[p + 1] !== 0xda) {
    const len = v.getUint16(p + 2)
    if (b[p + 1] === 0xe1 && p + 18 < b.length && v.getUint32(p + 4) === 0x45786966) {
      const tiff = p + 10
      const le = v.getUint16(tiff) === 0x4949
      const ifd = tiff + v.getUint32(tiff + 4, le)
      if (ifd + 2 > b.length) return 1
      for (let i = 0, n = v.getUint16(ifd, le); i < n; i++) {
        const e = ifd + 2 + i * 12
        if (e + 10 > b.length) return 1
        if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le)
      }
    }
    p += 2 + len
  }
  return 1
}

/** PNG and upright JPEG go in unchanged; every other format is converted to PNG or JPEG. */
export async function importImage(bytes: Uint8Array): Promise<Asset> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]))
  const { width, height } = bitmap
  const png = bytes[0] === 0x89 && bytes[1] === 0x50
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  if (png || (jpeg && jpegOrientation(bytes) === 1)) {
    bitmap.close()
    return { bytes, mime: png ? 'image/png' : 'image/jpeg', width, height }
  }
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  const mime = jpeg ? 'image/jpeg' : 'image/png'
  const blob = await canvas.convertToBlob({ type: mime, quality: 0.92 })
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width, height }
}
