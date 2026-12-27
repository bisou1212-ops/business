import { apply, applyVec, type Box, type Matrix, rotatedSize, rotation, transformBox } from '../geometry'
import type { LineChar, LineStyle, PageText, TextLine } from '../pageText'
import { findParagraphs, SOFT_HYPHEN } from '../paragraph'
import type { Align } from '../textEdit'
import type { Rot } from '../types'

/** What a page consists of, in the order it is read. Positions are in points on the displayed page. */
export interface PageLayout {
  w: number
  h: number
  blocks: Block[]
  /** Pictures that lie under or over text and keep their place on the page. */
  floats: Picture[]
  /** Every piece of text by itself, for slides. */
  texts: Para[]
  /** Headers and footers that were asked to be kept apart. */
  marks: Para[]
  /** Lines of the file whose text is in the blocks; everything else stays in the pictures. */
  taken: Set<string>
}
export type Block = Para | Table | Picture | Columns

export interface Run {
  text: string
  font: string
  serif: boolean
  size: number
  bold: boolean
  italic: boolean
  color: string
  /** Extra space between letters, in points. */
  spread: number
  /** Raised or lowered. */
  shift: 'super' | 'sub' | null
  underline: boolean
  strike: boolean
}
export interface Para {
  kind: 'text'
  box: Box
  /** Pieces side by side on one line, each with where it starts. */
  parts: { x: number; runs: Run[] }[]
  align: Align
  /** Edges of the column it is set in, and where its first line starts. */
  left: number
  right: number
  first: number
  /** Distance between lines; 0 for a single one. */
  lead: number
  rows: number
  size: number
  fill: string | null
  /** Direction it is written in, in degrees clockwise. */
  turn: number
  /** The lines of the file it is made of. */
  lines: string[]
  /** All of it can be taken out of the page. */
  clean: boolean
}
export interface Cell {
  row: number
  col: number
  rows: number
  cols: number
  blocks: Block[]
  fill: string | null
  /** Which sides have a line: top, right, bottom, left. */
  lines: [boolean, boolean, boolean, boolean]
}
export interface Table {
  kind: 'table'
  box: Box
  /** Edges of the columns and rows. */
  xs: number[]
  ys: number[]
  cells: Cell[]
  ruled: boolean
}
export interface Picture {
  kind: 'picture'
  box: Box
}
/** Text set in columns next to each other. */
export interface Columns {
  kind: 'columns'
  box: Box
  cols: { left: number; right: number; blocks: Block[] }[]
}

interface Rule {
  /** Position across, and where it starts and ends. */
  at: number
  a: number
  b: number
}
const right = (b: Box) => b.x + b.w
const bottom = (b: Box) => b.y + b.h
export const around = (boxes: Box[]): Box => {
  const [x, y] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))]
  return { x, y, w: Math.max(...boxes.map(right)) - x, h: Math.max(...boxes.map(bottom)) - y }
}
const overlap = (a: Box, b: Box, pad = 0) => Math.min(right(a), right(b)) - Math.max(a.x, b.x) > -pad && Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > -pad
const shared = (a: Box, b: Box) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y))
const within = (a: Box, b: Box, pad = 2) => a.x >= b.x - pad && a.y >= b.y - pad && right(a) <= right(b) + pad && bottom(a) <= bottom(b) + pad
const holds = (b: Box, x: number, y: number) => x >= b.x && x <= right(b) && y >= b.y && y <= bottom(b)
const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2]

const THIN = 3
const UNKNOWN = '\ufffd'
/** Bullets and ticks of the symbol fonts, which other fonts keep elsewhere. */
const SYMBOLS: Record<number, string> = { 0x6c: '●', 0x6e: '■', 0x6f: '□', 0x75: '◆', 0x76: '❖', 0x9f: '•', 0xa7: '▪', 0xa8: '□', 0xb7: '•', 0xd8: '➢', 0xe0: '→', 0xfc: '✓', 0xfe: '☑' }

