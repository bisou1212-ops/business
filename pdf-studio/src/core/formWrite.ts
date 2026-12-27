import { type PDFContext, PDFArray, PDFBool, PDFDict, type PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFObject, type PDFPageLeaf, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import { glyphHex } from './fontEmbed'
import { parseOps } from './lexer'
import { escapeName, latin } from './pageText'
import { PdfFont, streamBytes } from './pdfFont'
import { cleanText, wrap } from './textLayout'
import type { EditFonts } from './textEdit'
import type { Ttf } from './ttf'
import type { FieldValue, FieldValues } from './types'

const N = (s: string) => PDFName.of(s)
const f = (n: number) => String(+n.toFixed(4))
/** Where a page carries the font table of its form while it is taken to another file. */
const STASH = N('PdfStudioForm')

const FLAG = { multiline: 1 << 12, password: 1 << 13, combo: 1 << 17, comb: 1 << 24 }

const dictOf = (o: PDFObject | undefined) => (o instanceof PDFDict ? o : null)
const textOf = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : null)
const numOf = (o: PDFObject | undefined, d = 0) => (o instanceof PDFNumber ? o.asNumber() : d)
const parentOf = (d: PDFDict) => dictOf(d.lookup(N('Parent')))
const formOf = (doc: PDFDocument) => dictOf(doc.catalog.lookup(N('AcroForm')))

function* chain(d: PDFDict) {
  const seen = new Set<PDFDict>()
  for (let x: PDFDict | null = d; x && !seen.has(x); x = parentOf(x)) {
    seen.add(x)
    yield x
  }
}
const inherited = (d: PDFDict, key: string) => {
  for (const x of chain(d)) {
    const v = x.lookup(N(key))
    if (v) return v
  }
}
/** The same rule as PDF.js, which tells the app what the fields are called. */
const nameOf = (w: PDFDict) => [...chain(w)].flatMap((d) => textOf(d.lookup(N('T'))) ?? []).reverse().join('.')
/** The dictionary that holds the value: the widget itself, or the one it shares with others. */
const fieldOf = (w: PDFDict) => [...chain(w)].find((d) => d.has(N('T'))) ?? w

const entries = (a: PDFObject | undefined) => (a instanceof PDFArray ? a.asArray() : [])
export function widgetsOf(leaf: PDFPageLeaf) {
  return entries(leaf.lookup(N('Annots'))).flatMap((ref) => {
    const d = leaf.context.lookup(ref)
    return d instanceof PDFDict && d.lookup(N('Subtype')) === N('Widget') && inherited(d, 'FT') ? [{ ref, dict: d }] : []
  })
}

/** Before pages are copied to another file: notes what their fields take from the form as a whole. */
export function stashForm(doc: PDFDocument, leaves: PDFPageLeaf[]) {
  const form = formOf(doc)
  if (!form) return
  const note = doc.context.obj({})
  for (const key of ['DR', 'DA', 'Q']) {
    const v = form.get(N(key))
    if (v) note.set(N(key), v)
  }
  for (const leaf of leaves) if (widgetsOf(leaf).length) leaf.set(STASH, note)
}

/**
 * Makes the fields of copied pages part of the document's form. `copies` are second copies of a page,
 * whose fields become fields of their own, so that each can be filled in differently.
 */
