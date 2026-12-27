import engUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url'
import korUrl from '@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz?url'
import { gunzipSync } from 'fflate'
import wasmUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm?url'
import type { Gray, OcrLang, OcrLine } from '../core/ocr'
import { type Ocr, toPage } from '../core/ocr'
import { type Page, type Rot, totalRot } from '../core/types'
import { buildPdf } from '../core/writer'
import { assets, sources } from '../state/store'
import { loadFonts } from './fonts'
import type { ToWorker } from './ocr.worker'
import OcrWorker from './ocr.worker?worker&inline'
import { pageView } from './pageDoc'
import { fetchBytes, openPdf, type PDFDocumentProxy, type PDFPageProxy } from './pdfjs'

const DPI = 300
const MAX_SIDE = 4200
/** Fewer characters than this, and a page counts as a scan with at most a stamp or number added. */
const FEW = 40

/** Some servers unpack .gz files on the way. */
const model = async (url: string) => {
  const b = await fetchBytes(url)
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b
}
let parts: Promise<[Uint8Array, Uint8Array, Uint8Array]> | null = null
const load = () => {
  parts ??= Promise.all([fetchBytes(wasmUrl), model(korUrl), model(engUrl)])
  parts.catch(() => (parts = null))
  return parts
}

const hasPicture = (p: Page) => p.objects.some((o) => o.type === 'image')

/** Whether a page has something to look at but hardly any text of its own. */
export async function lacksText(p: Page): Promise<boolean> {
  if (p.ocr) return false
  if (!p.src) return hasPicture(p)
  const { pdf, index } = await pageView(p)
  const { items } = await (await pdf.getPage(index + 1)).getTextContent()
  let n = 0
  for (const i of items) if ('str' in i) n += i.str.replace(/\s/g, '').length
  return n < FEW
}

/** Draws a page without its recognised text and hands it over, turned as asked. */
async function drawn<T>(page: Page, rotation: Rot, dpi: number, use: (d: { canvas: HTMLCanvasElement; scale: number; p: PDFPageProxy; base: ReturnType<PDFPageProxy['getViewport']> }) => T | Promise<T>): Promise<T> {
  const plain: Page = { ...page, ocr: undefined, watermark: undefined }
  let own: PDFDocumentProxy | null = null
  let view = null
  if (hasPicture(page)) {
    // Pictures that were put in here are part of what there is to read; notes and drawings are not.
    own = await openPdf(await buildPdf({
      pages: [{ ...plain, objects: page.objects.filter((o) => o.type === 'image') }],
      source: (id) => sources.get(id)!.bytes, asset: (id) => assets.get(id)!, fonts: loadFonts, mode: 'extract',
    }))
    view = { pdf: own, index: 0 }
  } else view = await pageView(plain)
  try {
    const p = await view.pdf.getPage(view.index + 1)
    const base = p.getViewport({ scale: 1 / p.userUnit, rotation })
    const scale = Math.min(dpi / 72, MAX_SIDE / Math.max(base.width, base.height))
    const viewport = p.getViewport({ scale: scale / p.userUnit, rotation })
    const canvas = document.createElement('canvas')
    const [w, h] = [Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height))]
    canvas.width = w
    canvas.height = h
    await p.render({ canvas, viewport }).promise
    return await use({ canvas, scale, p, base })
  } finally {
    void own?.loadingTask.destroy()
  }
}

/** The page as it was read, to compare the text with. `scale`: pixels per point. */
export const scanPicture = (page: Page, frame: Rot) => drawn(page, frame, 200, ({ canvas, scale }) => ({ canvas, scale }))

/** The page as a grey picture, as it is turned at the moment, and where it has text already. */
const picture = (page: Page) =>
  drawn(page, totalRot(page), DPI, async ({ canvas, scale, p, base }) => {
    const { width: w, height: h } = canvas
    const rgba = canvas.getContext('2d')!.getImageData(0, 0, w, h).data
    canvas.width = canvas.height = 0
    const data = new Uint8Array(w * h)
    for (let i = 0; i < data.length; i++) data[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8
    const taken = (await p.getTextContent()).items.flatMap((i) => {
      if (!('str' in i) || !i.str.trim()) return []
      const [a, b, c, d, e, f] = i.transform as number[]
      const len = Math.hypot(a, b) || 1
      const corners = [[0, -0.2], [1, -0.2], [0, 1], [1, 1]].map(([u, v]) => base.convertToViewportPoint(e + (a / len) * i.width * u + c * v, f + (b / len) * i.width * u + d * v))
      const [xs, ys] = [corners.map((q) => q[0]), corners.map((q) => q[1])]
      const [x, y] = [Math.min(...xs), Math.min(...ys)]
      return [{ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }]
    })
    return { gray: { data, w, h } satisfies Gray, scale, taken }
  })

/** One engine in a thread of its own. */
class Reader {
  private worker = new OcrWorker()
  private send<T>(m: ToWorker, move: Transferable[] = []) {
    return new Promise<T>((resolve, reject) => {
      this.worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data))
      this.worker.onerror = (e) => reject(new Error(e.message || 'worker'))
      this.worker.postMessage(m, move)
    })
  }
  async start(lang: OcrLang) {
    const [wasm, kor, eng] = await load()
    await this.send({ wasm, data: lang === 'kor' ? { kor, eng } : { eng } })
  }
  read = async (page: Gray) => (await this.send<{ lines: OcrLine[] }>({ page }, [page.data.buffer as ArrayBuffer])).lines
  stop = () => this.worker.terminate()
}

export interface OcrRun {
  /** By page id. */
  done: Map<string, Ocr>
  failed: string[]
}

/** Reads the pages, several at a time where the computer allows. Stopping keeps what is finished. */
export async function recognizePages(pages: Page[], lang: OcrLang, signal: AbortSignal, progress: (n: number) => void): Promise<OcrRun> {
  const out: OcrRun = { done: new Map(), failed: [] }
  const queue = [...pages]
  // Each engine takes some 200 MB.
  const count = Math.max(1, Math.min(pages.length, 4, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
  const readers: Reader[] = []
  const stopped = new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }))
  const work = async () => {
    let reader: Reader | null = null
    for (let page = queue.shift(); page && !signal.aborted; page = queue.shift()) {
      try {
        if (!reader) {
          reader = new Reader()
          readers.push(reader)
          await reader.start(lang)
        }
        const { gray, scale, taken } = await picture(page)
        if (signal.aborted) return
        out.done.set(page.id, toPage(await reader.read(gray), scale, totalRot(page), taken))
      } catch (e) {
        if (signal.aborted) return
        console.warn(e)
        out.failed.push(page.id)
        // A crashed engine is of no more use.
        reader?.stop()
        reader = null
      }
      progress(out.done.size + out.failed.length)
    }
  }
  try {
    await Promise.race([Promise.all(Array.from({ length: count }, work)), stopped])
  } finally {
    readers.forEach((r) => r.stop())
  }
  return { done: new Map(out.done), failed: [...out.failed] }
}
