import { shownSize } from './trim'
import { type Page } from './types'

/** Portrait sizes in points. */
export const PAPERS = { a4: [595.28, 841.89], a3: [841.89, 1190.55], letter: [612, 792] } as const
export type Paper = keyof typeof PAPERS | 'original'

export interface Sheet {
  /** Paper size, turned to match the page. */
  paper: [number, number]
  /** Printed size of the page, centred on the paper. */
  w: number
  h: number
}

/** Shrinks pages that are larger than the paper; smaller ones keep their real size. */
export function sheetFor(page: Page, paper: Paper): Sheet {
  const [w, h] = shownSize(page)
  if (paper === 'original') return { paper: [w, h], w, h }
  const [short, long] = PAPERS[paper]
  const size: [number, number] = w > h ? [long, short] : [short, long]
  const k = Math.min(1, size[0] / w, size[1] / h)
  // A difference of a point is rounding in the file, not a smaller page.
  const s = k > 0.995 ? 1 : k
  return { paper: size, w: w * s, h: h * s }
}

export interface PrintLayout {
  paper: Paper
  kind: 'one' | 'many' | 'booklet'
  /** Pages on one side of the paper, when there are many. */
  per: number
  /** Row by row, or column by column. */
  order: 'across' | 'down'
  border: boolean
}
export const PER = [2, 4, 6, 8, 9, 16] as const
const GRID: Record<number, [number, number]> = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 8: [4, 2], 9: [3, 3], 16: [4, 4] }
/** Most printers leave this much free at the edge. */
const EDGE = 14
const GAP = 10

/** A page on the paper: its number in the list, and where it goes. */
export interface Placed { page: number; x: number; y: number; w: number; h: number }
/** One side of a sheet of paper. */
export interface Side { paper: [number, number]; cells: Placed[]; border: boolean }

/** Puts pages on sheets of paper, in the order in which they are printed. */
export function impose(pages: Page[], l: PrintLayout): Side[] {
  if (l.kind === 'one') return pages.map((p, page) => {
    const { paper, w, h } = sheetFor(p, l.paper)
    return { paper, border: false, cells: [{ page, x: (paper[0] - w) / 2, y: (paper[1] - h) / 2, w, h }] }
  })
  const sizes = pages.map(shownSize)
  const [short, long] = PAPERS[l.paper === 'original' ? 'a4' : l.paper]
  const side = (paper: [number, number], [cols, rows]: [number, number], list: (number | null)[], down: boolean, gap: number): Side => {
    const [cw, ch] = [(paper[0] - 2 * EDGE - (cols - 1) * gap) / cols, (paper[1] - 2 * EDGE - (rows - 1) * gap) / rows]
    return {
      paper, border: l.border,
      cells: list.flatMap((page, i) => {
        if (page === null) return []
        const [c, r] = down ? [Math.floor(i / rows), i % rows] : [i % cols, Math.floor(i / cols)]
        const [pw, ph] = sizes[page]
        const k = Math.min(cw / pw, ch / ph)
        const [w, h] = [pw * k, ph * k]
        return [{ page, w, h, x: EDGE + c * (cw + gap) + (cw - w) / 2, y: EDGE + r * (ch + gap) + (ch - h) / 2 }]
      }),
    }
  }
  if (l.kind === 'booklet') {
    // Folded in the middle, two sheets' sides make four pages.
    const all = Math.ceil(pages.length / 4) * 4
    const at = (i: number) => (i < pages.length ? i : null)
    return Array.from({ length: all / 2 }, (_, s) => side([long, short], [2, 1], s % 2 ? [at(s), at(all - 1 - s)] : [at(all - 1 - s), at(s)], false, EDGE * 2))
  }
  // The way of laying the paper that shows the pages largest; the same for all sheets.
  const [a, b] = GRID[l.per]
  const ways = ([[[short, long], [a, b]], [[short, long], [b, a]], [[long, short], [a, b]], [[long, short], [b, a]]] as [[number, number], [number, number]][]).map(([paper, grid]) => {
    const [cw, ch] = [(paper[0] - 2 * EDGE - (grid[0] - 1) * GAP) / grid[0], (paper[1] - 2 * EDGE - (grid[1] - 1) * GAP) / grid[1]]
    return { paper, grid, fit: sizes.reduce((s, [w, h]) => s + Math.min(cw / w, ch / h) * Math.sqrt(w * h), 0) }
  })
  const best = ways.reduce((x, y) => (y.fit > x.fit + 0.01 ? y : x))
  const out: Side[] = []
  for (let i = 0; i < pages.length; i += l.per) out.push(side(best.paper, best.grid, Array.from({ length: Math.min(l.per, pages.length - i) }, (_, k) => i + k), l.order === 'down', GAP))
  return out
}