export function adoptForms(doc: PDFDocument, grafted: PDFPageLeaf[], copies: PDFPageLeaf[]) {
  const ctx = doc.context
  const notes = grafted.map((leaf) => {
    const note = dictOf(leaf.lookup(STASH))
    leaf.delete(STASH)
    return note
  })
  if (![...grafted, ...copies].some((l) => widgetsOf(l).length)) return
  let form = formOf(doc)
  if (!form) doc.catalog.set(N('AcroForm'), ctx.register((form = ctx.obj({}) as PDFDict)))
  let fields = form.lookup(N('Fields')) as PDFArray
  if (!(fields instanceof PDFArray)) form.set(N('Fields'), (fields = PDFArray.withContext(ctx)))
  const top = fields

  const add = (list: PDFArray, ref: PDFObject, d: PDFDict) => {
    if (list.asArray().includes(ref)) return
    const taken = new Set(list.asArray().map((x) => textOf(dictOf(ctx.lookup(x))?.lookup(N('T')))))
    const name = textOf(d.lookup(N('T'))) ?? ''
    if (taken.has(name)) {
      let i = 2
      while (taken.has(`${name}_${i}`)) i++
      d.set(N('T'), PDFHexString.fromText(`${name}_${i}`))
    }
    list.push(ref)
  }

  for (const leaf of copies) {
    const made = new Map<PDFDict, { ref: PDFRef; kids: PDFArray }>()
    for (const { ref, dict } of widgetsOf(leaf)) {
      const field = fieldOf(dict)
      const up = parentOf(field)
      const siblings = up?.lookup(N('Kids')) instanceof PDFArray ? (up.lookup(N('Kids')) as PDFArray) : top
      if (field === dict) {
        add(siblings, ref, dict)
        continue
      }
      let own = made.get(field)
      if (!own) {
        const d = field.clone(ctx)
        own = { ref: ctx.register(d), kids: PDFArray.withContext(ctx) }
        d.set(N('Kids'), own.kids)
        made.set(field, own)
        add(siblings, own.ref, d)
      }
      own.kids.push(ref)
      dict.set(N('Parent'), own.ref)
    }
  }

  const present = new Set([...grafted, ...copies].flatMap((l) => widgetsOf(l).map((w) => w.dict)))
  const roots = new Set<PDFDict>()
  grafted.forEach((leaf, i) => {
    const note = notes[i]
    for (const { ref, dict } of widgetsOf(leaf)) {
      let at = { ref, dict }
      for (let up = at.dict.get(N('Parent')); up instanceof PDFRef && ctx.lookup(up) instanceof PDFDict; up = at.dict.get(N('Parent'))) at = { ref: up, dict: ctx.lookup(up, PDFDict) }
      if (roots.has(at.dict)) continue
      roots.add(at.dict)
      for (const key of ['DA', 'Q']) if (!at.dict.has(N(key)) && note?.get(N(key))) at.dict.set(N(key), note.get(N(key))!)
      // Fields on pages that did not come along must not either.
      const prune = (d: PDFDict): boolean => {
        const kids = d.lookup(N('Kids'))
        if (!(kids instanceof PDFArray)) return present.has(d)
        for (let k = kids.size() - 1; k >= 0; k--) {
          const kid = dictOf(kids.lookup(k))
          if (!kid || !prune(kid)) kids.remove(k)
        }
        return kids.size() > 0
      }
      prune(at.dict)
      add(top, at.ref, at.dict)
    }
    const from = dictOf(note?.lookup(N('DR')))
    if (!from) return
    let own = dictOf(form.lookup(N('DR')))
    if (!own) form.set(N('DR'), (own = ctx.obj({}) as PDFDict))
    for (const [kind, v] of from.entries()) {
      const theirs = dictOf(ctx.lookup(v))
      if (!theirs) continue
      let mine = dictOf(own.lookup(kind))
      if (!mine) own.set(kind, (mine = ctx.obj({}) as PDFDict))
      for (const [name, x] of theirs.entries()) if (!mine.has(name)) mine.set(name, x)
    }
  })
}

type UseFont = (font: Ttf, glyphs: number[], text: string) => PDFRef

/** Some files list fields under others without a way back, on which their names depend. */
export function linkFields(doc: PDFDocument) {
  const seen = new Set<PDFDict>()
  const walk = (list: PDFObject | undefined, up: PDFObject | null) => {
    for (const ref of entries(list)) {
      const d = dictOf(doc.context.lookup(ref))
      if (!d || seen.has(d)) continue
      seen.add(d)
      if (up && !d.has(N('Parent'))) d.set(N('Parent'), up)
      if (ref instanceof PDFRef) walk(d.lookup(N('Kids')), ref)
    }
  }
  walk(formOf(doc)?.lookup(N('Fields')), null)
}

/** Which fields get which values. Goes first: fields of copied pages are given new names later. */
export const matchFields = (pages: { leaf: PDFPageLeaf; values: FieldValues }[]) =>
  pages.flatMap(({ leaf, values }) => widgetsOf(leaf).flatMap(({ dict }) => {
    const name = nameOf(dict)
    return Object.hasOwn(values, name) ? [{ dict, value: values[name] }] : []
  }))

