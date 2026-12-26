import type { LineChar, LineStyle, PageText, TextLine } from './pageText'
import type { Align, EditChar, EditStyle, Flow, TextEdit } from './textEdit'

/** One line of a paragraph. Positions are relative to the start of its first line, y down. */
export interface Row {
  id: string
  /** Characters [from, to) of the paragraph. */
  from: number
  to: number
  x: number
  y: number
  /** Where the visible characters end. */
  end: number
  /** Style numbers of the line → those of the paragraph. */
  styles: number[]
}

/** Several lines read as one text. */
export interface Paragraph extends TextLine {
  rows: Row[]
  /** The column it is set in. */
  left: number
  right: number
  flow: Flow
  /** Usual width of a space, in em. */
  space: number
  /** How far spaces are squeezed in justified text, 1 = not at all. */
  tight: number
  /** Justified by spreading letters instead of spaces. */
  spread: boolean
  /** Korean words are broken anywhere, not only at spaces. */
  breakAll: boolean
}

export const isParagraph = (l: TextLine): l is Paragraph => 'rows' in l

const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/
/** Scripts written without spaces. */
export const IDEOGRAPH = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/
export const isHangul = (c: string) => HANGUL.test(c)
const BULLET = /^\s*([•·∙▪■□○●◦◆◇※▶►✓✔*–—-]\s|[•▪■□●◆◇※▶►✓✔]|[(<[]?([a-zA-Z]|[가나다라마바사아자차카타파하]|[ivxIVX]{1,4})[.)>\]](\s|(?=[가-힣]))|[(<[]?\d{1,3}[.)>\]]\s*(?=[^\s\d])|[①-⑳㉠-㉻])/
/** Korean particles and endings, which never stand alone. */
const ENDING = /^(은|는|을|를|가|의|에|로|와|과|도|다|에서|으로|부터|까지|니다|습니다|입니다|합니다|됩니다)[\s.,)]/
/** Dots leading to a page number or marking a space to fill in. */
const LEADER = /(\.\s?){5}|…{2}|_{4}|·{4}/
export const SOFT_HYPHEN = '\u00ad'

const dot = (a: [number, number], b: [number, number]) => a[0] * b[0] + a[1] * b[1]
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]
const said = (l: TextLine) => l.chars.map((c) => c.ch).join('')
const plain = (l: TextLine) => said(l).replaceAll(SOFT_HYPHEN, '-')

/** Ink of a line: start and end along the baseline, without surrounding spaces. */
function ink(l: TextLine): [number, number] {
  const c = l.chars.filter((x) => x.ch.trim())
  const z = c[c.length - 1]
  const s = l.styles[z.style]
  return [c[0].at, z.at + (z.glyph?.code.w ?? 0) * s.hscale * s.size]
}
const firstWord = (l: TextLine) => {
  const [a] = ink(l)
  const from = l.chars.findIndex((c) => c.ch.trim())
  const next = l.chars.findIndex((c, i) => i > from && c.ch === ' ')
  return (next < 0 ? ink(l)[1] : l.chars[next].at) - a
}
const spaceOf = (l: TextLine) => {
  const i = l.chars.findIndex((c, k) => c.ch === ' ' && k > 0 && l.chars[k + 1])
  return i < 0 ? l.size * 0.25 : l.chars[i + 1].at - l.chars[i].at
}

interface Box {
  l: TextLine
  a: number
  b: number
  /** Baseline, growing downwards. */
  y: number
}

const cache = new WeakMap<PageText, Paragraph[]>()

/** Lines that belong together, for pages whose text runs on over several lines. */
export function findParagraphs(text: PageText): Paragraph[] {
  let found = cache.get(text)
  if (!found) cache.set(text, (found = detect(text)))
  return found
}

function detect(text: PageText): Paragraph[] {
  const groups: Box[][] = []
  for (const l of text.lines) {
    if (!l.editable || LEADER.test(said(l))) continue
    const [a, b] = ink(l)
    const x = dot([l.x, l.y], l.dir)
    const box = { l, a: x + a, b: x + b, y: -dot([l.x, l.y], l.up) }
    const g = groups.find((k) => dot(k[0].l.dir, l.dir) > 0.9998 && dot(k[0].l.up, l.up) > 0.9998)
    if (g) g.push(box)
    else groups.push([box])
  }
  const out: Paragraph[] = []
  for (const g of groups) {
    g.sort((p, q) => p.y - q.y || p.a - q.a)
    const runs = stack(g)
    for (const run of runs) for (const rows of split(run, runs, g)) {
      const p = joinLines(text, rows.map((r) => r.l), column(rows, run, runs))
      if (p) out.push(p)
    }
  }
  return out
}

