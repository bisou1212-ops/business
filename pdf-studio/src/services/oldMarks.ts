import { PDFDocument } from 'pdf-lib'
import { type EdgeLine, edgeLines, findOldMarks, type OldMarks, type Taken, takenBy } from '../core/marks'
import { readPageText } from '../core/pageText'
import type { Page } from '../core/types'
import { sources } from '../state/store'

/** Looks for headers, footers and page numbers the files brought along, without holding up the window. */
export async function scanMarks(pages: Page[], progress: (n: number) => void, stop: AbortSignal): Promise<{ old: OldMarks[]; taken: Taken[] }> {
  const docs = new Map<string, PDFDocument | null>()
  const edges: (EdgeLine[] | null)[] = []
  const taken: Taken[] = []
  let last = performance.now()
  for (const [i, p] of pages.entries()) {
    if (stop.aborted) break
    let lines: EdgeLine[] | null = null
    let own: Taken = []
    if (p.src) {
      try {
        let doc = docs.get(p.src)
        if (doc === undefined) docs.set(p.src, (doc = await PDFDocument.load(sources.get(p.src)!.bytes, { updateMetadata: false })))
        if (doc) {
          const text = readPageText(doc.context, doc.getPage(p.index).node)
          lines = edgeLines(text)
          own = takenBy(text)
        }
      } catch (e) {
        // Such a page keeps what it has.
        console.warn(e)
        if (!docs.has(p.src)) docs.set(p.src, null)
      }
    }
    edges.push(lines)
    taken.push(own)
    if (performance.now() - last > 40) {
      progress(i + 1)
      await new Promise((r) => setTimeout(r))
      last = performance.now()
    }
  }
  return { old: findOldMarks(edges), taken }
}
