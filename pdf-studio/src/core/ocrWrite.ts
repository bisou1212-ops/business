import { decodePDFRawStream, PDFArray, type PDFContext, PDFDict, PDFName, type PDFPageLeaf, PDFRawStream, type PDFRef, PDFStream, PDFString } from 'pdf-lib'
import { apply, frameToPdf, invert, type Matrix, mul } from './geometry'
import { meanConf, type Ocr, type OcrLine } from './ocr'
import { visibleBox } from './pageTree'
import type { Rot } from './types'

/** Tesseract's glyphless font (Apache-2.0): one empty glyph that stands for every character. */
const GLYPHLESS =
  'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA='

const f = (n: number) => String(+n.toFixed(3))
const d = (n: number) => String(+n.toFixed(6))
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
    if (!l.words.length) continue
    // Programs break slanted lines into pieces. On a slightly tilted scan the words stay level and go up or down in steps.
    const level = Math.round(l.angle / (Math.PI / 2)) * (Math.PI / 2)
    const tilt = l.angle - level
    const snap = tilt !== 0 && Math.abs(tilt) < 0.12
    const [c, s] = [Math.cos(l.angle), Math.sin(l.angle)]
    const [wc, ws] = snap ? [Math.cos(level), Math.sin(level)] : [c, s]
    if (snap) out.push(`%at ${f(l.x)} ${f(l.y)} ${d(l.angle)}`)
    // A comment for the time the file is opened here again.
    if (l.words.some((w) => w.conf !== undefined)) out.push(`%conf ${l.words.map((w) => w.conf ?? 100).join(' ')}`)
    out.push(`/${font} ${f(l.size)} Tf`)
    const put = (text: string, x: number, w: number) => {
      if (w <= 0) return
      // Right in the middle of the word.
      const drop = snap ? (w / 2) * Math.sin(tilt) : 0
      out.push(`${f((100 * w) / (text.length * WIDTH * l.size))} Tz`, `${d(wc)} ${d(ws)} ${d(ws)} ${d(-wc)} ${f(l.x + x * c - ws * drop)} ${f(l.y + x * s + wc * drop)} Tm`, `${hex(text)} Tj`)
    }
    l.words.forEach((w, i) => {
      put(w.text, w.x, w.w)
      const next = l.words[i + 1]
      if (w.gap && next) put(' ', w.x + w.w, Math.max(0.1, next.x - w.x - w.w))
    })
  }
  return [...out, 'ET'].join('\n')
}

// ---------------------------------------------------------------- reading it back

const N = (s: string) => PDFName.of(s)
const raw = (s: unknown) => (s instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(s).decode()) : s instanceof PDFStream ? new TextDecoder('latin1').decode(s.getContents()) : '')
const HEAD = /^((?:-?[\d.]+ ){6})cm\nBT\n3 Tr\n/

/** Whether a file may hold text written here. Saves loading every file a second time. */
export function mayHaveHidden(file: Uint8Array): boolean {
  const text = new TextDecoder('latin1')
  const step = 1 << 22
  for (let i = 0; i < file.length; i += step) if (/\/Font\s*<<\s*\/T \d+ 0 R\s*>>/.test(text.decode(file.subarray(i, i + step + 200)))) return true
  return false
}

function hiddenForms(leaf: PDFPageLeaf): { name: PDFName; body: string }[] {
  const res = leaf.lookup(N('Resources'))
  const forms = res instanceof PDFDict ? res.lookup(N('XObject')) : null
  if (!(forms instanceof PDFDict)) return []
  return forms.keys().flatMap((name) => {
    if (!name.decodeText().startsWith('PdfStudio')) return []
    const form = forms.lookup(name)
    if (!(form instanceof PDFStream)) return []
    const own = form.dict.lookup(N('Resources'))
    const font = own instanceof PDFDict ? own.lookup(N('Font')) : null
    if (!(font instanceof PDFDict) || !font.has(N('T'))) return []
    try {
      const body = raw(form)
      return HEAD.test(body) ? [{ name, body }] : []
    } catch {
      return []
    }
  })
}

