import { type PDFContext, PDFDict, PDFName, type PDFObject, type PDFPageLeaf, PDFRef } from 'pdf-lib'
import type { Entry } from './lexer'
import { type Bounds, escapeName, type Glyph, latin, type PageText, type Scope, type Show } from './pageText'

const N = (s: string) => PDFName.of(s)
const f = (n: number) => String(+n.toFixed(5))
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

export interface Touched {
  resources: PDFDict | null
  /** Replacement text by operator index. */
  splices: Map<number, string>
  removed: Map<Show, Set<Glyph>>
  added: Map<Show, string[]>
  wraps: { from: number; to: number; before: string; after: string }[]
  bbox: Bounds | null
}

/** Changes to the content streams of one page, collected first and written at the end. */
export function streamsOf(ctx: PDFContext, leaf: PDFPageLeaf, text: PageText) {
  const touched = new Map<Scope, Touched>()
  const touch = (s: Scope) => {
    let t = touched.get(s)
    if (!t) touched.set(s, (t = { resources: null, splices: new Map(), removed: new Map(), added: new Map(), wraps: [], bbox: null }))
    return t
  }
  /** A private copy of the stream's resources, to add to without affecting other pages. */
  const resources = (s: Scope, kind: string) => {
    const t = touch(s)
    t.resources ??= s.resources ? s.resources.clone(ctx) : ctx.obj({})
    const old = t.resources.lookup(N(kind))
    const key = `${kind}!`
    const own = owned.get(t.resources) ?? new Map<string, PDFDict>()
    owned.set(t.resources, own)
    let d = own.get(key)
    if (!d) {
      d = old instanceof PDFDict ? old.clone(ctx) : (ctx.obj({}) as PDFDict)
      own.set(key, d)
      t.resources.set(N(kind), d)
    }
    return d
  }
  const owned = new Map<PDFDict, Map<string, PDFDict>>()
  const addResource = (s: Scope, kind: string, value: PDFObject) => {
    const d = resources(s, kind)
    for (const [k, v] of d.entries()) if (v === value) return k.decodeText()
    let i = 0
    while (d.has(N(`PSe${i}`))) i++
    d.set(N(`PSe${i}`), value)
    return `PSe${i}`
  }

  const finish = (dropped?: Set<PDFRef>) => {
    /** What is no longer drawn must not stay in the file under its old name. */
    const forget = (scope: Scope, t: Touched) => {
      if (!scope.resources || text.units.some((u) => u.inner && u.inner !== scope && u.inner.resources === scope.resources)) return
      const calls = (s: string) => [...s.matchAll(/\/([^\s/]+)\s+Do\b/g)].map((m) => m[1])
      const before = new Set<string>()
      const now = new Set([...t.splices.values(), ...t.wraps.flatMap((w) => [w.before, w.after])].flatMap(calls))
      scope.ops.forEach((o, i) => {
        const name = o.op === 'Do' && o.args[0]?.t === 'name' ? escapeName(o.args[0].v) : null
        if (name) (t.splices.has(i) ? before : now).add(name)
      })
      for (const name of before) {
        if (now.has(name)) continue
        const d = resources(scope, 'XObject')
        const ref = d.get(N(name))
        if (ref instanceof PDFRef) dropped?.add(ref)
        d.delete(N(name))
      }
    }
    // Forms from the inside out: each changed one is written as a copy used by this page alone.
    const depth = (s: Scope): number => (s.parent ? 1 + depth(s.parent) : 0)
    const queue = [...touched.keys()]
    while (queue.length) {
      queue.sort((a, b) => depth(a) - depth(b))
      const scope = queue.pop()!
      const t = touched.get(scope)!
      forget(scope, t)
      const stream = ctx.flateStream(splice(scope, t))
      if (!scope.parent) {
        leaf.set(N('Contents'), ctx.register(stream))
        if (t.resources) leaf.set(N('Resources'), t.resources)
        continue
      }
      for (const [k, v] of scope.form!.dict.entries()) if (!['Filter', 'DecodeParms', 'Length'].includes(k.decodeText())) stream.dict.set(k, v)
      if (t.resources) stream.dict.set(N('Resources'), t.resources)
      if (t.bbox) stream.dict.set(N('BBox'), ctx.obj(t.bbox))
      // Not shown in this part at all.
      if (touched.get(scope.parent)?.splices.get(scope.at) === '') continue
      if (!touched.has(scope.parent)) queue.push(scope.parent)
      const parent = touch(scope.parent)
      parent.splices.set(scope.at, `/${addResource(scope.parent, 'XObject', ctx.register(stream))} Do`)
    }
  }
  return { touched, touch, addResource, finish }
}

