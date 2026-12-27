import type { Box } from '../geometry'
import { findOldMarks } from '../marks'
import { align } from './align'
import { compareInk, type Raster, type Shift } from './ink'
import type { Side, Token } from './read'

export { readSide, type Side } from './read'
export { type Raster, rasterScale } from './ink'

export interface Place {
  page: number
  box: Box
}
export type ChangeKind = 'text' | 'moved' | 'style' | 'picture'
/** One difference. A side without places has nothing there; `at` then tells where it would be. */
export interface Change {
  id: number
  kind: ChangeKind
  a: Place[]
  b: Place[]
  /** Text on both sides. */
  before: string
  after: string
  at: [Place | null, Place | null]
  /** In the header or footer, and reported once for all pages. */
  edge?: boolean
  /** What is different about the letters: name and both values. */
  looks?: { what: 'size' | 'bold' | 'italic' | 'color'; from: string; to: string }[]
}
export interface Comparison {
  changes: Change[]
  /** Pages next to each other; null where the other document has none. */
  rows: [number | null, number | null][]
  /** Pages (from 0) whose words cannot be read: scans without recognised text. */
  blind: [number[], number[]]
  /** Pages of the new document whose pictures were not compared. */
  unseen: number[]
  /** The letters look different almost everywhere, so that is not listed. */
  restyled: boolean
}

/** Partners by place in a sequence, in both directions. */
interface Match {
  a: Token[]
  b: Token[]
  ab: Int32Array
  ba: Int32Array
}

export interface CompareInput {
  sides: [Side, Side]
  /** Draws a page without comments; null when that is not possible. */
  draw(side: 0 | 1, page: number): Promise<Raster | null>
  step(done: number): Promise<void>
}

export async function compare({ sides, draw, step }: CompareInput): Promise<Comparison> {
  const [a, b] = sides
  const edges = readEdges(a, b)
  // Files from different programs can hold the same page in another order; whichever order fits better counts.
  const ways: Match[] = []
  for (const by of [0, 1]) {
    await step(by * 0.1)
    ways.push(pair(order(a, edges.gone[0], !!by), order(b, edges.gone[1], !!by)))
    if (count(ways[0].ab) === Math.max(ways[0].a.length, ways[0].b.length)) break
  }
  const m = ways.length > 1 && count(ways[1].ab) > count(ways[0].ab) ? ways[1] : ways[0]
  tidy(m)
  const text = findMoved(textChanges(m))
  const { list: looks, restyled } = styleChanges(m)
  await step(0.2)

  const rows = await pairPages(a, b, m, draw)
  const { found, unseen } = await pictures(a, b, m, rows, text, draw, (n) => step(0.2 + n * 0.8))
  const all = [...edges.compare(rows), ...text, ...looks, ...found]
  // In the order in which one comes past them.
  const rowOf = [0, 1].map((s) => new Map(rows.flatMap((r, i) => (r[s] === null ? [] : [[r[s], i] as [number, number]]))))
  const key = (c: Change): [number, number] => {
    const p = c.b[0] ? [1, c.b[0]] as const : c.a[0] ? [0, c.a[0]] as const : null
    return p ? [rowOf[p[0]].get(p[1].page) ?? 0, p[1].box.y] : [0, 0]
  }
  const keys = new Map(all.map((c) => [c, key(c)]))
  all.sort((x, y) => keys.get(x)![0] - keys.get(y)![0] || keys.get(x)![1] - keys.get(y)![1])
  return {
    changes: all.map((c, id) => ({ ...c, id })), rows, unseen, restyled,
    blind: [a, b].map((s) => s.pages.flatMap((p, i) => (p.scan === 'blind' ? [i] : []))) as [number[], number[]],
  }
}

