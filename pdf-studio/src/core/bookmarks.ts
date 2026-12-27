import type { Rot } from './types'

/** Bookmarks are kept as a flat list in reading order; `depth` makes the tree. */
export interface Bookmark {
  id: string
  title: string
  depth: number
  /** Id of the page it leads to; null for a mere heading or something other than a page. */
  page: string | null
  /** Place on the unturned page, in points from its top left corner; null for the edge. */
  x: number | null
  y: number | null
  /** How the file itself said to show the place, for as long as the target is not changed. */
  view?: { name: string; args: (number | null)[] }
  url?: string
  /** The item of the source file it came from: other kinds of action are taken from there. */
  origin?: { src: string; n: number; title: string }
  bold?: boolean
  italic?: boolean
  /** #rrggbb */
  color?: string
  /** Its children are hidden when the file is opened. */
  closed?: boolean
}
export type Drop = 'before' | 'after' | 'inside'

const at = (list: Bookmark[], id: string) => list.findIndex((b) => b.id === id)
/** Index just past the item and everything below it. */
export function endOf(list: Bookmark[], i: number) {
  let k = i + 1
  while (k < list.length && list[k].depth > list[i].depth) k++
  return k
}
export const hasChildren = (list: Bookmark[], i: number) => !!list[i + 1] && list[i + 1].depth > list[i].depth
export function parentOf(list: Bookmark[], i: number) {
  let k = i - 1
  while (k >= 0 && list[k].depth >= list[i].depth) k--
  return k
}
const shift = (part: Bookmark[], by: number) => (by ? part.map((b) => ({ ...b, depth: b.depth + by })) : part)

/** No item more than one level below the one before it. */
export function tidy(list: Bookmark[]): Bookmark[] {
  const depths: number[] = []
  let same = true
  const out = list.map((b) => {
    while (depths.length && depths[depths.length - 1] >= b.depth) depths.pop()
    const depth = depths.length
    depths.push(b.depth)
    if (depth === b.depth) return b
    same = false
    return { ...b, depth }
  })
  return same ? list : out
}

export function remove(list: Bookmark[], id: string): Bookmark[] {
  const i = at(list, id)
  return i < 0 ? list : [...list.slice(0, i), ...list.slice(endOf(list, i))]
}

/** Moves an item with everything below it. The same list when that is not possible. */
export function moveTo(list: Bookmark[], id: string, target: string, where: Drop): Bookmark[] {
  const i = at(list, id)
  const end = endOf(list, i)
  const t = at(list, target)
  if (i < 0 || t < 0 || (t >= i && t < end)) return list
  const rest = [...list.slice(0, i), ...list.slice(end)]
  const k = at(rest, target)
  const depth = rest[k].depth + (where === 'inside' ? 1 : 0)
  const to = where === 'before' ? k : endOf(rest, k)
  const part = shift(list.slice(i, end), depth - list[i].depth)
  const out = [...rest.slice(0, to), ...part, ...rest.slice(to)]
  return out.every((b, n) => b.id === list[n].id && b.depth === list[n].depth) ? list : out
}

export function step(list: Bookmark[], id: string, way: 'up' | 'down' | 'in' | 'out'): Bookmark[] {
  const i = at(list, id)
  if (i < 0) return list
  const { depth } = list[i]
  let before = i - 1
  while (before >= 0 && list[before].depth > depth) before--
  const sibling = before >= 0 && list[before].depth === depth ? list[before].id : null
  if (way === 'up') return sibling ? moveTo(list, id, sibling, 'before') : list
  if (way === 'in') return sibling ? moveTo(list, id, sibling, 'inside') : list
  if (way === 'down') {
    const next = list[endOf(list, i)]
    return next?.depth === depth ? moveTo(list, id, next.id, 'after') : list
  }
  const parent = parentOf(list, i)
  return parent < 0 ? list : moveTo(list, id, list[parent].id, 'after')
}

/** Puts new ones where their pages come in the document, at the top level. */
export function insertByPage(list: Bookmark[], fresh: Bookmark[], order: (page: string) => number): Bookmark[] {
  if (!fresh.length) return list
  const place = (b: Bookmark) => (b.page === null ? null : order(b.page) * 1e6 + (b.y ?? 0))
  const first = fresh.map(place).find((p) => p !== null) ?? Infinity
  const i = list.findIndex((b) => b.depth === 0 && (place(b) ?? -1) > first)
  return i < 0 ? [...list, ...fresh] : [...list.slice(0, i), ...fresh, ...list.slice(i)]
}

/**
 * Leaves out what leads to pages that are gone. One that still has others below it stays, and
 * leads where the first of those does. The same list when nothing changes.
 */
export function prune(list: Bookmark[], has: (page: string) => boolean): Bookmark[] {
  const lost = (b: Bookmark) => b.page !== null && !has(b.page)
  if (!list.some(lost)) return list
  const out: Bookmark[] = []
  list.forEach((b, i) => {
    if (!lost(b)) return void out.push(b)
    const below = list.slice(i + 1, endOf(list, i)).filter((c) => !lost(c))
    if (!below.length) return
    const to = below.find((c) => c.page !== null)
    out.push({ ...b, page: to?.page ?? null, x: to?.x ?? null, y: to?.y ?? null, view: to?.view })
  })
  return tidy(out)
}

/** For a file that has only some of the pages: headings with nothing left to lead to go as well. */
export function within(list: Bookmark[], has: (page: string) => boolean): Bookmark[] {
  const kept = prune(list, has)
  if (!kept.some((b) => b.page !== null)) return []
  return tidy(kept.filter((b, i) => b.page !== null || b.url || kept.slice(i + 1, endOf(kept, i)).some((c) => c.page !== null)))
}

/** Distance from the top of the page as it is shown when turned. */
export function shownAt(b: Pick<Bookmark, 'x' | 'y'>, rot: Rot, w: number, h: number): number {
  const v = rot === 0 ? b.y : rot === 180 ? b.y === null ? null : h - b.y : rot === 90 ? b.x : b.x === null ? null : w - b.x
  return v === null ? 0 : Math.max(0, Math.min(v, rot % 180 ? w : h))
}
/** The other way round: the place on the page for a distance from the top as shown. */
export const placeAt = (top: number, rot: Rot, w: number, h: number): Pick<Bookmark, 'x' | 'y'> =>
  rot === 0 ? { x: null, y: top } : rot === 180 ? { x: null, y: h - top } : rot === 90 ? { x: top, y: null } : { x: w - top, y: null }
