import type { BodyEnv } from './body'
import { drawChart } from './chart'
import { type Box, type DrawEnv, drawItem, EMU, type Frame, graphic, PAGE } from './drawing'
import { isAsian } from './fonts'
import { BUILTIN, formatValue } from './numfmt'
import type { PdfWriter, Sheet } from './pdf'
import { drawLine, type Inline, type Line, layout, PARA, type Para, type Style } from './text'
import { colorMap, type Ctx, fromHsl, mix, toHex, toHsl, toRgb } from './theme'
import { at, type El, flag, kid, kids, n, num, textOf } from './xml'

export interface SheetOptions {
  /** Makes every sheet as wide as a page at most. */
  fitWidth?: boolean
}
interface Border {
  color: string
  width: number
  dash?: number[]
  double?: boolean
}
type Sides = Partial<Record<'left' | 'right' | 'top' | 'bottom' | 'up' | 'down', Border>>
interface Format {
  style: Style
  fill: string | null
  sides: Sides
  code: string
  h: string
  v: string
  wrap: boolean
  shrink: boolean
  indent: number
  turn: number
}
interface Cell {
  v: string | number | boolean | null
  rich?: El
  error?: boolean
  s: number
}
interface Rows {
  height: number | null
  hidden: boolean
  cells: Map<number, Cell>
}
interface Range {
  c1: number
  r1: number
  c2: number
  r2: number
}
const WIDTH: Record<string, [number, number[]?]> = { thin: [0.75], hair: [0.4, [1, 1]], dotted: [0.75, [1, 1.5]], dashed: [0.75, [3, 2]], dashDot: [0.75, [4, 2, 1, 2]], dashDotDot: [0.75, [4, 2, 1, 2, 1, 2]], medium: [1.5], mediumDashed: [1.5, [5, 3]], mediumDashDot: [1.5, [5, 2, 2, 2]], mediumDashDotDot: [1.5, [5, 2, 2, 2, 2, 2]], slantDashDot: [1.5, [5, 2, 2, 2]], thick: [2.25], double: [0.5] }
const INDEXED = '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(' ').map((c) => `#${c.toLowerCase()}`)
/** Paper sizes in points. */
const PAPER: Record<number, [number, number]> = { 1: [612, 792], 3: [792, 1224], 5: [612, 1008], 7: [522, 756], 8: [841.89, 1190.55], 9: [595.28, 841.89], 11: [419.53, 595.28], 12: [728.5, 1031.8], 13: [515.91, 728.5], 14: [612, 936], 66: [1190.55, 1683.78], 70: [297.64, 419.53] }

export const colOf = (s: string) => [...s].reduce((q, c) => q * 26 + c.charCodeAt(0) - 64, 0) - 1
export function parseRef(ref: string): Range | null {
  const m = /^\$?([A-Z]{1,3})?\$?(\d+)?(?::\$?([A-Z]{1,3})?\$?(\d+)?)?$/.exec(ref.trim().toUpperCase())
  if (!m || (!m[1] && !m[2])) return null
  const [c, r] = [m[1] ? colOf(m[1]) : null, m[2] ? Number(m[2]) - 1 : null]
  const [c2, r2] = [m[3] ? colOf(m[3]) : c, m[4] ? Number(m[4]) - 1 : r]
  return { c1: c ?? 0, r1: r ?? 0, c2: c2 ?? 16383, r2: r2 ?? 1048575 }
}
/** 'My sheet'!$A$1:$B$2,... */
function parseName(v: string): { sheet: string; range: Range }[] {
  const out: { sheet: string; range: Range }[] = []
  for (const m of v.matchAll(/(?:'((?:[^']|'')+)'|([^'!,()\s]+))!(\$?[A-Z]*\$?\d*(?::\$?[A-Z]*\$?\d*)?)/gi)) {
    const range = parseRef(m[3])
    if (range) out.push({ sheet: (m[1] ?? m[2]).replaceAll("''", "'"), range })
  }
  return out
}

class Book {
  readonly strings: El[]
  readonly formats: Format[] = []
  private dxfs: El[]
  readonly normal: Style
  readonly digit: number
  readonly date1904: boolean
  private indexed: string[]
  readonly sheets: { name: string; part: string; hidden: boolean; type: string; el: El | null }[] = []
  readonly names: El[]
  private data = new Map<string, Map<number, Rows>>()

