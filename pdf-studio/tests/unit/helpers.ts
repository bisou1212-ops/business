import { readFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { degrees, PDFBool, PDFDict, PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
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

/** Two pages: the name is asked for on both. */
export async function formPdf(opt: { need?: boolean; xfa?: boolean } = {}) {
  const doc = await PDFDocument.create()
  const [a, b] = [doc.addPage([595, 842]), doc.addPage([595, 842])]
  const form = doc.getForm()
  const name = form.createTextField('person.name')
  name.addToPage(a, { x: 100, y: 700, width: 200, height: 22 })
  name.addToPage(b, { x: 100, y: 700, width: 200, height: 22 })
  const memo = form.createTextField('memo')
  memo.enableMultiline()
  memo.addToPage(a, { x: 100, y: 550, width: 200, height: 80 })
  const code = form.createTextField('code')
  code.setMaxLength(6)
  code.enableCombing()
  code.addToPage(a, { x: 100, y: 500, width: 120, height: 20 })
  form.createCheckBox('agree').addToPage(a, { x: 100, y: 460, width: 16, height: 16 })
  const pay = form.createRadioGroup('pay')
  pay.addOptionToPage('card', a, { x: 100, y: 420, width: 16, height: 16 })
  pay.addOptionToPage('cash', a, { x: 140, y: 420, width: 16, height: 16 })
  const city = form.createDropdown('city')
  city.setOptions(['Seoul', 'Busan'])
  city.addToPage(a, { x: 100, y: 380, width: 120, height: 20 })
  const langs = form.createOptionList('langs')
  langs.setOptions(['ko', 'en', 'ja'])
  langs.enableMultiselect()
  langs.addToPage(a, { x: 100, y: 300, width: 120, height: 60 })
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  form.updateFieldAppearances(helv)
  // Text that fits by itself.
  for (const f of [name, memo, code, city, langs]) f.setFontSize(0)
  const dict = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict)
  dict.set(PDFName.of('DR'), doc.context.obj({ Font: { Helvetica: helv.ref } }))
  if (opt.need) dict.set(PDFName.of('NeedAppearances'), PDFBool.True)
  if (opt.xfa) dict.set(PDFName.of('XFA'), PDFString.of('<old/>'))
  return doc.save({ updateFieldAppearances: false })
}