export function readLayout(text: PageText, rot: Rot, { scanned = false, aside }: { /** The text is the invisible one over a scan. */ scanned?: boolean; aside?: Set<string> } = {}): PageLayout {
  const [w, h] = rotatedSize(rot, text.crop.w, text.crop.h)
  const view = rotation(rot, text.crop.w, text.crop.h)
  const page: Box = { x: 0, y: 0, w, h }
  const { across, down, shades, art, frames } = readPaths(text, view, page)
  const taken = new Set<string>()

  // Text, as whole paragraphs where lines belong together.
  let items: Para[] = []
  const used = new Set<string>()
  const cells = findGrids(across, down, page)
  /** Lines of a paragraph found across the rows of a table are separate after all. */
  const cellOf = (x: number, y: number) => {
    for (const [i, g] of cells.entries()) if (holds(g.box, x, y)) return `${i}/${g.owner[last(g.ys, y)]?.[last(g.xs, x)]}`
    return ''
  }
  const readable = (l: TextLine) => {
    const c = l.chars.filter((x) => x.ch.trim())
    return c.length > 0 && c.filter((x) => x.ch.includes(UNKNOWN)).length <= c.length * 0.3
  }
  for (const p of findParagraphs(text)) {
    const rows = p.flow.lines.map((id) => text.lines.find((l) => l.id === id)!)
    // Lines in the middle or at the right end where they were meant to.
    if (!rows.every(readable) || p.anchor === 'center' || p.anchor === 'right') continue
    const para = toPara(rows, p.chars, p.styles, view, across, p.anchor, { left: p.left, right: p.right, first: p.rows[0].x, lead: p.flow.leading })
    if (para.turn % 90 === 0 && new Set(rows.map((l) => cellOf(...centre(lineBox(l, view))))).size > 1) continue
    rows.forEach((l) => used.add(l.id))
    items.push(para)
  }
  for (const l of text.lines) {
    if (used.has(l.id) || !readable(l)) continue
    for (const chars of cut(l, view, cellOf)) items.push(toPara([l], chars, l.styles, view, across, l.anchor))
  }

  // Pictures: images, and drawings made of curves and slanted lines.
  const images = text.units.filter((u) => !u.inner).flatMap((u) => clipTo(viewBox(view, u.box), page)).filter((b) => b.w > 2 && b.h > 2)
  const large = images.filter((b) => b.w * b.h > w * h * 0.6)
  const lost = text.lines.filter((l) => l.chars.some((c) => c.ch.trim()) && !readable(l)).flatMap((l) => clipTo(lineBox(l, view), page))
  const free = shades.filter((s) => s.box.w > 5 && s.box.h > 5 && s.color !== '#ffffff' && s.box.w * s.box.h < w * h * 0.6
    && !items.some((p) => shared(p.box, s.box) > p.box.w * p.box.h * 0.5) && !cells.some((g) => overlap(g.box, s.box, -2)))
  const drawings = cluster([...art, ...free.map((s) => s.box)], 6)
    .map((b) => ({ b, chart: b.w > 40 && b.h > 40 }))
    .flatMap(({ b, chart }) => clipTo(chart ? around([b, ...[...across.map((r) => flat(r)), ...down.map((r) => tall(r))].filter((r) => overlap(r, b, 3) && r.w < b.w * 1.6 && r.h < b.h * 1.6)]) : b, page))
  let pictures = cluster([...images.filter((b) => !large.includes(b)), ...lost, ...drawings.filter((b) => b.w * b.h < w * h * 0.75)], 1).filter((b) => b.w >= 8 || b.h >= 8).flatMap((b) => clipTo({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 }, page))

  // Lines of a chart are no table.
  const tables = cells.filter((g) => {
    const chart = drawings.find((b) => b.w > g.box.w * 0.4 && b.h > g.box.h * 0.4 && g.xs.filter((x) => x > b.x + 3 && x < right(b) - 3).length + g.ys.filter((y) => y > b.y + 3 && y < bottom(b) - 3).length > 1)
    if (chart) pictures = cluster([...pictures, g.box], 1)
    return !chart
  })
  const outside = pictures
  items = items.filter((p) => !outside.some((b) => b.w * b.h > 900 && b.h > p.box.h * 2.5 && shared(p.box, b) > p.box.w * p.box.h * 0.9 && !tables.some((g) => holds(b, ...centre(g.box)))))
  for (const p of items) for (const id of p.lines) taken.add(id)

  const marks = items.filter((p) => p.lines.every((id) => aside?.has(id)))
  items = items.filter((p) => !marks.includes(p))

  // What fills the area behind a text.
  for (const p of items) {
    const under = [...shades, ...frames].filter((s) => s.color && shared(p.box, s.box) > p.box.w * p.box.h * 0.6 && s.box.w * s.box.h < w * h * 0.5)
    const color = under.at(-1)?.color
    p.fill = color && color !== '#ffffff' ? color : null
  }

  const floats: Picture[] = []
  if (large.length && !scanned) floats.push({ kind: 'picture', box: around(large) })
  if (!items.length && !tables.length) return { w, h, blocks: floats.length ? [] : pictures.map((box) => ({ kind: 'picture' as const, box })), floats, texts: marks, marks, taken }
  const flow: Picture[] = []
  for (const box of pictures) {
    const over = items.some((p) => shared(p.box, box) > Math.min(p.box.w * p.box.h, box.w * box.h) * 0.15) || tables.some((g) => overlap(g.box, box, -2) && !insideCell(g, box))
    // Beside or beyond a header or footer that was taken out.
    const beside = marks.some((m) => (m.box.y > h / 2 ? bottom(box) > m.box.y - 2 : box.y < bottom(m.box) + 2))
    ;(over || beside ? floats : flow).push({ kind: 'picture', box })
  }

  const upright = items.filter((p) => p.turn === 0)
  const turned = items.filter((p) => p.turn !== 0)
  const blocks = arrange([...upright, ...flow], nest(tables, [...upright, ...flow]), shades, page)
  // Text along the side of a page has no place in the flow; it goes last.
  return { w, h, blocks: [...blocks, ...turned.map((p) => ({ ...p, turn: 0, align: 'left' as const, left: 36, right: w - 36, first: 36, lead: 0, rows: 1 }))], floats, texts: [...marks, ...items], marks, taken }
}

