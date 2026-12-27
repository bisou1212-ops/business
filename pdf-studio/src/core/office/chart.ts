import type { Face } from './fonts'
import { fillPath } from './drawing'
import { arc } from './geometry'
import { formatValue } from './numfmt'
import { ellipsePath, rectPath, type Seg, type Sheet } from './pdf'
import { drawLine, layout, PARA, type Style } from './text'
import { color, type ColorMap, type Ctx, mix, paint, pen } from './theme'
import { at, type El, deep, flag, kid, kids, n, num, textOf } from './xml'

type Val = string | number | null
interface Series {
  el: El
  name: string
  cats: Val[]
  values: (number | null)[]
  xs: (number | null)[]
  sizes: (number | null)[]
  format: string
  catFormat: string
  index: number
}
interface Group {
  el: El
  kind: string
  series: Series[]
  axes: string[]
}
interface Axis {
  el: El
  kind: string
  id: string
  side: string
  min: number
  max: number
  step: number
  hidden: boolean
  reversed: boolean
  format: string
  log: number
}

function points(ref: El | null, ctx: Ctx): { values: Val[]; format: string } {
  if (!ref) return { values: [], format: '' }
  const cache = kids(ref).flatMap((k) => (/(Cache|Lit)$/.test(k.name) ? [k] : kids(k).filter((c) => /(Cache|Lit)$/.test(c.name))))[0]
  if (cache) {
    // Labels in several levels: the innermost comes first.
    const level = kid(cache, 'lvl') ?? cache
    const list = kids(level, 'pt')
    const count = Math.min(20000, Math.max(n(kid(cache, 'ptCount'), 'val'), ...list.map((p) => n(p, 'idx') + 1)))
    const values: Val[] = Array(count).fill(null)
    const text = cache.name.startsWith('str') || cache.name.startsWith('multi')
    for (const p of list) {
      const v = textOf(kid(p, 'v'))
      values[n(p, 'idx')] = text ? v : (num(v) ?? null)
    }
    return { values, format: textOf(kid(cache, 'formatCode')) }
  }
  const f = [...deep(ref, 'f')].map(textOf)[0]
  return { values: f && ctx.lookup ? ctx.lookup(f) : [], format: '' }
}
const numbers = (v: Val[]) => v.map((x) => (typeof x === 'number' ? x : null))

function nice(min: number, max: number, room: number): { min: number; max: number; step: number } {
  if (min === max) max = min + (Math.abs(min) || 1)
  if (min > 0 && (max - min) / max > 0.16667) min = 0
  if (max < 0 && (max - min) / -min > 0.16667) max = 0
  const raw = (max - min) / Math.max(2, Math.min(8, room / 26))
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw * 0.999) ?? p * 10
  let hi = Math.ceil(max / step - 1e-9) * step
  if (max > 0 && hi - max < step * 0.05) hi += step
  let lo = Math.floor(min / step + 1e-9) * step
  if (min < 0 && min - lo < step * 0.05) lo -= step
  return { min: lo, max: hi, step }
}

