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
export interface TextEdit {
  line: string
  styles: EditStyle[]
  chars: EditChar[]
  /** The edge that stays put when the length changes. */
  anchor: 'left' | 'center' | 'right'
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
})

export const editText = (e: TextEdit) => e.chars.map((c) => c.c).join('')

const sameStyle = (a: EditStyle, b: EditStyle) =>
  a.from === b.from && a.font === b.font && Math.abs(a.size - b.size) < 0.005 && a.color === b.color && a.bold === b.bold && a.italic === b.italic && Math.abs(a.tracking - b.tracking) < 0.0005

/** True when nothing differs from the file, so there is nothing to write. */
export function isUnchanged(line: TextLine, e: TextEdit) {
  const base = startEdit(line)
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

const cleanInput = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u200b-\u200d\ufeff]/g, '')

/** Applies what was typed: everything outside the changed part keeps its original glyphs. */
export function retype(e: TextEdit, value: string): TextEdit {
  value = cleanInput(value)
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
  adv: number
  style: number
  /** null for a gap without a glyph. */
  font: PdfFont | Ttf | null
  code: Code | null
  gid: number
  ch: string
}
export interface LineLayout {
  placed: Placed[]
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

/** The bundled weight closest to the amount of ink in the file's own letters. */
function isBold(own: PdfFont, regular: Ttf, bold: Ttf) {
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

/** Where every character goes. Shared by the caret on screen and the writer. */
export function layoutEdit(text: PageText, line: TextLine, e: TextEdit, fonts: EditFonts): LineLayout {
  const substituted = new Set<string>()
  const missing = new Set<string>()
  const placed: Placed[] = []
  const spaces = line.chars.filter((c, i) => c.ch === ' ' && line.chars[i + 1]).map((c, _, all) => ({ c, all }))
  /** Usual width of a space in this line, in em. */
  const gap = (() => {
    const w = spaces.map(({ c }) => (line.chars[line.chars.indexOf(c) + 1].at - c.at) / line.styles[c.style].size).sort((a, b) => a - b)
    return w.length ? w[w.length >> 1] : null
  })()

  const find = (ch: string, st: EditStyle): Pick<Placed, 'font' | 'code' | 'gid'> & { w: number } => {
    const own = text.fonts.find((f) => f.id === st.font)
    if (own) {
      const from = own.encode(ch)
      if (from) return { font: own, code: from, gid: 0, w: from.w }
      // Programs often store one typeface as several fonts, each with part of the characters.
      for (const f of text.fonts) {
        if (f === own || f.name !== own.name) continue
        const code = f.encode(ch)
        if (code) return { font: f, code, gid: 0, w: code.w }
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
    if (orig && os && (st.font === os.font.id || !orig.glyph)) {
      glyph = orig.glyph ? { font: os.font, code: orig.glyph.code, gid: 0 } : { font: null, code: null, gid: 0 }
      const n = e.chars[i + 1]
      const follows = n && n.g === c.g! + 1 ? line.chars[n.g] : null
      // Untouched neighbours keep the exact distance they had, kerning included.
      adv = ((follows ? follows.at - orig.at : orig.adv) / os.size + (st.tracking - os.tracking)) * st.size
    } else {
      const f = find(c.c, st)
      glyph = f
      const w = c.c === ' ' && gap !== null && (!f.font || st.font === base.font.id) ? gap - st.tracking : f.w * base.hscale
      adv = (w + st.tracking) * st.size
    }
    placed.push({ i, x, adv, style: c.s, ch: c.c, ...glyph })
    x += adv
  })
  const lastPlaced = placed[placed.length - 1]
  const width = lastPlaced ? x - e.styles[lastPlaced.style].tracking * e.styles[lastPlaced.style].size : 0
  const lastChar = line.chars[line.chars.length - 1]
  const lastStyle = line.styles[lastChar.style]
  const before = lastChar.at + lastChar.adv - lastStyle.tracking * lastStyle.size
  const start = e.anchor === 'left' ? 0 : (before - width) * (e.anchor === 'right' ? 1 : 0.5)
  for (const p of placed) p.x += start
  return { placed, start, width, substituted: [...substituted], missing: [...missing] }
}
