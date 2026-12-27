import type { Bounds, PageText, TextLine } from './pageText'
import { findParagraphs, isParagraph, originalOf } from './paragraph'
import { type EditFonts, layoutEdit, type LineLayout, type TextEdit } from './textEdit'

type Vec = [number, number]

/** What stands between two heights moves down (or up, when negative), by less and less where there is room to give up. */
interface Move {
  dir: Vec
  /** Down the page, as seen from the text. */
  down: Vec
  /** Only things within these limits along the line. */
  from: number
  to: number
  /** From each height on, the distance to move. */
  steps: [number, number][]
}

/** Something that takes up room, in the direction of the text that pushes it. */
interface Atom {
  a: number
  b: number
  top: number
  bottom: number
  lines: string[]
  /** Text, as opposed to rules and pictures. */
  size: number
  rows: number
  /** Lower limit of what is visible there. */
  clip: number
  /** An edge of something nearly as tall as the page, such as a border around it. */
  frame?: boolean
}

export interface PushPlan {
  /** How far a line of the original moves on the page. */
  line(id: string): Vec
  /** The same for any point or box; a box moves only when all of it does. */
  point(p: Vec, box?: Bounds): Vec
  /** Edits whose text has grown without room for what follows. */
  blocked: Set<string>
  empty: boolean
  /** Heights (after moving) at which the page is broken; what stands below goes to other pages. */
  breaks: number[]
  /** For each part that goes elsewhere: where its content begins and ends, after moving. */
  strips: { lo: number; hi: number }[]
  /** Which part a height (after moving) belongs to: 0 stays on the page. */
  strip(y: number): number
  /** Everything from here down stays at the foot of the page. */
  foot: number
  /** Where the content of the page starts below its header, in the file, and where it has to end. */
  body: number
  limit: number
  /** Where a page like this one starts when its own content begins only further down. */
  top: number
  /** No way was found to make the room asked for at the top. */
  failed: boolean
}

/** What a page has to do with its neighbours. */
export interface FlowIn {
  /** Room to make at the top, below everything that ends above `head`. */
  down?: number
  head?: number
  foot?: number
  /** What does not fit may go to the next page. */
  spill?: boolean
  /** Added headers and footers, between which text that is moved has to stay. */
  roof?: number
  floor?: number
}

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1]
const DESCENT = 0.25
const ASCENT = 0.85
/** Kept free at the bottom of the page, in points. */
const MARGIN = 36

const corners = ([x1, y1, x2, y2]: Bounds): Vec[] => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]
const span = (b: Bounds, axis: Vec): Vec => {
  const v = corners(b).map((c) => dot(c, axis))
  return [Math.min(...v), Math.max(...v)]
}
const boxOf = (l: TextLine): Bounds => {
  const pts = [0, l.width].flatMap((x) => [ASCENT, -DESCENT].map((y): Vec => [l.x + l.dir[0] * x + l.up[0] * y * l.size, l.y + l.dir[1] * x + l.up[1] * y * l.size]))
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]
}
const step = (m: Move, v: number) => m.steps.findLast((s) => v > s[0])?.[1] ?? 0