/** Draws a chart in a box. */
export function drawChart(space: El, ctx: Ctx, map: ColorMap, s: Sheet, x: number, y: number, w: number, h: number, part?: string) {
  const chart = kid(space, 'chart')
  const plot = kid(chart, 'plotArea')
  if (!chart || !plot || w < 5 || h < 5) return
  const over = kid(space, 'clrMapOvr')
  if (over?.attrs.bg1) map = { ...map, ...over.attrs }
  const { theme } = ctx
  const text = theme.colors[map.tx1 ?? 'dk1'] ?? '#000000'
  const soft = mix(text, '#ffffff', 0.35)
  const accents = [1, 2, 3, 4, 5, 6].map((i) => theme.colors[`accent${i}`])
  const auto = (i: number) => {
    const c = accents[i % 6]
    return i < 6 ? c : mix(c, i % 12 < 6 ? '#ffffff' : '#000000', 0.35)
  }
  const area = kid(space, 'spPr')
  const back = paint(area, theme, map)
  s.save()
  if (back?.picture && part) fillPath(s, { ctx, part }, rectPath(x, y, w, h), { x, y, w, h }, back)
  else if (back !== null) {
    if (back?.alpha !== undefined) s.alpha(back.alpha)
    s.rect(x, y, w, h, back?.fill ?? '#ffffff')
  }
  s.restore()
  const edge = kid(area, 'ln') ? pen(kid(area, 'ln'), null, theme, map) : null
  if (edge) s.stroke(rectPath(x, y, w, h), edge)

  const style = (holders: (El | null)[], size: number, bold = false): Style => {
    let st: Style = { latin: theme.minor.latin, asian: theme.minor.asian, size, bold, italic: false, color: soft, raise: 0, spacing: 0, scale: 100 }
    for (const el of holders) {
      const r = el && ([...deep(el, 'defRPr')][0] ?? [...deep(el, 'rPr')][0])
      if (!r) continue
      const c = color(kid(r, 'solidFill'), theme, map)
      st = { ...st, size: (num(r.attrs.sz) ?? st.size * 100) / 100, bold: r.attrs.b === undefined ? st.bold : r.attrs.b === '1', color: c?.hex ?? st.color }
    }
    return st
  }
  const common = kid(space, 'txPr')
  const measure = (t: string, st: Style) => layout([{ type: 'text', text: t, style: st }], PARA, 1e5, ctx.fonts, st)[0]?.width ?? 0
  const put = (t: string, st: Style, cx: number, cy: number, align: 'left' | 'center' | 'right' = 'center', width = 1e4, middle = true) => {
    const lines = layout([{ type: 'text', text: t, style: st }], { ...PARA, align }, width, ctx.fonts, st)
    const height = lines.reduce((q, l) => q + l.height, 0)
    const left = align === 'left' ? cx : align === 'right' ? cx - width : cx - width / 2
    let top = middle ? cy - height / 2 : cy
    for (const l of lines) {
      drawLine(s, l, { ...PARA, align }, left, top)
      top += l.height
    }
    return height
  }

  const KINDS = /^(bar|bar3D|line|line3D|pie|pie3D|doughnut|area|area3D|scatter|bubble|radar|ofPie|stock|surface|surface3D)Chart$/
  let index = 0
  const groups: Group[] = kids(plot).filter((k) => KINDS.test(k.name)).map((el) => ({
    el, kind: el.name.replace(/(3D)?Chart$/, ''), axes: kids(el, 'axId').map((a) => a.attrs.val),
    series: kids(el, 'ser').map((ser): Series => {
      const cat = points(kid(ser, 'cat') ?? null, ctx)
      const val = points(kid(ser, 'val') ?? kid(ser, 'yVal'), ctx)
      const xs = points(kid(ser, 'xVal'), ctx)
      const tx = kid(ser, 'tx')
      const own = kid(tx, 'v') ? textOf(kid(tx, 'v')) : points(tx, ctx).values.filter((v) => v !== null).join(' ')
      return { el: ser, name: own, cats: cat.values, catFormat: cat.format, values: numbers(val.values), format: val.format, xs: numbers(xs.values), sizes: numbers(points(kid(ser, 'bubbleSize'), ctx).values), index: num(kid(ser, 'idx')?.attrs.val) ?? index++ }
    }),
  }))
  const every = groups.flatMap((g) => g.series)
  if (!every.length) {
    ctx.lost.add('chart')
    return
  }
  every.forEach((q, i) => (q.name ||= `${i + 1}`))
  const round = groups.length === 1 && /^(pie|doughnut|ofPie)$/.test(groups[0].kind)
  const fillOf = (q: Series, point?: number): { fill: string; alpha: number } | null => {
    const dp = point === undefined ? null : kids(q.el, 'dPt').find((d) => n(kid(d, 'idx'), 'val') === point)
    const varied = point !== undefined && (round || (every.length === 1 && flag(groups[0].el, 'varyColors') === true))
    for (const el of [kid(dp, 'spPr'), ...(varied && !dp ? [] : [kid(q.el, 'spPr')])]) {
      const p = paint(el, theme, map)
      if (p === null) return null
      if (p?.fill) return { fill: typeof p.fill === 'string' ? p.fill : p.fill.stops[0].color, alpha: p.alpha }
    }
    return { fill: auto(varied ? point! : q.index), alpha: 1 }
  }
  const lineOf = (q: Series) => {
    const ln = at(q.el, 'spPr/ln')
    const p = ln && pen(ln, null, theme, map)
    if (ln && kid(ln, 'noFill')) return null
    return p ?? { color: auto(q.index), width: num(ln?.attrs.w) ? n(ln, 'w') / 12700 : 2.25, alpha: 1 }
  }

  let [l, t, r, b] = [x + 8, y + 8, x + w - 8, y + h - 8]
  // Title
  const title = kid(chart, 'title')
  const single = every.length === 1 && !flag(chart, 'autoTitleDeleted') ? every[0].name : ''
  const words = title ? [...deep(kid(title, 'tx'), 'p')].map((p) => kids(p).filter((k) => k.name === 'r' || k.name === 'fld').map((k) => textOf(kid(k, 't'))).join('')).join('\n') || (points(kid(title, 'tx'), ctx).values[0] ?? '') || single : ''
  if (words && !flag(chart, 'autoTitleDeleted')) {
    const st = style([common, title], 14)
    let used = 0
    for (const line of String(words).split('\n')) used += put(line, st, x + w / 2, t + used, 'center', w - 16, false)
    if (!flag(title, 'overlay')) t += used + 6
  }
  // Legend
  const legend = kid(chart, 'legend')
  const names = round ? (every[0].cats.length ? every[0].cats : every[0].values.map((_, i) => i + 1)).map((c, i) => ({ text: show(c, every[0].catFormat), fill: fillOf(every[0], i)?.fill ?? '#ffffff', line: false }))
    : groups.flatMap((g) => g.series.map((q) => ({ text: q.name, fill: /line|scatter|radar|stock/.test(g.kind) ? (lineOf(q)?.color ?? markerOf(q)?.fill ?? auto(q.index)) : (fillOf(q)?.fill ?? '#ffffff'), line: /line|scatter|radar|stock/.test(g.kind) })))
  const removed = new Set(kids(legend, 'legendEntry').filter((e) => flag(e, 'delete')).map((e) => n(kid(e, 'idx'), 'val')))
  const items = names.filter((q, i) => !removed.has(i) && q.text)
  if (legend && items.length) {
    const st = style([common, legend], 9)
    const pos = kid(legend, 'legendPos')?.attrs.val ?? 'r'
    const key = st.size
    const gap = 12
    const widths = items.map((q) => key * 1.5 + measure(q.text, st))
    const sample = (q: (typeof items)[number], cx: number, cy: number) => {
      if (q.line) s.line(cx, cy, cx + key * 1.2, cy, { color: q.fill, width: 2 })
      else s.rect(cx + key * 0.2, cy - key * 0.35, key * 0.7, key * 0.7, q.fill)
      put(q.text, st, cx + key * 1.5, cy, 'left')
    }
    const lh = st.size * 1.5
    if (pos === 'b' || pos === 't') {
      const rows: number[][] = [[]]
      let used = 0
      widths.forEach((q, i) => {
        if (used + q > r - l && used) {
          rows.push([])
          used = 0
        }
        rows[rows.length - 1].push(i)
        used += q + gap
      })
      const top = pos === 'b' ? b - rows.length * lh : t
      rows.forEach((row, k) => {
        let cx = (l + r) / 2 - (row.reduce((q, i) => q + widths[i] + gap, 0) - gap) / 2
        for (const i of row) {
          sample(items[i], cx, top + (k + 0.5) * lh)
          cx += widths[i] + gap
        }
      })
      if (pos === 'b') b = top - 4
      else t = top + rows.length * lh + 4
    } else {
      const wide = Math.min(w * 0.45, Math.max(...widths))
      const fits = Math.max(1, Math.floor((b - t) / lh))
      const shown = items.slice(0, fits)
      const left = pos === 'l' ? l : r - wide
      const top = pos === 'tr' ? t : (t + b) / 2 - (shown.length * lh) / 2
      shown.forEach((q, i) => sample(q, left, top + (i + 0.5) * lh))
      if (pos === 'l') l += wide + 8
      else r -= wide + 8
    }
  }
  const manual = at(plot, 'layout/manualLayout')
  const labels = (g: Group, q: Series, i: number): { text: string; st: Style; pos: string } | null => {
    const d = kid(q.el, 'dLbls') ?? kid(g.el, 'dLbls')
    const own = kids(d, 'dLbl').find((e) => n(kid(e, 'idx'), 'val') === i)
    const from = own ?? d
    if (!from || flag(from, 'delete')) return null
    const v = q.values[i]
    if (v === null || v === undefined) return null
    const parts: string[] = []
    const custom = own && [...deep(kid(own, 'tx'), 't')].map(textOf).join('')
    if (custom) parts.push(custom)
    else {
      const code = kid(from, 'numFmt')?.attrs
      const format = code && code.sourceLinked !== '1' ? code.formatCode : q.format
      if (flag(from, 'showSerName')) parts.push(q.name)
      if (flag(from, 'showCatName')) parts.push(show(q.cats[i] ?? i + 1, q.catFormat))
      if (flag(from, 'showVal')) parts.push(formatValue(v, format || 'General').text.trim())
      if (flag(from, 'showPercent')) parts.push(formatValue(v / (q.values.reduce<number>((a, c) => a + Math.abs(c ?? 0), 0) || 1), code && /%/.test(code.formatCode) ? code.formatCode : '0%').text)
    }
    return parts.length ? { text: parts.join(kid(from, 'separator') ? textOf(kid(from, 'separator')) : ', '), st: style([common, d, own ?? null], 9), pos: kid(from, 'dLblPos')?.attrs.val ?? '' } : null
  }

  if (round) {
    const g = groups[0]
    const [cx, cy, rad] = [(l + r) / 2, (t + b) / 2, Math.max(4, Math.min(r - l, b - t) / 2 - 6)]
    const hole = g.kind === 'doughnut' ? n(kid(g.el, 'holeSize'), 'val', 50) / 100 : 0
    const ring = (rad * (1 - hole)) / g.series.length
    g.series.slice(0, hole ? undefined : 1).forEach((q, k) => {
      const total = q.values.reduce<number>((a, v) => a + Math.abs(v ?? 0), 0)
      if (!total) return
      let from = -90 + n(kid(g.el, 'firstSliceAng'), 'val')
      const inner = hole ? rad * hole + ring * k : 0
      const outer = hole ? inner + ring : rad
      q.values.forEach((v, i) => {
        const sweep = (Math.abs(v ?? 0) / total) * 360
        const f = fillOf(q, i)
        const mid = ((from + sweep / 2) * Math.PI) / 180
        const boom = n(kid(kids(q.el, 'dPt').find((d) => n(kid(d, 'idx'), 'val') === i), 'explosion') ?? kid(q.el, 'explosion'), 'val') / 100
        const [ox, oy] = [cx + Math.cos(mid) * boom * rad * 0.5, cy + Math.sin(mid) * boom * rad * 0.5]
        if (sweep > 0.01 && f) {
          const p: Seg[] = inner ? [...arc(ox, oy, outer, outer, from, sweep), ...arc(ox, oy, inner, inner, from + sweep, -sweep, 'L'), ['Z']] : sweep > 359.9 ? ellipsePath(ox - outer, oy - outer, outer * 2, outer * 2) : [['M', ox, oy], ...arc(ox, oy, outer, outer, from, sweep, 'L'), ['Z']]
          s.fill(p, f.fill)
          s.stroke(p, { color: '#ffffff', width: 1 })
        }
        const lab = labels(g, q, i)
        if (lab && sweep > 0) {
          const out = lab.pos === 'outEnd' || (lab.pos === 'bestFit' && sweep < 20)
          const d = inner ? (inner + outer) / 2 : out ? outer + lab.st.size : outer * 0.65
          const hw = out ? (measure(lab.text, lab.st) / 2) * Math.cos(mid) : 0
          put(lab.text, lab.st, ox + Math.cos(mid) * d + hw, oy + Math.sin(mid) * d)
        }
        from += sweep
      })
    })
    return
  }

  // Axes
  const grouping = (g: Group) => (kid(g.el, 'grouping')?.attrs.val ?? 'standard').replace('clustered', 'standard')
  const horizontal = groups.some((g) => g.kind === 'bar' && kid(g.el, 'barDir')?.attrs.val === 'bar')
  const stacks = (g: Group, i: number): { lo: number; hi: number }[] => {
    let [up, down] = [0, 0]
    const total = grouping(g) === 'percentStacked' ? g.series.reduce((a, q) => a + Math.abs(q.values[i] ?? 0), 0) || 1 : 1
    return g.series.map((q) => {
      const v = (q.values[i] ?? 0) / total
      if (grouping(g) === 'standard') return { lo: 0, hi: v }
      const from = v < 0 ? down : up
      if (v < 0) down += v
      else up += v
      return { lo: from, hi: from + v }
    })
  }
  const axes: Axis[] = kids(plot).filter((k) => /^(cat|val|date|ser)Ax$/.test(k.name)).map((el) => {
    const id = kid(el, 'axId')?.attrs.val ?? ''
    const code = kid(el, 'numFmt')?.attrs
    const mine = groups.filter((g) => g.axes.includes(id))
    return { el, id, kind: el.name, side: kid(el, 'axPos')?.attrs.val ?? 'l', min: 0, max: 1, step: 1, hidden: flag(el, 'delete') === true, reversed: at(el, 'scaling/orientation')?.attrs.val === 'maxMin', log: n(at(el, 'scaling/logBase'), 'val'),
      format: (code && code.sourceLinked !== '1' ? code.formatCode : (mine[0] && grouping(mine[0]) === 'percentStacked' ? '0%' : mine[0]?.series[0]?.format)) || 'General' }
  })
  const values = axes.filter((a) => a.kind === 'valAx')
  const scatter = groups.some((g) => /scatter|bubble/.test(g.kind))
  const count = Math.max(1, ...every.map((q) => Math.max(q.values.length, q.cats.length)))
  for (const a of values) {
    const mine = groups.filter((g) => g.axes.includes(a.id))
    const across = scatter && (a.side === 'b' || a.side === 't')
    const nums: number[] = []
    for (const g of mine)
      if (across) nums.push(...g.series.flatMap((q) => (q.xs.some((v) => v !== null) ? q.xs : q.values.map((_, i) => i + 1)).filter((v): v is number => v !== null)))
      else if (grouping(g) === 'standard') nums.push(...g.series.flatMap((q) => q.values.filter((v): v is number => v !== null)))
      else for (let i = 0; i < count; i++) nums.push(...stacks(g, i).flatMap((v) => [v.lo, v.hi]))
    let lo = nums.length ? nums.reduce((p, c) => Math.min(p, c)) : 0
    let hi = nums.length ? nums.reduce((p, c) => Math.max(p, c)) : 1
    if (mine.some((g) => /bar|area/.test(g.kind))) [lo, hi] = [Math.min(0, lo), Math.max(0, hi)]
    if (a.log > 1) {
      lo = Math.floor(Math.log(Math.max(1e-12, nums.filter((v) => v > 0).reduce((p, c) => Math.min(p, c), Infinity))) / Math.log(a.log))
      hi = Math.ceil(Math.log(Math.max(1e-12, hi)) / Math.log(a.log))
      ;[a.min, a.max, a.step] = [Number.isFinite(lo) ? lo : 0, Math.max(lo + 1, hi), 1]
      continue
    }
    const fixed = [num(at(a.el, 'scaling/min')?.attrs.val), num(at(a.el, 'scaling/max')?.attrs.val), num(kid(a.el, 'majorUnit')?.attrs.val)]
    const q = mine.some((g) => grouping(g) === 'percentStacked') ? { min: lo < 0 ? -1 : 0, max: hi > 0 ? 1 : 0, step: 0.2 } : nice(fixed[0] ?? lo, fixed[1] ?? hi, a.side === 'b' || a.side === 't' ? (r - l) / 1.6 : b - t)
    a.min = fixed[0] ?? q.min
    a.max = fixed[1] ?? q.max
    a.step = fixed[2] && fixed[2] > 0 && (a.max - a.min) / fixed[2] < 100 ? fixed[2] : q.step
    if (a.max <= a.min) a.max = a.min + a.step
  }
  const ticks = (a: Axis) => {
    const out: number[] = []
    for (let i = 0; i < 200; i++) {
      const v = a.min + i * a.step
      if (v > a.max + a.step * 1e-6) break
      out.push(+v.toPrecision(12))
    }
    return out
  }
  const label = (a: Axis, v: number) => formatValue(a.log > 1 ? a.log ** v : v, a.format).text.trim()
  const cats = every.find((q) => q.cats.length)?.cats ?? Array.from({ length: count }, (_, i) => i + 1)
  const catFormat = every.find((q) => q.cats.length)?.catFormat ?? ''
  const catText = (i: number, a: Axis) => show(cats[i] ?? '', a.format !== 'General' && typeof cats[i] === 'number' && kid(a.el, 'numFmt')?.attrs.sourceLinked === '0' ? a.format : catFormat)
  const thin = { color: '#d9d9d9', width: 0.75 }
  const axisStyle = (a: Axis) => style([common, kid(a.el, 'txPr')], 9)
  if (groups[0].kind === 'radar') return radar()

  // Room for labels and titles of the axes
  const shown = axes.filter((a) => !a.hidden && kid(a.el, 'tickLblPos')?.attrs.val !== 'none')
  const room = { l: 4, r: 4, t: 4, b: 4 }
  const sideOf = (a: Axis): 'l' | 'r' | 't' | 'b' => {
    const cross = kid(a.el, 'crosses')?.attrs.val
    const opposite = axes.find((o) => o.id === kid(a.el, 'crossAx')?.attrs.val)
    let side = a.side as 'l' | 'r' | 't' | 'b'
    const flip = { l: 'r', r: 'l', t: 'b', b: 't' } as const
    // An axis stands at the other end when the one it crosses runs backwards.
    if (opposite?.reversed && cross !== 'max' && (side === 'l' || side === 'b')) side = flip[side]
    return side
  }
  let slant = false
  for (const a of shown) {
    const st = axisStyle(a)
    const side = sideOf(a)
    const list = a.kind === 'valAx' ? ticks(a).map((v) => label(a, v)) : Array.from({ length: count }, (_, i) => catText(i, a))
    const wide = Math.max(0, ...list.map((q) => measure(q, st)))
    if (side === 'l' || side === 'r') room[side] = Math.max(room[side], Math.min(w * 0.4, wide) + 8)
    else {
      const each = (r - l - 40) / count
      if (a.kind !== 'valAx' && wide > each * 1.02) {
        // Long names are cut into lines if there is room for words, else turned.
        const lines = Math.max(...list.map((q) => layout([{ type: 'text', text: q, style: st }], { ...PARA, align: 'center' }, Math.max(1, each - 2), ctx.fonts, st).length))
        slant = each < st.size * 3 || lines > 3
        room[side] = Math.max(room[side], slant ? Math.min(h * 0.35, wide * 0.72 + st.size) + 6 : lines * st.size * 1.3 + 6)
      } else room[side] = Math.max(room[side], st.size * 1.4 + 6)
    }
  }
  const titles: { text: string; st: Style; side: 'l' | 'r' | 't' | 'b' }[] = []
  for (const a of axes.filter((q) => !q.hidden)) {
    const tt = kid(a.el, 'title')
    const q = tt && [...deep(kid(tt, 'tx'), 't')].map(textOf).join('')
    if (q) titles.push({ text: q, st: style([common, tt], 10), side: sideOf(a) })
  }
  for (const q of titles) room[q.side] += q.st.size * 1.5
  let [pl, pt, pr, pb] = [l + room.l, t + room.t, r - room.r, b - room.b]
  if (manual && kid(manual, 'layoutTarget')?.attrs.val === 'inner') {
    const v = (k: string, or: number) => num(kid(manual, k)?.attrs.val) ?? or
    const [mx, my, mw, mh] = [v('x', -1), v('y', -1), v('w', -1), v('h', -1)]
    if (mx >= 0 && mw > 0) [pl, pr] = [x + mx * w, x + (mx + mw) * w]
    if (my >= 0 && mh > 0) [pt, pb] = [y + my * h, y + (my + mh) * h]
  }
  if (pr - pl < 10 || pb - pt < 10) return
  for (const q of titles) {
    if (q.side === 'b') put(q.text, q.st, (pl + pr) / 2, Math.min(b, pb + room.b) - q.st.size * 0.7)
    else if (q.side === 't') put(q.text, q.st, (pl + pr) / 2, pt - room.t + q.st.size * 0.7)
    else {
      const cx = q.side === 'l' ? pl - room.l + q.st.size * 0.7 : pr + room.r - q.st.size * 0.7
      s.save()
      s.turn(-90, cx, (pt + pb) / 2)
      put(q.text, q.st, cx, (pt + pb) / 2)
      s.restore()
    }
  }
  const inner = paint(kid(plot, 'spPr'), theme, map)
  if (inner?.fill) s.rect(pl, pt, pr - pl, pb - pt, inner.fill)
  const place = (a: Axis, v: number, across: boolean) => {
    if (a.log > 1) v = Math.log(Math.max(1e-12, v)) / Math.log(a.log)
    let f = (Math.max(a.min, Math.min(a.max, v)) - a.min) / (a.max - a.min)
    if (a.reversed) f = 1 - f
    return across ? pl + f * (pr - pl) : pb - f * (pb - pt)
  }
  const raw = (a: Axis, v: number) => (a.log > 1 ? a.log ** v : v)
  const catAxis = axes.find((a) => a.kind !== 'valAx' && !a.hidden) ?? axes.find((a) => a.kind !== 'valAx')
  const between = groups.some((g) => g.kind === 'bar') || values.some((a) => kid(a.el, 'crossBetween')?.attrs.val !== 'midCat')
  const slot = (i: number) => {
    const span = horizontal ? pb - pt : pr - pl
    let f = between ? (i + 0.5) / count : count > 1 ? i / (count - 1) : 0.5
    if (catAxis?.reversed) f = 1 - f
    return horizontal ? pb - f * span : pl + f * span
  }
  for (const a of values) {
    const across = a.side === 'b' || a.side === 't'
    const grid = kid(a.el, 'majorGridlines')
    const p = grid && (kid(kid(grid, 'spPr'), 'ln') ? pen(at(grid, 'spPr/ln'), null, theme, map) : thin)
    if (p) for (const v of ticks(a)) {
      const q = place(a, raw(a, v), across)
      if (across) s.line(q, pt, q, pb, p)
      else s.line(pl, q, pr, q, p)
    }
  }
  const valueOf = (g: Group) => values.find((a) => g.axes.includes(a.id)) ?? values[0]
  // Series
  const bars = groups.filter((g) => g.kind === 'bar')
  const drawSeries: (() => void)[] = []
  for (const g of groups) {
    const a = valueOf(g)
    if (!a) continue
    const zero = Math.max(a.min, Math.min(a.max, 0))
    if (g.kind === 'bar') {
      const each = (horizontal ? pb - pt : pr - pl) / count
      const stacked = grouping(g) !== 'standard'
      const m = stacked ? 1 : g.series.length
      const lap = stacked ? 0 : n(kid(g.el, 'overlap'), 'val') / 100
      const size = each / (m - (m - 1) * lap + n(kid(g.el, 'gapWidth'), 'val', 150) / 100)
      const all = size * (m - (m - 1) * lap)
      for (let i = 0; i < count; i++) {
        const st = stacks(g, i)
        g.series.forEach((q, k) => {
          if (q.values[i] === null || q.values[i] === undefined) return
          const f = fillOf(q, i)
          const order = horizontal !== !!catAxis?.reversed ? k : k
          const from = slot(i) + (horizontal ? all / 2 - (stacked ? 0 : order * size * (1 - lap)) - size : -all / 2 + (stacked ? 0 : order * size * (1 - lap)))
          const [p1, p2] = [place(a, a.log > 1 ? raw(a, a.min) : stacked ? st[k].lo : zero, horizontal), place(a, st[k].hi, horizontal)]
          const [lo, hi] = [Math.min(p1, p2), Math.max(p1, p2)]
          const box: [number, number, number, number] = horizontal ? [lo, from, hi - lo, size] : [from, lo, size, hi - lo]
          if (f && hi - lo > 0.01) {
            s.save()
            s.alpha(f.alpha)
            s.rect(...box, f.fill)
            s.restore()
            const ln = pen(at(q.el, 'spPr/ln'), null, theme, map)
            if (ln) s.stroke(rectPath(...box), ln)
          }
          const lab = labels(g, q, i)
          if (lab) drawSeries.push(() => {
            const inside = stacked || /ctr|inEnd|inBase/.test(lab.pos)
            const neg = (q.values[i] ?? 0) < 0
            if (horizontal) {
              const lw = measure(lab.text, lab.st)
              put(lab.text, lab.st, inside ? (lab.pos === 'inEnd' ? hi - lw / 2 - 3 : (lo + hi) / 2) : neg ? lo - lw / 2 - 3 : hi + lw / 2 + 3, from + size / 2)
            } else put(lab.text, lab.st, from + size / 2, inside ? (lab.pos === 'inEnd' ? lo + lab.st.size * 0.8 : (lo + hi) / 2) : neg ? hi + lab.st.size * 0.8 : lo - lab.st.size * 0.8)
          })
        })
      }
    } else if (g.kind === 'area') {
      const tops = Array.from({ length: count }, (_, i) => stacks(g, i))
      g.series.forEach((q, k) => {
        const f = fillOf(q)
        if (!f) return
        const up: Seg[] = tops.map((v, i): Seg => [i ? 'L' : 'M', slot(i), place(a, v[k].hi, false)])
        const down: Seg[] = tops.map((v, i): Seg => ['L', slot(i), place(a, grouping(g) === 'standard' ? zero : v[k].lo, false)]).reverse()
        s.save()
        s.alpha(f.alpha)
        s.fill([...up, ...down, ['Z']], f.fill)
        s.restore()
      })
    } else if (g.kind === 'line' || g.kind === 'stock') {
      drawSeries.unshift(() => g.series.forEach((q) => {
        const pts = q.values.map((v, i) => (v === null ? null : [slot(i), place(a, stacks(g, i)[g.series.indexOf(q)].hi, false)]))
        trace(g, q, pts, kid(g.el, 'marker') !== null || g.kind === 'stock')
      }))
    } else if (scatter) {
      const ax = values.find((v) => g.axes.includes(v.id) && (v.side === 'b' || v.side === 't')) ?? values[0]
      const ay = values.find((v) => g.axes.includes(v.id) && (v.side === 'l' || v.side === 'r')) ?? values[1] ?? values[0]
      const biggest = Math.max(1e-9, ...g.series.flatMap((q) => q.sizes.map((v) => Math.abs(v ?? 0))))
      g.series.forEach((q) => {
        const has = q.xs.some((v) => v !== null)
        const pts = q.values.map((v, i) => (v === null || (has && q.xs[i] == null) ? null : [place(ax, has ? q.xs[i]! : i + 1, true), place(ay, v, false)]))
        if (g.kind === 'bubble') {
          const f = fillOf(q)
          pts.forEach((p, i) => {
            const rad = (Math.sqrt(Math.abs(q.sizes[i] ?? biggest) / biggest) * Math.min(pr - pl, pb - pt)) / 8
            if (!p || !f) return
            s.save()
            s.alpha(Math.min(f.alpha, 0.8))
            s.fill(ellipsePath(p[0] - rad, p[1] - rad, rad * 2, rad * 2), f.fill)
            s.restore()
          })
        } else trace(g, q, pts, true, kid(g.el, 'scatterStyle')?.attrs.val === 'lineMarker' && !at(q.el, 'spPr/ln'))
      })
    } else if (!bars.length) ctx.lost.add('chart')
  }
  // Axis lines and labels
  for (const a of axes.filter((q) => !q.hidden)) {
    const side = sideOf(a)
    const across = side === 'b' || side === 't'
    const other = axes.find((o) => o.id === kid(a.el, 'crossAx')?.attrs.val)
    const ln = at(a.el, 'spPr/ln')
    const p = ln ? pen(ln, { name: 'ln', attrs: {}, kids: [] }, theme, map) : a.kind === 'valAx' && !scatter ? null : { color: '#bfbfbf', width: 0.75 }
    let q = side === 'l' ? pl : side === 'r' ? pr : side === 't' ? pt : pb
    // The line stands at zero; the labels stay outside.
    if (other?.kind === 'valAx' && other.min < 0 && other.max > 0 && kid(a.el, 'crosses')?.attrs.val === 'autoZero') q = place(other, 0, !across)
    if (p) {
      if (across) s.line(pl, q, pr, q, p)
      else s.line(q, pt, q, pb, p)
    }
    const where = kid(a.el, 'tickLblPos')?.attrs.val
    if (where === 'none') continue
    const st = axisStyle(a)
    const edge = where === 'low' || where === 'high' ? (where === 'low' ? (across ? pb : pl) : across ? pt : pr) : q
    const out = (where === 'high') !== (side === 't' || side === 'r') ? -1 : 1
    if (a.kind === 'valAx') {
      for (const v of ticks(a)) {
        const c = place(a, raw(a, v), across)
        if (across) put(label(a, v), st, c, edge + out * (st.size * 0.7 + 4))
        else put(label(a, v), st, edge - out * 5, c, out > 0 ? 'right' : 'left')
      }
      continue
    }
    const each = (across ? pr - pl : pb - pt) / count
    const skip = n(kid(a.el, 'tickLblSkip'), 'val') || Math.max(1, Math.ceil((st.size * 1.15) / each))
    for (let i = 0; i < count; i += skip) {
      const name = catText(i, a)
      const c = slot(i)
      if (!name) continue
      if (!across) put(name, st, edge - out * 5, c, out > 0 ? 'right' : 'left', Math.max(10, room[side] - 6))
      else if (slant) {
        s.save()
        s.turn(-45, c, edge + 4)
        put(name, st, c, edge + 4 + st.size * 0.4, 'right')
        s.restore()
      } else put(name, st, c, out > 0 ? edge + 4 : edge - 4 - st.size, 'center', Math.max(st.size, each * skip - 2), false)
    }
  }
  drawSeries.forEach((f) => f())

  function markerOf(q: Series): { fill: string; size: number; shape: string } | null {
    const m = kid(q.el, 'marker')
    const shape = kid(m, 'symbol')?.attrs.val
    if (shape === 'none') return null
    const f = paint(kid(m, 'spPr'), theme, map)
    return { fill: f?.fill && typeof f.fill === 'string' ? f.fill : (lineOf(q)?.color ?? auto(q.index)), size: n(kid(m, 'size'), 'val', 5), shape: shape ?? 'circle' }
  }
  function trace(g: Group, q: Series, pts: (number[] | null)[], marked: boolean, bare = false) {
    const p = lineOf(q)
    if (p && !bare) {
      const path: Seg[] = []
      const smooth = flag(q.el, 'smooth')
      pts.forEach((c, i) => {
        const prev = pts[i - 1]
        if (!c) return
        if (!prev) path.push(['M', c[0], c[1]])
        else if (!smooth) path.push(['L', c[0], c[1]])
        else {
          const [a, d] = [pts[i - 2] ?? prev, pts[i + 1] ?? c]
          path.push(['C', prev[0] + (c[0] - a[0]) / 6, prev[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - prev[0]) / 6, c[1] - (d[1] - prev[1]) / 6, c[0], c[1]])
        }
      })
      if (path.length > 1) s.stroke(path, p)
    }
    const m = markerOf(q)
    pts.forEach((c, i) => {
      if (!c) return
      if (m && (marked || pts.length === 1)) {
        const k = m.size / 2
        const [cx, cy] = c
        const path: Seg[] = m.shape === 'square' ? rectPath(cx - k, cy - k, m.size, m.size) : m.shape === 'diamond' ? [['M', cx, cy - k], ['L', cx + k, cy], ['L', cx, cy + k], ['L', cx - k, cy], ['Z']] : m.shape === 'triangle' ? [['M', cx, cy - k], ['L', cx + k, cy + k], ['L', cx - k, cy + k], ['Z']] : ellipsePath(cx - k, cy - k, m.size, m.size)
        s.fill(path, m.fill)
      }
      const lab = labels(g, q, i)
      if (lab) put(lab.text, lab.st, c[0] + (lab.pos === 'r' || (!lab.pos && scatter) ? measure(lab.text, lab.st) / 2 + 5 : 0), c[1] + (lab.pos === 'b' ? 1 : lab.pos === 'r' || lab.pos === 'ctr' ? 0 : -1) * (lab.st.size * 0.8 + 3))
    })
  }
  function radar() {
    const a = values[0]
    if (!a) return
    const st = axisStyle(axes.find((q) => q.kind !== 'valAx') ?? a)
    const [cx, cy, rad] = [(l + r) / 2, (t + b) / 2, Math.max(5, Math.min(r - l, b - t) / 2 - st.size * 1.8)]
    const spot = (i: number, v: number) => {
      const k = ((v - a.min) / (a.max - a.min)) * rad
      const q = ((-90 + (360 / count) * i) * Math.PI) / 180
      return [cx + k * Math.cos(q), cy + k * Math.sin(q)]
    }
    const ring = (f: (i: number) => number[]): Seg[] => [...Array.from({ length: count }, (_, i): Seg => [i ? 'L' : 'M', f(i)[0], f(i)[1]]), ['Z']]
    for (const v of ticks(a)) {
      s.stroke(ring((i) => spot(i, v)), thin)
      if (!a.hidden) put(label(a, v), st, cx - 4, spot(0, v)[1], 'right')
    }
    for (let i = 0; i < count; i++) {
      const [px, py] = spot(i, a.max)
      s.line(cx, cy, px, py, thin)
      const name = show(cats[i] ?? '', catFormat)
      put(name, st, px + Math.sign(Math.round(px - cx)) * (measure(name, st) / 2 + 4), py + Math.sign(Math.round(py - cy)) * st.size * 0.8)
    }
    for (const g of groups) for (const q of g.series) {
      const path = ring((i) => spot(i, q.values[i] ?? a.min))
      const p = lineOf(q)
      if (kid(g.el, 'radarStyle')?.attrs.val === 'filled') s.fill(path, fillOf(q)?.fill ?? auto(q.index))
      else if (p) s.stroke(path, p)
    }
  }
}
const show = (v: Val, format: string) => (v === null ? '' : typeof v === 'number' ? formatValue(v, format || 'General').text.trim() : v)
export type { Face }
