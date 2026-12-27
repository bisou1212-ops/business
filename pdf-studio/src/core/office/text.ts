import type { Face, Fonts } from './fonts'
import { isAsian } from './fonts'
import type { Sheet } from './pdf'

export interface Style {
  latin: string
  asian: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  underline?: 'single' | 'double' | 'thick'
  strike?: boolean
  highlight?: string
  caps?: 'all' | 'small'
  /** Points above the baseline. */
  raise: number
  spacing: number
  /** Width of the letters in percent. */
  scale: number
  url?: string
}
export type Inline =
  | { type: 'text'; text: string; style: Style }
  | { type: 'tab'; style: Style }
  | { type: 'break'; kind: 'line' | 'page' | 'column'; style: Style }
  | { type: 'box'; w: number; h: number; style: Style; draw: (s: Sheet, x: number, y: number) => void }
  /** Nothing to see here, but something that belongs to this place, such as a footnote. */
  | { type: 'mark'; mark: string; style: Style }

export interface Tab {
  pos: number
  kind: 'left' | 'center' | 'right' | 'decimal'
  leader?: string
}
export interface Para {
  align: 'left' | 'center' | 'right' | 'both' | 'distribute'
  left: number
  right: number
  first: number
  line: { rule: 'auto' | 'exact' | 'atLeast'; value: number }
  tabs: Tab[]
  defaultTab: number
  /** Korean words may be cut anywhere. */
  cutWords: boolean
  /** Lines take up whole steps of a grid. */
  grid?: number
}
export const PARA: Para = { align: 'left', left: 0, right: 0, first: 0, line: { rule: 'auto', value: 1 }, tabs: [], defaultTab: 36, cutWords: false }

interface Glyph {
  ch: string
  face: (Face & { stretch: number }) | null
  style: Style
  size: number
  w: number
  /** Item other than a letter. */
  item?: Exclude<Inline, { type: 'text' }>
  tab?: Tab
}
export interface Line {
  glyphs: Glyph[]
  x: number
  /** Room for the line, for its alignment. */
  room: number
  width: number
  ascent: number
  height: number
  marks: string[]
  /** Break asked for at the end of the line. */
  then?: 'page' | 'column'
  last: boolean
  /** Where the line begins. */
  start: number
}

