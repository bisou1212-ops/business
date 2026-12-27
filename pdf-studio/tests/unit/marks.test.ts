import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { applyMarks, coversText, takenBy, edgeLines, findOldMarks, inheritMarks, markObjects, type Marks, numberOf, stamp } from '../../src/core/marks'
import { readPageText } from '../../src/core/pageText'
import { findParagraphs } from '../../src/core/paragraph'
import { reflow } from '../../src/core/reflow'
import { editText, retype, startEdit } from '../../src/core/textEdit'
import type { Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, makePdf, openPdf, page } from './helpers'

const marks = (extra: Partial<Marks> = {}): Marks => ({
  header: ['', '', ''], footer: ['', '- {쪽} / {전체} -', ''], font: 'sans', bold: false, size: 10, color: '#333333', top: 28, bottom: 28, side: 56, start: 1, all: true, ...extra,
})
const at = (t: string, x: number, y: number) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`
async function pdf(...contents: string[]) {
  const doc = await PDFDocument.create()
  const f1 = await doc.embedFont(StandardFonts.Helvetica)
  for (const c of contents) {
    const p = doc.addPage([600, 400])
    p.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: f1.ref } }))
    p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(c)))
  }
  return doc.save()
}
const read = async (b: Uint8Array) => {
  const doc = await PDFDocument.load(b)
  return doc.getPages().map((p) => readPageText(doc.context, p.node))
}
const said = (t: Awaited<ReturnType<typeof read>>[number]) => [...t.lines].sort((a, b) => a.y - b.y).map((l) => l.chars.map((c) => c.ch).join('').trim())
const write = async (bytes: Uint8Array, pages: Page[]) => {
  const set = await fonts()
  return buildPdf({ pages: stamp(pages, set.chain), source: () => bytes, asset: () => { throw new Error() }, fonts })
}
const small = (n: number) => Array.from({ length: n }, (_, i) => page('a', i, { width: 600, height: 400 }))

describe('page numbers', () => {
  it('follow the place of the page', () => {
    let pages = applyMarks(small(5), marks({ start: 3 }), (i) => i > 0)
    expect(pages[0].marks).toBeUndefined()
    expect([1, 4].map((i) => numberOf(pages, i))).toEqual([{ n: 3, total: 6 }, { n: 6, total: 6 }])
    pages = [pages[0], pages[4], pages[1], ...inheritMarks(pages, [page(null, 0)])]
    expect([1, 2, 3].map((i) => numberOf(pages, i).n)).toEqual([3, 4, 5])
    // Marks for some pages only are not spread to others.
    expect(inheritMarks(applyMarks(small(2), marks({ all: false }), () => true), [page(null, 0)])[0].marks).toBeUndefined()
  })

  it('are written upright at the bottom, whatever way the page is turned', async () => {
    const bytes = await makePdf('A', 2, { rotate: 90 })
    const pages = applyMarks([page('a', 0, { baseRotate: 90 }), page('a', 1, { baseRotate: 90, rotate: 270 })], marks(), () => true)
    const out = await openPdf(await write(bytes, pages))
    expect(out.pages.map((p) => p.text)).toEqual([expect.stringContaining('- 1 / 2 -'), expect.stringContaining('- 2 / 2 -')])
    const [a, b] = await Promise.all([1, 2].map(async (n) => {
      const p = await out.pdf.getPage(n)
      const v = p.getViewport({ scale: 1 })
      const it = out.pages[n - 1].items.find((x) => x.str.startsWith('- '))!
      const [x, y] = v.convertToViewportPoint(it.transform[4], it.transform[5])
      return { w: v.width, h: v.height, x, y }
    }))
    for (const p of [a, b]) {
      expect(p.h - p.y).toBeGreaterThan(28)
      expect(p.h - p.y).toBeLessThan(42)
      expect(Math.abs(p.x - p.w / 2)).toBeLessThan(40)
    }
    expect(a.w).toBeGreaterThan(a.h)
  })

  it('stand on the right line for each side, and a long footer grows upwards', async () => {
    const { chain } = await fonts()
    const long = '아주 긴 꼬리말 '.repeat(20)
    const [p] = applyMarks([page('a', 0)], marks({ header: ['회사', '', '{Page}'], footer: ['', long, ''] }), () => true)
    const list = markObjects([p], 0, chain)
    expect(list.map((o) => [o.text, o.align])).toEqual([['회사', 'left'], ['1', 'right'], [long, 'center']])
    expect(list[2].h).toBeGreaterThan(20)
    expect(list[2].y + list[2].h).toBeCloseTo(842 - 28, 3)
  })
})

describe('numbers the file already has', () => {
  const body = (n: number) => `${at('Contract', 250, 380)} ${at(`Text of page ${n}`, 50, 300)} ${at('12', 50, 200)}`
  const file = () => pdf(...[4, 5, 6].map((n) => `${body(n)} ${at(`- ${n} -`, 290, 20)}`))

  it('are found, taken out and brought back', async () => {
    const bytes = await file()
    const old = findOldMarks((await read(bytes)).map(edgeLines))
    expect(old.map((o) => [o.numbers.length, o.all.length])).toEqual([[1, 2], [1, 2], [1, 2]])
    let pages = applyMarks(small(3), marks(), () => true, (i) => old[i].numbers)
    let t = await read(await write(bytes, pages))
    expect(said(t[1])).toEqual(['Contract', 'Text of page 5', '12', '- 2 / 3 -'])
    pages = applyMarks(pages, marks(), () => true, (i) => old[i].all)
    t = await read(await write(bytes, pages))
    expect(said(t[1])).toEqual(['Text of page 5', '12', '- 2 / 3 -'])
    pages = applyMarks(pages, null, () => false)
    expect(pages.every((p) => !p.edits && !p.marks)).toBe(true)
    expect(said((await read(await write(bytes, pages)))[1])).toEqual(said((await read(bytes))[1]))
  })

  it('are found in files that were put together, too', async () => {
    const bytes = await pdf(...[1, 1, 2].map((n) => `${at('Text', 50, 300)} ${at(`- ${n} -`, 290, 20)}`))
    expect(findOldMarks((await read(bytes)).map(edgeLines)).map((o) => o.numbers.length)).toEqual([1, 1, 1])
  })

  it('do not take the text of pages that look alike for a header', async () => {
    const same = Array.from({ length: 6 }, (_, i) => at(`Row ${'abcdef'[i]}`, 50, 390 - i * 8)).join(' ')
    expect(findOldMarks((await read(await pdf(same, same))).map(edgeLines)).map((o) => o.all.length)).toEqual([0, 0])
  })

  it('tells when new marks would cover text', async () => {
    const [t] = await read(await file())
    const { chain } = await fonts()
    const over = (m: Marks, gone: boolean) => coversText(applyMarks(small(1), m, () => true, gone ? () => findOldMarks([edgeLines(t)])[0].all : undefined), 0, takenBy(t), chain)
    expect(over(marks({ bottom: 14 }), false)).toBe(true)
    expect(over(marks({ bottom: 14 }), true)).toBe(false)
    expect(over(marks({ bottom: 50 }), false)).toBe(false)
  })

  it('are not mistaken for other numbers', async () => {
    // Amounts at the same height that do not count up, and a line of the text itself.
    const bytes = await pdf(...[120, 80, 95].map((n) => `${at(`Sum ${n}`, 50, 300)} ${at(`${n}`, 290, 60)} ${at(`Paid in ${n} days`, 50, 40)}`))
    expect(findOldMarks((await read(bytes)).map(edgeLines)).map((o) => o.numbers.length)).toEqual([0, 0, 0])
  })

  it('include those written here before', async () => {
    const plain = await pdf(at('One', 50, 300), at('Two', 50, 300))
    const once = await write(plain, applyMarks(small(2), marks({ header: ['회사', '', ''] }), () => true))
    const old = findOldMarks((await read(once)).map(edgeLines))
    expect(old.map((o) => [o.numbers.length, o.all.length])).toEqual([[1, 2], [1, 2]])
    const twice = await write(once, applyMarks(small(2), marks({ start: 7 }), () => true, (i) => old[i].all))
    expect((await read(twice)).map(said)).toEqual([['One', '- 7 / 8 -'], ['Two', '- 8 / 8 -']])
  })

  it('leave lines alone that the user has edited', async () => {
    const bytes = await file()
    const [t] = await read(bytes)
    const old = findOldMarks((await read(bytes)).map(edgeLines))
    const mine = retype(startEdit(t.lines.find((l) => l.y > 370)!), 'Mine')
    const [p] = applyMarks([{ ...small(1)[0], edits: [mine] }], marks(), () => true, () => old[0].all)
    expect(p.edits!.filter((e) => e.line === mine.line).map(editText)).toEqual(['Mine'])
  })
})

it('gives pages added for an overflow their number, and keeps running text clear of header and footer', async () => {
  const text = ['The supplier delivers the goods within eight weeks', 'of the order date. If material is short, both sides', 'agree on a new date and confirm it.'].map((s, i) => at(s, 50, 370 - i * 14)).join(' ')
  const bytes = await pdf(text)
  const texts = await read(bytes)
  const set = await fonts()
  const start = applyMarks(small(1), marks({ header: ['Company', '', ''] }), () => true)
  const e0 = startEdit(findParagraphs(texts[0])[0])
  const edits = [retype(e0, editText(e0) + ' More words for one more line of text here.'.repeat(60))]
  const { pages } = reflow(start, [{ ...start[0], edits }], start[0].id, (p) => (p.src ? texts[p.index] : null), set)
  expect(pages.length).toBeGreaterThan(2)
  const out = await read(await write(bytes, pages))
  out.forEach((t, i) => {
    const lines = [...t.lines].sort((a, b) => a.y - b.y)
    expect(said(t).at(-1)).toBe(`- ${i + 1} / ${pages.length} -`)
    const own = lines.slice(i ? 1 : 0, -1).filter((l) => !l.chars.map((c) => c.ch).join('').startsWith('Company'))
    if (i) expect(own[0].y - own[0].size).toBeGreaterThan(lines[0].y)
    expect(own.at(-1)!.y).toBeLessThan(lines.at(-1)!.y - 10)
  })
})