const count = (m: Int32Array) => m.reduce((n, v) => n + +(v >= 0), 0)
const order = (s: Side, gone: Set<string>, ranked: boolean) => {
  const list = s.tokens.filter((t) => !gone.has(t.line))
  if (!ranked) return list
  list.sort((x, y) => x.page - y.page || x.rank - y.rank)
  // Pieces of a passage as they stand, row by row, in whatever order they were written.
  const out: Token[] = []
  for (let i = 0; i < list.length; ) {
    let e = i + 1
    while (e < list.length && list[e].page === list[i].page && list[e].rank === list[i].rank) e++
    const part = list.slice(i, e)
    i = e
    if (part.some((t) => !t.level)) {
      out.push(...part)
      continue
    }
    const middle = (t: Token) => t.box.y + t.box.h / 2
    part.sort((x, y) => middle(x) - middle(y))
    for (let k = 0; k < part.length; ) {
      let n = k + 1
      while (n < part.length && middle(part[n]) - middle(part[k]) < part[k].size * 0.5) n++
      out.push(...part.slice(k, n).sort((x, y) => x.box.x - y.box.x))
      k = n
    }
  }
  return out
}

function pair(a: Token[], b: Token[]): Match {
  const ids = new Map<string, number>()
  const seq = (l: Token[]) => Int32Array.from(l, (t) => {
    let n = ids.get(t.text)
    if (n === undefined) ids.set(t.text, (n = ids.size))
    return n
  })
  const ab = align(seq(a), seq(b))
  const ba = new Int32Array(b.length).fill(-1)
  ab.forEach((j, i) => { if (j >= 0) ba[j] = i })
  return { a, b, ab, ba }
}

const LETTER = /[\p{L}\p{N}]/u

/** Makes differences follow words: what is a coincidence is no match, and half a word is not shown as changed. */
function tidy(m: Match) {
  const { a, b, ab, ba } = m
  const part = (i: number) => {
    if (ab[i] >= 0) ba[ab[i]] = -1
    ab[i] = -1
  }
  // Repeated words: put the difference where a word or line begins.
  const slide = (own: Token[], other: Token[], to: Int32Array, from: Int32Array) => {
    for (let s = 0; s < own.length; s++) {
      if (to[s] >= 0) continue
      let e = s
      while (e < own.length && to[e] < 0) e++
      const left = s ? to[s - 1] : -1
      const right = e < own.length ? to[e] : other.length
      if (right === left + 1) {
        const move = (by: number) => {
          // One step: the piece on one side of the gap takes the place of its double at the other end.
          const [give, take] = by > 0 ? [e, s] : [s - 1, e - 1]
          to[take] = to[give]
          from[to[take]] = take
          to[give] = -1
          s += by
          e += by
        }
        for (let k = 0; k < 60 && e < own.length && to[e] >= 0 && own[s].text === own[e].text; k++) move(1)
        const line = (k: number) => !k || k >= own.length || own[k - 1].line !== own[k].line
        const score = () => (own[s].start ? 1 : 0) + (line(s) ? 1 : 0) + (e >= own.length || own[e].start || line(e) ? 1 : 0)
        let [at, best, value] = [0, 0, score()]
        while (at < 120 && s > 0 && to[s - 1] >= 0 && own[s - 1].text === own[e - 1].text) {
          move(-1)
          at++
          if (score() > value) [best, value] = [at, score()]
        }
        for (; at > best; at--) move(1)
      }
      s = e
    }
  }
  slide(a, b, ab, ba)
  slide(b, a, ba, ab)

  // A stray letter that happens to be in both of two different phrases.
  for (let more = true, n = 0; more && n < 4; n++) {
    more = false
    let [pa, pb] = [0, 0]
    for (let i = 0; i < a.length; i++) {
      if (ab[i] < 0) continue
      let e = i + 1
      while (e < a.length && ab[e] === ab[e - 1] + 1) e++
      const [ga, gb] = [i - pa, ab[i] - pb]
      let na = e
      while (na < a.length && ab[na] < 0) na++
      const after = Math.max(na - e, (na < a.length ? ab[na] : b.length) - ab[e - 1] - 1)
      const before = Math.max(ga, gb)
      const run = a.slice(i, e)
      const weight = run.reduce((s, t) => s + (LETTER.test(t.text) ? Math.min(3, t.text.length) : 0.3), 0)
      if (before && after && (weight <= 1 || (weight <= 6 && Math.min(before, after) >= weight * 3))) {
        for (let k = i; k < e; k++) part(k)
        more = true
      } else [pa, pb] = [e, ab[e - 1] + 1]
      i = e - 1
    }
  }

  const words = (l: Token[]) => {
    const ends: [number, number][] = new Array(l.length)
    for (let s = 0; s < l.length; ) {
      let e = s + 1
      while (e < l.length && !l[e].start && l[e].line === l[e - 1].line) e++
      for (let k = s; k < e; k++) ends[k] = [s, e]
      s = e
    }
    return ends
  }
  const [wa, wb] = [words(a), words(b)]
  const queue: [0 | 1, number][] = [...a.flatMap((_, i) => (ab[i] < 0 ? [[0, i] as [0, number]] : [])), ...b.flatMap((_, j) => (ba[j] < 0 ? [[1, j] as [1, number]] : []))]
  while (queue.length) {
    const [side, k] = queue.pop()!
    const [s, e] = (side ? wb : wa)[k]
    // Chinese and Japanese have no spaces to go by.
    if (e - s > 12) continue
    for (let x = s; x < e; x++) {
      const i = side ? ba[x] : x
      const j = side ? x : ab[x]
      if (i < 0 || j < 0) continue
      // Brackets and the like around a word do not change with it.
      if (!LETTER.test(a[i].text)) continue
      part(i)
      queue.push([side ? 0 : 1, side ? i : j])
    }
  }
}

