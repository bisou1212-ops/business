import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, flatten, type Gray, lineText, type Ocr, ocrText, toPage, turn } from '../../src/core/ocr'
import { readPageText } from '../../src/core/pageText'
import { buildPdf } from '../../src/core/writer'
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib'
import { fonts, makePdf, openPdf, page } from './helpers'

const require = createRequire(import.meta.url)
let engine: Engine
let card: Gray
beforeAll(async () => {
  const core = require('tesseract.js-core/tesseract-core-simd-lstm.js')
  const data = (l: string) => gunzipSync(readFileSync(require.resolve(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`)))
  engine = new Engine(await core({ print() {}, printErr() {} }), { kor: data('kor'), eng: data('eng') })
  const pgm = gunzipSync(readFileSync(new URL('../fixtures/card.pgm.gz', import.meta.url)))
  const [head, w, h] = /^P5\s(\d+) (\d+)\s255\s/.exec(pgm.subarray(0, 40).toString('latin1'))!
  card = { data: new Uint8Array(pgm.subarray(head.length)), w: Number(w), h: Number(h) }
}, 60000)

const TEXT = ['김철수 과장', '한국산업 주식회사 영업부', '서울특별시 강남구 테헤란로 123', '전화 02-1234-5678', '휴대전화 010-9876-5432']

describe('recognition', () => {
  it('reads Korean, digits and spaces', () => {
    const lines = engine.recognize(card)
    expect(lines.map(lineText)).toEqual(TEXT)
    expect(Math.min(...lines.map((l) => l.conf))).toBeGreaterThan(70)
    // The name is set larger than the rest.
    expect(lines[0].size).toBeGreaterThan(lines[2].size * 1.2)
  })

  it.each([[0.05], [Math.PI / 2], [Math.PI], [-Math.PI / 2]])('finds text turned by %f and says where it is', (angle) => {
    const straight = engine.recognize(card)
    const turned = turn(card, angle)
    const lines = engine.recognize(turned)
    expect(lines.map(lineText)).toEqual(TEXT)
    lines.forEach((l, i) => {
      expect(Math.abs(Math.sin((l.angle - angle) / 2))).toBeLessThan(0.012)
      const [dx, dy] = [straight[i].x - card.w / 2, straight[i].y - card.h / 2]
      const [x, y] = [dx * Math.cos(angle) - dy * Math.sin(angle) + turned.w / 2, dx * Math.sin(angle) + dy * Math.cos(angle) + turned.h / 2]
      expect(Math.hypot(l.x - x, l.y - y)).toBeLessThan(14)
    })
  }, 90000)

  it('copes with a shadow, and finds nothing on empty paper', () => {
    const dark: Gray = { ...card, data: card.data.map((v, i) => v * (1 - (0.6 * (i % card.w)) / card.w)) }
    expect(engine.recognize(dark).map(lineText)).toEqual(TEXT)
    expect(engine.recognize({ data: new Uint8Array(800 * 600).fill(235).map((v, i) => v - ((i * 7919) % 13)), w: 800, h: 600 })).toEqual([])
    const even = flatten(dark)
    expect(Math.abs(even.data[5 * card.w + 5] - even.data[6 * card.w - 6])).toBeLessThan(20)
  })
})

describe('on the page', () => {
  const ocr = (extra: Partial<Ocr> = {}): Ocr => ({
    frame: 0, conf: 90, ...extra,
    lines: [{ x: 60, y: 100, angle: 0, size: 12, conf: 90, words: [{ text: '공급', x: 0, w: 24, gap: true }, { text: '계약서', x: 30, w: 36, gap: false }] }],
  })
  const build = async (o: Ocr, rot = {}) => buildPdf({ pages: [page('a', 0, { ...rot, ocr: o })], source: () => bytes, asset: () => { throw new Error() }, fonts })
  let bytes: Uint8Array
  beforeAll(async () => void (bytes = await makePdf('A', 1)))

  it('is written as text that is found but not seen or edited', async () => {
    const out = await build(ocr())
    const read = await openPdf(out)
    expect(read.pages[0].text).toContain('공급 계약서')
    const word = read.pages[0].items.find((i) => i.str === '계약서' || i.str.startsWith('공급'))!
    expect(word.transform[4]).toBeCloseTo(60, 0)
    expect(842 - word.transform[5]).toBeCloseTo(100, 0)
    const doc = await PDFDocument.load(out)
    expect(readPageText(doc.context, doc.getPage(0).node).lines.map((l) => l.chars.map((c) => c.ch).join('')).join()).not.toContain('공급')
    // Other programs insist on this entry.
    const cid = doc.context.enumerateIndirectObjects().map(([, o]) => o).find((o) => o instanceof PDFDict && o.get(PDFName.of('Subtype')) === PDFName.of('CIDFontType2')) as PDFDict
    expect(cid.has(PDFName.of('CIDSystemInfo'))).toBe(true)
    // One small font, however much text there is.
    expect(out.length - bytes.length).toBeLessThan(6000)
  })

  it('keeps its place on a page that was turned when it was read', async () => {
    const read = await openPdf(await build(ocr({ frame: 90 }), { rotate: 90 }))
    const p = await read.pdf.getPage(1)
    const item = read.pages[0].items.find((i) => i.str.startsWith('공급'))!
    const [x, y] = p.getViewport({ scale: 1 }).convertToViewportPoint(item.transform[4], item.transform[5])
    expect([x, y].map(Math.round)).toEqual([60, 100])
  })

  it('leaves out words where there is text already', () => {
    const px = ocr().lines.map((l) => ({ ...l, x: l.x * 4, y: l.y * 4, size: l.size * 4, words: l.words.map((w) => ({ ...w, x: w.x * 4, w: w.w * 4 })) }))
    expect(ocrText(toPage(px, 4, 0, []))).toBe('공급 계약서')
    expect(ocrText(toPage(px, 4, 0, [{ x: 88, y: 88, w: 40, h: 15 }]))).toBe('공급')
  })
})