const flat = (r: Rule): Box => ({ x: r.a, y: r.at, w: r.b - r.a, h: 0 })
const tall = (r: Rule): Box => ({ x: r.at, y: r.a, w: 0, h: r.b - r.a })
const viewBox = (view: Matrix, [x1, y1, x2, y2]: [number, number, number, number]) => transformBox(view, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 })
function clipTo(b: Box, page: Box): Box[] {
  const [x, y] = [Math.max(0, b.x), Math.max(0, b.y)]
  const c = { x, y, w: Math.min(page.w, right(b)) - x, h: Math.min(page.h, bottom(b)) - y }
  return c.w > 0 && c.h > 0 ? [c] : []
}
/** Index of the space between two edges that a position is in. */
const last = (edges: number[], v: number) => Math.min(edges.length - 2, Math.max(0, edges.findLastIndex((e) => e <= v)))

/** Boxes near each other, as one. */
function cluster(boxes: Box[], gap: number): Box[] {
  let list = [...boxes]
  for (let more = true; more; ) {
    more = false
    const next: Box[] = []
    for (const b of list) {
      const i = next.findIndex((o) => overlap(o, b, gap))
      if (i < 0) next.push(b)
      else {
        next[i] = around([next[i], b])
        more = true
      }
    }
    list = next
  }
  return list
}

// ---------------------------------------------------------------- text

function lineBox(l: TextLine, view: Matrix): Box {
  const at = (x: number, y: number) => apply(view, [l.x + l.dir[0] * x + l.up[0] * y * l.size, l.y + l.dir[1] * x + l.up[1] * y * l.size])
  const c = l.chars.filter((x) => x.ch.trim())
  const [a, b] = c.length ? [c[0].at, inkEnd(c[c.length - 1], l.styles)] : [0, l.width]
  const pts = [at(a, 0.82), at(b, 0.82), at(a, -0.22), at(b, -0.22)]
  const [x, y] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))]
  return { x, y, w: Math.max(...pts.map((p) => p[0])) - x, h: Math.max(...pts.map((p) => p[1])) - y }
}
const inkEnd = (c: LineChar, styles: LineStyle[]) => c.at + (c.glyph ? c.glyph.code.w * styles[c.style].hscale * styles[c.style].size : c.adv)

/** Splits a line where a rule of a table or a wide empty space runs through it. */
function cut(l: TextLine, view: Matrix, cellOf: (x: number, y: number) => string): LineChar[][] {
  const out: LineChar[][] = [[]]
  let cell: string | null = null
  let gap = false
  let end = 0
  for (const c of l.chars) {
    if (!c.ch.trim()) {
      gap = true
      out[out.length - 1].push(c)
      continue
    }
    const mid = c.at + (inkEnd(c, l.styles) - c.at) / 2
    const here = cellOf(...apply(view, [l.x + l.dir[0] * mid + l.up[0] * l.size * 0.3, l.y + l.dir[1] * mid + l.up[1] * l.size * 0.3]))
    if (cell !== null && gap && (here !== cell || c.at - end > l.size * 2)) out.push([])
    out[out.length - 1].push(c)
    if (cell === null || gap) cell = here
    gap = false
    end = inkEnd(c, l.styles)
  }
  return out.map((p) => p.slice(p.findIndex((c) => c.ch.trim()), p.findLastIndex((c) => c.ch.trim()) + 1)).filter((p) => p.length)
}