/** Works out what has to make way for paragraphs that have become longer, and what follows shorter ones. */
export function planPush(text: PageText, edits: TextEdit[] | undefined, fonts: EditFonts, flow: FlowIn = {}): PushPlan {
  const moves: Move[] = []
  const blocked = new Set<string>()
  const byId = new Map(text.lines.map((l) => [l.id, l]))

  // Lines that belong together move together.
  const groups = new Map<string, string[]>()
  for (const p of findParagraphs(text)) for (const id of p.flow.lines) groups.set(id, p.flow.lines)
  for (const e of edits ?? []) if (e.flow) for (const id of e.flow.lines) groups.set(id, e.flow.lines)

  const point = (p: Vec, box?: Bounds): Vec => {
    let [x, y] = [0, 0]
    for (const m of moves) {
      const [a, b] = box ? span(box, m.dir) : [dot(p, m.dir), dot(p, m.dir)]
      if (a < m.from || b > m.to) continue
      const d = step(m, dot(p, m.down))
      x += m.down[0] * d
      y += m.down[1] * d
    }
    return [x, y]
  }
  const lines = new Map<string, Vec>()
  const line = (id: string): Vec => {
    let v = lines.get(id)
    if (v) return v
    const group = (groups.get(id) ?? [id]).flatMap((x) => byId.get(x) ?? [])
    const box = group.map(boxOf).reduce<Bounds>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity])
    v = group.length ? point([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box) : [0, 0]
    lines.set(id, v)
    return v
  }

  const changed: { e: TextEdit; p: TextLine; layout: LineLayout }[] = (edits ?? []).flatMap((e) => {
    const p = originalOf(text, e.line, e.flow?.lines)
    return p ? [{ e, p, layout: layoutEdit(text, p, e, fonts) }] : []
  })
  const resized = changed.flatMap(({ e, p, layout: l }) => {
    if (!e.flow?.push || !isParagraph(p) || Math.max(Math.abs(p.dir[0]), Math.abs(p.dir[1])) < 0.9998) return []
    const row = l.rows[l.rows.length - 1]
    const size = Math.max(...e.chars.slice(row.from, row.to).map((c) => e.styles[c.s].size), 0) || p.size
    const y = dot([p.x, p.y], p.up) * -1
    const old = y + p.rows[p.rows.length - 1].y + p.size * DESCENT
    const now = y + row.y + size * DESCENT
    const gone = !e.chars.some((c) => c.c.trim())
    return gone || Math.abs(now - old) > 0.5 ? [{ e, p, y, old, now, gone, start: l.start, width: l.width }] : []
  })
  // Shorter ones first: they make room.
  resized.sort((a, b) => +(a.now > a.old) - +(b.now > b.old) || a.old - b.old)

  const upright = readAtoms(text, [1, 0], [0, 1], groups)
  const foot = Math.min(flow.foot ?? guessFoot(upright, text), ...upright.filter((a) => a.frame && a.top > text.crop.h * 0.86).map((a) => a.top))
  const inBody = upright.filter((a) => !a.frame && a.top < foot - 0.3 && a.top >= (flow.head ?? -Infinity) - 0.3)
  const body = Math.min(...inBody.map((a) => a.top), text.crop.h)
  const usual = Math.max(...text.lines.map((l) => l.size), 0) && median(text.lines.map((l) => l.size))
  const floor = flow.floor ?? Infinity
  const limit = Math.max(Math.min(foot < Infinity ? foot - Math.max(6, usual * 1.2) : text.crop.h - MARGIN, floor), ...inBody.map((a) => Math.min(a.bottom, text.crop.h)))
  // Not closer to the edge than anyone would begin a page.
  const top = Math.max(flow.roof ? flow.roof + usual * 0.2 : 0, body < text.crop.h * 0.2 ? Math.max(body, text.crop.h * 0.025) : Math.max(text.crop.h * 0.1, (flow.head ?? 0) + usual * 1.5))
  let failed = false
  let spilled = false

  /** Moves what stands below `cut`, giving up free room further down. False when there is not enough. */
  const make = (at: { dir: Vec; down: Vec; size: number; atoms: Atom[]; cut: number; content: number; need: number; from: number; to: number; base: number }) => {
    const { dir, down, size, atoms, cut, content, from, to } = at
    let { need } = at
    const plain = dir[0] > 0.99 && down[1] > 0.99
    const mid = (a: Atom) => (a.top + a.bottom) / 2
    const now0 = (a: Atom) => before(down, mid(a), a.a, a.b)
    const inside = (a: Atom) => a.a >= from - 0.5 && a.b <= to + 0.5
    const below = atoms.filter((a) => (a.rows ? mid(a) : a.top) > cut && a.b > Math.max(from, -1e5) && a.a < Math.min(to, 1e5) && a.b > a.a)
    const page = Math.max(...span([0, 0, text.crop.w, text.crop.h], down))
    const end0 = plain ? foot : Infinity
    const wall = Math.min(...below.filter((a) => !inside(a) || a.top >= end0 - 0.3).map((a) => a.top), end0)
    const list = below.filter((a) => inside(a) && mid(a) < wall).sort((a, b) => a.top - b.top)
    const push = (steps: [number, number][]) => moves.push({ dir, down, from: from - 0.5, to: to + 0.5, steps })
    if (need < 0) {
      push([[cut, need], [Math.max(cut + 0.001, wall - 0.2), 0]])
      return true
    }
    // Room between things: [upper end, lower start] in the file, and how much of it can be used up.
    const least = Math.max(4, size * 0.6)
    const full = from === -Infinity && to === Infinity
    const spill = !!flow.spill && plain && full
    const bands: { at: number; room: number }[] = []
    let last = content
    let lastNow = content + at.base
    for (const a of list) {
      const s = now0(a)
      const room = a.top + s - lastNow - least
      // Where the rest can go to the next page, the usual spacing stays as it is.
      if (room > (spill ? size * 2.4 : 0)) bands.push({ at: (last + a.top) / 2, room: spill ? room - size * 0.6 : room })
      if (a.bottom + s > lastNow) [last, lastNow] = [a.bottom, a.bottom + s]
    }
    const hidden = Math.min(...list.map((a) => a.clip).filter((c) => c > last + 0.5), Infinity)
    const end = wall < Infinity ? wall - (plain && wall === foot ? Math.max(6, size * 1.2) : least) : Math.min(page - MARGIN, hidden, plain ? floor : Infinity)
    if (end > lastNow) bands.push({ at: (last + Math.min(end, wall)) / 2 + 0.01, room: end - lastNow })
    // The largest gaps first: usually the free end of the page, above its footer.
    const used: { at: number; take: number }[] = []
    let rest = need
    for (const b of [...bands].sort((a, c) => c.room - a.room)) {
      if (rest <= 0.001) break
      const take = Math.min(rest, b.room)
      used.push({ at: b.at, take })
      rest -= take
    }
    if (rest > 0.05) {
      if (!spill) return false
      spilled = true
    }
    const steps: [number, number][] = [[cut, need]]
    for (const u of used.sort((a, b) => a.at - b.at)) steps.push([Math.max(u.at, cut + 0.001), (need -= u.take) < 0.001 ? 0 : need])
    if (rest > 0.05 && wall < Infinity) steps.push([Math.max(wall - 0.2, cut + 0.002), 0])
    push(steps)
    return true
  }
  /** Shift so far of something at this height. */
  const before = (down: Vec, v: number, a: number, b: number) => moves.reduce((s, m) => (m.down[0] * down[0] + m.down[1] * down[1] > 0.99 && a >= m.from && b <= m.to ? s + step(m, v) : s), 0)

  if (flow.down) failed = !make({ dir: [1, 0], down: [0, 1], size: usual || 10, atoms: upright.filter((a) => !a.frame), cut: body - 0.01, content: body, need: flow.down, from: -Infinity, to: Infinity, base: 0 })

  for (const { e, p, y, old, now: grown, gone, start, width } of resized) {
    const { dir, size } = p
    const down: Vec = [-p.up[0], -p.up[1]]
    const x0 = dot([p.x, p.y], dir)
    const [left, right] = [x0 + Math.min(p.left, start, p.rows[0].x), x0 + Math.max(...p.rows.map((r) => r.end), start + width)]
    const top = y - size * ASCENT
    // A rounded frame around the text is not in its way, only its lower edge is.
    const atoms = readAtoms(text, dir, down, groups).map((a) => (!a.rows && a.top < old - size && a.bottom > old && a.a < left + 1 && a.b > right - 1 ? { ...a, top: a.bottom } : a))
    const own = (a: Atom) => a.lines.some((id) => e.flow!.lines.includes(id))
    const over = (a: Atom) => Math.min(a.b, right) - Math.max(a.a, left) > 0.5
    const words = atoms.filter((a) => a.rows && !own(a))
    const side = words.filter((a) => !over(a) && a.bottom > top)

    // Where the part that moves begins, and where the row beside and above it ends.
    let cut = old
    let content = old
    /** The end of what stands beside the text and stays. */
    let beside = -Infinity
    let [from, to] = [-Infinity, Infinity]
    const nextOwn = Math.min(...words.filter((a) => over(a) && a.bottom > old + 1).map((a) => a.top), Infinity)
    const rule = tableRule(atoms, side, old, nextOwn, top, left, right)
    if (rule !== null) {
      cut = rule - 0.6
      beside = Math.max(...side.filter((a) => a.bottom <= rule + 0.5).map((a) => a.bottom))
      content = Math.max(old, beside)
    } else if (side.some((a) => a.rows >= 3 && a.b - a.a >= a.size * 12)) {
      // Columns of running text: the others stay as they are.
      from = Math.max(-Infinity, ...side.filter((a) => a.b <= left + 0.5).map((a) => a.b))
      to = Math.min(Infinity, ...side.filter((a) => a.a >= right - 0.5).map((a) => a.a))
    } else {
      let end = old
      for (let more = true; more; ) {
        more = false
        for (const a of atoms) if ((a.rows ? !own(a) && !over(a) : a.bottom - a.top > 2) && a.top < end - 0.5 && a.bottom > end + 0.5) [end, more] = [a.bottom, true]
      }
      // Notes beside the text end lower; everything starts moving below them.
      if (!words.some((a) => over(a) && a.top > old - size * 0.2 && a.top < end)) cut = content = end
      beside = Math.max(-Infinity, ...atoms.filter((a) => (a.rows ? !own(a) && !over(a) : a.bottom - a.top > 2 && !over(a)) && a.top < content && a.bottom > top && a.bottom <= content + 0.5).map((a) => a.bottom))
    }
    const clip = Math.min(...p.chars.flatMap((c) => (c.glyph ? [span(c.glyph.show.state.clip, down)[1]] : [])))
    if (clip > old - size * DESCENT && clip < cut + 0.6) cut = Math.min(cut, clip - 0.01)

    // What begins right under the last line of the text goes along whole instead of being stretched.
    if (cut === old) cut = Math.min(cut, ...atoms.filter((a) => !a.rows && over(a) && a.top > old - size * DESCENT && a.top <= old).map((a) => a.top - 0.01))

    let now = grown
    // Nothing is left of the paragraph: the next one takes its place.
    if (gone && rule === null) now = nextOwn - old < size * 4 ? top + old - nextOwn : top
    const base = before(down, (top + old) / 2, left, right)
    const need = Math.max(now, beside) - content - (before(down, cut + 0.7, left, right) - base)
    if (Math.abs(need) <= 0.5) continue
    if (!make({ dir, down, size, atoms: atoms.filter((a) => !own(a) && !a.frame), cut, content, need, from, to, base })) blocked.add(e.line)
  }
  lines.clear()

  const plan: PushPlan = { line, point, blocked, empty: !moves.length, breaks: [], strips: [], strip: (y) => plan.breaks.filter((b) => y >= b).length, foot, body, limit, top, failed }
  if (!spilled) return plan

  // Everything that must not be cut through, where it stands now.
  const pieces: { top: number; bottom: number; size: number; alone: boolean }[] = []
  const busy = new Set(changed.flatMap(({ e }) => e.flow?.lines ?? [e.line]))
  const flat = (l: TextLine) => l.dir[0] > 0.99
  for (const l of text.lines) {
    if (busy.has(l.id) || !flat(l) || l.y >= foot) continue
    const y = l.y + line(l.id)[1]
    pieces.push({ top: y - l.size * 0.78, bottom: y + l.size * 0.2, size: l.size, alone: !((groups.get(l.id)?.length ?? 1) > 1) })
  }
  for (const { p, layout } of changed) if (flat(p) && p.y < foot) for (const r of layout.rows) {
    const y = p.y + r.y + line(p.id)[1]
    pieces.push({ top: y - p.size * 0.78, bottom: y + p.size * 0.2, size: p.size, alone: layout.rows.length === 1 })
  }
  const edges: { a: number; b: number; y: number }[] = []
  const tall: { a: number; b: number; top: number; bottom: number }[] = []
  for (const a of upright) if (!a.rows && !a.frame && a.top < foot - 0.3) {
    const [t, b] = [a.top + point([0, a.top], [a.a, 0, a.b, 0])[1], a.bottom + point([0, a.bottom], [a.a, 0, a.b, 0])[1]]
    if (b - t < 2.5) edges.push({ a: a.a, b: a.b, y: t })
    else pieces.push({ top: t, bottom: b, size: 0, alone: false })
  }
  for (const p of text.paths) if (p.painted) for (const { box, curved } of p.subs) {
    if (curved || box[3] - box[1] < 4 || box[3] >= foot || box[3] - box[1] > text.crop.h * 0.86) continue
    tall.push({ a: box[0], b: box[2], top: box[1] + point([0, box[1]], [box[0], 0, box[2], 0])[1], bottom: box[3] + point([0, box[3]], [box[0], 0, box[2], 0])[1] })
  }
  let [start, end] = [body, limit]
  /** Where the table row that ends with this line begins; the line itself when it closes nothing. */
  const rowOf = (e: { a: number; b: number; y: number }) => {
const same = (x: typeof e) => Math.abs(x.a - e.a) < 3 && Math.abs(x.b - e.b) < 3
    const above = Math.max(...edges.filter((x) => x.y < e.y - 2.5 && same(x)).map((x) => x.y))
    return pieces.some((p) => p.top >= above - 0.5 && p.bottom <= e.y + 1.5) && above > start + (end - start) * 0.25 ? above : e.y
  }
  const bottom = Math.max(...pieces.map((p) => p.bottom), ...edges.map((e) => e.y))
  while (bottom > end + 0.5) {
    let b = Math.min(...pieces.filter((p) => p.bottom > end + 0.5 && p.top >= start - 0.5).map((p) => p.top), ...edges.filter((e) => e.y > end + 0.5).map(rowOf).filter((y) => y > start + 1))
    if (b === Infinity) break
    for (let more = true, n = 0; more && n < 200; n++) {
      more = false
      for (const p of pieces) if (p.top < b - 0.5 && p.bottom > b + 0.5) [b, more] = [p.top, true]
      // Table rows and boxes stay whole: break at one of their horizontal lines.
      for (const t of tall) {
        if (t.top > b - 1.2 || t.bottom < b + 1.2) continue
        const at = Math.max(...edges.filter((e) => e.y <= b + 0.5 && e.y > start + (end - start) * 0.25 && Math.min(e.b, t.b) - Math.max(e.a, t.a) > -1.5).map((e) => e.y), t.top > start + (end - start) * 0.25 ? t.top : -Infinity)
        if (at > -Infinity && at < b - 0.5) [b, more] = [at, true]
      }
      // A heading does not stay behind alone.
      const prev = pieces.filter((p) => p.bottom <= b + 0.5 && p.size).sort((x, y) => y.bottom - x.bottom)[0]
      const next = pieces.filter((p) => p.top >= b - 0.5 && p.size).sort((x, y) => x.top - y.top)[0]
      if (prev?.alone && next && prev.size > next.size * 1.12 && prev.top > start + (end - start) * 0.25) [b, more] = [prev.top, true]
    }
    // Something taller than the page, or nothing would be left on it.
    if (!(b > start + 1) || plan.breaks.length > 50) return planPush(text, edits, fonts, { ...flow, spill: false })
    plan.breaks.push(b)
    start = b
    end = b + (limit - top)
  }
  plan.strips = plan.breaks.map((b, i) => {
    const next = plan.breaks[i + 1] ?? Infinity
    const own = [...pieces.map((p) => [p.top, p.bottom]), ...edges.map((e) => [e.y, e.y])].filter(([t]) => t >= b - 0.5 && t < next - 0.5)
    return { lo: b - usual * (ASCENT - 0.78), hi: Math.max(...own.map((x) => x[1])) }
  })
  return plan
}

