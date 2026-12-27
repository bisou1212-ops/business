import { IDEOGRAPH, isHangul, isParagraph, type Paragraph, SOFT_HYPHEN } from './paragraph'
import type { PageText, TextLine } from './pageText'
import type { Code, PdfFont } from './pdfFont'
import type { Ttf } from './ttf'
import type { FontFamily } from './types'

/** Look of some characters. A fresh edit has exactly the styles found in the file. */
export interface EditStyle {
  /** Style of the original line it started as; keeps everything not listed here. */
  from: number
  /** `f0`… = a font of the page, `sans`/`serif`(+`-bold`) = one that ships with the app. */
  font: string
  size: number
  /** null = as in the file. */
  color: string | null
  bold: boolean
  italic: boolean
  /** Extra space between letters, in em. */
  tracking: number
}
export interface EditChar {
  c: string
  s: number
  /** Index in the original line, for characters that are still the original ones. */
  g?: number
}
export type Align = 'left' | 'center' | 'right' | 'justify'
/** Present when text runs on over several lines. */
export interface Flow {
  /** The original lines it is made of. */
  lines: string[]
  width: number
  /** Distance between baselines. */
  leading: number
  /** Whether what stands below moves down when the text gets longer. */
  push: boolean
}
export interface TextEdit {
  line: string
  styles: EditStyle[]
  chars: EditChar[]
  /** The edge that stays put when the length changes, or how a paragraph is set. */
  anchor: Align
  flow?: Flow
  /** Taken out to make way for page numbers, headers and footers. */
  marks?: boolean
}

export interface EditFonts {
  chain(family: FontFamily, bold: boolean): Ttf[]
  /** The same typeface installed on this computer, once looked up. */
  installed?(name: string): Ttf | null
}

export const startEdit = (line: TextLine): TextEdit => ({
  line: line.id,
  anchor: line.anchor,
  styles: line.styles.map((s, from) => ({ from, font: s.font.id, size: s.size, color: null, bold: false, italic: false, tracking: s.tracking })),
  chars: line.chars.map((c, g) => ({ c: c.ch, s: c.style, g })),
  ...(isParagraph(line) ? { flow: line.flow } : {}),
})

export const editText = (e: TextEdit) => e.chars.map((c) => c.c).join('')

const sameStyle = (a: EditStyle, b: EditStyle) =>
  a.from === b.from && a.font === b.font && Math.abs(a.size - b.size) < 0.005 && a.color === b.color && a.bold === b.bold && a.italic === b.italic && Math.abs(a.tracking - b.tracking) < 0.0005

const sameColumn = (p: Paragraph, e: TextEdit) => e.anchor === p.anchor && Math.abs(e.flow!.width - p.flow.width) < 0.01
const sameLeading = (p: Paragraph, e: TextEdit) => Math.abs(e.flow!.leading - p.flow.leading) < 0.01
const sameSetting = (p: Paragraph, e: TextEdit) => sameColumn(p, e) && sameLeading(p, e)

/** True when nothing differs from the file, so there is nothing to write. */
export function isUnchanged(line: TextLine, e: TextEdit) {
  const base = startEdit(line)
  if (e.flow && isParagraph(line) && !sameSetting(line, e)) return false
  return e.chars.length === base.chars.length && e.chars.every((c, i) => c.g === i && sameStyle(e.styles[c.s], base.styles[line.chars[i].style]))
}

/** Characters covering text offsets [from, to). */
export function charRange(e: TextEdit, from: number, to: number): [number, number] {
  let at = 0
  let a = -1
  let b = e.chars.length
  for (let i = 0; i < e.chars.length; i++) {
    const end = at + e.chars[i].c.length
    if (a < 0 && end > from) a = i
    if (at >= to) {
      b = i
      break
    }
    at = end
  }
  return a < 0 ? [e.chars.length, e.chars.length] : [a, Math.max(a, b)]
}

const cleanInput = (s: string, breaks: boolean) =>
  (breaks ? s.replace(/\r\n?/g, '\n').replace(/\t+/g, ' ') : s.replace(/[\r\n\t]+/g, ' ')).replace(/[\u0000-\u0009\u000b-\u001f\u200b-\u200d\ufeff]/g, '')

