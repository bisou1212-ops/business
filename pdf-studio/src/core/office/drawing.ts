import { type BodyEnv, drawBody, drawBox, layoutBody } from './body'
import { drawChart } from './chart'
import { outline, textBox } from './geometry'
import { type Picture, rectPath, type Seg, type Sheet } from './pdf'
import { color, type Color, type ColorMap, type Ctx, type Paint, paint, type Pen, pen } from './theme'
import { at, type El, flag, kid, kids, n, num } from './xml'

export const EMU = 12700
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** From the coordinates of a group to points on the page. */
export interface Frame {
  sx: number
  sy: number
  dx: number
  dy: number
}
export const PAGE: Frame = { sx: 1 / EMU, sy: 1 / EMU, dx: 0, dy: 0 }

export interface DrawEnv {
  ctx: Ctx
  map: ColorMap
  part: string
  /** What a placeholder takes over from its layout, weakest first. */
  inherit?: (sp: El) => El[]
  /** Text settings for the text of a shape. */
  body: (sp: El, own: { color?: string }) => BodyEnv
  /** Text of shapes in Word, which is made of paragraphs of its own. */
  words?: (s: Sheet, content: El, bodyPr: El | null, box: Box, own: { color?: string }) => void
  /** Whether to draw a shape at all. */
  skip?: (sp: El) => boolean
  /** Fill of the group around, for shapes that share it. */
  group?: El | null
}

export const place = (f: Frame, xfrm: El | null): (Box & { rot: number; flipH: boolean; flipV: boolean }) | null => {
  const [off, ext] = [kid(xfrm, 'off'), kid(xfrm, 'ext')]
  if (!off || !ext) return null
  return { x: n(off, 'x') * f.sx + f.dx, y: n(off, 'y') * f.sy + f.dy, w: n(ext, 'cx') * f.sx, h: n(ext, 'cy') * f.sy, rot: n(xfrm, 'rot') / 60000, flipH: /^(1|true)$/.test(xfrm!.attrs.flipH ?? ''), flipV: /^(1|true)$/.test(xfrm!.attrs.flipV ?? '') }
}

export function fillPath(s: Sheet, env: Pick<DrawEnv, 'ctx' | 'part'>, path: Seg[], box: Box, p: Paint) {
  s.save()
  s.alpha(p.alpha)
  if (p.picture) {
    s.clip(path)
    picture(s, env, p.picture, box)
  } else if (p.fill) s.fill(path, p.fill, true)
  s.restore()
}
/** Draws the picture of a `blipFill` into a box. */
export function picture(s: Sheet, env: Pick<DrawEnv, 'ctx' | 'part'>, fill: El, box: Box) {
  const blip = kid(fill, 'blip')
  const id = blip?.attrs['r:embed']
  const rel = id ? env.ctx.opc.rels(env.part).get(id) : undefined
  const img = rel && !rel.external ? env.ctx.picture(rel.target) : null
  if (!img) {
    missing(s, env.ctx, box)
    return
  }
  const src = kid(fill, 'srcRect')
  const c = (['l', 't', 'r', 'b'] as const).map((k) => n(src, k) / 100000) as [number, number, number, number]
  const alpha = num(kid(blip, 'alphaModFix')?.attrs.amt)
  s.save()
  if (alpha !== undefined) s.alpha(alpha / 100000)
  const tile = kid(fill, 'tile')
  const inset = kid(kid(fill, 'stretch'), 'fillRect')
  if (tile) tiles(s, img, box, n(tile, 'sx', 100000) / 100000, n(tile, 'sy', 100000) / 100000)
  else {
    const [l, t, r, b] = (['l', 't', 'r', 'b'] as const).map((k) => n(inset, k) / 100000)
    s.image(img, box.x + l * box.w, box.y + t * box.h, box.w * (1 - l - r), box.h * (1 - t - b), c[0] + c[2] < 1 && c[1] + c[3] < 1 ? c : undefined)
  }
  s.restore()
}
function tiles(s: Sheet, img: Picture, box: Box, sx: number, sy: number) {
  const [w, h] = [Math.max(4, img.width * 0.75 * sx), Math.max(4, img.height * 0.75 * sy)]
  if ((box.w / w) * (box.h / h) > 2000) return s.image(img, box.x, box.y, box.w, box.h)
  for (let y = box.y; y < box.y + box.h; y += h) for (let x = box.x; x < box.x + box.w; x += w) s.image(img, x, y, w, h)
}
/** Stands in for a picture that cannot be shown. */
export function missing(s: Sheet, ctx: Ctx, box: Box, what: 'picture' | 'chart' | 'object' = 'picture') {
  ctx.lost.add(what)
  if (box.w < 3 || box.h < 3) return
  s.stroke(rectPath(box.x, box.y, box.w, box.h), { color: '#a0a0a0', width: 0.5, dash: [3, 2] })
}

