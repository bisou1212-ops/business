import { PDFArray, type PDFContext, PDFDict, type PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, type PDFObject, PDFObjectCopier, PDFRef, PDFString } from 'pdf-lib'
import type { Bookmark } from './bookmarks'
import { hasChildren, tidy } from './bookmarks'
import { visibleBox } from './pageTree'

const N = (s: string) => PDFName.of(s)
const stringOf = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null)

/** Items of a file's own bookmarks, in reading order. */
export function outlineItems(doc: PDFDocument): PDFDict[] {
  const out: PDFDict[] = []
  const seen = new Set<PDFObject>()
  const ctx = doc.context
  const root = ctx.lookup(doc.catalog.get(N('Outlines')))
  const stack = root instanceof PDFDict ? [root.get(N('First'))] : []
  while (stack.length) {
    const item = ctx.lookup(stack.pop())
    if (!(item instanceof PDFDict) || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    stack.push(item.get(N('Next')), item.get(N('First')))
  }
  return out
}

/** What an item does other than going to a page of its own file. */
export function otherAction(doc: PDFDocument, items: PDFDict[], origin: NonNullable<Bookmark['origin']>): PDFDict | null {
  const same = (d: PDFDict | undefined) => !!d && stringOf(d.lookup(N('Title'))) === origin.title
  const item = same(items[origin.n]) ? items[origin.n] : items.find(same)
  const action = item && doc.context.lookup(item.get(N('A')))
  return action instanceof PDFDict && action.lookup(N('S')) !== N('GoTo') ? action : null
}

export interface OutlineInput {
  list: Bookmark[]
  /** The page object for an id. */
  page: (id: string) => PDFRef | undefined
  /** Where the list came from, read before anything was taken out of those files. */
  action: (origin: NonNullable<Bookmark['origin']>) => { from: PDFContext; dict: PDFDict } | null
}

/** Replaces the bookmarks of a file. */
export function writeOutline(doc: PDFDocument, input: OutlineInput) {
  const ctx = doc.context
  const list = tidy(input.list)
  const had = doc.catalog.has(N('Outlines'))
  const showing = doc.catalog.lookup(N('PageMode')) === N('UseOutlines')
  doc.catalog.delete(N('Outlines'))
  if (!list.length) {
    if (showing) doc.catalog.delete(N('PageMode'))
    return
  }
  if (!had && !doc.catalog.has(N('PageMode'))) doc.catalog.set(N('PageMode'), N('UseOutlines'))
  const root = ctx.nextRef()
  const refs = list.map(() => ctx.nextRef())
  const dicts = list.map(() => ctx.obj({}) as PDFDict)
  const top = ctx.obj({ Type: 'Outlines' }) as PDFDict
  /** Last item so far on each level, and the item it belongs to. */
  const last: number[] = []
  /** Items below, as far as they are unfolded. */
  const open = new Array<number>(list.length).fill(0)
  list.forEach((b, i) => {
    const d = dicts[i]
    d.set(N('Title'), PDFHexString.fromText(b.title))
    const parent = b.depth ? last[b.depth - 1] : -1
    const before = last.length > b.depth ? last[b.depth] : -1
    d.set(N('Parent'), parent < 0 ? root : refs[parent])
    const box = parent < 0 ? top : dicts[parent]
    if (before >= 0) {
      d.set(N('Prev'), refs[before])
      dicts[before].set(N('Next'), refs[i])
    } else box.set(N('First'), refs[i])
    box.set(N('Last'), refs[i])
    last.length = b.depth
    last.push(i)
    const target = b.page === null ? undefined : input.page(b.page)
    const a = !target && b.origin ? input.action(b.origin) : null
    if (target) d.set(N('Dest'), destination(ctx, target, b))
    else if (a) d.set(N('A'), a.from === ctx ? a.dict : PDFObjectCopier.for(a.from, ctx).copy(a.dict))
    else if (b.url) d.set(N('A'), ctx.obj({ S: 'URI', URI: PDFString.of(b.url.replace(/[\\()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)) }))
    const flags = (b.italic ? 1 : 0) + (b.bold ? 2 : 0)
    if (flags) d.set(N('F'), PDFNumber.of(flags))
    if (b.color) d.set(N('C'), ctx.obj([1, 3, 5].map((k) => +(parseInt(b.color!.slice(k, k + 2), 16) / 255).toFixed(4))))
  })
  let shown = 0
  for (let i = list.length - 1; i >= 0; i--) {
    const n = 1 + (list[i].closed ? 0 : open[i])
    if (hasChildren(list, i)) dicts[i].set(N('Count'), PDFNumber.of(list[i].closed ? -open[i] : open[i]))
    let k = i - 1
    while (k >= 0 && list[k].depth >= list[i].depth) k--
    if (k >= 0) open[k] += n
    else shown += n
  }
  top.set(N('Count'), PDFNumber.of(shown))
  dicts.forEach((d, i) => ctx.assign(refs[i], d))
  ctx.assign(root, top)
  doc.catalog.set(N('Outlines'), root)
}

function destination(ctx: PDFContext, page: PDFRef, b: Bookmark): PDFArray {
  const a = PDFArray.withContext(ctx)
  a.push(page)
  const put = (v: number | null) => a.push(v === null ? PDFNull : PDFNumber.of(+v.toFixed(3)))
  if (b.view) {
    a.push(N(b.view.name))
    b.view.args.forEach(put)
    return a
  }
  const leaf = ctx.lookup(page) as Parameters<typeof visibleBox>[0]
  const crop = visibleBox(leaf)
  a.push(N('XYZ'))
  put(b.x === null ? null : crop.x + b.x)
  put(crop.y + crop.h - (b.y ?? 0))
  put(null)
  return a
}