interface Column {
  left: number
  right: number
  first: number
  lead: number
}
function toPara(rows: TextLine[], chars: LineChar[], styles: LineStyle[], view: Matrix, rules: Rule[], align: Align, set?: Column): Para {
  const l = rows[0]
  const whole = rows.length > 1
  const boxes = whole ? rows.map((r) => lineBox(r, view)) : [lineBox({ ...l, chars, styles }, view)]
  const box = around(boxes)
  const [dx, dy] = applyVec(view, l.dir)
  const turn = (Math.round((Math.atan2(dy, dx) * 180) / Math.PI) + 360) % 360
  const [ox] = apply(view, [l.x, l.y])
  const level = turn === 0
  // Underlines are drawn as rules of their own, no longer than the text is.
  const marked = (c: LineChar, lo: number, hi: number) => {
    if (!level || !c.glyph) return false
    const s = styles[c.style]
    const [x, y] = apply(view, [c.glyph.x, c.glyph.y])
    const mid = x + (inkEnd(c, styles) - c.at) / 2
    return rules.some((r) => r.at - y > s.size * lo && r.at - y < s.size * hi && r.a <= mid && r.b >= mid && r.a > box.x - l.size && r.b < right(box) + l.size)
  }
  const runs: Run[] = []
  let was = ''
  chars.forEach((c, i) => {
    if ((whole && c.ch === SOFT_HYPHEN) || (c.ch === ' ' && (!i || chars[i - 1].ch === ' ') && !c.glyph)) return
    const blank = !c.ch.trim()
    const [u, k] = blank ? [runs.at(-1)?.underline ?? false, runs.at(-1)?.strike ?? false] : [marked(c, 0.03, 0.32), marked(c, -0.45, -0.18)]
    const key = `${c.style}${u}${k}`
    if (key !== was) {
      const run = toRun(styles[c.style], l.size, u, k)
      const prev = runs.at(-1)
      if (!prev || !sameLook(prev, run)) runs.push(run)
      was = key
    }
    // A single letter nobody can name is mostly a space.
    const nameless = c.ch === UNKNOWN && i > 0 && i < chars.length - 1 && ![chars[i - 1].ch, chars[i + 1].ch].some((x) => x === UNKNOWN || x === ' ')
    runs[runs.length - 1].text += (nameless ? ' ' : c.ch).replaceAll(UNKNOWN, '').replaceAll(SOFT_HYPHEN, '-').replace(/[\uf000-\uf0ff]/g, (x) => SYMBOLS[x.charCodeAt(0) - 0xf000] ?? x)
  })
  const text = runs.at(-1)
  if (text) text.text = text.text.trimEnd()
  return {
    kind: 'text', box, parts: [{ x: box.x, runs: runs.filter((r) => r.text) }], align: whole || align !== 'justify' ? align : 'left', fill: null, turn, size: l.size, rows: rows.length,
    left: set && level ? Math.min(ox + set.left, box.x) : box.x, right: set && level ? Math.max(ox + set.right, right(box)) : right(box), first: set && level ? ox + set.first : box.x,
    lead: whole ? set!.lead : 0, lines: rows.map((r) => r.id), clean: rows.every((r) => r.editable),
  }
}

function toRun(s: LineStyle, size: number, underline: boolean, strike: boolean): Run {
  const small = s.size < size * 0.85
  return {
    text: '', font: s.font.name, serif: s.font.serif, size: s.size, bold: s.font.bold || !!s.shift || s.show.state.mode === 2, italic: s.font.italic, color: s.color ?? '#000000', spread: Math.abs(s.tracking) > 0.025 ? s.tracking * s.size : 0,
    shift: small && s.rise > size * 0.15 ? 'super' : small && s.rise < -size * 0.05 ? 'sub' : null, underline, strike,
  }
}
const sameLook = (a: Run, b: Run) => a.font === b.font && Math.abs(a.size - b.size) < 0.3 && a.bold === b.bold && a.italic === b.italic && a.color === b.color && a.shift === b.shift && Math.abs(a.spread - b.spread) < 0.2 && a.underline === b.underline && a.strike === b.strike
export const paraText = (p: Para) => p.parts.map((x) => x.runs.map((r) => r.text).join('')).join('\t')