  constructor(readonly ctx: Ctx) {
    const { opc } = ctx
    const book = opc.xml(opc.main)!
    this.date1904 = /^(1|true)$/.test(kid(book, 'workbookPr')?.attrs.date1904 ?? '')
    this.names = kids(kid(book, 'definedNames'), 'definedName')
    const rels = opc.rels(opc.main)
    for (const s of kids(kid(book, 'sheets'), 'sheet')) {
      const rel = rels.get(s.attrs['r:id'] ?? '')
      if (rel) this.sheets.push({ name: s.attrs.name, part: rel.target, hidden: !!s.attrs.state && s.attrs.state !== 'visible', type: rel.type, el: null })
    }
    this.strings = kids(opc.xml(opc.part(opc.main, 'sharedStrings')), 'si')
    const st = opc.xml(opc.part(opc.main, 'styles'))
    const own = kids(at(st, 'colors/indexedColors'), 'rgbColor').map((c) => `#${(c.attrs.rgb ?? '').slice(-6).toLowerCase()}`)
    this.indexed = own.length ? own : INDEXED
    const codes = new Map(kids(kid(st, 'numFmts'), 'numFmt').map((f) => [n(f, 'numFmtId'), f.attrs.formatCode ?? '']))
    const fonts = kids(kid(st, 'fonts'), 'font')
    const fills = kids(kid(st, 'fills'), 'fill')
    const borders = kids(kid(st, 'borders'), 'border')
    const base = kids(kid(st, 'cellStyleXfs'), 'xf')
    this.dxfs = kids(kid(st, 'dxfs'), 'dxf')
    const plain: Style = { latin: ctx.theme.minor.latin, asian: ctx.theme.minor.asian, size: 11, bold: false, italic: false, color: '#000000', raise: 0, spacing: 0, scale: 100 }
    this.normal = this.font(fonts[n(base[0], 'fontId')], plain)
    const probe = ctx.fonts.pick(this.normal.latin, false, false, '0')
    this.digit = Math.max(4, Math.round(((probe.font.advance(probe.gid) * probe.stretch) / 100 / 1000) * this.normal.size * (4 / 3)))
    if (/맑은|malgun/i.test(this.normal.latin)) this.digit = Math.round((this.normal.size / 11) * 8)
    else if (/calibri/i.test(this.normal.latin)) this.digit = Math.round((this.normal.size / 11) * 7)
    for (const xf of kids(kid(st, 'cellXfs'), 'xf')) {
      const up = base[n(xf, 'xfId')]
      const a = kid(xf, 'alignment') ?? kid(up, 'alignment')
      const id = n(xf, 'numFmtId')
      const turn = n(a, 'textRotation')
      this.formats.push({
        style: this.font(fonts[n(xf, 'fontId')], plain), fill: this.fill(fills[n(xf, 'fillId')]), sides: this.sides(borders[n(xf, 'borderId')]), code: codes.get(id) ?? BUILTIN[id] ?? 'General',
        h: a?.attrs.horizontal ?? 'general', v: a?.attrs.vertical ?? 'bottom', wrap: /^(1|true)$/.test(a?.attrs.wrapText ?? '') || /^(justify|distributed)$/.test(a?.attrs.horizontal ?? ''), shrink: /^(1|true)$/.test(a?.attrs.shrinkToFit ?? ''), indent: n(a, 'indent'), turn: turn === 255 ? 255 : turn > 90 ? turn - 90 : -turn,
      })
    }
    if (!this.formats.length) this.formats.push({ style: this.normal, fill: null, sides: {}, code: 'General', h: 'general', v: 'bottom', wrap: false, shrink: false, indent: 0, turn: 0 })
  }
  color(el: El | null | undefined): string | null {
    if (!el) return null
    const a = el.attrs
    let c: string | undefined
    if (a.theme !== undefined) c = this.ctx.theme.colors[['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'][Number(a.theme)] ?? '']
    else if (a.rgb) c = `#${a.rgb.slice(-6).toLowerCase()}`
    else if (a.indexed !== undefined) c = Number(a.indexed) === 64 ? '#000000' : Number(a.indexed) === 65 ? '#ffffff' : this.indexed[Number(a.indexed)]
    if (!c || !/^#[\da-f]{6}$/.test(c)) return null
    const tint = num(a.tint)
    if (tint) {
      const [h, s, l] = toHsl(toRgb(c))
      c = toHex(fromHsl([h, s, tint < 0 ? l * (1 + tint) : l + (1 - l) * tint]))
    }
    return c
  }
  font(el: El | null | undefined, base: Style): Style {
    if (!el) return base
    const name = kid(el, 'name')?.attrs.val ?? kid(el, 'rFont')?.attrs.val
    const u = kid(el, 'u')
    const va = kid(el, 'vertAlign')?.attrs.val
    const size = num(kid(el, 'sz')?.attrs.val) ?? base.size
    const scheme = kid(el, 'scheme')?.attrs.val
    const theme = scheme === 'major' ? this.ctx.theme.major : scheme === 'minor' ? this.ctx.theme.minor : null
    const asian = !name ? base.asian : theme && !/[가-힣]/.test(name) ? theme.asian : name
    return {
      ...base, latin: name ?? base.latin, asian, size: va && va !== 'baseline' ? size * 0.65 : size, raise: va === 'superscript' ? size * 0.35 : va === 'subscript' ? -size * 0.14 : 0,
      bold: flag(el, 'b') ?? base.bold, italic: flag(el, 'i') ?? base.italic, strike: flag(el, 'strike') ?? base.strike, underline: u ? (u.attrs.val === 'none' ? undefined : /double/.test(u.attrs.val ?? '') ? 'double' : 'single') : base.underline, color: this.color(kid(el, 'color')) ?? base.color,
    }
  }
  fill(el: El | null | undefined, dxf = false): string | null {
    const p = kid(el, 'patternFill')
    if (p) {
      const t = p.attrs.patternType ?? (dxf ? 'solid' : 'none')
      if (t === 'none') return null
      const [fg, bg] = [this.color(kid(p, 'fgColor')), this.color(kid(p, 'bgColor'))]
      if (t === 'solid') return dxf ? (bg ?? fg) : (fg ?? '#000000')
      const share = { darkGray: 0.75, mediumGray: 0.5, lightGray: 0.25, gray125: 0.125, gray0625: 0.0625 }[t] ?? 0.4
      return mix(bg ?? '#ffffff', fg ?? '#000000', share)
    }
    const g = kid(el, 'gradientFill')
    const stops = kids(g, 'stop').map((s) => this.color(kid(s, 'color'))).filter((c): c is string => !!c)
    return stops.length ? mix(stops[0], stops[stops.length - 1], 0.5) : null
  }
  sides(el: El | null | undefined): Sides {
    const out: Sides = {}
    const read = (k: El | null): Border | undefined => {
      const w = WIDTH[k?.attrs.style ?? '']
      return w && { color: this.color(kid(k, 'color')) ?? '#000000', width: w[0], dash: w[1], double: k!.attrs.style === 'double' }
    }
    for (const [name, alt] of [['left', 'start'], ['right', 'end'], ['top', ''], ['bottom', '']] as const) {
      const b = read(kid(el, name) ?? kid(el, alt))
      if (b) out[name] = b
    }
    const d = read(kid(el, 'diagonal'))
    if (d && /^(1|true)$/.test(el?.attrs.diagonalUp ?? '')) out.up = d
    if (d && /^(1|true)$/.test(el?.attrs.diagonalDown ?? '')) out.down = d
    return out
  }
  dxf(f: Format, id: number): Format {
    const d = this.dxfs[id]
    if (!d) return f
    const code = kid(d, 'numFmt')?.attrs.formatCode
    return { ...f, style: this.font(kid(d, 'font'), f.style), fill: this.fill(kid(d, 'fill'), true) ?? f.fill, sides: { ...f.sides, ...this.sides(kid(d, 'border')) }, code: code ?? f.code }
  }
  sheet(i: number): El | null {
    const s = this.sheets[i]
    return (s.el ??= this.ctx.opc.xml(s.part))
  }
  rows(i: number): Map<number, Rows> {
    const s = this.sheets[i]
    let out = this.data.get(s.part)
    if (out) return out
    this.data.set(s.part, (out = new Map()))
    let r = -1
    for (const row of kids(kid(this.sheet(i), 'sheetData'), 'row')) {
      r = row.attrs.r ? n(row, 'r') - 1 : r + 1
      const cells = new Map<number, Cell>()
      let c = -1
      for (const el of kids(row, 'c')) {
        const ref = /^([A-Z]+)/.exec(el.attrs.r ?? '')
        c = ref ? colOf(ref[1]) : c + 1
        const t = el.attrs.t ?? 'n'
        const raw = kid(el, 'v')
        const text = raw ? textOf(raw) : ''
        const cell: Cell = { v: null, s: n(el, 's') }
        if (t === 's') {
          const si = this.strings[Number(text)]
          if (raw && si) {
            if (kid(si, 'r') && plainText(si).length < 5000) cell.rich = si
            cell.v = plainText(si)
          }
        } else if (t === 'inlineStr') {
          const is = kid(el, 'is')
          if (is && kid(is, 'r')) cell.rich = is
          cell.v = plainText(is)
        } else if (t === 'b') cell.v = raw ? text === '1' || text === 'true' : null
        else if (t === 'e') [cell.v, cell.error] = [text, true]
        else if (t === 'str') cell.v = raw ? text : null
        else if (t === 'd') {
          const d = Date.parse(`${text}${/[zZ]|[+-]\d\d:/.test(text) ? '' : 'Z'}`)
          cell.v = Number.isFinite(d) ? d / 86400000 + 25569 : text
        } else cell.v = raw && text !== '' ? (num(text) ?? text) : null
        if (cell.v === null && kid(el, 'f')) this.ctx.lost.add('formula')
        if (typeof cell.v === 'string') cell.v = cell.v.replace(/_x([\dA-Fa-f]{4})_/g, (_, h: string) => (h === '000D' || h === '000d' ? '' : String.fromCharCode(parseInt(h, 16)))).replace(/\r\n?/g, '\n')
        cells.set(c, cell)
      }
      out.set(r, { height: num(row.attrs.ht) ?? null, hidden: /^(1|true)$/.test(row.attrs.hidden ?? ''), cells })
    }
    return out
  }
  /** Values of the cells a chart refers to. */
  lookup = (ref: string): (string | number | null)[] => {
    const out: (string | number | null)[] = []
    for (const { sheet, range } of parseName(ref)) {
      const i = this.sheets.findIndex((s) => s.name === sheet)
      if (i < 0 || this.sheets[i].type !== 'worksheet') continue
      const rows = this.rows(i)
      const last = Math.min(range.r2, Math.max(range.r1, ...rows.keys()))
      for (let r = range.r1; r <= last; r++) for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 5000); c++) {
        const v = rows.get(r)?.cells.get(c)?.v ?? null
        out.push(typeof v === 'boolean' ? String(v) : v)
      }
    }
    return out
  }
}
/** Cells hold no more than this. */
const MAX_TEXT = 32767
const plainText = (si: El | null) => kids(si).map((k) => (k.name === 't' ? textOf(k) : k.name === 'r' ? textOf(kid(k, 't')) : '')).join('').slice(0, MAX_TEXT)

export async function drawSheets(ctx: Ctx, pdf: PdfWriter, step: (done: number) => Promise<void>, name: string, options: SheetOptions = {}, now = new Date()) {
  const book = new Book(ctx)
  ctx.lookup = book.lookup
  let shown = book.sheets.map((s, i) => ({ s, i })).filter(({ s }) => !s.hidden)
  if (!shown.length) shown = book.sheets.map((s, i) => ({ s, i }))
  const plans: { s: (typeof shown)[number]; print: SheetPrint | null }[] = []
  for (const [k, q] of shown.entries()) {
    await step((k / shown.length) * 0.3)
    if (q.s.type === 'worksheet') {
      const p = new SheetPrint(book, q.i, options)
      if (p.pages.length) plans.push({ s: q, print: p })
    } else if (q.s.type === 'chartsheet') plans.push({ s: q, print: null })
  }
  const total = plans.reduce((q, p) => q + (p.print?.pages.length ?? 1), 0)
  let page = 0
  let last = Date.now()
  let number = 0
  for (const { s, print } of plans) {
    if (!print) {
      page++
      number++
      chartSheet(ctx, book, s.i, pdf)
      continue
    }
    if (print.first !== null) number = print.first - 1
    for (const p of print.pages) {
      page++
      print.draw(pdf, p, { page: ++number, total, name, sheet: s.s.name, now })
      if (Date.now() - last > 60) {
        await step(0.3 + (page / total) * 0.7)
        last = Date.now()
      }
    }
  }
  // A workbook without anything in it still is a page.
  if (!pdf.pages.length && book.sheets.length) pdf.page(...PAPER[9])
}
function chartSheet(ctx: Ctx, book: Book, i: number, pdf: PdfWriter) {
  const el = book.sheet(i)
  const s = pdf.page(PAPER[9][1], PAPER[9][0])
  const { opc } = ctx
  const part = opc.rels(book.sheets[i].part).get(kid(el, 'drawing')?.attrs['r:id'] ?? '')?.target
  for (const f of deepAll(opc.xml(part), 'chart')) {
    const space = opc.xml(opc.rels(part!).get(f.attrs['r:id'] ?? '')?.target)
    if (space) drawChart(space, ctx, colorMap(null), s, 40, 40, s.width - 80, s.height - 80)
  }
}
const deepAll = (el: El | null, name: string): El[] => kids(el).flatMap((k) => (k.name === name ? [k] : deepAll(k, name)))

