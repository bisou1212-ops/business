import type { Bookmark } from './bookmarks'
import { otherAction, outlineItems, writeOutline } from './bookmarksWrite'
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFObject, PDFPageLeaf, PDFRef, PDFStream, PDFString } from 'pdf-lib'
import { embedFont, glyphHex, type Subsetter } from './fontEmbed'
import { apply, arrowHead, type Box, frameToPdf, lineEnds, type Matrix, transformBox } from './geometry'
import { looks, noteLine, rememberCrop, withHead } from './keep'
import type { Ocr } from './ocr'
import { clonePage, collectGarbage, cropPage, detachPage, dropPages, graftPages, setPages, visibleBox } from './pageTree'
import { addFields, adoptForms, fillForms, linkFields, matchFields, stashForm } from './formWrite'
import { hiddenFont, hiddenText, removeHidden } from './ocrWrite'
import { cleanText, layoutText } from './textLayout'
import { shiftAnnotation } from './pushWrite'
import { unlist } from './pictures'
import { applyTextEdits } from './textWrite'
import type { Ttf } from './ttf'
import { bodyOf, spots, type Watermark } from './watermark'
import { type Asset, type Carry, type FontFamily, isContent, isRedact, type MarkupObj, type Obj, type Page, type TextObj, totalRot, zOrder } from './types'

export interface FontSet {
  /** Fonts to try for each character, in order. */
  chain(family: FontFamily, bold: boolean): Ttf[]
  subset: Subsetter
  installed?(name: string): Ttf | null
}

export interface BuildInput {
  pages: Page[]
  /** Unencrypted source files by id. */
  source: (id: string) => Uint8Array | Promise<Uint8Array>
  asset: (id: string) => Asset
  /** Only needed when there are text objects or edited text. */
  fonts: () => Promise<FontSet>
  /**
   * 'document' keeps the first source's bookmarks, forms and attachments.
   * 'extract' leaves them out, since they describe pages that are not part of the result.
   */
  mode?: 'document' | 'extract'
  /** Replaces the bookmarks; without it those of the first source stay as they are. */
  bookmarks?: Bookmark[]
  /** Leaves out the cropping, so that places on a page stay the same. */
  whole?: boolean
  /** Notes down what was added, so that it can be changed when the file is opened here again. */
  editable?: boolean
}

const N = (s: string) => PDFName.of(s)
const f = (n: number) => String(+n.toFixed(4))
const cm = (m: Matrix) => `${m.map((n) => String(+n.toFixed(6))).join(' ')} cm`
export const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const rgb = (hex: string, op: 'rg' | 'RG') => `${hexToRgb(hex).map(f).join(' ')} ${op}`

/** Text recognised earlier stays in the file untouched, unless something on its page changes. */
const keepsHidden = (p: Page) => !!p.ocr?.stored && !p.edits?.length && !p.pictures?.length && !p.flow