// ---------------------------------------------------------------- lines and areas

function readPaths(text: PageText, view: Matrix, page: Box) {
  const across: Rule[] = []
  const down: Rule[] = []
  const shades: { box: Box; color: string }[] = []
  const frames: { box: Box; color: string | null }[] = []
  const art: Box[] = []
  for (const p of text.paths) {
    if (!p.painted) continue
    const op = p.scope.ops[p.paint]?.op ?? ''
    const stroked = /^[SsBb]/.test(op)
    for (const s of p.subs) {
      const full = viewBox(view, s.box)
      if (![full.x, full.y, full.w, full.h].every(Number.isFinite) || !overlap(full, page, 1)) continue
      const b = full
      if (b.w <= THIN && b.h <= THIN) continue
      if (!stroked && p.color === '#ffffff') continue
      // A box with round corners is still a box.
      if (s.curved && !s.slant && s.sides >= 2 && b.w > 24 && b.h > 10) frames.push({ box: b, color: p.color })
      else if (b.h <= THIN && !s.curved) across.push({ at: b.y + b.h / 2, a: b.x, b: right(b) })
      else if (b.w <= THIN && !s.curved) down.push({ at: b.x + b.w / 2, a: b.y, b: bottom(b) })
      else if (s.curved || s.slant) clipTo(b, page).forEach((c) => c.w * c.h < page.w * page.h * 0.75 && art.push(c))
      else {
        if (p.cover && p.color) shades.push({ box: b, color: p.color })
        if (!stroked) continue
        // An open shape has only the sides that were drawn.
        if (s.sides < 3) continue
        across.push({ at: b.y, a: b.x, b: right(b) }, { at: bottom(b), a: b.x, b: right(b) })
        down.push({ at: b.x, a: b.y, b: bottom(b) }, { at: right(b), a: b.y, b: bottom(b) })
      }
    }
  }
  return { across: tidy(across), down: tidy(down), shades, frames, art }
}

/** Joins pieces of the same rule, as in dashed lines and borders drawn cell by cell. */
function tidy(rules: Rule[]): Rule[] {
  const out: Rule[] = []
  const sorted = [...rules].sort((a, b) => a.at - b.at)
  for (let i = 0; i < sorted.length; ) {
    let k = i + 1
    while (k < sorted.length && sorted[k].at - sorted[i].at < 1.6) k++
    const same = sorted.slice(i, k).sort((a, b) => a.a - b.a)
    const at = same.reduce((n, r) => n + r.at, 0) / same.length
    for (const r of same) {
      const prev = out.at(-1)
      if (prev && prev.at === at && r.a - prev.b < 4) prev.b = Math.max(prev.b, r.b)
      else out.push({ ...r, at })
    }
    i = k
  }
  return out
}

interface Grid {
  box: Box
  xs: number[]
  ys: number[]
  /** For each row and column, the number of the cell. */
  owner: number[][]
  /** Whether a rule runs along a stretch. */
  drawn(across: boolean, at: number, a: number, b: number): boolean
}

