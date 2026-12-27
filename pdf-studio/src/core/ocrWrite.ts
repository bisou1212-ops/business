import { type PDFContext, PDFName, type PDFRef, PDFString } from 'pdf-lib'
import type { Ocr } from './ocr'

/** Tesseract's glyphless font (Apache-2.0): one empty glyph that stands for every character. */
const GLYPHLESS =
  'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA='

const f = (n: number) => String(+n.toFixed(3))
const WIDTH = 0.5

/** Codes are UTF-16, so the font needs no list of characters and stays the same size for any text. */
export function hiddenFont(ctx: PDFContext): PDFRef {
  const file = Uint8Array.from(atob(GLYPHLESS), (c) => c.charCodeAt(0))
  const name = 'GlyphLessFont'
  // Every code shows glyph 1.
  const map = new Uint8Array(65536 * 2).map((_, i) => i & 1)
  const descriptor = ctx.register(ctx.obj({
    Type: 'FontDescriptor', FontName: name, Flags: 5, FontBBox: [0, -120, WIDTH * 1000, 880], ItalicAngle: 0, Ascent: 880, Descent: -120, CapHeight: 880, StemV: 80,
    FontFile2: ctx.register(ctx.flateStream(file, { Length1: file.length })),
  }))
  const cid = ctx.register(ctx.obj({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: name, CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: WIDTH * 1000, FontDescriptor: descriptor, CIDToGIDMap: ctx.register(ctx.flateStream(map)),
  }))
  const font = ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H', DescendantFonts: [cid] })
  // Ranges may not cross a change of the first byte.
  const rows = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).map((h) => `<${h}00> <${h}ff> <${h}00>`)
  const blocks = [0, 100, 200].map((i) => rows.slice(i, i + 100)).map((r) => `${r.length} beginbfrange\n${r.join('\n')}\nendbfrange`)
  font.set(PDFName.of('ToUnicode'), ctx.register(ctx.flateStream(
    `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`,
  )))
  return ctx.register(font)
}

const hex = (s: string) => `<${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`

/** Each word is stretched to the width it has in the picture, so that selections and matches fit. */
export function hiddenText(ocr: Ocr, font: string): string {
  const out = ['BT', '3 Tr']
  for (const l of ocr.lines) {
    const [c, s] = [Math.cos(l.angle), Math.sin(l.angle)]
    out.push(`/${font} ${f(l.size)} Tf`)
    const put = (text: string, x: number, w: number) => {
      if (w <= 0) return
      out.push(`${f((100 * w) / (text.length * WIDTH * l.size))} Tz`, `${f(c)} ${f(s)} ${f(s)} ${f(-c)} ${f(l.x + x * c)} ${f(l.y + x * s)} Tm`, `${hex(text)} Tj`)
    }
    l.words.forEach((w, i) => {
      put(w.text, w.x, w.w)
      const next = l.words[i + 1]
      if (w.gap && next) put(' ', w.x + w.w, Math.max(0.1, next.x - w.x - w.w))
    })
  }
  return [...out, 'ET'].join('\n')
}
