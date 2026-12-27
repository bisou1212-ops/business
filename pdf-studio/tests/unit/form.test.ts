import { PDFDict, PDFDocument, PDFHexString, PDFName, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { blankAt, fitCell, placeIn, readSheet } from '../../src/core/blanks'
import { readPageText } from '../../src/core/pageText'
import type { Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, formPdf, makePdf, openPdf, page } from './helpers'

const N = (s: string) => PDFName.of(s)
const build = (pages: Page[], source: Record<string, Uint8Array>, mode?: 'extract') => buildPdf({ pages, source: (id) => source[id], asset: () => { throw new Error() }, fonts, mode })
/** What each page shows and holds, by field, as PDF.js sees it. */
const read = async (bytes: Uint8Array) => {
  const { pages } = await openPdf(bytes)
  const doc = await PDFDocument.load(bytes)
  const values = pages.map((p) => Object.fromEntries((p.annotations as unknown as { fieldName: string; fieldValue: unknown; buttonValue?: string }[]).map((a) => [a.fieldName + (a.buttonValue ? `=${a.buttonValue}` : ''), a.fieldValue])))
  const drawn = pages.map((p) => Object.fromEntries((p.annotations as unknown as { fieldName: string; textContent?: string[] }[]).map((a) => [a.fieldName, a.textContent?.join('|')])))
  const tree = doc.getForm().getFields().map((f) => f.getName()).sort()
  return { values, drawn, tree, doc }
}

describe('filling in a form', () => {
  it('writes every kind of field so that others read and draw the same', async () => {
    const src = { s: await formPdf({ xfa: true }) }
    const form = { 'person.name': '홍길동 Kim', memo: '첫째 줄\n둘째 줄은 길어서 칸의 너비를 넘어가므로 자동으로 바뀝니다', code: 'AB12', agree: 'Yes', pay: 'cash', city: 'Busan', langs: ['ko', 'ja'] }
    const r = await read(await build([page('s', 0, { form }), page('s', 1, { form })], src))
    expect(r.values[0]).toMatchObject({ 'person.name': '홍길동 Kim', code: 'AB12', agree: 'Yes', city: ['Busan'], langs: ['ko', 'ja'] })
    expect(r.values[0]['pay=cash']).toBe('cash')
    expect(r.values[1]).toEqual({ 'person.name': '홍길동 Kim' })
    expect([r.drawn[0]['person.name'], r.drawn[1]['person.name']]).toEqual(['홍길동 Kim', '홍길동 Kim'])
    expect(r.drawn[0].memo!.split('|').length).toBeGreaterThan(2)
    expect(r.drawn[0].code!.replace(/[| ]/g, '')).toBe('AB12')
    expect(r.tree).toEqual(['agree', 'city', 'code', 'langs', 'memo', 'pay', 'person.name'])
    const group = r.doc.getForm().getRadioGroup('pay')
    expect(group.acroField.getWidgets().map((w) => String(w.getAppearanceState()))).toEqual(['/Off', '/1'])
    const dict = r.doc.catalog.lookup(N('AcroForm'), PDFDict)
    expect(dict.has(N('XFA'))).toBe(false)
  })

  it('clears fields, and leaves those alone that were not touched', async () => {
    const src = { s: await formPdf() }
    const full = await build([page('s', 0, { form: { 'person.name': 'Kim', agree: 'Yes' } }), page('s', 1)], src)
    const kept = await read(await build([page('f', 0), page('f', 1)], { f: full }))
    expect(kept.values[0]).toMatchObject({ 'person.name': 'Kim', agree: 'Yes' })
    const r = await read(await build([page('f', 0, { form: { 'person.name': '', agree: '' } }), page('f', 1)], { f: full }))
    expect(r.values[0]).toMatchObject({ 'person.name': '', agree: 'Off' })
    expect(r.drawn[0]['person.name'] ?? '').toBe('')
  })

  it('draws the values of the other fields too when the file leaves that to the reader', async () => {
    const doc = await PDFDocument.load(await formPdf({ need: true }))
    doc.getForm().getTextField('memo').acroField.dict.set(N('V'), PDFHexString.fromText('미리 적힌 글'))
    const r = await read(await build([page('s', 0, { form: { code: '1' } }), page('s', 1)], { s: await doc.save({ updateFieldAppearances: false }) }))
    expect(r.drawn[0].memo).toBe('미리 적힌 글')
    expect(r.doc.catalog.lookup(N('AcroForm'), PDFDict).has(N('NeedAppearances'))).toBe(false)
  })

  it('makes a duplicated page a form of its own', async () => {
    const src = { s: await formPdf() }
    const r = await read(await build([page('s', 0, { form: { 'person.name': 'A', pay: 'card' } }), page('s', 0, { form: { 'person.name': 'B', pay: 'cash' } }), page('s', 1, { form: { 'person.name': 'A' } })], src))
    expect(r.values[0]).toMatchObject({ 'person.name': 'A', 'pay=card': 'card' })
    expect(r.values[1]).toMatchObject({ 'person.name_2': 'B', 'pay_2=cash': 'cash' })
    expect(r.values[2]).toEqual({ 'person.name': 'A' })
    expect(r.tree).toContain('person.name_2')
    expect(r.tree).toContain('langs_2')
    expect(r.tree).toHaveLength(14)
  })

  it('keeps fields of inserted pages usable, without those of pages left out', async () => {
    const other = await PDFDocument.load(await formPdf())
    other.getForm().getTextField('memo').setText('secret')
    const src = { base: await makePdf('Base', 1), a: await formPdf(), b: await other.save() }
    const r = await read(await build([page('base', 0), page('a', 0, { form: { 'person.name': '가' } }), page('b', 1, { form: { 'person.name': '나' } })], src))
    expect(r.values[1]).toMatchObject({ 'person.name': '가' })
    expect(Object.values(r.values[2])).toEqual(['나'])
    expect(Object.keys(r.values[2])[0]).not.toBe('person.name')
    expect(r.tree).toHaveLength(8)
    expect(JSON.stringify(r.doc.context.enumerateIndirectObjects().map(([, o]) => String(o)))).not.toContain(PDFHexString.fromText('secret').asString())
    const table = r.doc.catalog.lookup(N('AcroForm'), PDFDict).lookup(N('DR'), PDFDict).lookup(N('Font'), PDFDict)
    expect(table.keys().length).toBeGreaterThan(0)
  })

  it('draws a tick where the file has none, and turns with the field', async () => {
    const doc = await PDFDocument.load(await formPdf())
    const box = doc.getForm().getCheckBox('agree').acroField.getWidgets()[0]
    box.dict.delete(N('AP'))
    const name = doc.getForm().getTextField('code').acroField.getWidgets()[0]
    name.dict.set(N('MK'), doc.context.obj({ R: 90 }))
    name.dict.set(N('Rect'), doc.context.obj([500, 300, 520, 420]))
    const r = await read(await build([page('s', 0, { form: { agree: 'Yes', code: '12' } })], { s: await doc.save({ updateFieldAppearances: false }) }, 'extract'))
    expect(r.values[0].agree).toBe('Yes')
    const w = r.doc.getForm().getCheckBox('agree').acroField.getWidgets()[0]
    expect((w.dict.lookup(N('AP'), PDFDict).lookup(N('N'), PDFDict)).keys().map(String).sort()).toEqual(['/Off', '/Yes'])
    const ap = r.doc.getForm().getTextField('code').acroField.getWidgets()[0].getAppearances()!.normal as unknown as { dict: PDFDict }
    expect(String(ap.dict.lookup(N('BBox')))).toBe('[ 0 0 120 20 ]')
    expect(String(ap.dict.lookup(N('Matrix')))).toBe('[ 0 1 -1 0 20 0 ]')
  })
})

describe('blanks of a drawn form', () => {
  const sheet = async () => {
    const doc = await PDFDocument.create()
    const f = await doc.embedFont(StandardFonts.Helvetica)
    const p = doc.addPage([595, 842])
    // A row with a label and an empty cell: heights from the top 100 to 130.
    p.drawRectangle({ x: 50, y: 712, width: 100, height: 30, borderWidth: 1 })
    p.drawRectangle({ x: 150, y: 712, width: 300, height: 30, borderWidth: 1 })
    p.drawText('Name', { x: 60, y: 722, size: 12, font: f })
    p.drawText('Signature:', { x: 50, y: 600, size: 12, font: f })
    p.drawLine({ start: { x: 120, y: 598 }, end: { x: 300, y: 598 } })
    p.drawText('Phone: ________', { x: 50, y: 500, size: 12, font: f })
    p.drawText('Y', { x: 200, y: 400, size: 12, font: f })
    p.drawText('M', { x: 240, y: 400, size: 12, font: f })
    p.drawRectangle({ x: 50, y: 300, width: 10, height: 10, borderWidth: 1 })
    const made = await PDFDocument.load(await doc.save())
    return readSheet(readPageText(made.context, made.getPage(0).node), [1, 0, 0, 1, 0, 0], 595, 842)
  }

  it('finds cells, rules, gaps and boxes to tick', async () => {
    const s = await sheet()
    const cell = blankAt(s, 300, 115)!
    expect(cell.kind).toBe('box')
    expect(cell.box.x).toBeCloseTo(150, 0)
    expect(cell.box.w).toBeCloseTo(300, 0)
    // Next to the label in its own cell there is room as well.
    expect(blankAt(s, 120, 115)!.box.x).toBeGreaterThan(85)
    expect(blankAt(s, 70, 116)).toBeNull()
    const rule = blankAt(s, 200, 235)!
    expect([rule.kind, Math.round(rule.box.x), Math.round(rule.box.w)]).toEqual(['line', 120, 180])
    const typed = blankAt(s, 110, 339)!
    expect([typed.kind, typed.box.w > 45]).toEqual(['line', true])
    const gap = blankAt(s, 225, 438)!
    expect([gap.kind, gap.kind !== 'tick' && gap.align]).toEqual(['line', 'center'])
    expect(blankAt(s, 55, 537)!.kind).toBe('tick')
    expect(blankAt(s, 400, 700)).toBeNull()
  })

  it('keeps the text inside the cell and on the rule', async () => {
    const s = await sheet()
    expect(s.size).toBeCloseTo(12, 0)
    /** Letters half as wide as high. */
    const measure = (n: number, w: number) => (size: number) => {
      const rows = Math.max(1, Math.ceil((n * size) / 2 / w))
      return { rows, height: rows * size * 1.4 }
    }
    const fit = (blank: unknown, n: number, size = 12) => {
      const { w, cell } = placeIn(blank as never, size)
      const c = fitCell(cell, measure(n, w), 1.13)
      return { ...c, bottom: c.y + measure(n, w)(c.size).height, w }
    }
    const cell = blankAt(s, 300, 115)
    expect(fit(cell, 5)).toMatchObject({ size: 12 })
    expect(fit(cell, 5).y + 8.4).toBeCloseTo(115, 0)
    // Two smaller rows are fine as long as they stay inside.
    const long = fit(cell, 90)
    expect(long.size).toBeLessThan(12)
    expect(long.y).toBeGreaterThanOrEqual(100)
    expect(long.bottom).toBeLessThanOrEqual(130)
    const rule = blankAt(s, 200, 235)
    const line = fit(rule, 60)
    expect(line.size * 30).toBeLessThanOrEqual(line.w)
    expect(line.y + line.size * 1.13).toBeLessThan(244)
    expect(fit({ kind: 'box', align: 'left', tall: false, box: { x: 0, y: 0, w: 100, h: 12 } }, 3).size).toBeLessThan(10)
    expect(fit({ kind: 'box', align: 'left', tall: true, box: { x: 0, y: 50, w: 100, h: 90 } }, 3).y).toBe(53)
  })
})