/** Applies what was typed: everything outside the changed part keeps its original glyphs. */
export function retype(e: TextEdit, value: string): TextEdit {
  value = cleanInput(value, !!e.flow)
  const old = editText(e)
  if (old === value) return e
  let head = 0
  const max = Math.min(old.length, value.length)
  while (head < max && old[head] === value[head]) head++
  let tail = 0
  while (tail < max - head && old[old.length - 1 - tail] === value[value.length - 1 - tail]) tail++
  // Whole characters only: neither half a surrogate pair nor part of a ligature is kept.
  const before: EditChar[] = []
  let at = 0
  for (const c of e.chars) {
    if (at + c.c.length > head) break
    before.push(c)
    at += c.c.length
  }
  const after: EditChar[] = []
  let end = old.length
  for (let i = e.chars.length - 1; i >= before.length; i--) {
    const c = e.chars[i]
    if (end - c.c.length < old.length - tail) break
    after.unshift(c)
    end -= c.c.length
  }
  const middle = value.slice(at, value.length - (old.length - end))
  // Replacing takes over the look of what was there, inserting that of the letter before.
  const replaced = e.chars.length > before.length + after.length ? e.chars[before.length] : null
  const s = (replaced ?? before[before.length - 1] ?? e.chars[0])?.s ?? 0
  return { ...e, chars: [...before, ...[...middle].map((c) => ({ c, s })), ...after] }
}

/** Changes the look of characters [from, to). */
export function restyle(e: TextEdit, [from, to]: [number, number], patch: Partial<Omit<EditStyle, 'from'>>): TextEdit {
  if (!e.chars.length) return { ...e, styles: [{ ...e.styles[0], ...patch }] }
  const styles = [...e.styles]
  const map = new Map<number, number>()
  const chars = e.chars.map((c, i) => {
    if (i < from || i >= to) return c
    let s = map.get(c.s)
    if (s === undefined) {
      const wanted = { ...e.styles[c.s], ...patch }
      s = styles.findIndex((x) => sameStyle(x, wanted))
      if (s < 0) s = styles.push(wanted) - 1
      map.set(c.s, s)
    }
    return { ...c, s }
  })
  // Drop styles no longer used, so undoing a change by hand leads back to the same edit.
  const used = [...new Set([...e.styles.keys()].slice(0, 1).concat(chars.map((c) => c.s)))].sort((a, b) => a - b)
  return { ...e, styles: used.map((i) => styles[i]), chars: chars.map((c) => ({ ...c, s: used.indexOf(c.s) })) }
}

export interface Placed {
  /** Index in the edit. */
  i: number
  /** Start and advance along the baseline, relative to the line's origin. */
  x: number
  /** Distance below the first baseline. */
  y: number
  adv: number
  style: number
  /** null for a gap without a glyph. */
  font: PdfFont | Ttf | null
  code: Code | null
  gid: number
  ch: string
}
export interface RowLayout {
  /** Characters [from, to) of the edit. */
  from: number
  to: number
  x: number
  y: number
  width: number
  /** The original line that stands here untouched. */
  kept?: number
}
export interface LineLayout {
  placed: Placed[]
  rows: RowLayout[]
  start: number
  width: number
  /** Characters shown in another typeface, and those that cannot be shown at all. */
  substituted: string[]
  missing: string[]
}

/**
 * Whether an installed font really is the one in the file. Names alone do not tell: every weight of
 * a variable font may carry the same one.
 */
function isSame(own: PdfFont, font: Ttf) {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.012
  const list = own.samples().flatMap((s) => {
    const gid = font.glyph(s.ch.codePointAt(0)!)
    return gid ? [{ s, w: font.advance(gid) / 1000, shape: s.shape && font.shape(gid) }] : []
  })
  const good = list.filter(({ s, w, shape }) => (s.shape && shape ? shape.box.every((x, i) => near(x, s.shape!.box[i])) : near(w, s.w)))
  return list.length > 0 && good.length >= list.length * 0.8
}