export interface NewField { leaf: PDFPageLeaf; page: PDFRef; rect: number[]; turn: number; kind: 'text' | 'check' | 'list'; name: string; multiline: boolean; required: boolean; size: number; options: string[]; value: string; border: boolean }
/** Puts new fields on pages. They still have to be drawn, with `fillForms`. */
export function addFields(doc: PDFDocument, list: NewField[]): ReturnType<typeof matchFields> {
  const ctx = doc.context
  let form = formOf(doc)
  if (!form) doc.catalog.set(N('AcroForm'), ctx.register((form = ctx.obj({}) as PDFDict)))
  let fields = form.lookup(N('Fields'))
  if (!(fields instanceof PDFArray)) form.set(N('Fields'), (fields = PDFArray.withContext(ctx)))
  // What other programs write with when someone types there.
  let dr = dictOf(form.lookup(N('DR')))
  if (!dr) form.set(N('DR'), (dr = ctx.obj({}) as PDFDict))
  let table = dictOf(dr.lookup(N('Font')))
  if (!table) dr.set(N('Font'), (table = ctx.obj({}) as PDFDict))
  if (!table.has(N('Helv'))) table.set(N('Helv'), ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' })))
  if (!form.has(N('DA'))) form.set(N('DA'), PDFString.of('/Helv 0 Tf 0 g'))
  const top = fields as PDFArray
  const taken = new Set(top.asArray().map((x) => textOf(dictOf(ctx.lookup(x))?.lookup(N('T')))))
  return list.map((o) => {
    // A dot would make it a part of another field.
    const base = cleanText(o.name).replace(/[.\s]+/g, ' ').trim() || o.kind
    let name = base
    for (let i = 2; taken.has(name); i++) name = `${base}_${i}`
    taken.add(name)
    const options = o.options.filter((x) => x.trim())
    const flags = (o.required ? 2 : 0) | (o.kind === 'text' && o.multiline ? FLAG.multiline : 0) | (o.kind === 'list' ? FLAG.combo : 0)
    const dict = ctx.obj({
      Type: 'Annot', Subtype: 'Widget', FT: { text: 'Tx', check: 'Btn', list: 'Ch' }[o.kind], T: PDFHexString.fromText(name), Rect: o.rect, P: o.page, F: 4, Ff: flags,
      DA: PDFString.of(`/Helv ${f(o.size)} Tf 0 g`), MK: { ...(o.turn ? { R: o.turn } : {}), ...(o.border ? { BC: [0.4, 0.4, 0.4] } : {}) }, BS: { W: o.border ? 0.75 : 0, S: 'S' },
      ...(o.kind === 'list' ? { Opt: options.map((x) => PDFHexString.fromText(x)) } : {}),
    } as never) as unknown as PDFDict
    const ref = ctx.register(dict)
    top.push(ref)
    const annots = PDFArray.withContext(ctx)
    for (const a of entries(o.leaf.lookup(N('Annots')))) annots.push(a)
    annots.push(ref)
    o.leaf.set(N('Annots'), annots)
    return { dict, value: o.kind === 'list' && !options.includes(o.value) ? '' : o.value }
  })
}

/** Writes values into the fields and draws them, so that every program shows the same. */
export function fillForms(doc: PDFDocument, wanted: ReturnType<typeof matchFields>, all: PDFPageLeaf[], fonts: EditFonts, useFont: UseFont) {
  const { context: ctx } = doc
  const form = formOf(doc)
  const painter = new Painter(ctx, form, fonts, useFont)
  const done = new Set<PDFDict>()
  const buttons = new Set<PDFDict>()
  for (const { dict, value } of wanted) {
    const field = fieldOf(dict)
    const type = textOf(inherited(dict, 'FT'))
    if (type === 'Btn') {
      setButton(ctx, field, dict, String(value), !buttons.has(field))
      buttons.add(field)
    } else if (type === 'Tx' || type === 'Ch') {
      setText(ctx, field, value)
      painter.draw(dict, field)
    } else continue
    done.add(dict)
  }
  if (!done.size || !form) return
  // Otherwise other programs would draw the values anew, often without the fonts for them.
  if (form.lookup(N('NeedAppearances')) === PDFBool.True)
    for (const leaf of all)
      for (const { dict } of widgetsOf(leaf)) {
        if (done.has(dict)) continue
        const type = textOf(inherited(dict, 'FT'))
        const field = fieldOf(dict)
        if (type === 'Btn' && dict.has(N('AP'))) {
          const v = inherited(dict, 'V')
          const on = states(dict)
          if (v instanceof PDFName && on.length) dict.set(N('AS'), on.includes(v.decodeText()) ? v : N('Off'))
        } else if ((type === 'Tx' || type === 'Ch') && inherited(dict, 'V')) painter.draw(dict, field)
      }
  form.delete(N('NeedAppearances'))
  // The second description of the form that some programs read instead still has the old values.
  form.delete(N('XFA'))
}

const states = (w: PDFDict) => {
  const n = dictOf(dictOf(w.lookup(N('AP')))?.lookup(N('N')))
  return n ? n.keys().map((k) => k.decodeText()).filter((k) => k !== 'Off') : []
}

function setButton(ctx: PDFContext, field: PDFDict, w: PDFDict, value: string, first: boolean) {
  const known = states(w)
  // Without a drawing of its own there is no way to tell what "on" is called.
  const on = known[0] ?? (value || 'Yes')
  // What it stands for may be listed apart from what it is called, which then is a number.
  const names = entries(inherited(w, 'Opt')).map((x) => textOf(ctx.lookup(x)))
  const at = /^\d+$/.test(on) ? Number(on) : entries(field.lookup(N('Kids'))).findIndex((k) => ctx.lookup(k) === w)
  const checked = !!value && (!known.length || known.includes(value) || names[at] === value)
  if (!known.length) {
    const [bw, bh] = sizeOf(w)
    const s = Math.min(bw, bh)
    const [x, y] = [(bw - s) / 2, (bh - s) / 2]
    const p = (a: number, b: number) => `${f(x + a * s)} ${f(y + b * s)}`
    const make = (body: string) => ctx.register(ctx.flateStream(body, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, bw, bh], Resources: {} }))
    const frame = frameOf(w, bw, bh)
    w.set(N('AP'), ctx.obj({ N: { [on]: make(`${frame}q 0 G ${f(s * 0.11)} w 1 J 1 j ${p(0.22, 0.5)} m ${p(0.42, 0.28)} l ${p(0.78, 0.74)} l S Q`), Off: make(frame) } }))
  }
  const state = known.includes(value) ? value : on
  if (checked || first) field.set(N('V'), N(checked ? state : value || 'Off'))
  w.set(N('AS'), N(checked ? state : 'Off'))
}