export async function buildPdf(input: BuildInput): Promise<Uint8Array> {
  const real = input.pages.length
  if (!real) throw new Error('No pages')
  // Pages that parts are taken from are loaded a second time, and dropped again once that is done.
  const pages = [...input.pages, ...input.pages.flatMap((p) => (p.flow?.carry ? [p.flow.carry.page] : []))]

  const loaded = new Map<string, PDFDocument>()
  for (const id of new Set(pages.map((p) => p.src))) {
    if (id) loaded.set(id, await PDFDocument.load(await input.source(id), { updateMetadata: false }))
  }
  const baseId = pages.find((p) => p.src)?.src ?? null
  const doc = baseId ? loaded.get(baseId)! : await PDFDocument.create()
  const ctx = doc.context

  // Read while the files are still whole.
  const items = new Map<string, PDFDict[]>()
  for (const b of input.bookmarks ?? []) {
    const src = b.origin && b.page === null ? loaded.get(b.origin.src) : undefined
    if (src && !items.has(b.origin!.src)) items.set(b.origin!.src, outlineItems(src))
  }

  const refs = new Array<PDFRef>(pages.length)
  /** Pages that come from another file, and second copies of a page. */
  const grafted = new Set<PDFRef>()
  const copies = new Set<PDFRef>()
  const clone = (ref: PDFRef, i: number) => {
    const made = clonePage(ctx, ref)
    if (i < real) copies.add(made)
    return made
  }
  for (const [id, d] of loaded) if (pages.some((p) => p.src === id && p.form)) linkFields(d)
  // Copy from the other files before touching the base document.
  for (const [id, src] of loaded) {
    if (id === baseId) continue
    const first = new Map<number, PDFRef>()
    const indices = [...new Set(pages.filter((p) => p.src === id).map((p) => p.index))]
    const own = src.getPages()
    stashForm(src, indices.map((i) => own[i].node))
    graftPages(ctx, src, indices).forEach((ref, i) => first.set(indices[i], ref))
    const used = new Set<number>()
    pages.forEach((p, i) => {
      if (p.src !== id) return
      const ref = first.get(p.index)!
      refs[i] = used.has(p.index) ? clone(ref, i) : ref
      if (refs[i] === ref) grafted.add(ref)
      used.add(p.index)
    })
  }
  if (baseId) {
    const own = doc.getPages().map((p) => p.ref)
    for (const p of doc.getPages()) detachPage(p.node)
    const used = new Set<number>()
    pages.forEach((p, i) => {
      if (p.src !== baseId) return
      if (!own[p.index]) throw new Error(`Page ${p.index + 1} not found in source`)
      refs[i] = used.has(p.index) ? clone(own[p.index], i) : own[p.index]
      used.add(p.index)
    })
    dropPages(doc, own.filter((_, i) => !used.has(i)))
    if (input.mode === 'extract') {
      const keep = ['Type', 'Pages', 'AcroForm', 'OCProperties', 'Lang', 'Version', 'ViewerPreferences']
      for (const key of [...doc.catalog.keys()]) if (!keep.includes(key.decodeText())) doc.catalog.delete(key)
    }
  }
  pages.forEach((p, i) => {
    if (p.src) return
    const leaf = PDFPageLeaf.withContextAndParent(ctx, ctx.nextRef())
    leaf.set(N('MediaBox'), ctx.obj([0, 0, p.width, p.height]))
    refs[i] = ctx.register(leaf)
  })
  setPages(doc, refs.slice(0, real))

  const overlay = await Overlay.create(doc, input)
  const leafOf = (i: number) => ctx.lookup(refs[i], PDFDict) as PDFPageLeaf
  // The page a part is taken from fills in its own fields when it is written too.
  const here = new Set(input.pages.map((p) => p.id))
  const filled = matchFields(pages.flatMap((p, i) => {
    const from = i < real ? null : input.pages.find((q) => q.flow?.carry?.page === p)?.flow!.carry!.from
    return p.form && !(from && here.has(from)) ? [{ leaf: leafOf(i), values: p.form }] : []
  }))
  const leaves = (set: Set<PDFRef>) => [...set].map((r) => ctx.lookup(r, PDFDict) as PDFPageLeaf)
  adoptForms(doc, leaves(grafted), leaves(copies))
  if (filled.length) overlay.fill(filled, pages.map((_, i) => leafOf(i)))
  /** Links and form fields that left their page, by page id. */
  for (const [i, p] of pages.entries()) if (p.src && !keepsHidden(p)) removeHidden(ctx, leafOf(i))
  const away = new Map<string, Map<number, PDFObject[]>>()
  for (const p of pages) for (const e of p.pictures ?? []) if (e.asset && !e.gone) await overlay.image(e.asset)
  for (const [i, page] of input.pages.entries()) if (page.src && (page.edits?.length || page.pictures?.length || page.flow)) away.set(page.id, overlay.editText(leafOf(i), page, 0))
  let extra = real
  for (const [i, page] of input.pages.entries()) {
    const leaf = leafOf(i)
    leaf.set(N('Rotate'), PDFNumber.of(totalRot(page)))
    const carry = page.flow?.carry
    if (carry) overlay.carry(leaf, refs[i], leafOf(extra++), carry, away.get(carry.from)?.get(carry.part))
    if (page.ocr?.lines.length && !(page.src && keepsHidden(page))) overlay.hidden(leaf, page.ocr)
    if (page.objects.length) await overlay.draw(leaf, refs[i], page)
    if (page.watermark) await overlay.watermark(leaf, page, page.watermark)
  }
  const fresh = input.pages.flatMap((p, i) => p.objects.flatMap((o) => {
    if (o.type !== 'field') return []
    const leaf = leafOf(i)
    const r = transformBox(frameToPdf(o.frame, visibleBox(leaf)), o)
    return [{ ...o, leaf, page: refs[i], rect: [r.x, r.y, r.x + r.w, r.y + r.h].map((n) => +n.toFixed(3)), turn: o.frame }]
  }))
  if (fresh.length) overlay.fill(addFields(doc, fresh), refs.slice(0, real).map((_, i) => leafOf(i)))
  for (const ref of refs.slice(real)) ctx.delete(ref)
  overlay.finish()
  if (input.bookmarks) {
    const at = new Map(input.pages.map((p, i) => [p.id, refs[i]]))
    writeOutline(doc, {
      list: input.bookmarks,
      page: (id) => at.get(id),
      action: (o) => {
        const src = loaded.get(o.src)
        const dict = src && otherAction(src, items.get(o.src) ?? [], o)
        return dict ? { from: src.context, dict } : null
      },
    })
  }
  // Last, as everything above is placed in the whole page.
  if (!input.whole) for (const [i, p] of input.pages.entries()) if (p.trim) {
    const before = visibleBox(leafOf(i))
    cropPage(leafOf(i), p.trim)
    if (input.editable) rememberCrop(leafOf(i), before)
  }
  if (overlay.dropped.size) for (let i = 0; i < real; i++) unlist(ctx, leafOf(i), overlay.dropped)
  collectGarbage(ctx)
  return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false })
}