const join = (x: Box, y: Box): Box => {
  const [l, t] = [Math.min(x.x, y.x), Math.min(x.y, y.y)]
  return { x: l, y: t, w: Math.max(x.x + x.w, y.x + y.w) - l, h: Math.max(x.y + x.h, y.y + y.h) - t }
}
/** One box for each line, or for each piece where a line has gaps. */
function places(tokens: Token[]): Place[] {
  const out: (Place & { line: string })[] = []
  for (const t of tokens) {
    const last = out[out.length - 1]
    const gap = last && Math.max(t.box.x - last.box.x - last.box.w, last.box.x - t.box.x - t.box.w)
    if (last && last.line === t.line && gap < t.size * 1.5) last.box = join(last.box, t.box)
    else out.push({ page: t.page, box: t.box, line: t.line })
  }
  return out.map(({ page, box }) => ({ page, box }))
}
const words = (tokens: Token[]) => tokens.map((t, i) => (i && (t.start || t.line !== tokens[i - 1].line) ? ' ' : '') + t.text).join('')

/** Right behind the last thing before a gap, or in front of what follows. */
function spot(list: Token[], at: number): Place | null {
  const prev = list[at - 1]
  const t = prev ?? list[at]
  return t ? { page: t.page, box: { x: prev ? t.box.x + t.box.w : t.box.x - 1, y: t.box.y, w: 1, h: t.box.h } } : null
}

/** Values of cells next to each other in a row; null when it is running text. */
function cellsOf(tokens: Token[]): Token[][] | null {
  const out: Token[][] = []
  let last: Token | null = null
  for (const t of tokens) {
    if (last && (t.box.y > last.box.y + last.box.h * 0.6 || t.box.x < last.box.x)) return null
    if (last && t.box.x - last.box.x - last.box.w < t.size * 0.9) out[out.length - 1].push(t)
    else out.push([t])
    last = t
  }
  return out.length > 1 ? out : null
}

function textChanges({ a, b, ab, ba }: Match): Change[] {
  const out: Change[] = []
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && ab[i] === j) {
      i++
      j++
      continue
    }
    const [i0, j0] = [i, j]
    while (i < a.length && ab[i] < 0) i++
    while (j < b.length && ba[j] < 0) j++
    const [x, y] = [a.slice(i0, i), b.slice(j0, j)]
    // Only the spaces differ, as where a word is broken at the end of a line.
    if (x.map((t) => t.text).join('') === y.map((t) => t.text).join('')) continue
    const [cx, cy] = [cellsOf(x), cellsOf(y)]
    if (cx && cy && cx.length === cy.length) {
      cx.forEach((c, k) => out.push({ id: 0, kind: 'text', a: places(c), b: places(cy[k]), before: words(c), after: words(cy[k]), at: [null, null] }))
      continue
    }
    out.push({ id: 0, kind: 'text', a: places(x), b: places(y), before: words(x), after: words(y), at: [x.length ? null : spot(a, i0), y.length ? null : spot(b, j0)] })
  }
  return out
}

