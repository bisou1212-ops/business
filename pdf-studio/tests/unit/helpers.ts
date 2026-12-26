import { readFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { degrees, PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import { createSubsetter } from '../../src/core/fontEmbed'
import { setQpdfWasm } from '../../src/core/qpdf'
import { Ttf } from '../../src/core/ttf'
import { type Obj, type Page, type Rot, uid } from '../../src/core/types'
import type { FontSet } from '../../src/core/writer'

const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const read = (p: string) => new Uint8Array(readFileSync(root + p))
setQpdfWasm(`${root}node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm`)

export const font = (n: string) => new Ttf(read(`src/assets/fonts/${n}.ttf`), n)
export const sans = font('NotoSansKR-Regular')
export const serif = font('NanumMyeongjo-Regular')
export const subsetter = createSubsetter(read('node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm'))
export const fonts = async (): Promise<FontSet> => ({
  chain: (family) => (family === 'serif' ? [serif, sans] : [sans]),
  subset: await subsetter,
})

/** Each page carries the text `${label}-${n}`, an optional rotation and size. */
export async function makePdf(label: string, count: number, opt: { rotate?: number; size?: [number, number]; links?: boolean } = {}) {
  const doc = await PDFDocument.create()
  doc.setTitle(label)
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= count; i++) {
    const p = doc.addPage(opt.size ?? [595, 842])
    p.setRotation(degrees(opt.rotate ?? 0))
    p.drawText(`${label}-${i}`, { font: helv, size: 20, x: 50, y: 100 })
  }
  if (opt.links) {
    const refs = doc.getPages().map((p) => p.ref)
    const link = doc.context.register(
      doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: [refs[count - 1], 'Fit'], Contents: PDFString.of('x') }),
    )
    doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([link]))
  }
  return doc.save()
}

export const page = (src: string | null, index: number, extra: Partial<Page> = {}): Page => ({
  id: uid(), src, index, width: 595, height: 842, baseRotate: 0, rotate: 0, objects: [], ...extra,
})

const base = { frame: 0 as Rot, x: 60, y: 80, w: 200, h: 40, opacity: 1 }
export const textObj = (text: string, extra: Partial<Extract<Obj, { type: 'text' }>> = {}): Obj => ({
  ...base, id: uid(), type: 'text', text, font: 'sans', bold: false, size: 14, color: '#112233', align: 'left', ...extra,
})
export const samples = (frame: Rot = 0): Obj[] => {
  const b = { ...base, frame }
  return [
    { ...b, id: uid(), type: 'highlight', color: '#ffd400', rects: [[60, 80, 200, 20]] },
    { ...b, id: uid(), type: 'underline', color: '#0000ff', rects: [[60, 80, 200, 20]] },
    { ...b, id: uid(), type: 'strikeout', color: '#ff0000', rects: [[60, 80, 200, 20]] },
    { ...b, id: uid(), type: 'note', color: '#ffd400', text: '검토 필요', w: 20, h: 20 },
    { ...b, id: uid(), type: 'rect', color: '#ff0000', fill: '#00ff00', stroke: 2 },
    { ...b, id: uid(), type: 'ellipse', color: '#ff0000', fill: null, stroke: 2 },
    { ...b, id: uid(), type: 'line', color: '#ff0000', stroke: 2, from: [0, 1] },
    { ...b, id: uid(), type: 'arrow', color: '#ff0000', stroke: 2, from: [0, 0] },
    { ...b, id: uid(), type: 'ink', color: '#ff0000', stroke: 2, paths: [[[0, 0], [0.5, 1], [1, 0]]] },
    { ...b, id: uid(), type: 'signature', color: '#000000', stroke: 2, paths: [[[0, 0], [0.5, 1], [1, 0]], [[0.2, 0.2]]] },
  ]
}

export async function openPdf(bytes: Uint8Array, password?: string) {
  const pdf = await getDocument({ data: bytes.slice(), password, verbosity: 0, standardFontDataUrl: `${root}node_modules/pdfjs-dist/standard_fonts/` }).promise
  const pages = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i)
    const items = (await p.getTextContent()).items as { str: string; transform: number[] }[]
    pages.push({
      text: items.map((t) => t.str).join(''),
      items,
      rotate: p.rotate,
      view: p.view,
      annotations: (await p.getAnnotations()) as { subtype: string; contentsObj?: { str: string }; rect: number[]; dest?: unknown }[],
    })
  }
  return { pages, pdf }
}
