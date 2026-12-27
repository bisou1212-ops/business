import { shownBox } from './trim'
import type { Bounds, PageText } from './pageText'
import { PAGE_NUMBER, said } from './push'
import { startEdit, type TextEdit } from './textEdit'
import { LINE_HEIGHT, layoutText } from './textLayout'
import type { Ttf } from './ttf'
import { type FontFamily, type Page, type TextObj, totalRot } from './types'

/**
 * Headers, footers and page numbers. Every page carries the settings; what stands in place of a page
 * number depends on where the page is at the moment, so it stays right when pages move, go or come.
 */
export interface Marks {
  /** Left, centre, right. */
  header: [string, string, string]
  footer: [string, string, string]
  font: FontFamily
  bold: boolean
  size: number
  color: string
  /** Distance from the edges of the page, in points. */
  top: number
  bottom: number
  side: number
  /** Number of the first page that has these marks. */
  start: number
  /** Chosen for the whole document or up to its end, so that pages added later get them too. */
  all: boolean
}

const ALIGN = ['left', 'center', 'right'] as const
const NUMBER = /\{(?:쪽|page)\}/gi
const TOTAL = /\{(?:전체|pages)\}/gi
export const hasMarks = (m: Marks) => [...m.header, ...m.footer].some((s) => s.trim())

/** Numbers follow the position in the document, counted from the first page with marks. */
export function numberOf(pages: Pick<Page, 'marks'>[], i: number): { n: number; total: number } {
  const m = pages[i].marks
  const first = pages.findIndex((p) => p.marks)
  const start = m?.start ?? 1
  return { n: start + i - first, total: start + pages.length - 1 - first }
}

/** What the header and footer of a page say, with the numbers filled in. */
export function markTexts(pages: Pick<Page, 'marks'>[], i: number): [string, string, string][] {
  const m = pages[i].marks
  if (!m) return []
  const { n, total } = numberOf(pages, i)
  return [m.header, m.footer].map((row) => row.map((s) => s.replace(NUMBER, String(n)).replace(TOTAL, String(total))) as [string, string, string])
}

/** The marks of a page as text objects, as they are drawn and written. */
export function markObjects(pages: Page[], i: number, chain: (family: FontFamily, bold: boolean) => Ttf[]): TextObj[] {
  const p = pages[i]
  const m = p.marks
  if (!m) return []
  const frame = totalRot(p)
  const { x: left, y: above, w, h } = shownBox(p)
  const width = Math.max(m.size * 2, w - 2 * m.side)
  return markTexts(pages, i).flatMap((row, r) =>
    row.flatMap((text, k) => {
      if (!text.trim()) return []
      const { height } = layoutText(text, m.size, width, ALIGN[k], chain(m.font, m.bold))
      // A long footer grows upwards.
      const y = r ? h - m.bottom - height : m.top
      return [{ id: `${p.id}-mark${r}${k}`, type: 'text' as const, frame, x: left + (w - width) / 2, y: above + y, w: width, h: height, opacity: 1, text, font: m.font, bold: m.bold, size: m.size, color: m.color, align: ALIGN[k], pagination: true }]
    }),
  )
}

/** Pages with their marks turned into ordinary objects, for writing. */
export const stamp = (pages: Page[], chain: (family: FontFamily, bold: boolean) => Ttf[]): Page[] =>
  pages.map((p, i) => (p.marks ? { ...p, objects: [...markObjects(pages, i, chain), ...p.objects] } : p))

/** Room that running text has to leave free, in an upright page. */
export function markRoom(p: Page): { roof?: number; floor?: number } {
  const m = p.marks
  if (!m || totalRot(p)) return {}
  const b = shownBox(p)
  const line = m.size * (LINE_HEIGHT + 0.6)
  return {
    ...(m.header.some((s) => s.trim()) ? { roof: b.y + m.top + line } : {}),
    ...(m.footer.some((s) => s.trim()) ? { floor: b.y + b.h - m.bottom - line } : {}),
  }
}

/** New pages take over the marks and the watermark of a document that has them throughout. */
export function inheritMarks(pages: Page[], fresh: Page[]): Page[] {
  const marks = pages.find((p) => p.marks?.all)?.marks
  const watermark = pages.find((p) => p.watermark?.all)?.watermark
  return marks || watermark ? fresh.map((p) => ({ ...p, ...(marks ? { marks } : {}), ...(watermark ? { watermark } : {}) })) : fresh
}

// ---------------------------------------------------------------- what the file already has

/** A line at the upper or lower edge of a page. */
export interface EdgeLine {
  y: number
  /** The text without numbers, to compare pages. */
  plain: string
  number: number | null
  /** Nothing but a page number. */
  bare: boolean
  foot: boolean
  /** So close to the edge that it can be a header or footer without being a number. */
  outside: boolean
  /** The edit that takes it out. */
  gone: TextEdit
}

/** Lines near the edges, from the edge inwards. */
export function edgeLines(text: PageText): EdgeLine[] {
  const h = text.crop.h
  return text.lines.flatMap((l) => {
    const foot = l.y > h * 0.72
    if (!l.editable || l.dir[0] < 0.99 || !(foot || l.y < h * 0.16) || l.y > h || l.y < 0) return []
    const s = said(l).trim()
    if (!s) return []
    const digits = /\d+/.exec(s)
    return [{ y: l.y, plain: s.replace(/\d+/g, '#').replace(/\s+/g, ''), number: digits ? Number(digits[0]) : null, bare: PAGE_NUMBER.test(s), foot, outside: l.y < h * 0.13 || l.y > h * 0.87, gone: { ...startEdit(l), chars: [], marks: true } }]
  })
}