/** Ink of a font's letters compared with the same letters of another, null when it cannot be measured. */
function weight(own: PdfFont, reference: Ttf[]) {
  let [a, b] = [0, 0]
  for (const s of own.samples()) {
    const cp = s.ch.codePointAt(0)!
    const r = s.shape && reference.map((f) => f.shape(f.glyph(cp))).find((x) => x)
    if (!r || !s.shape) continue
    a += s.shape.ink
    b += r.ink
  }
  return b ? a / b : null
}

/** Whether two fonts of a page are parts of one typeface. The weights of a family may share a name. */
function isPart(own: PdfFont, other: PdfFont, fonts: EditFonts) {
  if (own.name !== other.name || own.bold !== other.bold || own.italic !== other.italic) return false
  const reference = fonts.chain(own.serif ? 'serif' : 'sans', false)
  const [a, b] = [weight(own, reference), weight(other, reference)]
  return a === null || b === null || Math.abs(a / b - 1) < 0.12
}

/** The bundled weight closest to the amount of ink in the file's own letters. */
export function isBold(own: PdfFont, regular: Ttf, bold: Ttf) {
  let [a, r, b] = [0, 0, 0]
  for (const s of own.samples()) {
    const cp = s.ch.codePointAt(0)!
    const [x, y] = [regular.shape(regular.glyph(cp)), bold.shape(bold.glyph(cp))]
    if (!s.shape || !x || !y) continue
    a += s.shape.ink
    r += x.ink
    b += y.ink
  }
  return a ? Math.abs(a - b) < Math.abs(a - r) : own.bold
}

export const bundledFonts = ['sans', 'sans-bold', 'serif', 'serif-bold'] as const
const bundled = (key: string, fonts: EditFonts) => fonts.chain(key.startsWith('serif') ? 'serif' : 'sans', key.endsWith('-bold'))

type Found = Pick<Placed, 'font' | 'code' | 'gid'> & { w: number }