const median = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1] ?? 0
export const PAGE_NUMBER = /^[\s\-\u00ad–—·|.()[\]]*(?:page|p\.?|쪽|제)?\s*\d+(?:\s*(?:\/|of|쪽|페이지)\s*\d*)?[\s\-\u00ad–—·|.()[\]]*$/i
export const said = (l: TextLine) => l.chars.map((c) => c.ch).join('')

/** Page numbers and the like at the bottom of a page, when there is no other page to compare with. */
function guessFoot(atoms: Atom[], text: PageText): number {
  const low = text.crop.h * 0.86
  const byId = new Map(text.lines.map((l) => [l.id, l]))
  const all = atoms.filter((a) => !a.frame).sort((a, b) => a.top - b.top)
  const texts = all.filter((a) => a.rows)
  const last = texts[texts.length - 1]
  if (!last) return Infinity
  // Page numbers can stand rather high, on pages with wide margins.
  const above = Math.max(...texts.filter((a) => a !== last && a.top < last.top - 1).map((a) => a.bottom), 0)
  const apart = last.top - above > last.size * 1.8 && Math.abs((last.a + last.b) / 2 - text.crop.w / 2) < last.size * 2
  if (last.rows === 1 && (last.top > low || (last.top > text.crop.h * 0.72 && apart)) && PAGE_NUMBER.test(said(byId.get(last.lines[0])!))) return withRule(all, last.top, last.size)
  if (last.top < low) return Infinity
  let end = -Infinity
  let best = { gap: 0, top: Infinity, size: 0 }
  for (const a of all) {
    const size = a.size || last.size
    if (a.top > low && a.top - end > Math.max(best.gap, size * 2.2) && end > 0) best = { gap: a.top - end, top: a.top, size }
    end = Math.max(end, a.bottom)
  }
  return best.top
}
/** A rule right above the footer belongs to it, and so does what stands beside it. */
function withRule(atoms: Atom[], top: number, size: number): number {
  for (let more = true; more; ) {
    more = false
    for (const a of atoms) if (a.top < top - 0.1 && ((a.bottom > top + 0.5 && a.bottom - a.top < size * 2.5) || (!a.rows && a.bottom - a.top < 2.5 && top - a.bottom < size * 1.5))) [top, more] = [a.top, true]
  }
  return top
}

