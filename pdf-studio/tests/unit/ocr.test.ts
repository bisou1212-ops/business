import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { addLine, doubtful, Engine, flatten, type Gray, lineIn, lineText, type Ocr, type OcrLine, ocrText, rewriteLine, toPage, turn } from '../../src/core/ocr'
import { readHidden } from '../../src/core/ocrWrite'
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

  it('keeps a slightly tilted line in one piece', async () => {
    const o = ocr()
    o.lines[0].angle = 0.05
    const [p] = (await openPdf(await build(o))).pages
    const own = p.items.filter((i) => /공급|계약서/.test(i.str))
    // On the line, but level.
    own.forEach((i) => expect(Math.abs(i.transform[1])).toBeLessThan(1e-6))
    expect(p.items.map((i) => i.str).join('')).toContain('공급 계약서')
    expect(842 - own.at(-1)!.transform[5]).toBeGreaterThan(100)
  })

  it('leaves out words where there is text already', () => {
    const px = ocr().lines.map((l) => ({ ...l, x: l.x * 4, y: l.y * 4, size: l.size * 4, words: l.words.map((w) => ({ ...w, x: w.x * 4, w: w.w * 4 })) }))
    expect(ocrText(toPage(px, 4, 0, []))).toBe('공급 계약서')
    expect(ocrText(toPage(px, 4, 0, [{ x: 88, y: 88, w: 40, h: 15 }]))).toBe('공급')
  })
})