/** Lines straight below each other at an even distance. */
function stack(g: Box[]): Box[][] {
  const runs: Box[][] = []
  const used = new Set<Box>()
  g.forEach((start, i) => {
    if (used.has(start)) return
    used.add(start)
    const run = [start]
    let at = i
    for (;;) {
      const p = run[run.length - 1]
      const size = p.l.size
      let next: Box | null = null
      let several = false
      for (let k = at + 1; k < g.length && g[k].y - p.y < size * 2.4; k++) {
        const q = g[k]
        if (q.y - p.y < size * 0.3 || Math.min(p.b, q.b) - Math.max(p.a, q.a) <= 0) continue
        if (next && q.y - next.y > size * 0.3) break
        if (next) several = true
        next ??= q
      }
      if (!next || several || used.has(next)) break
      const lead = next.y - p.y
      const r = next.l.size / size
      if (lead < size * 0.85 || r < 0.93 || r > 1.075) break
      const before = run.length > 1 ? p.y - run[run.length - 2].y : lead
      if (Math.abs(lead - before) > Math.max(0.6, size * 0.06)) {
        // A heading stands a little further away than the lines of the text below it.
        if (run.length !== 2 || lead > before) break
        runs.push([run.shift()!])
      }
      run.push(next)
      used.add(next)
      at = g.indexOf(next)
    }
    runs.push(run)
  })
  return runs
}

/** Cuts a stack of lines where a paragraph ends. */
function split(run: Box[], runs: Box[][], all: Box[]): Box[][] {
  if (run.length < 2) return []
  const size = run[0].l.size
  const tol = size * 0.12 + 0.3
  const right = column(run, run, runs)[1]
  const lefts = run.map((r) => r.a)
  const left = lefts.reduce((best, x) => (lefts.filter((y) => Math.abs(y - x) < tol).length > lefts.filter((y) => Math.abs(y - best) < tol).length ? x : best), Math.min(...lefts))
  const flushLeft = lefts.filter((x) => Math.abs(x - left) < tol).length >= run.length / 2
  // Table cells stand side by side; text columns do too, but those are wide.
  const beside = run.some((r) => all.some((o) => o !== r && Math.abs(o.y - r.y) < size * 0.3))
  if (right - Math.min(...lefts) < size * (beside ? 14 : 8)) return []
  const parts: Box[][] = [[run[0]]]
  for (let i = 1; i < run.length; i++) {
    const [p, q] = [run[i - 1], run[i]]
    const room = flushLeft ? right - p.b : right - Math.min(...lefts) - (p.b - p.a)
    const over = room < spaceOf(p.l) + firstWord(q.l) - size * 0.05
    const starts = BULLET.test(said(q.l)) || (flushLeft && Math.abs(q.a - left) > tol && Math.abs(q.a + q.b - p.a - p.b) > tol * 2 && !(parts[parts.length - 1].length === 1 && (BULLET.test(said(p.l)) ? q.a > p.a : run[i + 1] && Math.abs(run[i + 1].a - q.a) < tol)))
    if (over && !starts) parts[parts.length - 1].push(q)
    else parts.push([q])
  }
  return parts.filter((p) => p.length > 1 && alignOf(p, right) !== null)
}

function alignOf(rows: Box[], right: number): Align | null {
  const tol = rows[0].l.size * 0.12 + 0.3
  const even = (v: number[], t = tol) => Math.max(...v) - Math.min(...v) < t
  const [rest, full] = [rows.slice(1), rows.slice(0, -1)]
  if (!even(rows.map((r) => r.a)) && even(rows.map((r) => r.a + r.b), tol * 2)) return 'center'
  if (even(rest.map((r) => r.a))) {
    const flush = full.every((r) => Math.abs(r.b - right) < tol)
    if (flush && full.length > 1) return 'justify'
    if (rest.length > 1 || Math.abs(rows[0].a - rest[0].a) < rows[0].l.size * 5) {
      // Two lines can line up at the middle or at the right instead.
      if (Math.abs(rows[0].a - rest[0].a) < tol || rest.length > 1) return 'left'
    }
  }
  if (even(rows.map((r) => r.b))) return 'right'
  return even(rest.map((r) => r.a)) ? 'left' : null
}

/** Left and right edge. The longest line may still fall short of the real edge, so other text in the column is asked too. */
function column(rows: Box[], run: Box[], runs: Box[][]): [number, number] {
  const { size } = rows[0].l
  const left = Math.min(...rows.slice(rows.length > 1 ? 1 : 0).map((r) => r.a))
  let right = Math.max(...run.map((r) => r.b))
  // What did not fit any more at the end of a line.
  const limit = Math.min(...rows.slice(1).map((q, i) => rows[i].b + spaceOf(rows[i].l) + firstWord(q.l)), Infinity)
  for (const o of runs)
    if (o !== run && o.length > 1 && Math.min(...o.map((r) => r.a)) > left - size * 0.2 && Math.min(...o.map((r) => r.a)) < left + size * 0.2)
      for (const r of o) if (r.b > right && r.b < limit - size * 0.06) right = r.b
  return [left, right]
}

