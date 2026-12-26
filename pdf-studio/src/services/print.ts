import { type Sheet } from '../core/paper'
import type { PDFDocumentProxy } from './pdfjs'

const MAX_PIXELS = 36_000_000
/** Long documents use a lower resolution to keep memory in check. */
const dpiFor = (count: number) => (count <= 40 ? 300 : 200)

export interface PrintPage {
  pdf: PDFDocumentProxy
  /** From 0. */
  index: number
  rotation: number
  sheet: Sheet
}

let cleanup: (() => void) | null = null

/** Draws every page, then opens the system print dialog. Resolves false when aborted. */
export async function printPages(pages: PrintPage[], signal: AbortSignal, progress: (done: number) => void): Promise<boolean> {
  cleanup?.()
  const dpi = dpiFor(pages.length)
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
    for (const [i, { pdf, index, rotation, sheet }] of pages.entries()) {
      if (signal.aborted) return dispose(), false
      progress(i)
      const page = await pdf.getPage(index + 1)
      const base = page.getViewport({ scale: 1, rotation })
      const scale = Math.min((dpi / 72) * (sheet.w / base.width), Math.sqrt(MAX_PIXELS / (base.width * base.height)))
      const viewport = page.getViewport({ scale, rotation })
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      await page.render({ canvas, viewport, intent: 'print' }).promise
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (!blob) throw new Error(`page ${i + 1}`)
      const url = URL.createObjectURL(blob)
      urls.push(url)

      const [pw, ph] = sheet.paper.map((n) => +n.toFixed(2))
      const key = `${pw}x${ph}`
      if (!rules.has(key)) rules.set(key, `s${rules.size}`)
      const name = rules.get(key)!
      const img = Object.assign(document.createElement('img'), { src: url, alt: '' })
      img.style.cssText = `width:${sheet.w}pt;height:${sheet.h}pt`
      const div = document.createElement('div')
      // Just under the paper height, so rounding never spills onto an empty extra page.
      div.style.cssText = `page:${name};width:${pw}pt;height:${ph - 0.5}pt`
      div.append(img)
      root.append(div)
      await img.decode()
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
