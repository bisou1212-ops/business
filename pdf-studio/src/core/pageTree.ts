import {
  PDFArray, PDFContext, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNull, PDFNumber, PDFObject, PDFPageLeaf, PDFRawStream, PDFRef, PDFStream,
} from 'pdf-lib'
import type { Box } from './geometry'

const N = (s: string) => PDFName.of(s)
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate']

/** Page dictionary with inherited entries copied in, so it can be moved to another parent. */
export function detachPage(leaf: PDFPageLeaf) {
  for (const key of INHERITED) {
    const value = leaf.getInheritableAttribute(N(key))
    if (value) leaf.set(N(key), value)
  }
  leaf.delete(N('Parent'))
  return leaf
}

/** Same rule as PDF.js: crop box clipped to the media box. */
export function visibleBox(leaf: PDFPageLeaf): Box {
  const read = (key: string) => {
    const a = leaf.context.lookup(leaf.getInheritableAttribute(N(key)))
    if (!(a instanceof PDFArray) || a.size() !== 4) return null
    const v = [0, 1, 2, 3].map((i) => {
      const n = a.lookup(i)
      return n instanceof PDFNumber ? n.asNumber() : NaN
    })
    if (v.some(Number.isNaN)) return null
    const r = [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])]
    return r[2] > r[0] && r[3] > r[1] ? r : null
  }
  const media = read('MediaBox') ?? [0, 0, 612, 792]
  const crop = read('CropBox') ?? media
  let r = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])]
  if (r[2] <= r[0] || r[3] <= r[1]) r = media
  return { x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1] }
}

/** Shows only a part of a page, given within what is visible now (y down). */
export function cropPage(leaf: PDFPageLeaf, part: Box) {
  const b = visibleBox(leaf)
  const [x, y] = [b.x + part.x, b.y + b.h - part.y - part.h]
  const box = leaf.context.obj([x, y, x + part.w, y + part.h].map((n) => +n.toFixed(3)))
  leaf.set(N('CropBox'), box)
  // Printers' marks for the size after cutting no longer fit.
  for (const key of ['TrimBox', 'BleedBox', 'ArtBox', 'PdfStudioCrop']) leaf.delete(N(key))
}
/** Crops pages of a finished file. */
export async function cropFile(bytes: Uint8Array, parts: (Box | undefined)[]): Promise<Uint8Array> {
  if (!parts.some(Boolean)) return bytes
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  doc.getPages().forEach((p, i) => parts[i] && cropPage(p.node, parts[i]))
  return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false })
}

/**
 * Copies pages of `src` into `dest`. Links between copied pages keep working; references to pages
 * that are not copied become null, so their content never travels along unnoticed
 * (PDFDocument.copyPages would pull it in).
 */
export function graftPages(dest: PDFContext, src: PDFDocument, indices: number[]): PDFRef[] {
  const from = src.context
  const map = new Map<PDFRef, PDFObject>()
  const pages = src.getPages()
  for (const p of pages) map.set(p.ref, PDFNull)
  const wanted = indices.map((i) => pages[i])
  const refs = wanted.map((p) => {
    const ref = dest.nextRef()
    map.set(p.ref, ref)
    return ref
  })
  const queue: [PDFRef, PDFObject][] = []
  const copy = (o: PDFObject): PDFObject => {
    if (o instanceof PDFRef) {
      const known = map.get(o)
      if (known) return known
      const target = from.lookup(o)
      if (!target) return PDFNull
      const ref = dest.nextRef()
      map.set(o, ref)
      queue.push([ref, target])
      return ref
    }
    if (o instanceof PDFRawStream) return PDFRawStream.of(copyDict(o.dict), o.contents)
    if (o instanceof PDFStream) return PDFRawStream.of(copyDict(o.dict), o.getContents())
    if (o instanceof PDFDict) return copyDict(o)
    if (o instanceof PDFArray) {
      const a = PDFArray.withContext(dest)
      for (const v of o.asArray()) a.push(copy(v))
      return a
    }
    return o
  }
  const copyDict = (d: PDFDict) => {
    const out = PDFDict.withContext(dest)
    for (const [k, v] of d.entries()) out.set(k, copy(v))
    return out
  }
  wanted.forEach((p, i) => {
    const leaf = detachPage(p.node)
    // These point into document-level structures that are not copied.
    for (const key of ['B', 'StructParents']) leaf.delete(N(key))
    dest.assign(refs[i], PDFPageLeaf.fromMapWithContext(new Map(copyDict(leaf).entries()), dest, false))
  })
  for (let job = queue.pop(); job; job = queue.pop()) dest.assign(job[0], copy(job[1]))
  return refs
}

