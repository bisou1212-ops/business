import { fileName } from './batch'
import type { Bookmark } from './bookmarks'

/** A bookmark that leads to a page, where a file may start. */
export interface Start {
  id: string
  title: string
  depth: number
  /** Title of the one above it. */
  parent: string | null
  page: number
  /** Distance from the top of the page as shown. */
  top: number
  /** What comes before it ends on the same page. */
  mid: boolean
}
export interface Part {
  /** null for the pages before the first bookmark. */
  title: string | null
  parent: string | null
  from: number
  to: number
  /** Bookmarks that go into the file. */
  marks: string[]
}
export interface SplitPart { pages: number[]; name: string; marks?: string[] }

export function startsOf(list: Bookmark[], page: (id: string) => number, top: (b: Bookmark) => number): Start[] {
  const over: string[] = []
  const out: Start[] = []
  for (const b of list) {
    over.length = b.depth
    over.push(b.title)
    const at = b.page === null ? -1 : page(b.page)
    if (at >= 0) out.push({ id: b.id, title: b.title, depth: b.depth, parent: over[b.depth - 1] ?? null, page: at, top: top(b), mid: false })
  }
  return out.sort((a, b) => a.page - b.page || a.top - b.top)
}

/**
 * A part for each bookmark down to a level. `starts` in the order of the document. A page on which
 * one ends and the next begins goes into both with `share`, otherwise only into the one that begins.
 */
export function chapters(starts: Start[], count: number, levels: number, share: boolean): Part[] {
  const begin: { s: Start; at: number }[] = []
  starts.forEach((s, at) => {
    if (s.depth >= levels) return
    const last = begin[begin.length - 1]
    // A chapter whose first section begins on the same page starts with that section.
    if (last && last.s.page === s.page && s.depth > last.s.depth) begin[begin.length - 1] = { s, at: last.at }
    else if (!last || share || last.s.page !== s.page) begin.push({ s, at })
  })
  if (!begin.length) return []
  const end = (from: number, next: Start | undefined) => (next ? Math.max(from, next.mid && share ? next.page : next.page - 1) : count - 1)
  const out = begin.map(({ s, at }, i): Part => {
    const next = begin[i + 1]
    return { title: s.title, parent: s.parent, from: s.page, to: end(s.page, next?.s), marks: starts.slice(at, next?.at).map((x) => x.id) }
  })
  const first = begin[0].s
  if (first.page > 0) out.unshift({ title: null, parent: null, from: 0, to: end(0, first), marks: starts.slice(0, begin[0].at).map((x) => x.id) })
  return out
}

/** File names without their ending: a number, so that they stay in order, and the title. */
export function partNames(parts: Part[], front: string, prefix: string): string[] {
  const width = Math.max(2, String(parts.length).length)
  const plain = (s: string) => fileName(s.replace(/\s+/g, ' ')) ?? ''
  const seen = new Map<string, number>()
  const titles = parts.map((p) => (p.title === null ? front : plain(p.title)))
  for (const t of titles) seen.set(t, (seen.get(t) ?? 0) + 1)
  return parts.map((p, i) => {
    // "Overview" of which chapter?
    const long = seen.get(titles[i])! > 1 && p.parent ? `${plain(p.parent)} ${titles[i]}` : titles[i]
    const title = [...long].slice(0, 70).join('').replace(/[. ]+$/, '')
    return [prefix, String(i + 1).padStart(width, '0'), title].filter(Boolean).join('_')
  })
}

/** A line of a page: its height from the top, as a part of the page's height, and its text. */
export interface HeadLine { at: number; text: string }
const bare = (s: string) => s.normalize('NFKC').replace(/\s/g, '')
const shape = (s: string) => bare(s).replace(/\d+/g, '#')

/**
 * Whether something of what came before stands above a place on a page. Headers and page numbers
 * do not count: those are found on the pages around it as well.
 */
export function goesOn(at: number, title: string, lines: HeadLine[], around: HeadLine[][]): boolean {
  if (at < 0.03) return false
  const own = bare(title)
  const above = lines.filter((l) => {
    const t = bare(l.text)
    if (l.at >= at || !t || /^[\d\p{P}\p{S}]+$/u.test(t) || /^[ivxlc]+$/i.test(t)) return false
    // The place may be given by the foot of the heading.
    if (at - l.at < 0.06 && own && (own.includes(t) || t.includes(own))) return false
    return !around.some((page) => page.some((o) => Math.abs(o.at - l.at) < 0.01 && shape(o.text) === shape(l.text)))
  })
  // A header that names the chapter is different on every page.
  if (above.length) return above.length > 1 || above[0].at > 0.08
  // There may be a picture.
  return at > 0.3
}