interface PagePart {
  rows: number[]
  cols: number[]
  titleRows: number[]
  titleCols: number[]
}
interface Rule {
  range: Range[]
  el: El
  priority: number
  stats?: { values: number[]; sorted: number[]; counts: Map<unknown, number> }
}

class SheetPrint {
  readonly pages: PagePart[] = []
  readonly first: number | null
  private el: El
  private part: string
  private rows: Map<number, Rows>
  private widths: number[] = []
  private widthOf: (c: number) => number
  private heights = new Map<number, number>()
  private merges = new Map<string, Range>()
  private covered = new Map<string, Range>()
  private links = new Map<string, string>()
  private rules: Rule[] = []
  private tables: { range: Range; name: string; head: number; foot: number; stripes: boolean; colStripes: boolean; first: boolean; last: boolean }[] = []
  private paper: [number, number]
  private margin: { l: number; r: number; t: number; b: number; h: number; f: number }
  private scale = 1
  private defaultHeight: number
  private formatCache = new Map<string, Format>()

  constructor(private book: Book, private index: number, options: SheetOptions) {
    const el = (this.el = book.sheet(index) ?? { name: 'worksheet', attrs: {}, kids: [] })
    this.part = book.sheets[index].part
    this.rows = book.rows(index)
    const { opc } = book.ctx
    const setup = kid(el, 'pageSetup')
    let paper = PAPER[n(setup, 'paperSize', 9)] ?? PAPER[9]
    if (setup?.attrs.orientation === 'landscape') paper = [paper[1], paper[0]]
    this.paper = paper
    const m = kid(el, 'pageMargins')
    const inch = (k: string, or: number) => n(m, k, or) * 72
    this.margin = { l: inch('left', 0.7), r: inch('right', 0.7), t: inch('top', 0.75), b: inch('bottom', 0.75), h: inch('header', 0.3), f: inch('footer', 0.3) }
    this.first = /^(1|true)$/.test(setup?.attrs.useFirstPageNumber ?? '') ? n(setup, 'firstPageNumber', 1) : null
    // Widths are given in digits of the usual font.
    const fp = kid(el, 'sheetFormatPr')
    const px = (w: number) => Math.floor(((256 * w + Math.floor(128 / book.digit)) / 256) * book.digit) * 0.75
    const usual = num(fp?.attrs.defaultColWidth) !== undefined ? px(n(fp, 'defaultColWidth')) : Math.ceil((n(fp, 'baseColWidth', 8) * book.digit + 5) / 8) * 8 * 0.75
    const cols = kids(kid(el, 'cols'), 'col').map((c) => ({ min: n(c, 'min') - 1, max: n(c, 'max') - 1, w: /^(1|true)$/.test(c.attrs.hidden ?? '') ? 0 : c.attrs.width === undefined ? usual : px(n(c, 'width')) }))
    this.widthOf = (c) => (this.widths[c] ??= cols.find((q) => c >= q.min && c <= q.max)?.w ?? usual)
    const [a, d] = book.ctx.fonts.metrics(book.normal.latin)
    this.defaultHeight = num(fp?.attrs.defaultRowHeight) ?? Math.max(12, Math.ceil(((a + d) * book.normal.size * 4) / 3 + 1) * 0.75)
    for (const q of kids(kid(el, 'mergeCells'), 'mergeCell')) {
      const r = parseRef(q.attrs.ref ?? '')
      if (!r || (r.c2 - r.c1 + 1) * (r.r2 - r.r1 + 1) > 200000) continue
      this.merges.set(`${r.r1},${r.c1}`, r)
      for (let y = r.r1; y <= r.r2; y++) for (let x = r.c1; x <= r.c2; x++) this.covered.set(`${y},${x}`, r)
    }
    for (const h of kids(kid(el, 'hyperlinks'), 'hyperlink')) {
      const r = parseRef(h.attrs.ref ?? '')
      const rel = opc.rels(this.part).get(h.attrs['r:id'] ?? '')
      if (r && rel?.external) this.links.set(`${r.r1},${r.c1}`, rel.target)
    }
    for (const cf of kids(el, 'conditionalFormatting')) {
      const range = (cf.attrs.sqref ?? '').split(/\s+/).map(parseRef).filter((r): r is Range => !!r)
      for (const r of kids(cf, 'cfRule')) this.rules.push({ range, el: r, priority: n(r, 'priority') })
    }
    this.rules.sort((x, y) => y.priority - x.priority)
    for (const t of kids(kid(el, 'tableParts'), 'tablePart')) {
      const q = opc.xml(opc.rels(this.part).get(t.attrs['r:id'] ?? '')?.target)
      const info = kid(q, 'tableStyleInfo')
      const range = parseRef(q?.attrs.ref ?? '')
      const on = (k: string) => /^(1|true)$/.test(info?.attrs[k] ?? '')
      if (range && info?.attrs.name) this.tables.push({ range, name: info.attrs.name, head: n(q, 'headerRowCount', 1), foot: n(q, 'totalsRowCount'), stripes: on('showRowStripes'), colStripes: on('showColumnStripes'), first: on('showFirstColumn'), last: on('showLastColumn') })
    }
    this.split(options)
  }
  private height(r: number): number {
    let h = this.heights.get(r)
    if (h !== undefined) return h
    const row = this.rows.get(r)
    const fp = kid(this.el, 'sheetFormatPr')
    if (row?.hidden) h = 0
    else if (row?.height != null) h = row.height
    else if (!row && /^(1|true)$/.test(fp?.attrs.zeroHeight ?? '')) h = 0
    else {
      h = this.defaultHeight
      // Nobody has worked out how tall this row is.
      for (const [c, cell] of row?.cells ?? []) {
        if (cell.v === null || this.covered.has(`${r},${c}`)) continue
        const f = this.format(r, c, cell)
        const [a, d] = this.book.ctx.fonts.metrics(f.style.latin)
        const one = (a + d) * f.style.size + 2
        if (f.wrap && !f.turn) h = Math.max(h, this.lay(f, this.short(cell, f, this.widthOf(c), 409), this.widthOf(c) - 4).reduce((q, l) => q + l.height, 0) + 2)
        else if (typeof cell.v === 'string' && cell.v.includes('\n') && f.wrap) h = Math.max(h, one * cell.v.split('\n').length)
        else h = Math.max(h, one)
      }
      // Rows get no taller than this.
      h = Math.min(409, h)
    }
    this.heights.set(r, h)
    return h
  }

  // ---------------------------------------------------------------- pages

