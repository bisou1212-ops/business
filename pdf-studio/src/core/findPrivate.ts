import type { Box } from './geometry'
import type { Bounds, PageText, TextLine } from './pageText'
import { glyphBox } from './redact'

export const KINDS = ['resident', 'phone', 'email', 'card', 'account', 'license', 'business'] as const
export type Kind = (typeof KINDS)[number]
export interface Found { boxes: Bounds[]; text: string; kind: Kind | 'word' }

const day = '(?:0[1-9]|[12]\\d|3[01])'
const gap = '\\s{0,3}'
const spaced = (n: number) => Array(n).fill('\\d').join(gap)
const luhn = (s: string) => {
  const d = [...s.replace(/\D/g, '')].reverse().map(Number)
  return d.reduce((n, v, i) => n + (i % 2 ? (v > 4 ? v * 2 - 9 : v * 2) : v), 0) % 10 === 0
}
const dated = (s: string) => new RegExp(`^\\d\\d(?:0[1-9]|1[0-2])${day}`).test(s.replace(/\D/g, ''))
const dash = '[-‐-―−~.]'
/** Everything that looks like it; `ok` settles what a pattern cannot. */
const PATTERNS: Record<Kind, { re: RegExp; ok?: (s: string) => boolean }[]> = {
  // Also with one digit in each cell of a form. The first digit after the dash tells the century.
  resident: [{ re: new RegExp(`(?<![\\d-])${spaced(6)}${gap}${dash}?${gap}[0-9](?:${gap}[\\d*●•xX]){6}(?![\\d-])`, 'g'), ok: dated }],
  phone: [
    { re: /(?<![\d-])(?:\+?82[\s.-]{0,2}(?:\(0\)|0)?|\(?0)(?:2|[3-6]\d|70|80|50\d|1[016-9])\)?[\s.-]{0,3}\d{3,4}[\s.-]{1,3}\d{4}(?![\d-])/g },
    { re: /(?<![\d-])01[016-9]\d{7,8}(?![\d-])/g },
    { re: /(?<![\d-])1(?:5(?:22|33|44|66|77|88|99)|6(?:00|44|61|66|70|88)|8(?:00|11|33|55|66|77|99))-\d{4}(?![\d-])/g },
  ],
  email: [{ re: /[\w.+-]+@[A-Za-z\d-]+(?:\.[A-Za-z\d-]+)+/g }],
  card: [
    { re: /(?<![\d-])\d{4}(?:[\s-]{1,3}[\d*●•xX]{4}){2}[\s-]{1,3}\d{4}(?![\d-])/g },
    { re: /(?<![\d-])3[47]\d{2}[\s-]\d{6}[\s-]\d{5}(?![\d-])/g },
    { re: /(?<![\d-])\d{15,16}(?![\d-])/g, ok: luhn },
  ],
  account: [{ re: /(?<![\d-])\d{2,6}(?:-\d{1,8}){2,3}(?![\d-])/g, ok: (s) => {
    const n = s.replace(/\D/g, '').length
    return n >= 10 && n <= 16 && !/^\d{3}-\d{2}-\d{5}$/.test(s)
  } }],
  license: [
    { re: /(?<![A-Za-z\d])[MSRODG]\d{8}(?![A-Za-z\d])/g },
    { re: /(?<![A-Za-z\d])[MSRODG]\d{3}[A-Z]\d{4}(?![A-Za-z\d])/g },
    { re: /(?<![\d-])\d{2}-\d{2}-\d{6}-\d{2}(?![\d-])/g },
  ],
  business: [{ re: /(?<![\d-])\d{3}-\d{2}-\d{5}(?![\d-])/g }],
}

interface Char { ch: string; line: TextLine | null; at: number }

