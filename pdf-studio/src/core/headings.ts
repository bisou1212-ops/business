import type { PageText, TextLine } from './pageText'

/** One row of a page that may be a heading. */
interface Row { page: number; x: number; y: number; right: number; size: number; bold: boolean; text: string; letters: number; /** Something else stands beside it. */ beside: boolean; scan: boolean }
export interface Heading { page: number; x: number; y: number; title: string; depth: number }

const bold = (l: TextLine) => {
  const n = l.chars.filter((c) => c.glyph && c.ch.trim())
  const heavy = n.filter((c) => {
    const s = l.styles[c.style]
    return s.font.bold || !!s.shift || s.show.state.mode === 2
  })
  return n.length > 0 && heavy.length > n.length * 0.7
}

/** Rows of level text on a page; pieces of one size next to each other belong together. */
export function headingRows(text: PageText, page: number, scan = false): Row[] {
  const lines = text.lines.filter((l) => l.dir[0] > 0.999).map((l) => ({ l, text: l.chars.map((c) => c.ch).join('') })).filter((x) => x.text.trim())
  lines.sort((a, b) => a.l.y - b.l.y || a.l.x - b.l.x)
  const out: Row[] = []
  for (const { l, text: t } of lines) {
    const row: Row = { page, x: l.x, y: l.y - l.size, right: l.x + l.width, size: l.size, bold: bold(l), text: t, letters: t.replace(/\s/g, '').length, beside: false, scan }
    let joined = false
    for (let k = out.length - 1; k >= 0 && Math.abs(out[k].y + out[k].size - l.y) < l.size * 0.6; k--) {
      const o = out[k]
      const gap = Math.max(row.x - o.right, o.x - row.right)
      const near = Math.abs(o.y + o.size - l.y) < 1.5 && Math.abs(o.size - row.size) < 0.6 && o.bold === row.bold
      if (near && gap < row.size * 2.5) {
        ;[o.text, o.letters] = [row.x >= o.x ? `${o.text} ${row.text}` : `${row.text} ${o.text}`, o.letters + row.letters]
        ;[o.x, o.right] = [Math.min(o.x, row.x), Math.max(o.right, row.right)]
        joined = true
        break
      }
      o.beside = row.beside = true
    }
    if (!joined) out.push(row)
  }
  return out
}

