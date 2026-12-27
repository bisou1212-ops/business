import type { Bounds } from './pageText'
import type { Point } from './types'

export interface Line { points: Point[]; closed: boolean }

/** A curve as short straight lines. */
export function flatten(a: Point, b: Point, c: Point, d: Point): Point[] {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1]) + Math.hypot(d[0] - c[0], d[1] - c[1])
  const n = Math.min(64, Math.max(3, Math.ceil(Math.sqrt(long) * 1.6)))
  return Array.from({ length: n }, (_, i): Point => {
    const t = (i + 1) / n
    const u = 1 - t
    const [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return [p * a[0] + q * b[0] + r * c[0] + s * d[0], p * a[1] + q * b[1] + r * c[1] + s * d[1]]
  })
}

/** The part of an area on one side of a level or upright line. */
function half(points: Point[], axis: 0 | 1, at: number, sign: 1 | -1): Point[] {
  const out: Point[] = []
  const inside = (p: Point) => (p[axis] - at) * sign >= 0
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    if (inside(p)) out.push(p)
    if (inside(p) !== inside(q)) {
      const t = (at - p[axis]) / (q[axis] - p[axis])
      const cross: Point = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
      cross[axis] = at
      out.push(cross)
    }
  })
  return out
}

const spread = (p: Point[]) => {
  const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])]
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
}

const size = (p: Point[]) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2
/** Areas without the part inside a box: what is left, right, above and below of it. */
export function cutArea(areas: Point[][], [x1, y1, x2, y2]: Bounds): Point[][] {
  const out: Point[][] = []
  for (const a of areas) {
    const [xs, ys] = [a.map((p) => p[0]), a.map((p) => p[1])]
    if (Math.min(...xs) >= x2 || Math.max(...xs) <= x1 || Math.min(...ys) >= y2 || Math.max(...ys) <= y1) {
      out.push(a)
      continue
    }
    const middle = half(half(a, 0, x1, 1), 0, x2, -1)
    const within = half(half(middle, 1, y1, 1), 1, y2, -1)
    // It may go around the box without covering any of it.
    const edge = ([x, y]: Point) => Math.min(Math.abs(x - x1), Math.abs(x - x2), Math.abs(y - y1), Math.abs(y - y2)) < 1e-3
    if (within.length < 3 || (within.every(edge) && size(within) < 1e-3)) {
      out.push(a)
      continue
    }
    out.push(...[half(a, 0, x1, -1), half(a, 0, x2, 1), half(middle, 1, y1, -1), half(middle, 1, y2, 1)].filter((p) => p.length > 2 && spread(p) > 1e-6))
  }
  return out
}

/** Lines without the part inside a box. */
export function cutLines(lines: Line[], [x1, y1, x2, y2]: Bounds): Line[] {
  const out: Line[] = []
  for (const l of lines) {
    const points = l.closed ? [...l.points, l.points[0]] : l.points
    const pieces: Point[][] = []
    let piece: Point[] = []
    let hit = false
    const end = () => {
      if (piece.length > 1) pieces.push(piece)
      piece = []
    }
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]]
      // Where this stretch enters and leaves the box.
      let [from, to] = [0, 1]
      for (const [p, d, lo, hi] of [[a[0], b[0] - a[0], x1, x2], [a[1], b[1] - a[1], y1, y2]]) {
        if (Math.abs(d) < 1e-12) {
          if (p <= lo || p >= hi) from = 2
        } else {
          const [s, t] = [(lo - p) / d, (hi - p) / d]
          from = Math.max(from, Math.min(s, t))
          to = Math.min(to, Math.max(s, t))
        }
      }
      const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      if (from >= to) {
        if (!piece.length) piece.push(a)
        piece.push(b)
        continue
      }
      hit = true
      if (from > 0) {
        if (!piece.length) piece.push(a)
        piece.push(at(from))
      }
      end()
      if (to < 1) piece.push(at(to), b)
    }
    end()
    if (!hit) out.push(l)
    else out.push(...pieces.map((p) => ({ points: p, closed: false })))
  }
  return out
}