class Overlay {
  /** Pictures and forms that some page no longer draws. */
  readonly dropped = new Set<PDFRef>()
  private images = new Map<string, PDFRef>()
  private fontRefs = new Map<Ttf, { ref: PDFRef; used: Map<number, string> }>()
  private constructor(private doc: PDFDocument, private ctx: PDFContext, private input: BuildInput, private fonts: FontSet | null) {}

  static async create(doc: PDFDocument, input: BuildInput) {
    const needsFonts = input.pages.some((p) => p.edits?.length || p.form || p.flow || p.watermark?.kind === 'text' || p.objects.some((o) => o.type === 'text' || o.type === 'field'))
    return new Overlay(doc, doc.context, input, needsFonts ? await input.fonts() : null)
  }

  finish() {
    for (const [font, { ref, used }] of this.fontRefs) {
      const made = embedFont(this.ctx, font, used, this.fonts!.subset)
      this.ctx.assign(ref, this.ctx.lookup(made)!)
      this.ctx.delete(made)
    }
  }

  async draw(leaf: PDFPageLeaf, ref: PDFRef, page: Page) {
    const objects = page.objects.filter((o) => !isRedact(o) && o.type !== 'field')
    const crop = visibleBox(leaf)
    const content = objects.filter(isContent)
    // Numbers, signatures and the rest go into forms of their own, as they are not taken off alike.
    const kind = (o: Obj) => (o.type === 'signature' ? 1 : o.type === 'text' && o.pagination ? 2 : 0)
    for (let i = 0; i < content.length; ) {
      let end = i + 1
      while (end < content.length && kind(content[end]) === kind(content[i])) end++
      await this.drawContent(leaf, crop, content.slice(i, end), page)
      i = end
    }
    const annots = zOrder(objects).filter((o) => !isContent(o))
    if (annots.length) {
      const old = leaf.lookup(N('Annots'))
      const list = PDFArray.withContext(this.ctx)
      if (old instanceof PDFArray) for (const a of old.asArray()) list.push(a)
      for (const o of annots) list.push(this.annotation(o, ref, frameToPdf(o.frame, crop), crop))
      leaf.set(N('Annots'), list)
    }
  }