/** Ends of a line: arrows and the like. */
function ends(s: Sheet, path: Seg[], p: Pen) {
  const pts = path.filter((q) => q[0] !== 'Z').map((q) => q.slice(1) as number[])
  if (pts.length < 2) return
  const flat = pts.flatMap((q) => Array.from({ length: q.length / 2 }, (_, i) => [q[i * 2], q[i * 2 + 1]]))
  const tip = (kind: string, to: number[], from: number[]) => {
    const d = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (!d) return
    const [ux, uy] = [(to[0] - from[0]) / d, (to[1] - from[1]) / d]
    const k = Math.max(3, p.width * 3)
    const at = (a: number, b: number): [number, number] => [to[0] - ux * a - uy * b, to[1] - uy * a + ux * b]
    if (kind === 'oval') s.fill([['M', ...at(-k / 2, 0)], ['L', ...at(0, k / 2)], ['L', ...at(k / 2, 0)], ['L', ...at(0, -k / 2)], ['Z']], p.color)
    else if (kind === 'arrow') s.stroke([['M', ...at(k, k / 2)], ['L', to[0], to[1]], ['L', ...at(k, -k / 2)]], { color: p.color, width: p.width })
    else s.fill(kind === 'diamond' ? [['M', ...at(-k / 2, 0)], ['L', ...at(0, k / 2)], ['L', ...at(k / 2, 0)], ['L', ...at(0, -k / 2)], ['Z']] : [['M', ...at(-p.width * 0.5, 0)], ['L', ...at(k, k / 2)], ['L', ...at(k, -k / 2)], ['Z']], p.color)
  }
  const other = (i: number, step: number) => {
    for (let k = i + step; k >= 0 && k < flat.length; k += step) if (Math.hypot(flat[k][0] - flat[i][0], flat[k][1] - flat[i][1]) > 0.5) return flat[k]
    return flat[i]
  }
  if (p.head) tip(p.head, flat[0], other(0, 1))
  if (p.tail) tip(p.tail, flat[flat.length - 1], other(flat.length - 1, -1))
}

export function drawTree(s: Sheet, tree: El, env: DrawEnv, frame: Frame) {
  for (const el of kids(tree)) drawItem(s, el, env, frame)
}
export function drawItem(s: Sheet, el: El, env: DrawEnv, frame: Frame) {
  if (el.name === 'sp' || el.name === 'wsp' || el.name === 'cxnSp') shapeOf(s, el, env, frame)
  else if (el.name === 'pic') pic(s, el, env, frame)
  else if (el.name === 'grpSp' || el.name === 'wgp') {
    if (hidden(el)) return
    const pr = kid(el, 'grpSpPr')
    const x = kid(pr, 'xfrm')
    const b = place(frame, x)
    if (!b) return drawTree(s, el, env, frame)
    const [co, ce] = [kid(x, 'chOff'), kid(x, 'chExt')]
    const [cw, ch] = [n(ce, 'cx') || n(kid(x, 'ext'), 'cx') || 1, n(ce, 'cy') || n(kid(x, 'ext'), 'cy') || 1]
    const inner: Frame = { sx: b.w / cw, sy: b.h / ch, dx: b.x - (n(co, 'x') * b.w) / cw, dy: b.y - (n(co, 'y') * b.h) / ch }
    s.save()
    if (b.rot || b.flipH || b.flipV) s.turn(b.rot, b.x + b.w / 2, b.y + b.h / 2, b.flipH, b.flipV)
    drawTree(s, el, { ...env, group: pr ?? env.group }, inner)
    s.restore()
  } else if (el.name === 'graphicFrame') {
    if (hidden(el)) return
    const b = place(frame, kid(el, 'xfrm'))
    const data = at(el, 'graphic/graphicData')
    if (data) graphic(s, data, env, b ?? { x: frame.dx, y: frame.dy, w: 0, h: 0 })
  } else if (el.name === 'contentPart') env.ctx.lost.add('object')
}
const hidden = (el: El) => kids(el).some((k) => /^nv.*Pr$/.test(k.name) && /^(1|true)$/.test(kid(k, 'cNvPr')?.attrs.hidden ?? ''))