/** Where every character goes. Shared by the caret on screen and the writer. */
export function layoutEdit(text: PageText, line: TextLine, e: TextEdit, fonts: EditFonts): LineLayout {
  const substituted = new Set<string>()
  const missing = new Set<string>()
  const placed: Placed[] = []
  const para = e.flow && isParagraph(line) ? line : null
  /** Usual width of a space in this line, in em. */
  const gap = para ? para.space : usualSpace(line)

  const known = new Map<string, Found>()
  const find = (ch: string, st: EditStyle): Found => {
    const key = `${ch}${st.font}`
    let f = known.get(key)
    if (!f) known.set(key, (f = search(ch, st)))
    return f
  }
  const search = (ch: string, st: EditStyle): Found => {
    const own = text.fonts.find((f) => f.id === st.font)
    if (own) {
      const from = own.encode(ch) ?? (ch === '-' ? own.encode(SOFT_HYPHEN) : null)
      if (from) return { font: own, code: from, gid: 0, w: from.w }
      // Programs often store one typeface as several fonts, each with part of the characters.
      for (const f of text.fonts) {
        if (f === own) continue
        const code = f.encode(ch)
        if (code && isPart(own, f, fonts)) return { font: f, code, gid: 0, w: code.w }
      }
      if (ch === ' ') return { font: null, code: null, gid: 0, w: 0.28 }
      const found = fonts.installed?.(own.name)
      const same = found && isSame(own, found) ? found : null
      const gid = same?.glyph(ch.codePointAt(0)!)
      if (same && gid) return { font: same, code: null, gid, w: same.advance(gid) / 1000 }
    }
    const similar = (family: FontFamily) => fonts.chain(family, isBold(own!, fonts.chain(family, false)[0], fonts.chain(family, true)[0]))
    const chain = own ? similar(own.serif ? 'serif' : 'sans') : bundled(st.font, fonts)
    for (const f of chain) {
      const gid = f.glyph(ch.codePointAt(0)!)
      if (!gid) continue
      if (own) substituted.add(ch)
      return { font: f, code: null, gid, w: f.advance(gid) / 1000 }
    }
    missing.add(ch)
    return { font: null, code: null, gid: 0, w: 0.5 }
  }

  let x = 0
  e.chars.forEach((c, i) => {
    const st = e.styles[c.s]
    const base = line.styles[st.from]
    const orig = c.g === undefined ? null : line.chars[c.g]
    const os = orig && line.styles[orig.style]
    let adv: number
    let glyph: Pick<Placed, 'font' | 'code' | 'gid'>
    if (c.c === '\n') {
      glyph = { font: null, code: null, gid: 0 }
      adv = 0
    } else if (orig && os && (st.font === os.font.id || !orig.glyph)) {
      glyph = orig.glyph ? { font: os.font, code: orig.glyph.code, gid: 0 } : { font: null, code: null, gid: 0 }
      const n = e.chars[i + 1]
      const follows = n && n.g === c.g! + 1 ? line.chars[n.g] : null
      // Untouched neighbours keep the exact distance they had, kerning included.
      let own = follows ? follows.at - orig.at : orig.adv
      if (para && (para.rows.some((r) => r.to === c.g! + 1) || para.spread)) own = orig.adv
      if (para?.anchor === 'justify' && orig.ch === ' ') own = (para.space + os.tracking) * os.size
      adv = (own / os.size + (st.tracking - os.tracking)) * st.size
      // A line break of the original becomes a real space, for searching and later edits.
      if (para && !orig.glyph) {
        const { font, code, gid } = find(' ', st)
        glyph = { font, code, gid }
      }
    } else {
      const f = find(c.c === SOFT_HYPHEN ? '-' : c.c, st)
      glyph = f
      const w = c.c === ' ' && gap !== null && (!f.font || st.font === base.font.id) ? gap - (para ? 0 : st.tracking) : f.w * base.hscale
      adv = (w + st.tracking) * st.size
    }
    placed.push({ i, x, y: 0, adv, style: c.s, ch: c.c, ...glyph })
    x += adv
  })
  const lists = { substituted: [...substituted], missing: [...missing] }
  if (para) {
    const rows = setRows(para, e, placed)
    const start = Math.min(...rows.map((r) => r.x))
    return { placed, rows, start, width: Math.max(...rows.map((r) => r.x + r.width)) - start, ...lists }
  }
  const lastPlaced = placed[placed.length - 1]
  const width = lastPlaced ? x - e.styles[lastPlaced.style].tracking * e.styles[lastPlaced.style].size : 0
  const lastChar = line.chars[line.chars.length - 1]
  const lastStyle = line.styles[lastChar.style]
  const before = lastChar.at + lastChar.adv - lastStyle.tracking * lastStyle.size
  const start = e.anchor === 'left' ? 0 : (before - width) * (e.anchor === 'right' ? 1 : 0.5)
  for (const p of placed) p.x += start
  return { placed, rows: [{ from: 0, to: placed.length, x: start, y: 0, width }], start, width, ...lists }
}

function usualSpace(line: TextLine) {
  const w = line.chars.flatMap((c, i) => (c.ch === ' ' && line.chars[i + 1] ? [(line.chars[i + 1].at - c.at) / line.styles[c.style].size] : [])).sort((a, b) => a - b)
  return w.length ? w[w.length >> 1] : null
}