export interface OldMarks {
  numbers: TextEdit[]
  /** Headers and footers, page numbers included. */
  all: TextEdit[]
}

/** Where text stands near the edges, by line. */
export type Taken = { line: string; box: Bounds }[]
export const takenBy = (text: PageText): Taken =>
  text.lines.flatMap((l) =>
    l.dir[0] > 0.99 && (l.y < text.crop.h * 0.25 || l.y > text.crop.h * 0.75) && said(l).trim() ? [{ line: l.id, box: [l.x, l.y - l.size * 0.75, l.x + l.width, l.y + l.size * 0.15] }] : [],
  )

/** Whether the marks of a page cover text that stays on it. */
export function coversText(pages: Page[], i: number, taken: Taken, chain: (family: FontFamily, bold: boolean) => Ttf[]): boolean {
  const p = pages[i]
  if (!p.marks || totalRot(p)) return false
  const gone = new Set(p.edits?.filter((e) => !e.chars.length).flatMap((e) => e.flow?.lines ?? [e.line]))
  const left = taken.filter((t) => !gone.has(t.line))
  return markObjects(pages, i, chain).some((o) =>
    layoutText(o.text, o.size, o.w, o.align, chain(o.font, o.bold)).runs.some((r) => {
      const [x1, y2] = [o.x + r.x, o.y + r.baseline + o.size * 0.15]
      const x2 = x1 + r.glyphs.reduce((s, g) => s + (r.font.advance(g) * o.size) / 1000, 0)
      return left.some(({ box: b }) => x1 < b[2] && b[0] < x2 && y2 - o.size * 1.1 < b[3] && b[1] < y2 + o.size * 0.25)
    }),
  )
}

/** Finds headers, footers and page numbers by comparing each page with those around it. */
export function findOldMarks(edges: (EdgeLine[] | null)[]): OldMarks[] {
  // Left and right pages can differ, and a chapter may begin without a header.
  const near = [-1, 1, -2, 2]
  const at = (a: EdgeLine, b: EdgeLine) => a.foot === b.foot && Math.abs(a.y - b.y) < 3
  return edges.map((lines, i) => {
    if (!lines) return { numbers: [], all: [] }
    const others = near.flatMap((d) => (edges[i + d] ? [{ d, lines: edges[i + d]! }] : []))
    const lowest = Math.max(...lines.filter((l) => l.foot).map((l) => l.y))
    const highest = Math.min(...lines.filter((l) => !l.foot).map((l) => l.y))
    const outer = (l: EdgeLine) => l.y === (l.foot ? lowest : highest)
    const numbers = lines.filter((l) => l.bare && l.number !== null && (others.some((o) => o.lines.some((b) => b.bare && at(l, b) && (b.number === l.number! + o.d
        // Files put together start over: "- 1 -" again and again.
        || (outer(l) && b.plain === l.plain && /[^#]/.test(l.plain)))))
      // On a page alone only the usual look at the very bottom tells.
      || (!others.length && l.foot && outer(l) && /[^#]/.test(l.plain))))
    const all = new Set(numbers)
    for (const foot of [false, true]) {
      // Inwards, up to the first line that is this page's own.
      const side = lines.filter((l) => l.foot === foot).sort((a, b) => (foot ? b.y - a.y : a.y - b.y))
      // More than three rows are pages that look alike, not a header.
      const rows = [...new Set(side.map((l) => Math.round(l.y / 2)))]
      const deep = (l: EdgeLine) => rows.indexOf(Math.round(l.y / 2)) > 2
      const picked: EdgeLine[] = []
      let alike = false
      for (const l of side) {
        if (all.has(l)) continue
        const same = others.some((o) => o.lines.some((b) => at(l, b) && b.plain === l.plain && (l.number === null || !l.bare)))
        if (!same) {
          // Something else can stand beside it at the same height.
          if (side.some((x) => x !== l && Math.abs(x.y - l.y) < 2 && (all.has(x) || picked.includes(x)))) continue
          break
        }
        if (deep(l) || !l.outside) {
          alike = deep(l)
          break
        }
        picked.push(l)
      }
      if (!alike) for (const l of picked) all.add(l)
    }
    return { numbers: numbers.map((l) => l.gone), all: [...all].map((l) => l.gone) }
  })
}

/** Sets or removes (`marks: null`) marks. `gone` holds, for each page, the lines of the file to take out. */
export function applyMarks(pages: Page[], marks: Marks | null, on: (i: number) => boolean, gone?: (i: number) => TextEdit[]): Page[] {
  return pages.map((p, i) => {
    const { marks: _, ...rest } = p
    const next: Page = marks && on(i) ? { ...rest, marks } : rest
    // What an earlier choice has taken out comes back first; lines the user has edited are left alone.
    const kept = (p.edits ?? []).filter((e) => !(e.marks && !e.chars.length))
    const busy = new Set(kept.flatMap((e) => e.flow?.lines ?? [e.line]))
    const edits = [...kept, ...(next.marks && gone ? gone(i).filter((e) => !busy.has(e.line)) : [])]
    if (edits.length === (p.edits?.length ?? 0) && edits.every((e, k) => e === p.edits![k])) return next
    if (edits.length) return { ...next, edits }
    delete next.edits
    return next
  })
}