/** What a frame holds: a table, a chart, a diagram or something embedded. */
export function graphic(s: Sheet, data: El, env: DrawEnv, b: Box) {
  const { ctx } = env
  const rels = ctx.opc.rels(env.part)
  const first = kids(data)[0]
  if (!first) return
  if (first.name === 'tbl') return table(s, first, env, b)
  if (first.name === 'chart' && !/chartex/.test(data.attrs.uri ?? '')) {
    const path = rels.get(first.attrs['r:id'] ?? '')?.target
    const space = ctx.opc.xml(path)
    if (space) return drawChart(space, ctx, env.map, s, b.x, b.y, b.w, b.h, path)
    return missing(s, ctx, b, 'chart')
  }
  if (first.name === 'chart') return missing(s, ctx, b, 'chart')
  if (first.name === 'relIds') {
    // A diagram comes with a drawing of itself.
    const dm = ctx.opc.xml(rels.get(first.attrs['r:dm'] ?? '')?.target)
    const ext = kids(kid(dm, 'extLst'), 'ext').map((e) => kid(e, 'dataModelExt')).find((e) => e)
    const path = rels.get(ext?.attrs.relId ?? '')?.target ?? [...rels.values()].find((r) => r.type === 'diagramDrawing')?.target
    const tree = kid(ctx.opc.xml(path), 'spTree')
    if (!tree || !path || !kids(tree).some((k) => /^(sp|pic|grpSp|cxnSp)$/.test(k.name))) return missing(s, ctx, b, 'object')
    return drawTree(s, tree, { ...env, part: path, inherit: undefined, skip: undefined }, { sx: 1 / EMU, sy: 1 / EMU, dx: b.x, dy: b.y })
  }
  if (first.name === 'oleObj') {
    const p = kid(first, 'pic')
    if (p && kid(p, 'blipFill')) return pic(s, p, env, { ...PAGE }, b)
    return missing(s, ctx, b, 'object')
  }
  if (/^(pic|wsp|wgp)$/.test(first.name)) {
    const x = kid(kid(first, first.name === 'wgp' ? 'grpSpPr' : 'spPr'), 'xfrm')
    const [off, ext] = [kid(x, 'off'), kid(x, 'ext')]
    const k = first.name === 'wgp' ? { sx: b.w / (n(ext, 'cx') || b.w * EMU), sy: b.h / (n(ext, 'cy') || b.h * EMU) } : { sx: 1 / EMU, sy: 1 / EMU }
    const f: Frame = { ...k, dx: b.x - n(off, 'x') * k.sx, dy: b.y - n(off, 'y') * k.sy }
    if (first.name === 'pic') return pic(s, first, env, f, x ? undefined : b)
    if (!x && first.name === 'wsp') return shapeOf(s, first, env, f, b)
    return drawItem(s, first, env, f)
  }
  if (first.name === 'wpc') return drawTree(s, first, env, { sx: 1 / EMU, sy: 1 / EMU, dx: b.x, dy: b.y })
  missing(s, ctx, b, 'object')
}

function pic(s: Sheet, el: El, env: DrawEnv, frame: Frame, fixed?: Box) {
  if (hidden(el)) return
  const pr = kid(el, 'spPr')
  const from = [...(env.inherit?.(el) ?? []).map((e) => kid(e, 'spPr')), pr]
  const b = fixed ? { ...fixed, rot: 0, flipH: false, flipV: false } : place(frame, [...from].reverse().map((e) => kid(e, 'xfrm')).find((e) => e) ?? null)
  const fill = kid(el, 'blipFill')
  if (!b || !fill) return
  s.save()
  if (b.rot || b.flipH || b.flipV) s.turn(b.rot, b.x + b.w / 2, b.y + b.h / 2, b.flipH, b.flipV)
  const o = outline(pr, b.x, b.y, b.w, b.h)[0]
  const plain = !kid(pr, 'custGeom') && /^(rect)?$/.test(kid(pr, 'prstGeom')?.attrs.prst ?? '')
  const p = paint(pr, env.ctx.theme, env.map)
  if (p?.fill) fillPath(s, env, o.path, b, p)
  s.save()
  if (!plain) s.clip(o.path)
  picture(s, env, fill, b)
  s.restore()
  const ln = pen(kid(pr, 'ln'), null, env.ctx.theme, env.map)
  if (ln) s.stroke(o.path, ln)
  s.restore()
}

