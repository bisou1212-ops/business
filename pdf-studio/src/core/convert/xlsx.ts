import { esc, isPale, officeFont, Package, rgb } from './office'
import { type Block, type PageLayout, type Para, paraText, type Table } from './layout'

export interface SheetInput {
  pages: PageLayout[]
  /** All pages below each other on one sheet, instead of one for each. */
  joined: boolean
  /** Names of the sheets. */
  name(page: number): string
}

interface Look {
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  fill: string | null
  lines: [boolean, boolean, boolean, boolean]
  align: 'left' | 'center' | 'right' | null
  format: string | null
  wrap: boolean
}
interface Entry {
  value: string | number | null
  look: Look
}
interface Sheet {
  name: string
  cells: Map<number, Map<number, Entry>>
  merges: string[]
  widths: number[]
  heights: Map<number, number>
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const column = (n: number): string => (n < 26 ? '' : column(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26))
const ref = (r: number, c: number) => `${column(c)}${r + 1}`

/** A number and how it is shown, or null for anything that has to stay as it is written. */
export function readNumber(text: string): { value: number; format: string } | null {
  const m = /^(\()?\s*([-−–△▲])?\s*([₩￦\\$€¥])?\s*([-−])?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(%)?\s*(\))?$/.exec(text.trim())
  if (!m) return null
  const [, open, minus, currency, minus2, whole, part = '', percent, shut] = m
  // Codes, telephone numbers and list numbers are no amounts.
  if (!!open !== !!shut || (open && !whole.includes(',') && !part) || /^0\d/.test(whole) || whole.replaceAll(',', '').length + Math.max(0, part.length - 1) > 15) return null
  const triangle = minus === '△' || minus === '▲'
  const negative = !!(open || minus || minus2)
  const value = Number(whole.replaceAll(',', '') + part) * (negative ? -1 : 1)
  const digits = part ? `.${'0'.repeat(part.length - 1)}` : ''
  const sign = currency ? `"${currency === '\\' ? '₩' : currency}"` : ''
  const plain = `${sign}${whole.includes(',') || (sign && whole.length > 3) ? '#,##0' : '0'}${digits}${percent ? '%' : ''}`
  const format = open ? `${plain};(${plain})` : triangle ? `${plain};"${minus}"${plain}` : plain
  // Percentages are kept as fractions; rounding keeps 12.3 from becoming 0.12300000000000001.
  return { value: percent ? Number((value / 100).toPrecision(15)) : value, format: format === '0' ? 'General' : format }
}

export function writeXlsx({ pages, joined, name }: SheetInput): Uint8Array {
  const sheets: Sheet[] = []
  const fresh = (label: string): Sheet => {
    // Names have limits of their own and must differ.
    const base = label.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28)
    let unique = base
    for (let i = 2; sheets.some((s) => s.name === unique); i++) unique = `${base} ${i}`
    const s: Sheet = { name: unique, cells: new Map(), merges: [], widths: [], heights: new Map() }
    sheets.push(s)
    return s
  }
  let sheet: Sheet | null = null
  let row = 0
  let before: Table | null = null
  pages.forEach((p, i) => {
    if (!sheet || !joined) {
      sheet = fresh(joined ? name(-1) : name(i))
      row = 0
      before = null
    }
    const s: Sheet = sheet
    const blocks = flatten([...(joined && i ? [] : p.marks.filter((m) => m.box.y < p.h / 2)), ...p.blocks, ...(joined ? [] : p.marks.filter((m) => m.box.y >= p.h / 2))])
    const main = blocks.filter((b): b is Table => b.kind === 'table').sort((a, b) => b.xs.length - a.xs.length)[0]
    if (main) main.xs.slice(1).forEach((x, c) => (s.widths[c] = Math.max(s.widths[c] ?? 0, x - main.xs[c])))
    else if (!s.widths.length && blocks.length) s.widths[0] = Math.min(560, Math.max(...blocks.map((b) => b.box.w)))
    const columns = main ? main.xs.length - 1 : 1
    /** Column of each edge of a table: those of the largest table on the page serve for the others too. */
    const fit = (t: Table): number[] => {
      const n = t.xs.length - 1
      if (!main || t === main || n > columns) return t.xs.map((_, c) => c)
      const out: number[] = []
      t.xs.forEach((x, c) => {
        const near = main.xs.reduce((best, v, k) => (Math.abs(v - x) < Math.abs(main.xs[best] - x) ? k : best), 0)
        out.push(c === n ? columns : Math.min(columns - (n - c), Math.max(c ? out[c - 1] + 1 : 0, near)))
      })
      out[0] = 0
      return out
    }
    let end: number | null = null
    blocks.forEach((b, k) => {
      if (b.kind === 'picture' || b.kind === 'columns') return
      const onward = joined && i > 0 && k === 0 && b.kind === 'table' && before && before.xs.length === b.xs.length
      // An empty row where there is one's worth of space.
      if (row && !onward && (end === null || b.box.y - end > 20)) row++
      end = b.box.y + b.box.h
      if (b.kind === 'text') {
        const at = (x: number) => (main ? Math.max(0, main.xs.findLastIndex((v) => v <= x + 3)) : -1)
        let next = 0
        for (const part of b.parts) {
          const c = b.parts.length > 1 ? Math.max(next, at(part.x)) : 0
          put(s, row, c, part.runs.map((r) => r.text).join(''), look(b, part.runs[0]))
          next = c + 1
        }
        const wide = Math.max(main ? main.xs[columns] - main.xs[0] : 0, s.widths[0] ?? 0)
        if (b.parts.length === 1) {
          const cell = s.cells.get(row)!.get(0)!
          // As placed over the table.
          const [l, r] = main ? [b.box.x - main.xs[0], main.xs[columns] - b.box.x - b.box.w] : [0, 1]
          const align = b.rows > 1 || l < 0 || r < 0 ? 'left' : Math.abs(l - r) < b.size && l > b.size ? 'center' : l > r * 3 && l > b.size * 4 ? 'right' : 'left'
          cell.look = { ...cell.look, align, wrap: b.rows > 1 }
          if (columns > 1 && (b.rows > 1 || align !== 'left' || b.fill)) {
            for (let c = 1; c < columns; c++) put(s, row, c, '', cell.look)
            s.merges.push(`${ref(row, 0)}:${ref(row, columns - 1)}`)
          }
        }
        if (b.rows > 1) s.heights.set(row, Math.min(409, Math.ceil((b.rows * (b.right - b.left)) / Math.max(1, wide) - 0.02) * b.size * 1.4))
        else if (b.size > 12) s.heights.set(row, Math.min(409, b.size * 1.5))
        row++
        before = null
        return
      }
      // The heading of a table is often repeated on every page.
      const skip = onward && said(before!, 0) === said(b, 0) && said(b, 0).trim() ? 1 : 0
      const at = fit(b)
      for (const cell of b.cells) {
        if (cell.row < skip) continue
        const r = row + cell.row - skip
        const [c1, span] = [at[cell.col], at[cell.col + cell.cols] - at[cell.col]]
        const texts = textsOf(cell.blocks)
        const value = texts.map((t) => (t.parts.length > 1 ? paraText(t).replaceAll('\t', '   ') : paraText(t))).join('\n')
        const l = texts[0] ? look(texts[0], texts[0].parts[0].runs[0]) : null
        const base: Look = { ...(l ?? EMPTY), fill: cell.fill ?? l?.fill ?? null, lines: cell.lines, wrap: value.includes('\n') || texts.some((t) => t.rows > 1), align: texts[0] ? (texts[0].align === 'justify' ? 'left' : texts[0].align) : null }
        for (let y = 0; y < cell.rows; y++) for (let x = 0; x < span; x++) put(s, r + y, c1 + x, y || x ? '' : value, { ...base, wrap: base.wrap || cell.rows > 1 })
        if (cell.rows > 1 || span > 1) s.merges.push(`${ref(r, c1)}:${ref(r + cell.rows - 1, c1 + span - 1)}`)
      }
      for (let r = skip; r + 1 < b.ys.length; r++) s.heights.set(row + r - skip, Math.max(13.5, Math.min(400, b.ys[r + 1] - b.ys[r])))
      row += b.ys.length - 1 - skip
      before = b
    })
  })
  return pack(sheets)
}