  private named(name: string) {
    const d = this.book.names.find((q) => q.attrs.name === `_xlnm.${name}` && n(q, 'localSheetId', -1) === this.sheetIndex())
    return d ? parseName(textOf(d)).map((q) => q.range) : []
  }
  private sheetIndex = () => this.index
  /** The part of the sheet that has something to show. */
  private used(): Range | null {
    let u: Range | null = null
    const add = (r1: number, c1: number, r2 = r1, c2 = c1) => {
      u = u ? { r1: Math.min(u.r1, r1), c1: Math.min(u.c1, c1), r2: Math.max(u.r2, r2), c2: Math.max(u.c2, c2) } : { r1, c1, r2, c2 }
    }
    for (const [r, row] of this.rows) for (const [c, cell] of row.cells) {
      const f = this.book.formats[cell.s]
      if ((cell.v !== null && cell.v !== '') || (f && ((f.fill && f.fill !== '#ffffff') || Object.keys(f.sides).length))) {
        const m = this.covered.get(`${r},${c}`)
        if (m) add(m.r1, m.c1, Math.min(m.r2, m.r1 + 5000), Math.min(m.c2, m.c1 + 500))
        else {
          add(r, c)
          // Text may reach into the empty cells to its right.
          if (typeof cell.v === 'string' && f && !f.wrap && f.h !== 'right' && f.h !== 'center' && !f.turn) {
            let [k, w] = [c, this.widthOf(c)]
            const need = Math.min(3000, cell.v.length * f.style.size * 0.5) > w ? this.text(f, this.short(cell, f, 2000, f.style.size)).reduce((q, i) => q + (i.type === 'text' ? this.wide(i.text, i.style) : 0), 0) + 4 : 0
            while (need > w && k < c + 60 && (row.cells.get(k + 1)?.v ?? null) === null) w += this.widthOf(++k)
            if (k > c) add(r, k)
          }
        }
      }
    }
    for (const t of this.tables) add(t.range.r1, t.range.c1, t.range.r2, t.range.c2)
    for (const { box } of this.drawings()) {
      if (box.w <= 0 || box.h <= 0) continue
      add(this.cellAt(box.y, false), this.cellAt(box.x, true), this.cellAt(box.y + box.h - 0.5, false), this.cellAt(box.x + box.w - 0.5, true))
    }
    // Everything from the first cell on is printed.
    return u && { ...(u as Range), r1: 0, c1: 0 }
  }
  private cellAt(v: number, across: boolean) {
    let i = 0
    for (let p = 0; i < (across ? 16383 : 200000); i++) {
      p += across ? this.widthOf(i) : this.height(i)
      if (p > v) break
    }
    return i
  }
  private split(options: SheetOptions) {
    const areas = this.named('Print_Area')
    const used = this.used()
    if (!areas.length && !used) return
    const clip = (r: Range): Range => ({ r1: r.r1, c1: r.c1, r2: Math.min(r.r2, Math.max(used?.r2 ?? 0, r.r1, r.r2 < 100000 ? r.r2 : 0)), c2: Math.min(r.c2, Math.max(used?.c2 ?? 0, r.c1, r.c2 < 1000 ? r.c2 : 0)) })
    const list = areas.length ? areas.map(clip) : [used!]
    const titles = this.named('Print_Titles')
    const titleRows = titles.find((t) => t.c2 - t.c1 > 16000)
    const titleCols = titles.find((t) => t.r2 - t.r1 > 1000000)
    const span = (a: number, b: number, size: (i: number) => number) => Array.from({ length: Math.max(0, Math.min(2e6, b - a + 1)) }, (_, i) => a + i).filter((i) => size(i) > 0)
    const [W, H] = [Math.max(20, this.paper[0] - this.margin.l - this.margin.r), Math.max(20, this.paper[1] - this.margin.t - this.margin.b)]
    const setup = kid(this.el, 'pageSetup')
    const fit = /^(1|true)$/.test(at(this.el, 'sheetPr/pageSetUpPr')?.attrs.fitToPage ?? '')
    const sum = (l: number[], size: (i: number) => number) => l.reduce((q, i) => q + size(i), 0)
    const [cw, rh] = [(c: number) => this.widthOf(c), (r: number) => this.height(r)]
    this.scale = Math.max(0.1, Math.min(4, n(setup, 'scale', 100) / 100))
    const breaks = (name: string) => (fit ? new Set<number>() : new Set(kids(kid(this.el, name), 'brk').map((b) => n(b, 'id'))))
    const [rb, cb] = [breaks('rowBreaks'), breaks('colBreaks')]
    const cut = (l: number[], size: (i: number) => number, room: number, at: Set<number>, repeat: number[]) => {
      const out: number[][] = [[]]
      let used = 0
      for (const i of l) {
        const cur = out[out.length - 1]
        const head = repeat.length && cur.length && i > repeat[repeat.length - 1] ? 0 : 0
        if (cur.length && (used + size(i) + head > room + 0.5 || at.has(i))) {
          out.push([])
          used = repeat.length && i > repeat[repeat.length - 1] ? sum(repeat, size) : 0
        }
        out[out.length - 1].push(i)
        used += size(i)
      }
      return out
    }
    for (const area of list) {
      const rows = span(area.r1, area.r2, rh)
      const cols = span(area.c1, area.c2, cw)
      if (!rows.length || !cols.length) continue
      const tr = titleRows ? span(titleRows.r1, titleRows.r2, rh) : []
      const tc = titleCols ? span(titleCols.c1, titleCols.c2, cw) : []
      if (fit) {
        const [fw, fh] = [n(setup, 'fitToWidth', 1), n(setup, 'fitToHeight', 1)]
        let k = 1
        if (fw) k = Math.min(k, (W * fw) / sum(cols, cw))
        if (fh) k = Math.min(k, (H * fh) / sum(rows, rh))
        // Several pages rarely fill up to the last cell.
        while (k > 0.1 && ((fw > 1 && cut(cols, cw, W / k, cb, tc).length > fw) || (fh > 1 && cut(rows, rh, H / k, rb, tr).length > fh))) k *= 0.97
        this.scale = Math.max(0.1, k)
      }
      if (options.fitWidth) {
        const wide = sum(cols, cw) * this.scale
        // Letters must stay readable; sheets wider than that are cut as usual.
        if (wide > W && W / wide >= 0.4) this.scale *= W / wide
        if (W / wide >= 0.4) cb.clear()
      }
      // Letters stand in for others here: a sheet a hair too wide should not spill onto a page of its own.
      const wide = sum(cols, cw) * this.scale
      if (!cb.size && wide > W && wide < W * 1.03) this.scale *= W / wide
      const xs = cut(cols, cw, W / this.scale, cb, tc)
      const ys = cut(rows, rh, H / this.scale, rb, tr)
      const push = (r: number[], c: number[]) => {
        const page: PagePart = { rows: r, cols: c, titleRows: tr.filter((q) => q < r[0]), titleCols: tc.filter((q) => q < c[0]) }
        // Pages with nothing on them are not printed.
        if (areas.length || (xs.length === 1 && ys.length === 1) || this.occupied(page)) this.pages.push(page)
      }
      if (setup?.attrs.pageOrder === 'overThenDown') for (const r of ys) for (const c of xs) push(r, c)
      else for (const c of xs) for (const r of ys) push(r, c)
    }
  }
  private occupied(p: PagePart) {
    const [c1, c2] = [p.cols[0], p.cols[p.cols.length - 1]]
    for (const r of p.rows) for (const [c, cell] of this.rows.get(r)?.cells ?? []) {
      if (c < 0 || c > c2) continue
      const f = this.book.formats[cell.s]
      if (c < c1) {
        if (typeof cell.v === 'string' && cell.v.length * 4 > this.widthOf(c)) return true
        continue
      }
      if ((cell.v !== null && cell.v !== '') || (f && (f.fill || Object.keys(f.sides).length))) return true
    }
    const [x1, x2] = [this.offset(c1, true), this.offset(c2 + 1, true)]
    const [y1, y2] = [this.offset(p.rows[0], false), this.offset(p.rows[p.rows.length - 1] + 1, false)]
    if (this.drawings().some(({ box: b }) => b.x < x2 && b.x + b.w > x1 && b.y < y2 && b.y + b.h > y1)) return true
    return [...this.merges.values()].some((m) => m.c1 <= c2 && m.c2 >= c1 && m.r1 <= p.rows[p.rows.length - 1] && m.r2 >= p.rows[0] && this.rows.get(m.r1)?.cells.get(m.c1)?.v != null)
  }
  private offs: { x: number[]; y: number[] } = { x: [0], y: [0] }
  /** Distance of a column or row from the top left corner of the sheet. */
  private offset(i: number, across: boolean): number {
    const l = across ? this.offs.x : this.offs.y
    while (l.length <= i) l.push(l[l.length - 1] + (across ? this.widthOf(l.length - 1) : this.height(l.length - 1)))
    return l[i]
  }

  // ---------------------------------------------------------------- cells

