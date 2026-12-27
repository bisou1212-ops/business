import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, type PDFObject, type PDFPageLeaf, type PDFRef, PDFRef as Ref, degrees, PDFStream } from 'pdf-lib'
import { apply, type Box, type Matrix } from '../geometry'
import { type EdgeLine, edgeLines } from '../marks'
import { type PageText, onPage, readPageText } from '../pageText'
import { type EditFonts, isBold, startEdit } from '../textEdit'
import { applyTextEdits } from '../textWrite'
import type { Rot } from '../types'
import { writeDocx } from './docx'
import { type PageLayout, paraText, readLayout } from './layout'
import type { Image } from './office'
import { levelRecognized, wrap } from './scan'
import { writePptx } from './pptx'
import { writeXlsx } from './xlsx'

export type OfficeKind = 'docx' | 'xlsx' | 'pptx'
export interface OfficeOptions {
  kind: OfficeKind
  /** All pages on one sheet. */
  joined: boolean
}
export interface OfficeInput extends OfficeOptions {
  /** What saving the pages would produce. */
  file: Uint8Array
  fonts: EditFonts
  /** Draws parts of pages of the given file, which has no text that is written separately. */
  open(file: Uint8Array): Promise<{ picture(page: number, box: Box): Promise<Image>; close(): void }>
  sheetName(page: number): string
  /** Called between steps with 0 to 1; throws to stop. */
  step(done: number): Promise<void>
}
export interface OfficeResult {
  bytes: Uint8Array
  /** Pages that hold nothing but a picture. */
  scans: number[]
  /** Tables found. */
  tables: number
  pictures: number
}

const N = (s: string) => PDFName.of(s)

export async function toOffice({ file, kind, joined, fonts, open, sheetName, step }: OfficeInput): Promise<OfficeResult> {
  const doc = await PDFDocument.load(file, { updateMetadata: false })
  const leaves = doc.getPages().map((p) => p.node)
  const texts: { text: PageText; scanned: boolean }[] = []
  for (const [i, leaf] of leaves.entries()) {
    await step((i / leaves.length) * 0.3)
    fixAnnotations(doc, leaf)
    if (kind !== 'pptx') levelRecognized(doc, leaf)
    const text = onPage(readPageText(doc.context, leaf))
    // Weights of a family may share a name that says nothing about them.
    for (const f of text.fonts) {
      const family = f.serif ? 'serif' : 'sans'
      f.bold ||= isBold(f, fonts.chain(family, false)[0], fonts.chain(family, true)[0])
    }
    // Recognised text lies invisibly over a scan.
    const visible = text.lines.reduce((n, l) => n + l.chars.length, 0)
    let under = onPage(readPageText(doc.context, leaf, true))
    const scanned = under.lines.reduce((n, l) => n + l.chars.length, 0) > visible * 2
    // A scan that lies askew: with level lines, rows and columns can be told.
    if (scanned && kind !== 'pptx' && straighten(doc, leaf, under)) under = onPage(readPageText(doc.context, leaf, true))
    const upright = uprightRotation((scanned ? under : text).lines)
    if (upright !== null) doc.getPage(i).setRotation(degrees(upright))
    texts.push({ text: scanned ? { ...under, lines: [...under.lines, ...text.lines] } : text, scanned })
  }
  const { aside, numbers } = kind === 'pptx' ? { aside: null, numbers: [] } : repeated(texts.map((t) => t.text))
  const layouts: PageLayout[] = []
  for (const [i, { text, scanned }] of texts.entries()) {
    await step(0.3 + (i / leaves.length) * 0.3)
    layouts.push(readLayout(text, leaves[i].Rotate() ? ((((leaves[i].Rotate()!.asNumber() % 360) + 360) % 360) as Rot) : 0, { scanned, aside: aside?.[i] }))
  }
  const has = (l: PageLayout) => l.texts.length > 0
  const scans = layouts.flatMap((l, i) => (!has(l) && (l.floats.length || l.blocks.length) ? [i] : []))
  const count = (b: PageLayout['blocks']): number => b.reduce((n, x) => n + (x.kind === 'table' ? 1 : x.kind === 'columns' ? x.cols.reduce((m, c) => m + count(c.blocks), 0) : 0), 0)
  const result = { scans, tables: layouts.reduce((n, l) => n + count(l.blocks), 0), pictures: layouts.reduce((n, l) => n + l.floats.length + l.blocks.filter((b) => b.kind === 'picture').length, 0) }

  if (kind === 'xlsx') return { ...result, bytes: writeXlsx({ pages: layouts, joined, name: sheetName }) }

  // What is written as text must not be in the pictures as well.
  for (const [i, { text, scanned }] of texts.entries()) {
    const gone = text.lines.filter((l) => l.editable && layouts[i].taken.has(l.id) && !scanned)
    if (gone.length) applyTextEdits(doc.context, leaves[i], gone.map((l) => ({ ...startEdit(l), chars: [] })), fonts, () => { throw new Error('unused') })
  }
  await step(0.6)
  const drawn = await open(await doc.save({ updateFieldAppearances: false }))
  try {
    let at = 0
    const picture = async (page: number, box: Box) => {
      await step(0.6 + (at / leaves.length) * 0.4)
      return drawn.picture(page, box)
    }
    const progress = (page: number) => void (at = page)
    const bytes = kind === 'docx'
      ? await writeDocx({ pages: layouts.map((l, i) => ({ ...l, number: numbers[i] ?? null })), picture, progress })
      // A scan stays the picture it is.
      : await writePptx({ pages: layouts.map((l, i) => (texts[i].scanned ? { ...l, texts: [] } : l)), picture, progress })
    return { ...result, scans: kind === 'pptx' ? [...new Set([...scans, ...texts.flatMap((t, i) => (t.scanned ? [i] : []))])].sort((a, b) => a - b) : scans, bytes }
  } finally {
    drawn.close()
  }
}

