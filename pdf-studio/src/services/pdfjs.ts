import {
  getDocument, GlobalWorkerOptions, PasswordException, PDFWorker, PermissionFlag, TextLayer, type PDFDocumentProxy, type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { rotatedSize } from '../core/geometry'
import { type Page, type Rot, totalRot, uid } from '../core/types'

export { TextLayer, type PDFDocumentProxy, type PDFPageProxy }

// Everything PDF.js may ask for at run time ships with the app: character maps for Korean, Chinese
// and Japanese files without embedded fonts, substitutes for the standard fonts, image decoders.
const assetUrls = Object.fromEntries(
  Object.entries({
    ...import.meta.glob<string>('/node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?url', import: 'default', eager: true }),
    ...import.meta.glob<string>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true }),
    ...import.meta.glob<string>('/node_modules/pdfjs-dist/wasm/{openjpeg,jbig2,qcms_bg}.wasm', { query: '?url', import: 'default', eager: true }),
  }).map(([path, url]) => [path.split('/').pop()!, url]),
)

class BundledData {
  async fetch({ filename }: { filename: string }) {
    const url = assetUrls[filename]
    if (!url) throw new Error(`Not bundled: ${filename}`)
    return fetchBytes(url)
  }
}

export async function fetchBytes(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return new Uint8Array(await res.arrayBuffer())
}

let ready: Promise<void> | null = null
const setup = () =>
  (ready ??= (async () => {
    // In the single-file build the worker is a data: URL, which cannot start a module worker directly.
    GlobalWorkerOptions.workerSrc = workerUrl.startsWith('data:')
      ? URL.createObjectURL(new Blob([await fetchBytes(workerUrl)], { type: 'text/javascript' }))
      : workerUrl
  })())

let shared: PDFWorker | null = null
/** For many small documents in a row: starting a worker for each would take longer than showing it. */
export async function openPreview(bytes: Uint8Array) {
  await setup()
  return openPdf(bytes, undefined, (shared ??= new PDFWorker()))
}

export async function openPdf(bytes: Uint8Array, password?: string, worker?: PDFWorker): Promise<PDFDocumentProxy> {
  await setup()
  return getDocument({
    data: bytes.slice(), // PDF.js takes ownership of what it is given
    password,
    worker,
    BinaryDataFactory: BundledData,
    cMapUrl: 'bundled/',
    standardFontDataUrl: 'bundled/',
    wasmUrl: 'bundled/',
    useWorkerFetch: false,
    enableXfa: false,
    verbosity: 0,
  }).promise
}

export const isPasswordError = (e: unknown) => e instanceof PasswordException || (e as Error)?.name === 'PasswordException'

export async function describe(pdf: PDFDocumentProxy) {
  const flags = await pdf.getPermissions()
  const { info } = (await pdf.getMetadata()) as { info: { IsSignaturesPresent?: boolean; IsXFAPresent?: boolean } }
  return {
    encrypted: flags !== null,
    canEdit: !flags || (flags.has(PermissionFlag.MODIFY_CONTENTS) && flags.has(PermissionFlag.MODIFY_ANNOTATIONS)),
    canPrint: !flags || flags.has(PermissionFlag.PRINT),
    canCopy: !flags || flags.has(PermissionFlag.COPY),
    xfa: !!info.IsXFAPresent,
    signed: !!info.IsSignaturesPresent,
  }
}

/** Reads pages a few dozen at a time so long documents load quickly without flooding the worker. */
async function eachPage<T>(pdf: PDFDocumentProxy, fn: (p: PDFPageProxy, i: number) => T): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < pdf.numPages; i += 64) {
    const batch = Array.from({ length: Math.min(64, pdf.numPages - i) }, (_, k) => pdf.getPage(i + k + 1))
    out.push(...(await Promise.all(batch)).map((p, k) => fn(p, i + k)))
  }
  return out
}

const norm = (r: number) => ((((Math.round(r / 90) * 90) % 360) + 360) % 360) as Rot

export const readPages = (pdf: PDFDocumentProxy, src: string): Promise<Page[]> =>
  eachPage(pdf, (p, index) => ({
    id: uid(),
    src,
    index,
    width: p.view[2] - p.view[0],
    height: p.view[3] - p.view[1],
    baseRotate: norm(p.rotate),
    rotate: 0,
    objects: [],
  }))

/** Reopens a finished file and compares it with what it should contain. */
export async function verify(bytes: Uint8Array, expected: Page[], password?: string) {
  const pdf = await openPdf(bytes, password)
  try {
    if (pdf.numPages !== expected.length) throw new Error(`expected ${expected.length} pages, found ${pdf.numPages}`)
    await eachPage(pdf, (p, i) => {
      const e = expected[i]
      const [w, h] = rotatedSize(totalRot(e), e.width, e.height)
      const v = p.getViewport({ scale: 1 / p.userUnit })
      if (norm(p.rotate) !== totalRot(e) || Math.abs(v.width - w) > 1 || Math.abs(v.height - h) > 1) throw new Error(`page ${i + 1} differs`)
    })
  } finally {
    void pdf.loadingTask.destroy()
  }
}
