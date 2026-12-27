import { PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { Asset, Page } from '../../src/core/types'
import { readPageText } from '../../src/core/pageText'
import { findPictures, type PictureEdit } from '../../src/core/pictures'
import { buildPdf } from '../../src/core/writer'
import { fonts, page } from './helpers'

const N = (s: string) => PDFName.of(s)
/** 2 × 1 pixels, red and blue. */
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAAMQAAwAF/gH+zmH3bAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const asset: Asset = { bytes: png, mime: 'image/png', width: 2, height: 1 }

/** A page of 600 × 800 with this content; /A and /B are pictures, /F a form that shows `form`. */
async function make(content: string, form = '') {
  const doc = await PDFDocument.create()
  const p = doc.addPage([600, 800])
  const { context: ctx } = doc
  const img = (tag: string) => ctx.register(ctx.stream(Uint8Array.from([1, 2, 3, 4, 5, 6]), { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Tag: tag }))
  const [A, B] = [img('A'), img('B')]
  const F = ctx.register(ctx.stream(form, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Matrix: [1, 0, 0, 1, 100, 100], Resources: { XObject: { A, B } } }))
  const T = (await doc.embedFont(StandardFonts.Helvetica)).ref
  p.node.set(N('Resources'), ctx.obj({ XObject: form ? { F } : { A, B }, Font: { T }, ExtGState: { G: { ca: 0.5 } } }))
  p.node.set(N('Contents'), ctx.register(ctx.stream(content)))
  return doc.save()
}
const load = async (b: Uint8Array) => {
  const doc = await PDFDocument.load(b, { updateMetadata: false })
  return { doc, text: readPageText(doc.context, doc.getPages()[0].node) }
}
const boxes = (t: Awaited<ReturnType<typeof load>>['text']) => findPictures(t).map((p) => p.box.map(Math.round))
const tags = (doc: PDFDocument) => doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.has(N('Tag')) ? [String(o.dict.get(N('Tag')))] : [])).sort()
async function change(src: Uint8Array, n: number, patch: Partial<PictureEdit>, more: Partial<Page> = {}) {
  const { text } = await load(src)
  const p = findPictures(text)[n]
  const out = await buildPdf({ pages: [page('a', 0, { width: 600, height: 800, pictures: [{ picture: p.id, box: p.box, ...patch }], ...more })], source: () => src, asset: () => asset, fonts, mode: 'extract' })
  return load(out)
}
const TWO = 'q 100 0 0 50 50 700 cm /A Do Q BT /T 12 Tf 50 600 Td (Words) Tj ET q 100 0 0 50 50 500 cm /B Do Q'