  fill(fields: ReturnType<typeof matchFields>, all: PDFPageLeaf[]) {
    fillForms(this.doc, fields, all, this.fonts!, (font, glyphs, text) => this.useFont(font, glyphs, text))
  }

  /** Before anything is added, so that the lines are found where they were in the source. */
  editText(leaf: PDFPageLeaf, page: Page, part: number) {
    return applyTextEdits(this.ctx, leaf, page.edits ?? [], this.fonts!, (font, glyphs, text) => this.useFont(font, glyphs, text), page.flow, part, page.pictures, (id) => this.images.get(id)!, this.dropped)
  }

  /** Puts what ran over from another page on this one. `annots`: the originals, where that page is written too. */
  carry(leaf: PDFPageLeaf, ref: PDFRef, from: PDFPageLeaf, c: Carry, annots?: PDFObject[]) {
    const { ctx } = this
    const [crop, own] = [visibleBox(from), visibleBox(leaf)]
    this.editText(from, c.page, c.part)
    const content = from.lookup(N('Contents'))
    const y = (v: number) => crop.y + crop.h - v
    if (content instanceof PDFStream) {
      const dict = content.dict
      dict.set(N('Type'), N('XObject'))
      dict.set(N('Subtype'), N('Form'))
      dict.set(N('BBox'), ctx.obj([crop.x, y(c.hi + 8), crop.x + crop.w, y(c.lo - 4)]))
      dict.set(N('Resources'), from.get(N('Resources')) ?? ctx.obj({}))
      const [dx, dy] = [own.x - crop.x, own.y + own.h - c.at - y(c.lo)]
      this.place(leaf, from.get(N('Contents')) as PDFRef, `1 0 0 1 ${f(dx)} ${f(dy)} cm`)
      const list = annots ?? (from.lookup(N('Annots')) instanceof PDFArray ? (from.lookup(N('Annots')) as PDFArray).asArray() : [])
      if (!list.length) return
      const old = leaf.lookup(N('Annots'))
      const all = PDFArray.withContext(ctx)
      if (old instanceof PDFArray) for (const a of old.asArray()) all.push(a)
      for (const a of list) {
        const d = ctx.lookup(a)
        if (!(d instanceof PDFDict)) continue
        shiftAnnotation(ctx, d, dx, dy)
        if (d.has(N('P'))) d.set(N('P'), ref)
        all.push(a)
      }
      leaf.set(N('Annots'), all)
    }
  }

  private hiddenFont: PDFRef | null = null
  /** Recognised text: found and copied, but never seen. */
  hidden(leaf: PDFPageLeaf, ocr: Ocr) {
    const crop = visibleBox(leaf)
    const T = (this.hiddenFont ??= hiddenFont(this.ctx))
    this.place(leaf, this.form(crop, `${cm(frameToPdf(ocr.frame, crop))}\n${hiddenText(ocr, 'T')}`, { Font: { T } }))
  }

  private form(box: Box, body: string, resources: Record<string, unknown>, kept = false) {
    return this.ctx.register(
      this.ctx.flateStream(body, {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [box.x, box.y, box.x + box.w, box.y + box.h],
        Resources: resources as never,
        ...(kept ? { PdfStudio: 'Added' } : {}),
      }),
    )
  }

