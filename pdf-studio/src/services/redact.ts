import { PDFDict, PDFDocument, PDFHexString, PDFName, type PDFObject, PDFString } from 'pdf-lib'
import { findPrivate, type Found, type Kind, mentions } from '../core/findPrivate'
import { readPageText } from '../core/pageText'
import { visibleBox } from '../core/pageTree'
import { annotationsOf, checkRedacted, redactPdf, type RedactInput, type RedactResult, type RedactTools } from '../core/redact'
import { openPdf, openPreview } from './pdfjs'
import { readJpeg } from './readJpeg'

const stopped = new Error('stopped')
/** Lets the window breathe, and stops when asked to. */
function pacer(signal: AbortSignal) {
  let last = performance.now()
  return async () => {
    if (performance.now() - last > 30) {
      await new Promise((r) => setTimeout(r))
      last = performance.now()
    }
    if (signal.aborted) throw stopped
  }
}

const said = (d: PDFDict): string => {
  const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '')
  const out = [text(d.lookup(PDFName.of('Contents')))]
  // Fields keep their value in one of the levels above.
  let depth = 0
  for (let f: PDFObject | undefined = d; f instanceof PDFDict && depth < 20; f = f.lookup(PDFName.of('Parent'))) {
    out.push(text(f.lookup(PDFName.of('V'))))
    if (f.lookup(PDFName.of('Subtype')) !== PDFName.of('Widget') && !f.has(PDFName.of('T'))) break
    depth++
  }
  const action = d.lookup(PDFName.of('A'))
  if (action instanceof PDFDict) out.push(text(action.lookup(PDFName.of('URI'))))
  return out.filter(Boolean).join('\n')
}

export interface Search { found: (Found & { page: number })[]; /** Pages that show a picture and hardly any text. */ scans: number }
/** Looks through a finished file, including invisible text of scans, comments, links and form values. */
export async function searchPages(bytes: Uint8Array, kinds: Kind[], words: string[], signal: AbortSignal, progress: (percent: number) => void): Promise<Search | null> {
  const wait = pacer(signal)
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    const out: Search = { found: [], scans: 0 }
    const pages = doc.getPages()
    for (const [page, { node }] of pages.entries()) {
      await wait()
      const text = readPageText(doc.context, node)
      const texts = text.shows.some((s) => s.state.mode === 3) ? [text, readPageText(doc.context, node, true)] : [text]
      const found = findPrivate(texts, kinds, words)
      const { w, h } = visibleBox(node)
      for (const { d, box } of annotationsOf(node)) {
        const hit = box && mentions(said(d), kinds, words)
        const on = box && ([Math.max(0, box[0]), Math.max(0, box[1]), Math.min(w, box[2]), Math.min(h, box[3])] as typeof box)
        if (hit && on && on[2] - on[0] > 1 && on[3] - on[1] > 1) found.push({ boxes: [on], text: hit, kind: 'word' })
      }
      out.found.push(...found.map((f) => ({ ...f, page })))
      const letters = texts.reduce((n, t) => n + t.lines.reduce((m, l) => m + l.chars.length, 0), 0)
      if (letters < 10 && text.units.some((u) => u.full && (u.box[2] - u.box[0]) * (u.box[3] - u.box[1]) > w * h * 0.2)) out.scans++
      progress(Math.round(((page + 1) / pages.length) * 100))
    }
    return out
  } catch (e) {
    if (e === stopped) return null
    throw e
  }
}

const tools: RedactTools = {
  readJpeg,
  draw: async (pdf) => {
    const doc = await openPreview(pdf)
    try {
      return (await picture(doc, 0, 1)).data
    } finally {
      void doc.loadingTask.destroy()
    }
  },
  drawPage: async (pdf, page, dpi) => {
    const doc = await openPdf(pdf)
    try {
      return await picture(doc, page, dpi / 72)
    } finally {
      void doc.loadingTask.destroy()
    }
  },
}
async function picture(doc: Awaited<ReturnType<typeof openPdf>>, index: number, scale: number) {
  const p = await doc.getPage(index + 1)
  const viewport = p.getViewport({ scale: scale / p.userUnit, rotation: 0 })
  const canvas = document.createElement('canvas')
  const [w, h] = [Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height))]
  Object.assign(canvas, { width: w, height: h })
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  await p.render({ canvas: null, canvasContext: g, viewport, annotationMode: 0 }).promise
  const { data } = g.getImageData(0, 0, w, h)
  canvas.width = canvas.height = 0
  return { data, w, h }
}

/** Redacts a finished file and checks the result. `left`: pages where the same words can still be found. */
export async function redactFile(file: Uint8Array, what: Pick<RedactInput, 'marks' | 'color' | 'words'>, signal: AbortSignal, progress: (percent: number) => void): Promise<{ result: RedactResult; left: number[] } | null> {
  const wait = pacer(signal)
  const input: RedactInput = { ...what, tools, progress: (done, all) => progress(Math.round((done / all) * 70)), wait }
  try {
    const result = await redactPdf(file, input)
    await checkRedacted(result.bytes, input)
    const rest = what.words.length ? await searchPages(result.bytes, [], what.words, signal, (n) => progress(70 + Math.round(n * 0.3))) : { found: [] }
    return rest && { result, left: [...new Set(rest.found.map((f) => f.page))] }
  } catch (e) {
    if (e === stopped) return null
    throw e
  }
}
