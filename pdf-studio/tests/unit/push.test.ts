import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { type PageText, readPageText } from '../../src/core/pageText'
import { findParagraphs } from '../../src/core/paragraph'
import { planPush } from '../../src/core/push'
import { reflow } from '../../src/core/reflow'
import type { Page } from '../../src/core/types'
import { cutOff, editText, layoutEdit, retype, startEdit, type TextEdit } from '../../src/core/textEdit'
import { buildPdf } from '../../src/core/writer'
import { fonts, page, samples } from './helpers'

const BODY = ['The supplier delivers the goods within eight weeks', 'of the order date. If material is short, both sides', 'agree on a new date and confirm it.']
const MORE = ' Added words that surely need one more line of text here.'
const at = (t: string, x: number, y: number) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`
const body = (x: number, y: number) => BODY.map((t, i) => at(t, x, y - i * 14)).join('\n')

async function pdf(content: string, form?: string) {
  const doc = await PDFDocument.create()
  const p = doc.addPage([600, 400])
  const f1 = await doc.embedFont(StandardFonts.Helvetica)
  const Font = { F1: f1.ref }
  const XObject = form ? { X1: doc.context.register(doc.context.stream(form, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 40], Resources: { Font } })) } : {}
  p.node.set(PDFName.of('Resources'), doc.context.obj({ Font, XObject }))
  p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)))
  p.node.set(PDFName.of('Annots'), doc.context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [50, 246, 90, 258], QuadPoints: [50, 258, 90, 258, 50, 246, 90, 246] }, { Type: 'Annot', Subtype: 'Link', Rect: [50, 340, 90, 350] }]))
  return doc.save()
}
const read = async (b: Uint8Array) => {
  const doc = await PDFDocument.load(b)
  return readPageText(doc.context, doc.getPages()[0].node)
}
const longer = (t: PageText, i = 0, more = MORE) => {
  const e = startEdit(findParagraphs(t)[i])
  return retype(e, editText(e) + more)
}
const save = (a: Uint8Array, edits: TextEdit[]) =>
  buildPdf({ pages: [page('a', 0, { width: 600, height: 400, edits })], source: () => a, asset: () => { throw new Error() }, fonts })
const where = (t: PageText) => Object.fromEntries(t.lines.map((l) => [l.chars.map((c) => c.ch).join('').trim(), +(400 - l.y).toFixed(1)]))
const boxes = (t: PageText) => t.paths.map((p) => [p.box[0], 400 - p.box[3], p.box[2], 400 - p.box[1]].map((n) => +n.toFixed(1)))

describe('making room', () => {
  it('moves text, rules, pictures and links, but not the footer', async () => {
    const a = await pdf(`${body(50, 350)}
