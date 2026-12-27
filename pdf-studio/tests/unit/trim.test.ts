import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { toOffice } from '../../src/core/convert'
import { markObjects } from '../../src/core/marks'
import { readHidden } from '../../src/core/ocrWrite'
import { cropFile, visibleBox } from '../../src/core/pageTree'
import { onPage, readPageText } from '../../src/core/pageText'
import { common, fitMargins, inkMargins, marginsOf, shownBox, trimPage } from '../../src/core/trim'
import type { Page, Rot } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, makePdf, openPdf, page, textObj } from './helpers'

const cut = { top: 30, right: 10, bottom: 50, left: 20 }
const build = (src: Uint8Array, pages: Page[], more = {}) => buildPdf({ pages, source: () => src, asset: () => { throw new Error() }, fonts, ...more })
const load = async (b: Uint8Array) => (await PDFDocument.load(b)).getPages()

describe('여백 자르기', () => {
  it.each([0, 90, 180, 270] as Rot[])('%i도 돌린 쪽에서도 보이는 대로 자르고, 다시 돌려도 같은 곳이 남는다', (rotate) => {
    const p = trimPage(page('a', 0, { width: 600, height: 400, rotate }), cut)
    const m = marginsOf(p)
    for (const k of ['top', 'right', 'bottom', 'left'] as const) expect(m[k]).toBeCloseTo(cut[k])
    const [w, h] = rotate % 180 ? [400, 600] : [600, 400]
    expect(shownBox(p)).toMatchObject({ x: 20, y: 30, w: w - 30, h: h - 80 })
    const turned = marginsOf({ ...p, rotate: ((rotate + 90) % 360) as Rot })
    expect(turned.right).toBeCloseTo(30)
    expect(turned.top).toBeCloseTo(20)
    expect(trimPage(p, null)).toEqual(page('a', 0, { id: p.id, width: 600, height: 400, rotate }))
  })
  it('쪽이 사라질 만큼은 자르지 않는다', () => {
    const m = fitMargins({ top: 500, bottom: 500, left: -5, right: 0 }, 300, 400)
    expect(m.top + m.bottom).toBeCloseTo(400 - 28)
    expect(m.left).toBe(0)
    expect(common([cut, { top: 5, right: 40, bottom: 60, left: 0 }])).toEqual({ top: 5, right: 10, bottom: 50, left: 0 })
  })
  it('저장하면 보이는 영역만 바뀌고 넣은 글과 번호, 책갈피는 제자리에 있다', async () => {
    const src = await makePdf('A', 1, { size: [600, 400] })
    const marks = { header: ['', '', ''], footer: ['', '{쪽}', ''], font: 'sans', bold: false, size: 10, color: '#000000', top: 20, bottom: 20, side: 20, start: 7, all: true } as Page['marks']
    const plain = page('a', 0, { width: 600, height: 400, objects: [textObj('넣은 글', { x: 100, y: 100 })] })
    const p = { ...trimPage(plain, cut), marks }
    const [no] = markObjects([p], 0, (await fonts()).chain)
    expect(no.y + no.h).toBeCloseTo(400 - 50 - 20)
    expect(no.x + no.w / 2).toBeCloseTo((20 + 590) / 2)
    const list = [{ id: 'b', title: 'B', depth: 0, page: p.id, x: null, y: 120 }]
    const out = await build(src, [p], { bookmarks: list })
    expect(visibleBox((await load(out))[0].node)).toEqual({ x: 20, y: 50, w: 570, h: 320 })
    const [a, b] = await Promise.all([out, await build(src, [plain])].map((x) => openPdf(x)))
    const place = (o: typeof a) => o.pages[0].items.find((i) => i.str.includes('넣은'))!.transform
    expect(place(a)).toEqual(place(b))
    // The same file when the cropping is left out.
    expect(visibleBox((await load(await build(src, [p], { whole: true })))[0].node)).toMatchObject({ w: 600, h: 400 })
    const later = await cropFile(await build(src, [p], { whole: true }), [p.trim])
    expect(visibleBox((await load(later))[0].node)).toEqual({ x: 20, y: 50, w: 570, h: 320 })
  })
  it('인식한 글자는 자른 뒤에도 같은 자리에서 다시 읽힌다', async () => {
    const src = await makePdf('A', 1, { size: [600, 400] })
    const ocr: Page['ocr'] = { frame: 0, conf: 90, lines: [{ x: 60, y: 100, angle: 0, size: 12, conf: 90, words: [{ text: '계약서', x: 0, w: 36, gap: false }] }] }
    const out = await build(src, [trimPage(page('a', 0, { width: 600, height: 400, ocr }), cut)])
    const back = readHidden((await load(out))[0].node)!
    expect(back.lines[0].words[0].text).toBe('계약서')
    expect([back.lines[0].x, back.lines[0].y].map((v) => +v.toFixed(1))).toEqual([40, 70])
    // And once more, from the cropped file.
    const again = await build(out, [trimPage(page('a', 0, { width: 570, height: 320, ocr: back }), { top: 10, right: 0, bottom: 0, left: 10 })])
    expect(readHidden((await load(again))[0].node)!.lines[0].x).toBeCloseTo(30, 1)
  })
  it('잘려 나간 글은 Word 파일로 옮기지 않는다', async () => {
    const doc = await PDFDocument.create()
    const f = await doc.embedFont(StandardFonts.Helvetica)
    const p = doc.addPage([600, 400])
    p.drawText('Secret header', { x: 50, y: 380, size: 10, font: f })
    p.drawText('Body text', { x: 50, y: 200, size: 10, font: f })
    p.node.set(PDFName.of('CropBox'), doc.context.obj([0, 0, 600, 360]))
    const file = await doc.save()
    const read = await PDFDocument.load(file)
    expect(onPage(readPageText(read.context, read.getPages()[0].node)).lines).toHaveLength(1)
    const { bytes } = await toOffice({ file, kind: 'docx', joined: false, fonts: await fonts(), sheetName: String, step: async () => {}, open: async () => ({ picture: async () => null, close() {} }) } as never)
    const { unzipSync, strFromU8 } = await import('fflate')
    const xml = strFromU8(unzipSync(bytes)['word/document.xml'])
    expect(xml).toContain('Body text')
    expect(xml).not.toContain('Secret')
  })
})