/** The original operator without the removed characters, followed by the new text. */
export function rewrite(show: Show, removed: Set<Glyph>, added: string[], raised?: { before: string; after: string }) {
  const { state, scope, index } = show
  const op = scope.ops[index]
  const out: string[] = []
  if (op.op === '"') out.push(`${f(state.tw)} Tw ${f(state.tc)} Tc`)
  if (op.op === "'" || op.op === '"') out.push('T*')
  const size = state.size || 1
  const items: string[] = []
  let kept = ''
  let skip = 0
  const flush = () => {
    if (kept) items.push(`<${kept}>`)
    kept = ''
  }
  for (const it of show.items) {
    if (typeof it === 'number') {
      flush()
      skip += it
    } else if (removed.has(it)) {
      flush()
      const { bytes, w } = it.code
      skip -= (w + (state.tc + (bytes.length === 1 && bytes[0] === 32 ? state.tw : 0)) / size) * 1000
    } else {
      if (skip) items.push(f(skip))
      skip = 0
      kept += hexOf(it.code.bytes)
    }
  }
  flush()
  if (skip) items.push(f(skip))
  if (raised) out.push(raised.before)
  out.push(`[${items.join(' ')}] TJ`)
  if (raised) out.push(raised.after)
  if (added.length) {
    // Text objects of their own, each with its own colour and so on; afterwards the text position is put back where it was.
    out.push('ET', ...added.map((a) => `q BT ${a} ET Q`), 'BT', `${show.tlm.map((n) => String(+n.toFixed(7))).join(' ')} Tm`)
    const back = (-show.end * 1000) / (size * (state.th || 1))
    if (Math.abs(back) > 0.001) out.push(`[${f(back)}] TJ`)
  }
  return out.join('\n')
}

/** Marked content can carry the words a second time, for copying and screen readers. */
export function hideOldText(scope: Scope, index: number, t: Touched) {
  const op = scope.ops[index]
  const props = op.args[1]
  if (!props || t.splices.has(index)) return
  const tag = latin(scope.bytes.subarray(op.args[0].s, op.args[0].e))
  if (props.t === 'dict') {
    const hit = props.v.filter((x: Entry) => x.key === 'ActualText' || x.key === 'Alt' || x.key === 'E')
    if (!hit.length) return
    const rest = props.v.filter((x) => !hit.includes(x)).map((x) => latin(scope.bytes.subarray(x.s, x.e)))
    t.splices.set(index, `${tag} <<${rest.join(' ')}>> BDC`)
  } else if (props.t === 'name') {
    const all = scope.resources?.lookup(N('Properties'))
    const d = all instanceof PDFDict ? all.lookup(N(props.v)) : undefined
    if (!(d instanceof PDFDict) || !d.has(N('ActualText'))) return
    const id = d.lookup(N('MCID'))
    t.splices.set(index, id ? `${tag} <</MCID ${id}>> BDC` : `${tag} BMC`)
  }
}

function splice(scope: Scope, { splices, wraps }: Touched) {
  const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
  const parts: Uint8Array[] = []
  let at = 0
  // [start, end) of the old bytes, and what takes their place.
  const cuts: [number, number, string][] = [...splices].map(([i, text]) => [scope.ops[i].s, scope.ops[i].e, text])
  for (const w of wraps) cuts.push([scope.ops[w.from].s, scope.ops[w.from].s, w.before], [scope.ops[w.to].e, scope.ops[w.to].e, w.after])
  // At the same place an insertion that ends something comes first, then one that begins something.
  cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [s, e, text] of cuts) {
    parts.push(scope.bytes.subarray(at, s), enc(` ${text} `))
    at = e
  }
  parts.push(scope.bytes.subarray(at))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
