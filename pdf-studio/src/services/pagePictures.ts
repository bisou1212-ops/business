import { type PictureSettings, type PictureSize, pictureSize, strips, withDpi } from '../core/pagePictures'
import type { PDFDocumentProxy } from './pdfjs'

export interface PicturePage {
  pdf: PDFDocumentProxy
  /** From 0. */
  index: number
  rotation: number
}

/**
 * Draws pages as pictures and hands them over one by one, with the positions of the pages in each.
 * Answers with the pages whose resolution had to be lowered, or null when stopped.
 */
export async function drawPictures(
  pages: PicturePage[], s: PictureSettings, signal: AbortSignal, progress: (done: number) => void, put: (bytes: Uint8Array, group: number, groups: number, pages: number[]) => Promise<void>,
): Promise<number[] | null> {
  const canvas = document.createElement('canvas')
  const strip = s.joined ? document.createElement('canvas') : null
  const type = s.kind === 'png' ? 'image/png' : 'image/jpeg'
  try {
    const sizes: PictureSize[] = []
    for (const { pdf, index, rotation } of pages) {
      if (signal.aborted) return null
      const v = (await pdf.getPage(index + 1)).getViewport({ scale: 1, rotation })
      sizes.push(pictureSize(v.width, v.height, s.dpi))
    }
    const groups = strip ? strips(sizes) : pages.map((_, i) => [i])
    let done = 0
    for (const [g, group] of groups.entries()) {
      if (strip) {
        strip.width = Math.max(...group.map((i) => sizes[i].w))
        strip.height = group.reduce((h, i) => h + sizes[i].h, 0)
      }
      const long = strip?.getContext('2d', { alpha: false })
      if (strip && !long) throw new Error('canvas')
      if (long) {
        long.fillStyle = '#fff'
        long.fillRect(0, 0, strip!.width, strip!.height)
      }
      let y = 0
      for (const i of group) {
        if (signal.aborted) return null
        progress(done++)
        const { w, h } = sizes[i]
        const page = await pages[i].pdf.getPage(pages[i].index + 1)
        const base = page.getViewport({ scale: 1, rotation: pages[i].rotation })
        canvas.width = w
        canvas.height = h
        // Unlike 'display', this goes on while the window is minimised.
        await page.render({ canvas, viewport: page.getViewport({ scale: w / base.width, rotation: pages[i].rotation }), intent: 'print' }).promise
        page.cleanup()
        long?.drawImage(canvas, Math.floor((strip!.width - w) / 2), y)
        y += h
      }
      const blob = await new Promise<Blob | null>((r) => (strip ?? canvas).toBlob(r, type, s.quality))
      if (!blob) throw new Error('picture')
      if (signal.aborted) return null
      const dpi = Math.min(...group.map((i) => sizes[i].dpi))
      await put(withDpi(new Uint8Array(await blob.arrayBuffer()), dpi), g, groups.length, group)
    }
    return sizes.flatMap((x, i) => (x.dpi < s.dpi ? [i] : []))
  } finally {
    canvas.width = canvas.height = 0
    if (strip) strip.width = strip.height = 0
  }
}
