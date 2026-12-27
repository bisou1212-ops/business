import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { type Bookmark, insertByPage, moveTo, placeAt, prune, remove, shownAt, step, tidy, within } from '../../src/core/bookmarks'
import { findHeadings, headingRows } from '../../src/core/headings'
import { readPageText } from '../../src/core/pageText'
import type { Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { readBookmarks } from '../../src/services/bookmarks'
import { fonts, makePdf, openPdf, page } from './helpers'

const bm = (id: string, depth: number, to: string | null = id, extra: Partial<Bookmark> = {}): Bookmark => ({ id, title: id, depth, page: to, x: null, y: null, ...extra })
const show = (l: Bookmark[]) => l.map((b) => '-'.repeat(b.depth) + b.id).join(' ')
const list = [bm('a', 0), bm('b', 1), bm('c', 2), bm('d', 1), bm('e', 0)]

describe('책갈피 편집', () => {
  it('아래 것들과 함께 옮긴다', () => {
    expect(show(moveTo(list, 'b', 'e', 'after'))).toBe('a -d e b -c')
    expect(show(moveTo(list, 'e', 'b', 'inside'))).toBe('a -b --c --e -d')
    expect(show(moveTo(list, 'd', 'a', 'before'))).toBe('d a -b --c e')
    expect(moveTo(list, 'a', 'c', 'inside')).toBe(list)
    expect(moveTo(list, 'e', 'a', 'after')).toBe(list)
  })
  it('한 칸씩 옮기고 단계를 바꾼다', () => {
    expect(show(step(list, 'd', 'up'))).toBe('a -d -b --c e')
    expect(show(step(list, 'b', 'down'))).toBe('a -d -b --c e')
    expect(show(step(list, 'e', 'in'))).toBe('a -b --c -d -e')
    expect(show(step(list, 'b', 'out'))).toBe('a -d b -c e')
    for (const [id, way] of [['a', 'up'], ['e', 'down'], ['b', 'in'], ['a', 'out']] as const) expect(step(list, id, way)).toBe(list)
  })
  it('지우고, 비는 단계를 메운다', () => {
    expect(show(remove(list, 'b'))).toBe('a -d e')
    expect(show(tidy([bm('x', 2), bm('y', 3), bm('z', 1)]))).toBe('x -y z')
  })
  it('쪽이 없어지면 함께 없애고, 남은 것이 달린 책갈피는 그리로 잇는다', () => {
    const has = (gone: string[]) => (p: string) => !gone.includes(p)
    expect(show(prune(list, has(['c'])))).toBe('a -b -d e')
    const kept = prune(list, has(['a', 'b']))
    expect(show(kept)).toBe('a -b --c -d e')
    expect(kept[0].page).toBe('c')
    expect(prune(list, has([]))).toBe(list)
    expect(show(within([bm('h', 0, null), bm('i', 1), bm('j', 0, null), bm('k', 0)], has(['i'])))).toBe('k')
  })
  it('새 책갈피는 쪽 순서에 맞는 자리에 넣는다', () => {
    const order = (p: string) => 'abcde'.indexOf(p)
    expect(show(insertByPage([bm('a', 0), bm('b', 1), bm('e', 0)], [bm('n', 0, 'c')], order))).toBe('a -b n e')
  })
  it('돌린 쪽에서도 같은 곳을 가리킨다', () => {
    for (const rot of [0, 90, 180, 270] as const) expect(shownAt(placeAt(120, rot, 595, 842), rot, 595, 842)).toBeCloseTo(120)
  })
})

const read = async (bytes: Uint8Array, ids: Page[]) => {
  const { pdf } = await openPdf(bytes)
  return readBookmarks(pdf as never, ids, 's')
}
const build = (pages: Page[], src: Record<string, Uint8Array>, bookmarks?: Bookmark[], mode?: 'extract') =>
  buildPdf({ pages, source: (id) => src[id], asset: () => { throw new Error('none') }, fonts, bookmarks, mode })

describe('책갈피 저장', () => {
  it('제목, 단계, 위치, 모양을 저장하고 다시 읽는다', async () => {
    const a = await makePdf('A', 3)
    const pages = [page('a', 0), page('a', 1), page('a', 2), page(null, 0)]
    const made = [
      bm('제1장 총칙 (안)', 0, pages[0].id, { y: 100, bold: true, color: '#ff0000' }), bm('1.1', 1, pages[1].id, { closed: true }), bm('1.1.1', 2, pages[2].id, { y: 42.5, x: 10 }),
      bm('누리집', 0, null, { url: 'https://example.com/a(b)' }), bm('빈 쪽', 0, pages[3].id, { italic: true }),
    ]
    const bytes = await build(pages, { a }, made)
    const back = await read(bytes, pages)
    expect(back.map((b) => [b.title, b.depth, b.page, b.y, !!b.bold, !!b.italic, !!b.closed, b.color])).toEqual([
      ['제1장 총칙 (안)', 0, pages[0].id, 100, true, false, false, '#ff0000'], ['1.1', 1, pages[1].id, 0, false, false, true, undefined], ['1.1.1', 2, pages[2].id, 42.5, false, false, false, undefined],
      ['누리집', 0, null, null, false, false, false, undefined], ['빈 쪽', 0, pages[3].id, 0, false, true, false, undefined],
    ])
    expect(back[3].url).toContain('https://example.com/a')
    const doc = await PDFDocument.load(bytes)
    const root = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict)
    expect(String(root.get(PDFName.of('Count')))).toBe('4')
    expect(String(root.lookup(PDFName.of('First'), PDFDict).get(PDFName.of('Count')))).toBe('1')
    expect(String(doc.catalog.get(PDFName.of('PageMode')))).toBe('/UseOutlines')
    // Emptied again.
    const none = await build(pages.slice(0, 3), { a: bytes }, [])
    const { catalog } = await PDFDocument.load(none)
    expect(catalog.has(PDFName.of('Outlines')) || catalog.has(PDFName.of('PageMode'))).toBe(false)
  })

  it('이름으로 된 위치와 보기 방식, 다른 동작을 지킨다', async () => {
    const doc = await PDFDocument.load(await makePdf('A', 3))
    const { context: ctx } = doc
    const N = PDFName.of
    const [i1, i2, i3] = [ctx.nextRef(), ctx.nextRef(), ctx.nextRef()]
    const root = ctx.register(ctx.obj({ Type: 'Outlines', First: i1, Last: i3, Count: 3 }))
    doc.catalog.set(N('Dests'), ctx.obj({ here: [doc.getPage(2).ref, 'FitH', 700] }))
    ctx.assign(i1, ctx.obj({ Title: PDFString.of('named'), Parent: root, Next: i2, Dest: 'here' }))
    ctx.assign(i2, ctx.obj({ Title: PDFString.of('go'), Parent: root, Prev: i1, Next: i3, A: { S: 'GoTo', D: [doc.getPage(1).ref, 'Fit'] } }))
    ctx.assign(i3, ctx.obj({ Title: PDFHexString.fromText('다른 파일'), Parent: root, Prev: i2, A: { S: 'GoToR', F: PDFString.of('other.pdf'), D: [0, 'Fit'] } }))
    doc.catalog.set(N('Outlines'), root)
    const a = await doc.save()
    const pages = [page('s', 0), page('s', 1), page('s', 2)]
    const list = await read(a, pages)
    expect(list.map((b) => [b.title, b.page, b.y, b.view?.name])).toEqual([['named', pages[2].id, 142, 'FitH'], ['go', pages[1].id, null, 'Fit'], ['다른 파일', null, null, undefined]])
    // As the first file and as one that is added to another.
    for (const front of [[], [page('z', 0)]]) {
      const all = [...front, ...pages]
      const bytes = await build(all, { s: a, z: await makePdf('Z', 1) }, [bm('new', 0, pages[0].id), ...list])
      expect((await read(bytes, all)).slice(1).map((b) => [b.title, b.page, b.y, b.view?.name])).toEqual(list.map((b) => [b.title, b.page, b.y, b.view?.name]))
      const back = await PDFDocument.load(bytes)
      const last = back.catalog.lookup(N('Outlines'), PDFDict).lookup(N('Last'), PDFDict).lookup(N('A'), PDFDict)
      expect([String(last.get(N('S'))), last.lookup(N('F'), PDFString).asString(), last.lookup(N('D'), PDFArray).size()]).toEqual(['/GoToR', 'other.pdf', 2])
    }
    // Extracted: only what leads to pages that are there.
    const part = await build([pages[1]], { s: a }, within(list, (id) => id === pages[1].id), 'extract')
    expect((await read(part, [pages[1]])).map((b) => b.title)).toEqual(['go', '다른 파일'])
  })
})