${at('Next', 50, 300)} BT /F1 10 Tf 12 TL 50 280 Td (Two) ' ET
50 262 200 1 re f 0 0 1 RG 50 250 m 120 250 l S
q 1 0 0 1 50 190 cm /X1 Do Q ${at('Page 1', 250, 50)}`, at('In form', 5, 10))
    const t = await read(a)
    const u = await read(await save(a, [longer(t)]))
    expect(where(t)).toMatchObject({ Next: 300, Two: 268, 'In form': 200, 'Page 1': 50 })
    expect(where(u)).toMatchObject({ [BODY[0]]: 350, Next: 286, Two: 254, 'In form': 186, 'Page 1': 50 })
    expect(boxes(u)).toEqual([[50, 248, 250, 249], [50, 236, 120, 236]])
    const doc = await PDFDocument.load(await save(a, [longer(t)]))
    const annots = doc.getPages()[0].node.lookup(PDFName.of('Annots'), PDFArray)
    const nums = (i: number, k: string) => annots.lookup(i, PDFDict).lookup(PDFName.of(k), PDFArray).asArray().map((n) => (n as PDFNumber).asNumber())
    expect(nums(0, 'Rect')).toEqual([50, 232, 90, 244])
    expect(nums(0, 'QuadPoints')).toEqual([50, 244, 90, 244, 50, 232, 90, 232])
    expect(nums(1, 'Rect')).toEqual([50, 340, 90, 350])
  })

  it('stretches frames, side lines and clipping around the text', async () => {
    const a = await pdf(`40 310 260 60 re S 45 305 m 45 365 l S q 42 312 256 56 re W n ${body(50, 350)} Q q 40 200 300 90 re W n ${at('Next', 50, 280)} Q`)
    const t = await read(a)
    const u = await read(await save(a, [longer(t)]))
    expect(boxes(u)).toEqual([[40, 296, 300, 370], [45, 291, 45, 365], [42, 298, 298, 368], [40, 200, 340, 276]])
    expect(where(u).Next).toBe(266)
  })

  it('moves what touches the last line whole', async () => {
    const a = await pdf(`${body(50, 350)} 50 319.5 100 1.5 re f 60 280 80 41 re S ${at('Next', 65, 290)}`)
    const t = await read(a)
    const u = await read(await save(a, [longer(t)]))
    expect(boxes(u)).toEqual([[50, 305.5, 150, 307], [60, 266, 140, 307]])
  })

  it('grows a table row by no more than it needs', async () => {
    const rule = (y: number) => `50 ${y} 500 0.5 re f`
    const table = (rows: number) => `${rule(365)} ${body(55, 350)} ${Array.from({ length: rows }, (_, i) => at(`Side ${i}`, 400, 350 - i * 14)).join(' ')} ${rule(270)} ${at('Below', 55, 255)} ${at('Right', 400, 255)}`
    const three = await pdf(table(3))
    let t = await read(three)
    expect(where(await read(await save(three, [longer(t)])))).toMatchObject({ 'Side 2': 322, Below: 241, Right: 241 })
    // The cell beside it is longer already: there is room.
    const five = await pdf(table(5))
    t = await read(five)
    expect(where(await read(await save(five, [longer(t)])))).toMatchObject({ 'Side 4': 294, Below: 255 })
  })

  it('moves only its own column', async () => {
    const col = (x: number) => `${body(x, 350)} ${body(x, 296)}`
    const a = await pdf(`${col(40)} ${col(320)}`)
    const t = await read(a)
    const e = longer(t)
    const x = t.lines.find((l) => l.id === e.line)!.x
    const u = await read(await save(a, [e]))
    const ys = (from: number) => u.lines.filter((l) => Math.abs(l.x - from) < 1).map((l) => Math.round(400 - l.y))
    expect(ys(x)).toEqual([350, 336, 322, 308, 282, 268, 254])
    expect(ys(x === 40 ? 320 : 40)).toEqual([350, 336, 322, 296, 282, 268])
  })

  it('adds up, uses free space further down, and says when there is none', async () => {
    const a = await pdf(`${body(50, 370)} ${body(50, 310)} ${at('After', 50, 250)} ${at('Total', 50, 150)}`)
    const t = await read(a)
    const both = await read(await save(a, [longer(t, 0), longer(t, 1)]))
    expect(where(both)).toMatchObject({ After: 222 })
    const set = await fonts()
    const full = await pdf(`${body(50, 370)} ${Array.from({ length: 21 }, (_, i) => at(`Row ${i}`, 50, 320 - i * 14)).join(' ')}`)
    const f = await read(full)
    const plan = planPush(f, [longer(f)], set)
    expect([plan.empty, plan.blocked.size]).toEqual([true, 1])
    expect(where(await read(await save(full, [longer(f)])))).toMatchObject({ 'Row 0': 320 })
    const off = longer(t)
    off.flow = { ...off.flow!, push: false }
    expect(planPush(t, [off], set)).toMatchObject({ empty: true, blocked: new Set() })
  })

  it('grows a form that holds the text, also on a rotated page', async () => {
    for (const [cm, turn] of [['1 0 0 1 0 0 cm', 0], ['0 1 -1 0 420 0 cm', 90]] as const) {
      const doc = await PDFDocument.create()
      const p = doc.addPage(turn ? [420, 600] : [600, 420])
      p.node.set(PDFName.of('Rotate'), PDFNumber.of(turn))
      const f1 = await doc.embedFont(StandardFonts.Helvetica)
      const Resources = doc.context.obj({ Font: { F1: f1.ref } })
      const inner = `${body(50, 350)} ${at('Inside', 50, 300)} 40 290 300 90 re S`
      const form = doc.context.register(doc.context.stream(inner, { Type: 'XObject', Subtype: 'Form', BBox: [30, 285, 400, 390], Resources }))
      p.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: f1.ref }, XObject: { X1: form } }))
      p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`q ${cm} /X1 Do ${at('Under', 50, 250)} Q`)))
      const a = await doc.save()
      const t = await read(a)
      const u = await read(await save(a, [longer(t)]))
      const down = (x: PageText, name: string) => {
        const l = x.lines.find((k) => k.chars.map((c) => c.ch).join('').trim() === name)!
        return -(l.x * l.up[0] + l.y * l.up[1])
      }
      for (const name of ['Inside', 'Under']) expect(down(u, name) - down(t, name)).toBeCloseTo(14, 1)
      const size = (x: PageText) => { const b = x.units[0].box; return [b[2] - b[0], b[3] - b[1]] }
      const [w, h] = size(t)
      expect(size(u).map(Math.round)).toEqual((turn ? [w + 14, h] : [w, h + 14]).map(Math.round))
    }
  })

  it('writes new lines after the backgrounds painted for each line', async () => {
    const white = (y: number) => `1 g 40 ${y - 3} 400 14 re f 0 g`
    const a = await pdf([...BODY.map((s, i) => `${white(350 - i * 14)} ${at(s, 50, 350 - i * 14)}`), white(308), at('Next', 50, 290)].join('\n'))
    const t = await read(a)
    for (const push of [true, false]) {
      const e = startEdit(findParagraphs(t)[0])
      const s = editText(e)
      const next = retype(e, `${s.slice(0, 13)}${MORE}${s.slice(12)}`)
      const u = await read(await save(a, [{ ...next, flow: { ...next.flow!, push } }]))
      const order = u.lines.flatMap((l) => l.chars.flatMap((c) => (c.glyph && c.ch.trim() ? [[c.glyph.show.index, c.glyph.x, c.glyph.y]] : [])))
      expect(u.lines).toHaveLength(5)
      for (const [i, x, y] of order) for (const p of u.paths) if (p.cover && p.ops[0] > i) expect(x > p.box[0] && x < p.box[2] && y - 2 > p.box[1] && y - 2 < p.box[3]).toBe(false)
    }
  })

  it('notices text that leaves its cell', async () => {
    const t = await read(await pdf(`q 40 310 300 60 re W n ${body(50, 350)} Q`))
    const p = findParagraphs(t)[0]
    const set = await fonts()
    expect(cutOff(p, layoutEdit(t, p, startEdit(p), set))).toBe(false)
    expect(cutOff(p, layoutEdit(t, p, longer(t), set))).toBe(true)
  })

  it('takes objects of the user along and back', async () => {
    const a = await pdf(`${body(50, 350)} ${at('Next', 50, 300)}`)
    const t = await read(a)
    const set = await fonts()
    for (const frame of [0, 90] as const) {
      const p = page('a', 0, { width: 600, height: 400, objects: samples(frame).map((o) => ({ ...o, x: frame ? 275 : 100, y: 105, w: 20, h: 20 })) })
      const go = (from: Page, edits?: TextEdit[]) => reflow([from], [{ ...from, edits }], p.id, () => t, set).pages[0]
      const moved = go(p, [longer(t)])
      expect([moved.objects[4].x - p.objects[4].x, moved.objects[4].y - 105].map(Math.round)).toEqual(frame ? [-14, 0] : [0, 14])
      expect(go(moved).objects.map((o) => [o.x, o.y].map(Math.round))).toEqual(p.objects.map((o) => [o.x, o.y]))
    }
  })
})
