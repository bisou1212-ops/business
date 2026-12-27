import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { mayHaveKept, pictureOf, takeOff } from '../../src/core/keep'
import { type Marks, stamp } from '../../src/core/marks'
import type { Asset, Obj, Page } from '../../src/core/types'
import type { Watermark } from '../../src/core/watermark'
import { type BuildInput, buildPdf } from '../../src/core/writer'
import { fonts, makePdf, openPdf, page, samples, textObj } from './helpers'

const N = (s: string) => PDFName.of(s)
// Two pixels: half see-through red and solid blue.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DQwMDw/z8ADX4DfuoeFyEAAAAASUVORK5CYII='), (c) => c.charCodeAt(0))
const marks: Marks = { header: ['회사', '', ''], footer: ['', '- {쪽} / {전체} -', ''], font: 'sans', bold: false, size: 10, color: '#333333', top: 30, bottom: 30, side: 40, start: 1, all: true }
const mark = (extra: Partial<Watermark> = {}): Watermark => ({ kind: 'text', text: '대외비', font: 'sans', bold: true, color: '#cc0000', image: null, opacity: 0.3, angle: 45, scale: 0.6, place: 'center', under: false, all: true, ...extra })

const assets = new Map<string, Asset>([['p', { bytes: PNG, mime: 'image/png', width: 2, height: 1 }]])
const save = async (pages: Page[], source: Uint8Array, extra: Partial<BuildInput> = {}) =>
  buildPdf({ pages: stamp(pages, (await fonts()).chain), source: () => source, asset: (id) => assets.get(id)!, fonts, editable: true, ...extra })
const off = (bytes: Uint8Array, how: 'all' | 'objects' = 'all') => {
  let n = 0
  return takeOff(bytes, how, (a) => (assets.set(`new${n}`, a), `new${n++}`))
}
const bare = (list: Obj[]) => list.map(({ id: _, ...o }) => o)
const change = async (bytes: Uint8Array, fn: (doc: PDFDocument) => void) => {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  fn(doc)
  return doc.save()
}
const rich = (): Page[] => [
  page('s', 0, { objects: [textObj('첫 "글" \\ 漢字\n둘째 줄'), ...samples().filter((o) => o.type !== 'signature'), { id: 'i', type: 'image', asset: 'p', frame: 0, x: 300, y: 300, w: 80, h: 40, opacity: 0.5 }], marks, watermark: mark() }),
  page('s', 1, { rotate: 90, objects: [textObj('돌린 쪽', { frame: 90 })], marks, watermark: mark({ under: true }) }),
]