describe('제목 찾기', () => {
  const rowsOf = async (draw: (p: { text: (s: string, y: number, size?: number, bold?: boolean, x?: number) => void }, n: number) => void, count: number) => {
    const doc = await PDFDocument.create()
    const [plain, heavy] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)]
    for (let n = 1; n <= count; n++) {
      const p = doc.addPage([595, 842])
      draw({ text: (s, y, size = 10, bold = false, x = 50) => p.drawText(s, { x, y, size, font: bold ? heavy : plain }) }, n)
      for (let k = 0; k < 12; k++) p.drawText(`Ordinary words that fill the page as line number ${k} of it`, { x: 50, y: 400 - k * 15, size: 10, font: plain })
    }
    const back = await PDFDocument.load(await doc.save())
    return findHeadings(back.getPages().flatMap((p, i) => headingRows(readPageText(back.context, p.node), i)), count)
  }
  it('크기, 굵기, 번호로 제목과 단계를 정하고 머리말, 차례, 본문은 뺀다', async () => {
    const found = await rowsOf(({ text }, n) => {
      text('Annual report 2026', 810, 14, true)
      text(`Chapter ${n} Results`, 740, 20, true)
      text(`${n}.1 Sales figures`, 700, 13, true)
      text(`Bold remark on ${'abcd'[n - 1]}`, 680, 10, true)
      if (n === 1) text('Chapter 2 Results ........................ 2', 640, 13)
      text('This is a bold sentence that is far too long to be a heading at all.', 620, 10, true)
    }, 4)
    expect(found.map((h) => `${h.page}${'-'.repeat(h.depth)}${h.title}`).slice(0, 6)).toEqual(['0Chapter 1 Results', '0-1.1 Sales figures', '0--Bold remark on a', '1Chapter 2 Results', '1-2.1 Sales figures', '1--Bold remark on b'])
    expect(found).toHaveLength(12)
    expect(found[0].y).toBeGreaterThan(70)
    expect(found[0].y).toBeLessThan(842 - 740)
  })
  it('두 줄 제목은 하나로 잇고, 제목이 없으면 비운다', async () => {
    const found = await rowsOf(({ text }, n) => { if (n === 1) { text('A title that goes on', 740, 20); text('over a second line', 716, 20) } }, 2)
    expect(found.map((h) => h.title)).toEqual(['A title that goes on over a second line'])
    expect(await rowsOf(() => {}, 1)).toEqual([])
  })
})