const EMPTY: Look = { font: '맑은 고딕', size: 10, bold: false, italic: false, color: '#000000', fill: null, lines: [false, false, false, false], align: null, format: null, wrap: false }
const look = (p: Para, r: Para['parts'][0]['runs'][0]): Look => {
  const f = officeFont(r.font, r.serif)
  return { ...EMPTY, font: /[가-힣]/.test(paraText(p)) ? f.asian : f.latin, size: Math.round(r.size * 2) / 2, bold: r.bold, italic: r.italic, color: !p.fill && isPale(r.color) ? '#000000' : r.color, fill: p.fill }
}
const textsOf = (blocks: Block[]): Para[] =>
  blocks.flatMap((b) => (b.kind === 'text' ? [b] : b.kind === 'table' ? b.cells.flatMap((c) => textsOf(c.blocks)) : b.kind === 'columns' ? b.cols.flatMap((c) => textsOf(c.blocks)) : []))
const flatten = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'columns' ? b.cols.flatMap((c) => flatten(c.blocks)) : [b]))
const said = (t: Table, row: number) => t.cells.filter((c) => c.row === row).map((c) => textsOf(c.blocks).map(paraText).join(' ')).join('|')

function put(s: Sheet, r: number, c: number, text: string, l: Look) {
  const cells = s.cells.get(r) ?? new Map<number, Entry>()
  s.cells.set(r, cells)
  const n = text ? readNumber(text) : null
  // 32,767 characters is what a cell holds.
  cells.set(c, { value: n ? n.value : text ? text.slice(0, 32767) : null, look: { ...l, format: n?.format ?? (text ? '@' : null) } })
}