/** Numbering that headings start with, from the highest level down. */
const KINDS: RegExp[] = [
  /^(제\s*\d+\s*편|part\s+[\divx]+\b)/i,
  /^(제\s*\d+\s*장|chapter\s+\d+|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]\s*[.．]?\s|[IVX]{1,5}\.\s)/i,
  /^제\s*\d+\s*절/,
  /^제\s*\d+\s*조(의\s*\d+)?\s*([([【]|\s|$)/,
  /^\d{1,2}\s*[.．]\s*(?=\D|$)/,
  /^\d{1,2}(\s?[.．-]\s?\d{1,2})[.．]?\s/,
  /^\d{1,2}(\s?[.．-]\s?\d{1,2}){2,3}[.．]?\s/,
  /^[가-하]\s*[.．]\s/,
]
const kindOf = (s: string) => {
  const i = [6, 5, 0, 1, 2, 3, 4, 7].find((k) => KINDS[k].test(s))
  return i ?? -1
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]

/** Picks headings by size, weight and numbering, and works out which belongs below which. */
export function findHeadings(rows: Row[], pages: number): Heading[] {
  // The size most letters have.
  const sizes = new Map<number, [all: number, bold: number]>()
  for (const r of rows) {
    const k = Math.round(r.size * 2) / 2
    const s = sizes.get(k) ?? [0, 0]
    s[0] += r.letters
    if (r.bold) s[1] += r.letters
    sizes.set(k, s)
  }
  const [body, count] = [...sizes].sort((a, b) => b[1][0] - a[1][0])[0] ?? [0, [0, 0]]
  if (!body) return []
  const plainBody = count[1] < count[0] * 0.5
  // Headers and footers come back at the same height.
  const again = new Map<string, Set<number>>()
  const large = (r: Row) => r.size >= body * (r.scan ? 1.4 : 1.15)
  // "Chapter 2" is not a page number.
  const key = (r: Row) => `${Math.round(r.y / 4)}|${(large(r) || kindOf(r.text.trim()) >= 0 ? r.text : r.text.replace(/\d+/g, '#')).replace(/\s/g, '')}`
  for (const r of rows) again.set(key(r), (again.get(key(r)) ?? new Set()).add(r.page))
  const running = (r: Row) => again.get(key(r))!.size >= Math.max(2, Math.min(3, pages * 0.5))

  let found: (Row & { kind: number; /** Only its weight speaks for it. */ plain: boolean })[] = []
  for (const r of rows) {
    const text = r.text.replace(/\u00ad/g, '-').replace(/[\s\p{Zs}\p{C}\ufffd]+/gu, ' ').trim()
    const letters = (text.match(/\p{L}/gu) ?? []).length
    // Neither sentences nor lines of a table of contents nor amounts.
    if (letters < 2 || text.length > 90 || letters < r.letters * 0.35 || /[.·…]{4,}|…{2,}|(\. ){4,}|[다요]\.$|[,;]$/.test(text) || running(r)) continue
    const kind = kindOf(text)
    const big = large(r)
    const strong = !r.scan && plainBody && r.bold && r.size >= body * 0.97
    const clause = kind >= 0 && kind <= 3 && r.size >= body * 0.9 && text.length < 60 && !/^[a-z]|[.:]$/.test(text)
    if (big || clause || (strong && !r.beside && (kind >= 0 || (text.length < 40 && !text.endsWith(':'))))) found.push({ ...r, text, kind, plain: !big && kind < 0 })
  }
  // Several bold lines in a row are a bold paragraph.
  const close = (a: Row, b: Row) => a !== b && a.page === b.page && Math.abs(a.y - b.y) < a.size * 1.8
  const block = new Set(found.filter((r) => r.plain && found.some((o) => o.plain && close(r, o))))
  found = found.filter((r) => !block.has(r))
  // In forms and slides nearly everything stands out; then only the largest counts.
  const limit = Math.max(30, pages * 6)
  if (found.length > limit) {
    const steps = [...new Set(found.map((r) => Math.round(r.size)))].sort((a, b) => b - a)
    const enough = steps.findLast((s) => found.filter((r) => Math.round(r.size) >= s).length <= limit)
    found = enough === undefined ? [] : found.filter((r) => Math.round(r.size) >= enough)
  }
  // A heading over several lines.
  const joined: ((typeof found)[number] & { more: number })[] = []
  for (const r of found) {
    const o = joined[joined.length - 1]
    if (o && o.page === r.page && r.kind < 0 && Math.abs(o.size - r.size) < 0.6 && o.bold === r.bold && r.size > body * 1.1 && r.y - o.y > 0 && r.y - o.y < r.size * 1.8 * (1 + o.more) && o.text.length + r.text.length < 90 && (Math.abs(o.x - r.x) < 60 || Math.abs(o.x + o.right - r.x - r.right) < 24)) {
      o.text += ` ${r.text}`
      o.more++
    } else joined.push({ ...r, more: 0 })
  }
  // Sizes that hardly differ are one step.
  const steps: number[][] = []
  for (const s of joined.map((r) => r.size).sort((a, b) => b - a)) {
    const last = steps[steps.length - 1]
    if (last && last[0] - s < Math.max(0.6, last[0] * 0.05)) last.push(s)
    else steps.push([s])
  }
  const means = steps.map(median)
  const rank = (r: (typeof found)[number]) => means.findIndex((m, i) => i === means.length - 1 || Math.abs(m - r.size) <= Math.abs(means[i + 1] - r.size)) * 100 + (r.bold ? 0 : 20) + (r.kind < 0 ? 0 : r.kind + 1)
  const stack: number[] = []
  const out = joined.map((r): Heading => {
    const n = rank(r)
    while (stack.length && stack[stack.length - 1] >= n) stack.pop()
    stack.push(n)
    return { page: r.page, x: r.x, y: Math.max(0, r.y - r.size * 0.3), title: r.text, depth: stack.length - 1 }
  })
  // The title of the document above everything else is no level of its own.
  if (out.length > 2 && out.filter((h) => !h.depth).length === 1 && !out[0].depth) return out.map((h, i) => (i ? { ...h, depth: h.depth - 1 } : h))
  return out
}