function setText(ctx: PDFContext, field: PDFDict, value: FieldValue) {
  const v = Array.isArray(value) ? (value.length === 1 ? value[0] : value) : value
  field.set(N('V'), Array.isArray(v) ? ctx.obj(v.map((x) => PDFHexString.fromText(x))) : PDFHexString.fromText(v))
  // Formatted text and positions in the list would go on describing the old value.
  for (const key of ['RV', 'I']) field.delete(N(key))
}

function sizeOf(w: PDFDict): [number, number] {
  const r = entries(w.lookup(N('Rect'))).map((x) => numOf(w.context.lookup(x)))
  const [a, b] = [Math.abs(r[2] - r[0]) || 1, Math.abs(r[3] - r[1]) || 1]
  return turn(w) % 180 ? [b, a] : [a, b]
}
const turn = (w: PDFDict) => (((numOf(dictOf(w.lookup(N('MK')))?.lookup(N('R'))) % 360) + 360) % 360)

const paint = (a: PDFObject | undefined, ops: string[]) => {
  const v = entries(a).map((x) => (x instanceof PDFNumber ? x.asNumber() : 0))
  const op = { 1: ops[0], 3: ops[1], 4: ops[2] }[v.length]
  return op ? `${v.map(f).join(' ')} ${op} ` : ''
}
function borderOf(w: PDFDict) {
  if (!paint(dictOf(w.lookup(N('MK')))?.lookup(N('BC')), ['G', 'RG', 'K'])) return 0
  const bs = dictOf(w.lookup(N('BS')))
  const old = entries(w.lookup(N('Border')))
  return bs ? numOf(bs.lookup(N('W')), 1) : old.length > 2 ? numOf(w.context.lookup(old[2]), 1) : 1
}
/** Background and border as the field asks for them. */
function frameOf(w: PDFDict, bw: number, bh: number) {
  const mk = dictOf(w.lookup(N('MK')))
  const bg = paint(mk?.lookup(N('BG')), ['g', 'rg', 'k'])
  const line = borderOf(w)
  const bc = line ? paint(mk?.lookup(N('BC')), ['G', 'RG', 'K']) : ''
  return `${bg ? `q ${bg}0 0 ${f(bw)} ${f(bh)} re f Q\n` : ''}${bc ? `q ${bc}${f(line)} w ${f(line / 2)} ${f(line / 2)} ${f(bw - line)} ${f(bh - line)} re S Q\n` : ''}`
}

