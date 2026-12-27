import { PDFDocument, rgb } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { align } from '../../src/core/compare/align'
import type { Obj, Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { compareFiles } from './compareHelpers'
import { fonts, page, textObj } from './helpers'

const put = (text: string, x: number, y: number, extra: object = {}): Obj => ({ ...textObj(text, extra), x, y, w: 480, h: 20 }) as Obj
type Draw = (p: ReturnType<PDFDocument['getPage']>, n: number) => void
async function make(pages: Obj[][], draw: Draw = () => {}, more: Partial<Page> = {}) {
  const base = await PDFDocument.create()
  pages.forEach((_, n) => draw(base.addPage([595, 842]), n))
  const src = await base.save()
  return buildPdf({ pages: pages.map((objects, n) => page('a', n, { objects, ...more })), mode: 'document', source: () => src, asset: () => { throw new Error() }, fonts })
}
const lines = (list: string[], y = 80, x = 60) => list.map((t, i) => put(t, x, y + i * 22))
const said = (c: { kind: string; before: string; after: string }) => [c.kind, c.before, c.after]
const PROSE = ['계약 기간은 2026년 1월 1일부터 12월 31일까지로 한다.', '대금은 1,200,000원으로 하며 매월 말일에 지급한다.', '갑과 을은 서로 협력하여 업무를 수행한다.', '분쟁이 생기면 서울중앙지방법원을 관할로 한다.']

describe('pairing sequences', () => {
  it('finds the longest common part, also in very long lists', () => {
    expect([...align(Int32Array.of(1, 2, 3, 4), Int32Array.of(1, 3, 9, 4))]).toEqual([0, -1, 1, 3])
    const a = Int32Array.from({ length: 60000 }, (_, i) => (i * 7919) % 5003)
    const b = Int32Array.from([...a.slice(0, 20000), -1, -2, ...a.slice(20100)])
    const r = align(a, b)
    expect(r.filter((v) => v < 0).length).toBe(100)
    expect(r.every((v, i) => v < 0 || a[i] === b[v])).toBe(true)
  })
})

describe('comparing documents', () => {
  it('finds nothing in the same document', async () => {
    const f = await make([lines(PROSE), lines(PROSE.map((l) => `둘째 ${l}`))], (p) => p.drawRectangle({ x: 50, y: 300, width: 200, height: 80, color: rgb(0.2, 0.5, 0.8) }))
    const r = await compareFiles([f, f])
    expect(r.changes).toEqual([])
    expect(r.rows).toEqual([[0, 0], [1, 1]])
  })

  it('names changed words, with their places', async () => {
    const next = [PROSE[0].replace('12월', '6월'), PROSE[1].replace('1,200,000원', '1,500,000원'), PROSE[2], `${PROSE[3]} 단, 합의하면 따로 정한다.`]
    const r = await compareFiles([await make([lines(PROSE)]), await make([lines(next)])])
    expect(r.changes.map(said)).toEqual([['text', '12월', '6월'], ['text', '1,200,000원으로', '1,500,000원으로'], ['text', '', '단, 합의하면 따로 정한다.']])
    const [, price, added] = r.changes
    expect(price.a[0].box.y).toBeGreaterThan(95)
    expect(price.a[0].box.y).toBeLessThan(110)
    expect(price.a[0].box.x).toBeGreaterThan(80)
    expect(added.a).toEqual([])
    expect(added.at[0]!.page).toBe(0)
  })

  it('takes no notice of lines that break elsewhere or text that has moved', async () => {
    const all = PROSE.join(' ')
    const narrow = (n: number) => all.match(new RegExp(`.{1,${n}}(\\s|$)`, 'g'))!.map((s) => s.trim())
    const r = await compareFiles([await make([lines(narrow(30))]), await make([lines(narrow(22), 140, 90)])])
    expect(r.changes).toEqual([])
  })

  it('knows an added page, and a passage that has moved', async () => {
    const pages = ['가격', '일정', '품질', '보증'].map((k) => lines(PROSE.map((l, i) => `${k} ${i + 1}조 ${l}`)))
    const added = lines(['새로 넣은 쪽입니다.', '여기에는 부속 합의가 들어갑니다.'])
    const r = await compareFiles([await make(pages), await make([pages[0], added, ...pages.slice(1)])])
    expect(r.rows).toEqual([[0, 0], [null, 1], [1, 2], [2, 3], [3, 4]])
    expect(r.changes.map((c) => c.after)).toEqual(['새로 넣은 쪽입니다. 여기에는 부속 합의가 들어갑니다.'])
    const s = [...PROSE.slice(1), PROSE[0]]
    const m = await compareFiles([await make([lines(PROSE)]), await make([lines(s)])])
    expect(m.changes.map((c) => c.kind)).toEqual(['moved'])
  })

  it('reports a header once and leaves page numbers alone', async () => {
    const body = (k: number) => lines(PROSE.map((l) => `${k}장 ${l}`), 200)
    const doc = (head: string, n: number, from = 1) => Array.from({ length: n }, (_, i) => [put(head, 60, 30), put(`- ${i + from} -`, 280, 800), ...body(i + 1)])
    const r = await compareFiles([await make(doc('2025년 사업 계획', 4)), await make(doc('2026년 사업 계획', 4, 3))])
    expect(r.changes.map(said)).toEqual([['text', '2025년 사업 계획', '2026년 사업 계획']])
    expect(r.changes[0].edge).toBe(true)
  })

  it('sees other colours and sizes', async () => {
    const other = [put(PROSE[0], 60, 80, { color: '#c00000' }), ...lines(PROSE).slice(1, 3), put(PROSE[3], 60, 146, { size: 18 })]
    const r = await compareFiles([await make([lines(PROSE)]), await make([other])])
    expect(r.changes.map((c) => [c.kind, c.looks!.map((l) => l.what)])).toEqual([['style', ['color']], ['style', ['size']]])
  })

  it('sees pictures that were added, removed or changed, also below text that has grown', async () => {
    const box = (x: number, y: number, c = rgb(0.1, 0.4, 0.8)): Draw => (p) => {
      p.drawRectangle({ x, y: 842 - y - 60, width: 100, height: 60, color: c })
      p.drawLine({ start: { x: 60, y: 842 - y - 90 }, end: { x: 400, y: 842 - y - 90 }, thickness: 1 })
    }
    const text = (more: string[], y: number) => [...lines([...PROSE, ...more]), put('그림 아래의 글', 60, y)]
    const a = await make([text([], 270)], box(60, 200))
    const pushed = await compareFiles([a, await make([text(['한 줄이 늘었습니다.'], 300)], box(60, 230))])
    expect(pushed.changes.map((c) => c.kind)).toEqual(['text'])
    const colour = await compareFiles([a, await make([text([], 270)], box(60, 200, rgb(0.9, 0.2, 0.1)))])
    expect(colour.changes.map((c) => [c.kind, c.a.length, c.b.length])).toEqual([['picture', 1, 1]])
    const { x, y, w, h } = colour.changes[0].b[0].box
    for (const [v, e] of [[x, 60], [y, 200], [w, 100], [h, 60]]) expect(Math.abs(v - e)).toBeLessThan(8)
    const gone = await compareFiles([a, await make([text([], 270)], (p) => p.drawLine({ start: { x: 60, y: 552 }, end: { x: 400, y: 552 }, thickness: 1 }))])
    expect(gone.changes.map((c) => [c.kind, c.a.length, c.b.length])).toEqual([['picture', 1, 0]])
  })

  it('misses nothing that only looks like a header', async () => {
    const rows = (v: string[]) => lines(['점검표', '항목 확인', '온도 20.0', '온도 20.0', ...v], 40)
    const a = await make([rows(['압력 1.5']), rows(['압력 1.5']), rows(['압력 1.5'])])
    const r = await compareFiles([a, await make([rows(['압력 1.5']), rows(['압력 1.7']), lines(['점검표', '항목 확인', '온도 20.0', '압력 1.5'], 40)])])
    expect(r.changes.map(said)).toEqual([['text', '1.5 온도 20.0', '1.7']])
  })

  it('compares scans as pictures and says so', async () => {
    const { createCanvas } = await import('@napi-rs/canvas')
    const scan = async (extra: boolean) => {
      const c = createCanvas(595, 842)
      const g = c.getContext('2d')
      g.fillStyle = '#fff'
      g.fillRect(0, 0, 595, 842)
      g.fillStyle = '#222'
      for (let i = 0; i < 20; i++) g.fillRect(60, 60 + i * 30, 300 + (i % 5) * 30, 8)
      if (extra) g.fillRect(400, 700, 80, 60)
      const d = await PDFDocument.create()
      d.addPage([595, 842]).drawImage(await d.embedPng(c.toBuffer('image/png')), { x: 0, y: 0, width: 595, height: 842 })
      return d.save()
    }
    const r = await compareFiles([await scan(false), await scan(true)])
    expect(r.blind).toEqual([[0], [0]])
    expect(r.changes.map((c) => c.kind)).toEqual(['picture'])
    expect((await compareFiles([await scan(true), await scan(true)])).changes).toEqual([])
  })

  it('compares a changed table cell by cell', async () => {
    const grid: Draw = (p) => {
      for (let i = 0; i <= 3; i++) p.drawLine({ start: { x: 60, y: 700 - i * 24 }, end: { x: 420, y: 700 - i * 24 }, thickness: 0.7 })
      for (const x of [60, 180, 300, 420]) p.drawLine({ start: { x, y: 700 }, end: { x, y: 628 }, thickness: 0.7 })
    }
    const rows = (v: string[][]) => v.flatMap((r, i) => r.map((t, k) => put(t, 66 + k * 120, 146 + i * 24, { size: 10 })))
    const a = [['품목', '수량', '금액'], ['볼트', '100', '12,000'], ['너트', '100', '8,000']]
    const b = [['품목', '수량', '금액'], ['볼트', '100', '15,000'], ['너트', '120', '9,600']]
    // The second one written column by column.
    const turned = [0, 1, 2].flatMap((k) => b.map((r, i) => put(r[k], 66 + k * 120, 146 + i * 24, { size: 10 })))
    const r = await compareFiles([await make([rows(a)], grid), await make([turned], grid)])
    expect(r.changes.map(said).sort()).toEqual([['text', '100', '120'], ['text', '12,000', '15,000'], ['text', '8,000', '9,600']])
  })
})