/** Tables: rules that cross each other, and the cells between them. */
function findGrids(across: Rule[], down: Rule[], page: Box): Grid[] {
  const rules = [...across.map((r) => ({ r, h: true })), ...down.map((r) => ({ r, h: false }))]
  const group = rules.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])))
  across.forEach((h, i) => down.forEach((v, k) => {
    if (v.at > h.a - THIN && v.at < h.b + THIN && h.at > v.a - THIN && h.at < v.b + THIN) group[root(across.length + k)] = root(i)
  }))
  const out: Grid[] = []
  for (const id of new Set(rules.map((_, i) => root(i)))) {
    const mine = rules.filter((_, i) => root(i) === id)
    const hs = mine.filter((m) => m.h).map((m) => m.r)
    const vs = mine.filter((m) => !m.h).map((m) => m.r)
    if (!hs.length || !vs.length) continue
    const xs = edges([...vs.map((v) => v.at), Math.min(...hs.map((h) => h.a)), Math.max(...hs.map((h) => h.b))])
    const ys = edges([...hs.map((h) => h.at), Math.min(...vs.map((v) => v.a)), Math.max(...vs.map((v) => v.b))])
    const [nx, ny] = [xs.length - 1, ys.length - 1]
    if (nx < 1 || ny < 1 || nx * ny < 2 || nx * ny > 6000) continue
    const box = { x: xs[0], y: ys[0], w: xs[nx] - xs[0], h: ys[ny] - ys[0] }
    if (!overlap(box, page)) continue
    const covered = (list: Rule[], at: number, a: number, b: number) =>
      list.reduce((n, r) => (Math.abs(r.at - at) < THIN ? n + Math.max(0, Math.min(r.b, b) - Math.max(r.a, a)) : n), 0) > (b - a) * 0.5
    const cell = Array.from({ length: nx * ny }, (_, i) => i)
    const top = (i: number): number => (cell[i] === i ? i : (cell[i] = top(cell[i])))
    for (let r = 0; r < ny; r++)
      for (let c = 0; c < nx; c++) {
        if (c + 1 < nx && !covered(vs, xs[c + 1], ys[r], ys[r + 1])) cell[top(r * nx + c + 1)] = top(r * nx + c)
        if (r + 1 < ny && !covered(hs, ys[r + 1], xs[c], xs[c + 1])) cell[top((r + 1) * nx + c)] = top(r * nx + c)
      }
    let owner = Array.from({ length: ny }, (_, r) => Array.from({ length: nx }, (_, c) => top(r * nx + c)))
    // Only whole rectangles can be merged; anything else falls apart into rows.
    const spans = extents(owner)
    owner = owner.map((row, r) => row.map((o, c) => {
      const s = spans.get(o)!
      if (s.n === (s.r2 - s.r1 + 1) * (s.c2 - s.c1 + 1)) return o
      let k = c
      while (k && owner[r][k - 1] === o) k--
      return nx * ny + r * nx + k
    }))
    if (new Set(owner.flat()).size < 2) continue
    out.push({ box, xs, ys, owner, drawn: (h, at, a, b) => covered(h ? hs : vs, at, a, b) })
  }
  return out
}
function edges(v: number[]): number[] {
  const out: number[] = []
  for (const x of v.sort((a, b) => a - b)) if (!out.length || x - out[out.length - 1] > THIN * 1.3) out.push(x)
  return out
}
function extents(owner: number[][]) {
  const m = new Map<number, { r1: number; r2: number; c1: number; c2: number; n: number }>()
  owner.forEach((row, r) => row.forEach((o, c) => {
    const e = m.get(o)
    if (!e) m.set(o, { r1: r, r2: r, c1: c, c2: c, n: 1 })
    else Object.assign(e, { r1: Math.min(e.r1, r), r2: Math.max(e.r2, r), c1: Math.min(e.c1, c), c2: Math.max(e.c2, c), n: e.n + 1 })
  }))
  return m
}
const insideCell = (g: Grid, b: Box) => [...extents(g.owner).values()].some((e) => within(b, { x: g.xs[e.c1], y: g.ys[e.r1], w: g.xs[e.c2 + 1] - g.xs[e.c1], h: g.ys[e.r2 + 1] - g.ys[e.r1] }, 4))

// ---------------------------------------------------------------- order

/** Grids without any content are left to those around them; one inside a cell of another belongs there. */
const nest = (grids: Grid[], items: (Para | Picture)[]) =>
  grids.filter((g) => g.owner.flat().length > 3 || items.some((p) => holds(g.box, ...centre(p.box)))).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)

/** Puts what is in an area in order. */
function arrange(items: (Para | Picture)[], grids: Grid[], shades: { box: Box; color: string }[], area: Box): Block[] {
  let rest = items
  let open = grids
  const tables: Table[] = []
  while (open.length) {
    const [g, ...others] = open
    const mine = rest.filter((p) => holds(g.box, ...centre(p.box)))
    const inner = others.filter((o) => within(o.box, g.box, 1))
    rest = rest.filter((p) => !mine.includes(p))
    open = others.filter((o) => !inner.includes(o))
    const cells: Cell[] = [...extents(g.owner).values()].map((e) => {
      const box = { x: g.xs[e.c1], y: g.ys[e.r1], w: g.xs[e.c2 + 1] - g.xs[e.c1], h: g.ys[e.r2 + 1] - g.ys[e.r1] }
      const own = mine.filter((p) => { const [x, y] = centre(p.box); return x >= box.x && x < right(box) && y >= box.y && y < bottom(box) })
      const color = shades.filter((s) => shared(s.box, box) > box.w * box.h * 0.6 && s.box.w * s.box.h < area.w * area.h * 0.95).at(-1)?.color
      const fill = color && color !== '#ffffff' ? color : null
      const blocks = arrange(own.map((p) => (p.kind === 'text' && p.fill === fill ? { ...p, fill: null } : p)), inner.filter((o) => within(o.box, box, 2)), shades, box)
      return { row: e.r1, col: e.c1, rows: e.r2 - e.r1 + 1, cols: e.c2 - e.c1 + 1, fill,
        lines: [g.drawn(true, box.y, box.x, right(box)), g.drawn(false, right(box), box.y, bottom(box)), g.drawn(true, bottom(box), box.x, right(box)), g.drawn(false, box.x, box.y, bottom(box))], blocks: blocks.map((b) => (b.kind === 'text' ? placeIn(b, box) : b)) }
    })
    // Text at the very edge can miss every cell.
    const missed = mine.filter((p) => !cells.some((c) => { const [x, y] = centre(p.box); return x >= g.xs[c.col] && x < g.xs[c.col + c.cols] && y >= g.ys[c.row] && y < g.ys[c.row + c.rows] }))
    rest = [...rest, ...missed]
    tables.push({ kind: 'table', box: g.box, xs: g.xs, ys: g.ys, cells, ruled: true })
  }
  return stack([...rest, ...tables], area)
}