/** How a page has to be turned for its text to stand upright, null when it reads several ways. */
function uprightRotation(lines: PageText['lines']): Rot | null {
  const count = new Map<Rot, number>()
  let all = 0
  for (const { dir, chars } of lines) {
    const rot = (((Math.round(-Math.atan2(dir[1], dir[0]) / (Math.PI / 2)) * 90) + 360) % 360) as Rot
    count.set(rot, (count.get(rot) ?? 0) + chars.length)
    all += chars.length
  }
  return [...count].find(([, n]) => n > all * 0.8)?.[0] ?? null
}

/** Turns the contents of a page so that its lines are level. False when they are already. */
function straighten({ context: ctx }: PDFDocument, leaf: PDFPageLeaf, { lines, crop }: PageText) {
  const quarter = Math.PI / 2
  const askew = lines.filter((l) => l.chars.length > 5).map((l) => { const a = Math.atan2(l.dir[1], l.dir[0]); return a - Math.round(a / quarter) * quarter }).sort((a, b) => a - b)
  const angle = askew[askew.length >> 1] ?? 0
  if (Math.abs(angle) < 0.003) return false
  const [cos, sin, x, y] = [Math.cos(angle), Math.sin(angle), crop.x + crop.w / 2, crop.y + crop.h / 2]
  wrap(ctx, leaf, `${[cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y].map((v) => v.toFixed(6)).join(' ')} cm`, '')
  return true
}

/** Headers and footers that are the same on every page, for which Word has a place of its own. */
function repeated(texts: PageText[]): { aside: Set<string>[] | null; numbers: (number | null)[] } {
  const none = { aside: null, numbers: [] }
  if (texts.length < 2 || texts.some((t) => Math.abs(t.crop.w - texts[0].crop.w) > 1 || Math.abs(t.crop.h - texts[0].crop.h) > 1)) return none
  const edges = texts.map((t) => edgeLines(t).filter((l) => l.outside))
  const same = (a: EdgeLine, b: EdgeLine) => a.foot === b.foot && Math.abs(a.y - b.y) < 3 && a.plain === b.plain
  const of = (from: number) => {
    const pages = edges.slice(from)
    if (pages.length < 2) return null
    // Found on all of them, and a number either stays or counts up with the pages.
    const steady = (l: EdgeLine) => {
      const twins = pages.map((p) => p.find((x) => same(x, l)))
      return twins.every((x, i) => x && (x.number === l.number || (l.bare && x.bare && x.number === l.number! + i)))
    }
    const lines = pages[0].filter(steady)
    const rows = (foot: boolean) => new Set(lines.filter((l) => l.foot === foot).map((l) => Math.round(l.y / 3))).size
    // More than that are pages that look alike.
    return lines.length && rows(true) <= 3 && rows(false) <= 3 ? lines : null
  }
  // The first page may go without.
  const all = of(0)
  const lines = all ?? of(1)
  if (!lines) return none
  const start = all ? 0 : 1
  const number = lines.find((l) => l.bare)?.number ?? null
  const aside = edges.map((p, i) => new Set(i < start ? [] : p.filter((x) => lines.some((l) => same(x, l))).map((x) => x.gone.line)))
  return { aside, numbers: edges.map((_, i) => (number === null || i < start ? null : number + i - start)) }
}