describe('다시 열어 고치기', () => {
  it('넣은 것을 그대로 되돌려 받고, 남은 파일은 원본과 같다', async () => {
    const source = await makePdf('A', 2)
    const pages = rich()
    const saved = await save(pages, source)
    expect(mayHaveKept(saved)).toBe(true)
    expect(mayHaveKept(source)).toBe(false)
    const r = (await off(saved))!
    const [a, b] = [r.pages.get(0)!, r.pages.get(1)!]
    // On screen and in the file highlights lie below the other annotations.
    expect(bare(a.objects).filter((o) => o.type !== 'image')).toEqual(bare(pages[0].objects).filter((o) => o.type !== 'image'))
    expect(bare(b.objects)).toEqual(bare(pages[1].objects))
    expect([a.marks, b.marks]).toEqual([marks, marks])
    expect(a.marks).toBe(b.marks)
    expect([a.watermark, b.watermark]).toEqual([mark(), mark({ under: true })])
    const rest = await openPdf(r.bytes)
    expect(rest.pages.map((p) => p.text.trim())).toEqual(['A-1', 'A-2'])
    expect(rest.pages.flatMap((p) => p.annotations)).toEqual([])
    // Saved once more, nothing piles up and nothing is lost.
    const again = await save(pages.map((p, i) => ({ ...p, src: 's', index: i, ...r.pages.get(i) })), r.bytes)
    expect(Math.abs(again.length - saved.length)).toBeLessThan(saved.length * 0.03)
    const [x, y] = [await openPdf(saved), await openPdf(again)]
    expect(y.pages.map((p) => p.text)).toEqual(x.pages.map((p) => p.text))
  })
  it('투명한 그림을 화소 그대로 되살린다', async () => {
    const saved = await save(rich(), await makePdf('A', 2))
    const r = (await off(saved))!
    const image = r.pages.get(0)!.objects.find((o) => o.type === 'image')!
    const made = assets.get((image as { asset: string }).asset)!
    expect([made.mime, made.width, made.height]).toEqual(['image/png', 2, 1])
    const doc = await PDFDocument.create()
    const pixels = async (bytes: Uint8Array) => {
      const ref = await doc.embedPng(bytes)
      await ref.embed()
      const s = doc.context.lookup(ref.ref) as PDFStream
      return [s, s.dict.lookup(N('SMask'))].map((o) => pictureOf(o as PDFStream)?.bytes.length ?? 0)
    }
    expect(await pixels(made.bytes)).toEqual(await pixels(PNG))
  })
  it('다른 프로그램이 바꾼 것은 되살리지 않는다', async () => {
    const saved = await save(rich(), await makePdf('A', 2))
    const annots = (doc: PDFDocument) => (doc.getPage(0).node.lookup(N('Annots')) as PDFArray).asArray().map((a) => doc.context.lookup(a, PDFDict))
    const of = (doc: PDFDocument, type: string) => annots(doc).find((d) => d.lookup(N('Subtype')) === N(type))!
    const bytes = await change(saved, (doc) => {
      of(doc, 'Square').set(N('C'), doc.context.obj([0, 0, 1]))
      of(doc, 'Circle').set(N('Popup'), doc.context.obj({}))
      of(doc, 'Text').set(N('Contents'), PDFHexString.fromText('바뀐 메모'))
    })
    const r = (await off(bytes))!
    const objects = r.pages.get(0)!.objects
    expect(objects.some((o) => o.type === 'rect' || o.type === 'ellipse')).toBe(false)
    expect(objects.find((o) => o.type === 'note')).toMatchObject({ text: '바뀐 메모' })
    expect((await openPdf(r.bytes)).pages[0].annotations.map((a: { subtype: string }) => a.subtype).sort()).toEqual(['Circle', 'Square'])
    // Content added over it later stays on top, so nothing beneath may come loose.
    const over = await change(saved, (doc) => doc.getPage(0).drawText('x', { x: 5, y: 5 }))
    expect((await off(over))!.pages.get(0)!.objects.some((o) => o.type === 'text')).toBe(false)
  })
  it('쪽 번호가 달라질 문서에서는 번호를 그대로 둔다', async () => {
    const saved = await save(rich(), await makePdf('A', 2))
    const cut = await change(saved, (doc) => doc.removePage(0))
    const r = (await off(cut))!
    expect(r.pages.get(0)!.marks).toBeUndefined()
    expect((await openPdf(r.bytes)).pages[0].text).toContain('- 2 / 2 -')
    // Pages of an extract keep the numbers they had, for good.
    const part = await save(rich(), await makePdf('A', 2), { mode: 'extract' })
    expect((await off(part))!.pages.get(0)!.marks).toBeUndefined()
    // Joined to other pages, only the objects can be changed, and only where nothing lies over them.
    const joined = (await off(saved, 'objects'))!
    expect(joined.pages.get(1)).toEqual({ objects: [expect.objectContaining({ text: '돌린 쪽' })] })
    expect(joined.pages.get(0)!.objects.some((o) => o.type === 'text')).toBe(false)
  })
  it('서명은 떼어 낼 수 없고, 그 밑에 있는 것도 그대로 둔다', async () => {
    const sign = samples().find((o) => o.type === 'signature')!
    const saved = await save([page('s', 0, { objects: [textObj('서명 밑'), textObj('떨어진 글', { y: 500 }), sign, textObj('서명 위')] })], await makePdf('A', 1))
    const r = (await off(saved))!
    expect(r.pages.get(0)!.objects.map((o) => (o as { text: string }).text)).toEqual(['서명 위'])
    expect((await openPdf(r.bytes)).pages[0].text).toContain('서명 밑')
  })
  it('자른 쪽은 자르기 전으로 되돌릴 수 있고 넣은 것은 제자리에 있다', async () => {
    const trim = { x: 40, y: 60, w: 400, h: 700 }
    const p = page('s', 0, { trim, objects: [textObj('글'), ...samples().filter((o) => o.type === 'rect')] })
    const saved = await save([p], await makePdf('A', 1))
    expect((await openPdf(saved)).pages[0].view.slice(2).map((n: number, i: number) => n - (i ? 82 : 40))).toEqual([400, 700])
    const r = (await off(saved))!
    const got = r.pages.get(0)!
    expect(got.trim).toEqual(trim)
    expect(bare(got.objects)).toEqual(bare(p.objects))
    expect((await openPdf(r.bytes)).pages[0].view).toEqual([0, 0, 595, 842])
    // Cropped further elsewhere, the size stays as it is there and the objects move with it.
    const other = await change(saved, (doc) => doc.getPage(0).setCropBox(100, 100, 300, 600))
    const moved = (await off(other))!.pages.get(0)!
    expect(moved.trim).toBeUndefined()
    expect(moved.objects[0]).toMatchObject({ x: p.objects[0].x - 100, y: p.objects[0].y - 142 })
  })
  it('기록 없이 만들 때는 아무것도 남기지 않는다', async () => {
    const bytes = await save(rich(), await makePdf('A', 2), { editable: false })
    expect(mayHaveKept(bytes)).toBe(false)
  })

  it('망가지거나 꾸며 낸 정보는 가져오지 않고 그림은 그대로 둔다', async () => {
    const source = await makePdf('A', 1)
    const wrong: Partial<Obj>[] = [{ x: Number.NaN }, { text: 5 as never }, { color: 'url(//x)' }, { size: 0 }, { frame: 45 as never }, { type: 'redact' }, { align: 'x' as never }]
    for (const w of wrong) {
      const saved = await save([page('s', 0, { objects: [{ ...textObj('글'), ...w } as Obj] })], source).catch(() => null)
      if (saved) expect((await off(saved))?.pages.get(0)?.objects ?? []).toEqual([])
    }
    expect((await off(await save([page('s', 0, { objects: [textObj('글')] })], source)))!.pages.get(0)!.objects).toHaveLength(1)
  })
})