/** Recognised text that was saved with a page, or null if there is none or the page has been changed elsewhere since. */
export function readHidden(leaf: PDFPageLeaf): Ocr | null {
  const [form, more] = hiddenForms(leaf)
  if (!form || more) return null
  const matrix = HEAD.exec(form.body)![1].trim().split(' ').map(Number)
  const crop = visibleBox(leaf)
  const frame = ([0, 90, 180, 270] as Rot[]).find((r) => frameToPdf(r, crop).slice(0, 4).every((v, i) => Math.abs(v - matrix[i]) < 0.02))
  if (frame === undefined || matrix.length !== 6) return null
  // The page may have been cropped since.
  const [dx, dy] = apply(mul(invert(frameToPdf(frame, crop)), matrix as Matrix), [0, 0])
  const lines: OcrLine[] = []
  let [line, conf, size, tz]: [OcrLine | null, number[], number, number] = [null, [], 0, 100]
  let next: number[] = []
  let place: number[] | null = null
  let at = [1, 0, 0, 0]
  for (const row of form.body.split('\n').slice(3)) {
    const p = row.split(' ')
    if (p[0] === '%at') place = p.slice(1).map(Number)
    else if (p[0] === '%conf') next = p.slice(1).map(Number)
    else if (p[2] === 'Tf') {
      ;[size, line] = [Number(p[1]), null]
      ;[conf, next] = [next, []]
    } else if (p[1] === 'Tz') tz = Number(p[0])
    else if (p[6] === 'Tm') at = [p[0], p[1], p[4], p[5]].map(Number)
    else if (p[1] === 'Tj') {
      const text = (p[0].match(/[\da-f]{4}/g) ?? []).map((h) => String.fromCharCode(parseInt(h, 16))).join('')
      if (!line) {
        line = place ? { x: place[0], y: place[1], angle: place[2], size, words: [], conf: 100 } : { x: at[2], y: at[3], angle: Math.atan2(at[1], at[0]), size, words: [], conf: 100 }
        place = null
        lines.push(line)
      }
      const before = line.words.at(-1)
      if (text === ' ') {
        if (before) before.gap = true
      } else line.words.push({ text, x: ((at[2] - line.x) * at[0] + (at[3] - line.y) * at[1]) / Math.cos(line.angle - Math.atan2(at[1], at[0])), w: (tz / 100) * text.length * WIDTH * size, gap: false, ...(conf.length ? { conf: conf[line.words.length] ?? 100 } : {}) })
    } else if (row !== 'ET') return null
  }
  if (!lines.length || lines.some((l) => !l.words.length || ![l.x, l.y, l.angle, l.size, ...l.words.flatMap((w) => [w.x, w.w])].every(Number.isFinite))) return null
  for (const l of lines) l.conf = l.words.reduce((s, w) => s + (w.conf ?? 100) * w.text.length, 0) / l.words.reduce((s, w) => s + w.text.length, 0)
  if (Math.hypot(dx, dy) > 0.02) for (const l of lines) [l.x, l.y] = [l.x + dx, l.y + dy]
  return { frame, lines, conf: meanConf(lines), stored: true }
}

/** Takes such text off a page again. Pages that share its parts keep theirs. */
export function removeHidden(ctx: PDFContext, leaf: PDFPageLeaf) {
  // What cannot be read back would be lost for good.
  if (!readHidden(leaf)) return
  for (const { name } of hiddenForms(leaf)) {
    const res = (leaf.lookup(N('Resources')) as PDFDict).clone(ctx)
    const forms = (res.lookup(N('XObject')) as PDFDict).clone(ctx)
    res.set(N('XObject'), forms)
    leaf.set(N('Resources'), res)
    const contents = leaf.lookup(N('Contents'))
    const parts = contents instanceof PDFArray ? contents.asArray() : []
    const text = (i: number) => raw(ctx.lookup(parts[i])).trim().replace(/\s+/g, ' ')
    const call = parts.findIndex((_, i) => text(i) === `Q q /${name.decodeText()} Do Q`)
    if (call > 0 && text(0) === 'q') {
      forms.delete(name)
      leaf.set(N('Contents'), ctx.obj(parts.filter((_, i) => i !== 0 && i !== call)))
    } else forms.set(name, ctx.register(ctx.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] })))
  }
}