describe('corrections', () => {
  const words = (...w: [string, number, number, boolean, number?][]) => w.map(([text, x, w, gap, conf]) => ({ text, x, w, gap, conf: conf ?? 95 }))
  const line = (w: OcrLine['words']): OcrLine => ({ x: 60, y: 100, angle: 0, size: 12, conf: 90, words: w })
  // "유압 실린더 HC-50%200 12", with the second word in two parts.
  const l = line(words(['유압', 0, 24, true], ['실린', 30, 24, false], ['더', 54, 12, true], ['HC-50%200', 80, 60, true, 59], ['12', 160, 12, false]))

  it.each([0, 1, 2, 3])('puts a missed line into its box and in reading order, turned %i times', (q) => {
    const tilt = 0.02
    const angle = (q * Math.PI) / 2 + tilt
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    /** Two columns; the second line of the left one is missing. `u` along the line, `v` down the page. */
    const put = (u: number, v: number, text: string): OcrLine => ({ x: 300 + c * u - s * v, y: 300 + s * u + c * v, angle, size: 12, conf: 90, words: [{ text, x: 0, w: 80, gap: false, conf: 95 }] })
    const o: Ocr = { frame: 0, conf: 90, lines: [put(-100, 0, 'a'), put(-100, 40, 'c'), put(20, 0, 'd'), put(20, 20, 'e')] }
    const want = put(-100, 20, 'b')
    // The corners of a box around that line, as someone would draw it.
    const at = [[0, -11.8], [80, -11.8], [0, 3.4], [80, 3.4]].map(([u, v]) => [want.x + c * u - s * v, want.y + s * u + c * v])
    const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])]
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    const empty = lineIn(o, box)
    expect(Math.hypot(empty.x - want.x, empty.y - want.y)).toBeLessThan(1.5)
    expect(empty.size).toBeCloseTo(12, 0)
    const { ocr, at: n } = addLine(o, rewriteLine(empty, '빠진 줄'))
    expect(n).toBe(1)
    expect(ocrText(ocr)).toBe('a\n빠진 줄\nc\nd\ne')
    expect(ocr.lines[1].words.at(-1)!.x + ocr.lines[1].words.at(-1)!.w).toBeCloseTo(80, -0.5)
  })
  it('changes one word and leaves the others in place', () => {
    const r = rewriteLine(l, '유압 실린더 HC-50×200 12')
    expect(lineText(r)).toBe('유압 실린더 HC-50×200 12')
    expect(r.words.map((w) => [w.x, w.w])).toEqual(l.words.map((w) => [w.x, w.w]))
    expect([l, r].map((o) => o.words.filter(doubtful).length)).toEqual([1, 0])
  })

  it.each([
    ['유압실린더 HC-50%200 12'], ['유압 실 린 더 HC-50%200 12'], ['신형 유압 실린더 HC-50%200 12'], ['유압 실린더 (대) HC-50%200 12 개'], ['12'], ['전혀 다른 글'], ['가 나 다 라 마 바 사 아'],
  ])('keeps order and stays in its room: %s', (text) => {
    const r = rewriteLine(l, text)
    expect(lineText(r)).toBe(text)
    let at = -0.001
    for (const w of r.words) {
      expect(w.x).toBeGreaterThanOrEqual(at)
      expect(w.w).toBeGreaterThan(0)
      at = w.x + w.w - 0.001
    }
    expect(at).toBeLessThan(200)
  })

  it('empties a line, and leaves it out of the file', async () => {
    const empty = rewriteLine(l, '  ')
    expect(empty.words).toEqual([])
    const src = await makePdf('A', 1)
    const out = await buildPdf({ pages: [page('a', 0, { ocr: { frame: 0, conf: 90, lines: [empty, l] } })], source: () => src, asset: () => { throw new Error() }, fonts })
    expect((await openPdf(out)).pages[0].text).toContain('유압 실린더')
    expect(readHidden((await PDFDocument.load(out)).getPage(0).node)!.lines).toHaveLength(1)
  })

  it.each([[0], [90], [180], [270]] as const)('reads back what was saved on a page turned by %i, and replaces it', async (frame) => {
    const src = await makePdf('A', 2)
    const tilted = { ...l, angle: 0.03 }
    const make = (bytes: Uint8Array, ocr: Ocr | undefined, more = {}) => buildPdf({ pages: [page('a', 0, { rotate: frame, ocr }), page('a', 1, more)], source: () => bytes, asset: () => { throw new Error() }, fonts })
    const first = await make(src, { frame, conf: 90, lines: [tilted, { ...l, y: 200 }] })
    const node = async (b: Uint8Array, i = 0) => (await PDFDocument.load(b)).getPage(i).node
    const back = readHidden(await node(first))!
    expect(back.frame).toBe(frame)
    expect(back.lines.map(lineText)).toEqual([lineText(l), lineText(l)])
    expect(back.lines[0].angle).toBeCloseTo(0.03, 2)
    back.lines[0].words.forEach((w, i) => {
      expect(w.x).toBeCloseTo(l.words[i].x, 1)
      expect(w.w).toBeCloseTo(l.words[i].w, 1)
      expect(w.conf).toBe(l.words[i].conf)
    })
    expect(readHidden(await node(first, 1))).toBeNull()

    // Untouched, corrected and taken away; many times over without leaving anything behind.
    const saved = (b: Uint8Array, ocr?: Ocr) => buildPdf({ pages: [page('a', 0, { baseRotate: frame, ocr }), page('a', 1)], source: () => b, asset: () => { throw new Error() }, fonts })
    const texts = async (b: Uint8Array) => (await openPdf(b)).pages[0].text.replace(/\s+/g, ' ')
    expect((await texts(await saved(first, back))).match(/HC-50%200/g)).toHaveLength(2)
    let b = first
    for (let n = 0; n < 4; n++) {
      const o = readHidden(await node(b))!
      b = await saved(b, { frame: o.frame, conf: 90, lines: [rewriteLine(o.lines[0], `유압 실린더 HC-50×200 ${n}`), o.lines[1]] })
    }
    const t = await texts(b)
    expect([t.match(/HC-50×200 ?3/g)?.length, t.match(/HC-50%200/g)?.length]).toEqual([1, 1])
    expect(Math.abs(b.length - first.length)).toBeLessThan(200)
    const gone = await saved(b)
    expect(await texts(gone)).not.toContain('HC-50')
    expect(await texts(gone)).toBe(await texts(src))
  })
})
