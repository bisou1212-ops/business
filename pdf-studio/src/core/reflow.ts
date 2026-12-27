import { apply, applyVec, invert, rotation } from './geometry'
import { markRoom } from './marks'
import type { PageText } from './pageText'
import { withPictures } from './pictures'
import { fixedParts, inColumns, planPush, type PushPlan } from './push'
import type { EditFonts } from './textEdit'
import { type Carry, type Obj, type Page, uid } from './types'

/** The original text of a page, or null while it is not loaded. */
export type TextOf = (p: Page) => PageText | null

export interface Reflowed {
  pages: Page[]
  /** A page that has to be read before the rest can be worked out. */
  missing?: Page
}

const clean = (p: Page): Page => ({ id: p.id, src: p.src, index: p.index, width: p.width, height: p.height, baseRotate: p.baseRotate, rotate: 0, objects: [], edits: p.edits, ...(p.pictures ? { pictures: p.pictures } : {}), form: p.form, flow: without(p.flow, 'carry') })
function without(flow: Page['flow'], ...keys: (keyof NonNullable<Page['flow']>)[]): Page['flow'] {
  if (!flow) return undefined
  const f = { ...flow }
  for (const k of keys) delete f[k]
  return Object.keys(f).length ? f : undefined
}
/** Room for text that is moved: within what is shown of the page, and clear of added headers and footers. */
function roomOf(p: Page, text: PageText): { roof?: number; floor?: number; foot?: number } {
  const marks = markRoom(p)
  if (!p.trim || (p.baseRotate + p.rotate) % 360) return marks
  const [top, end] = [p.trim.y, p.trim.y + p.trim.h]
  // A footer that was cut off stays where it is.
  const foot = Math.min(...text.lines.map((l) => l.y - l.size * 0.9).filter((y) => y > end - 2))
  return { ...(top > 1 ? { roof: top + 4 } : {}), floor: end - 6, ...marks, ...(foot < Infinity ? { foot } : {}) }
}
export const planOf = (p: Page, text: PageText, fonts: EditFonts) => planPush(withPictures(text, p.pictures), p.edits, fonts, p.flow)

/**
 * After the text of page `id` has changed: puts what does not fit on the page behind it, moves that
 * page's own content down, and so on. Pages that cannot take anything get a new page before them.
 */