interface Letter {
  ch: string
  /** In em. */
  width: number
  font: { key: string; ref: () => PDFObject }
  hex: string
}

class Painter {
  private known = new Map<PDFObject, PdfFont | null>()
  constructor(private ctx: PDFContext, private form: PDFDict | null, private fonts: EditFonts, private useFont: UseFont) {}

  draw(w: PDFDict, field: PDFDict) {
    const { ctx } = this
    const flags = numOf(inherited(w, 'Ff'))
    const choice = textOf(inherited(w, 'FT')) === 'Ch'
    const list = choice && !(flags & FLAG.combo)
    const multi = !choice && !!(flags & FLAG.multiline)
    const v = inherited(field, 'V')
    const raw = v instanceof PDFStream ? [new TextDecoder().decode(streamBytes(v) ?? new Uint8Array())] : v instanceof PDFArray ? v.asArray().map((x) => textOf(ctx.lookup(x)) ?? '') : [textOf(v) ?? '']
    const options = choice ? this.options(w) : []
    const shown = raw.map((x) => options.find((o) => o.value === x)?.label ?? x)

    const old = this.oldAppearance(w)
    const [bw, bh] = old?.size ?? sizeOf(w)
    const border = borderOf(w)
    const pad = Math.max(2, border * 2)
    const { size: asked, color, name } = this.defaults(w)
    let text = cleanText(list ? options.map((o) => o.label).join('\n') : (shown[0] ?? ''))
    if (!multi && !list) text = text.replace(/\n/g, ' ')
    if (flags & FLAG.password) text = '*'.repeat([...text].length)
    const letters = this.letters([...text].filter((c) => c !== '\n').join(''), name, w)
    const cells = !multi && !choice && flags & FLAG.comb ? numOf(inherited(w, 'MaxLen')) : 0
    const room = Math.max(1, bw - pad * 2)
    const sum = (l: Letter[]) => l.reduce((n, x) => n + x.width, 0)

    let size = asked
    let lines: Letter[][] = []
    const rows = (s: number) => {
      const paras: Letter[][] = [[]]
      let i = 0
      for (const c of text) c === '\n' ? paras.push([]) : paras[paras.length - 1].push(letters[i++])
      return list ? paras : paras.flatMap((p) => wrap(p, room / s))
    }
    const LEAD = 1.2
    if (multi || list) {
      if (!size) for (size = 12; size > 4 && rows(size).length * size * LEAD > bh - pad * 2; size -= 0.5);
      lines = rows(size)
    } else {
      if (!size) size = Math.max(4, Math.min((bh - border * 2) / 1.3, 36, cells ? (bw / cells) * 1.2 : room / Math.max(0.01, sum(letters))))
      lines = [letters]
    }

    const align = numOf(inherited(w, 'Q') ?? this.form?.lookup(N('Q')))
    const resources: Record<string, PDFObject> = {}
    const out: string[] = []
    const put = (line: Letter[], x: number, y: number) => {
      for (let i = 0; i < line.length; ) {
        const { font } = line[i]
        let end = i + 1
        while (end < line.length && line[end].font === font) end++
        const part = line.slice(i, end)
        resources[font.key] = font.ref()
        out.push(`/${escapeName(font.key)} ${f(size)} Tf 1 0 0 1 ${f(x)} ${f(y)} Tm <${part.map((l) => l.hex).join('')}> Tj`)
        x += sum(part) * size
        i = end
      }
    }
    let marks = ''
    if (cells) {
      const step = bw / cells
      const from = align === 1 ? Math.floor((cells - letters.length) / 2) : align === 2 ? cells - letters.length : 0
      letters.forEach((l, i) => put([l], (from + i) * step + (step - l.width * size) / 2, bh / 2 - size * 0.36))
    } else if (multi || list) {
      const chosen = new Set(list ? shown : [])
      const first = list ? Math.max(0, options.findIndex((o) => chosen.has(o.label))) : 0
      const fit = Math.max(1, Math.floor((bh - pad * 2) / (size * LEAD)))
      const from = list && first >= fit ? first : 0
      if (list) from ? w.set(N('TI'), PDFNumber.of(from)) : w.delete(N('TI'))
      let y = bh - pad
      for (const [i, line] of lines.slice(from).entries()) {
        const x = pad + (align === 0 ? 0 : (room - sum(trimEnd(line)) * size) / (align === 1 ? 2 : 1))
        if (list && chosen.has(options[from + i]?.label)) marks += `0.6 0.75 0.85 rg ${f(border)} ${f(y - size * LEAD)} ${f(bw - border * 2)} ${f(size * LEAD)} re f `
        put(line, x, y - size * 0.95)
        y -= size * LEAD
        if (y < 0) break
      }
    } else put(letters, pad + (align === 0 ? 0 : (room - sum(letters) * size) / (align === 1 ? 2 : 1)), bh / 2 - size * 0.36)

    const body = `/Tx BMC\nq ${f(border)} ${f(border)} ${f(Math.max(0, bw - border * 2))} ${f(Math.max(0, bh - border * 2))} re W n\n${marks ? `q ${marks}Q\n` : ''}${out.length ? `BT ${color}\n${out.join('\n')}\nET\n` : ''}Q\nEMC\n`
    const r = turn(w)
    const dict: Record<string, unknown> = {
      Type: 'XObject', Subtype: 'Form', BBox: old?.box ?? [0, 0, bw, bh],
      Matrix: old?.matrix ?? ({ 90: [0, 1, -1, 0, bh, 0], 180: [-1, 0, 0, -1, bw, bh], 270: [0, -1, 1, 0, 0, bw] }[r] ?? [1, 0, 0, 1, 0, 0]),
    }
    const res = old?.resources?.clone(ctx) ?? (ctx.obj({}) as PDFDict)
    const table = dictOf(res.lookup(N('Font')))?.clone(ctx) ?? (ctx.obj({}) as PDFDict)
    for (const [k, ref] of Object.entries(resources)) table.set(N(k), ref)
    res.set(N('Font'), table)
    const made = ctx.flateStream(old ? `${old.before}${body}${old.after}` : `${frameOf(w, bw, bh)}${body}`, dict as never)
    made.dict.set(N('Resources'), res)
    // A copy of its own: several fields may share one drawing.
    const ap = dictOf(w.lookup(N('AP')))?.clone(ctx) ?? (ctx.obj({}) as PDFDict)
    ap.set(N('N'), ctx.register(made))
    w.set(N('AP'), ap)
  }

