import { PDFContext, PDFHexString, PDFName, PDFRef } from 'pdf-lib'
import type { Ttf } from './ttf'

/** The harfbuzz-subset.wasm functions used here. */
interface Hb {
  memory: WebAssembly.Memory
  _initialize(): void
  malloc(n: number): number
  free(p: number): void
  hb_blob_create(data: number, len: number, mode: number, user: number, destroy: number): number
  hb_blob_destroy(b: number): void
  hb_blob_get_data(b: number, len: number): number
  hb_blob_get_length(b: number): number
  hb_face_create(b: number, i: number): number
  hb_face_destroy(f: number): void
  hb_face_reference_blob(f: number): number
  hb_set_add(s: number, v: number): void
  hb_subset_input_create_or_fail(): number
  hb_subset_input_destroy(i: number): void
  hb_subset_input_glyph_set(i: number): number
  hb_subset_input_set(i: number, kind: number): number
  hb_subset_input_set_flags(i: number, flags: number): void
  hb_subset_or_fail(f: number, i: number): number
}

const NO_HINTING = 0x1
const RETAIN_GIDS = 0x2
const NOTDEF_OUTLINE = 0x40
const NO_LAYOUT_CLOSURE = 0x200
const SETS_DROP_TABLE_TAG = 3
const tag = (s: string) => [...s].reduce((n, c) => (n << 8) | c.charCodeAt(0), 0) >>> 0

export type Subsetter = (font: Uint8Array, glyphs: Iterable<number>, index?: number) => Uint8Array

/** Subsets with HarfBuzz. (pdf-lib's own subsetter silently drops Hangul outlines.) */
export async function createSubsetter(wasm: BufferSource): Promise<Subsetter> {
  const { instance } = await WebAssembly.instantiate(wasm, {})
  const hb = instance.exports as unknown as Hb
  hb._initialize?.()
  return (font, glyphs, index = 0) => {
    const data = hb.malloc(font.length)
    new Uint8Array(hb.memory.buffer).set(font, data)
    const blob = hb.hb_blob_create(data, font.length, 1, 0, 0)
    const face = hb.hb_face_create(blob, index)
    hb.hb_blob_destroy(blob)
    const input = hb.hb_subset_input_create_or_fail()
    // Keeping glyph numbers lets the PDF use them directly as CIDs.
    hb.hb_subset_input_set_flags(input, NO_HINTING | RETAIN_GIDS | NOTDEF_OUTLINE | NO_LAYOUT_CLOSURE)
    const set = hb.hb_subset_input_glyph_set(input)
    for (const g of glyphs) hb.hb_set_add(set, g)
    const drop = hb.hb_subset_input_set(input, SETS_DROP_TABLE_TAG)
    for (const t of ['GSUB', 'GPOS', 'GDEF', 'vhea', 'vmtx']) hb.hb_set_add(drop, tag(t))
    const subset = hb.hb_subset_or_fail(face, input)
    hb.hb_subset_input_destroy(input)
    hb.hb_face_destroy(face)
    if (!subset) {
      hb.free(data)
      throw new Error('Font subsetting failed')
    }
    const out = hb.hb_face_reference_blob(subset)
    const start = hb.hb_blob_get_data(out, 0)
    const bytes = new Uint8Array(hb.memory.buffer).slice(start, start + hb.hb_blob_get_length(out))
    hb.hb_blob_destroy(out)
    hb.hb_face_destroy(subset)
    hb.free(data)
    return bytes
  }
}

const hex4 = (n: number) => n.toString(16).padStart(4, '0')
export const glyphHex = (glyphs: number[]) => `<${glyphs.map(hex4).join('')}>`

/** Writes a Type0 font containing only `used` (glyph → character) and returns its reference. */
export function embedFont(ctx: PDFContext, font: Ttf, used: Map<number, string>, subset: Subsetter): PDFRef {
  const gids = [...used.keys()].sort((a, b) => a - b)
  const file = subset(font.bytes, gids, font.index)
  // Six-letter prefix marks a subset; derive it from the content so different subsets differ.
  let h = 7
  for (const g of gids) h = (h * 31 + g) >>> 0
  const prefix = Array.from({ length: 6 }, () => {
    const c = String.fromCharCode(65 + (h % 26))
    h = Math.floor(h / 26) + 17
    return c
  }).join('')
  const name = `${prefix}+${font.name}`
  const em = (n: number) => Math.round((n * 1000) / font.unitsPerEm)
  const descriptor = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: name,
      Flags: 4,
      FontBBox: font.bbox.map(em),
      ItalicAngle: 0,
      Ascent: em(font.ascent),
      Descent: em(font.descent),
      CapHeight: 700,
      StemV: font.name.includes('Bold') ? 140 : 80,
      FontFile2: ctx.register(ctx.flateStream(file, { Length1: file.length })),
    }),
  )
  const cid = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: name,
      CIDSystemInfo: { Registry: PDFHexString.of('41646f6265'), Ordering: PDFHexString.of('4964656e74697479'), Supplement: 0 },
      FontDescriptor: descriptor,
      DW: 1000,
      W: gids.flatMap((g) => [g, [font.advance(g)]]) as never,
      CIDToGIDMap: 'Identity',
    }),
  )
  const utf16 = (s: string) => Array.from({ length: s.length }, (_, i) => hex4(s.charCodeAt(i))).join('')
  const chunks: string[] = []
  const pairs = gids.filter((g) => g).map((g) => `<${hex4(g)}> <${utf16(used.get(g)!)}>`)
  for (let i = 0; i < pairs.length; i += 100) {
    const c = pairs.slice(i, i + 100)
    chunks.push(`${c.length} beginbfchar\n${c.join('\n')}\nendbfchar`)
  }
  const cmap = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <ffff>
endcodespacerange
${chunks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`
  return ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: name,
      Encoding: PDFName.of('Identity-H'),
      DescendantFonts: [cid],
      ToUnicode: ctx.register(ctx.flateStream(cmap)),
    }),
  )
}