/** Header and footer of a page: what the page next to it shows at the same place, page numbers aside. */
export function fixedParts(text: PageText, other: PageText | null): { head?: number; foot?: number } {
  const h = text.crop.h
  const atoms = readAtoms(text, [1, 0], [0, 1], new Map()).filter((a) => !a.frame)
  const byId = new Map(text.lines.map((l) => [l.id, l]))
  const plain = (l: TextLine) => said(l).replace(/\d+/g, '#').replace(/\s+/g, '')
  const out: { head?: number; foot?: number } = {}
  if (!other || Math.abs(other.crop.h - h) > 2) return out
  const known = readAtoms(other, [1, 0], [0, 1], new Map())
  const again = atoms.filter((a) => {
    if (a.rows) {
      const l = byId.get(a.lines[0])!
      return other.lines.some((o) => Math.abs(o.y - l.y) < 2 && plain(o) === plain(l))
    }
    return known.some((o) => !o.rows && Math.abs(o.top - a.top) < 1 && Math.abs(o.bottom - a.bottom) < 1 && Math.abs(o.a - a.a) < 2 && Math.abs(o.b - a.b) < 2)
  })
  const heads = again.filter((a) => a.bottom < h * 0.16)
  // Only down to the first thing that differs.
  const first = Math.min(...atoms.filter((a) => !again.includes(a)).map((a) => a.top))
  const top = heads.filter((a) => a.bottom <= first + 0.5)
  if (top.some((a) => a.rows || a.bottom - a.top > 4)) out.head = Math.max(...top.map((a) => a.bottom))
  const end = Math.max(...atoms.filter((a) => !again.includes(a)).map((a) => a.bottom))
  const feet = again.filter((a) => a.top > h * 0.72 && a.top >= end - 0.5)
  if (feet.some((a) => a.rows)) out.foot = Math.min(...feet.map((a) => a.top))
  return out
}