describe('pictures of the file', () => {
  it('moves, resizes and leaves everything else', async () => {
    const src = await make(TWO)
    expect(boxes((await load(src)).text)).toEqual([[50, 50, 150, 100], [50, 250, 150, 300]])
    const { text } = await change(src, 0, { box: [200, 400, 400, 500] })
    expect(boxes(text)).toEqual([[200, 400, 400, 500], [50, 250, 150, 300]])
    expect(text.lines.map((l) => [l.x, l.y, l.chars.length])).toEqual([[50, 200, 5]])
  })
  it('takes a deleted picture out of the file', async () => {
    const { doc, text } = await change(await make(TWO), 0, { gone: true })
    expect(boxes(text)).toEqual([[50, 250, 150, 300]])
    expect(tags(doc)).toEqual(['/B'])
  })
  it('puts another picture in its place', async () => {
    const { doc, text } = await change(await make(TWO), 1, { asset: 'x', box: [50, 250, 150, 300] })
    expect(boxes(text)).toEqual([[50, 50, 150, 100], [50, 250, 150, 300]])
    expect(tags(doc)).toEqual(['/A'])
    expect(findPictures(text)[1].units[0].ctm.map(Math.round)).toEqual([100, 0, 0, 50, 50, 500])
  })
  it('keeps a replacement upright on a page that is turned', async () => {
    const { text } = await change(await make(TWO), 1, { asset: 'x', frame: 90, box: [50, 250, 100, 350] })
    expect(findPictures(text)[1].units[0].ctm.map(Math.round)).toEqual([0, 100, -50, 0, 100, 450])
  })
  it('gets out of clipping, takes its crop along and keeps later settings', async () => {
    // Cropped to its left half, inside a clipped cell; the text after it depends on the settings.
    const src = await make('q 0 600 300 200 re W n 2 0 0 2 0 0 cm /T 12 Tf q 25 350 25 25 re W n q 50 0 0 25 25 350 cm /A  Do Q Q 1 0 0 rg BT 25 320 Td (Red) Tj ET Q')
    const was = (await load(src)).text
    expect(boxes(was)).toEqual([[50, 50, 100, 100]])
    const { text } = await change(src, 0, { box: [400, 600, 500, 700] })
    expect(boxes(text)).toEqual([[400, 600, 500, 700]])
    const [a, b] = [was.shows[0], text.shows[0]]
    expect([b.state.clip, b.state.ctm, b.state.color, b.state.size]).toEqual([a.state.clip, a.state.ctm, a.state.color, a.state.size])
  })
  it('follows pictures into forms, and out of them', async () => {
    const src = await make('q /G gs /F Do Q BT /T 12 Tf 50 600 Td (Words) Tj ET', 'q 100 0 0 50 0 0 cm /A Do Q q 50 0 0 50 0 100 cm /B Do Q')
    expect(boxes((await load(src)).text)).toEqual([[100, 650, 200, 700], [100, 550, 150, 600]])
    const near = await change(src, 0, { box: [150, 600, 250, 650] })
    expect(boxes(near.text)).toEqual([[150, 600, 250, 650], [100, 550, 150, 600]])
    const far = await change(src, 0, { box: [400, 50, 500, 100] })
    expect(boxes(far.text).sort()).toEqual([[100, 550, 150, 600], [400, 50, 500, 100]])
    expect(tags(far.doc)).toEqual(['/A', '/B'])
    const gone = await change(src, 0, { gone: true })
    expect(boxes(gone.text)).toEqual([[100, 550, 150, 600]])
    expect(tags(gone.doc)).toEqual(['/B'])
    const other = await change(src, 0, { asset: 'x', box: [400, 50, 500, 100] })
    expect(boxes(other.text).sort()).toEqual([[100, 550, 150, 600], [400, 50, 500, 100]])
    expect(tags(other.doc)).toEqual(['/B'])
  })
  it('treats strips of a scan as one picture', async () => {
    const src = await make([0, 1, 2, 3].map((i) => `q 600 0 0 100 0 ${700 - i * 100} cm /A Do Q`).join(' '))
    expect(boxes((await load(src)).text)).toEqual([[0, 0, 600, 400]])
    expect(boxes((await change(src, 0, { box: [0, 0, 300, 200] })).text)).toEqual([[0, 0, 300, 200]])
    expect(boxes((await change(src, 0, { gone: true })).text)).toEqual([])
    expect(boxes((await change(src, 0, { asset: 'x', box: [0, 0, 600, 300] })).text)).toEqual([[0, 0, 600, 300]])
  })
  it('handles pictures written into the content itself', async () => {
    const src = await make('q 100 0 0 50 50 700 cm BI /W 2 /H 1 /BPC 8 /CS /RGB ID abcdef EI Q BT /T 12 Tf 50 600 Td (Words) Tj ET')
    const moved = await change(src, 0, { box: [200, 400, 300, 450] })
    expect(boxes(moved.text)).toEqual([[200, 400, 300, 450]])
    expect(moved.text.lines).toHaveLength(1)
    const gone = await change(src, 0, { gone: true })
    expect(boxes(gone.text)).toEqual([])
    expect(gone.text.lines).toHaveLength(1)
  })
  it('leaves other pages that share the picture alone', async () => {
    const src = await make(TWO)
    const id = findPictures((await load(src)).text)[0].id
    const pages = [page('a', 0, { width: 600, height: 800, pictures: [{ picture: id, box: [50, 50, 150, 100], gone: true }] }), page('a', 0, { width: 600, height: 800 })]
    const out = await PDFDocument.load(await buildPdf({ pages, source: () => src, asset: () => asset, fonts }), { updateMetadata: false })
    expect(out.getPages().map((p) => findPictures(readPageText(out.context, p.node)).length)).toEqual([1, 2])
    expect(out.getPages()[0].node.lookup(N('Resources'), PDFDict).lookup(N('XObject'), PDFDict).keys().map(String)).toEqual(['/B'])
  })
  it('also takes a deleted picture off the lists of pages that never show it', async () => {
    const doc = await PDFDocument.load(await make(TWO), { updateMetadata: false })
    const [first] = doc.getPages()
    const second = doc.addPage([600, 800])
    second.node.set(N('Resources'), first.node.get(N('Resources'))!)
    second.node.set(N('Contents'), doc.context.register(doc.context.stream('q 100 0 0 50 50 500 cm /B Do Q')))
    const src = await doc.save()
    const id = findPictures((await load(src)).text)[0].id
    const of = (index: number, extra = {}) => page('a', index, { width: 600, height: 800, ...extra })
    const out = await load(await buildPdf({ pages: [of(0, { pictures: [{ picture: id, box: [0, 0, 1, 1], gone: true }] }), of(1)], source: () => src, asset: () => asset, fonts }))
    expect(tags(out.doc)).toEqual(['/B'])
  })
  it('moves down with content that has to make room', async () => {
    const src = await make(TWO)
    const { text } = await change(src, 1, { box: [300, 250, 400, 300] }, { flow: { down: 60, head: 0 } })
    expect(boxes(text).map((b) => b[1])).toEqual([110, 310])
  })
})
