import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { apply } from '../../src/core/geometry'
import { inheritMarks } from '../../src/core/marks'
import type { Asset, Page } from '../../src/core/types'
import { applyWatermark, bodyOf, PLACES, spots, type Watermark } from '../../src/core/watermark'
import { buildPdf } from '../../src/core/writer'
import { fonts, makePdf, openPdf, page, textObj } from './helpers'

const mark = (extra: Partial<Watermark> = {}): Watermark => ({
  kind: 'text', text: '대외비', font: 'sans', bold: false, color: '#c00000', image: null, opacity: 0.2, angle: 45, scale: 0.7, place: 'center', under: false, all: true, ...extra,
})
const set = await fonts()
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGOQWyD3/9kWhv8MJ+Tk/svJnWgAAEl7B/wvbw9sAAAAAElFTkSuQmCC', 'base64'))
const png: Asset = { bytes: PNG, mime: 'image/png', width: 2, height: 2 }
const write = (bytes: Uint8Array, pages: Page[]) => buildPdf({ pages, source: () => bytes, asset: () => png, fonts })
const corners = (w: Watermark, p: Page) => {
  const b = bodyOf(w, set.chain)!
  return spots(w, b, p).map((m) => ([[0, 0], [b.w, 0], [0, b.h], [b.w, b.h]] as [number, number][]).map((c) => apply(m, c)))
}

describe('watermark', () => {
  it('stays on the page at every place, angle and size', () => {
    for (const p of [page('a', 0), page('a', 0, { rotate: 90 }), page('a', 0, { width: 200, height: 1400 })]) {
      const [W, H] = p.rotate ? [p.height, p.width] : [p.width, p.height]
      for (const place of PLACES) for (const angle of [-90, -30, 0, 45]) for (const scale of [0.05, 0.5, 1]) {
        const all = corners(mark({ place, angle, scale }), p)
        expect(all).toHaveLength(1)
        for (const [x, y] of all[0]) {
          expect(x).toBeGreaterThan(-0.01); expect(x).toBeLessThan(W + 0.01)
          expect(y).toBeGreaterThan(-0.01); expect(y).toBeLessThan(H + 0.01)
        }
      }
    }
  })
  it('covers the whole page when repeated, without piling up', () => {
    const all = corners(mark({ place: 'tile', scale: 0.25 }), page('a', 0))
    const mid = all.map((c) => [(c[0][0] + c[3][0]) / 2, (c[0][1] + c[3][1]) / 2])
    for (const [x0, y0] of [[0, 0], [298, 0], [0, 421], [298, 421]]) expect(mid.some(([x, y]) => x > x0 && x < x0 + 298 && y > y0 && y < y0 + 421)).toBe(true)
    const tiny = corners(mark({ place: 'tile', scale: 0.05, text: '가' }), page('a', 0)).length
    expect(tiny).toBeGreaterThan(50)
    expect(tiny).toBeLessThan(1500)
  })
  it('is written across the page, upright on turned pages, and leaves the text alone', async () => {
    const bytes = await makePdf('A', 3)
    const pages = applyWatermark([page('a', 0), page('a', 1, { rotate: 90 }), page('a', 2)], mark({ angle: 0 }), (i) => i < 2)
    const out = await openPdf(await write(bytes, pages))
    expect(out.pages.map((p) => p.text.includes('대외비'))).toEqual([true, true, false])
    expect(out.pages.map((p, i) => p.text.includes(`A-${i + 1}`))).toEqual([true, true, true])
    for (const n of [1, 2]) {
      const v = (await out.pdf.getPage(n)).getViewport({ scale: 1 })
      const it = out.pages[n - 1].items.find((x) => x.str.includes('대외비'))!
      const [x, y] = v.convertToViewportPoint(it.transform[4], it.transform[5])
      const [x2, y2] = v.convertToViewportPoint(it.transform[4] + it.transform[0], it.transform[5] + it.transform[1])
      expect(y2).toBeCloseTo(y, 1)
      expect(x2).toBeGreaterThan(x)
      expect(x).toBeCloseTo(v.width * 0.15, -1)
      expect(Math.abs(y - v.height / 2)).toBeLessThan(v.height * 0.2)
    }
  })
  it('goes under or over the content, and is stored once for all pages', async () => {
    const bytes = await makePdf('A', 4)
    for (const under of [true, false]) {
      const pages = applyWatermark([0, 1, 2, 3].map((i) => page('a', i, { objects: [textObj('메모')] })), mark({ under, kind: 'image', image: { asset: 'x', w: 2, h: 2 } }), () => true)
      const file = await write(bytes, pages)
      const text = (await openPdf(file)).pages[0].text
      expect(text).toContain('A-1')
      expect(text).toContain('메모')
      const doc = await PDFDocument.load(file)
      const streams = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream).map(([, o]) => o as PDFRawStream)
      expect(streams.filter((s) => s.dict.get(PDFName.of('Subtype')) === PDFName.of('Image') && s.dict.get(PDFName.of('ColorSpace')) !== PDFName.of('DeviceGray'))).toHaveLength(1)
      const first = doc.getPages()[0].node
      const marks = [...first.Resources()!.lookup(PDFName.of('XObject'), PDFDict).entries()]
      const contents = first.Contents() as unknown as { asArray(): unknown[] }
      const drawn = contents.asArray().map((r) => Buffer.from((doc.context.lookup(r as never) as PDFRawStream).getContents()).toString('latin1'))
      const water = marks.findIndex(([, ref]) => (doc.context.lookup(ref) as PDFRawStream).dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('XObject'), PDFDict).has(PDFName.of('M')))
      const name = marks[water][0].decodeText()
      const at = drawn.findIndex((s) => s.includes(`/${name} Do`))
      expect(at).toBe(under ? 0 : drawn.length - 1)
    }
  })
  it('comes along to new pages only when it is meant for all, and goes away', () => {
    const w = mark()
    const pages = applyWatermark([page('a', 0), page('a', 1)], w, () => true)
    expect(inheritMarks(pages, [page(null, 0)])[0].watermark).toBe(w)
    expect(inheritMarks(applyWatermark(pages, mark({ all: false }), () => true), [page(null, 0)])[0].watermark).toBeUndefined()
    expect(applyWatermark(pages, null, () => false).some((p) => 'watermark' in p)).toBe(false)
    const plain = [page('a', 0)]
    expect(applyWatermark(plain, null, () => false)[0]).toBe(plain[0])
  })
})
