import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { shapes } from '../../src/core/outline'
import { type PageText, readPageText, type TextLine } from '../../src/core/pageText'
import { type EditFonts, editText, isUnchanged, layoutEdit, restyle, retype, startEdit, type TextEdit } from '../../src/core/textEdit'
import type { Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { Ttf } from '../../src/core/ttf'
import { font, fonts, openPdf, page, sans, textObj } from './helpers'

/** A page with hand-written content; F1 = Helvetica, F2 = Times, both not embedded. */
async function raw(content: string, setup?: (doc: PDFDocument) => void) {
  const doc = await PDFDocument.create()
  const p = doc.addPage([400, 300])
  const [f1, f2] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.TimesRoman)]
  p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)))
  p.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: f1.ref, F2: f2.ref } }))
  setup?.(doc)
  return doc.save()
}
async function lines(bytes: Uint8Array): Promise<PageText> {
  const doc = await PDFDocument.load(bytes)
  return readPageText(doc.context, doc.getPages()[0].node)
}
const said = (l: TextLine) => l.chars.map((c) => c.ch).join('')
const line = (t: PageText, s: string) => t.lines.find((l) => said(l).includes(s))!
const save = (a: Uint8Array, edits: TextEdit[], extra: Partial<Page> = {}, set?: Partial<EditFonts>) =>
  buildPdf({ pages: [page('a', 0, { width: 400, height: 300, edits, ...extra })], source: () => a, asset: () => { throw new Error() }, fonts: async () => ({ ...(await fonts()), ...set }) })
/** Everything the file says, decoded. */
async function dump(b: Uint8Array) {
  const doc = await PDFDocument.load(b)
  return doc.context.enumerateIndirectObjects().map(([, o]) => (o instanceof PDFRawStream ? (() => { try { return Buffer.from(decodePDFRawStream(o).decode()).toString('latin1') } catch { return '' } })() : o.toString())).join('\n')
}
const hex = (s: string) => Buffer.from(s, 'latin1').toString('hex')
const spots = async (b: Uint8Array) => (await openPdf(b)).pages[0].items.filter((i) => i.str.trim()).map((i) => [i.str, ...i.transform.map((n) => +n.toFixed(2))])

const TRICKY = `q 1 0 0 -1 0 300 cm BT /F1 12 Tf 1 0 0 -1 20 40 Tm [(Ke) 80 (rned) -250 (text)] TJ ET Q
.1 .8 .2 0 k BT /F2 10 Tf 14 TL 20 200 Td (First line) Tj (Second line) ' 1 2 (Third line) " 0 Tc 0 Tw T* (Fourth) Tj ( tail) Tj ET
BT /F1 9 Tf 80 Tz 200 100 Td (Total) Tj 60 0 Td (100) Tj /F2 9 Tf ( EUR) Tj ET`

