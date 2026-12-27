import { compare, type Comparison, type Raster, rasterScale, readSide, type Side } from '../core/compare'
import { loadFonts } from './fonts'
import { openPdf, type PDFDocumentProxy } from './pdfjs'

export interface Compared extends Comparison {
  sides: [Side, Side]
  pdfs: [PDFDocumentProxy, PDFDocumentProxy]
  close(): void
}

/** Compares two files, neither of them protected. null when aborted. */
export async function compareFiles(files: [Uint8Array, Uint8Array], signal: AbortSignal, progress: (percent: number) => void): Promise<Compared | null> {
  const stopped = new Error('stopped')
  let last = 0
  const step = (from: number, to: number) => async (done: number) => {
    progress(Math.round((from + (to - from) * done) * 100))
    // Often enough for the window to stay alive.
    if (performance.now() - last > 30) {
      await new Promise((r) => setTimeout(r))
      last = performance.now()
    }
    if (signal.aborted) throw stopped
  }
  const open: PDFDocumentProxy[] = []
  const close = () => open.forEach((f) => void f.loadingTask.destroy())
  const canvas = document.createElement('canvas')
  try {
    const fonts = await loadFonts()
    const sides: [Side, Side] = [await readSide(files[0], fonts, step(0, 0.2)), await readSide(files[1], fonts, step(0.2, 0.4))]
    for (const s of sides) open.push(await openPdf(s.bytes))
    const draw = async (side: 0 | 1, index: number): Promise<Raster | null> => {
      if (signal.aborted) throw stopped
      try {
        const page = await open[side].getPage(index + 1)
        const base = page.getViewport({ scale: 1 / page.userUnit })
        const scale = rasterScale(base.width, base.height)
        const viewport = page.getViewport({ scale: scale / page.userUnit })
        const [w, h] = [Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height))]
        Object.assign(canvas, { width: w, height: h })
        const context = canvas.getContext('2d', { willReadFrequently: true })!
        await page.render({ canvas: null, canvasContext: context, viewport, annotationMode: 0 }).promise
        return { w, h, scale, data: context.getImageData(0, 0, w, h).data }
      } catch (e) {
        console.warn(e)
        return null
      }
    }
    const result = await compare({ sides, draw, step: step(0.4, 1) })
    return { ...result, sides, pdfs: [open[0], open[1]], close }
  } catch (e) {
    close()
    if (e === stopped) return null
    throw e
  } finally {
    canvas.width = canvas.height = 0
  }
}