/** The same passage gone in one place and new in another. */
function findMoved(list: Change[]): Change[] {
  const plain = (s: string) => s.replace(/\s/g, '')
  const added = new Map<string, Change[]>()
  for (const c of list) if (!c.a.length && plain(c.after).length >= 8) added.set(plain(c.after), [...(added.get(plain(c.after)) ?? []), c])
  const used = new Set<Change>()
  const out = list.map((c): Change => {
    const to = c.b.length ? undefined : added.get(plain(c.before))?.shift()
    if (!to) return c
    used.add(to)
    return { ...to, kind: 'moved', a: c.a, before: c.before, at: [null, null] }
  })
  return out.filter((c) => !used.has(c))
}

function styleChanges({ a, b, ab }: Match): { list: Change[]; restyled: boolean } {
  type Look = NonNullable<Change['looks']>
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
  const differs = (x: Token, y: Token): Look => {
    const out: Look = []
    if (!LETTER.test(x.text)) return out
    if (Math.abs(x.size - y.size) > Math.max(0.3, x.size * 0.04)) out.push({ what: 'size', from: String(+x.size.toFixed(1)), to: String(+y.size.toFixed(1)) })
    if (x.bold !== y.bold) out.push({ what: 'bold', from: String(x.bold), to: String(y.bold) })
    if (x.italic !== y.italic) out.push({ what: 'italic', from: String(x.italic), to: String(y.italic) })
    if (x.color && y.color && rgb(x.color).some((v, i) => Math.abs(v - rgb(y.color!)[i]) > 24)) out.push({ what: 'color', from: x.color, to: y.color })
    return out
  }
  const runs: { from: number; to: number; looks: Look; key: string }[] = []
  let [same, different] = [0, 0]
  a.forEach((t, i) => {
    if (ab[i] < 0) return
    const looks = differs(t, b[ab[i]])
    const last = runs[runs.length - 1]
    const near = last && last.to === i - 1 && ab[i] === ab[i - 1] + 1
    // Spaces between and marks after words take their look from them.
    if (!LETTER.test(t.text)) {
      if (near) last.to = i
      return
    }
    if (!looks.length) return void same++
    different++
    const key = JSON.stringify(looks)
    if (near && last.key === key) last.to = i
    else runs.push({ from: i, to: i, looks, key })
  })
  if (different > 30 && different > (same + different) * 0.6) return { list: [], restyled: true }
  return {
    restyled: false,
    list: runs.map(({ from, to, looks }) => {
      const [x, y] = [a.slice(from, to + 1), b.slice(ab[from], ab[to] + 1)]
      return { id: 0, kind: 'style', a: places(x), b: places(y), before: words(x), after: words(y), at: [null, null], looks }
    }),
  }
}

