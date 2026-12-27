import { type PDFContext, PDFArray, PDFDict, PDFName, PDFNumber, type PDFObject, type PDFPageLeaf } from 'pdf-lib'
import { apply, applyVec, invert, type Matrix, mul } from './geometry'
import type { Op } from './lexer'
import { type Bounds, latin, type PageText, type Scope, type Show, type Unit } from './pageText'
import type { Shift } from './pictures'
import type { PushPlan } from './push'

type Vec = [number, number]
const N = (s: string) => PDFName.of(s)
const f = (n: number) => String(+n.toFixed(5))
const near = (a: Vec, b: Vec) => Math.abs(a[0] - b[0]) < 0.002 && Math.abs(a[1] - b[1]) < 0.002
const zero = (v: Vec) => near(v, [0, 0])
const corners = ([x1, y1, x2, y2]: Bounds): Vec[] => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]
const middle = (b: Bounds): Vec => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]

export interface PushedOps {
  /** Text put before and after an operator. */
  wrap(scope: Scope, from: number, to: number, before: string, after: string): void
  replace(scope: Scope, index: number, text: string): void
  bbox(scope: Scope, box: Bounds): void
  /** Takes all characters of an operator out of the file. */
  remove(show: Show): void
  /** For a picture that has been changed: how far it moves, or null when it is not in this part. */
  picture(unit: Unit, shift: Shift | null): void
}

/** Which part of a page that runs over is wanted: 0 for what stays on it. */
const slicer = (plan: PushPlan, part: number, tall: number) => {
  /** Shift at the end of the content: what is clipped at the foot of the page shows on the next. */
  const most = plan.point([0, Math.min(plan.foot - 0.3, tall)])[1]
  const at = (y: number, box?: Bounds) => y + plan.point([box ? box[0] : 0, y], box)[1]
  const fixed = (b: Bounds) => b[3] >= plan.foot - 0.3 || b[3] - b[1] > tall * 0.86
  return {
    at,
    fixed,
    /** For clipping, which must leave room for everything that has moved. */
    loose: (y: number, box?: Bounds) => (y >= plan.foot - 0.3 ? y + Math.max(0, most) : at(y, box)),
    here: (y: number) => plan.strip(y) === part,
    /** Whether something drawn is left out of this part. */
    drop: (b: Bounds) => {
      if (fixed(b)) return part > 0
      const [t, e] = [at(b[1], b), at(b[3], b)]
      // A rule at the break closes the one part and opens the other.
      if (e - t < 2.5) return ![t - 1.5, t, t + 1.5].some((y) => plan.strip(y) === part)
      return plan.strip(e - 0.6) < part || plan.strip(t + 0.6) > part
    },
    clamp: (y: number) => Math.max(part ? plan.breaks[part - 1] : -Infinity, Math.min(plan.breaks[part] ?? Infinity, y)),
  }
}

/**
 * Moves pictures, rules, clipping and text that is not edited itself. Only the operators concerned
 * change. Returns how far to move text written anew at a place in the stream.
 */
