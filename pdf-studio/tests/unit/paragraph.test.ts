import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { type PageText, readPageText } from '../../src/core/pageText'
import { findParagraphs, mergeEdits, originalOf, type Paragraph, paragraphWith } from '../../src/core/paragraph'
import { collides, editText, isUnchanged, layoutEdit, restyle, retype, startEdit, type TextEdit } from '../../src/core/textEdit'
import { buildPdf } from '../../src/core/writer'
import { fonts, openPdf, page, textObj } from './helpers'

type Row = { t: string; x?: number; y: number; font?: string; tw?: number; op?: string }
/** Lines of Helvetica 10 at the given places, each one operator. */
async function pdf(rows: Row[]) {
  const doc = await PDFDocument.create()
  const p = doc.addPage([400, 400])
  const [f1, f2] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)]
  p.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: f1.ref, F2: f2.ref } }))
  const body = rows.map((r) => `BT ${r.op ?? ''} /${r.font ?? 'F1'} 10 Tf ${r.tw ?? 0} Tw ${r.x ?? 50} ${400 - r.y} Td (${r.t}) Tj ET`).join('\n')
  p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(body)))
  return { bytes: await doc.save(), width: (s: string, tw = 0) => f1.widthOfTextAtSize(s, 10) + tw * (s.split(' ').length - 1) }
}
async function read(bytes: Uint8Array): Promise<PageText> {
  const doc = await PDFDocument.load(bytes)
  return readPageText(doc.context, doc.getPages()[0].node)
}
const save = (a: Uint8Array, edits: TextEdit[]) =>
  buildPdf({ pages: [page('a', 0, { width: 400, height: 400, edits })], source: () => a, asset: () => { throw new Error() }, fonts })
const rowsOf = (e: TextEdit, l: ReturnType<typeof layoutEdit>) => l.rows.map((r) => e.chars.slice(r.from, r.to).map((c) => c.c).join('').trim())
const linesOf = async (b: Uint8Array) => (await read(b)).lines.map((l) => [l.chars.map((c) => c.ch).join(''), +l.x.toFixed(1), +l.y.toFixed(1)])

const TEXT = [
  { t: 'The supplier delivers the goods within eight weeks', y: 50 },
  { t: 'of the order date. If material is short, both sides', y: 64 },
  { t: 'agree on a new date and confirm it.', y: 78 },
]

