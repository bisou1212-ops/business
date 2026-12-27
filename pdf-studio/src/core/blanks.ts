import { type Box, type Matrix, transformBox } from './geometry'
import type { PageText } from './pageText'

interface Mark extends Box {
  ch: string
}
/** Rules and letters of a page, as it is displayed. */
export interface Sheet {
  w: number
  h: number
  /** Usual size of the letters, 0 when there are none. */
  size: number
  /** Position across the rule, and where it starts and ends. */
  across: [number, number, number][]
  down: [number, number, number][]
  marks: Mark[]
}
export type Blank = { kind: 'box'; box: Box; align: 'left' | 'center'; tall: boolean } | { kind: 'line'; box: Box; align: 'left' | 'center' } | { kind: 'tick'; box: Box }

const THIN = 3
const TICK = /[□☐▢❏❑○◯〇]/
const RULE = /[_＿﹍]/

/** `view` leads from the unrotated page to the displayed one. */
export function readSheet(text: PageText, view: Matrix, w: number, h: number): Sheet {
  const sheet: Sheet = { w, h, size: 0, across: [], down: [], marks: [] }
  for (const p of text.paths) {
    if (!p.painted) continue
    for (const s of p.subs) {
      if (s.curved) continue
      const b = transformBox(view, { x: s.box[0], y: s.box[1], w: s.box[2] - s.box[0], h: s.box[3] - s.box[1] })
      if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) continue
      const [r, d] = [b.x + b.w, b.y + b.h]
      if (b.h <= THIN && b.w > THIN) sheet.across.push([b.y + b.h / 2, b.x, r])
      else if (b.w <= THIN && b.h > THIN) sheet.down.push([b.x + b.w / 2, b.y, d])
      else if (b.w > THIN) {
        sheet.across.push([b.y, b.x, r], [d, b.x, r])
        sheet.down.push([b.x, b.y, d], [r, b.y, d])
      }
    }
  }
  for (const l of text.lines)
    for (const c of l.chars) {
      if (!c.ch.trim() || !c.glyph) continue
      const at = (x: number, y: number): [number, number] => [l.x + l.dir[0] * x + l.up[0] * y, l.y + l.dir[1] * x + l.up[1] * y]
      const [a, b] = [at(c.at, l.size * 0.88), at(c.at + c.adv, -l.size * 0.14)]
      sheet.marks.push({ ch: c.ch, ...transformBox(view, { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }) })
    }
  const sizes = text.lines.flatMap((l) => l.chars.map(() => l.size)).sort((a, b) => a - b)
  sheet.size = sizes[sizes.length >> 1] ?? 0
  return sheet
}

const inside = (b: Box, x: number, y: number, pad = 0) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad

/** The empty place around a point: a box to tick, a cell of a table, a line to write on or a gap between words. */
export function blankAt(sheet: Sheet, x: number, y: number): Blank | null {
  const hit = sheet.marks.find((m) => inside(m, x, y)) ?? sheet.marks.find((m) => TICK.test(m.ch) && inside(m, x, y, 2))
  if (hit && TICK.test(hit.ch)) return { kind: 'tick', box: hit }

  if (hit && RULE.test(hit.ch)) {
    const row = sheet.marks.filter((m) => RULE.test(m.ch) && Math.abs(m.y - hit.y) < 1).sort((a, b) => a.x - b.x)
    let [from, to] = [row.indexOf(hit), row.indexOf(hit)]
    while (from > 0 && row[from].x - (row[from - 1].x + row[from - 1].w) < 2) from--
    while (to < row.length - 1 && row[to + 1].x - (row[to].x + row[to].w) < 2) to++
    return { kind: 'line', align: 'left', box: { x: row[from].x, y: hit.y, w: row[to].x + row[to].w - row[from].x, h: hit.h } }
  }
  if (hit) return null

  const near = (list: Sheet['across'], at: number, other: number, side: 1 | -1) =>
    list.reduce((best, [pos, a, b]) => ((pos - at) * side >= 0 && a - 1 <= other && b + 1 >= other && (pos - at) * side < (best - at) * side ? pos : best), side * Infinity)
  const cell = { l: near(sheet.down, x, y, -1), r: near(sheet.down, x, y, 1), t: near(sheet.across, y, x, -1), b: near(sheet.across, y, x, 1) }
  const closed = [cell.l, cell.r, cell.t, cell.b].every(Number.isFinite)
  // The frame around a whole page is no cell.
  const isCell = closed && !(cell.r - cell.l > sheet.w * 0.6 && cell.b - cell.t > sheet.h * 0.4)
  let [l, r, t, b] = isCell ? [cell.l, cell.r, cell.t, cell.b] : [0, sheet.w, 0, sheet.h]

  // A box small enough to tick, drawn rather than typed.
  if (isCell && r - l < 18 && b - t < 18 && Math.abs(r - l - (b - t)) < 3) return { kind: 'tick', box: { x: l, y: t, w: r - l, h: b - t } }

  const words = sheet.marks.filter((m) => m.x + m.w > l && m.x < r && m.y + m.h > t && m.y < b)
  const row = words.filter((m) => m.y <= y && m.y + m.h >= y)
  const left = Math.max(l, ...row.filter((m) => m.x + m.w <= x).map((m) => m.x + m.w))
  const right = Math.min(r, ...row.filter((m) => m.x >= x).map((m) => m.x))
  const [toWord, fromWord] = [right < r, left > l]
  ;[l, r] = [left, right]
  // Lines above and below that reach into it.
  const over = words.filter((m) => !row.includes(m) && m.x + m.w > l + 1 && m.x < r - 1)
  t = Math.max(t, ...over.filter((m) => m.y + m.h <= y).map((m) => m.y + m.h))
  b = Math.min(b, ...over.filter((m) => m.y >= y).map((m) => m.y))

  // Between two words of a line, as in "      년      월      일" or "(      )".
  if (toWord && fromWord && r - l > 8 && r - l < sheet.w * 0.6) {
    const at = row.find((m) => m.x === r)!
    return { kind: 'line', align: 'center', box: { x: l, y: at.y, w: r - l, h: at.h } }
  }
  if (isCell) {
    if (r - l < 6 || b - t < 6) return null
    return { kind: 'box', box: { x: l, y: t, w: r - l, h: b - t }, align: 'left', tall: b - t > 56 }
  }
  const under = sheet.across.filter(([pos, a, z]) => pos >= y - 1 && pos - y < 26 && a - 1 <= x && z + 1 >= x && z - a < sheet.w * 0.95).sort((p, q) => p[0] - q[0])[0]
  if (under) {
    const [from, to] = [Math.max(l, under[1]), Math.min(r, under[2])]
    const top = Math.max(t, under[0] - 22)
    if (to - from > 10 && under[0] - top > 6) return { kind: 'line', align: 'left', box: { x: from, y: top, w: to - from, h: under[0] - top } }
  }
  return null
}

/** The room a text has to stay in. `y` and `size` are where it was put last: once moved or resized by hand, it is free. */
export interface Cell {
  top: number
  h: number
  max: number
  how: 'line' | 'middle' | 'top'
  y: number
  size: number
}

const PAD = 3
/** Text for a blank, still empty. */
export function placeIn(blank: Exclude<Blank, { kind: 'tick' }>, size: number): { x: number; w: number; cell: Cell } {
  const { box } = blank
  const max = +Math.max(5, Math.min(size, blank.kind === 'box' ? box.h * 0.8 : box.h)).toFixed(1)
  const pad = Math.min(PAD, box.w * 0.08)
  return { x: box.x + pad, w: box.w - pad * 2, cell: { top: box.y, h: box.h, max, how: blank.kind === 'line' ? 'line' : blank.tall ? 'top' : 'middle', y: 0, size: max } }
}

/**
 * The largest size at which the text stays in its place, and how high it then stands. `measure` tells
 * how high the text gets and how many rows it has; `baseline` is that of a row, in em from its top.
 */
export function fitCell(cell: Cell, measure: (size: number) => { height: number; rows: number }, baseline: number): Cell {
  let size = cell.max
  const fits = () => {
    const { height, rows } = measure(size)
    return rows <= 1 || (cell.how !== 'line' && height <= cell.h - (cell.how === 'top' ? PAD : 0))
  }
  // One row, a little smaller, reads better than two.
  const least = Math.max(5, cell.max * 0.75)
  while (size > least && measure(size).rows > 1) size = Math.max(least, size - 0.5)
  size = measure(size).rows > 1 ? cell.max : +size.toFixed(2)
  while (size > 5 && !fits()) size = Math.max(5, +(size - 0.5).toFixed(1))
  const { height } = measure(size)
  // On a rule the letters stand just above it.
  const y = cell.how === 'line' ? cell.top + cell.h - (baseline + 0.14) * size : cell.how === 'top' ? cell.top + PAD : cell.top + (cell.h - height) / 2
  return { ...cell, size, y }
}