export function pushContent(text: PageText, plan: PushPlan, base: Matrix, out: PushedOps, part: number, own: Set<string>, places: Map<Unit, Bounds | null>) {
  const cut = plan.breaks.length ? slicer(plan, part, text.crop.h) : null
  /** Forms moved as a whole; nothing inside them needs to change. */
  const whole = new Map<Scope, Vec | null>()
  const carrier = (s: Scope | null): Scope | null => (!s || whole.has(s) ? s : carrier(s.parent))
  const carried = (s: Scope | null) => !!carrier(s)

  const same = (b: Bounds): Vec | null => {
    const all = corners(b).map((c) => plan.point(c, b))
    return all.every((v) => near(v, all[0])) ? all[0] : null
  }
  const unit = (u: Unit) => {
    const box = places.get(u)
    if (box === null) return
    if (box) {
      const by = carrier(u.scope)
      if (by) {
        const v = whole.get(by)
        return out.picture(u, v ? { v, carrier: by } : null)
      }
      const y = cut && !cut.fixed(box) ? cut.at((box[1] + box[3]) / 2, box) : 0
      if (cut && (cut.fixed(box) ? part > 0 : !cut.here(y))) return out.picture(u, null)
      return out.picture(u, { v: plan.point(middle(box), box), carrier: null })
    }
    if (carried(u.scope) || !(u.box[2] > u.box[0]) || !(u.box[3] > u.box[1])) return
    const v = same(u.box)
    if (cut) {
      const across = u.inner && (cut.fixed(u.box) || plan.strip(cut.at(u.box[1], u.box) + 0.5) !== plan.strip(cut.at(u.box[3], u.box) - 0.5))
      if (across) {
        if (!u.bbox) return
        const m = mul(base, u.bbox.ctm)
        const pts = corners(u.bbox.box).flatMap((c) => {
          const p = apply(m, c)
          return [c, apply(invert(m), [p[0], cut.loose(p[1])])]
        })
        return out.bbox(u.inner!, [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))])
      }
      if (cut.fixed(u.box) ? part > 0 : !cut.here(cut.at((u.box[1] + u.box[3]) / 2, u.box))) {
        for (let i = u.from; i <= u.to; i++) out.replace(u.scope, i, '')
        if (u.inner) whole.set(u.inner, null)
        return
      }
    }
    if (v && !zero(v)) {
      const m = mul(base, u.ctm)
      if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) return
      const [x, y] = applyVec(invert(m), v)
      out.wrap(u.scope, u.from, u.to, `1 0 0 1 ${f(x)} ${f(y)} cm`, `1 0 0 1 ${f(-x)} ${f(-y)} cm`)
      if (u.inner) whole.set(u.inner, v)
    } else if (!v && u.inner && u.bbox) {
      // The form reaches from above into the part that moves: its frame grows along.
      const m = mul(base, u.bbox.ctm)
      const page = corners(u.bbox.box).map((c) => apply(m, c))
      const pts = page.map((p) => {
        const d = plan.point(p)
        return apply(invert(m), [p[0] + d[0], p[1] + d[1]])
      })
      out.bbox(u.inner, [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))])
    }
  }
  // Outer forms come before what they contain.
  text.units.forEach(unit)

  for (const p of text.paths) {
    if (carried(p.scope)) continue
    const m = mul(base, p.ctm)
    if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) continue
    const inv = invert(m)
    const still = !!cut && (cut.fixed(p.box) || p.box[3] - p.box[1] < 2.5)
    if (cut && p.painted && cut.drop(p.box)) out.replace(p.scope, p.paint, 'n')
    const boxed = (c: Vec[]): Bounds => [Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))]
    for (const i of p.ops) {
      const op = p.scope.ops[i]
      const n = op.args.flatMap((a) => (a.t === 'num' ? [a.v] : []))
      const move = (x: number, y: number): Vec => {
        const at = apply(m, [x, y])
        const v = plan.point(at, p.box)
        if (cut) v[1] = (!p.painted ? (part ? cut.loose(at[1], p.box) : at[1] + v[1]) : still ? at[1] + v[1] : cut.clamp(at[1] + v[1])) - at[1]
        const [dx, dy] = applyVec(inv, v)
        return [x + dx, y + dy]
      }
      if (op.op === 're') {
        const old: Vec[] = [[n[0], n[1]], [n[0] + n[2], n[1]], [n[0] + n[2], n[1] + n[3]], [n[0], n[1] + n[3]]]
        if (cut && p.painted && !still && cut.drop(boxed(old.map((q) => apply(m, q))))) {
          // Nothing of it is drawn here, but it may belong to a path of which other pieces are.
          out.replace(p.scope, i, `${f(n[0])} ${f(n[1])} m`)
          continue
        }
        const c = old.map(([x, y]) => move(x, y))
        if (c.every((v, k) => near(v, old[k]))) continue
        const straight = near([c[0][0], c[1][1]], [c[3][0], c[0][1]]) && near([c[1][0], c[2][1]], [c[2][0], c[3][1]])
        out.replace(p.scope, i, straight ? `${[...c[0], c[2][0] - c[0][0], c[2][1] - c[0][1]].map(f).join(' ')} re` : `${c.map((v, k) => `${v.map(f).join(' ')} ${k ? 'l' : 'm'}`).join(' ')} h`)
      } else {
        const v: number[] = []
        for (let k = 0; k + 1 < n.length; k += 2) v.push(...move(n[k], n[k + 1]))
        if (v.some((x, k) => Math.abs(x - n[k]) > 0.002)) out.replace(p.scope, i, `${v.map(f).join(' ')} ${op.op}`)
      }
    }
  }

  const lineOf = new Map<Show, string>()
  const lineAt = new Map(text.lines.map((l) => [l.id, l.y]))
  for (const l of text.lines) for (const g of [...l.chars.flatMap((c) => c.glyph ?? []), ...l.extra]) lineOf.set(g.show, l.id)
  for (const s of text.shows) {
    if (carried(s.scope)) continue
    const first = s.items.find((x) => typeof x !== 'number')
    if (!first) continue
    const id = lineOf.get(s)
    const v = id ? plan.line(id) : plan.point([first.x, first.y])
    if (cut && !(id && own.has(id))) {
      const y = id ? lineAt.get(id)! : first.y
      if (y >= plan.foot ? part > 0 : !cut.here(y + v[1] - 1)) {
        out.remove(s)
        continue
      }
    }
    if (zero(v)) continue
    // Text rise moves the letters and nothing else, even where their exact place is uncertain.
    const page = mul(base, s.state.ctm)
    const across = applyVec(mul(page, s.tm), [0, 1])
    const long = Math.hypot(...across)
    const up = (v[0] * across[0] + v[1] * across[1]) / (long * long || 1)
    if (Math.hypot(v[0] - up * across[0], v[1] - up * across[1]) < 0.01) out.wrap(s.scope, s.index, s.index, `${f(s.state.rise + up)} Ts`, `${f(s.state.rise)} Ts`)
    else if (!s.lost) {
      const d = applyVec(invert(page), v)
      const at = (t: Matrix) => `${[...t.slice(0, 4), t[4] + d[0], t[5] + d[1]].map((n) => String(+n.toFixed(7))).join(' ')} Tm`
      const op: Op = s.scope.ops[s.index]
      const shown = op.args.filter((a) => a.t === 'str' || a.t === 'arr').map((a) => latin(s.scope.bytes.subarray(a.s, a.e)))[0]
      const back = (-s.end * 1000) / ((s.state.size || 1) * (s.state.th || 1))
      const spacing = op.op === '"' ? `${f(s.state.tw)} Tw ${f(s.state.tc)} Tc ` : ''
      out.replace(s.scope, s.index, `${spacing}${at(s.tm)} ${shown} ${op.op === 'TJ' ? 'TJ' : 'Tj'} ${s.tlm.map((n) => String(+n.toFixed(7))).join(' ')} Tm [${f(back)}] TJ`)
    }
  }
  return (show: Show, line: string): Vec => (carried(show.scope) ? [0, 0] : plan.line(line))
}