/** How a single line stands in its cell. */
function placeIn(p: Para, cell: Box): Para {
  if (p.parts.length > 1 || p.rows > 1) return p
  const [l, r] = [p.box.x - cell.x, right(cell) - right(p.box)]
  const align: Align = Math.abs(l - r) < Math.max(3, p.size * 0.35) && l > p.size * 0.6 ? 'center' : r < p.size && l > r * 2 + p.size ? 'right' : 'left'
  return { ...p, align }
}

type Item = Para | Picture | Table
interface Band {
  items: Item[]
  top: number
  bottom: number
}
interface Gap {
  a: number
  b: number
}

function stack(items: Item[], area: Box): Block[] {
  const bands: Band[] = []
  for (const it of [...items].sort((a, b) => a.box.y - b.box.y)) {
    const prev = bands.at(-1)
    // Lines set close together can touch without being on the same height.
    const slack = Math.min(it.box.h, prev ? prev.bottom - prev.top : 0) * 0.35
    if (prev && it.box.y < prev.bottom - slack) {
      prev.items.push(it)
      prev.bottom = Math.max(prev.bottom, bottom(it.box))
    } else bands.push({ items: [it], top: it.box.y, bottom: bottom(it.box) })
  }
  const out: Block[] = []
  for (let i = 0; i < bands.length; ) {
    const band = bands[i]
    if (band.items.length === 1) {
      out.push(band.items[0])
      i++
      continue
    }
    let gaps = gapsOf(band.items, area)
    let end = i + 1
    for (let k = i + 1; k < bands.length && gaps.length; k++) {
      const next = shrink(gaps, bands[k].items)
      const alone = bands[k].items.length === 1
      if (!next.length || bands[k].top - bands[k - 1].bottom > 34 || (next.length < gaps.length && k - i > 1)) break
      // A line by itself belongs to it only when more rows follow or it hangs right below.
      if (alone && next.length < gaps.length) break
      gaps = next
      if (!alone || bands[k].top - bands[k - 1].bottom < sizeOf(bands[k].items[0]) * 0.5) end = k + 1
    }
    const run = bands.slice(i, end)
    // Text that starts below the other side can still be part of a column.
    out.push(...sideBySide(run, gaps, area))
    i = end
  }
  return out
}
const sizeOf = (i: Item) => (i.kind === 'text' ? i.size : 10)

/** Empty strips between things that stand side by side. */
function gapsOf(items: Item[], area: Box): Gap[] {
  const out: Gap[] = []
  let end = -Infinity
  for (const it of [...items].sort((a, b) => a.box.x - b.box.x)) {
    if (end > -Infinity && it.box.x - end > 3) out.push({ a: end, b: it.box.x })
    end = Math.max(end, right(it.box))
  }
  return out.filter((g) => g.b > area.x)
}
const shrink = (gaps: Gap[], items: Item[]): Gap[] =>
  gaps.flatMap((g) => {
    let parts: Gap[] = [g]
    for (const { box } of items) parts = parts.flatMap((p) => (right(box) <= p.a || box.x >= p.b ? [p] : [{ a: p.a, b: box.x }, { a: right(box), b: p.b }]))
    const best = parts.filter((p) => p.b - p.a > 3).sort((x, y) => y.b - y.a - (x.b - x.a))[0]
    return best ? [best] : []
  })