  /** All added content of a page goes into one form, so the page's own resources stay untouched. */
  private async drawContent(leaf: PDFPageLeaf, crop: Box, objects: Obj[], page: Page) {
    const Font: Record<string, PDFRef> = {}
    const XObject: Record<string, PDFRef> = {}
    const ExtGState: Record<string, object> = {}
    const names = new Map<Ttf, string>()
    const out: string[] = []
    const numbers = objects.filter((o) => o.type === 'text' && o.pagination)
    // Numbers of an extract stand for places in the document it was taken from.
    if (this.input.editable && this.input.mode !== 'extract' && page.marks && numbers.length) out.push(noteLine({ marks: page.marks, texts: numbers.map((o) => (o as TextObj).text) }))
    for (const o of objects) {
      if (this.input.editable && !numbers.includes(o)) out.push(noteLine({ obj: o }))
      out.push('q', cm(frameToPdf(o.frame, crop)))
      if (o.opacity < 1) {
        const key = `G${Math.round(o.opacity * 100)}`
        ExtGState[key] = { ca: o.opacity, CA: o.opacity }
        out.push(`/${key} gs`)
      }
      if (o.type === 'text') {
        const { runs } = layoutText(o.text, o.size, o.w, o.align, this.fonts!.chain(o.font, o.bold))
        if (o.pagination) out.push('/Artifact <</Type /Pagination>> BDC')
        out.push('BT', rgb(o.color, 'rg'))
        for (const run of runs) {
          let name = names.get(run.font)
          if (!name) names.set(run.font, (name = `F${names.size}`))
          Font[name] = this.useFont(run.font, run.glyphs, run.text)
          out.push(`/${name} ${f(o.size)} Tf`, `1 0 0 -1 ${f(o.x + run.x)} ${f(o.y + run.baseline)} Tm`, `${glyphHex(run.glyphs)} Tj`)
        }
        out.push(o.pagination ? 'ET EMC' : 'ET')
      } else if (o.type === 'image') {
        const name = `I${o.asset}`
        XObject[name] = await this.image(o.asset)
        out.push(`${f(o.w)} 0 0 ${f(-o.h)} ${f(o.x)} ${f(o.y + o.h)} cm`, `/${name} Do`)
      } else out.push(drawing(o))
      out.push('Q')
    }
    const body = out.join('\n')
    const kept = !!this.input.editable
    const form = this.form(crop, kept ? withHead(body, crop) : body, { Font, XObject, ExtGState }, kept)
    this.place(leaf, form)
  }

  /** One form for each mark, shared by all pages. */
  private bodies = new Map<Watermark, PDFRef>()
  async watermark(leaf: PDFPageLeaf, page: Page, w: Watermark) {
    const body = bodyOf(w, (family, bold) => this.fonts!.chain(family, bold))
    if (!body) return
    let ref = this.bodies.get(w)
    if (!ref) {
      const box = { x: 0, y: 0, w: body.w, h: body.h }
      if ('asset' in body) ref = this.form(box, `${f(body.w)} 0 0 ${f(-body.h)} 0 ${f(body.h)} cm /I Do`, { XObject: { I: await this.image(body.asset) } })
      else {
        const Font: Record<string, PDFRef> = {}
        const names = new Map<Ttf, string>()
        const out = ['BT', rgb(w.color, 'rg')]
        for (const run of body.runs) {
          let name = names.get(run.font)
          if (!name) names.set(run.font, (name = `F${names.size}`))
          Font[name] = this.useFont(run.font, run.glyphs, run.text)
          out.push(`/${name} ${f(body.size)} Tf`, `1 0 0 -1 ${f(run.x)} ${f(run.baseline)} Tm`, `${glyphHex(run.glyphs)} Tj`)
        }
        ref = this.form(box, [...out, 'ET'].join('\n'), { Font })
      }
      this.bodies.set(w, ref)
    }
    const crop = visibleBox(leaf)
    const out = ['/Artifact <</Type /Pagination /Subtype /Watermark>> BDC', cm(frameToPdf(totalRot(page), crop)), '/G gs']
    for (const m of spots(w, body, page)) out.push(`q ${cm(m)} /M Do Q`)
    const kept = !!this.input.editable
    const text = [...(kept ? [noteLine({ watermark: w })] : []), ...out, 'EMC'].join('\n')
    const form = this.form(crop, kept ? withHead(text, crop) : text, { XObject: { M: ref }, ExtGState: { G: { ca: w.opacity, CA: w.opacity } } }, kept)
    this.place(leaf, form, '', w.under)
  }

