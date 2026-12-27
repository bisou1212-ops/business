import { PDFDocument } from 'pdf-lib'
import { type PageText, readPageText } from '../core/pageText'
import { type Page, uid } from '../core/types'
import { buildPdf } from '../core/writer'
import { assets, sources } from '../state/store'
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
const ready = new Map<string, PageText>()
/** The original text of a page if it has been read already. */
export const textNow = (page: Page) => ready.get(keyOf(page)) ?? null
const keyOf = (p: Page) => `${p.src}/${p.index}`

function singlePage(page: Page) {
  const key = keyOf(page)
  let made = single.get(key)
  if (!made) {
    made = buildPdf({
      pages: [{ ...page, rotate: 0, objects: [], edits: undefined, pictures: undefined, form: undefined, flow: undefined, ocr: undefined, watermark: undefined }],
      whole: true,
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
      const text = readPageText(doc.context, doc.getPages()[0].node)
      if (texts.has(key)) ready.set(key, text)
      return text
    })
    texts.set(key, t)
    t.catch(() => texts.delete(key))
  }
  return t
}

interface Preview {
  key: string
  edits: Page['edits']
  pictures: Page['pictures']
  form: Page['form']
  flow: Page['flow']
  ocr: Page['ocr']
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
  if (!src && !page.flow && !page.ocr) throw new Error('No source')
  // Text recognised earlier is part of the file; without it, or with other text, a page is made anew.
  const same = src && src.hidden?.has(page.index) ? page.ocr?.stored : !page.ocr
  if (src && !page.edits?.length && !page.pictures?.length && !page.form && !page.flow && same) return { pdf: src.pdf, index: page.index }
  // Pages put in for an overflow have no source of their own to tell them apart.
  const key = src ? keyOf(page) : `/${page.id}`
  let hit = previews.find((p) => p.edits === page.edits && p.pictures === page.pictures && p.form === page.form && p.flow === page.flow && p.ocr === page.ocr && p.key === key && p.rev === fontRev)
  if (!hit) {
    const carry = page.flow?.carry
    const pdf = Promise.all([src ? singlePage(page) : null, carry ? singlePage(carry.page) : null]).then(async ([own, other]) =>
      openPreview(await buildPdf({
        pages: [{
          ...page, id: uid(), src: own && 'own', index: 0, rotate: 0, objects: [], watermark: undefined, ocr: page.ocr && { ...page.ocr, stored: undefined },
          flow: carry ? { ...page.flow, carry: { ...carry, page: { ...carry.page, src: 'other', index: 0 } } } : page.flow,
        }],
        whole: true,
        source: (id) => (id === 'own' ? own! : other!),
        asset: (id) => assets.get(id)!,
        fonts: loadFonts,
        mode: 'extract',
      })),
    )
    hit = { key, edits: page.edits, pictures: page.pictures, form: page.form, flow: page.flow, ocr: page.ocr, rev: fontRev, pdf }
    const all = [...previews.filter((p) => p.key === key), hit]
    close(all.slice(0, -KEEP))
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
  for (const m of [single, texts, ready]) for (const key of [...m.keys()]) if (own(key)) m.delete(key)
  close(previews.filter((p) => own(p.key)))
}
