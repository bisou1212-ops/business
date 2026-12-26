import { PDFDocument } from 'pdf-lib'
import { type PageText, readPageText } from '../core/pageText'
import { type Page, uid } from '../core/types'
import { buildPdf } from '../core/writer'
import { sources } from '../state/store'
import { loadFonts } from './fonts'
import { openPreview, type PDFDocumentProxy } from './pdfjs'

export interface PageView {
  pdf: PDFDocumentProxy
  /** From 0. */
  index: number
}

/** Source pages as small files of their own, so an edit can be shown without rebuilding the document. */
const single = new Map<string, Promise<Uint8Array>>()
const texts = new Map<string, Promise<PageText>>()
const keyOf = (p: Page) => `${p.src}/${p.index}`

function singlePage(page: Page) {
  const key = keyOf(page)
  let made = single.get(key)
  if (!made) {
    made = buildPdf({
      pages: [{ ...page, rotate: 0, objects: [], edits: undefined }],
      source: (id) => sources.get(id)!.bytes,
      asset: () => { throw new Error('unused') },
      fonts: loadFonts,
      mode: 'extract',
    })
    single.set(key, made)
    made.catch(() => single.delete(key))
  }
  return made
}

/** The original text of a page, line by line. */
export function originalText(page: Page): Promise<PageText> {
  const key = keyOf(page)
  let t = texts.get(key)
  if (!t) {
    t = singlePage(page).then(async (bytes) => {
      const doc = await PDFDocument.load(bytes, { updateMetadata: false })
      return readPageText(doc.context, doc.getPages()[0].node)
    })
    texts.set(key, t)
    t.catch(() => texts.delete(key))
  }
  return t
}

interface Preview {
  key: string
  edits: Page['edits']
  rev: number
  pdf: Promise<PDFDocumentProxy>
}
let previews: Preview[] = []
/** Enough for the viewer, a thumbnail and the step before; older ones are closed. */
const KEEP = 4
let fontRev = 0
export const fontsChanged = () => fontRev++

/** Where to render a page from: the source file, or a freshly edited copy of the page. */
export async function pageView(page: Page): Promise<PageView> {
  const src = page.src && sources.get(page.src)
  if (!src) throw new Error('No source')
  if (!page.edits?.length) return { pdf: src.pdf, index: page.index }
  const key = keyOf(page)
  let hit = previews.find((p) => p.edits === page.edits && p.key === key && p.rev === fontRev)
  if (!hit) {
    const pdf = singlePage(page).then(async (bytes) =>
      openPreview(await buildPdf({
        pages: [{ ...page, id: uid(), index: 0, rotate: 0, objects: [] }],
        source: () => bytes,
        asset: () => { throw new Error('unused') },
        fonts: loadFonts,
        mode: 'extract',
      })),
    )
    hit = { key, edits: page.edits, rev: fontRev, pdf }
    const same = [...previews.filter((p) => p.key === key), hit]
    close(same.slice(0, -KEEP))
    previews.push(hit)
    pdf.catch(() => (previews = previews.filter((p) => p.pdf !== pdf)))
  }
  return { pdf: await hit.pdf, index: 0 }
}

function close(list: Preview[]) {
  if (!list.length) return
  previews = previews.filter((p) => !list.includes(p))
  // Give a drawing that is just being finished time to do so.
  for (const p of list) void p.pdf.then((pdf) => setTimeout(() => void pdf.loadingTask.destroy(), 2000), () => {})
}

export function forgetSource(id: string) {
  const own = (key: string) => key.startsWith(`${id}/`)
  for (const m of [single, texts]) for (const key of [...m.keys()]) if (own(key)) m.delete(key)
  close(previews.filter((p) => own(p.key)))
}