function shapeOf(s: Sheet, el: El, env: DrawEnv, frame: Frame, fixed?: Box) {
  if (hidden(el) || env.skip?.(el)) return
  const { ctx, map } = env
  const { theme } = ctx
  const pr = kid(el, 'spPr')
  const over = [...(env.inherit?.(el) ?? []).map((e) => kid(e, 'spPr')), pr]
  const last = (f: (e: El | null) => El | null) => [...over].reverse().map(f).find((e) => e) ?? null
  const b = fixed ? { ...fixed, rot: 0, flipH: false, flipV: false } : place(frame, last((e) => kid(e, 'xfrm')))
  if (!b) return
  const style = kid(el, 'style')
  const ref = (name: string) => {
    const r = kid(style, name)
    return r ? { idx: n(r, 'idx'), color: color(r, theme, map) ?? undefined } : null
  }
  const fillRef = ref('fillRef')
  let fill: Paint | null | undefined
  // A shape's own style wins over what its layout says.
  for (const e of fillRef ? [pr] : over) {
    const p = paint(e, theme, map)
    if (p !== undefined) fill = p
    if (kid(e, 'grpFill') && env.group) fill = paint(env.group, theme, map)
  }
  if (fill === undefined && fillRef && fillRef.idx > 0) {
    const f = fillRef.idx > 1000 ? theme.backs[fillRef.idx - 1001] : theme.fills[fillRef.idx - 1]
    fill = f ? paint({ name: '', attrs: {}, kids: [f] }, theme, map, fillRef.color) : fillRef.color ? { fill: fillRef.color.hex, alpha: fillRef.color.alpha } : null
  }
  const lnRef = ref('lnRef')
  const ln = pen(lnRef ? kid(pr, 'ln') : last((e) => kid(e, 'ln')), lnRef && lnRef.idx > 0 ? (theme.lines[lnRef.idx - 1] ?? null) : null, theme, map, lnRef?.color as Color | undefined)
  s.save()
  const turned = b.rot || b.flipH || b.flipV
  if (turned) {
    s.save()
    s.turn(b.rot, b.x + b.w / 2, b.y + b.h / 2, b.flipH, b.flipV)
  }
  const geom = last((e) => (kid(e, 'prstGeom') || kid(e, 'custGeom') ? e : null))
  if (fill || ln)
    for (const o of outline(geom, b.x, b.y, b.w, b.h)) {
      if (o.fill && fill && el.name !== 'cxnSp') fillPath(s, env, o.path, b, fill)
      if (o.stroke && ln) {
        s.save()
        s.alpha(ln.alpha)
        s.stroke(o.path, ln)
        if (ln.head || ln.tail) ends(s, o.path, ln)
        s.restore()
      }
    }
  if (turned) s.restore()
  const fontRef = kid(style, 'fontRef')
  const own = { color: color(fontRef, theme, map)?.hex }
  const [l, t, r, d] = textBox(geom, b.w, b.h)
  const box: Box = { x: b.x + l, y: b.y + t, w: b.w - l - r, h: b.h - t - d }
  // Text turns with its shape, but is never mirrored.
  const turn = () => (b.rot || b.flipV) && s.turn(b.rot + (b.flipV ? 180 : 0), b.x + b.w / 2, b.y + b.h / 2)
  const words = at(el, 'txbx/txbxContent')
  if (words && env.words) {
    turn()
    env.words(s, words, kid(el, 'bodyPr'), box, own)
  }
  const tx = kid(el, 'txBody')
  if (tx) {
    turn()
    drawBox(s, tx, [...(env.inherit?.(el) ?? []).map((e) => at(e, 'txBody/bodyPr')), kid(tx, 'bodyPr')], env.body(el, own), box.x, box.y, box.w, box.h)
  }
  s.restore()
}

// ---------------------------------------------------------------- tables on slides

