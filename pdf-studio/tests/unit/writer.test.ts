import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { check } from '../../src/core/qpdf'
import type { Page, Rot } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, makePdf, openPdf, page, samples, textObj } from './helpers'

async function build(pages: Page[], files: Record<string, Uint8Array>, mode?: 'document' | 'extract') {
  const before = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.slice()]))
  const out = await buildPdf({ pages, source: (id) => files[id], asset: () => { throw new Error('no assets') }, fonts, mode })
  expect(files, 'sources must stay untouched').toEqual(before)
  expect(await check(out), 'qpdf --check').toBeNull()
  return out
}
const texts = async (b: Uint8Array) => (await openPdf(b)).pages.map((p) => p.text)
/** Looks through every decoded stream, the way someone digging in the file would. */
const contains = async (b: Uint8Array, s: string) => {
  const { decodePDFRawStream, PDFRawStream } = await import('pdf-lib')
  const doc = await PDFDocument.load(b)
  const hex = Buffer.from(s).toString('hex').toUpperCase()
  return doc.context.enumerateIndirectObjects().some(([, o]) => {
    if (!(o instanceof PDFRawStream)) return o.toString().includes(s)
    try {
      const t = Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')
      return t.includes(s) || t.toUpperCase().includes(hex)
    } catch {
      return false
    }
  })
}

describe('page operations', () => {
  it('reorders, deletes, duplicates and inserts blank pages', async () => {
    const a = await makePdf('A', 4)
    const out = await build([page('a', 3), page('a', 0), page(null, 0, { width: 300, height: 200 }), page('a', 0)], { a })
    const { pages } = await openPdf(out)
    expect(pages.map((p) => p.text)).toEqual(['A-4', 'A-1', '', 'A-1'])
    expect(pages[2].view).toEqual([0, 0, 300, 200])
  })

  it('removes deleted page content from the file', async () => {
    const a = await makePdf('SECRET', 3, { links: true })
    expect(await contains(a, 'SECRET-3')).toBe(true)
    const out = await build([page('a', 0), page('a', 1)], { a })
    expect(await contains(out, 'SECRET-1')).toBe(true)
    expect(await contains(out, 'SECRET-3')).toBe(false)
  })

  it('merges files without dragging in linked pages that were left out', async () => {
    const a = await makePdf('A', 1)
    const b = await makePdf('HIDDEN', 3, { links: true })
    const out = await build([page('a', 0), page('b', 0)], { a, b })
    expect(await texts(out)).toEqual(['A-1', 'HIDDEN-1'])
    expect(await contains(out, 'HIDDEN-3')).toBe(false)
  })

  it('keeps links between merged pages working', async () => {
    const a = await makePdf('A', 1)
    const b = await makePdf('B', 3, { links: true })
    const out = await build([page('a', 0), page('b', 0), page('b', 2)], { a, b })
    const { pdf, pages } = await openPdf(out)
    const dest = pages[1].annotations[0].dest as [{ num: number; gen: number }]
    expect(await pdf.getPageIndex(dest[0])).toBe(2)
  })

  it('adds the user rotation to the rotation already in the file', async () => {
    const a = await makePdf('A', 2, { rotate: 90 })
    const out = await build([page('a', 0, { baseRotate: 90, rotate: 90 }), page('a', 1, { baseRotate: 90, rotate: 270 })], { a })
    expect((await openPdf(out)).pages.map((p) => p.rotate)).toEqual([180, 0])
  })

  it('saves a sound file from one with a damaged cross-reference table', async () => {
    const good = Buffer.from(await (await PDFDocument.load(await makePdf('A', 2))).save({ useObjectStreams: false }))
    const a = new Uint8Array(good.subarray(0, good.lastIndexOf('startxref')))
    expect(await check(a)).not.toBeNull()
    expect(await texts(await build([page('a', 1), page('a', 0)], { a }))).toEqual(['A-2', 'A-1'])
  })

  it('keeps bookmarks when saving and drops them when extracting', async () => {
    const doc = await PDFDocument.load(await makePdf('A', 2))
    const item = doc.context.nextRef()
    const root = doc.context.register(doc.context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }))
    doc.context.assign(item, doc.context.obj({ Title: PDFString.of('Chapter'), Parent: root, Dest: [doc.getPage(1).ref, 'Fit'] }))
    doc.catalog.set(PDFName.of('Outlines'), root)
    const a = await doc.save()
    const kept = await openPdf(await build([page('a', 1), page('a', 0)], { a }))
    const outline = await kept.pdf.getOutline()
    expect(outline[0].title).toBe('Chapter')
    expect(await kept.pdf.getPageIndex((outline[0].dest as never[])[0])).toBe(0)
    const cut = await openPdf(await build([page('a', 0)], { a }, 'extract'))
    expect(await cut.pdf.getOutline()).toBeNull()
  })

  it('removes form fields that were on deleted pages and keeps the others', async () => {
    const doc = await PDFDocument.create()
    for (const n of ['keep', 'drop']) {
      const f = doc.getForm().createTextField(n)
      f.setText(`value-${n}`)
      f.addToPage(doc.addPage([400, 400]), { x: 10, y: 10, width: 100, height: 20 })
    }
    const a = await doc.save()
    const out = await build([page('a', 0)], { a })
    const form = (await PDFDocument.load(out)).getForm()
    expect(form.getFields().map((f) => f.getName())).toEqual(['keep'])
    expect(form.getTextField('keep').getText()).toBe('value-keep')
    expect(await contains(out, 'value-drop')).toBe(false)
  })
})

