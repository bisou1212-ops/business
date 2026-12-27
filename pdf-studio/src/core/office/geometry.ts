import { ellipsePath, rectPath, roundPath, type Seg } from './pdf'
import { type El, kid, kids, n, num } from './xml'

export interface Outline {
  path: Seg[]
  fill: boolean
  stroke: boolean
}
const poly = (points: number[][]): Seg[] => [...points.map(([x, y], i): Seg => [i ? 'L' : 'M', x, y]), ['Z']]

/** Arc as curves. Angles in degrees, clockwise from the right. */
export function arc(cx: number, cy: number, rx: number, ry: number, from: number, sweep: number, move: 'M' | 'L' | null = 'M'): Seg[] {
  const out: Seg[] = []
  const steps = Math.max(1, Math.ceil(Math.abs(sweep) / 90))
  const d = ((sweep / steps) * Math.PI) / 180
  const k = (4 / 3) * Math.tan(d / 4)
  let a = (from * Math.PI) / 180
  if (move) out.push([move, cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
  for (let i = 0; i < steps; i++) {
    const b = a + d
    out.push(['C', cx + rx * (Math.cos(a) - k * Math.sin(a)), cy + ry * (Math.sin(a) + k * Math.cos(a)), cx + rx * (Math.cos(b) + k * Math.sin(b)), cy + ry * (Math.sin(b) - k * Math.cos(b)), cx + rx * Math.cos(b), cy + ry * Math.sin(b)])
    a = b
  }
  return out
}

/** Paths of a shape in its box. */
export function outline(spPr: El | null, x: number, y: number, w: number, h: number): Outline[] {
  const custom = kid(spPr, 'custGeom')
  if (custom) return freeform(custom, x, y, w, h)
  const geom = kid(spPr, 'prstGeom')
  const kind = geom?.attrs.prst ?? 'rect'
  const given = new Map(kids(kid(geom, 'avLst'), 'gd').map((g) => [g.attrs.name, num(/^val (-?\d+)/.exec(g.attrs.fmla ?? '')?.[1])]))
  const adj = (i: number, or: number) => (given.get(i ? `adj${i}` : 'adj') ?? (i === 1 ? given.get('adj') : undefined) ?? or) / 100000
  const s = Math.min(w, h)
  const [r, b, mx, my] = [x + w, y + h, x + w / 2, y + h / 2]
  const one = (path: Seg[], fill = true): Outline[] => [{ path, fill, stroke: true }]
  const p = (...pts: number[][]) => one(poly(pts.map(([a, c]) => [x + a * w, y + c * h])))
  const both = (body: Seg[], detail: Seg[]): Outline[] => [{ path: body, fill: true, stroke: true }, { path: detail, fill: false, stroke: true }]
  const regular = (sides: number, turn: number) => one(poly(Array.from({ length: sides }, (_, i) => {
    const a = ((turn + (360 / sides) * i) * Math.PI) / 180
    return [mx + (w / 2) * Math.cos(a), my + (h / 2) * Math.sin(a)]
  })))
  const star = (points: number, inner: number) => one(poly(Array.from({ length: points * 2 }, (_, i) => {
    const a = ((-90 + (180 / points) * i) * Math.PI) / 180
    const k = i % 2 ? inner : 1
    return [mx + (w / 2) * k * Math.cos(a), my + (h / 2) * k * Math.sin(a)]
  })))
  switch (kind) {
    case 'line': case 'straightConnector1': return one([['M', x, y], ['L', r, b]], false)
    case 'bentConnector2': return one([['M', x, y], ['L', r, y], ['L', r, b]], false)
    case 'bentConnector3': {
      const c = x + w * adj(1, 50000)
      return one([['M', x, y], ['L', c, y], ['L', c, b], ['L', r, b]], false)
    }
    case 'bentConnector4': {
      const [c, d] = [x + w * adj(1, 50000), y + h * adj(2, 50000)]
      return one([['M', x, y], ['L', c, y], ['L', c, d], ['L', r, d], ['L', r, b]], false)
    }
    case 'bentConnector5': {
      const [c, d, e] = [x + w * adj(1, 50000), y + h * adj(2, 50000), x + w * adj(3, 50000)]
      return one([['M', x, y], ['L', c, y], ['L', c, d], ['L', e, d], ['L', e, b], ['L', r, b]], false)
    }
    case 'curvedConnector2': return one([['M', x, y], ['C', x + w / 2, y, r, y + h / 2, r, b]], false)
    case 'curvedConnector3': case 'curvedConnector4': case 'curvedConnector5': {
      const c = x + w * adj(1, 50000)
      return one([['M', x, y], ['C', (x + c) / 2, y, c, y + h / 4, c, my], ['C', c, y + (h * 3) / 4, (c + r) / 2, b, r, b]], false)
    }
    case 'ellipse': case 'flowChartConnector': return one(ellipsePath(x, y, w, h))
    case 'roundRect': case 'flowChartAlternateProcess': return one(roundPath(x, y, w, h, s * Math.min(0.5, adj(1, 16667))))
    case 'flowChartTerminator': return one(roundPath(x, y, w, h, s / 2))
    case 'round1Rect': case 'round2SameRect': case 'round2DiagRect': {
      const k = s * Math.min(0.5, adj(1, 16667))
      const [a, c, d, e] = kind === 'round1Rect' ? [0, k, 0, 0] : kind === 'round2SameRect' ? [k, k, s * adj(2, 0), s * adj(2, 0)] : [k, 0, k, 0]
      return one([['M', x + a, y], ['L', r - c, y], ...(c ? arc(r - c, y + c, c, c, -90, 90, null) : []), ['L', r, b - d], ...(d ? arc(r - d, b - d, d, d, 0, 90, null) : []), ['L', x + e, b], ...(e ? arc(x + e, b - e, e, e, 90, 90, null) : []), ['L', x, y + a], ...(a ? arc(x + a, y + a, a, a, 180, 90, null) : []), ['Z']])
    }
    case 'snip1Rect': case 'snip2SameRect': case 'snip2DiagRect': case 'snipRoundRect': {
      const k = s * adj(kind === 'snip2DiagRect' || kind === 'snipRoundRect' ? 2 : 1, 16667)
      const l = kind === 'snip2SameRect' ? k : 0
      return one(poly([[x + l, y], [r - k, y], [r, y + k], [r, b], [x + (kind === 'snip2DiagRect' ? k : 0), b], [x, b - (kind === 'snip2DiagRect' ? k : 0)], [x, y + l]]))
    }
    case 'triangle': case 'flowChartExtract': return p([kind === 'triangle' ? adj(1, 50000) : 0.5, 0], [1, 1], [0, 1])
    case 'flowChartMerge': return p([0, 0], [1, 0], [0.5, 1])
    case 'rtTriangle': return p([0, 0], [1, 1], [0, 1])
    case 'diamond': case 'flowChartDecision': return p([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5])
    case 'parallelogram': case 'flowChartInputOutput': {
      const k = kind === 'parallelogram' ? s * adj(1, 25000) : w / 5
      return one(poly([[x + k, y], [r, y], [r - k, b], [x, b]]))
    }
    case 'trapezoid': case 'flowChartManualOperation': {
      const k = kind === 'trapezoid' ? s * adj(1, 25000) : w / 5
      return one(kind === 'trapezoid' ? poly([[x + k, y], [r - k, y], [r, b], [x, b]]) : poly([[x, y], [r, y], [r - k, b], [x + k, b]]))
    }
    case 'homePlate': {
      const k = s * adj(1, 50000)
      return one(poly([[x, y], [r - k, y], [r, my], [r - k, b], [x, b]]))
    }
    case 'chevron': {
      const k = s * adj(1, 50000)
      return one(poly([[x, y], [r - k, y], [r, my], [r - k, b], [x, b], [x + k, my]]))
    }
    case 'hexagon': case 'flowChartPreparation': {
      const k = kind === 'hexagon' ? s * adj(1, 25000) : w / 5
      return one(poly([[x + k, y], [r - k, y], [r, my], [r - k, b], [x + k, b], [x, my]]))
    }
    case 'octagon': {
      const k = s * adj(1, 29289)
      return one(poly([[x + k, y], [r - k, y], [r, y + k], [r, b - k], [r - k, b], [x + k, b], [x, b - k], [x, y + k]]))
    }
    case 'pentagon': return p([0.5, 0], [1, 0.382], [0.809, 1], [0.191, 1], [0, 0.382])
    case 'heptagon': return regular(7, -90)
    case 'decagon': return regular(10, 0)
    case 'dodecagon': return regular(12, 15)
    case 'plus': case 'mathPlus': case 'flowChartSummingJunction': case 'flowChartOr': {
      if (kind.startsWith('flow')) {
        const d = kind === 'flowChartOr' ? 1 : Math.SQRT1_2
        const [a, c] = [(w / 2) * d, (h / 2) * d]
        return both(ellipsePath(x, y, w, h), kind === 'flowChartOr' ? [['M', mx, y], ['L', mx, b], ['M', x, my], ['L', r, my]] : [['M', mx - a, my - c], ['L', mx + a, my + c], ['M', mx + a, my - c], ['L', mx - a, my + c]])
      }
      const k = kind === 'plus' ? s * adj(1, 25000) : 0
      if (k) return one(poly([[x + k, y], [r - k, y], [r - k, y + k], [r, y + k], [r, b - k], [r - k, b - k], [r - k, b], [x + k, b], [x + k, b - k], [x, b - k], [x, y + k], [x + k, y + k]]))
      const [t, lw, lh] = [(s * adj(1, 23520)) / 2, w * 0.367, h * 0.367]
      return one(poly([[mx - t, my - lh], [mx + t, my - lh], [mx + t, my - t], [mx + lw, my - t], [mx + lw, my + t], [mx + t, my + t], [mx + t, my + lh], [mx - t, my + lh], [mx - t, my + t], [mx - lw, my + t], [mx - lw, my - t], [mx - t, my - t]]))
    }
    case 'mathMinus': return p([0.13, 0.38], [0.87, 0.38], [0.87, 0.62], [0.13, 0.62])
    case 'mathEqual': return [...p([0.13, 0.2], [0.87, 0.2], [0.87, 0.44], [0.13, 0.44]), ...p([0.13, 0.56], [0.87, 0.56], [0.87, 0.8], [0.13, 0.8])]
    case 'rightArrow': case 'leftArrow': case 'notchedRightArrow': case 'stripedRightArrow': {
      const [t, k] = [(h * (1 - Math.min(1, adj(1, 50000)))) / 2, Math.min(w, s * adj(2, 50000))]
      const pts = [[x, y + t], [r - k, y + t], [r - k, y], [r, my], [r - k, b], [r - k, b - t], [x, b - t]]
      if (kind === 'notchedRightArrow') pts.push([x + (k * (h - 2 * t)) / h, my])
      return one(poly(kind === 'leftArrow' ? pts.map(([a, c]) => [x + r - a, c]) : pts))
    }
    case 'downArrow': case 'upArrow': {
      const [t, k] = [(w * (1 - Math.min(1, adj(1, 50000)))) / 2, Math.min(h, s * adj(2, 50000))]
      const pts = [[x + t, y], [r - t, y], [r - t, b - k], [r, b - k], [mx, b], [x, b - k], [x + t, b - k]]
      return one(poly(kind === 'upArrow' ? pts.map(([a, c]) => [a, y + b - c]) : pts))
    }
    case 'leftRightArrow': {
      const [t, k] = [(h * (1 - Math.min(1, adj(1, 50000)))) / 2, Math.min(w / 2, s * adj(2, 50000))]
      return one(poly([[x, my], [x + k, y], [x + k, y + t], [r - k, y + t], [r - k, y], [r, my], [r - k, b], [r - k, b - t], [x + k, b - t], [x + k, b]]))
    }
    case 'upDownArrow': {
      const [t, k] = [(w * (1 - Math.min(1, adj(1, 50000)))) / 2, Math.min(h / 2, s * adj(2, 50000))]
      return one(poly([[mx, y], [r, y + k], [r - t, y + k], [r - t, b - k], [r, b - k], [mx, b], [x, b - k], [x + t, b - k], [x + t, y + k], [x, y + k]]))
    }
    case 'bentArrow': case 'bentUpArrow': case 'uturnArrow': case 'curvedRightArrow': case 'circularArrow': {
      const t = s * 0.25
      return one(poly([[x, b], [x, y + t], [r - t, y + t], [r - t, y], [r, y + t * 1.5], [r - t, y + t * 3], [r - t, y + t * 2], [x + t, y + t * 2], [x + t, b]]))
    }
    case 'star4': return star(4, 0.375)
    case 'star5': return star(5, 0.382)
    case 'star6': return star(6, 0.577)
    case 'star7': return star(7, 0.65)
    case 'star8': return star(8, 0.75)
    case 'star10': return star(10, 0.85)
    case 'star12': return star(12, 0.75)
    case 'star16': return star(16, 0.75)
    case 'star24': return star(24, 0.75)
    case 'star32': return star(32, 0.75)
    case 'irregularSeal1': case 'irregularSeal2': return star(12, 0.68)
    case 'donut': {
      const k = s * adj(1, 25000)
      return one([...ellipsePath(x, y, w, h), ...ellipsePath(x + k, y + k, w - 2 * k, h - 2 * k)])
    }
    case 'frame': {
      const k = s * adj(1, 12500)
      return one([...rectPath(x, y, w, h), ...rectPath(x + k, y + k, w - 2 * k, h - 2 * k)])
    }
    case 'pie': case 'chord': case 'arc': case 'blockArc': {
      const deg = (i: number, or: number) => (adj(i, or) * 100000) / 60000
      const from = deg(1, kind === 'arc' ? 16200000 : kind === 'chord' ? 2700000 : kind === 'blockArc' ? 10800000 : 0)
      const to = deg(2, kind === 'arc' ? 0 : kind === 'blockArc' ? 0 : 16200000)
      const sweep = (((to - from) % 360) + 360) % 360 || 360
      const edge = arc(mx, my, w / 2, h / 2, from, sweep)
      if (kind === 'arc') return one(edge, false)
      if (kind === 'chord') return one([...edge, ['Z']])
      if (kind === 'pie') return one([...edge, ['L', mx, my], ['Z']])
      const k = s * adj(3, 25000)
      return one([...edge, ...arc(mx, my, w / 2 - k, h / 2 - k, from + sweep, -sweep, 'L'), ['Z']])
    }
    case 'can': case 'flowChartMagneticDisk': {
      const k = kind === 'can' ? (s * adj(1, 25000)) / 2 : h / 6
      return both([['M', x, y + k], ...arc(mx, y + k, w / 2, k, 180, 180, null), ['L', r, b - k], ...arc(mx, b - k, w / 2, k, 0, 180, null), ['Z']], arc(mx, y + k, w / 2, k, 0, 180))
    }
    case 'cube': {
      const k = s * adj(1, 25000)
      return both(poly([[x, y + k], [x + k, y], [r, y], [r, b - k], [r - k, b], [x, b]]), [['M', x, y + k], ['L', r - k, y + k], ['L', r - k, b], ['M', r - k, y + k], ['L', r, y]])
    }
    case 'bevel': {
      const k = s * adj(1, 12500)
      return both(rectPath(x, y, w, h), [...rectPath(x + k, y + k, w - 2 * k, h - 2 * k), ['M', x, y], ['L', x + k, y + k], ['M', r, y], ['L', r - k, y + k], ['M', x, b], ['L', x + k, b - k], ['M', r, b], ['L', r - k, b - k]])
    }
    case 'foldedCorner': {
      const k = s * adj(1, 16667)
      return both(poly([[x, y], [r, y], [r, b - k], [r - k, b], [x, b]]), [['M', r - k, b], ['L', r - k * 0.8, b - k * 0.8], ['L', r, b - k]])
    }
    case 'flowChartPredefinedProcess': return both(rectPath(x, y, w, h), [['M', x + w / 8, y], ['L', x + w / 8, b], ['M', r - w / 8, y], ['L', r - w / 8, b]])
    case 'flowChartInternalStorage': return both(rectPath(x, y, w, h), [['M', x + w / 8, y], ['L', x + w / 8, b], ['M', x, y + h / 8], ['L', r, y + h / 8]])
    case 'flowChartDocument': case 'flowChartMultidocument': return one([['M', x, y], ['L', r, y], ['L', r, y + h * 0.8], ['C', x + w * 0.5, y + h * 0.8, x + w * 0.5, y + h * 1.1, x, y + h * 0.93], ['Z']])
    case 'flowChartManualInput': return p([0, 0.2], [1, 0], [1, 1], [0, 1])
    case 'flowChartOffpageConnector': return p([0, 0], [1, 0], [1, 0.8], [0.5, 1], [0, 0.8])
    case 'flowChartPunchedCard': return p([0.2, 0], [1, 0], [1, 1], [0, 1], [0, 0.2])
    case 'flowChartDelay': return one([['M', x, y], ['L', mx, y], ...arc(mx, my, w / 2, h / 2, -90, 180, null), ['L', x, b], ['Z']])
    case 'flowChartDisplay': return one([['M', x, my], ['L', x + w / 6, y], ['L', r - w / 6, y], ...arc(r - w / 6, my, w / 6, h / 2, -90, 180, null), ['L', x + w / 6, b], ['Z']])
    case 'wave': case 'doubleWave': return one([['M', x, y + h * 0.125], ['C', x + w / 3, y - h * 0.29, x + (w * 2) / 3, y + h * 0.54, r, y + h * 0.125], ['L', r, y + h * 0.875], ['C', x + (w * 2) / 3, y + h * 1.29, x + w / 3, y + h * 0.46, x, y + h * 0.875], ['Z']])
    case 'cloud': case 'cloudCallout': {
      const at = (cx: number, cy: number, rx: number, ry: number) => ellipsePath(x + (cx - rx) * w, y + (cy - ry) * h, 2 * rx * w, 2 * ry * h)
      return [{ path: [...at(0.3, 0.35, 0.22, 0.27), ...at(0.6, 0.27, 0.2, 0.25), ...at(0.8, 0.45, 0.2, 0.25), ...at(0.65, 0.72, 0.25, 0.26), ...at(0.35, 0.72, 0.24, 0.24), ...at(0.17, 0.55, 0.17, 0.22), ...at(0.5, 0.5, 0.3, 0.3)], fill: true, stroke: false }]
    }
    case 'heart': return one([['M', mx, y + h / 4], ['C', x + w * 0.7, y - h / 3, r + w * 0.4, y + h / 4, mx, b], ['C', x - w * 0.4, y + h / 4, x + w * 0.3, y - h / 3, mx, y + h / 4], ['Z']])
    case 'lightningBolt': return p([0.39, 0], [0.6, 0.28], [0.51, 0.32], [0.77, 0.55], [0.68, 0.6], [1, 1], [0.46, 0.69], [0.55, 0.64], [0.23, 0.45], [0.35, 0.38], [0, 0.18])
    case 'teardrop': return one([['M', x, my], ...arc(mx, my, w / 2, h / 2, 180, 90, null), ['L', r, y], ['L', r, my], ...arc(mx, my, w / 2, h / 2, 0, 180, null), ['Z']])
    case 'leftBracket': case 'rightBracket': case 'leftBrace': case 'rightBrace': case 'bracketPair': case 'bracePair': {
      const k = Math.min(w, s * adj(1, 8333))
      const side = (left: boolean, brace: boolean, xx: number, ww: number): Seg[] => {
        const f = (a: number) => (left ? xx + ww - a : xx + a)
        if (!brace) return [['M', f(0), y], ['C', f(ww * 0.55), y, f(ww), y + k * 0.45, f(ww), y + k], ['L', f(ww), b - k], ['C', f(ww), b - k * 0.45, f(ww * 0.55), b, f(0), b]]
        const m = ww / 2
        return [['M', f(0), y], ['C', f(m * 0.55), y, f(m), y + k * 0.45, f(m), y + k], ['L', f(m), my - k], ['C', f(m), my - k * 0.45, f(m * 1.45), my, f(ww), my], ['C', f(m * 1.45), my, f(m), my + k * 0.45, f(m), my + k], ['L', f(m), b - k], ['C', f(m), b - k * 0.45, f(m * 0.55), b, f(0), b]]
      }
      if (kind === 'bracketPair' || kind === 'bracePair') {
        const q = s * adj(1, kind === 'bracePair' ? 8333 : 16667) * (kind === 'bracePair' ? 2 : 1)
        return one([...side(true, kind === 'bracePair', x, q), ...side(false, kind === 'bracePair', r - q, q)], false)
      }
      return one(side(kind.startsWith('left'), kind.endsWith('Brace'), x, w), false)
    }
    case 'wedgeRectCallout': case 'wedgeRoundRectCallout': case 'wedgeEllipseCallout': {
      const [tx, ty] = [mx + w * adj(1, -20833), my + h * adj(2, 62500)]
      const [dx, dy] = [(tx - mx) / w, (ty - my) / h]
      if (kind === 'wedgeEllipseCallout') {
        const a = (Math.atan2(dy, dx) * 180) / Math.PI
        return one([...arc(mx, my, w / 2, h / 2, a + 11, 338), ['L', tx, ty], ['Z']])
      }
      const k = kind === 'wedgeRectCallout' ? 0 : s * adj(3, 16667)
      const c = (px: number, py: number, from: number): Seg[] => (k ? arc(px, py, k, k, from, 90, null) : [])
      const wide = Math.abs(dx) <= Math.abs(dy)
      const [lo, hi] = (wide ? dx : dy) < 0 ? [0.167, 0.417] : [0.583, 0.833]
      const tip = (yes: boolean, a: number[], z: number[]): Seg[] => (yes ? [['L', a[0], a[1]], ['L', tx, ty], ['L', z[0], z[1]]] : [])
      return one([
        ['M', x + k, y], ...tip(wide && dy < 0, [x + w * lo, y], [x + w * hi, y]), ['L', r - k, y], ...c(r - k, y + k, -90),
        ...tip(!wide && dx > 0, [r, y + h * lo], [r, y + h * hi]), ['L', r, b - k], ...c(r - k, b - k, 0),
        ...tip(wide && dy >= 0, [x + w * hi, b], [x + w * lo, b]), ['L', x + k, b], ...c(x + k, b - k, 90),
        ...tip(!wide && dx <= 0, [x, y + h * hi], [x, y + h * lo]), ['L', x, y + k], ...c(x + k, y + k, 180), ['Z'],
      ])
    }
    case 'corner': {
      const [a, c] = [s * adj(1, 50000), s * adj(2, 50000)]
      return one(poly([[x, y], [x + c, y], [x + c, b - a], [r, b - a], [r, b], [x, b]]))
    }
    case 'halfFrame': {
      const [a, c] = [s * adj(1, 33333), s * adj(2, 33333)]
      return one(poly([[x, y], [r, y], [r - (a * w) / h, y + a], [x + c, y + a], [x + c, b - (c * h) / w], [x, b]]))
    }
    case 'diagStripe': return p([0, 0.5], [0.5, 0], [1, 0], [0, 1])
    case 'ribbon': case 'ribbon2': return p([0, 0.1], [0.25, 0.1], [0.25, 0], [0.75, 0], [0.75, 0.1], [1, 0.1], [0.88, 0.5], [1, 0.95], [0.75, 0.95], [0.75, 0.88], [0.25, 0.88], [0.25, 0.95], [0, 0.95], [0.12, 0.5])
    default: return one(rectPath(x, y, w, h))
  }
}

/** Where the text of a shape goes, as parts of its box: left, top, right, bottom. */
export function textBox(spPr: El | null, w: number, h: number): [number, number, number, number] {
  const kind = kid(spPr, 'prstGeom')?.attrs.prst ?? ''
  const s = Math.min(w, h)
  const adj = (or: number) => (num(/^val (-?\d+)/.exec(kids(kid(kid(spPr, 'prstGeom'), 'avLst'), 'gd')[0]?.attrs.fmla ?? '')?.[1]) ?? or) / 100000
  if (/^(ellipse|donut|flowChartConnector|teardrop|wedgeEllipseCallout)$/.test(kind)) return [w * 0.146, h * 0.146, w * 0.146, h * 0.146]
  if (/^(roundRect|flowChartAlternateProcess|wedgeRoundRectCallout)$/.test(kind)) return Array(4).fill(s * Math.min(0.5, kind === 'roundRect' ? adj(16667) : 0.16667) * 0.29) as [number, number, number, number]
  if (/^(diamond|flowChartDecision)$/.test(kind)) return [w / 4, h / 4, w / 4, h / 4]
  if (kind === 'triangle') return [w / 4, h / 2, w / 4, 0]
  if (kind === 'homePlate') return [0, 0, (s * adj(50000)) / 2, 0]
  if (kind === 'chevron') return [s * adj(50000), 0, s * adj(50000), 0]
  if (/^(rightArrow|leftArrow)$/.test(kind)) return [0, h / 4, 0, h / 4]
  if (/^(downArrow|upArrow)$/.test(kind)) return [w / 4, 0, w / 4, 0]
  if (/^(can|flowChartMagneticDisk)$/.test(kind)) return [0, s / 4, 0, 0]
  if (kind === 'flowChartTerminator') return [w * 0.05, h * 0.146, w * 0.05, h * 0.146]
  if (/^(parallelogram|flowChartInputOutput|hexagon|trapezoid)$/.test(kind)) return [w * 0.12, h * 0.08, w * 0.12, h * 0.08]
  return [0, 0, 0, 0]
}

/** Shapes drawn by hand: points given by formulas. */
function freeform(geom: El, x: number, y: number, w: number, h: number): Outline[] {
  // Formulas count in EMU.
  const [W, H] = [w * 12700, h * 12700]
  const s = Math.min(W, H)
  const vars: Record<string, number> = {
    w: W, h: H, l: 0, t: 0, r: W, b: H, hc: W / 2, vc: H / 2, ss: s, ls: Math.max(W, H), cd2: 10800000, cd4: 5400000, cd8: 2700000, '3cd4': 16200000, '3cd8': 8100000, '5cd8': 13500000, '7cd8': 18900000,
  }
  for (const k of [2, 3, 4, 5, 6, 8, 10, 12, 32]) Object.assign(vars, { [`wd${k}`]: W / k, [`hd${k}`]: H / k, [`ssd${k}`]: s / k })
  const val = (v: string | undefined) => (v === undefined ? 0 : (num(v) ?? vars[v] ?? 0))
  const rad = (a: number) => ((a / 60000) * Math.PI) / 180
  for (const g of [...kids(kid(geom, 'avLst'), 'gd'), ...kids(kid(geom, 'gdLst'), 'gd')]) {
    const [op, ...rest] = (g.attrs.fmla ?? '').trim().split(/\s+/)
    const [a, b, c] = rest.map(val)
    const v = op === 'val' ? a : op === '*/' ? (a * b) / (c || 1) : op === '+-' ? a + b - c : op === '+/' ? (a + b) / (c || 1) : op === '?:' ? (a > 0 ? b : c) : op === 'abs' ? Math.abs(a) : op === 'max' ? Math.max(a, b) : op === 'min' ? Math.min(a, b)
      : op === 'pin' ? Math.min(c, Math.max(a, b)) : op === 'sqrt' ? Math.sqrt(a) : op === 'mod' ? Math.hypot(a, b, c) : op === 'sin' ? a * Math.sin(rad(b)) : op === 'cos' ? a * Math.cos(rad(b)) : op === 'tan' ? a * Math.tan(rad(b))
      : op === 'at2' ? (Math.atan2(b, a) * 180 * 60000) / Math.PI : op === 'cat2' ? a * Math.cos(Math.atan2(c, b)) : op === 'sat2' ? a * Math.sin(Math.atan2(c, b)) : 0
    vars[g.attrs.name] = v
  }
  return kids(kid(geom, 'pathLst'), 'path').map((el) => {
    const [pw, ph] = [n(el, 'w') || W, n(el, 'h') || H]
    const X = (v: number) => x + (v / pw) * w
    const Y = (v: number) => y + (v / ph) * h
    let [cx, cy] = [0, 0]
    const path: Seg[] = []
    for (const c of kids(el)) {
      const pts = kids(c, 'pt').map((q) => [val(q.attrs.x), val(q.attrs.y)])
      if (c.name === 'close') path.push(['Z'])
      else if (c.name === 'arcTo') {
        const [rx, ry] = [val(c.attrs.wR), val(c.attrs.hR)]
        const [st, sw] = [val(c.attrs.stAng) / 60000, val(c.attrs.swAng) / 60000]
        const from = (st * Math.PI) / 180
        // The angle is that of a ray, not of the circle the ellipse is made from.
        const t = Math.atan2(Math.sin(from) * rx, Math.cos(from) * ry)
        const e = ((st + sw) * Math.PI) / 180
        let u = Math.atan2(Math.sin(e) * rx, Math.cos(e) * ry)
        if (sw > 0) while (u <= t) u += 2 * Math.PI
        else while (u >= t) u -= 2 * Math.PI
        if (Math.abs(sw) >= 360) u = t + Math.sign(sw) * 2 * Math.PI
        const [mx, my] = [cx - rx * Math.cos(t), cy - ry * Math.sin(t)]
        path.push(...arc(X(mx), Y(my), (rx / pw) * w, (ry / ph) * h, (t * 180) / Math.PI, ((u - t) * 180) / Math.PI, null))
        ;[cx, cy] = [mx + rx * Math.cos(u), my + ry * Math.sin(u)]
      } else if (pts.length) {
        if (c.name === 'moveTo') path.push(['M', X(pts[0][0]), Y(pts[0][1])])
        else if (c.name === 'lnTo') path.push(['L', X(pts[0][0]), Y(pts[0][1])])
        else if (c.name === 'cubicBezTo' && pts.length > 2) path.push(['C', X(pts[0][0]), Y(pts[0][1]), X(pts[1][0]), Y(pts[1][1]), X(pts[2][0]), Y(pts[2][1])])
        else if (c.name === 'quadBezTo' && pts.length > 1) {
          const [q, e] = pts
          path.push(['C', X(cx + ((q[0] - cx) * 2) / 3), Y(cy + ((q[1] - cy) * 2) / 3), X(e[0] + ((q[0] - e[0]) * 2) / 3), Y(e[1] + ((q[1] - e[1]) * 2) / 3), X(e[0]), Y(e[1])])
        }
        ;[cx, cy] = pts[pts.length - 1]
      }
    }
    // A path must begin somewhere.
    if (path.length && path[0][0] !== 'M') path.unshift(['M', X(0), Y(0)])
    return { path, fill: el.attrs.fill !== 'none', stroke: !/^(0|false)$/.test(el.attrs.stroke ?? '') }
  }).filter((o) => o.path.length > 1)
}