/** Headers and footers stand on every page but are one thing: they are taken out of the text and compared by themselves. */
function readEdges(a: Side, b: Side): { gone: [Set<string>, Set<string>]; compare(rows: Comparison['rows']): Change[] } {
  type Edge = Side['pages'][0]['edges'][0]
  const sides = [a, b]
  const found = sides.map((s) => findOldMarks(s.pages.map((p) => p.edges)))
  const plain = (e: Edge) => `${e.foot}/${e.said.replace(/\s+/g, '')}`
  // What is there more than once on any page is content.
  const twice = new Set<string>()
  for (const s of sides) for (const p of s.pages) {
    const seen = new Set<string>()
    for (const e of p.edges) (seen.has(plain(e)) ? twice : seen).add(plain(e))
  }
  const marked = found.map((f, s) => sides[s].pages.map((p, i) => {
    const [all, numbers] = [new Set(f[i].all.map((e) => e.line)), new Set(f[i].numbers.map((e) => e.line))]
    return p.edges.map((e) => ({ e, number: numbers.has(e.gone.line), mark: all.has(e.gone.line) && !twice.has(plain(e)) }))
  }))
  // A document of one page has nothing to compare with; what the other one shows as its header is one here, too.
  const all = marked.flat(2)
  const known = new Map<string, number[]>()
  for (const x of all) if (x.mark && !x.number) known.set(plain(x.e), [...(known.get(plain(x.e)) ?? []), x.e.y])
  const heights = all.filter((x) => x.number).map((x) => x.e.y)
  const near = (list: number[], y: number) => list.some((v) => Math.abs(v - y) < 3)
  const edges = marked.map((pages) => pages.map((p) => p.flatMap((x) => {
    const number = x.number || (x.e.outside && x.e.bare && near(heights, x.e.y))
    return number || x.mark || (x.e.outside && near(known.get(plain(x.e)) ?? [], x.e.y) && !twice.has(plain(x.e))) ? [{ ...x, number }] : []
  })))
  const gone = edges.map((pages) => new Set(pages.flatMap((p, i) => p.map((x) => `${i}/${x.e.gone.line}`)))) as [Set<string>, Set<string>]

  // Each different wording once, where it first appears.
  interface Wording { said: string; foot: boolean; place: Place[] }
  const seen = edges.map((pages, s) => {
    const of = new Map<string, Token[]>()
    for (const t of sides[s].tokens) if (gone[s].has(t.line)) of.set(t.line, [...(of.get(t.line) ?? []), t])
    const words = new Map<string, Wording>()
    const on = pages.map((p, i) => p.flatMap(({ e, number }) => {
      if (number) return []
      const shape = (x: Edge) => `${x.foot}/${x.said.replace(/\s+/g, '').replace(/\d+/, '#')}`
      // Counting along with the pages is no difference.
      const counts = pages.some((q, k) => k !== i && q.some((x) => shape(x.e) === shape(e) && x.e.number! - e.number! === k - i))
      const id = counts ? shape(e) : plain(e)
      const place = places(of.get(`${i}/${e.gone.line}`) ?? [])
      if (!words.has(id)) words.set(id, { said: e.said, foot: e.foot, place })
      return [{ id, said: e.said, foot: e.foot, place }]
    }))
    return { words, on }
  })
  return {
    gone,
    compare(rows) {
      const only = [0, 1].map((s) => [...seen[s].words].filter(([id]) => !seen[1 - s].words.has(id)).map(([, v]) => v))
      const changes: Change[] = []
      const add = (x?: Wording, y?: Wording, edge = true) => changes.push({ id: 0, kind: 'text', edge, a: x?.place ?? [], b: y?.place ?? [], before: x?.said ?? '', after: y?.said ?? '', at: [null, null] })
      for (const x of only[0]) {
        const k = only[1].findIndex((y) => y.foot === x.foot && y.place[0] && x.place[0] && Math.abs(y.place[0].box.y - x.place[0].box.y) < 6)
        add(x, k < 0 ? undefined : only[1].splice(k, 1)[0])
      }
      only[1].forEach((y) => add(undefined, y))
      // Missing on a single page; another one that is known is no news, as it follows the chapters.
      for (const [i, j] of rows) {
        if (i === null || j === null) continue
        for (const foot of [false, true]) {
          const here = [seen[0].on[i], seen[1].on[j]].map((l) => l.filter((x) => x.foot === foot))
          for (const s of [0, 1]) {
            if (here[s].length <= here[1 - s].length) continue
            for (const x of here[s]) if (seen[1 - s].words.has(x.id) && !here[1 - s].some((y) => y.id === x.id)) add(s ? undefined : x, s ? x : undefined, false)
          }
        }
      }
      return changes
    },
  }
}