export function reflow(before: Page[], pages: Page[], id: string, textOf: TextOf, fonts: EditFonts): Reflowed {
  const out = [...pages]
  const queue = [id]
  const touched = new Set<string>()
  let missing: Page | undefined
  for (let n = 0; queue.length && n < 2000; n++) {
    const at = out.findIndex((p) => p.id === queue[0])
    const cur = out[at]
    queue.shift()
    if (!cur?.src) continue
    const read = textOf(cur)
    if (!read) return { pages, missing: cur }
    touched.add(cur.id)
    const text = withPictures(read, cur.pictures)

    // Everything this page has given away comes back first.
    const freed = new Set<string>()
    const old = new Map<string, Page>()
    for (let i = out.length - 1; i >= 0; i--) {
      const p = out[i]
      if (p.flow?.carry?.from !== cur.id) continue
      touched.add(p.id)
      old.set(`${p.flow.carry.part}`, p)
      if (p.flow.auto) out.splice(i, 1)
      else {
        out[i] = { ...p, flow: without(p.flow, 'carry', 'down', 'head') }
        freed.add(p.id)
      }
    }
    const here = out.findIndex((p) => p.id === cur.id)
    const next = out[here + 1] as Page | undefined
    // The page behind only matters once something runs over.
    let plan = planPush(text, cur.edits, fonts, { ...without(cur.flow, 'roof', 'floor'), ...roomOf(cur, text), spill: true })
    let flow = without(cur.flow, 'spill', 'foot', 'roof', 'floor')
    if (plan.breaks.length) {
      const near = next?.src ? next : out[here - 1]
      const other = near?.src ? textOf(near) : null
      if (near?.src && !other) return { pages, missing: near }
      const { foot } = fixedParts(text, other)
      const room = roomOf(cur, text)
      flow = { ...flow, ...room, spill: true, ...(foot === undefined ? {} : { foot: Math.min(foot, room.foot ?? foot) }) }
      plan = planPush(text, cur.edits, fonts, flow)
      if (!plan.breaks.length) flow = without(flow, 'spill', 'roof', 'floor')
    }
    out[here] = { ...out[here], flow }
    if (!flow) delete out[here].flow

    const snap = clean(out[here])
    const parts = plan.strips.map((s, i): Carry => ({ from: cur.id, page: snap, part: i + 1, lo: s.lo, hi: s.hi, at: plan.top }))
    const last = parts[parts.length - 1]
    let into: Page | null = null
    if (last && next?.src && !next.flow?.carry && Math.abs(next.width - cur.width) < 1 && Math.abs(next.height - cur.height) < 1 && (next.baseRotate + next.rotate) % 360 === (cur.baseRotate + cur.rotate) % 360) {
      const t = textOf(next)
      if (!t) return { pages, missing: next }
      into = take(next, t, last, text, fonts)
    }
    const added = (into ? parts.slice(0, -1) : parts).map((carry): Page => {
      // The same page as before, so that it does not flicker and keeps what was put on it.
      const had = old.get(`${carry.part}`)
      const same = had?.flow?.auto ? had : null
      const p: Page = { id: same?.id ?? uid(), src: null, index: 0, width: cur.width, height: cur.height, baseRotate: 0, rotate: ((cur.baseRotate + cur.rotate) % 360) as Page['rotate'], objects: same?.objects ?? [], flow: { auto: true, carry }, ...(cur.trim ? { trim: cur.trim } : {}), ...(cur.marks ? { marks: cur.marks } : {}), ...(cur.watermark ? { watermark: cur.watermark } : {}) }
      touched.add(p.id)
      return p
    })
    if (into) {
      out[here + 1] = into
      touched.add(into.id)
      const was = pages.find((p) => p.id === into.id)
      // Its own content only has to be worked out again when it has to move by a different distance.
      if (!was || was.flow?.down !== into.flow!.down || was.flow?.head !== into.flow!.head) queue.push(into.id)
      else {
        out[here + 1] = { ...into, flow: { ...into.flow, ...was.flow, carry: into.flow!.carry } }
        freed.delete(into.id)
      }
      freed.delete(into.id)
    }
    out.splice(here + 1, 0, ...added)
    queue.push(...freed)
  }
  for (const [i, p] of out.entries()) if (p.flow === undefined && 'flow' in p) {
    out[i] = { ...p }
    delete out[i].flow
  }
  return { pages: moveObjects(before, out, touched, textOf, fonts), missing }
}

/** The page with the overflow of another above its own content, or null when that cannot be done. */
function take(page: Page, read: PageText, carry: Carry, from: PageText, fonts: EditFonts): Page | null {
  const text = withPictures(read, page.pictures)
  // Scans, sideways text and columns cannot simply move down.
  if (text.units.some((u) => !u.inner && u.box[3] - u.box[1] > text.crop.h * 0.6 && u.box[2] - u.box[0] > text.crop.w * 0.6)) return null
  if (text.lines.some((l) => l.dir[0] < 0.99 && l.y < text.crop.h * 0.8 && l.width > l.size * 4) || inColumns(text)) return null
  const fixed = { ...fixedParts(text, from), ...roomOf(page, text) }
  const base = planPush(text, page.edits, fonts, fixed)
  const first = text.lines.filter((l) => l.y > base.body && l.y < base.foot).sort((a, b) => a.y - b.y)[0]
  // The distance to what follows: that of two paragraphs.
  const at = base.body < text.crop.h ? base.top : carry.at
  const down = Math.max(0, at + carry.hi - carry.lo + (first ? Math.max(first.size * 0.9, 4) : 0) - base.body)
  if (down > (base.limit - base.body) * 0.95) return null
  const flow = { ...fixed, down, spill: true, carry: { ...carry, at } }
  if (planPush(text, page.edits, fonts, flow).failed) return null
  return { ...page, flow }
}