  /** What the field looks like around its text, when the file draws that itself. */
  private oldAppearance(w: PDFDict) {
    const n = dictOf(w.lookup(N('AP')))?.lookup(N('N'))
    if (!(n instanceof PDFStream)) return null
    try {
      const bytes = streamBytes(n)!
      const ops = parseOps(bytes)
      const start = ops.findIndex((o) => o.op === 'BMC' && o.args[0]?.t === 'name' && o.args[0].v === 'Tx')
      if (start < 0) return null
      let depth = 0
      const end = ops.findIndex((o, i) => i >= start && (/^(BMC|BDC)$/.test(o.op) ? (depth++, false) : o.op === 'EMC' && --depth === 0))
      if (end < 0) return null
      const box = entries(n.dict.lookup(N('BBox'))).map((x) => numOf(this.ctx.lookup(x)))
      const [bw, bh] = sizeOf(w)
      // One that no longer fits the field would come out stretched.
      if (box.length !== 4 || box[0] || box[1] || Math.abs(box[2] - bw) > 1 || Math.abs(box[3] - bh) > 1) return null
      const matrix = entries(n.dict.lookup(N('Matrix'))).map((x) => numOf(this.ctx.lookup(x)))
      // Nor may one that ignores how the field is turned.
      const [c, s] = [Math.cos((turn(w) * Math.PI) / 180), Math.sin((turn(w) * Math.PI) / 180)]
      if (Math.abs((matrix[0] ?? 1) - c) > 0.01 || Math.abs((matrix[1] ?? 0) - s) > 0.01) return null
      return {
        box, size: [box[2], box[3]] as const, matrix: matrix.length === 6 ? matrix : null, resources: dictOf(n.dict.lookup(N('Resources'))),
        before: `${latin(bytes.subarray(0, ops[start].s))}\n`, after: latin(bytes.subarray(ops[end].e)),
      }
    } catch {
      return null
    }
  }

