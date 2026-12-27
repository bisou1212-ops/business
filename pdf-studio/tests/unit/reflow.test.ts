import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, StandardFonts } from 'pdf-lib'
import { beforeAll, describe, expect, it } from 'vitest'
import { type PageText, readPageText } from '../../src/core/pageText'
import { findParagraphs } from '../../src/core/paragraph'
import { planPush } from '../../src/core/push'
import { reflow, type TextOf } from '../../src/core/reflow'
import { type EditFonts, editText, retype, startEdit, type TextEdit } from '../../src/core/textEdit'
import type { Page } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, openPdf, page, samples } from './helpers'

const BODY = ['The supplier delivers the goods within eight weeks', 'of the order date. If material is short, both sides', 'agree on a new date and confirm it.']
const MORE = ' Added words that surely need one more line of text here.'
const at = (t: string, x: number, y: number) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`
const body = (x: number, y: number) => BODY.map((t, i) => at(t, x, y - i * 14)).join('\n')
const rows = (name: string, n: number, top: number, step = 20) => Array.from({ length: n }, (_, i) => at(`${name} ${i}`, 50, top - i * step)).join('\n')
/** Header and footer are the same on every page, apart from the number. */
const frame = (n: number) => `${at('Contract A', 250, 380)} ${at(`- ${n} -`, 290, 20)}`

async function pdf(...contents: string[]) {
  const doc = await PDFDocument.create()
  const f1 = await doc.embedFont(StandardFonts.Helvetica)
  for (const c of contents) {
    const p = doc.addPage([600, 400])
    p.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: f1.ref } }))
    p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(c)))
  }
  return doc
}
const readAll = async (b: Uint8Array) => {
  const doc = await PDFDocument.load(b)
  return doc.getPages().map((p) => readPageText(doc.context, p.node))
}
const said = (t: PageText) => [...t.lines].sort((a, b) => a.y - b.y).map((l) => l.chars.map((c) => c.ch).join('').trim())
const heights = (t: PageText) => Object.fromEntries(t.lines.map((l) => [l.chars.map((c) => c.ch).join('').trim(), +(400 - l.y).toFixed(1)]))

let set: EditFonts
beforeAll(async () => void (set = await fonts()))

/** A document as the app holds it. */
async function open(bytes: Uint8Array) {
  const texts = await readAll(bytes)
  const textOf: TextOf = (p) => (p.src ? texts[p.index] : null)
  let pages: Page[] = texts.map((_, i) => page('a', i, { width: 600, height: 400 }))
  return {
    texts,
    textOf,
    get pages() { return pages },
    set pages(p) { pages = p },
    edit(n: number, change: (e: TextEdit) => TextEdit, i = 0) {
      const id = pages.filter((p) => p.src)[n].id
      const cur = pages.find((p) => p.id === id)!
      const e = change(startEdit(findParagraphs(texts[n])[i]))
      const next = pages.map((p) => (p.id === id ? { ...p, edits: [...(cur.edits ?? []).filter((x) => x.line !== e.line), e] } : p))
      pages = reflow(pages, next, id, textOf, set).pages
    },
    save: (list = pages) => buildPdf({ pages: list, source: () => bytes, asset: () => { throw new Error() }, fonts }),
  }
}
const add = (s: string) => (e: TextEdit) => retype(e, editText(e) + s)

describe('running over to the next page', () => {
  it('goes below the header of the next page and moves its content down', async () => {
    const d = await open(await (await pdf(`${frame(1)} ${body(50, 350)} ${rows('Row', 13, 300)}`, `${frame(2)} ${rows('Next', 5, 350)}`)).save())
    d.edit(0, add(MORE.repeat(2)))
    expect(d.pages).toHaveLength(2)
    const [a, b] = await readAll(await d.save())
    expect(said(a)[0]).toBe('Contract A')
    expect(said(a).at(-1)).toBe('- 1 -')
    expect(said(a).at(-2)).toBe('Row 11')
    expect(said(b)).toEqual(['Contract A', 'Row 12', 'Next 0', 'Next 1', 'Next 2', 'Next 3', 'Next 4', '- 2 -'])
    expect(heights(b)['Row 12']).toBeCloseTo(350, 0)
    expect(heights(b)['Next 0'] - heights(b)['Next 4']).toBeCloseTo(80, 1)
    // What is gone from a page is gone from the file, not just out of sight.
    expect((await openPdf(await d.save())).pages.map((p) => p.text.includes('Row 12'))).toEqual([false, true])
    // Back to the original text, everything returns.
    d.edit(0, (e) => e)
    expect(d.pages.map((p) => p.flow)).toEqual([undefined, undefined])
  })

  it('runs on through full pages and adds one at the end', async () => {
    const full = (n: number, name: string) => `${frame(n)} ${rows(name, 16, 350)}`
    const d = await open(await (await pdf(`${frame(1)} ${body(50, 350)} ${rows('A', 13, 300)}`, full(2, 'B'), full(3, 'C'))).save())
    d.edit(0, add(MORE.repeat(2)))
    expect(d.pages).toHaveLength(4)
    expect(d.pages[3]).toMatchObject({ src: null, flow: { auto: true } })
    const all = await readAll(await d.save())
    const lines = all.flatMap(said).filter((s) => /^[ABC] \d/.test(s))
    // Nothing lost, nothing twice, all in order.
    expect(lines).toEqual([...Array.from({ length: 13 }, (_, i) => `A ${i}`), ...Array.from({ length: 16 }, (_, i) => `B ${i}`), ...Array.from({ length: 16 }, (_, i) => `C ${i}`)])
    expect(said(all[3])).toEqual([expect.stringMatching(/^C/), 'C 15'].slice(-said(all[3]).length))
    d.edit(0, (e) => e)
    expect(d.pages).toHaveLength(3)
    // Pages stand for themselves: one alone can be written, and holds what is shown on it.
    d.edit(0, add(MORE.repeat(2)))
    const [alone] = await readAll(await d.save([d.pages[1]]))
    expect(said(alone)).toEqual(said(all[1]))
  })

  it('splits a long paragraph between lines and needs several pages if it must', async () => {
    const d = await open(await (await pdf(body(50, 350), rows('Next', 3, 350))).save())
    d.edit(0, add(MORE.repeat(40)))
    expect(d.pages.length).toBeGreaterThan(2)
    const all = await readAll(await d.save())
    const words = all.flatMap(said).join(' ').split(/\s+/)
    expect(words.filter((w) => w === 'surely')).toHaveLength(40)
    for (const t of all) for (const l of t.lines) expect(l.y).toBeLessThan(400 - 30)
    expect(said(all.at(-1)!).slice(-3)).toEqual(['Next 0', 'Next 1', 'Next 2'])
  })

  it('fills the page although words in the text are underlined', async () => {
    const d = await open(await (await pdf(`${body(50, 350)} 60 348 40 0.5 re f 60 200 40 0.5 re f ${rows('Row', 3, 300)}`)).save())
    d.edit(0, add(MORE.repeat(20)))
    const [a, b] = await readAll(await d.save())
    expect(Math.max(...a.lines.map((l) => l.y))).toBeGreaterThan(340)
    expect(said(b).at(-1)).toBe('Row 2')
  })

  it('starts at the top of a new page wherever the text stood', async () => {
    const d = await open(await (await pdf(body(50, 100))).save())
    d.edit(0, add(MORE.repeat(4)))
    const [, b] = await readAll(await d.save())
    expect(Math.min(...b.lines.map((l) => l.y))).toBeLessThan(60)
  })

  it('breaks tables between rows and closes them', async () => {
    const line = (y: number) => `50 ${y} 500 0.5 re f`
    const table = Array.from({ length: 8 }, (_, i) => `${at(`Cell ${i}`, 60, 246 - i * 25)} ${at(`Right ${i}`, 300, 246 - i * 25)} ${line(260 - i * 25)}`).join('\n')
    const d = await open(await (await pdf(`${body(50, 350)} ${table} ${line(60)} 50 60 0.5 200 re f 550 60 0.5 200.5 re f`, rows('Next', 3, 350))).save())
    d.edit(0, add(MORE.repeat(6)))
    const [a, b] = await readAll(await d.save())
    expect(said(a).at(-1)).toMatch(/Cell 5|Right 5/)
    expect(said(b).slice(0, 4).sort()).toEqual(['Cell 6', 'Cell 7', 'Right 6', 'Right 7'])
    const flat = (t: PageText) => t.paths.filter((p) => p.painted && p.box[3] - p.box[1] > 0.4 && p.box[3] - p.box[1] < 2 && p.box[2] - p.box[0] > 400).map((p) => p.box[1])
    const tall = (t: PageText) => t.paths.filter((p) => p.painted && p.box[3] - p.box[1] > 5).map((p) => p.box)
    // The sides end at the last line on the one page and begin at the first on the other.
    expect(flat(a)).toHaveLength(7)
    for (const b1 of tall(a)) expect(b1[3]).toBeCloseTo(Math.max(...flat(a)), 0)
    expect(flat(b)).toHaveLength(3)
    expect(tall(b)).toHaveLength(2)
    for (const b1 of tall(b)) expect(b1[1]).toBeCloseTo(Math.min(...flat(b)), 0)
  })

  it('leaves columns and scans alone and puts a page in between', async () => {
    const cols = `${body(40, 350)} ${body(320, 350)} ${body(40, 290)} ${body(320, 290)}`
    const d = await open(await (await pdf(`${body(50, 350)} ${rows('Row', 13, 300)}`, cols)).save())
    d.edit(0, add(MORE.repeat(3)))
    expect(d.pages.map((p) => !!p.flow?.auto)).toEqual([false, true, false])
    expect(said((await readAll(await d.save()))[2])).toEqual(said(d.texts[1]))
  })

  it('takes links, form fields and added objects along', async () => {
    const doc = await pdf(`${body(50, 350)} ${rows('Row', 14, 300)}`, rows('Next', 3, 350))
    const p = doc.getPage(0).node
    const field = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFHexString.fromText('x'), Rect: [100, 36, 160, 50], P: doc.getPage(0).ref }))
    p.set(PDFName.of('Annots'), doc.context.obj([field, { Type: 'Annot', Subtype: 'Link', Rect: [50, 296, 90, 308] }]))
    doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [field] }))
    const d = await open(await doc.save())
    // Next to the last row, which goes to the other page.
    d.pages = d.pages.map((q, i) => (i ? q : { ...q, objects: [{ ...samples()[4], x: 200, y: 350, w: 20, h: 20 }] }))
    d.edit(0, add(MORE.repeat(2)))
    expect(d.pages.map((q) => q.objects.length)).toEqual([0, 1])
    const last = (await readAll(await d.save()))[1].lines.find((l) => l.chars.map((c) => c.ch).join('').startsWith('Row 13'))!
    expect(d.pages[1].objects[0].y - last.y).toBeCloseTo(350 - (400 - 40), 0)
    const out = await PDFDocument.load(await d.save())
    const annots = out.getPages().map((q) => q.node.lookup(PDFName.of('Annots')) as PDFArray)
    expect(annots.map((a) => a.size())).toEqual([1, 2])
    // Still the same field of the form, now on the other page.
    const fields = out.catalog.lookup(PDFName.of('AcroForm'), PDFDict).lookup(PDFName.of('Fields'), PDFArray)
    const refs = annots[1].asArray().filter((r) => r instanceof PDFRef)
    expect(refs).toContain(fields.get(0))
    const w = fields.lookup(0, PDFDict)
    expect(w.get(PDFName.of('P'))).toBe(out.getPage(1).ref)
    expect(400 - w.lookup(PDFName.of('Rect'), PDFArray).lookup(1, PDFNumber).asNumber() - last.y).toBeCloseTo(4, 0)
    // Filled in where it stands now, also when only the page it went to is written.
    const x = d.pages.map((q) => (q.src && q.index === 0 ? { ...q, form: { x: '값' } } : { ...q, flow: { ...q.flow, carry: { ...q.flow!.carry!, page: { ...q.flow!.carry!.page, form: { x: '값' } } } } }))
    for (const list of [x, x.slice(1)]) {
      const { pages } = await openPdf(await d.save(list))
      expect((pages.at(-1)!.annotations as unknown as { fieldName?: string; fieldValue?: string }[]).filter((a) => a.fieldName).map((a) => [a.fieldName, a.fieldValue])).toEqual([['x', '값']])
    }
    d.edit(0, (e) => e)
    expect(d.pages.map((q) => q.objects.length)).toEqual([1, 0])
    expect(d.pages[0].objects[0].y).toBeCloseTo(350, 3)
  })
})

describe('closing up', () => {
  const plan = async (content: string, change: (e: TextEdit) => TextEdit) => {
    const d = await open(await (await pdf(content)).save())
    d.edit(0, change)
    return { t: (await readAll(await d.save()))[0], d }
  }
  const less = (e: TextEdit) => retype(e, BODY[0])

  it('moves what follows up, but not the footer', async () => {
    const { t } = await plan(`${frame(1)} ${body(50, 350)} ${rows('Row', 3, 300)}`, less)
    expect(heights(t)).toMatchObject({ 'Row 0': 328, 'Row 2': 288, '- 1 -': 20, 'Contract A': 380 })
  })

  it('lets the next paragraph take the place of a deleted one', async () => {
    const { t } = await plan(`${body(50, 350)} ${body(50, 290)} ${at('End', 50, 240)}`, (e) => ({ ...e, chars: [] }))
    expect(heights(t)).toMatchObject({ [BODY[0]]: 350, End: 300 })
  })

  it('keeps a table row as high as its other cells need', async () => {
    const line = (y: number) => `50 ${y} 500 0.5 re f`
    const table = (n: number) => `${line(365)} ${body(55, 350)} ${Array.from({ length: n }, (_, i) => at(`Side ${i}`, 400, 350 - i * 14)).join(' ')} ${line(312)} ${at('Below', 55, 290)}`
    expect(heights((await plan(table(1), less)).t).Below).toBe(318)
    expect(heights((await plan(table(2), less)).t).Below).toBe(304)
    expect(heights((await plan(table(3), less)).t).Below).toBe(290)
  })

  it('stays put when told to, and makes room for a longer paragraph above', async () => {
    const off = (e: TextEdit) => ({ ...less(e), flow: { ...e.flow!, push: false } })
    expect(heights((await plan(`${body(50, 350)} ${at('Next', 50, 290)}`, off)).t).Next).toBe(290)
    const d = await open(await (await pdf(`${body(50, 350)} ${body(50, 300)} ${rows('Row', 11, 250)}`)).save())
    d.edit(0, less, 1)
    d.edit(0, add(MORE), 0)
    expect(d.pages).toHaveLength(1)
    expect(planPush(d.texts[0], d.pages[0].edits, set).blocked.size).toBe(0)
  })
})

describe('여백을 자른 쪽', () => {
  it('늘어난 글은 보이는 곳 안에 머물고 나머지는 같은 크기의 다음 쪽으로 간다', async () => {
    const d = await open(await (await pdf(`${body(50, 300)}\n${rows('Row', 9, 240)}\n${at('- 1 -', 290, 20)}`)).save())
    const trim = { x: 30, y: 60, w: 540, h: 290 }
    d.pages = [{ ...d.pages[0], trim }]
    d.edit(0, add(MORE.repeat(4)))
    expect(d.pages).toHaveLength(2)
    expect(d.pages[1].trim).toEqual(trim)
    const [a, b] = await readAll(await d.save(d.pages.map((p) => ({ ...p, trim: undefined }))))
    // All of it can be seen, but for the page number that was cut off.
    for (const t of [a, b]) for (const l of t.lines) if (!l.chars.map((c) => c.ch).join('').includes('- 1')) {
      expect(l.y).toBeGreaterThan(60 + 6)
      expect(l.y).toBeLessThan(350)
    }
    expect(heights(a)['- 1 -']).toBe(20)
    expect([...said(a), ...said(b)].filter((t) => t.startsWith('Row'))).toHaveLength(9)
  })
})