describe('editing the original text', () => {
  it('reads lines with their look', async () => {
    const t = await lines(await raw(TRICKY))
    expect(t.lines.map(said)).toEqual(['Kerned text', 'First line', 'Second line', 'Third line', 'Fourth tail', 'Total', '100 EUR'])
    expect(t.lines.every((l) => l.editable)).toBe(true)
    const [first, amount] = [line(t, 'First'), line(t, '100')]
    expect(first.styles[0]).toMatchObject({ size: 10, color: '#e633cc' })
    expect(first.styles[0].font.name).toBe('Times-Roman')
    expect([first.x, first.y]).toEqual([20, 100])
    expect(amount.styles.map((s) => [s.font.name, s.hscale])).toEqual([['Helvetica', 0.8], ['Times-Roman', 0.8]])
    expect(line(t, 'Third').styles[0].tracking).toBeCloseTo(0.2, 2)
  })

  it('leaves every other piece of text exactly where it was', async () => {
    const a = await raw(TRICKY)
    const t = await lines(a)
    const before = await spots(a)
    for (const l of t.lines) {
      const others = await spots(await save(a, [retype(startEdit(l), 'X')]))
      const kept = before.filter((b) => Math.abs(Number(b[6]) - (300 - l.y)) > 0.1)
      for (const k of kept) expect(others.some((o) => JSON.stringify(o.slice(1)) === JSON.stringify(k.slice(1))), `${said(l)} moved ${k}`).toBe(true)
    }
  })

  it('writes with the same font, size and colour, and takes the old words out of the file', async () => {
    const a = await raw(TRICKY)
    const t = await lines(a)
    const out = await save(a, [retype(startEdit(line(t, 'Second')), 'Changed line')])
    expect((await openPdf(out)).pages[0].text).toContain('Changed line')
    const all = await dump(out)
    expect(all).not.toContain('Second')
    expect(all).not.toContain(hex('Second'))
    const again = line(await lines(out), 'Changed')
    const was = line(t, 'Second')
    expect(again.styles).toHaveLength(1)
    expect(again.styles[0]).toMatchObject({ size: was.styles[0].size, color: was.styles[0].color })
    expect(again.styles[0].font.name).toBe('Times-Roman')
    expect(again.x).toBeCloseTo(was.x, 2)
    expect(again.y).toBeCloseTo(was.y, 2)
  })

  it('keeps kerning of untouched letters', async () => {
    const t = await lines(await raw(TRICKY))
    const l = line(t, 'Kerned')
    const e = retype(startEdit(l), 'Kerned texts')
    const { placed } = layoutEdit(t, l, e, await fonts())
    l.chars.forEach((c, i) => expect(placed[i].x).toBeCloseTo(c.at, 3))
  })

  it('changes only the selected letters', async () => {
    const a = await raw(TRICKY)
    const t = await lines(a)
    const e = restyle(startEdit(line(t, 'First')), [0, 5], { color: '#0000ff', size: 20, bold: true, italic: true, font: 'serif' })
    const l = line(await lines(await save(a, [e])), 'First')
    expect(l.styles.map((s) => [s.font.name, Math.round(s.size), s.color])).toEqual([['NanumMyeongjo-Regular', 20, '#0000ff'], ['Times-Roman', 10, line(t, 'First').styles[0].color]])
  })

  it('knows when nothing changed', async () => {
    const l = line(await lines(await raw(TRICKY)), 'First')
    const e = startEdit(l)
    expect(isUnchanged(l, e)).toBe(true)
    const typed = retype(e, 'First lines')
    expect(isUnchanged(l, typed)).toBe(false)
    expect(isUnchanged(l, retype(typed, 'First line'))).toBe(true)
    const red = restyle(e, [0, 3], { color: '#ff0000' })
    expect(isUnchanged(l, red)).toBe(false)
    expect(isUnchanged(l, restyle(red, [0, 3], { color: null }))).toBe(true)
    expect(editText(retype(restyle(e, [0, 5], { size: 30 }), 'Last line'))).toBe('Last line')
    expect(retype(red, 'Last line').chars[0].s).toBe(red.chars[0].s)
  })

  it('keeps the reading order of mixed styles', async () => {
    const a = await raw('BT /F1 12 Tf 20 200 Td (One ) Tj 1 0 0 rg (two ) Tj 0 g (three ) Tj 1 0 0 rg (four) Tj ET')
    const l = line(await lines(a), 'One')
    expect(l.styles).toHaveLength(2)
    expect((await openPdf(await save(a, [retype(startEdit(l), 'One two and three four')]))).pages[0].text).toBe('One two and three four')
  })

  it('can keep the right edge', async () => {
    const t = await lines(await raw(TRICKY))
    const l = line(t, '100')
    const e = { ...retype(startEdit(l), '1,000 EUR'), anchor: 'right' as const }
    const { start, width } = layoutEdit(t, l, e, await fonts())
    expect(start + width).toBeCloseTo(l.width, 1)
    expect(start).toBeLessThan(-3)
  })

  it('edits Korean in a subset font inside a form, for one copy of the page only', async () => {
    const a = await buildPdf({ pages: [page(null, 0, { width: 400, height: 300, objects: [textObj('견적 금액 1,250원')] })], source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts })
    const t = await lines(a)
    const l = line(t, '견적')
    expect(l.styles[0].font.name).toBe('NotoSansKR-Regular')
    // Letters present in the file come from its own font.
    const same = retype(startEdit(l), '금액 견적 1,520원')
    expect(layoutEdit(t, l, same, await fonts()).substituted).toEqual([])
    // Others from the installed original, or else a similar font, which is reported.
    const other = retype(startEdit(l), '견적 합계 1,250원')
    expect(layoutEdit(t, l, other, await fonts()).substituted).toEqual(['합', '계'])
    expect(layoutEdit(t, l, other, { ...(await fonts()), installed: () => sans }).substituted).toEqual([])
    const out = await buildPdf({
      pages: [page('a', 0, { width: 400, height: 300, edits: [other] }), page('a', 0, { width: 400, height: 300, rotate: 90 })],
      source: () => a, asset: () => { throw new Error() }, fonts,
    })
    expect((await openPdf(out)).pages.map((p) => p.text)).toEqual(['견적 합계 1,250원', '견적 금액 1,250원'])
  })

  it('matches installed and similar fonts by shape, not by name', async () => {
    const [regular, bold] = [sans, font('NotoSansKR-Bold')]
    // A bold heading whose font does not say that it is bold.
    const heading = new Ttf(bold.bytes, 'Heading')
    const a = await buildPdf({
      pages: [page(null, 0, { width: 400, height: 300, objects: [textObj('사업 계획 2027')] })],
      source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts: async () => ({ ...(await fonts()), chain: () => [heading] }),
    })
    const t = await lines(a)
    const e = retype(startEdit(t.lines[0]), '사업 계획 2031')
    const set: EditFonts = { chain: (_, b) => [b ? bold : regular] }
    const used = (f: EditFonts) => layoutEdit(t, t.lines[0], e, f).placed.at(-1)!.font
    expect(used(set)).toBe(bold)
    expect(used({ ...set, installed: () => regular })).toBe(bold)
    expect(used({ ...set, installed: () => heading })).toBe(heading)
  })

  it('survives damaged outlines', () => {
    // One glyph that claims a contour whose points lie beyond the end of the file.
    const v = new DataView(new ArrayBuffer(90))
    v.setUint16(18, 1000)
    v.setUint16(64, 2) // maxp: two glyphs
    v.setUint16(72, 6) // loca (short): glyph 1 covers 12 bytes
    v.setInt16(76, 1)
    v.setUint16(86, 500)
    const { has, shape } = shapes(v, { head: 0, maxp: 60, loca: 68, glyf: 76 })
    expect(has(1)).toBe(true)
    expect(shape(1)).toBeNull()
  })

  it('does not borrow letters from another weight of the same name', async () => {
    const a = await buildPdf({
      pages: [page(null, 0, { width: 400, height: 300, objects: [textObj('사업 계획', { bold: true }), textObj('추가 조건', { y: 200 })] })],
      source: () => { throw new Error() }, asset: () => { throw new Error() },
      fonts: async () => ({ ...(await fonts()), chain: (_, bold) => [bold ? font('NotoSansKR-Bold') : sans] }),
    })
    const t = await lines(a)
    const [head, body] = [line(t, '사업'), line(t, '추가')]
    const names = t.fonts.map((f) => f.name)
    t.fonts.forEach((f) => Object.assign(f, { name: 'NotoSansKR-Thin', bold: false }))
    const { placed, substituted } = layoutEdit(t, head, retype(startEdit(head), '사업 추가'), await fonts())
    expect(new Set(names).size).toBe(2)
    expect(placed.some((x) => x.font === body.styles[0].font)).toBe(false)
    expect(substituted).toEqual(['추', '가'])
  })

  it('removes the hidden second copy of the words', async () => {
    const a = await raw('/Span <</MCID 0 /ActualText (Secret name)>> BDC BT /F1 12 Tf 20 200 Td (Secret name) Tj ET EMC BT /F1 12 Tf 20 100 Td (Other) Tj ET')
    const out = await save(a, [retype(startEdit(line(await lines(a), 'Secret')), 'Public')])
    const all = await dump(out)
    expect(all).not.toContain('Secret')
    expect(all).not.toContain(hex('Secret'))
    expect(all).toContain('MCID 0')
  })

  it('does not offer text it cannot read or place', async () => {
    const a = await raw('BT 3 Tr /F1 12 Tf 20 200 Td (scanned) Tj ET BT /F3 12 Tf 20 100 Td (unknown) Tj ET')
    expect((await lines(a)).lines).toEqual([])
  })

  it('deletes a line', async () => {
    const a = await raw(TRICKY)
    const out = await save(a, [{ ...startEdit(line(await lines(a), 'Third')), chars: [] }])
    expect((await openPdf(out)).pages[0].text).not.toContain('Third')
    expect((await openPdf(out)).pages[0].text).toContain('Fourth')
  })
})
