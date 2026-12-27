import { strFromU8, unzipSync } from 'fflate'
import { degrees, PDFDocument, rgb } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { type OfficeKind, toOffice } from '../../src/core/convert'
import { readNumber } from '../../src/core/convert/xlsx'
import { buildPdf } from '../../src/core/writer'
import { Ttf } from '../../src/core/ttf'
import type { Obj } from '../../src/core/types'
import { font, fonts as plain, page, textObj } from './helpers'

// Named as in some files, where only the letters tell that this is the bold one.
const bold = font('NotoSansKR-Bold')
const nameless = new Ttf(bold.bytes, 'NotoSansKR-Thin')
const fonts = async () => {
  const set = await plain()
  return { ...set, chain: (family: 'sans' | 'serif', heavy: boolean) => (heavy && family === 'sans' ? [nameless] : set.chain(family, heavy)) }
}

const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

async function office(file: Uint8Array, kind: OfficeKind, joined = false) {
  const drawn: { page: number; w: number }[] = []
  let textless: Uint8Array | null = null
  const r = await toOffice({
    file, kind, joined, fonts: await fonts(), sheetName: (i) => `${i + 1}쪽`, step: async () => {},
    async open(f) {
      textless = f
      return { close() {}, picture: async (p, b) => { drawn.push({ page: p, w: b.w }); return { bytes: PIXEL, ext: 'png' } } }
    },
  })
  const parts = Object.fromEntries(Object.entries(unzipSync(r.bytes)).map(([n, b]) => [n, strFromU8(b)]))
  return { ...r, parts, drawn, textless: textless as Uint8Array | null }
}
const tags = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => m[1])

const put = (text: string, x: number, y: number, extra: object = {}): Obj => ({ ...textObj(text, extra), x, y }) as Obj
const rule = (doc: PDFDocument, n: number, a: [number, number], b: [number, number]) => doc.getPage(n).drawLine({ start: { x: a[0], y: 842 - a[1] }, end: { x: b[0], y: 842 - b[1] }, thickness: 0.7, color: rgb(0, 0, 0) })

/** Pages with a ruled table of three columns below a heading. */
async function tables(pages: string[][][], more: (n: number) => Obj[] = () => []) {
  const base = await PDFDocument.create()
  pages.forEach((rows, n) => {
    base.addPage([595, 842])
    const bottom = 150 + rows.length * 24
    for (let i = 0; i <= rows.length; i++) rule(base, n, [60, 150 + i * 24], [420, 150 + i * 24])
    for (const x of [60, 180, 300, 420]) rule(base, n, [x, 150], [x, bottom])
  })
  const src = await base.save()
  return buildPdf({
    pages: pages.map((rows, n) => page('a', n, { objects: [...rows.flatMap((r, i) => r.map((v, k) => put(v, 66 + k * 120, 154 + i * 24, { size: 10 }))), ...more(n)] })),
    mode: 'document', source: () => src, asset: () => { throw new Error() }, fonts,
  })
}

