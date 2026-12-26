import type { LineObj, Point, Rot } from './types'

/** [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f (same order as SVG and PDF). */
export type Matrix = [number, number, number, number, number, number]

/** outer ∘ inner */
export const mul = (o: Matrix, i: Matrix): Matrix => [
  o[0] * i[0] + o[2] * i[1],
  o[1] * i[0] + o[3] * i[1],
  o[0] * i[2] + o[2] * i[3],
  o[1] * i[2] + o[3] * i[3],
  o[0] * i[4] + o[2] * i[5] + o[4],
  o[1] * i[4] + o[3] * i[5] + o[5],
]
export const invert = ([a, b, c, d, e, f]: Matrix): Matrix => {
  const k = a * d - b * c
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]
}
export const apply = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
/** Transform a direction (no translation). */
export const applyVec = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y, m[1] * x + m[3] * y]

/** Unrotated page (w × h, y down) → page displayed with clockwise rotation r. */
export function rotation(r: Rot, w: number, h: number): Matrix {
  switch (r) {
    case 0:
      return [1, 0, 0, 1, 0, 0]
    case 90:
      return [0, 1, -1, 0, h, 0]
    case 180:
      return [-1, 0, 0, -1, w, h]
    case 270:
      return [0, -1, 1, 0, 0, w]
  }
}

/** An object's own frame → the page as displayed now. */
export const frameToView = (frame: Rot, view: Rot, w: number, h: number) =>
  mul(rotation(view, w, h), invert(rotation(frame, w, h)))

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** An object's own frame → PDF user space (y up), for a page whose visible box is `crop`. */
export const frameToPdf = (frame: Rot, crop: Box) =>
  mul([1, 0, 0, -1, crop.x, crop.y + crop.h], invert(rotation(frame, crop.w, crop.h)))

export const rotatedSize = (r: Rot, w: number, h: number): [number, number] => (r % 180 ? [h, w] : [w, h])

export function transformBox(m: Matrix, b: Box): Box {
  const [x1, y1] = apply(m, [b.x, b.y])
  const [x2, y2] = apply(m, [b.x + b.w, b.y + b.h])
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}

export const lineEnds = (o: LineObj): [Point, Point] => [
  [o.x + o.w * o.from[0], o.y + o.h * o.from[1]],
  [o.x + o.w * (1 - o.from[0]), o.y + o.h * (1 - o.from[1])],
]

/** The two barbs of an arrow head at `b`. */
export function arrowHead(a: Point, b: Point, stroke: number): [Point, Point] {
  const len = 6 + stroke * 3
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
  const barb = (d: number): Point => [b[0] - len * Math.cos(angle + d), b[1] - len * Math.sin(angle + d)]
  return [barb(0.5), barb(-0.5)]
}