/** Characters of a page one after the other. With `rows`, what stands side by side is read as one line. */
function sequence(lines: TextLine[], rows: boolean): Char[] {
  const out: Char[] = []
  const add = (l: TextLine, sep: string) => {
    if (out.length) out.push({ ch: sep, line: null, at: 0 })
    // Full-width figures and such read as plain ones.
    l.chars.forEach((c, at) => { for (const ch of c.ch.normalize('NFKC')) out.push({ ch, line: l, at }) })
  }
  if (!rows) {
    for (const l of lines) add(l, '\n')
    return out
  }
  const along = (l: TextLine) => l.x * l.dir[0] + l.y * l.dir[1]
  const across = (l: TextLine) => l.x * l.up[0] + l.y * l.up[1]
  const left = new Set(lines)
  for (const l of lines) {
    if (!left.has(l)) continue
    const row = [...left].filter((o) => o.dir[0] * l.dir[0] + o.dir[1] * l.dir[1] > 0.999 && Math.abs(across(o) - across(l)) < Math.min(l.size, o.size) * 0.35).sort((a, b) => along(a) - along(b))
    row.forEach((o, i) => {
      left.delete(o)
      const prev = row[i - 1]
      const wide = prev && along(o) - along(prev) - prev.width > Math.max(o.size, prev.size) * 3
      add(o, i ? (wide ? '\n' : ' ') : '\n')
    })
  }
  return out
}

const quote = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Words may be broken over two lines, and short Korean ones, as names, set wide. */
function wordPattern(word: string) {
  const chars = [...word.trim().normalize('NFKC')]
  if (!chars.length) return null
  const name = chars.length <= 5 && chars.every((c) => /[가-힣]/.test(c))
  const between = name ? '\\s{0,3}' : '\\n?'
  return new RegExp(chars.map((c, i) => (/\s/.test(c) ? '\\s*' : quote(c) + (i + 1 < chars.length && !/\s/.test(chars[i + 1]) ? between : ''))).join(''), 'giu')
}

/** Finds figures and words on a page. `texts`: what can be seen, and the invisible text of a scan. */
export function findPrivate(texts: PageText[], kinds: Kind[], words: string[]): Found[] {
  const out: Found[] = []
  const wanted = words.flatMap((w) => wordPattern(w) ?? [])
  for (const { lines, crop } of texts) {
    const take = (seq: Char[], re: RegExp, kind: Found['kind'], ok?: (s: string) => boolean) => {
      const text = seq.map((c) => c.ch).join('')
      // Matches are found by UTF-16 unit, characters may take two.
      const starts: number[] = []
      seq.forEach((c, i) => { for (let k = 0; k < c.ch.length; k++) starts.push(i) })
      for (const m of text.matchAll(re)) {
        if (!m[0].trim() || (ok && !ok(m[0]))) continue
        const hit = seq.slice(starts[m.index], starts[m.index + m[0].length - 1] + 1)
        const boxes = boxesOf(hit, crop)
        if (boxes.length && !out.some((o) => boxes.every((b) => o.boxes.some((x) => inside(b, x))))) out.push({ boxes, text: m[0].replace(/\s+/g, ' ').trim(), kind })
      }
    }
    const [plain, rows] = [sequence(lines, false), sequence(lines, true)]
    for (const kind of kinds) for (const { re, ok } of PATTERNS[kind]) for (const seq of [plain, rows]) take(seq, re, kind, ok)
    for (const re of wanted) for (const seq of [plain, rows]) take(seq, re, 'word')
  }
  return out
}

/** Whether a text that is no part of the page itself, such as a comment, has something of the kind. */
export function mentions(text: string, kinds: Kind[], words: string[]): string | null {
  const t = text.normalize('NFKC')
  for (const kind of kinds) for (const { re, ok } of PATTERNS[kind]) for (const m of t.matchAll(re)) if (!ok || ok(m[0])) return m[0]
  for (const w of words) {
    const m = wordPattern(w) && [...t.matchAll(wordPattern(w)!)][0]
    if (m) return m[0]
  }
  return null
}

const inside = (a: Bounds, b: Bounds) => a[0] >= b[0] - 1 && a[1] >= b[1] - 1.5 && a[2] <= b[2] + 1 && a[3] <= b[3] + 1.5

/** One box for each line a match is on. */
function boxesOf(hit: Char[], crop: Box): Bounds[] {
  const by = new Map<TextLine, Bounds>()
  for (const c of hit) {
    const g = c.line?.chars[c.at].glyph
    if (!g || !c.ch.trim()) continue
    const b = glyphBox(g, crop)
    const had = by.get(c.line!)
    by.set(c.line!, had ? [Math.min(had[0], b[0]), Math.min(had[1], b[1]), Math.max(had[2], b[2]), Math.max(had[3], b[3])] : b)
  }
  return [...by.values()]
}