function sideBySide(run: Band[], gaps: Gap[], area: Box): Block[] {
  const all = run.flatMap((b) => b.items)
  const box = around(all.map((i) => i.box))
  if (!gaps.length) {
    // Things that overlap: from top to bottom.
    return [...all].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  }
  const cuts = [Math.min(box.x, area.x + 0.1), ...gaps.map((g) => (g.a + g.b) / 2), Math.max(right(box), area.x)]
  const parts = gaps.map((_, i) => i).concat(gaps.length).map((i) => all.filter((it) => { const x = centre(it.box)[0]; return x >= cuts[i] - 1 && (x < cuts[i + 1] || i === gaps.length) }))
  const texty = (p: Item[]) => {
    const width = around(p.map((i) => i.box)).w
    const long = p.filter((i) => i.kind === 'text' && i.rows > 1 && i.box.w > i.size * 12)
    return width > area.w * 0.2 && (long.length > 0 || p.some((i) => i.kind !== 'text' && i.box.h > 60)) && p.reduce((n, i) => n + (i.kind === 'text' ? i.rows : 3), 0) > 3
  }
  if (parts.length <= 4 && parts.every((p) => p.length) && parts.every(texty))
    return [{ kind: 'columns', box, cols: parts.map((p) => ({ left: Math.min(...p.map((i) => (i.kind === 'text' ? i.left : i.box.x))), right: Math.max(...p.map((i) => right(i.box))), blocks: stack(p, around(p.map((i) => i.box))) })) }]

  const single = (b: Band) => b.items.every((i) => i.kind === 'text' && i.rows === 1)
  if (run.length === 1 && single(run[0])) return [joinRow(run[0].items as Para[])]

  // A table without lines.
  const ys = [run[0].top]
  const rows: Band[] = []
  for (const b of run) {
    const prev = rows.at(-1)
    const hangs = prev && b.items.length === 1 && b.items[0].box.x > gaps[0].b - 1 && b.top - prev.bottom < sizeOf(b.items[0]) * 0.45
    if (hangs) Object.assign(prev, { items: [...prev.items, ...b.items], bottom: b.bottom })
    else {
      if (prev) ys.push((prev.bottom + b.top) / 2)
      rows.push({ ...b })
    }
  }
  ys.push(run[run.length - 1].bottom)
  const xs = [box.x, ...gaps.map((g) => g.b - Math.min(4, (g.b - g.a) / 2)), right(box) + 4]
  const cells = rows.flatMap((b, row) => parts.map((p, col): Cell => {
    const own = b.items.filter((i) => p.includes(i))
    const cell = { x: xs[col], y: ys[row], w: xs[col + 1] - xs[col], h: ys[row + 1] - ys[row] }
    return { row, col, rows: 1, cols: 1, fill: null, lines: [false, false, false, false], blocks: stack(own, cell) }
  }))
  alignColumns(cells, parts.length)
  return [{ kind: 'table', box: { ...box, w: box.w + 4 }, xs, ys, cells, ruled: false }]
}

/** Figures are set flush right, headings often in the middle. */
function alignColumns(cells: Cell[], n: number) {
  for (let c = 0; c < n; c++) {
    const texts = cells.filter((x) => x.col === c).flatMap((x) => x.blocks.filter((b): b is Para => b.kind === 'text' && b.rows === 1))
    if (texts.length < 2) continue
    const spread = (f: (b: Box) => number) => { const v = texts.map((t) => f(t.box)).sort((a, b) => a - b); return v[Math.floor(v.length * 0.8)] - v[Math.floor(v.length * 0.2)] }
    const [l, r, m] = [spread((b) => b.x), spread(right), spread((b) => b.x + b.w / 2)]
    const align: Align = l <= Math.min(r, m) + 0.8 ? 'left' : r <= m + 0.8 ? 'right' : 'center'
    for (const t of texts) t.align = align
  }
}

/** Pieces on one line, with tabs between them. */
function joinRow(items: Para[]): Para {
  const s = [...items].sort((a, b) => a.box.x - b.box.x)
  const box = around(s.map((p) => p.box))
  const big = s.reduce((a, b) => (b.size > a.size ? b : a))
  return { ...big, box, parts: s.flatMap((p) => p.parts), align: 'left', left: box.x, right: right(box), first: box.x, lines: s.flatMap((p) => p.lines), clean: s.every((p) => p.clean), fill: s.every((p) => p.fill === s[0].fill) ? s[0].fill : null }
}