/** Makes one text of lines that follow each other. Without a column, a line gets the room up to the page margin. */
export function joinLines(text: PageText, lines: TextLine[], col?: [number, number]): Paragraph | null {
  const [first] = lines
  if (!first || lines.some((l) => !l.editable)) return null
  const { dir, up, size } = first
  const origin = dot([first.x, first.y], dir)
  const pos = lines.map((l) => ({ x: dot([l.x, l.y], dir) - origin, y: dot([first.x, first.y], up) - dot([l.x, l.y], up) }))
  const edges = lines.map((l, i) => ink(l).map((n) => n + pos[i].x) as [number, number])
  const boxes = lines.map((l, i) => ({ l, a: edges[i][0], b: edges[i][1], y: pos[i].y }))

  let anchor: Align = first.anchor
  let left: number
  let right: number
  if (lines.length > 1) {
    ;[left, right] = col ? [col[0] - origin, col[1] - origin] : [Math.min(...edges.slice(1).map((e) => e[0])), Math.max(...edges.map((e) => e[1]))]
    anchor = alignOf(boxes, right) ?? 'left'
    if (anchor === 'center' || anchor === 'right') left = Math.min(...edges.map((e) => e[0]))
    if (anchor === 'center') right = Math.max(...edges.map((e) => e[1]))
  } else {
    ;[left, right] = [Math.min(0, edges[0][0]), edges[0][1]]
    // Up to a margin as wide as on the other side.
    const flat = dir[0] > 0.9998
    if (flat && anchor === 'left') right = Math.max(right, text.crop.w - 2 * first.x)
    if (flat && anchor === 'right') left = Math.min(left, text.crop.w - 2 * (first.x + right) + right)
    if (flat && anchor === 'center') {
      const more = Math.max(0, Math.min(first.x + left, text.crop.w - first.x - right) - 36)
      ;[left, right] = [left - more, right + more]
    }
  }

  // The same look on different lines is one style. Letters spread to fill the line do not count as a difference.
  const styles: LineStyle[] = []
  const tracks: number[][] = []
  const maps = lines.map((l) =>
    l.styles.map((s) => {
      let i = styles.findIndex((k) => k.key === s.key && (anchor === 'justify' || Math.abs(k.tracking - s.tracking) < 0.004))
      if (i < 0) {
        i = styles.push({ ...s }) - 1
        tracks.push([])
      }
      tracks[i].push(s.tracking)
      return i
    }),
  )
  const spread = tracks.some((t) => Math.max(...t) - Math.min(...t) > 0.006)
  styles.forEach((s, i) => {
    const t = tracks[i]
    s.tracking = t.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
  })

  const endsOpen = (l: TextLine) => l.chars[l.chars.length - 1].ch !== ' '
  const inner = lines.slice(0, -1)
  const filled = inner.length > 3 && inner.every((_, i) => right - edges[i][1] < size * 0.95)
  const kept = text.lines.some((l) => l.chars.length > 8 && !endsOpen(l))
  // Without a space at the end of the line, a Korean word may go on in the next one. That is certain
  // where a line starts with an ending, and likely where lines are always filled to the last letter.
  const cuts = kept || (anchor !== 'justify' && filled) || lines.slice(1).some((l) => ENDING.test(said(l)))

  const chars: LineChar[] = []
  const rows: Row[] = []
  let breakAll = false
  lines.forEach((l, r) => {
    const from = chars.length
    for (const c of l.chars) {
      const s = styles[maps[r][c.style]]
      // Some fonts call their ordinary hyphen a soft one; here that name means one that may vanish.
      chars.push({ ...c, ch: c.ch === SOFT_HYPHEN ? '-' : c.ch, style: maps[r][c.style], at: c.at + pos[r].x, adv: c.glyph ? (c.glyph.code.w * s.hscale + s.tracking) * s.size : c.adv })
    }
    const next = lines[r + 1]
    const last = chars[chars.length - 1]
    if (next && last.ch !== ' ' && next.chars[0].ch !== ' ') {
      const b = next.chars[0].ch[0]
      const a = last.ch
      const before = chars[chars.length - 2]?.ch ?? ''
      if (a === '-' && /[a-z]/.test(before) && /[a-z]/.test(b)) {
        // Hyphenated by the program that made it, unless the same compound stands elsewhere.
        const word = `${/[a-z]+-$/i.exec(plain(l))?.[0] ?? '-'}${/^[a-z]+/.exec(plain(next))?.[0] ?? ''}`
        if (!text.lines.some((k) => plain(k).includes(word))) last.ch = SOFT_HYPHEN
      } else if (isHangul(a) && isHangul(b) && cuts) breakAll = true
      else if (!IDEOGRAPH.test(a) && !IDEOGRAPH.test(b)) chars.push({ ch: ' ', glyph: null, style: last.style, at: last.at + last.adv, adv: 0 })
    }
    rows.push({ id: l.id, from, to: chars.length, x: pos[r].x + l.chars[0].at, y: pos[r].y, end: edges[r][1], styles: maps[r] })
  })

  const wide: number[] = []
  for (const l of lines)
    l.chars.forEach((c, i) => {
      if (c.ch !== ' ' || !i || !l.chars[i + 1]) return
      const s = l.styles[c.style]
      const w = c.glyph ? c.glyph.code.w * s.hscale : 0
      // The glyph's own width, or the gaps left between words when those are all there is.
      wide.push(anchor === 'justify' && w > 0.1 ? w : (l.chars[i + 1].at - c.at) / s.size)
    })
  wide.sort((a, b) => a - b)
  const space = wide.length ? wide[Math.floor(wide.length * (anchor === 'justify' ? 0.15 : 0.5))] : 0.27
  let tight = 1
  if (anchor === 'justify' && !spread)
    for (const row of rows.slice(0, -1)) {
      const at = chars.slice(row.from, row.to).flatMap((c, i, all) => (c.ch === ' ' && i && all[i + 1] ? [(all[i + 1].at - c.at) / (styles[c.style].size * space)] : []))
      if (at.length > 2) tight = Math.max(0.6, Math.min(tight, at.reduce((a, b) => a + b) / at.length))
    }
  for (const c of chars) if (c.ch === ' ' && !c.adv) c.adv = space * styles[c.style].size

  const leads = rows.slice(1).map((r, i) => r.y - rows[i].y)
  const leading = leads.length ? median(leads) : size * 1.5
  return {
    ...first, chars, styles, rows, left, right, space, tight, spread, breakAll, anchor,
    size: Math.max(...lines.map((l) => l.size)),
    width: right,
    extra: lines.flatMap((l) => l.extra),
    flow: { lines: lines.map((l) => l.id), width: right - left, leading, push: true },
  }
}

