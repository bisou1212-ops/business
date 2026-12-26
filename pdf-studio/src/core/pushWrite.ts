import { type PDFContext, PDFArray, PDFDict, PDFName, PDFNumber, type PDFObject, type PDFPageLeaf } from 'pdf-lib'
import { apply, applyVec, invert, type Matrix, mul } from './geometry'
import type { Op } from './lexer'
import { type Bounds, latin, type PageText, type Scope, type Show, type Unit } from './pageText'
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
}

/**
 * Moves pictures, rules, clipping and text that is not edited itself. Only the operators concerned
 * change. Returns how far to move text written anew at a place in the stream.
 */
export function pushContent(text: PageText, plan: PushPlan, base: Matrix, out: PushedOps) {
  /** Forms moved as a whole; nothing inside them needs to change. */
  const whole = new Set<Scope>()
  const carried = (s: Scope | null): boolean => !!s && (whole.has(s) || carried(s.parent))

  const same = (b: Bounds): Vec | null => {
    const all = corners(b).map((c) => plan.point(c, b))
    return all.every((v) => near(v, all[0])) ? all[0] : null
  }
  const unit = (u: Unit) => {
    if (carried(u.scope) || !(u.box[2] > u.box[0]) || !(u.box[3] > u.box[1])) return
    const v = same(u.box)
    if (v && !zero(v)) {
      const m = mul(base, u.ctm)
      if (Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) return
      const [x, y] = applyVec(invert(m), v)
      out.wrap(u.scope, u.from, u.to, `1 0 0 1 ${f(x)} ${f(y)} cm`, `1 0 0 1 ${f(-x)} ${f(-y)} cm`)
      if (u.inner) whole.add(u.inner)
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
    for (const i of p.ops) {
      const op = p.scope.ops[i]
      const n = op.args.flatMap((a) => (a.t === 'num' ? [a.v] : []))
      const move = (x: number, y: number): Vec => {
        const at = apply(m, [x, y])
        const [dx, dy] = applyVec(inv, plan.point(at, p.box))
        return [x + dx, y + dy]
      }
      if (op.op === 're') {
        const old: Vec[] = [[n[0], n[1]], [n[0] + n[2], n[1]], [n[0] + n[2], n[1] + n[3]], [n[0], n[1] + n[3]]]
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
  for (const l of text.lines) for (const g of [...l.chars.flatMap((c) => c.glyph ?? []), ...l.extra]) lineOf.set(g.show, l.id)
  for (const s of text.shows) {
    if (carried(s.scope)) continue
    const first = s.items.find((x) => typeof x !== 'number')
    if (!first) continue
    const id = lineOf.get(s)
    const v = id ? plan.line(id) : plan.point([first.x, first.y])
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

/** Links, highlights and form fields sit on top of the page and have places of their own. */
export function pushAnnotations(ctx: PDFContext, leaf: PDFPageLeaf, plan: PushPlan, base: Matrix) {
  const list = leaf.lookup(N('Annots'))
  if (!(list instanceof PDFArray)) return
  const numbers = (o: PDFObject | undefined) => {
    const a = ctx.lookup(o)
    if (!(a instanceof PDFArray)) return null
    const v = a.asArray().map((x) => ctx.lookup(x))
    return v.every((x) => x instanceof PDFNumber) ? v.map((x) => (x as PDFNumber).asNumber()) : null
  }
  for (let i = 0; i < list.size(); i++) {
    const a = list.lookup(i)
    if (!(a instanceof PDFDict)) continue
    const r = numbers(a.get(N('Rect')))
    if (r?.length !== 4) continue
    const pts = corners(r as Bounds).map((c) => apply(base, c))
    const box: Bounds = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]
    const v = plan.point(middle(box), box)
    if (zero(v)) continue
    const [dx, dy] = applyVec(invert(base), v)
    const moved = (n: number[]) => ctx.obj(n.map((x, k) => x + (k % 2 ? dy : dx)))
    a.set(N('Rect'), moved(r))
    for (const key of ['QuadPoints', 'Vertices', 'L', 'CL']) {
      const n = numbers(a.get(N(key)))
      if (n) a.set(N(key), moved(n))
    }
    const ink = a.lookup(N('InkList'))
    if (ink instanceof PDFArray) a.set(N('InkList'), ctx.obj(ink.asArray().map((p) => moved(numbers(p) ?? []))))
  }
}