/**
 * Links, highlights and form fields sit on top of the page and have places of their own.
 * Returns those that belong to other parts of the page.
 */
export function pushAnnotations(ctx: PDFContext, leaf: PDFPageLeaf, plan: PushPlan, base: Matrix, part: number): Map<number, PDFObject[]> {
  const away = new Map<number, PDFObject[]>()
  const list = leaf.lookup(N('Annots'))
  if (!(list instanceof PDFArray)) return away
  const stay = PDFArray.withContext(ctx)
  for (let i = 0; i < list.size(); i++) {
    const a = list.lookup(i)
    let to = 0
    const keep = () => {
      if (to === part) stay.push(list.get(i))
      else away.set(to, [...(away.get(to) ?? []), list.get(i)])
    }
    if (!(a instanceof PDFDict)) {
      keep()
      continue
    }
    const r = numbers(ctx, a.get(N('Rect')))
    if (r?.length !== 4) {
      keep()
      continue
    }
    const pts = corners(r as Bounds).map((c) => apply(base, c))
    const box: Bounds = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]
    const v = plan.point(middle(box), box)
    if (box[1] < plan.foot - 0.3) to = plan.strip(middle(box)[1] + v[1])
    keep()
    if (zero(v)) continue
    const [dx, dy] = applyVec(invert(base), v)
    shiftAnnotation(ctx, a, dx, dy)
  }
  if (away.size) leaf.set(N('Annots'), stay)
  return away
}

const numbers = (ctx: PDFContext, o: PDFObject | undefined) => {
  const a = ctx.lookup(o)
  if (!(a instanceof PDFArray)) return null
  const v = a.asArray().map((x) => ctx.lookup(x))
  return v.every((x) => x instanceof PDFNumber) ? v.map((x) => (x as PDFNumber).asNumber()) : null
}

export function shiftAnnotation(ctx: PDFContext, a: PDFDict, dx: number, dy: number) {
  const moved = (n: number[]) => ctx.obj(n.map((x, k) => x + (k % 2 ? dy : dx)))
  for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
    const n = numbers(ctx, a.get(N(key)))
    if (n) a.set(N(key), moved(n))
  }
  const ink = a.lookup(N('InkList'))
  if (ink instanceof PDFArray) a.set(N('InkList'), ctx.obj(ink.asArray().map((p) => moved(numbers(ctx, p) ?? []))))
}