describe('paragraphs', () => {
  it('finds text that runs on, and leaves lists, tables and headings alone', async () => {
    const { bytes } = await pdf([
      { t: 'Terms of delivery', y: 30, font: 'F2' },
      ...TEXT,
      { t: 'Short end.', y: 92 },
      { t: '1. The first point is short', y: 130 },
      { t: '2. The second point goes on for longer than a line and', y: 144 },
      { t: 'continues here.', x: 61, y: 158 },
      { t: 'Item', y: 200 }, { t: 'Price', x: 200, y: 200 },
      { t: 'Cylinder block', y: 214 }, { t: '340', x: 200, y: 214 },
      { t: 'Valve', y: 228 }, { t: '98', x: 200, y: 228 },
      { t: 'Introduction ........................................ 1', y: 300 },
      { t: 'Method and materials ................................ 2', y: 314 },
    ])
    const found = findParagraphs(await read(bytes)).map((p) => p.rows.map((r) => p.chars.slice(r.from, r.to).map((c) => c.ch).join('').slice(0, 10)))
    expect(found).toEqual([['The suppli', 'of the ord', 'agree on a'], ['2. The sec', 'continues ']])
  })

  it('moves words on to the next line and leaves the lines before untouched', async () => {
    const { bytes } = await pdf(TEXT)
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    expect([p.anchor, p.flow.leading, p.rows.length]).toEqual(['left', 14, 3])
    const e = retype(startEdit(p), editText(startEdit(p)).replace('both sides', 'both of the sides'))
    const l = layoutEdit(t, p, e, await fonts())
    expect(rowsOf(e, l)).toEqual(['The supplier delivers the goods within eight weeks', 'of the order date. If material is short, both of the', 'sides agree on a new date and confirm it.'])
    expect(l.rows.map((r) => r.kept)).toEqual([0, undefined, undefined])
    const out = await save(bytes, [e])
    expect(await linesOf(out)).toEqual([[TEXT[0].t, 50, 50], ['of the order date. If material is short, both of the ', 50, 64], ['sides agree on a new date and confirm it.', 50, 78]])
    // The first line is still the very operator of the original file.
    const { root } = await read(out)
    expect(Buffer.from(root.bytes).toString('latin1')).toContain(`(${TEXT[0].t}) Tj`)
    expect(Buffer.from(root.bytes).toString('latin1')).not.toContain('confirm')
  })

  it('adds and removes lines at the usual distance', async () => {
    const { bytes } = await pdf([...TEXT, { t: 'Below', y: 93 }])
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    const set = await fonts()
    const s = startEdit(p)
    const long = retype(s, `${editText(s)} Added words that need one more line.`)
    const l = layoutEdit(t, p, long, set)
    expect(l.rows.map((r) => r.y)).toEqual([0, 14, 28, 42])
    expect(collides(t, p, long, l, p.flow.lines, () => [0, 0])).toBe(true)
    const short = retype(s, 'Now a single line.')
    expect(rowsOf(short, layoutEdit(t, p, short, set))).toEqual(['Now a single line.'])
    expect((await openPdf(await save(bytes, [short]))).pages[0].text).toMatch(/^Now a single line\.\s*Below$/)
    const broken = retype(s, 'One\nTwo\n')
    expect(rowsOf(broken, layoutEdit(t, p, broken, set))).toEqual(['One', 'Two', ''])
  })

  it('pulls a word up when it fits after an edit in the next line', async () => {
    const { bytes } = await pdf([{ t: 'Text in a column whose right edge is known here', y: 50 }, { t: 'immediately the rest of the text goes on and on there', y: 64 }, { t: 'until it ends.', y: 78 }])
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    const e = retype(startEdit(p), editText(startEdit(p)).replace('immediately', 'a'))
    expect(rowsOf(e, layoutEdit(t, p, e, await fonts()))[0]).toBe('Text in a column whose right edge is known here a')
  })

  it('keeps justified text flush on both sides', async () => {
    const probe = await pdf([])
    const right = 260
    const tw = (s: string) => (right - probe.width(s)) / (s.split(' ').length - 1)
    const text = ['The supplier delivers the goods within the eight weeks', 'after the order date. If material is short, both sides', 'agree on a new date and confirm it in writing before', 'it has passed.']
    const { bytes } = await pdf(text.map((t, i) => ({ t, y: 50 + i * 14, tw: i < 3 ? tw(t) : 0 })))
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    expect(p.anchor).toBe('justify')
    expect(p.space).toBeCloseTo(0.278, 2)
    const e = retype(startEdit(p), editText(startEdit(p)).replace('the goods', 'goods and spare parts'))
    const l = layoutEdit(t, p, e, await fonts())
    expect(l.rows.length).toBeGreaterThan(3)
    for (const r of l.rows.slice(0, -1)) expect(r.x + r.width).toBeCloseTo(p.right, 1)
    expect(l.rows.at(-1)!.width).toBeLessThan(right - 20)
  })

  it('joins words split by a hyphen when they come together', async () => {
    const { bytes } = await pdf([{ t: 'Several people of the company agreed on the exam-', y: 50 }, { t: 'ple that a well-known partner had sent to them all', y: 64 }, { t: 'last week.', y: 78 }])
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    const e = retype(startEdit(p), editText(startEdit(p)).replace('Several people', 'Some'))
    const out = (await linesOf(await save(bytes, [e]))).map((l) => String(l[0]).trim())
    expect(out.join(' ')).toBe('Some of the company agreed on the example that a well-known partner had sent to them all last week.')
  })

  it('sets column, alignment and spacing', async () => {
    const { bytes } = await pdf(TEXT)
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    const s = startEdit(p)
    const set = await fonts()
    expect(isUnchanged(p, s)).toBe(true)
    const narrow = { ...s, flow: { ...s.flow!, width: 120 } }
    expect(isUnchanged(p, narrow)).toBe(false)
    const l = layoutEdit(t, p, narrow, set)
    expect(l.rows.length).toBeGreaterThan(5)
    expect(Math.max(...l.rows.map((r) => r.width))).toBeLessThanOrEqual(120.5)
    const wide = layoutEdit(t, p, { ...s, flow: { ...s.flow!, leading: 20 } }, set)
    expect(wide.rows.map((r) => [r.y, r.kept])).toEqual([[0, 0], [20, undefined], [40, undefined]])
    const right = layoutEdit(t, p, { ...s, anchor: 'right' }, set)
    for (const r of right.rows) expect(r.x + r.width).toBeCloseTo(p.right, 1)
    // Larger letters need more room.
    const big = restyle(s, [0, s.chars.length], { size: 20 })
    const b = layoutEdit(t, p, big, set)
    expect(b.rows[1].y).toBeCloseTo(28, 3)
  })

  it('edits Korean across lines, with the colours of single words', async () => {
    const a = await buildPdf({
      pages: [page(null, 0, { width: 400, height: 400, objects: [textObj('본 계약은 공급자와 구매자 사이에 체결되며 납기는 발주일로부터 여덟 주 이내로 한다 다만 상황에 따라 협의하여 조정할 수 있다', { w: 260, h: 80 })] })],
      source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts,
    })
    const t = await read(a)
    const [p] = findParagraphs(t)
    expect(p.rows.length).toBeGreaterThan(2)
    const s = startEdit(p)
    const at = editText(s).indexOf('구매자')
    const e = retype(restyle(s, [at, at + 3], { color: '#ff0000' }), editText(s).replace('공급자와', '공급자와 이용자 그리고'))
    const u = await read(await save(a, [e]))
    expect(u.lines.map((l) => l.chars.map((c) => c.ch).join('')).join('')).toBe(editText(e))
    const red = u.lines.flatMap((l) => l.chars.filter((c) => l.styles[c.style].color === '#ff0000').map((c) => c.ch)).join('')
    expect(red).toBe('구매자')
  })

  it('takes edits of single lines along, and can wrap a lone line', async () => {
    const { bytes } = await pdf([...TEXT, { t: 'Note', y: 200 }])
    const t = await read(bytes)
    const [p] = findParagraphs(t)
    const second = t.lines.find((l) => l.y === 64)!
    const line = restyle(retype(startEdit(second), second.chars.map((c) => c.ch).join('').replace('order', 'purchase')), [0, 2], { color: '#ff0000' })
    const merged = mergeEdits(p as Paragraph, startEdit(p), [line])
    expect(editText(merged)).toBe(editText(startEdit(p)).replace('order', 'purchase'))
    expect(merged.styles.map((x) => x.color)).toEqual([null, '#ff0000'])
    expect(mergeEdits(p as Paragraph, startEdit(p), [])).toEqual(startEdit(p))

    const note = paragraphWith(t, t.lines.at(-1)!.id)!
    expect(note.rows).toHaveLength(1)
    expect(note.flow.width).toBeCloseTo(300, 1)
    const e = retype(startEdit(note), `Note ${'word '.repeat(30)}`)
    expect(layoutEdit(t, note, e, await fonts()).rows.length).toBeGreaterThan(2)
    expect(originalOf(t, e.line, e.flow!.lines)).toBe(note)
  })
})