  private format(r: number, c: number, cell: Cell | undefined): Format {
    const id = cell?.s ?? 0
    let f = this.book.formats[id] ?? this.book.formats[0]
    const t = this.tables.find((q) => r >= q.range.r1 && r <= q.range.r2 && c >= q.range.c1 && c <= q.range.c2)
    if (!t && !this.rules.length) return f
    const key = `${r},${c}`
    const old = this.formatCache.get(key)
    if (old) return old
    if (t) f = this.dress(f, t, r, c)
    for (const q of this.rules) if (q.range.some((g) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2)) f = this.rule(q, f, cell, r, c)
    if (this.formatCache.size < 200000) this.formatCache.set(key, f)
    return f
  }
  /** Look of a built-in table style; cells keep what they say themselves. */
  private dress(f: Format, t: (typeof this.tables)[number], r: number, c: number): Format {
    const m = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(t.name)
    if (!m) return f
    const no = Number(m[2]) - 1
    const { colors } = this.book.ctx.theme
    const a = no % 7 ? colors[`accent${no % 7}`] : colors.dk1
    const pale = (k: number) => mix('#ffffff', a, k)
    const kind = m[1] === 'Light' ? `L${Math.floor(no / 7)}` : m[1] === 'Medium' ? `M${Math.floor(no / 7)}` : 'D'
    const [head, foot] = [r < t.range.r1 + t.head, t.foot > 0 && r > t.range.r2 - t.foot]
    const band = t.stripes && !head && !foot && (r - t.range.r1 - t.head) % 2 === 0
    const [first, last] = [r === t.range.r1, r === t.range.r2]
    let fill: string | null = null
    let ink: string | null = null
    const s: Sides = {}
    const thin = (color: string): Border => ({ color, width: 0.75 })
    if (kind === 'L0' || kind === 'L2' || kind === 'M0') {
      if (band) fill = pale(0.2)
      if (kind === 'M0' && head) [fill, ink] = [a, '#ffffff']
      const l = kind === 'M0' ? pale(0.6) : a
      if (first || (kind === 'M0' && !first)) s.top = thin(l)
      if (last || head) s.bottom = thin(l)
      if (kind === 'L2') Object.assign(s, { left: thin(a), right: thin(a), top: thin(a), bottom: thin(a) })
      if (kind === 'L2') fill = band ? pale(0.2) : null
      if (kind === 'M0') {
        if (c === t.range.c1) s.left = thin(l)
        if (c === t.range.c2) s.right = thin(l)
      }
    } else if (kind === 'L1') {
      if (head) [fill, ink] = [a, '#ffffff']
      s.top = thin(a)
      if (last) s.bottom = thin(a)
      if (c === t.range.c1) s.left = thin(a)
      if (c === t.range.c2) s.right = thin(a)
    } else if (kind === 'M1') {
      fill = head || foot ? a : band ? pale(0.4) : pale(0.2)
      if (head || foot) ink = '#ffffff'
      for (const k of ['left', 'right', 'top', 'bottom'] as const) s[k] = thin('#ffffff')
    } else if (kind === 'M2') {
      if (head) [fill, ink] = [a, '#ffffff']
      else if (band) fill = '#d9d9d9'
      if (first || last) s[first ? 'top' : 'bottom'] = { color: '#000000', width: 1.5 }
    } else if (kind === 'M3') {
      fill = band ? pale(0.4) : pale(0.2)
      for (const k of ['left', 'right', 'top', 'bottom'] as const) s[k] = thin(pale(0.6))
    } else [fill, ink] = head ? ['#000000', '#ffffff'] : [band ? mix('#000000', a, 0.75) : a, '#ffffff']
    const plain = f.style.color === '#000000' || f.style.color === colors.dk1
    const bold = f.style.bold || head || foot || (t.first && c === t.range.c1) || (t.last && c === t.range.c2)
    return { ...f, fill: f.fill ?? fill, sides: { ...s, ...f.sides }, style: { ...f.style, bold, color: ink && plain ? ink : f.style.color } }
  }
  private rule(q: Rule, f: Format, cell: Cell | undefined, r: number, c: number): Format {
    const type = q.el.attrs.type
    const v = cell?.v ?? null
    const id = num(q.el.attrs.dxfId)
    const use = () => (id === undefined ? f : this.book.dxf(f, id))
    const args = kids(q.el, 'formula').map(textOf)
    const value = (s: string | undefined): string | number | null => {
      if (s === undefined) return null
      const lit = /^"(.*)"$/.exec(s)
      if (lit) return lit[1].replaceAll('""', '"')
      if (num(s) !== undefined) return num(s)!
      const ref = parseRef(s)
      if (!ref) return null
      const org = q.range[0]
      const [rr, cc] = [/\$\d/.test(s) ? ref.r1 : ref.r1 + r - org.r1, /^\$/.test(s) ? ref.c1 : ref.c1 + c - org.c1]
      const x = this.rows.get(rr)?.cells.get(cc)?.v ?? null
      return typeof x === 'boolean' ? String(x) : x
    }
    const stats = () => {
      if (q.stats) return q.stats
      const values: number[] = []
      const counts = new Map<unknown, number>()
      for (const g of q.range) for (const [y, row] of this.rows) {
        if (y < g.r1 || y > g.r2) continue
        for (const [x, o] of row.cells) {
          if (x < g.c1 || x > g.c2 || o.v === null) continue
          if (typeof o.v === 'number') values.push(o.v)
          counts.set(o.v, (counts.get(o.v) ?? 0) + 1)
        }
      }
      return (q.stats = { values, sorted: [...values].sort((a, b) => a - b), counts })
    }
    const compare = (op: string | undefined, a: typeof v, x: string | number | null, y: string | number | null) => {
      if (a === null || x === null || typeof a !== typeof x) return op === 'notEqual' && a !== null
      const [p, s, e] = [a as number, x as number, y as number]
      return { equal: p === s, notEqual: p !== s, greaterThan: p > s, lessThan: p < s, greaterThanOrEqual: p >= s, lessThanOrEqual: p <= s, between: p >= s && p <= e, notBetween: p < s || p > e }[op ?? 'equal'] ?? false
    }
    const text = String(v ?? '').toLowerCase()
    const want = (q.el.attrs.text ?? '').toLowerCase()
    switch (type) {
      case 'cellIs': return compare(q.el.attrs.operator, v, value(args[0]), value(args[1])) ? use() : f
      case 'expression': {
        // Only plain comparisons are understood.
        const m = /^(\$?[A-Z]{1,3}\$?\d+)\s*(<>|<=|>=|=|<|>)\s*(.+)$/.exec(args[0] ?? '')
        if (!m) return f
        const op = { '=': 'equal', '<>': 'notEqual', '<': 'lessThan', '>': 'greaterThan', '<=': 'lessThanOrEqual', '>=': 'greaterThanOrEqual' }[m[2]]
        return compare(op, value(m[1]), value(m[3]), null) ? use() : f
      }
      case 'containsText': return want && text.includes(want) ? use() : f
      case 'notContainsText': return !text.includes(want) ? use() : f
      case 'beginsWith': return want && text.startsWith(want) ? use() : f
      case 'endsWith': return want && text.endsWith(want) ? use() : f
      case 'containsBlanks': return !text.trim() ? use() : f
      case 'notContainsBlanks': return text.trim() ? use() : f
      case 'containsErrors': return cell?.error ? use() : f
      case 'duplicateValues': return v !== null && (stats().counts.get(v) ?? 0) > 1 ? use() : f
      case 'uniqueValues': return v !== null && stats().counts.get(v) === 1 ? use() : f
      case 'aboveAverage': {
        if (typeof v !== 'number') return f
        const { values } = stats()
        const mean = values.reduce((x, y) => x + y, 0) / values.length
        return (/^(0|false)$/.test(q.el.attrs.aboveAverage ?? '') ? v < mean : v > mean) ? use() : f
      }
      case 'top10': {
        if (typeof v !== 'number') return f
        const { sorted } = stats()
        const rank = n(q.el, 'rank', 10)
        const k = Math.max(1, /^(1|true)$/.test(q.el.attrs.percent ?? '') ? Math.floor((sorted.length * rank) / 100) : rank)
        return (/^(1|true)$/.test(q.el.attrs.bottom ?? '') ? v <= (sorted[Math.min(k, sorted.length) - 1] ?? 0) : v >= (sorted[Math.max(0, sorted.length - k)] ?? 0)) ? use() : f
      }
      case 'colorScale': case 'dataBar': {
        if (typeof v !== 'number') return f
        const el = kid(q.el, type)
        const { sorted } = stats()
        const at = kids(el, 'cfvo').map((o) => {
          const x = num(o.attrs.val) ?? 0
          const [lo, hi] = [sorted[0], sorted[sorted.length - 1]]
          return { min: lo, max: hi, num: x, percent: lo + ((hi - lo) * x) / 100, percentile: sorted[Math.round(((sorted.length - 1) * x) / 100)] }[o.attrs.type ?? 'num'] ?? (/max/i.test(o.attrs.type ?? '') ? hi : lo)
        })
        const colors = kids(el, 'color').map((o) => this.book.color(o) ?? '#ffffff')
        if (type === 'dataBar') return { ...f, bar: { color: colors[0] ?? '#638ec6', part: at[1] > at[0] ? Math.max(0, Math.min(1, (v - Math.min(at[0], sorted[0] >= 0 ? 0 : at[0])) / (at[1] - Math.min(at[0], sorted[0] >= 0 ? 0 : at[0])))) : 1 } } as Format
        for (let i = 1; i < at.length; i++) if (v <= at[i] || i === at.length - 1) return { ...f, fill: mix(colors[i - 1], colors[i], Math.max(0, Math.min(1, (v - at[i - 1]) / (at[i] - at[i - 1] || 1)))) }
        return f
      }
      default: return f
    }
  }
  private text(f: Format, cell: Cell): Inline[] {
    const push = (text: string, style: Style): Inline[] => text.split(/(\n)/).filter(Boolean).map((t): Inline => (t === '\n' ? { type: 'break', kind: 'line', style } : { type: 'text', text: t.replace(/\t/g, '    '), style }))
    if (cell.rich) return kids(cell.rich).flatMap((k) => (k.name === 't' ? push(textOf(k), f.style) : k.name === 'r' ? push(textOf(kid(k, 't')), this.book.font(kid(k, 'rPr'), { ...f.style })) : []))
    if (cell.error) return push(String(cell.v), f.style)
    const out = formatValue(cell.v!, f.code, this.book.date1904)
    return push(out.text, out.color ? { ...f.style, color: out.color } : f.style)
  }
  /** No more of a long text than there is room for. */
  private short(cell: Cell, f: Format, w: number, h: number): Cell {
    if (typeof cell.v !== 'string' || cell.v.length < 500 || cell.rich) return cell
    const most = Math.ceil((w * h) / (f.style.size * f.style.size * 0.15)) + 500
    return cell.v.length > most ? { ...cell, v: cell.v.slice(0, most) } : cell
  }
  private wide(text: string, style: Style) {
    let w = 0
    for (const ch of text) {
      const g = this.book.ctx.fonts.pick(isAsian(ch) ? style.asian : style.latin, style.bold, style.italic, ch)
      w += (g.font.advance(g.gid) * style.size * g.stretch) / 1e5
    }
    return w
  }
  private lay(f: Format, cell: Cell, width: number, align: Para['align'] = 'left'): Line[] {
    const items = this.text(f, cell)
    return layout(items, { ...PARA, align }, Math.max(3, width), this.book.ctx.fonts, f.style)
  }

