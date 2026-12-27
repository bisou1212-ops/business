import { PDFDocument } from 'pdf-lib'
import type { Bookmark } from '../core/bookmarks'
import { findHeadings, type Heading, headingRows } from '../core/headings'
import { readPageText } from '../core/pageText'
import { type Page, uid } from '../core/types'
import type { PDFDocumentProxy } from './pdfjs'

interface Item {
  title: string
  bold: boolean
  italic: boolean
  color: Uint8ClampedArray
  dest: string | unknown[] | null
  url: string | null
  unsafeUrl?: string
  count?: number
  items: Item[]
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Reads a file's bookmarks. `pages` are all of its pages, in order. */
export async function readBookmarks(pdf: PDFDocumentProxy, pages: Page[], src: string): Promise<Bookmark[]> {
  const tree = (await pdf.getOutline()) as Item[] | null
  if (!tree?.length) return []
  const out: Bookmark[] = []
  const dests: Item['dest'][] = []
  const walk = (items: Item[], depth: number) => {
    for (const it of items) {
      const [r, g, b] = it.color ?? [0, 0, 0]
      const n = out.length
      out.push({
        id: uid(), title: it.title.replace(/\p{Cc}+/gu, ' ').trim(), depth, page: null, x: null, y: null, origin: { src, n, title: it.title },
        ...((it.url ?? it.unsafeUrl) && { url: it.url ?? it.unsafeUrl }),
        ...(it.bold && { bold: true }), ...(it.italic && { italic: true }),
        ...((r || g || b) && { color: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}` }),
        ...(it.items.length > 0 && (it.count ?? 0) < 0 && { closed: true }),
      })
      dests.push(it.dest)
      walk(it.items, depth + 1)
    }
  }
  walk(tree, 0)

  const byRef = new Map<string, number>()
  const views: number[][] = []
  for (let i = 0; i < pdf.numPages; i += 64) {
    const batch = await Promise.all(Array.from({ length: Math.min(64, pdf.numPages - i) }, (_, k) => pdf.getPage(i + k + 1)))
    batch.forEach((p, k) => {
      if (p.ref) byRef.set(`${p.ref.num} ${p.ref.gen}`, i + k)
      views[i + k] = p.view
    })
  }
  const named = dests.some((d) => typeof d === 'string') ? ((await pdf.getDestinations().catch(() => ({}))) as Record<string, unknown[]>) : {}
  for (const [i, raw] of dests.entries()) {
    const d = typeof raw === 'string' ? (named[raw] ?? (await pdf.getDestination(raw).catch(() => null))) : raw
    if (!Array.isArray(d)) continue
    const to = d[0] as { num: number; gen: number } | number | null
    const index = typeof to === 'number' ? to : to ? byRef.get(`${to.num} ${to.gen}`) : undefined
    const page = index === undefined ? undefined : pages[index]
    if (!page) continue
    const name = (d[1] as { name?: string } | undefined)?.name ?? 'Fit'
    const args = d.slice(2, 6).map(num)
    const [left, top] = name === 'XYZ' ? args : name === 'FitH' || name === 'FitBH' ? [null, args[0]] : name === 'FitV' || name === 'FitBV' ? [args[0], null] : name === 'FitR' ? [args[0], args[3]] : [null, null]
    const view = views[index!]
    const b = out[i]
    b.page = page.id
    b.x = left == null ? null : left - view[0]
    b.y = top == null ? null : view[3] - top
    b.view = { name, args }
  }
  return out
}

/** Looks for headings in a finished file. null when stopped. */
export async function headingsOf(bytes: Uint8Array, signal: AbortSignal, progress: (percent: number) => void): Promise<Heading[] | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const pages = doc.getPages()
  const rows = []
  let last = performance.now()
  for (const [i, { node }] of pages.entries()) {
    if (performance.now() - last > 30) {
      progress(Math.round((i / pages.length) * 100))
      await new Promise((r) => setTimeout(r))
      last = performance.now()
    }
    if (signal.aborted) return null
    try {
      const text = readPageText(doc.context, node)
      const seen = text.lines.reduce((n, l) => n + l.chars.length, 0)
      const scan = seen < 10 && text.shows.some((s) => s.state.mode === 3)
      rows.push(...headingRows(scan ? readPageText(doc.context, node, true) : text, i, scan))
    } catch (e) {
      // One damaged page does not keep the others from being read.
      console.warn(e)
    }
  }
  return findHeadings(rows, pages.length)
}