  /** Draws a form on top of a page, or under it. */
  private place(leaf: PDFPageLeaf, form: PDFRef, matrix = '', under = false) {
    const { ctx } = this
    const old = leaf.lookup(N('Resources'))
    const resources = old instanceof PDFDict ? old.clone(ctx) : ctx.obj({})
    const oldX = resources.lookup(N('XObject'))
    const xobjects = oldX instanceof PDFDict ? oldX.clone(ctx) : ctx.obj({})
    let name = 'PdfStudio'
    while (xobjects.has(N(name))) name += 'x'
    xobjects.set(N(name), form)
    resources.set(N('XObject'), xobjects)
    leaf.set(N('Resources'), resources)

    // Isolate the original content so whatever state it leaves behind cannot affect ours.
    const contents = PDFArray.withContext(ctx)
    const draw = `q ${matrix} /${name} Do Q\n`
    contents.push(ctx.register(ctx.stream(under ? `${draw}q\n` : 'q\n')))
    const raw = leaf.get(N('Contents'))
    const prev = leaf.lookup(N('Contents'))
    if (prev instanceof PDFArray) for (const c of prev.asArray()) contents.push(c)
    else if (raw && prev) contents.push(raw)
    contents.push(ctx.register(ctx.stream(under ? '\nQ\n' : `\nQ\n${draw}`)))
    leaf.set(N('Contents'), contents)
  }

  private useFont(font: Ttf, glyphs: number[], text: string) {
    let entry = this.fontRefs.get(font)
    if (!entry) this.fontRefs.set(font, (entry = { ref: this.ctx.nextRef(), used: new Map() }))
    const chars = [...text]
    glyphs.forEach((g, i) => entry.used.set(g, chars[i]))
    return entry.ref
  }

  async image(id: string) {
    let ref = this.images.get(id)
    if (!ref) {
      const asset = this.input.asset(id)
      const img = asset.mime === 'image/png' ? await this.doc.embedPng(asset.bytes) : await this.doc.embedJpg(asset.bytes)
      await img.embed()
      this.images.set(id, (ref = img.ref))
    }
    return ref
  }

