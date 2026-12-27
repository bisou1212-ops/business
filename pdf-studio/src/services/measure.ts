import { OPS } from 'pdfjs-dist'
import { inkMargins, type Margins } from '../core/trim'
import { openPreview } from './pdfjs'

const LONG = 1100
const IMAGES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject])
/** The free space around the content of each page, as displayed and in points; null for empty pages. */
export async function measurePages(file: Uint8Array, signal: AbortSignal, progress: (done: number) => void): Promise<(Margins | null)[]> {
  const pdf = await openPreview(file)
  const canvas = document.createElement('canvas')
  try {
    const out: (Margins | null)[] = []
    for (let i = 0; i < pdf.numPages && !signal.aborted; i++) {
      const p = await pdf.getPage(i + 1)
      const base = p.getViewport({ scale: 1 / p.userUnit })
      const scale = Math.min(LONG / Math.max(base.width, base.height), 4)
      const viewport = p.getViewport({ scale: scale / p.userUnit })
      const [w, h] = [Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height))]
      Object.assign(canvas, { width: w, height: h })
      const g = canvas.getContext('2d', { willReadFrequently: true })!
      await p.render({ canvas: null, canvasContext: g, viewport }).promise
      const { items } = await p.getTextContent()
      const { fnArray, argsArray } = await p.getOperatorList()
      // Hardly anything but a picture; text may have been recognised on it.
      const unseen = fnArray.some((f, k) => f === OPS.setTextRenderingMode && argsArray[k]?.[0] === 3)
      const scan = (items.length < 3 || unseen) && fnArray.some((f) => IMAGES.has(f))
      const m = inkMargins(g.getImageData(0, 0, w, h).data, w, h, scan)
      out.push(m && { top: m.top / scale, right: Math.max(0, base.width - (w - m.right) / scale), bottom: Math.max(0, base.height - (h - m.bottom) / scale), left: m.left / scale })
      p.cleanup()
      progress(i + 1)
      await new Promise((r) => setTimeout(r))
    }
    return out
  } finally {
    canvas.width = canvas.height = 0
    void pdf.loadingTask.destroy()
  }
}