/** A second copy of a page already in the document, sharing its content but not its annotations. */
export function clonePage(ctx: PDFContext, ref: PDFRef): PDFRef {
  const leaf = PDFPageLeaf.fromMapWithContext(new Map(ctx.lookup(ref, PDFDict).entries()), ctx, false)
  const copy = ctx.register(leaf)
  const annots = leaf.lookup(N('Annots'))
  if (annots instanceof PDFArray) {
    const out = PDFArray.withContext(ctx)
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i)
      if (!(a instanceof PDFDict)) continue
      const d = a.clone(ctx)
      d.set(N('P'), copy)
      out.push(ctx.register(d))
    }
    leaf.set(N('Annots'), out)
  }
  leaf.delete(N('StructParents'))
  return copy
}

/** Removes pages, their annotations and the form fields that lived only on them. */
export function dropPages(doc: PDFDocument, refs: Iterable<PDFRef>) {
  const ctx = doc.context
  const gone = new Set<PDFRef>()
  for (const ref of refs) {
    const page = ctx.lookup(ref)
    if (page instanceof PDFDict) {
      const annots = page.lookup(N('Annots'))
      if (annots instanceof PDFArray) for (const a of annots.asArray()) if (a instanceof PDFRef) gone.add(a)
    }
    gone.add(ref)
  }
  for (const ref of gone) ctx.delete(ref)

  const form = doc.catalog.lookup(N('AcroForm'))
  if (!(form instanceof PDFDict)) return
  const seen = new Set<PDFObject>()
  const prune = (owner: PDFDict, key: string): number => {
    const kids = owner.lookup(N(key))
    if (!(kids instanceof PDFArray)) return -1
    for (let i = kids.size() - 1; i >= 0; i--) {
      const raw = kids.get(i)
      const kid = kids.lookup(i)
      if (seen.has(raw)) continue
      if (raw instanceof PDFRef) seen.add(raw)
      if (!(kid instanceof PDFDict) || prune(kid, 'Kids') === 0) {
        kids.remove(i)
        if (raw instanceof PDFRef) ctx.delete(raw)
      }
    }
    return kids.size()
  }
  prune(form, 'Fields')
}

/** Replaces the page tree with a flat one. */
export function setPages(doc: PDFDocument, refs: PDFRef[]) {
  const ctx = doc.context
  const root = ctx.nextRef()
  const kids = PDFArray.withContext(ctx)
  for (const ref of refs) {
    ctx.lookup(ref, PDFDict).set(N('Parent'), root)
    kids.push(ref)
  }
  // Must be a real page tree object for pdf-lib's own bookkeeping.
  const tree = doc.catalog.Pages()
  for (const key of [...tree.keys()]) tree.delete(key)
  tree.set(N('Type'), N('Pages'))
  tree.set(N('Kids'), kids)
  tree.set(N('Count'), PDFNumber.of(refs.length))
  ctx.assign(root, tree)
  doc.catalog.set(N('Pages'), root)
}

/** Drops every object that can no longer be reached, so deleted pages really leave the file. */
export function collectGarbage(ctx: PDFContext) {
  const live = new Set<PDFRef>()
  const stack: PDFObject[] = []
  const { Root, Info } = ctx.trailerInfo
  if (Root) stack.push(Root)
  if (Info) stack.push(Info)
  for (let o = stack.pop(); o; o = stack.pop()) {
    if (o instanceof PDFRef) {
      if (live.has(o)) continue
      live.add(o)
      const target = ctx.lookup(o)
      if (target) stack.push(target)
    } else if (o instanceof PDFDict) stack.push(...o.values())
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v)
    else if (o instanceof PDFStream) stack.push(o.dict)
    else if (o instanceof PDFInvalidObject) {
      // Written back as it came, so what it refers to is needed too.
      const bytes = new Uint8Array(o.sizeInBytes())
      o.copyBytesInto(bytes, 0)
      for (const m of new TextDecoder('latin1').decode(bytes).matchAll(/(\d+)\s+(\d+)\s+R\b/g)) stack.push(PDFRef.of(Number(m[1]), Number(m[2])))
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!live.has(ref)) ctx.delete(ref)
}