describe('added objects', () => {
  it('writes Korean, English, hanja and symbols as searchable text', async () => {
    const a = await makePdf('A', 1)
    const text = '안녕하세요 PDF ①㎡ 漢字'
    const out = await build([page('a', 0, { objects: [textObj(text, { w: 400 }), textObj(text, { w: 400, y: 200, font: 'serif' })] })], { a })
    const [p] = (await openPdf(out)).pages
    expect(p.text.replace(/\s/g, '').split(text.replace(/\s/g, ''))).toHaveLength(3)
    expect(out.length).toBeLessThan(120_000)
  })

  it.each([0, 90, 180, 270] as Rot[])('places text upright where it was drawn on a page displayed at %i°', async (rot) => {
    const a = await makePdf('A', 1, { rotate: rot })
    const o = textObj('X', { frame: rot, x: 100, y: 150 })
    const out = await build([page('a', 0, { baseRotate: rot, objects: [o] })], { a })
    const { pdf } = await openPdf(out)
    const p = await pdf.getPage(1)
    const item = ((await p.getTextContent()).items as { str: string; transform: number[] }[]).find((t) => t.str === 'X')!
    const vp = p.getViewport({ scale: 1 }).transform
    const [ma, mb, mc, md, me, mf] = item.transform
    const x = vp[0] * me + vp[2] * mf + vp[4]
    const y = vp[1] * me + vp[3] * mf + vp[5]
    expect(x).toBeCloseTo(100, 1)
    expect(y).toBeGreaterThan(155)
    expect(y).toBeLessThan(172)
    // Baseline runs left to right, glyphs point up.
    expect(vp[0] * ma + vp[2] * mb).toBeCloseTo(14, 1)
    expect(vp[1] * mc + vp[3] * md).toBeCloseTo(-14, 1)
  })

  it('honours an offset crop box', async () => {
    const doc = await PDFDocument.load(await makePdf('A', 1))
    doc.getPage(0).setCropBox(100, 200, 300, 400)
    const a = await doc.save()
    const out = await build([page('a', 0, { width: 300, height: 400, objects: [textObj('X', { x: 0, y: 0 })] })], { a })
    const item = (await openPdf(out)).pages[0].items.find((t) => t.str === 'X')!
    expect(item.transform[4]).toBeCloseTo(100, 1)
    expect(item.transform[5]).toBeGreaterThan(580)
    expect(item.transform[5]).toBeLessThan(600)
  })

  it('writes markup and shapes as standard annotations', async () => {
    const a = await makePdf('A', 1)
    const out = await build([page('a', 0, { objects: samples() })], { a })
    const [p] = (await openPdf(out)).pages
    expect(p.annotations.map((x) => x.subtype)).toEqual(
      ['Highlight', 'Underline', 'StrikeOut', 'Text', 'Square', 'Circle', 'Line', 'Line', 'Ink'])
    expect(p.annotations[3].contentsObj?.str).toBe('검토 필요')
    expect(p.annotations[0].rect[3]).toBeCloseTo(842 - 79, 0)
  })

  it('keeps annotations that were already there', async () => {
    const a = await makePdf('A', 2, { links: true })
    const out = await build([page('a', 0, { objects: samples().slice(0, 1) }), page('a', 1)], { a })
    expect((await openPdf(out)).pages[0].annotations.map((x) => x.subtype)).toEqual(['Link', 'Highlight'])
  })

  it('builds a document from blank pages only', async () => {
    const out = await build([page(null, 0, { objects: [textObj('새 문서'), ...samples()] })], {})
    expect(await texts(out)).toEqual(['새 문서'])
  })
})
