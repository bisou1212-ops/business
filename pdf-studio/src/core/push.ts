import type { Bounds, PageText, TextLine } from './pageText'
import { findParagraphs, isParagraph, originalOf } from './paragraph'
import { type EditFonts, layoutEdit, type TextEdit } from './textEdit'

type Vec = [number, number]

/** What stands between two heights moves down, by less and less where there is room to give up. */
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
}

export interface PushPlan {
  /** How far a line of the original moves on the page. */
  line(id: string): Vec
  /** The same for any point or box; a box moves only when all of it does. */
  point(p: Vec, box?: Bounds): Vec
  /** Edits whose text has grown without room for what follows. */
  blocked: Set<string>
  empty: boolean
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

/** Works out what has to make way for paragraphs that have become longer. */
export function planPush(text: PageText, edits: TextEdit[] | undefined, fonts: EditFonts): PushPlan {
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

  const grown = (edits ?? []).flatMap((e) => {
    if (!e.flow?.push) return []
    const p = originalOf(text, e.line, e.flow.lines)
    if (!p || !isParagraph(p) || Math.max(Math.abs(p.dir[0]), Math.abs(p.dir[1])) < 0.9998) return []
    const l = layoutEdit(text, p, e, fonts)
    const row = l.rows[l.rows.length - 1]
    const size = Math.max(...e.chars.slice(row.from, row.to).map((c) => e.styles[c.s].size), 0) || p.size
    const y = dot([p.x, p.y], p.up) * -1
    const old = y + p.rows[p.rows.length - 1].y + p.size * DESCENT
    const now = y + row.y + size * DESCENT
    return now - old > 0.5 ? [{ e, p, y, old, now, start: l.start, width: l.width }] : []
  })
  grown.sort((a, b) => a.old - b.old)

  for (const { e, p, y, old, now, start, width } of grown) {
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
    let [from, to] = [-Infinity, Infinity]
    const nextOwn = Math.min(...words.filter((a) => over(a) && a.bottom > old + 1).map((a) => a.top), Infinity)
    const rule = tableRule(atoms, side, old, nextOwn, top, left, right)
    if (rule !== null) {
      cut = rule - 0.6
      content = Math.max(old, ...side.filter((a) => a.bottom <= rule + 0.5).map((a) => a.bottom))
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
    }
    const clip = Math.min(...p.chars.flatMap((c) => (c.glyph ? [span(c.glyph.show.state.clip, down)[1]] : [])))
    if (clip > old - size * DESCENT && clip < cut + 0.6) cut = Math.min(cut, clip - 0.01)

    // What begins right under the last line of the text goes along whole instead of being stretched.
    if (cut === old) cut = Math.min(cut, ...atoms.filter((a) => !a.rows && over(a) && a.top > old - size * DESCENT && a.top <= old).map((a) => a.top - 0.01))

    const mid = (a: Atom) => (a.top + a.bottom) / 2
    /** Shift so far of something at this height. */
    const before = (v: number, a = left, b = right) => moves.reduce((s, m) => (m.down[0] * down[0] + m.down[1] * down[1] > 0.99 && a >= m.from && b <= m.to ? s + step(m, v) : s), 0)
    let need = now - content - (before(cut + 0.7) - before((top + old) / 2))
    if (need <= 0.5) continue

    const inside = (a: Atom) => a.a >= from - 0.5 && a.b <= to + 0.5
    const below = atoms.filter((a) => !own(a) && (a.rows ? mid(a) : a.top) > cut && a.b > Math.max(from, -1e5) && a.a < Math.min(to, 1e5) && a.b > a.a)
    const now0 = (a: Atom) => before(mid(a), a.a, a.b)
    const page = Math.max(...span([0, 0, text.crop.w, text.crop.h], down))
    const wall = Math.min(...below.filter((a) => !inside(a)).map((a) => a.top), Infinity)
    const list = below.filter((a) => inside(a) && mid(a) < wall).sort((a, b) => a.top - b.top)
    // Room between things: [upper end, lower start] in the file, and how much of it can be used up.
    const least = Math.max(4, size * 0.6)
    const bands: { at: number; room: number }[] = []
    let last = content
    let lastNow = content + before((top + old) / 2)
    for (const a of list) {
      const s = now0(a)
      const room = a.top + s - lastNow - least
      if (room > 0) bands.push({ at: (last + a.top) / 2, room })
      if (a.bottom + s > lastNow) [last, lastNow] = [a.bottom, a.bottom + s]
    }
    const hidden = Math.min(...list.map((a) => a.clip).filter((c) => c > last + 0.5), Infinity)
    const end = wall < Infinity ? wall - least : Math.min(page - MARGIN, hidden)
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
      blocked.add(e.line)
      continue
    }
    const steps: [number, number][] = [[cut, need]]
    for (const u of used.sort((a, b) => a.at - b.at)) steps.push([Math.max(u.at, cut + 0.001), (need -= u.take) < 0.001 ? 0 : need])
    moves.push({ dir, down, from: from - 0.5, to: to + 0.5, steps })
  }
  lines.clear()
  return { line, point, blocked, empty: !moves.length }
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
          out.push({ a, b, top: v, bottom: v, lines: [], size: 0, rows: 0, clip: Infinity })
        }
      }
    }
  }
  // Text that cannot be edited still takes up room.
  return out
}