/** The style PowerPoint gives new tables. Files refer to it without holding it. */
const MEDIUM = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'
const el = (name: string, attrs: Record<string, string> = {}, ...list: El[]): El => ({ name, attrs, kids: list })
const scheme = (v: string, ...mods: El[]) => el('solidFill', {}, el('schemeClr', { val: v }, ...mods))
function builtin(id: string): El | null {
  if (id === '{2D5ABB26-0587-4C30-8999-92F81FD0307C}') return null
  const line = (side: string, v: string, w = '12700') => el(side, {}, el('ln', { w }, scheme(v)))
  if (id === '{5940675A-B579-460E-94D1-54222C63F5DA}') return el('tblStyle', {}, el('wholeTbl', {}, el('tcTxStyle', {}, el('schemeClr', { val: 'tx1' })), el('tcStyle', {}, el('tcBdr', {}, ...['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((k) => line(k, 'tx1'))))))
  const a = 'accent1'
  const tint = (v: string) => el('fill', {}, scheme(a, el('tint', { val: v })))
  const head = (side: string) => [el('tcTxStyle', { b: 'on' }, el('schemeClr', { val: 'lt1' })), el('tcStyle', {}, el('tcBdr', {}, line(side, 'lt1', '38100')), el('fill', {}, scheme(a)))]
  return el('tblStyle', {}, el('wholeTbl', {}, el('tcTxStyle', {}, el('schemeClr', { val: 'dk1' })), el('tcStyle', {}, el('tcBdr', {}, ...['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((k) => line(k, 'lt1'))), tint('20000'))),
    el('band1H', {}, el('tcStyle', {}, tint('40000'))), el('band1V', {}, el('tcStyle', {}, tint('40000'))), el('firstRow', {}, ...head('bottom')), el('lastRow', {}, ...head('top')), el('firstCol', {}, ...head('right').slice(0, 1), el('tcStyle', {}, el('fill', {}, scheme(a)))), el('lastCol', {}, ...head('left').slice(0, 1), el('tcStyle', {}, el('fill', {}, scheme(a)))))
}

function table(s: Sheet, tbl: El, env: DrawEnv, b: Box) {
  const { ctx, map } = env
  const { theme } = ctx
  const pr = kid(tbl, 'tblPr')
  const id = kid(pr, 'tableStyleId') ? String(kid(pr, 'tableStyleId')!.kids[0] ?? '') : ''
  const file = ctx.opc.part(ctx.opc.main, 'tableStyles')
  const style = id ? (kids(ctx.opc.xml(file), 'tblStyle').find((e) => e.attrs.styleId === id && kids(e).length) ?? builtin(id || MEDIUM)) : null
  const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => n(c, 'w') / EMU)
  const total = cols.reduce((q, c) => q + c, 0)
  // Tables are as wide as their columns say, not as their frame.
  const k = total ? 1 : 0
  const rows = kids(tbl, 'tr')
  const on = (name: string) => /^(1|true)$/.test(pr?.attrs[name] ?? '')
  const parts = (r: number, c: number, span: number) => {
    const out: string[] = ['wholeTbl']
    const [head, foot] = [on('firstRow'), on('lastRow')]
    if (on('bandRow') && !(head && !r)) out.push((r - (head ? 1 : 0)) % 2 ? 'band2H' : 'band1H')
    if (on('bandCol')) out.push((c - (on('firstCol') ? 1 : 0)) % 2 ? 'band2V' : 'band1V')
    if (on('lastCol') && c + span >= cols.length) out.push('lastCol')
    if (on('firstCol') && !c) out.push('firstCol')
    if (foot && r === rows.length - 1) out.push('lastRow')
    if (head && !r) out.push('firstRow')
    return out.map((p) => kid(style, p)).filter((e): e is El => !!e)
  }
  interface Cell { el: El; c: number; w: number; span: number; tall: number; body: ReturnType<typeof layoutBody> | null; benv: BodyEnv; m: number[]; parts: El[] }
  const base = env.body(tbl, {})
  const grid: Cell[][] = rows.map((row, r) => {
    let c = 0
    return kids(row, 'tc').flatMap((tc) => {
      const at0 = c++
      if (/^(1|true)$/.test(tc.attrs.hMerge ?? '') || /^(1|true)$/.test(tc.attrs.vMerge ?? '')) return []
      const span = n(tc, 'gridSpan', 1)
      const w = cols.slice(at0, at0 + span).reduce((q, v) => q + v, 0) * k
      const list = parts(r, at0, span)
      const tp = kid(tc, 'tcPr')
      const m = [['marL', 91440], ['marT', 45720], ['marR', 91440], ['marB', 45720]].map(([a, or]) => n(tp, a as string, or as number) / EMU)
      let st = base.style
      for (const p of list) {
        const t = kid(p, 'tcTxStyle')
        const col = color(t, theme, map) ?? color(kid(t, 'fontRef'), theme, map)
        if (col) st = { ...st, color: col.hex }
        if (t?.attrs.b === 'on') st = { ...st, bold: true }
        if (t?.attrs.i === 'on') st = { ...st, italic: true }
      }
      const benv: BodyEnv = { ...base, style: st }
      const tx = kid(tc, 'txBody')
      const turned = tp?.attrs.vert && tp.attrs.vert !== 'horz'
      return [{ el: tc, c: at0, w, span, tall: n(tc, 'rowSpan', 1), body: tx && !turned ? layoutBody(tx, benv, Math.max(1, w - m[0] - m[2])) : null, benv, m, parts: list }]
    })
  })
  const heights = rows.map((r) => n(r, 'h') / EMU)
  for (const pass of [1, 2])
    grid.forEach((row, r) => row.forEach((c) => {
      if (!c.body || (pass === 1) !== (c.tall === 1)) return
      const need = c.body.height + c.m[1] + c.m[3]
      const have = heights.slice(r, r + c.tall).reduce((q, v) => q + v, 0)
      if (need > have) heights[Math.min(rows.length, r + c.tall) - 1] += need - have
    }))
  const xs = [b.x]
  cols.forEach((c) => xs.push(xs[xs.length - 1] + c))
  const ys = [b.y]
  heights.forEach((h) => ys.push(ys[ys.length - 1] + h))
  const lines: (() => void)[] = []
  grid.forEach((row, r) => row.forEach((c) => {
    const [x, y, w, h] = [xs[c.c], ys[r], c.w, ys[Math.min(rows.length, r + c.tall)] - ys[r]]
    const tp = kid(c.el, 'tcPr')
    let fill = paint(tp, theme, map)
    if (fill === undefined) for (const p of c.parts) {
      const st = kid(p, 'tcStyle')
      const f = paint(kid(st, 'fill'), theme, map)
      if (f !== undefined) fill = f
      const r2 = kid(st, 'fillRef')
      const rc = r2 && color(r2, theme, map)
      if (rc && n(r2, 'idx')) fill = { fill: rc.hex, alpha: rc.alpha }
    }
    if (fill) fillPath(s, env, rectPath(x, y, w, h), { x, y, w, h }, fill)
    const side = (own: string, edge: string, inner: string, outer: boolean) => {
      const given = kid(tp, own)
      if (given) return pen(given, null, theme, map)
      let p: Pen | null = null
      for (const q of c.parts) {
        const e = kid(at(q, 'tcStyle/tcBdr'), outer || q.name !== 'wholeTbl' ? edge : inner)
        if (!e) continue
        const lr = kid(e, 'lnRef')
        p = lr ? pen(theme.lines[n(lr, 'idx') - 1] ?? null, null, theme, map, color(lr, theme, map) ?? undefined) : pen(kid(e, 'ln'), null, theme, map)
      }
      return p
    }
    const sides: [Pen | null, number, number, number, number][] = [
      [side('lnL', 'left', 'insideV', !c.c), x, y, x, y + h], [side('lnR', 'right', 'insideV', c.c + c.span >= cols.length), x + w, y, x + w, y + h],
      [side('lnT', 'top', 'insideH', !r), x, y, x + w, y], [side('lnB', 'bottom', 'insideH', r + c.tall >= rows.length), x, y + h, x + w, y + h],
    ]
    lines.push(() => sides.forEach(([p, x1, y1, x2, y2]) => p && s.line(x1, y1, x2, y2, p)))
    const tx = kid(c.el, 'txBody')
    if (c.body) {
      const free = h - c.m[1] - c.m[3] - c.body.height
      const a = tp?.attrs.anchor
      drawBody(s, c.body, ctx, x + c.m[0], y + c.m[1] + (a === 'ctr' ? free / 2 : a === 'b' ? free : 0))
    } else if (tx) drawBox(s, tx, [{ name: 'bodyPr', attrs: { vert: tp!.attrs.vert, anchor: tp!.attrs.anchor ?? 't' }, kids: [] }], c.benv, x, y, w, h)
  }))
  lines.forEach((f) => f())
}
export { flag }