/** Filled-in fields, stamps and text boxes become part of the page, so that they are read like the rest. */
export function fixAnnotations(doc: PDFDocument, leaf: PDFPageLeaf) {
  const { context: ctx } = doc
  const list = leaf.lookup(N('Annots'))
  if (!(list instanceof PDFArray)) return
  const keep: PDFObject[] = []
  const draw: { ref: PDFRef; m: Matrix }[] = []
  const nums = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((x) => { const v = ctx.lookup(x); return v instanceof PDFNumber ? v.asNumber() : 0 }) : null)
  for (const item of list.asArray()) {
    const a = ctx.lookup(item)
    const kind = a instanceof PDFDict ? a.lookup(N('Subtype')) : undefined
    if (!(a instanceof PDFDict) || ![N('Widget'), N('FreeText'), N('Stamp')].includes(kind as PDFName)) {
      keep.push(item)
      continue
    }
    const flags = a.lookup(N('F'))
    if (flags instanceof PDFNumber && flags.asNumber() & 34) continue // hidden
    const ap = a.lookup(N('AP'))
    let raw = ap instanceof PDFDict ? ap.get(N('N')) : undefined
    const state = a.lookup(N('AS'))
    const states = ctx.lookup(raw)
    if (states instanceof PDFDict && !(states instanceof PDFStream)) raw = state instanceof PDFName ? states.get(state) : undefined
    const form = ctx.lookup(raw)
    const rect = nums(a.lookup(N('Rect')))
    if (!(form instanceof PDFStream) || rect?.length !== 4) continue
    const box = nums(form.dict.lookup(N('BBox'))) ?? [0, 0, 1, 1]
    const own = nums(form.dict.lookup(N('Matrix')))
    const matrix = (own?.length === 6 ? own : [1, 0, 0, 1, 0, 0]) as Matrix
    const pts = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map((p) => apply(matrix, p as [number, number]))
    const [x1, y1, x2, y2] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]
    const [rx, ry, rw, rh] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.abs(rect[2] - rect[0]), Math.abs(rect[3] - rect[1])]
    if (!(x2 > x1) || !(y2 > y1)) continue
    const [sx, sy] = [rw / (x2 - x1), rh / (y2 - y1)]
    form.dict.set(N('Type'), N('XObject'))
    form.dict.set(N('Subtype'), N('Form'))
    draw.push({ ref: raw instanceof Ref ? raw : ctx.register(form), m: [sx, 0, 0, sy, rx - x1 * sx, ry - y1 * sy] })
  }
  leaf.set(N('Annots'), ctx.obj(keep))
  if (!draw.length) return
  const res = ctx.lookup(leaf.getInheritableAttribute(N('Resources')))
  const resources = res instanceof PDFDict ? res.clone(ctx) : ctx.obj({})
  const old = resources.lookup(N('XObject'))
  const objects = old instanceof PDFDict ? old.clone(ctx) : ctx.obj({})
  resources.set(N('XObject'), objects)
  leaf.set(N('Resources'), resources)
  let ops = ''
  draw.forEach(({ ref, m }, i) => {
    objects.set(N(`PdfStudioA${i}`), ref)
    ops += `q ${m.map((v) => v.toFixed(5)).join(' ')} cm /PdfStudioA${i} Do Q\n`
  })
  wrap(ctx, leaf, '', ops)
}

export const layoutText = (l: PageLayout) => l.texts.map(paraText).join('\n')