const NO_START = /[)\]}〉》」』】〕’”,.!?:;%、。，．！？：；）…·ー々]/
const NO_END = /[([{〈《「『【〔‘“（$₩]/

/** Whether a line may end between two characters. */
function canBreak(p: Paragraph, a: string, b: string) {
  if (a === ' ' || a === SOFT_HYPHEN) return true
  if (b === ' ' || NO_START.test(b) || NO_END.test(a)) return false
  if (IDEOGRAPH.test(a) || IDEOGRAPH.test(b)) return true
  return p.breakAll && (isHangul(a) || isHangul(b))
}

/** Left and right edge of the column. The side that the text is set against stays where it is. */
export function columnOf(p: Paragraph, e: TextEdit): [number, number] {
  const { width } = e.flow!
  const left = e.anchor === 'right' ? p.right - width : e.anchor === 'center' ? (p.left + p.right - width) / 2 : p.left
  return [left, left + width]
}

/**
 * Sets the characters in lines. Lines that nothing changed in, or right after, stay exactly as they
 * are; from the change on, words move along until the original line breaks fit again.
 */
function setRows(p: Paragraph, e: TextEdit, placed: Placed[]): RowLayout[] {
  const { chars } = e
  const n = chars.length
  const base = startEdit(p)
  const untouched = (i: number, g: number) => chars[i]?.g === g && sameStyle(e.styles[chars[i].s], base.styles[p.chars[g].style])
  const column = sameColumn(p, e)
  const lead = sameLeading(p, e)
  const { leading } = e.flow!
  const sizeOf = (i: number) => e.styles[chars[i].s].size
  const [left, right] = columnOf(p, e)
  const indent = e.anchor === 'left' || e.anchor === 'justify' ? p.rows[0].x - p.left : 0

  /** The original line that starts here and can stay as it is. */
  const original = (i: number, first: boolean) => {
    if (!column || !chars[i] || chars[i].g === undefined) return -1
    const r = p.rows.findIndex((x) => x.from === chars[i].g)
    if (r < 0 || (r === 0) !== first) return -1
    const { from, to } = p.rows[r]
    for (let g = from; g < to; g++) if (!untouched(i + g - from, g)) return -1
    const j = i + to - from
    if (r === p.rows.length - 1) return j === n || chars[j].c === '\n' ? r : -1
    if (j >= n || chars[j].c === '\n') return p.anchor === 'justify' ? -1 : r
    // Another word at the start of the next line might fit into this one.
    for (let g = to; g < p.rows[r + 1].to && p.chars[g].ch !== ' '; g++) if (!untouched(i + g - from, g)) return -1
    return r
  }

  const rows: RowLayout[] = []
  let i = 0
  let fresh = true
  do {
    const k = rows.length
    const r = original(i, k === 0)
    let to: number
    let x: number
    let w: number
    if (r >= 0) {
      const row = p.rows[r]
      to = i + row.to - row.from
      ;[x, w] = [row.x, row.end - row.x]
      for (let j = i; j < to; j++) {
        const c = p.chars[row.from + j - i]
        placed[j].x = c.at
        placed[j].adv = (j + 1 < to ? p.chars[row.from + j - i + 1].at : c.at + c.adv) - c.at
      }
    } else {
      const from = left + (k === 0 ? indent : fresh ? Math.max(0, indent) : 0)
      const room = right - from + p.size * 0.03
      to = i
      let at = 0
      let end = -1
      /** What the spaces so far can give away. */
      let give = 0
      for (let j = i; ; j++) {
        if (j >= n) {
          end = n
          break
        }
        if (chars[j].c === '\n') {
          end = j + 1
          break
        }
        const { adv } = placed[j]
        const st = e.styles[chars[j].s]
        const soft = chars[j].c === SOFT_HYPHEN
        const ink = adv - st.tracking * st.size
        if (chars[j].c !== ' ' && at + ink - give > room && j > i) {
          if (soft) continue
          break
        }
        if (!soft) at += adv
        if (chars[j].c === ' ' && e.anchor === 'justify') give += adv * (1 - p.tight)
        if (j + 1 < n && canBreak(p, chars[j].c, chars[j + 1].c)) to = j + 1
      }
      if (end >= 0) to = end
      else if (to === i) {
        // A single word wider than the column.
        at = 0
        for (to = i; to < n && (to === i || at + placed[to].adv <= room); to++) at += placed[to].adv
      }
      // Hyphens at a line end that is none any more.
      for (let j = i; j < to; j++) if (chars[j].c === SOFT_HYPHEN && (j < to - 1 || end >= 0)) Object.assign(placed[j], { font: null, code: null, adv: 0 })
      let stop = to
      while (stop > i && /[ \n]/.test(chars[stop - 1].c)) stop--
      at = 0
      for (let j = i; j < to; j++) {
        placed[j].x = at
        at += placed[j].adv
      }
      const z = placed[stop - 1]
      const zs = z && e.styles[z.style]
      w = stop > i ? z.x + z.adv - zs.tracking * zs.size : 0
      if (e.anchor === 'justify' && end < 0) {
        const open: number[] = []
        for (let j = i; j < stop - 1; j++) if (chars[j].c === ' ' && placed[j].x > 0) open.push(j)
        if (!open.length || p.spread) {
          open.length = 0
          for (let j = i; j < stop - 1; j++) open.push(j)
        }
        const more = (right - from - w) / open.length
        if (open.length) {
          let shift = 0
          for (let j = i; j < to; j++) {
            placed[j].x += shift
            if (!open.includes(j)) continue
            placed[j].adv += more
            shift += more
          }
          w = right - from
        }
      }
      x = e.anchor === 'right' ? right - w : e.anchor === 'center' ? (left + right - w) / 2 : from
      for (let j = i; j < to; j++) placed[j].x += x
    }
    // Lines move apart as their letters grow.
    let [now, was] = [0, 0]
    for (let j = i; j < to; j++) [now, was] = [Math.max(now, sizeOf(j)), Math.max(was, p.styles[e.styles[chars[j].s].from].size)]
    const step = lead && p.rows[k] && k ? p.rows[k].y - p.rows[k - 1].y : leading
    const scale = was ? now / was : 1
    const y = k ? rows[k - 1].y + step * (Math.abs(scale - 1) < 0.002 ? 1 : scale) : 0
    for (let j = i; j < to; j++) placed[j].y = y
    rows.push({ from: i, to, x, y, width: w, ...(r === k && Math.abs(y - p.rows[k].y) < 0.005 ? { kept: r } : {}) })
    fresh = to > i && chars[to - 1].c === '\n'
    i = to
  } while (i < n || fresh)
  return rows
}

/** Lines that would come to stand on other text of the page, or outside of it. */
export function collides(text: PageText, line: TextLine, e: TextEdit, layout: LineLayout, own: string[], moved: (id: string) => [number, number], part?: (y: number, id?: string) => number) {
  const box = (x: number, y: number, w: number, size: number): [number, number, number, number] => [x, y - size * 0.85, x + w, y + size * 0.1]
  const others = text.lines.filter((l) => !own.includes(l.id) && l.dir[0] * line.dir[0] + l.dir[1] * line.dir[1] > 0.9998).map((l): [number, number, number, number, number] => {
    const [a, b] = [moved(l.id), moved(line.id)]
    const [dx, dy] = [l.x + a[0] - line.x - b[0], l.y + a[1] - line.y - b[1]]
    return [...box(dx * line.dir[0] + dy * line.dir[1], -(dx * line.up[0] + dy * line.up[1]), l.width, l.size), part?.(l.y + a[1], l.id) ?? 0]
  })
  return layout.rows.some((r) => {
    if (r.kept !== undefined || r.width <= 0) return false
    const size = Math.max(...e.chars.slice(r.from, r.to).map((c) => e.styles[c.s].size))
    const b = box(r.x, r.y, r.width, size)
    const [sx, sy] = moved(line.id)
    const [px, py] = [sx + line.x + line.dir[0] * (r.x + r.width) - line.up[0] * r.y, sy + line.y + line.dir[1] * (r.x + r.width) - line.up[1] * r.y]
    // What runs over to another page is fine there, and in nobody's way here.
    const mine = part?.(py) ?? 0
    return px < 0 || py < 0 || px > text.crop.w || (py > text.crop.h && !mine) || others.some((o) => o[4] === mine && b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3])
  })
}

/** True when part of the text leaves the area, such as a table cell, outside which the file shows nothing. */
export function cutOff(line: TextLine, layout: LineLayout) {
  const clip = line.chars.find((c) => c.glyph)?.glyph?.show.state.clip
  if (!clip) return false
  const outside = (x: number, y: number) => {
    const [px, py] = [line.x + line.dir[0] * x - line.up[0] * y, line.y + line.dir[1] * x - line.up[1] * y]
    return px < clip[0] - 1 || py < clip[1] - 1 || px > clip[2] + 1 || py > clip[3] + 1
  }
  return layout.rows.some((r) => r.width > 0 && r.kept === undefined && (outside(r.x, r.y) || outside(r.x + r.width, r.y)))
}