const joined = new WeakMap<PageText, Map<string, Paragraph | null>>()

/** The original text an edit is about: a line, or the paragraph made of the given lines. */
export function originalOf(text: PageText, id: string, lines?: string[]): TextLine | null {
  if (!lines) return text.lines.find((l) => l.id === id) ?? null
  const known = findParagraphs(text).find((p) => p.flow.lines.join() === lines.join())
  if (known) return known
  let m = joined.get(text)
  if (!m) joined.set(text, (m = new Map()))
  const key = lines.join()
  if (!m.has(key)) {
    const list = lines.flatMap((x) => text.lines.find((l) => l.id === x) ?? [])
    m.set(key, list.length === lines.length ? joinLines(text, list) : null)
  }
  return m.get(key)!
}

/** The paragraph a line is part of, or one made of that line alone. */
export function paragraphWith(text: PageText, line: string): Paragraph | null {
  const p = findParagraphs(text).find((x) => x.flow.lines.includes(line)) ?? originalOf(text, line, [line])
  return p && isParagraph(p) ? p : null
}

/** Carries edits of single lines over to the paragraph they are part of. */
export function mergeEdits(p: Paragraph, whole: TextEdit, edits: TextEdit[]): TextEdit {
  const styles: EditStyle[] = [...whole.styles]
  const chars: EditChar[] = []
  p.rows.forEach((row) => {
    const e = edits.find((k) => k.line === row.id && !k.flow)
    if (!e) return void chars.push(...whole.chars.slice(row.from, row.to))
    const line = e.styles.map((s) => {
      const from = row.styles[s.from]
      return styles.push({ ...s, from, tracking: p.spread ? whole.styles[from].tracking : s.tracking }) - 1
    })
    for (const c of e.chars) {
      const s = line[c.s]
      const same = whole.styles[styles[s].from]
      const plain = styles[s].font === same.font && styles[s].size === same.size && !styles[s].color && !styles[s].bold && !styles[s].italic && Math.abs(styles[s].tracking - same.tracking) < 0.004
      chars.push({ ...c, s: plain ? styles[s].from : s, ...(c.g === undefined ? {} : { g: c.g + row.from }) })
    }
    // The space that stands for the line break.
    const end = whole.chars[row.to - 1]
    if (p.chars[row.to - 1].ch === ' ' && !p.chars[row.to - 1].glyph && p.rows.at(-1) !== row) chars.push(end)
  })
  const used = [...new Set([0, ...chars.map((c) => c.s)])].sort((a, b) => a - b)
  return { ...whole, styles: used.map((i) => styles[i]), chars: chars.map((c) => ({ ...c, s: used.indexOf(c.s) })) }
}