  private options(w: PDFDict) {
    return entries(inherited(w, 'Opt')).map((x) => {
      const o = this.ctx.lookup(x)
      if (o instanceof PDFArray) return { value: textOf(o.lookup(0)) ?? '', label: textOf(o.lookup(1)) ?? '' }
      return { value: textOf(o) ?? '', label: textOf(o) ?? '' }
    })
  }

  private defaults(w: PDFDict) {
    const da = textOf(inherited(w, 'DA') ?? this.form?.lookup(N('DA'))) ?? ''
    let [size, color, name] = [0, '0 g', '']
    const bytes = Uint8Array.from(da, (c) => c.charCodeAt(0))
    try {
      for (const o of parseOps(bytes)) {
        if (o.op === 'Tf' && o.args[0]?.t === 'name' && o.args[1]?.t === 'num') [name, size] = [o.args[0].v, Math.abs(o.args[1].v)]
        if (/^(g|rg|k)$/.test(o.op) && o.args.every((a) => a.t === 'num')) color = o.args.map((a) => f(a.v as number)).join(' ') + ` ${o.op}`
      }
    } catch {
      // Unreadable settings: plain black text that fits.
    }
    return { size, color, name }
  }

  private fontNamed(name: string, w: PDFDict): PdfFont | null {
    const tables = [dictOf(dictOf(w.lookup(N('AP')))?.lookup(N('N')) instanceof PDFStream ? (dictOf(w.lookup(N('AP')))!.lookup(N('N')) as PDFStream).dict.lookup(N('Resources')) : undefined), dictOf(inherited(w, 'DR')), dictOf(this.form?.lookup(N('DR')))]
    for (const t of tables) {
      const table = dictOf(t?.lookup(N('Font')))
      const raw = table?.get(N(name))
      const d = dictOf(this.ctx.lookup(raw))
      if (!raw || !d) continue
      if (!this.known.has(raw)) {
        try {
          this.known.set(raw, new PdfFont(name, raw, d))
        } catch {
          this.known.set(raw, null)
        }
      }
      return this.known.get(raw)!
    }
    return null
  }

  /** The field's own font if it has all the letters, otherwise the same or a similar one that does. */
  private letters(text: string, name: string, w: PDFDict): Letter[] {
    const own = name ? this.fontNamed(name, w) : null
    const chars = [...text]
    // Fonts for whole scripts that are not in the file look different, or are missing, elsewhere.
    if (own?.ok && !(own.composite && !own.hasFile)) {
      const codes = chars.map((c) => own.encode(c))
      if (codes.every((c) => c)) {
        const font = { key: name, ref: () => own.raw }
        return codes.map((c, i) => ({ ch: chars[i], width: c!.w, font, hex: [...c!.bytes].map((b) => b.toString(16).padStart(2, '0')).join('') }))
      }
    }
    const same = own && this.fonts.installed?.(own.name)
    const faces = [...(same ? [same] : []), ...this.fonts.chain(own?.serif ? 'serif' : 'sans', !!own?.bold)]
    const made = new Map<Ttf, Letter['font']>()
    return chars.map((ch) => {
      const cp = ch.codePointAt(0)!
      const face = faces.find((x) => x.glyph(cp)) ?? faces[0]
      const gid = face.glyph(cp)
      const ref = this.useFont(face, [gid], ch)
      let font = made.get(face)
      if (!font) made.set(face, (font = { key: `PSf${faces.indexOf(face)}`, ref: () => ref }))
      return { ch, width: face.advance(gid) / 1000, font, hex: glyphHex([gid]).slice(1, -1) }
    })
  }
}

const trimEnd = (l: Letter[]) => {
  let n = l.length
  while (n && l[n - 1].ch === ' ') n--
  return l.slice(0, n)
}