  private annotation(o: Obj, page: PDFRef, m: Matrix, crop: Box): PDFRef {
    const { ctx } = this
    const now = PDFString.fromDate(new Date())
    const pad = 'stroke' in o ? o.stroke + (o.type === 'arrow' ? 6 + o.stroke * 3 : 0) : o.type === 'note' ? 0 : 1
    const r = transformBox(m, { x: o.x - pad, y: o.y - pad, w: o.w + pad * 2, h: o.h + pad * 2 })
    const pt = (p: [number, number]) => apply(m, p)
    const d = ctx.obj({
      Type: 'Annot',
      Rect: [r.x, r.y, r.x + r.w, r.y + r.h],
      P: page,
      F: 4,
      NM: PDFHexString.fromText(o.id),
      M: now,
      CreationDate: now,
      CA: o.opacity,
    }) as PDFDict
    if ('color' in o) d.set(N('C'), ctx.obj(hexToRgb(o.color)))
    if ('stroke' in o) d.set(N('BS'), ctx.obj({ W: o.stroke }))
    const set = (k: string, v: unknown) => d.set(N(k), ctx.obj(v as never))
    switch (o.type) {
      case 'highlight':
      case 'underline':
      case 'strikeout':
        set('Subtype', { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut' }[o.type])
        set('QuadPoints', o.rects.flatMap(([x, y, w, h]) => [pt([x, y]), pt([x + w, y]), pt([x, y + h]), pt([x + w, y + h])].flat()))
        break
      case 'note':
        set('Subtype', 'Text')
        set('Name', 'Comment')
        d.set(N('Contents'), PDFHexString.fromText(cleanText(o.text)))
        break
      case 'rect':
      case 'ellipse':
        set('Subtype', o.type === 'rect' ? 'Square' : 'Circle')
        if (o.fill) set('IC', hexToRgb(o.fill))
        break
      case 'line':
      case 'arrow':
        set('Subtype', 'Line')
        set('L', lineEnds(o).flatMap(pt))
        set('LE', ['None', o.type === 'arrow' ? 'OpenArrow' : 'None'])
        break
      case 'ink':
        set('Subtype', 'Ink')
        set('InkList', o.paths.map((path) => path.flatMap(([x, y]) => pt([o.x + x * o.w, o.y + y * o.h]))))
        break
    }
    const gs = { ca: o.opacity, CA: o.opacity, ...(o.type === 'highlight' ? { BM: 'Multiply' } : {}) }
    const kept = !!this.input.editable
    // The text of a note stands in the annotation alone.
    const body = `${kept ? `${noteLine({ obj: o.type === 'note' ? { ...o, text: '' } : o })}\n` : ''}q ${cm(m)} /G gs\n${drawing(o)}\nQ`
    const ap = this.form(r, kept ? withHead(body, crop, looks(d)) : body, { ExtGState: { G: gs } }, kept)
    set('AP', { N: ap })
    return ctx.register(d)
  }
}

/** Vector drawing of an object in its own frame. */
function drawing(o: Obj): string {
  const move = ([x, y]: [number, number]) => `${f(x)} ${f(y)}`
  switch (o.type) {
    case 'highlight':
      return [rgb(o.color, 'rg'), ...o.rects.map((r) => `${r.map(f).join(' ')} re f`)].join('\n')
    case 'underline':
    case 'strikeout':
      return [
        rgb(o.color, 'RG'),
        ...o.rects.map(([x, y, w, h]) => {
          const ly = markupLine(o.type, y, h)
          return `${f(Math.max(0.6, h * 0.06))} w ${f(x)} ${f(ly)} m ${f(x + w)} ${f(ly)} l S`
        }),
      ].join('\n')
    case 'note':
      return `${rgb(o.color, 'rg')} 0.2 0.2 0.2 RG 0.8 w\n${NOTE_SHAPE(o.x, o.y)
        .map((p, i) => `${move(p)} ${i ? 'l' : 'm'}`)
        .join(' ')} b\n${[6, 9.5].map((d) => `${f(o.x + 4)} ${f(o.y + d)} m ${f(o.x + 16)} ${f(o.y + d)} l S`).join('\n')}`
    case 'rect':
    case 'ellipse': {
      const paint = o.fill ? (o.stroke ? 'B' : 'f') : 'S'
      const head = `${rgb(o.color, 'RG')} ${o.fill ? rgb(o.fill, 'rg') : ''} ${f(o.stroke)} w`
      if (o.type === 'rect') return `${head} ${[o.x, o.y, o.w, o.h].map(f).join(' ')} re ${paint}`
      const [rx, ry] = [o.w / 2, o.h / 2]
      const [cx, cy] = [o.x + rx, o.y + ry]
      const [kx, ky] = [rx * 0.5523, ry * 0.5523]
      const c = (...n: number[]) => `${n.map(f).join(' ')} c`
      return [
        head,
        `${f(cx + rx)} ${f(cy)} m`,
        c(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry),
        c(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy),
        c(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry),
        c(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy),
        `h ${paint}`,
      ].join('\n')
    }
    case 'line':
    case 'arrow': {
      const [a, b] = lineEnds(o)
      const lines = [`${rgb(o.color, 'RG')} ${f(o.stroke)} w 1 J 1 j`, `${move(a)} m ${move(b)} l S`]
      if (o.type === 'arrow') {
        const [p, q] = arrowHead(a, b, o.stroke)
        lines.push(`${move(p)} m ${move(b)} l ${move(q)} l S`)
      }
      return lines.join('\n')
    }
    case 'ink':
    case 'signature':
      return [
        `${rgb(o.color, 'RG')} ${f(o.stroke)} w 1 J 1 j`,
        ...o.paths.map((path) => {
          const pts = path.map(([x, y]) => move([o.x + x * o.w, o.y + y * o.h]))
          return `${pts[0]} m ${(pts.length > 1 ? pts.slice(1) : pts).map((p) => `${p} l`).join(' ')} S`
        }),
      ].join('\n')
    default:
      return ''
  }
}

export const markupLine = (type: MarkupObj['type'], y: number, h: number) => y + h * (type === 'underline' ? 0.93 : 0.55)
export const NOTE_SIZE = 20
export const NOTE_SHAPE = (x: number, y: number) =>
  ([[1, 1], [19, 1], [19, 14], [10, 14], [5, 19], [5, 14], [1, 14]] as [number, number][]).map(([dx, dy]): [number, number] => [x + dx, y + dy])
