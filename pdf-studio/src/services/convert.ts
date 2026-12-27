import { type OfficeOptions, type OfficeResult, toOffice } from '../core/convert'
import type { Image } from '../core/convert/office'
import type { Box } from '../core/geometry'
import { loadFonts } from './fonts'
import { openPdf } from './pdfjs'

const DPI = 200
const MAX_PIXELS = 16e6

const encode = async (c: HTMLCanvasElement, type: string) => {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.9))
  if (!blob) throw new Error('picture')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Draws parts of the pages of a PDF as pictures. */
async function open(file: Uint8Array) {
  const pdf = await openPdf(file)
  const canvas = document.createElement('canvas')
  return {
    async picture(index: number, box: Box): Promise<Image> {
      const page = await pdf.getPage(index + 1)
      const scale = Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / Math.max(1, box.w * box.h)))
      canvas.width = Math.max(1, Math.round(box.w * scale))
      canvas.height = Math.max(1, Math.round(box.h * scale))
      const viewport = page.getViewport({ scale: scale / page.userUnit, offsetX: -box.x * scale, offsetY: -box.y * scale })
      await page.render({ canvas, viewport }).promise
      // Drawings stay sharp and small as PNG, photos do not.
      const [png, jpg] = [await encode(canvas, 'image/png'), await encode(canvas, 'image/jpeg')]
      return png.length < jpg.length * 1.5 ? { bytes: png, ext: 'png' } : { bytes: jpg, ext: 'jpg' }
    },
    close() {
      canvas.width = canvas.height = 0
      void pdf.loadingTask.destroy()
    },
  }
}

/** null when aborted. `file` is what saving the pages would produce. */
export async function convert(file: Uint8Array, options: OfficeOptions, sheetName: (page: number) => string, signal: AbortSignal, progress: (percent: number) => void): Promise<OfficeResult | null> {
  const stopped = new Error('stopped')
  try {
    return await toOffice({
      ...options, file, sheetName, open, fonts: await loadFonts(),
      async step(done) {
        progress(Math.round(done * 100))
        await new Promise((r) => setTimeout(r))
        if (signal.aborted) throw stopped
      },
    })
  } catch (e) {
    if (e === stopped) return null
    throw e
  }
}
