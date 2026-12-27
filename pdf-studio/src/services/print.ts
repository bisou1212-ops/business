import type { Side } from '../core/paper'
import type { PDFDocumentProxy } from './pdfjs'

const MAX_PIXELS = 36_000_000
/** Long documents use a lower resolution to keep memory in check. */
const dpiFor = (count: number) => (count <= 40 ? 300 : 200)

export interface PrintPage {
  pdf: PDFDocumentProxy
  /** From 0. */
  index: number
  rotation: number
}

let cleanup: (() => void) | null = null

/** Draws every page, then opens the system print dialog. Resolves false when aborted. */
export async function printPages(pages: PrintPage[], sides: Side[], signal: AbortSignal, progress: (done: number) => void): Promise<boolean> {
  cleanup?.()
  const dpi = dpiFor(sides.length)
  const root = Object.assign(document.createElement('div'), { id: 'print' })
  const style = document.createElement('style')
  const urls: string[] = []
  const rules = new Map<string, string>()
  const dispose = () => {
    urls.forEach((u) => URL.revokeObjectURL(u))
    root.remove()
    style.remove()
    removeEventListener('afterprint', dispose)
    if (cleanup === dispose) cleanup = null
  }
  try {
    const canvas = document.createElement('canvas')
    let done = 0
    /** The picture of one page, at its place on the paper. */
    const picture = async (cell: Side['cells'][number]) => {
      const { pdf, index, rotation } = pages[cell.page]
      progress(done++)
      const page = await pdf.getPage(index + 1)
      const base = page.getViewport({ scale: 1, rotation })
      const scale = Math.min((dpi / 72) * (cell.w / base.width), Math.sqrt(MAX_PIXELS / (base.width * base.height)))
      const viewport = page.getViewport({ scale, rotation })
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      await page.render({ canvas, viewport, intent: 'print' }).promise
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (!blob) throw new Error(`page ${cell.page + 1}`)
      const url = URL.createObjectURL(blob)
      urls.push(url)
      const img = Object.assign(document.createElement('img'), { src: url, alt: '' })
      img.style.cssText = `left:${cell.x}pt;top:${cell.y}pt;width:${cell.w}pt;height:${cell.h}pt`
      await img.decode()
      return img
    }
    for (const { paper, cells, border } of sides) {
      const div = document.createElement('div')
      if (border) div.className = 'framed'
      for (const c of cells) {
        if (signal.aborted) return dispose(), false
        div.append(await picture(c))
      }
      const [pw, ph] = paper.map((n) => +n.toFixed(2))
      const key = `${pw}x${ph}`
      if (!rules.has(key)) rules.set(key, `s${rules.size}`)
      const name = rules.get(key)!
      // Just under the paper height, so rounding never spills onto an empty extra page.
      div.style.cssText = `page:${name};width:${pw}pt;height:${ph - 0.5}pt`
      root.append(div)
    }
    canvas.width = canvas.height = 0
    if (signal.aborted) return dispose(), false
    style.textContent = [...rules].map(([size, name]) => `@page ${name} { size: ${size.replace('x', 'pt ')}pt; margin: 0 }`).join('\n')
    document.head.append(style)
    document.body.append(root)
  } catch (e) {
    dispose()
    throw e
  }
  cleanup = dispose
  addEventListener('afterprint', dispose)
  // Let the progress notice disappear first; print() blocks the page in browsers.
  setTimeout(() => window.print(), 50)
  return true
}