const BEFORE = /[.,!?:;)\]}%’”'"、。」』】〉》·…~℃°￠％）］｝〕，．：；？！ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/
const AFTER = /[([{‘“「『【〈《〔（［｛₩￦$]/
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7ff]/
const WIDE = /[\u2e80-\u312f\u3190-\u9fff\ua960-\ua97f\uf900-\ufaff\uff00-\uffef]/

/** Letters of a piece of text with their font and width. */
function shape(text: string, style: Style, fonts: Fonts): Glyph[] {
  const out: Glyph[] = []
  let asian = false
  for (const raw of text.normalize('NFC')) {
    if (raw < ' ' || /[\u200b-\u200f\u2028-\u202e\u2060\ufe0e\ufe0f\ufeff]/.test(raw)) continue
    let ch = raw === '\u00a0' ? ' ' : raw
    let size = style.size
    if (style.caps && ch !== ch.toUpperCase() && ch.toUpperCase().length === 1) {
      ch = ch.toUpperCase()
      if (style.caps === 'small') size *= 0.8
    }
    // Signs follow the letters around them; some belong to both kinds of font.
    if (isAsian(ch)) asian = true
    else if (/[A-Za-z0-9 ]/.test(ch) || ch < '\u00a1') asian = false
    const name = isAsian(ch) || (asian && ch > '\u00a0') || /[‘’“”…·※①-⑳■□●○▶▷◆◇★☆→←↑↓㈜℃]/.test(ch) && !!style.asian && HANGUL.test(text) ? style.asian : style.latin
    const face = fonts.pick(name || style.latin || style.asian, style.bold, style.italic, ch)
    const w = (face.font.advance(face.gid) * size * face.stretch * style.scale) / 1e7 + style.spacing
    out.push({ ch: raw === '\u00a0' ? raw : ch, face, style, size, w })
  }
  return out
}

/** Sets a paragraph line by line, so that the room for each may differ. */
export class Breaker {
  readonly glyphs: Glyph[] = []
  pos = 0
  private ended = false

  constructor(items: Inline[], readonly para: Para, private fonts: Fonts, private base: Style) {
    for (const it of items) {
      if (it.type === 'text') for (const g of shape(it.text, it.style, fonts)) this.glyphs.push(g)
      else this.glyphs.push({ ch: '', face: null, style: it.style, size: it.style.size, w: it.type === 'box' ? it.w : 0, item: it })
    }
  }
  get done() {
    return this.ended
  }
  /** Goes back to the beginning of a line. */
  back(start: number) {
    this.pos = start
    this.ended = false
  }
  private mayBreak(i: number) {
    const [a, b] = [this.glyphs[i - 1], this.glyphs[i]]
    if (!a || a.item?.type === 'mark' || b.item?.type === 'mark') return false
    if (b.item || a.item) return true
    if (b.ch === ' ' || b.ch === '\u00a0' || a.ch === '\u00a0') return false
    if (a.ch === ' ') return true
    if (BEFORE.test(b.ch) || AFTER.test(a.ch)) return false
    if (WIDE.test(a.ch) || WIDE.test(b.ch)) return true
    if (HANGUL.test(a.ch) || HANGUL.test(b.ch)) return this.para.cutWords && (HANGUL.test(a.ch) || !/[-A-Za-z0-9]/.test(a.ch) || HANGUL.test(b.ch))
    return (a.ch === '-' || a.ch === '\u2010' || a.ch === '\u2013' || a.ch === '\u2014') && /[\p{L}]/u.test(b.ch) && /[\p{L}\d]/u.test(this.glyphs[i - 2]?.ch ?? '')
  }
  /** The next line between `left` and `right`, measured from the edge of the text. */
  next(left: number, right: number): Line | null {
    if (this.ended) return null
    const p = this.para
    const start = this.pos
    const head = start === 0 ? p.left + p.first : p.left
    const x0 = Math.max(left, head)
    const limit = Math.max(x0 + 1, Math.min(right, right - p.right))
    const g = this.glyphs
    let [x, breakAt, breakX] = [x0, -1, 0]
    /** Tab whose text is still being placed, with where it began. */
    let tab: { g: Glyph; stop: Tab; from: number; used: number } | null = null
    const settle = () => {
      if (tab) tab.g.w = x - tab.from - tab.used
      tab = null
    }
    const line = (end: number, next: number, last: boolean, then?: 'page' | 'column'): Line => {
      this.pos = next
      this.ended = last
      return this.finish(start, end, x0, limit, last || g[next - 1]?.item?.type === 'break', then)
    }
    for (let i = start; i < g.length; i++) {
      const c = g[i]
      if (c.item?.type === 'break') {
        settle()
        const kind = c.item.kind
        return line(i, i + 1, i + 1 === g.length && kind !== 'line', kind === 'line' ? undefined : kind)
      }
      if (c.item?.type === 'tab') {
        settle()
        const stop = this.stop(x, limit, start === 0)
        c.tab = stop
        if (stop.pos > limit + 0.5 && i > start) return line(i, i, false)
        if (stop.kind === 'left') {
          c.w = Math.max(0, stop.pos - x)
          x += c.w
        } else {
          tab = { g: c, stop, from: x, used: 0 }
          c.w = 0
          x = Math.max(x, Math.min(stop.pos, limit))
        }
        breakAt = -1
        continue
      }
      if (i > start && this.mayBreak(i)) [breakAt, breakX] = [i, x]
      if (tab) {
        const t: { g: Glyph; stop: Tab; from: number; used: number } = tab
        const dot = t.stop.kind === 'decimal' && (c.ch === '.' || (t as { dot?: boolean }).dot)
        if (dot) (t as { dot?: boolean }).dot = true
        if (dot) x += c.w
        t.used += c.w
        if (!dot) x = Math.max(t.from + t.used, t.stop.kind === 'center' ? t.stop.pos + t.used / 2 : Math.max(t.stop.pos, t.from + t.used))
      } else x += c.w
      if (x > limit + 0.05 && c.ch !== ' ' && i > start && !(c.item?.type === 'mark')) {
        const cut = breakAt > start ? breakAt : tab ? i : i
        if (breakAt > start) x = breakX
        settle()
        return line(cut, cut, false)
      }
    }
    settle()
    return line(g.length, g.length, true)
  }
  private stop(x: number, limit: number, first: boolean): Tab {
    const p = this.para
    // A hanging indent counts as a tab stop.
    const list = first && p.first < 0 ? [...p.tabs, { pos: p.left, kind: 'left' as const }].sort((a, b) => a.pos - b.pos) : p.tabs
    const own = list.find((t) => t.pos > x + 0.01)
    if (own) return own.pos > limit && own.kind !== 'left' ? { ...own, pos: limit } : own
    return { pos: (Math.floor((x + 0.01) / p.defaultTab) + 1) * p.defaultTab, kind: 'left' }
  }
  private finish(start: number, end: number, x: number, limit: number, last: boolean, then?: 'page' | 'column'): Line {
    const glyphs = this.glyphs.slice(start, end)
    let [asc, desc, box] = [0, 0, 0]
    const seen = new Set<string>()
    const measure = (s: Style, asian: boolean) => {
      const name = asian ? s.asian : s.latin
      const id = `${name}|${s.size}|${s.raise}`
      if (seen.has(id)) return
      seen.add(id)
      const [a, d] = this.fonts.metrics(name || s.latin || s.asian)
      asc = Math.max(asc, a * s.size + Math.max(0, s.raise))
      desc = Math.max(desc, d * s.size + Math.max(0, -s.raise))
    }
    const marks: string[] = []
    for (const c of glyphs) {
      if (c.item?.type === 'box') box = Math.max(box, c.item.h + Math.max(0, c.style.raise))
      else if (c.item?.type === 'mark') marks.push(c.item.mark)
      else measure(c.style, !!c.ch && isAsian(c.ch))
    }
    if (!seen.size) measure(glyphs[0]?.style ?? this.base, false)
    const { rule, value } = this.para.line
    let height = asc + desc
    let ascent = Math.max(asc, box)
    height = ascent + desc
    if (this.para.grid && rule !== 'exact') {
      const full = Math.ceil(height / this.para.grid - 0.01) * this.para.grid
      ascent += (full - height) / 2
      height = full
    }
    if (rule === 'auto') {
      // The extra room of a wider spacing goes above the text; a picture keeps its size.
      const extra = (this.para.grid ? height : asc + desc) * (value - 1)
      if (box <= asc || extra > 0) {
        height += extra
        ascent += value < 1 ? extra : extra * 0.8
      }
    } else if (rule === 'atLeast') {
      if (height < value) {
        ascent += value - height
        height = value
      }
    } else {
      ascent = Math.max(ascent, 0) + (value - height) * 0.8
      height = value
    }
    let used = glyphs.length
    while (used && glyphs[used - 1].ch === ' ') used--
    const width = glyphs.slice(0, used).reduce((s, c) => s + c.w, 0)
    return { glyphs, x, room: limit - x, width, ascent, height, marks, then, last, start }
  }
}

/** Widths of the longest word and of the longest line of a paragraph. */
export function extent(items: Inline[], para: Para, fonts: Fonts, base: Style): [number, number] {
  const b = new Breaker(items, para, fonts, base)
  let [min, max, word, line] = [0, 0, 0, para.first]
  b.glyphs.forEach((g) => {
    if (g.item?.type === 'break') line = para.first
    if (g.ch === ' ' || g.item || WIDE.test(g.ch)) word = 0
    word += g.w
    line += g.item?.type === 'tab' ? 12 : g.w
    if (g.ch !== ' ') {
      min = Math.max(min, word)
      max = Math.max(max, line)
    }
  })
  const pad = para.left + para.right
  return [min + pad, max + pad]
}

/** Draws a line whose top left corner of the text area is at x, y. */
export function drawLine(s: Sheet, line: Line, para: Para, x: number, y: number) {
  const { glyphs } = line
  let end = glyphs.length
  while (end && glyphs[end - 1].ch === ' ') end--
  const free = line.room - line.width
  const align = para.align
  let at = x + line.x + (align === 'center' ? free / 2 : align === 'right' ? free : 0)
  const base = y + line.ascent
  let [gap, between] = [0, 0]
  if (free > 0 && (align === 'distribute' || (align === 'both' && !line.last))) {
    let from = 0
    glyphs.forEach((g, i) => (from = g.tab ? i + 1 : from))
    const spaces = glyphs.slice(from, end).filter((g) => g.ch === ' ').length
    if (spaces && align === 'both') gap = free / spaces
    else if (end - from > 1) between = free / (end - from - 1)
  }
  for (let i = 0; i < glyphs.length; ) {
    const g = glyphs[i]
    if (g.item) {
      if (g.item.type === 'box') g.item.draw(s, at, base - g.item.h - g.style.raise)
      if (g.tab?.leader && g.w > 3) leader(s, g, at, base)
      if (g.item.type === 'tab' && g.style.underline) lines(s, g.style, g.size, at, g.w, base)
      at += g.w + between
      i++
      continue
    }
    let j = i
    let w = 0
    const run: { gid: number; ch: string }[] = []
    while (j < glyphs.length) {
      const h = glyphs[j]
      const [f, e] = [h.face!, g.face!]
      if (h.item || h.style !== g.style || h.size !== g.size || f.font !== e.font || f.thick !== e.thick || f.slant !== e.slant || f.stretch !== e.stretch) break
      run.push({ gid: f.gid, ch: h.ch })
      w += h.w + between
      j++
      if (h.ch === ' ' && gap && j <= end) {
        w += gap
        break
      }
    }
    // Underlines and links end with the letters of the line.
    const seen = j >= end ? glyphs.slice(i, Math.max(i, end)).reduce((q, h) => q + h.w + between, 0) : w
    const st = g.style
    if (st.highlight && seen > 0) s.rect(at, base - g.size * 0.88, seen, g.size * 1.12, st.highlight)
    const stretch = (g.face!.stretch * st.scale) / 100
    s.text({ font: g.face!.font, size: g.size, color: st.color, glyphs: run, spacing: (st.spacing + between) / (stretch / 100), stretch, slant: g.face!.slant, thick: g.face!.thick }, at, base - st.raise)
    if (seen > 0) {
      lines(s, st, g.size, at, seen, base)
      if (st.url) s.link(at, base - g.size, seen, g.size * 1.25, st.url)
    }
    at += w
    i = j
  }
}
function lines(s: Sheet, st: Style, size: number, x: number, w: number, base: number) {
  const width = Math.max(0.4, size * (st.underline === 'thick' ? 0.1 : 0.05))
  const pen = { color: st.color, width }
  const y = base - st.raise
  if (st.underline) s.line(x, y + size * 0.13, x + w, y + size * 0.13, pen)
  if (st.underline === 'double') s.line(x, y + size * 0.13 + width * 2.2, x + w, y + size * 0.13 + width * 2.2, pen)
  if (st.strike) s.line(x, y - size * 0.3, x + w, y - size * 0.3, pen)
}
function leader(s: Sheet, g: Glyph, x: number, base: number) {
  const y = base - (g.tab!.leader === 'middleDot' ? g.size * 0.3 : 0)
  const dash = g.tab!.leader === 'hyphen' ? [3, 2.5] : g.tab!.leader === 'underscore' || g.tab!.leader === 'heavy' ? undefined : [0.8, 2.6]
  s.line(x + 2, y, x + g.w - 2, y, { color: g.style.color, width: dash?.[0] === 0.8 ? 0.8 : 0.5, dash })
}

/** All lines of a paragraph in a fixed width. */
export function layout(items: Inline[], para: Para, width: number, fonts: Fonts, base: Style): Line[] {
  const b = new Breaker(items, para, fonts, base)
  const out: Line[] = []
  while (!b.done) {
    const l = b.next(0, width)
    if (!l) break
    out.push(l)
  }
  return out
}
