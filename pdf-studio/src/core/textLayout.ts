import type { Ttf } from './ttf'

export const LINE_HEIGHT = 1.4

/** A piece of one line set in a single font. x and baseline are relative to the text box. */
export interface Run {
  font: Ttf
  text: string
  glyphs: number[]
  x: number
  baseline: number
}
export interface Layout {
  runs: Run[]
  height: number
  /** Characters none of the fonts can draw. */
  missing: string[]
}

const CJK = /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/
const NO_BREAK_BEFORE = /[.,!?:;)\]}%’”'"、。」』】〉》·…~]/

interface Glyph {
  ch: string
  font: Ttf
  gid: number
  width: number
}

export const cleanText = (s: string) =>
  s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0009\u000b-\u001f\u200b-\u200d\ufe0f\ufeff]/g, '')

/**
 * Lays text out in a box. Used for both the screen and the PDF, so lines break in the same places.
 * Each character uses the first font that has it.
 */
export function layoutText(text: string, size: number, width: number, align: 'left' | 'center' | 'right', fonts: Ttf[]): Layout {
  const missing = new Set<string>()
  const lines: Glyph[][] = []
  for (const para of cleanText(text).split('\n')) {
    const glyphs = [...para].map((ch): Glyph => {
      const cp = ch.codePointAt(0)!
      const font = fonts.find((f) => f.glyph(cp)) ?? fonts[0]
      const gid = font.glyph(cp)
      if (!gid) missing.add(ch)
      return { ch, font, gid, width: (font.advance(gid) * size) / 1000 }
    })
    lines.push(...wrap(glyphs, width))
  }
  const lh = size * LINE_HEIGHT
  const main = fonts[0]
  const asc = (main.ascent / main.unitsPerEm) * size
  const desc = (-main.descent / main.unitsPerEm) * size
  const runs: Run[] = []
  lines.forEach((line, i) => {
    let end = line.length
    while (end && line[end - 1].ch === ' ') end--
    const used = line.slice(0, end).reduce((s, g) => s + g.width, 0)
    let x = align === 'left' ? 0 : align === 'right' ? width - used : (width - used) / 2
    const baseline = i * lh + (lh - asc - desc) / 2 + asc
    let run: Run | null = null
    // One space stays at the end, so that the words can be told apart when the text is edited or copied later.
    for (const g of line.slice(0, end && end + 1)) {
      if (!run || run.font !== g.font) runs.push((run = { font: g.font, text: '', glyphs: [], x, baseline }))
      run.text += g.ch
      run.glyphs.push(g.gid)
      x += g.width
    }
  })
  return { runs, height: lines.length * lh, missing: [...missing] }
}

/** Breaks a paragraph into lines no wider than `width`. */
export function wrap<G extends { ch: string; width: number }>(glyphs: G[], width: number): G[][] {
  const lines: G[][] = []
  let start = 0
  let breakAt = -1
  let used = 0
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i]
    const prev = glyphs[i - 1]
    if (i > start && g.ch !== ' ' && (prev.ch === ' ' || ((CJK.test(g.ch) || CJK.test(prev.ch)) && !NO_BREAK_BEFORE.test(g.ch)))) breakAt = i
    used += g.width
    // Trailing spaces may hang past the edge.
    if (used > width + 0.01 && g.ch !== ' ' && i > start) {
      const cut = breakAt > start ? breakAt : i
      lines.push(glyphs.slice(start, cut))
      start = cut
      breakAt = -1
      used = glyphs.slice(start, i + 1).reduce((s, x) => s + x.width, 0)
    }
  }
  lines.push(glyphs.slice(start))
  return lines
}
