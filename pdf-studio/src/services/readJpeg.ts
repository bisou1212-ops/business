import { jpegInfo, plainJpeg } from '../core/jpeg'
import type { Pixels } from '../core/shrink'

export async function readJpeg(b: Uint8Array): Promise<Pixels | null> {
  const bitmap = await createImageBitmap(new Blob([plainJpeg(b) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' })
  const { width: w, height: h } = bitmap
  const g = new OffscreenCanvas(w, h).getContext('2d')!
  g.drawImage(bitmap, 0, 0)
  bitmap.close()
  const rgba = g.getImageData(0, 0, w, h).data
  const comps = jpegInfo(b)?.comps === 1 ? 1 : 3
  const data = new Uint8Array(w * h * comps)
  for (let i = 0, k = 0; i < rgba.length; i += 4) for (let c = 0; c < comps; c++) data[k++] = rgba[i + c]
  return { data, w, h, comps }
}