  draw(pdf: PdfWriter, p: PagePart, info: { page: number; total: number; name: string; sheet: string; now: Date }) {
    const s = pdf.page(...this.paper)
    const opt = kid(this.el, 'printOptions')
    const yes = (k: string) => /^(1|true)$/.test(opt?.attrs[k] ?? '')
    const cols = [...p.titleCols, ...p.cols]
    const rows = [...p.titleRows, ...p.rows]
    const w = cols.reduce((q, c) => q + this.widthOf(c), 0)
    const h = rows.reduce((q, r) => q + this.height(r), 0)
    const [W, H] = [this.paper[0] - this.margin.l - this.margin.r, this.paper[1] - this.margin.t - this.margin.b]
    this.edges(s, info)
    s.save()
    s.transform(this.scale, 0, 0, this.scale, this.margin.l + (yes('horizontalCentered') ? Math.max(0, (W - w * this.scale) / 2) : 0), this.margin.t + (yes('verticalCentered') ? Math.max(0, (H - h * this.scale) / 2) : 0))
    const blocks: { rows: number[]; cols: number[]; x: number; y: number }[] = []
    const tw = p.titleCols.reduce((q, c) => q + this.widthOf(c), 0)
    const th = p.titleRows.reduce((q, r) => q + this.height(r), 0)
    if (p.titleRows.length && p.titleCols.length) blocks.push({ rows: p.titleRows, cols: p.titleCols, x: 0, y: 0 })
    if (p.titleRows.length) blocks.push({ rows: p.titleRows, cols: p.cols, x: tw, y: 0 })
    if (p.titleCols.length) blocks.push({ rows: p.rows, cols: p.titleCols, x: 0, y: th })
    blocks.push({ rows: p.rows, cols: p.cols, x: tw, y: th })
    for (const b of blocks) this.block(s, b.rows, b.cols, b.x, b.y, yes('gridLines'))
    s.restore()
  }
  /** Draws a stretch of cells with what lies on top of them. */
  private block(s: Sheet, rows: number[], cols: number[], x0: number, y0: number, grid: boolean) {
    const [r1, r2, c1, c2] = [rows[0], rows[rows.length - 1], cols[0], cols[cols.length - 1]]
    // From the corner of the sheet to this place on the page.
    const [dx, dy] = [x0 - this.offset(c1, true), y0 - this.offset(r1, false)]
    const X = (c: number) => this.offset(c, true) + dx
    const Y = (r: number) => this.offset(r, false) + dy
    const [w, h] = [X(c2 + 1) - x0, Y(r2 + 1) - y0]
    s.save()
    s.clipRect(x0 - 1, y0 - 1, w + 2, h + 2)
    const texts: (() => void)[] = []
    const lines: (() => void)[] = []
    const seen = new Set<Range>()
    for (const r of rows) {
      const row = this.rows.get(r)
      const inTable = this.tables.some((t) => r >= t.range.r1 && r <= t.range.r2)
      const list = new Set<number>(row ? [...row.cells.keys()].filter((c) => c >= c1 && c <= c2) : [])
      if (inTable || this.rules.length) for (const c of cols) if (inTable || this.rules.some((q) => q.range.some((g) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2))) list.add(c)
      // Text from the left of the page may reach into it.
      if (row) for (let c = c1 - 1; c >= Math.max(0, c1 - 30); c--) {
        const cell = row.cells.get(c)
        if (cell && cell.v !== null && cell.v !== '') {
          if (typeof cell.v === 'string' && !this.covered.has(`${r},${c}`)) list.add(c)
          break
        }
      }
      for (const c of list) {
        if (!this.widthOf(c) || !this.height(r)) continue
        const cell = row?.cells.get(c)
        const f = this.format(r, c, cell)
        const m = this.covered.get(`${r},${c}`)
        const [x, y, cw, ch] = [X(c), Y(r), this.widthOf(c), this.height(r)]
        const sides = f.sides
        if (sides.left || sides.right || sides.top || sides.bottom || sides.up || sides.down) lines.push(() => {
          if (sides.left && !(m && c > m.c1)) edge(s, x, y, x, y + ch, sides.left)
          if (sides.right && !(m && c < m.c2)) edge(s, x + cw, y, x + cw, y + ch, sides.right)
          if (sides.top && !(m && r > m.r1)) edge(s, x, y, x + cw, y, sides.top)
          if (sides.bottom && !(m && r < m.r2)) edge(s, x, y + ch, x + cw, y + ch, sides.bottom)
          if (sides.up && !m) edge(s, x, y + ch, x + cw, y, sides.up)
          if (sides.down && !m) edge(s, x, y, x + cw, y + ch, sides.down)
          if (m && r === m.r1 && c === m.c1) {
            if (sides.up) edge(s, x, Y(m.r2 + 1), X(m.c2 + 1), y, sides.up)
            if (sides.down) edge(s, x, y, X(m.c2 + 1), Y(m.r2 + 1), sides.down)
          }
        })
        if (m) continue
        if (f.fill && c >= c1) s.rect(x, y, cw + 0.15, ch + 0.15, f.fill)
        this.bar(s, f, x, y, cw, ch)
        if (cell && cell.v !== null && cell.v !== '') texts.push(() => this.cell(s, f, cell, r, c, { x, y, w: cw, h: ch }, row!, X))
      }
    }
    for (const m of this.merges.values()) {
      if (m.r1 > r2 || m.r2 < r1 || m.c1 > c2 || m.c2 < c1 || seen.has(m)) continue
      seen.add(m)
      const cell = this.rows.get(m.r1)?.cells.get(m.c1)
      const f = this.format(m.r1, m.c1, cell)
      const box = { x: X(m.c1), y: Y(m.r1), w: X(m.c2 + 1) - X(m.c1), h: Y(m.r2 + 1) - Y(m.r1) }
      if (f.fill) s.rect(box.x, box.y, box.w + 0.15, box.h + 0.15, f.fill)
      if (cell && cell.v !== null && cell.v !== '') texts.push(() => this.cell(s, f, cell, m.r1, m.c1, box, null, X))
    }
    if (grid) {
      for (const r of [...rows, r2 + 1]) s.line(x0, Y(r), x0 + w, Y(r), { color: '#a6a6a6', width: 0.3 })
      for (const c of [...cols, c2 + 1]) s.line(X(c), y0, X(c), y0 + h, { color: '#a6a6a6', width: 0.3 })
    }
    lines.forEach((q) => q())
    texts.forEach((q) => q())
    s.restore()
    s.save()
    s.clipRect(x0, y0, w, h)
    for (const d of this.drawings()) {
      const b = { ...d.box, x: d.box.x + dx, y: d.box.y + dy }
      if (b.x > x0 + w || b.x + b.w < x0 || b.y > y0 + h || b.y + b.h < y0) continue
      d.draw(s, b)
    }
    s.restore()
  }
  private bar(s: Sheet, f: Format, x: number, y: number, w: number, h: number) {
    const b = (f as Format & { bar?: { color: string; part: number } }).bar
    if (b) s.rect(x + 1, y + 1, (w - 2) * b.part, h - 2, { angle: 0, stops: [{ at: 0, color: b.color }, { at: 1, color: mix(b.color, '#ffffff', 0.7) }] })
  }
  private cell(s: Sheet, f: Format, cell: Cell, r: number, c: number, b: Box, row: Rows | null, X: (c: number) => number) {
    cell = this.short(cell, f, f.wrap ? b.w : 2000, f.wrap ? b.h : f.style.size)
    const pad = 2
    const number = typeof cell.v === 'number'
    const general = f.h === 'general'
    let h = general ? (cell.error || typeof cell.v === 'boolean' ? 'center' : number ? 'right' : 'left') : f.h
    const shift = f.indent * this.book.digit * 0.75 * 1.3
    const url = this.links.get(`${r},${c}`)
    s.save()
    if (f.turn) {
      this.turned(s, f, cell, b, h)
      s.restore()
      return
    }
    if (f.wrap && !(number && general)) {
      const para: Para['align'] = h === 'center' || h === 'centerContinuous' ? 'center' : h === 'right' ? 'right' : h === 'justify' ? 'both' : h === 'distributed' ? 'distribute' : 'left'
      const width = b.w - pad * 2 - shift
      let lines = this.lay(f, cell, width, para)
      const tall = () => lines.reduce((q, l) => q + l.height, 0)
      // Letters here may be wider than those the row was measured with.
      let g = f
      for (let k = 0; k < 8 && tall() > b.h * 1.03 && tall() < b.h * 1.8; k++) {
        g = { ...g, style: { ...g.style, size: g.style.size * 0.96, scale: g.style.scale * 0.985 } }
        lines = this.lay(g, cell.rich ? cell : cell, width, para)
        if (cell.rich) break
      }
      let y = f.v === 'top' || tall() > b.h ? b.y + (f.v === 'bottom' && tall() > b.h ? Math.min(0, 0) : 0) + 1 : f.v === 'center' || f.v === 'distributed' || f.v === 'justify' ? b.y + (b.h - tall()) / 2 : b.y + b.h - tall() - 1
      s.clipRect(b.x, b.y, b.w, b.h)
      for (const l of lines) {
        if (y < b.y + b.h) drawLine(s, l, { ...PARA, align: para }, b.x + pad + (h === 'right' ? 0 : shift), y)
        y += l.height
      }
      if (url) s.link(b.x, b.y, b.w, b.h, url)
      s.restore()
      return
    }
    // Without wrapping, line breaks are not shown.
    const one: Cell = typeof cell.v === 'string' && cell.v.includes('\n') && !cell.rich ? { ...cell, v: cell.v.replaceAll('\n', '') } : cell
    let g = f
    let items = this.text(g, one).filter((i) => i.type === 'text')
    let l = layout(items, PARA, 1e5, this.book.ctx.fonts, f.style)[0]
    if (!l) return s.restore()
    const room = b.w - pad * 2 - shift
    let [lo, hi] = [b.x, b.x + b.w]
    if (h === 'centerContinuous' && row) {
      for (let k = c + 1; k < c + 100; k++) {
        const q = row.cells.get(k)
        if (!q || q.v !== null || this.book.formats[q.s]?.h !== 'centerContinuous') break
        hi = X(k + 1)
      }
      h = 'center'
    }
    if (l.width > room && (number || f.shrink || cell.error)) {
      if (number && general && f.code === 'General' && l.width > room) {
        // A plain number is rounded before it is made smaller.
        const v = cell.v as number
        for (let d = 8; d >= 0 && l.width > room; d--) {
          const t = String(+v.toFixed(d))
          if (Number(t) === 0 && v !== 0) break
          items = [{ type: 'text', text: t, style: f.style }]
          l = layout(items, PARA, 1e5, this.book.ctx.fonts, f.style)[0]
        }
      }
      const k = Math.max(0.2, room / l.width)
      if (k < 1) {
        g = { ...f, style: { ...f.style, ...(f.shrink ? { size: f.style.size * k } : k > 0.8 ? { scale: 100 * k } : { size: (f.style.size * k) / 0.8, scale: 80 }) } }
        items = items.map((i) => ({ ...i, style: { ...i.style, size: g.style.size, scale: g.style.scale } }))
        l = layout(items, PARA, 1e5, this.book.ctx.fonts, g.style)[0]
      }
    } else if (l.width > room && row) {
      // Text goes on over empty cells.
      const free = (k: number) => {
        const q = row.cells.get(k)
        return k >= 0 && (!q || q.v === null) && !this.covered.has(`${r},${k}`)
      }
      if (h !== 'right') for (let k = c + 1; hi < b.x + b.w + l.width && free(k) && k < c + 200; k++) hi = X(k + 1)
      if (h !== 'left' && h !== 'fill') for (let k = c - 1; lo > b.x - l.width && free(k); k--) lo = X(k)
    }
    const x = h === 'center' ? (b.x + (hi > b.x + b.w && f.h === 'centerContinuous' ? hi : b.x + b.w) - l.width) / 2 : h === 'right' ? b.x + b.w - pad - shift - l.width : b.x + pad + shift
    const y = f.v === 'top' ? b.y + 1 : f.v === 'center' || f.v === 'distributed' || f.v === 'justify' ? b.y + (b.h - l.height) / 2 : b.y + b.h - l.height - 0.5
    if (l.width > hi - lo - pad || l.height > b.h) s.clipRect(lo, b.y - 1, hi - lo, b.h + 2)
    if (h === 'fill' && l.width > 0) for (let k = 0; (k + 1) * l.width <= Math.max(l.width, b.w - pad); k++) drawLine(s, l, PARA, b.x + pad + k * l.width, y)
    else {
      const fill = number ? formatValue(cell.v!, f.code, this.book.date1904).fill : undefined
      if (fill !== undefined && items.length === 1 && l.width < room && items[0].type === 'text' && f.h !== 'left' && f.h !== 'center') {
        // The sign of a currency stands at the left edge, the amount at the right.
        const [a, z] = [items[0].text.slice(0, fill), items[0].text.slice(fill)]
        const part = (t: string) => layout([{ type: 'text', text: t, style: items[0].style }], PARA, 1e5, this.book.ctx.fonts, g.style)[0]
        drawLine(s, part(a), PARA, b.x + pad, y)
        const right = part(z)
        // Blanks at the end count here.
        drawLine(s, right, PARA, b.x + b.w - pad - right.glyphs.reduce((q, i) => q + i.w, 0), y)
      } else drawLine(s, l, PARA, x, y)
    }
    if (url) s.link(x, b.y, Math.min(l.width, hi - x), b.h, url)
    s.restore()
  }
  private turned(s: Sheet, f: Format, cell: Cell, b: Box, h: string) {
    const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2]
    if (f.turn === 255) {
      const lines = this.lay(f, { ...cell, rich: undefined, v: [...this.text(f, cell).map((i) => (i.type === 'text' ? i.text : '')).join('')].join('\n') }, b.w, 'center')
      const tall = lines.reduce((q, l) => q + l.height, 0)
      let y = f.v === 'top' ? b.y + 1 : f.v === 'center' ? cy - tall / 2 : b.y + b.h - tall - 1
      s.clipRect(b.x, b.y, b.w, b.h)
      for (const l of lines) {
        drawLine(s, l, { ...PARA, align: 'center' }, b.x, y)
        y += l.height
      }
      return
    }
    const straight = Math.abs(f.turn) === 90
    const lines = this.lay(f, cell, straight && f.wrap ? b.h - 2 : 1e5)
    const tall = lines.reduce((q, l) => q + l.height, 0)
    const wide = Math.max(...lines.map((l) => l.width))
    if (straight) {
      s.clipRect(b.x, b.y, b.w, b.h)
      s.turn(f.turn, cx, cy)
      const up = f.turn < 0
      let y = cy - tall / 2
      if (h === 'left' && f.h !== 'general') y = up ? cy - b.w / 2 + 1 : cy + b.w / 2 - tall - 1
      if (h === 'right' && f.h !== 'general') y = up ? cy + b.w / 2 - tall - 1 : cy - b.w / 2 + 1
      for (const l of lines) {
        const x = f.v === 'center' ? cx - l.width / 2 : (f.v === 'top') === up ? cx + b.h / 2 - l.width - 2 : cx - b.h / 2 + 2
        drawLine(s, l, PARA, x, y)
        y += l.height
      }
      return
    }
    const a = (Math.abs(f.turn) * Math.PI) / 180
    const need = wide * Math.sin(a) + tall * Math.cos(a)
    const y = f.v === 'top' ? b.y + need / 2 + 1 : f.v === 'center' ? cy : b.y + b.h - need / 2 - 1
    const x = h === 'center' ? cx : f.turn < 0 ? b.x + (wide * Math.cos(a) + tall * Math.sin(a)) / 2 + 1 : b.x + b.w - (wide * Math.cos(a) + tall * Math.sin(a)) / 2 - 1
    s.turn(f.turn, x, y)
    let q = y - tall / 2
    for (const l of lines) {
      drawLine(s, l, PARA, x - wide / 2, q)
      q += l.height
    }
  }

  // ---------------------------------------------------------------- objects

  private objects: { box: Box; draw: (s: Sheet, b: Box) => void }[] | null = null
  private drawings() {
    if (this.objects) return this.objects
    this.objects = []
    if (kid(this.el, 'oleObjects') || kid(this.el, 'controls')) this.book.ctx.lost.add('object')
    const { ctx } = this.book
    const part = ctx.opc.rels(this.part).get(kid(this.el, 'drawing')?.attrs['r:id'] ?? '')?.target
    const root = ctx.opc.xml(part)
    if (!root || !part) return this.objects
    const map = colorMap(null)
    const env: DrawEnv = { ctx, map, part, body: (_, own): BodyEnv => ({ ctx, map, part, lists: [], style: { size: 11, color: own.color ?? ctx.theme.colors.dk1 } }) }
    const spot = (el: El | null) => {
      const v = (k: string) => num(textOf(kid(el, k))) ?? 0
      const [c, r] = [v('col'), v('row')]
      return [this.offset(c, true) + Math.min(this.widthOf(c), v('colOff') / EMU), this.offset(r, false) + Math.min(this.height(r), v('rowOff') / EMU)]
    }
    for (const a of kids(root)) {
      if (!/Anchor$/.test(a.name)) continue
      if (/^(0|false)$/.test(kid(a, 'clientData')?.attrs.fPrintsWithSheet ?? '')) continue
      const what = kids(a).find((k) => /^(sp|pic|graphicFrame|grpSp|cxnSp)$/.test(k.name))
      if (!what) continue
      let box: Box
      const ext = kid(a, 'ext')
      if (a.name === 'absoluteAnchor') {
        const pos = kid(a, 'pos')
        box = { x: n(pos, 'x') / EMU, y: n(pos, 'y') / EMU, w: n(ext, 'cx') / EMU, h: n(ext, 'cy') / EMU }
      } else {
        const [x, y] = spot(kid(a, 'from'))
        const [x2, y2] = a.name === 'twoCellAnchor' ? spot(kid(a, 'to')) : [x + n(ext, 'cx') / EMU, y + n(ext, 'cy') / EMU]
        box = { x, y, w: x2 - x, h: y2 - y }
      }
      this.objects.push({
        box,
        draw: (s, b) => {
          const data = at(what, 'graphic/graphicData')
          if (data) return graphic(s, data, env, b)
          const own = kid(what, 'spPr')
          // Some programs leave the size to the anchor.
          if (own && !kid(kid(own, 'xfrm'), 'ext')) {
            const el = (name: string, attrs: El['attrs']): El => ({ name, attrs, kids: [] })
            own.kids = [{ ...el('xfrm', {}), kids: [el('off', { x: '0', y: '0' }), el('ext', { cx: String(b.w * EMU), cy: String(b.h * EMU) })] }, ...own.kids.filter((k) => typeof k === 'string' || k.name !== 'xfrm')]
          }
          const xfrm = kid(kid(what, what.name === 'grpSp' ? 'grpSpPr' : 'spPr'), 'xfrm')
          const [o, e] = [kid(xfrm, 'off'), kid(xfrm, 'ext')]
          const quarter = Math.abs((n(xfrm, 'rot') / 5400000) % 2) === 1
          const [ew, eh] = [n(e, 'cx'), n(e, 'cy')]
          let f: Frame
          if (!e || !ew || !eh || quarter) f = { ...PAGE, dx: b.x + b.w / 2 - (n(o, 'x') + ew / 2) / EMU, dy: b.y + b.h / 2 - (n(o, 'y') + eh / 2) / EMU }
          else f = { sx: b.w / ew, sy: b.h / eh, dx: b.x - (n(o, 'x') * b.w) / ew, dy: b.y - (n(o, 'y') * b.h) / eh }
          if (e && (!ew || !eh)) f = { ...PAGE, dx: b.x - n(o, 'x') / EMU, dy: b.y - n(o, 'y') / EMU }
          drawItem(s, what, env, f)
        },
      })
    }
    return this.objects
  }

  // ---------------------------------------------------------------- headers and footers

  private edges(s: Sheet, info: { page: number; total: number; name: string; sheet: string; now: Date }) {
    const hf = kid(this.el, 'headerFooter')
    if (!hf) return
    const yes = (k: string) => /^(1|true)$/.test(hf.attrs[k] ?? '')
    // They shrink with the sheet unless told not to.
    const k = /^(0|false)$/.test(hf.attrs.scaleWithDoc ?? '') ? 1 : this.scale
    const kind = info.page === 1 && yes('differentFirst') ? 'first' : info.page % 2 === 0 && yes('differentOddEven') ? 'even' : 'odd'
    const small = (l: Inline[]) => (k === 1 ? l : l.map((i) => ('style' in i ? { ...i, style: { ...i.style, size: i.style.size * k } } : i)))
    for (const which of ['Header', 'Footer'] as const) {
      const code = textOf(kid(hf, `${kind}${which}`))
      if (!code) continue
      const parts = this.codes(code, info)
      const w = this.paper[0] - this.margin.l - this.margin.r
      for (const [side, align] of [['L', 'left'], ['C', 'center'], ['R', 'right']] as const) {
        const items = small(parts[side])
        if (!items.length) continue
        const lines = layout(items, { ...PARA, align }, w, this.book.ctx.fonts, this.book.normal)
        const tall = lines.reduce((q, l) => q + l.height, 0)
        let y = which === 'Header' ? this.margin.h : this.paper[1] - this.margin.f - tall
        for (const l of lines) {
          drawLine(s, l, { ...PARA, align }, this.margin.l, y)
          y += l.height
        }
      }
    }
  }
  private codes(code: string, info: { page: number; total: number; name: string; sheet: string; now: Date }) {
    const out: Record<'L' | 'C' | 'R', Inline[]> = { L: [], C: [], R: [] }
    let at: 'L' | 'C' | 'R' = 'C'
    const base: Style = { ...this.book.normal, size: 10, bold: false, italic: false }
    let st = base
    const add = (text: string) => text.split(/(\r?\n)/).forEach((t) => t && out[at].push(/^\r?\n$/.test(t) ? { type: 'break', kind: 'line', style: st } : { type: 'text', text: t, style: st }))
    const d = info.now
    const serial = (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) - Date.UTC(1899, 11, 30)) / 86400000
    for (let i = 0; i < code.length; i++) {
      if (code[i] !== '&') {
        const end = code.indexOf('&', i)
        add(code.slice(i, end < 0 ? undefined : end))
        i = end < 0 ? code.length : end - 1
        continue
      }
      const rest = code.slice(i + 1)
      const m = /^"([^",]*)(?:,([^"]*))?"/.exec(rest) ?? /^(\d+)/.exec(rest) ?? /^K([\dA-Fa-f]{6}|\d\d[+-]\d{3})/.exec(rest)
      if (m) {
        if (m[0][0] === '"') st = { ...st, ...(m[1] && m[1] !== '-' ? { latin: m[1], asian: m[1] } : {}), bold: /bold|굵게/i.test(m[2] ?? ''), italic: /italic|기울임/i.test(m[2] ?? '') }
        else if (m[0][0] === 'K') st = { ...st, color: /^[\dA-Fa-f]{6}$/.test(m[1]) ? `#${m[1].toLowerCase()}` : st.color }
        else st = { ...st, size: Math.min(100, Number(m[1])) || 10 }
        i += m[0].length
        continue
      }
      const c = rest[0]
      i++
      if (c === 'L' || c === 'C' || c === 'R') [at, st] = [c, base]
      else if (c === 'P') {
        const plus = /^P([+-]\d+)/.exec(rest)
        if (plus) i += plus[1].length
        add(String(info.page + Number(plus?.[1] ?? 0)))
      } else if (c === 'N') add(String(info.total))
      else if (c === 'D') add(formatValue(serial, 'yyyy-mm-dd').text)
      else if (c === 'T') add(formatValue(serial, 'h:mm AM/PM').text)
      else if (c === 'F') add(info.name)
      else if (c === 'A') add(info.sheet)
      else if (c === 'B') st = { ...st, bold: !st.bold }
      else if (c === 'I') st = { ...st, italic: !st.italic }
      else if (c === 'U') st = { ...st, underline: st.underline ? undefined : 'single' }
      else if (c === 'E') st = { ...st, underline: st.underline ? undefined : 'double' }
      else if (c === 'S') st = { ...st, strike: !st.strike }
      else if (c === '&') add('&')
      else if (c === 'G') this.book.ctx.lost.add('picture')
    }
    return out
  }
}
function edge(s: Sheet, x1: number, y1: number, x2: number, y2: number, b: Border) {
  if (!b.double) return s.line(x1, y1, x2, y2, { color: b.color, width: b.width, dash: b.dash })
  const [dx, dy] = x1 === x2 ? [0.9, 0] : [0, 0.9]
  s.line(x1 - dx, y1 - dy, x2 - dx, y2 - dy, { color: b.color, width: b.width })
  s.line(x1 + dx, y1 + dy, x2 + dx, y2 + dy, { color: b.color, width: b.width })
}