interface Laid {
  text: PageText
  plan: PushPlan
}

/** Objects the user has added stay with the content they were put on, also across pages. */
function moveObjects(before: Page[], after: Page[], touched: Set<string>, textOf: TextOf, fonts: EditFonts): Page[] {
  const olds = before.filter((p) => touched.has(p.id) && p.objects.length)
  if (!olds.length) return after
  const cache = new Map<Page, Laid | null>()
  const laid = (p: Page): Laid | null => {
    let l = cache.get(p)
    if (l === undefined) {
      const text = p.src ? textOf(p) : null
      cache.set(p, (l = text && { text, plan: planOf(p, text, fonts) }))
    }
    return l
  }
  /** Undoes a plan: the point in the file that is shown at `at`. */
  const back = (plan: PushPlan, at: [number, number]): [number, number] => {
    if (at[1] >= plan.foot) return at
    let home = at
    for (let i = 0; i < 6; i++) {
      const d = plan.point(home)
      home = [at[0] - d[0], at[1] - d[1]]
    }
    const d = plan.point(home)
    return Math.hypot(home[0] + d[0] - at[0], home[1] + d[1] - at[1]) > 0.01 ? at : home
  }
  const objects = new Map(after.map((p) => [p.id, touched.has(p.id) ? ([] as Obj[]) : p.objects]))
  for (const p of olds) {
    const m = rotation(0, p.width, p.height)
    for (const o of p.objects) {
      const r = rotation(o.frame, p.width, p.height)
      const at = apply(invert(r), [o.x + o.w / 2, o.y + o.h / 2]) as [number, number]
      const c = p.flow?.carry
      let owner = p.id
      let now: [number, number] = at
      const inCarry = c && at[1] >= c.at - 2 && at[1] <= c.at + c.hi - c.lo + 2 && after.some((q) => q.id === c.from)
      const source = inCarry ? laid(c.page) : laid(p)
      let to = p.id
      if (source) {
        const home = back(source.plan, inCarry ? [at[0], at[1] - c.at + c.lo] : at)
        if (inCarry) owner = c.from
        const page = after.find((q) => q.id === owner)
        const next = page && laid(page)
        if (next) {
          const d = next.plan.point(home)
          now = [home[0] + d[0], home[1] + d[1]]
          to = owner
          const part = home[1] >= next.plan.foot ? 0 : next.plan.strip(now[1])
          const seat = part ? after.find((q) => q.flow?.carry?.from === owner && q.flow.carry.part === part) : null
          if (seat) {
            to = seat.id
            now = [now[0], now[1] - seat.flow!.carry!.lo + seat.flow!.carry!.at]
          }
        }
      }
      // Its page was only there for the overflow: stay close to where that came from.
      if (!objects.has(to)) to = objects.has(c?.from ?? '') ? c!.from : after[Math.min(before.indexOf(p), after.length - 1)].id
      const [dx, dy] = applyVec(r, applyVec(m, [now[0] - at[0], now[1] - at[1]]))
      const moved = Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001 ? o : { ...o, x: o.x + dx, y: o.y + dy }
      if (moved !== o && 'rects' in moved) moved.rects = moved.rects.map(([x, y, w, h]) => [x + dx, y + dy, w, h])
      objects.get(to)!.push(moved)
    }
  }
  return after.map((p) => {
    const list = objects.get(p.id)!
    return list.length === p.objects.length && list.every((o, i) => o === p.objects[i]) ? p : { ...p, objects: list }
  })
}