describe('내용 재기', () => {
  const [W, H] = [400, 600]
  const paper = (v = 255) => new Uint8ClampedArray(W * H * 4).fill(v)
  const ink = (d: Uint8ClampedArray, x: number, y: number, w: number, h: number, v = 0) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) d.fill(v, (j * W + i) * 4, (j * W + i) * 4 + 3)
    return d
  }
  it('내용 둘레의 빈 곳을 잰다', () => {
    expect(inkMargins(ink(paper(), 40, 80, 200, 300), W, H, false)).toEqual({ top: 80, left: 40, right: 160, bottom: 220 })
    expect(inkMargins(paper(), W, H, false)).toBeNull()
    // A hairline counts, also on coloured paper.
    expect(inkMargins(ink(paper(200), 40, 80, 1, 300, 170), W, H, false)).toMatchObject({ top: 80, left: 40 })
  })
  it('스캔의 먼지와 가장자리 그림자는 내용으로 치지 않는다', () => {
    const d = ink(ink(ink(ink(paper(235), 80, 120, 200, 300), 0, 0, 8, H, 60), 20, 20, 2, 2, 90), 0, 0, W, 6, 40)
    for (let i = 0; i < d.length; i += 4) if ((i * 7919) % 13 < 6) d[i] -= 12
    expect(inkMargins(d, W, H, true)).toEqual({ top: 120, left: 80, right: 120, bottom: 180 })
  })
})