/** Text in columns: nothing can be put above it that belongs to the page before. */
export function inColumns(text: PageText): boolean {
  const groups = new Map<string, string[]>()
  for (const p of findParagraphs(text)) for (const id of p.flow.lines) groups.set(id, p.flow.lines)
  const wide = readAtoms(text, [1, 0], [0, 1], groups).filter((a) => a.rows >= 3 && a.b - a.a >= a.size * 12)
  return wide.some((a) => wide.some((b) => b.a > a.b - 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > a.size * 2))
}

/** A line across the table row that the text stands in: at its height, all cells of the row end. */
function tableRule(atoms: Atom[], side: Atom[], old: number, next: number, top: number, left: number, right: number): number | null {
  const rules = atoms.filter((a) => !a.rows && a.bottom - a.top < 2.5 && a.b - a.a > 4 && a.bottom > old - 1 && a.top < next + 1).sort((a, b) => a.top - b.top)
  for (let i = 0; i < rules.length; i++) {
    const at = rules[i].top
    // Borders are often drawn cell by cell.
    const same = rules.filter((r) => Math.abs(r.top - at) < 1.2)
    if (!same.some((r) => Math.min(r.b, right) - Math.max(r.a, left) > (right - left) * 0.3)) continue
    const beside = side.filter((a) => a.top < at && a.bottom > top && same.some((r) => Math.min(r.b, a.b) - Math.max(r.a, a.a) > 0.5))
    if (beside.length && beside.every((a) => a.bottom <= at + 1.5)) return at
  }
  return null
}