describe('Office conversion', () => {
  it('reads numbers the way a sheet needs them, and leaves codes alone', () => {
    expect(readNumber('1,234,500')?.value).toBe(1234500)
    expect(readNumber('₩12,000')?.value).toBe(12000)
    expect(readNumber('-3.5')?.value).toBe(-3.5)
    expect(readNumber('12.5%')?.value).toBeCloseTo(0.125)
    for (const code of ['010-1234-5678', '00123', '2026-12-27', 'HC-50', '1,23', '12345678901234567', '']) expect(readNumber(code)).toBeNull()
  })

  it('writes text and a table that can be edited to Word', async () => {
    const file = await tables([[['품명', '수량', '금액'], ['실린더 & 밸브', '2', '250,000']]], () => [put('견적 내용', 60, 60, { size: 20, bold: true, color: '#c00000' })])
    const { parts, tables: n } = await office(file, 'docx')
    const xml = parts['word/document.xml']
    expect(n).toBe(1)
    expect(xml.match(/<w:tc>/g)).toHaveLength(6)
    expect(tags(xml, 'w:t').join('|')).toContain('실린더 &amp; 밸브')
    const title = xml.slice(0, xml.indexOf('견적'))
    const run = title.slice(title.lastIndexOf('<w:rPr>'))
    expect(run).toContain('<w:b/>')
    expect(run.toLowerCase()).toContain('c00000')
    expect(run).toContain('w:sz w:val="40"')
    expect(xml.slice(xml.indexOf('품명')).match(/<w:b\/>/)).toBeNull()
    expect(xml).toContain('w:w="11900" w:h="16840"')
  })

  it('puts numbers into Excel cells as numbers, and all pages on one sheet when asked', async () => {
    const file = await tables([[['품명', '수량', '금액'], ['가', '2', '250,000']], [['품명', '수량', '금액'], ['나', '3', '1,000']]])
    const apart = await office(file, 'xlsx')
    expect(Object.keys(apart.parts).filter((k) => k.startsWith('xl/worksheets/sheet'))).toHaveLength(2)
    expect(apart.parts['xl/workbook.xml']).toContain('1쪽')
    expect(apart.parts['xl/worksheets/sheet1.xml']).toMatch(/<v>250000<\/v>/)
    const one = await office(file, 'xlsx', true)
    expect(Object.keys(one.parts).filter((k) => k.startsWith('xl/worksheets/sheet'))).toHaveLength(1)
    const sheet = one.parts['xl/worksheets/sheet1.xml']
    expect(sheet).toMatch(/<v>250000<\/v>/)
    expect(sheet).toMatch(/<v>1000<\/v>/)
    // The heading that the second page repeats is there once.
    expect((sheet + (one.parts['xl/sharedStrings.xml'] ?? '')).match(/품명/g)).toHaveLength(1)
  })

  it('turns repeated headers and page numbers into those of Word', async () => {
    const rows = (n: number) => [['가', String(n), '나']]
    const file = await tables([rows(1), rows(2), rows(3)], (n) => [put('공급 계약서', 60, 24, { size: 9 }), put(`${n + 1}`, 290, 805, { size: 9 }), put(`본문 ${'가나다'[n]}`, 60, 400)])
    const { parts } = await office(file, 'docx')
    const names = Object.keys(parts)
    const header = names.find((n) => /word\/header/.test(n))!
    expect(tags(parts[header], 'w:t').join('')).toBe('공급 계약서')
    expect(parts[names.find((n) => /word\/footer/.test(n))!]).toContain('PAGE')
    expect(parts['word/document.xml']).not.toContain('공급 계약서')
    expect(tags(parts['word/document.xml'], 'w:t').join('')).toContain('본문 다')
  })

  it('makes one slide per page, without the text in the background picture', async () => {
    const file = await tables([[['가', '나', '다']], [['라', '마', '바']]])
    const { parts, drawn, textless } = await office(file, 'pptx')
    expect(Object.keys(parts).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))).toHaveLength(2)
    expect(tags(parts['ppt/slides/slide2.xml'], 'a:t')).toEqual(['라', '마', '바'])
    expect(drawn.map((d) => d.page)).toEqual([0, 1])
    const { readPageText } = await import('../../src/core/pageText')
    const left = await PDFDocument.load(textless!)
    expect(left.getPages().flatMap((p) => readPageText(left.context, p.node).lines.filter((l) => l.chars.some((c) => c.ch.trim())))).toEqual([])
  })

  it('says which pages are only pictures, and reads turned pages upright', async () => {
    const doc = await PDFDocument.create()
    const img = await doc.embedPng(PIXEL)
    doc.addPage([400, 600]).drawImage(img, { x: 0, y: 0, width: 400, height: 600 })
    const turned = doc.addPage([400, 600])
    turned.setRotation(degrees(90))
    turned.drawText('Upright now', { x: 200, y: 100, size: 14, rotate: degrees(90) })
    // Lies on its side, and nothing in the file says so.
    const lying = doc.addPage([400, 600])
    for (let i = 0; i < 3; i++) lying.drawText(`Sideways line ${i}`, { x: 300 - i * 80, y: 500, size: 14, rotate: degrees(-90) })
    const { scans, parts } = await office(await doc.save(), 'docx')
    expect(scans).toEqual([0])
    expect(tags(parts['word/document.xml'], 'w:t').join('')).toContain('Upright now')
    expect(tags(parts['word/document.xml'], 'w:t').join('|')).toMatch(/Sideways line 0.*Sideways line 1.*Sideways line 2/)
    // Both of them wide, in one section.
    expect(parts['word/document.xml'].match(/w:pgSz [^>]*/g)!.map((x) => /w:w="(\d+)"/.exec(x)![1])).toEqual(['8000', '12000'])
  })

  it('rebuilds a table from the recognised text of a tilted scan', async () => {
    const angle = 0.03
    const rows = [['품목', '규격', '금액'], ['실린더', 'HC-50', '250,000'], ['밸브', 'MV-15', '98,000']]
    const lines = rows.map((r, i) => ({
      x: 60 - i * 24 * Math.sin(angle), y: 200 + i * 24 * Math.cos(angle), angle, size: 10, conf: 95,
      words: r.map((text, k) => ({ text, x: k * 120, w: text.length * 6, gap: true, conf: 95 })),
    }))
    const base = await PDFDocument.create()
    const img = await base.embedPng(PIXEL)
    base.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 })
    const src = await base.save()
    const file = await buildPdf({ pages: [page('a', 0, { ocr: { frame: 0, conf: 95, lines } })], mode: 'document', source: () => src, asset: () => { throw new Error() }, fonts })
    const { parts, tables: n, scans } = await office(file, 'xlsx')
    expect([n, scans]).toEqual([1, []])
    const sheet = parts['xl/worksheets/sheet1.xml']
    expect(sheet).toMatch(/r="C\d+"[^>]*><v>250000<\/v>/)
    expect(sheet).toMatch(/r="C\d+"[^>]*><v>98000<\/v>/)
    expect(sheet + (parts['xl/sharedStrings.xml'] ?? '')).toContain('HC-50')
  })
})