/** Puts pages side by side that have the most text in common, or that look alike where there is none. */
async function pairPages(a: Side, b: Side, m: Match, draw: CompareInput['draw']): Promise<Comparison['rows']> {
  const [n, k] = [a.pages.length, b.pages.length]
  const shared = new Map<number, number>()
  const total = [new Float64Array(n), new Float64Array(k)]
  m.a.forEach((t, i) => {
    total[0][t.page]++
    if (m.ab[i] < 0) return
    const at = t.page * k + m.b[m.ab[i]].page
    shared.set(at, (shared.get(at) ?? 0) + 1)
  })
  m.b.forEach((t) => total[1][t.page]++)
  const POOR = 8
  const looks: (Float32Array | null)[][] = [[], []]
  for (const s of [0, 1] as const) {
    const pages = [a, b][s].pages
    for (let i = 0; i < pages.length; i++) looks[s].push(total[s][i] < POOR && total[1 - s].some((v) => v < POOR) ? small(await draw(s, i)) : null)
  }
  const worth = (i: number, j: number) => {
    const both = shared.get(i * k + j) ?? 0
    const [x, y] = [total[0][i], total[1][j]]
    if (x < POOR && y < POOR) return 0.25 + 0.7 * alike(looks[0][i], looks[1][j])
    return both ? both / Math.max(x, y) + 0.02 : i === j && n === k ? 0.01 : 0
  }
  const best = new Float64Array((n + 1) * (k + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) best[i * (k + 1) + j] = Math.max(best[(i + 1) * (k + 1) + j], best[i * (k + 1) + j + 1], best[(i + 1) * (k + 1) + j + 1] + worth(i, j))
  const rows: Comparison['rows'] = []
  for (let i = 0, j = 0; i < n || j < k; ) {
    const here = best[i * (k + 1) + j]
    const w = i < n && j < k ? worth(i, j) : 0
    if (w && Math.abs(here - best[(i + 1) * (k + 1) + j + 1] - w) < 1e-9) rows.push([i++, j++])
    else if (j >= k || (i < n && Math.abs(here - best[(i + 1) * (k + 1) + j]) < 1e-9)) rows.push([i++, null])
    else rows.push([null, j++])
  }
  return rows
}
/** A page as a few hundred grey spots. */
function small(r: Raster | null): Float32Array | null {
  if (!r) return null
  const N = 24
  const [sum, n] = [new Float32Array(N * N), new Float32Array(N * N)]
  for (let y = 0; y < r.h; y += 2) for (let x = 0; x < r.w; x += 2) {
    const at = Math.floor((y * N) / r.h) * N + Math.floor((x * N) / r.w)
    const p = (y * r.w + x) * 4
    sum[at] += (r.data[p] + r.data[p + 1] + r.data[p + 2]) / 3
    n[at]++
  }
  return sum.map((v, i) => v / (n[i] || 1))
}
const alike = (a: Float32Array | null, b: Float32Array | null) => (a && b ? Math.max(0, 1 - a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length / 24) : 0)

/** Everything that is not text: pictures, lines, areas. Text only tells how far things have moved. */
async function pictures(a: Side, b: Side, m: Match, rows: Comparison['rows'], text: Change[], draw: CompareInput['draw'], step: (n: number) => Promise<void>) {
  const partner = [new Map(rows.map(([x, y]) => [x, y])), new Map(rows.map(([x, y]) => [y, x]))]
  const boxes = [a, b].map((s) => {
    const by = new Map<number, Box[]>()
    for (const t of s.tokens) {
      const list = by.get(t.page)
      if (list) list.push(t.box)
      else by.set(t.page, [t.box])
    }
    return by
  })
  /** For each page, how its lines have moved: from their place here to that in the other document. */
  const moves = [new Map<number, Shift[]>(), new Map<number, Shift[]>()]
  const lines = new Set<string>()
  m.a.forEach((t, i) => {
    const o = m.ab[i] >= 0 ? m.b[m.ab[i]] : null
    if (!o || lines.has(`${t.line}|${o.line}`)) return
    lines.add(`${t.line}|${o.line}`)
    for (const [s, x, y] of [[0, t, o], [1, o, t]] as const) {
      if (!moves[s].has(x.page)) moves[s].set(x.page, [])
      moves[s].get(x.page)!.push({ y: x.box.y + x.box.h / 2, page: y.page, dx: y.box.x - x.box.x, dy: y.box.y - x.box.y })
    }
  })
  const sides = [a, b]
  const regions: { page: number; box: Box; whole: boolean }[][] = [[], []]
  const unseen: number[] = []
  const cache = new Map<string, Raster | null>()
  const get = async (s: 0 | 1, page: number) => {
    const key = `${s}/${page}`
    let r = cache.get(key)
    if (r === undefined) {
      r = await draw(s, page)
      if (cache.size > 7) cache.delete(cache.keys().next().value!)
    } else cache.delete(key)
    cache.set(key, r)
    return r
  }
  const close = (p: number, q: number) => Math.abs(a.pages[p].w - b.pages[q].w) < 2 && Math.abs(a.pages[p].h - b.pages[q].h) < 2
  let done = 0
  for (const [pa, pb] of rows) {
    await step(done++ / rows.length)
    if (pa !== null && pb !== null && !close(pa, pb)) {
      unseen.push(pb)
      continue
    }
    for (const s of [0, 1] as const) {
      const page = [pa, pb][s]
      if (page === null) continue
      const other = (1 - s) as 0 | 1
      const own = await get(s, page)
      if (!own) continue
      const shifts = (moves[s].get(page) ?? []).filter((v) => (s ? close(v.page, page) : close(page, v.page)))
      const to = partner[s].get(page)
      const there = new Map<number, { raster: Raster; text: Box[] }>()
      for (const q of new Set([...(to === null || to === undefined ? [] : [to]), ...shifts.map((v) => v.page)])) {
        const raster = await get(other, q)
        if (raster) there.set(q, { raster, text: boxes[other].get(q) ?? [] })
      }
      const r = compareInk(own, boxes[s].get(page) ?? [], shifts, there, to ?? null)
      const scan = sides[s].pages[page].scan || (to !== null && to !== undefined && sides[other].pages[to].scan)
      const full = { x: 0, y: 0, w: sides[s].pages[page].w, h: sides[s].pages[page].h }
      // Two scans of one sheet never look quite the same; and where nearly all differs, one frame says it.
      if (scan ? r.share > 0.03 : r.share > 0.6 && r.boxes.length > 3) {
        if (scan !== 'read') regions[s].push({ page, box: full, whole: true })
      } else if (scan !== 'read') regions[s].push(...r.boxes.map((box) => ({ page, box, whole: false })))
    }
  }
  await step(1)

  // Underlines and frames that only follow changed text.
  const near = [0, 1].map((s) => {
    const by = new Map<number, Box[]>()
    for (const c of text) for (const p of s ? c.b : c.a) by.set(p.page, [...(by.get(p.page) ?? []), p.box])
    return by
  })
  const own = (s: number, r: { page: number; box: Box }) => (near[s].get(r.page) ?? []).some((t) => Math.min(t.x + t.w, r.box.x + r.box.w) - Math.max(t.x, r.box.x) + 4 > r.box.w * 0.6 && r.box.y >= t.y - 3 && r.box.y + r.box.h <= t.y + t.h + 5)
  const kept = regions.map((l, s) => l.filter((r) => r.whole || !own(s, r)))
  const found: Change[] = []
  const used = new Set<object>()
  for (const x of kept[0]) {
    // What stands at the same place, after moving, is one picture changed.
    const moved = nearest(moves[0].get(x.page) ?? [], x.box.y + x.box.h / 2, 3)
    const to = partner[0].get(x.page)
    const y = kept[1].find((r) => !used.has(r) && [...moved, ...(to === null || to === undefined ? [] : [{ page: to, dx: 0, dy: 0 }])].some((v) => {
      if (v.page !== r.page) return false
      const [w, h] = [Math.min(x.box.x + v.dx + x.box.w, r.box.x + r.box.w) - Math.max(x.box.x + v.dx, r.box.x), Math.min(x.box.y + v.dy + x.box.h, r.box.y + r.box.h) - Math.max(x.box.y + v.dy, r.box.y)]
      return w > 0 && h > 0 && w * h > Math.min(x.box.w * x.box.h, r.box.w * r.box.h) * 0.3
    }))
    if (y) used.add(y)
    found.push(blank([{ page: x.page, box: x.box }], y ? [{ page: y.page, box: y.box }] : []))
  }
  for (const y of kept[1]) if (!used.has(y)) found.push(blank([], [{ page: y.page, box: y.box }]))
  return { found, unseen }
}
const blank = (a: Place[], b: Place[]): Change => ({ id: 0, kind: 'picture', a, b, before: '', after: '', at: [null, null] })
const nearest = (list: Shift[], y: number, n: number) => [...list].sort((p, q) => Math.abs(p.y - y) - Math.abs(q.y - y)).slice(0, n)