function readAtoms(text: PageText, dir: Vec, down: Vec, groups: Map<string, string[]>): Atom[] {
  const out: Atom[] = []
  const height = Math.abs(dot([text.crop.w, text.crop.h], down))
  const add = (b: Bounds, more: Partial<Atom> = {}) => {
    const [[a, z], [top, bottom]] = [span(b, dir), span(b, down)]
    if (!(z >= a) || !(bottom >= top) || !Number.isFinite(a + z + top + bottom)) return
    out.push({ a, b: z, top, bottom, lines: [], size: 0, rows: 0, clip: Infinity, ...more })
  }
  const done = new Set<string>()
  for (const l of text.lines) {
    if (done.has(l.id)) continue
    const ids = groups.get(l.id) ?? [l.id]
    ids.forEach((id) => done.add(id))
    const group = text.lines.filter((k) => ids.includes(k.id))
    const b = group.map(boxOf)
    const clip = Math.min(...group.map((k) => span(k.styles[0].show.state.clip, down)[1]))
    add([Math.min(...b.map((k) => k[0])), Math.min(...b.map((k) => k[1])), Math.max(...b.map((k) => k[2])), Math.max(...b.map((k) => k[3]))], { lines: ids, size: l.size, rows: group.length, clip })
  }
  // Backgrounds and scans of the whole page are not in the way.
  for (const u of text.units) if (!u.inner && span(u.box, down)[1] - span(u.box, down)[0] < height * 0.6) add(u.box)
  for (const p of text.paths) {
    if (!p.painted) continue
    for (const { box, curved } of p.subs) {
      const [a, b] = span(box, dir)
      const [top, bottom] = span(box, down)
      if (curved ? bottom - top < height * 0.4 : bottom - top < 2) add(box)
      else if (b - a > 2) {
        // Of frames and backgrounds only the edges count: there may be room inside.
        for (const v of [top, bottom]) {
          out.push({ a, b, top: v, bottom: v, lines: [], size: 0, rows: 0, clip: Infinity, frame: bottom - top > height * 0.86 })
        }
      }
    }
  }
  // Text that cannot be edited still takes up room.
  return out
}