function pack(sheets: Sheet[]): Uint8Array {
  const pkg = new Package()
  const BOOK = 'xl/workbook.xml'
  const list = (first: string[]) => {
    const all = [...first]
    return { all, id: (x: string) => { const i = all.indexOf(x); return i < 0 ? all.push(x) - 1 : i } }
  }
  const fontXml = (l: Look) => `<font>${l.bold ? '<b/>' : ''}${l.italic ? '<i/>' : ''}<sz val="${l.size}"/><color rgb="FF${rgb(l.color)}"/><name val="${esc(l.font)}"/></font>`
  const fonts = list([fontXml(EMPTY)])
  const fills = list(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'])
  const borders = list(['<border><left/><right/><top/><bottom/><diagonal/></border>'])
  const formats = list([])
  const styles = list(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'])
  const known = new Map<string, number>()
  const styleOf = (l: Look) => {
    const key = JSON.stringify(l)
    let id = known.get(key)
    if (id === undefined) {
      const side = (n: string, on: boolean) => (on ? `<${n} style="thin"><color auto="1"/></${n}>` : `<${n}/>`)
      const [t, r, b, lf] = l.lines
      const format = !l.format || l.format === 'General' ? 0 : l.format === '@' ? 49 : 164 + formats.id(l.format)
      const fill = l.fill ? fills.id(`<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb(l.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
      id = styles.id(`<xf numFmtId="${format}" fontId="${fonts.id(fontXml(l))}" fillId="${fill}" borderId="${borders.id(`<border>${side('left', lf)}${side('right', r)}${side('top', t)}${side('bottom', b)}<diagonal/></border>`)}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment${l.align ? ` horizontal="${l.align}"` : ''} vertical="center"${l.wrap ? ' wrapText="1"' : ''}/></xf>`)
      known.set(key, id)
    }
    return id
  }
  sheets.forEach((s, i) => {
    const rows = [...new Set([...s.cells.keys(), ...s.heights.keys()])].sort((a, b) => a - b).map((r) => {
      const h = s.heights.get(r)
      const cells = [...(s.cells.get(r) ?? [])].sort((a, b) => a[0] - b[0]).map(([c, e]) => {
        const at = `r="${ref(r, c)}" s="${styleOf(e.look)}"`
        if (e.value === null) return `<c ${at}/>`
        return typeof e.value === 'number' ? `<c ${at}><v>${e.value}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(e.value)}</t></is></c>`
      })
      return `<row r="${r + 1}"${h ? ` ht="${h.toFixed(1)}" customHeight="1"` : ''}>${cells.join('')}</row>`
    })
    const cols = s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(2, Math.min(120, w / 5.2)).toFixed(2)}" customWidth="1"/>`).join('')
    pkg.part(`xl/worksheets/sheet${i + 1}.xml`, 'officedocument.spreadsheetml.worksheet', `<worksheet ${NS}><sheetFormatPr defaultRowHeight="16.5"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows.join('')}</sheetData>${s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>`)
  })
  const ids = sheets.map((_, i) => pkg.link(BOOK, 'worksheet', `worksheets/sheet${i + 1}.xml`))
  pkg.part(BOOK, 'officedocument.spreadsheetml.sheet.main', `<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="${ids[i]}"/>`).join('')}</sheets></workbook>`)
  const group = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`
  pkg.part('xl/styles.xml', 'officedocument.spreadsheetml.styles', `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.all.length ? group('numFmts', formats.all.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`)) : ''}${group('fonts', fonts.all)}${group('fills', fills.all)}${group('borders', borders.all)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${group('cellXfs', styles.all)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`)
  pkg.link(BOOK, 'styles', 'styles.xml')
  pkg.link('', 'officeDocument', BOOK)
  return pkg.zip()
}
