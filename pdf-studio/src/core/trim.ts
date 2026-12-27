import { type Box, invert, rotatedSize, rotation, transformBox } from './geometry'
import { type Page, type Rot, totalRot } from './types'

export const MM = 72 / 25.4
/** What is cut off at each side of a page as displayed, in points. */
export interface Margins { top: number; right: number; bottom: number; left: number }
export const SIDES = ['top', 'bottom', 'left', 'right'] as const
/** No page gets smaller than this. */
export const LEAST = 28

/** The part of a page that is shown, within the whole page as displayed. */
export function shownBox(p: Page): Box {
  const rot = totalRot(p)
  const [w, h] = rotatedSize(rot, p.width, p.height)
  return p.trim ? transformBox(rotation(rot, p.width, p.height), p.trim) : { x: 0, y: 0, w, h }
}
export const shownSize = (p: Page): [number, number] => {
  const b = shownBox(p)
  return [b.w, b.h]
}

export function marginsOf(p: Page): Margins {
  const [w, h] = rotatedSize(totalRot(p), p.width, p.height)
  const b = shownBox(p)
  return { top: b.y, left: b.x, right: w - b.x - b.w, bottom: h - b.y - b.h }
}

/** Margins that leave something of a page of this size. */
export function fitMargins(m: Margins, w: number, h: number): Margins {
  const pair = (a: number, b: number, size: number): [number, number] => {
    const [x, y] = [Math.max(0, a), Math.max(0, b)]
    const k = Math.min(1, Math.max(0, size - LEAST) / (x + y || 1))
    return [x * k, y * k]
  }
  const [top, bottom] = pair(m.top, m.bottom, h)
  const [left, right] = pair(m.left, m.right, w)
  return { top, right, bottom, left }
}

/** The page with these margins cut off; null shows all of it again. */
export function trimPage(p: Page, margins: Margins | null): Page {
  const { trim: _, ...whole } = p
  if (!margins) return p.trim ? whole : p
  const rot: Rot = totalRot(p)
  const [w, h] = rotatedSize(rot, p.width, p.height)
  const m = fitMargins(margins, w, h)
  if (SIDES.every((s) => m[s] < 0.5)) return p.trim ? whole : p
  const trim = transformBox(invert(rotation(rot, p.width, p.height)), { x: m.left, y: m.top, w: w - m.left - m.right, h: h - m.top - m.bottom })
  return { ...p, trim }
}

/** Free space around what a page shows, with some of it kept. */
export const around = (ink: Margins, keep: number): Margins => ({ top: ink.top - keep, right: ink.right - keep, bottom: ink.bottom - keep, left: ink.left - keep })
/** The most that can go from all of them alike. */
export function common(list: Margins[]): Margins | null {
  if (!list.length) return null
  const least = (s: keyof Margins) => Math.min(...list.map((m) => m[s]))
  return { top: least('top'), right: least('right'), bottom: least('bottom'), left: least('left') }
}

const CELL = 4
/**
 * The free space around the content of a picture of a page, in pixels; null when it is empty.
 * On scans dust and the shadow along the edge of the sheet are not content.
 */
export function inkMargins(data: Uint8ClampedArray, w: number, h: number, scan: boolean): Margins | null {
  // The paper: what is found most often along the edges.
  const seen = new Map<number, number>()
  const note = (x: number, y: number) => {
    const i = (y * w + x) * 4
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  const inset = scan ? Math.round(Math.min(w, h) * 0.05) : 0
  for (let x = inset; x < w - inset; x++) note(x, inset), note(x, h - 1 - inset)
  for (let y = inset; y < h - inset; y++) note(inset, y), note(w - 1 - inset, y)
  const key = [...seen].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  const paper = [((key >> 10) & 31) * 8 + 4, ((key >> 5) & 31) * 8 + 4, (key & 31) * 8 + 4]
  const least = scan ? 60 : 14
  const [cw, ch] = [Math.ceil(w / CELL), Math.ceil(h / CELL)]
  const count = new Uint16Array(cw * ch)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (Math.max(Math.abs(data[i] - paper[0]), Math.abs(data[i + 1] - paper[1]), Math.abs(data[i + 2] - paper[2])) > least) count[Math.floor(y / CELL) * cw + Math.floor(x / CELL)]++
    }
  }
  let box: [number, number, number, number] | null = null
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    box = box ? [Math.min(box[0], x1), Math.min(box[1], y1), Math.max(box[2], x2), Math.max(box[3], y2)] : [x1, y1, x2, y2]
  }
  const done = new Uint8Array(cw * ch)
  for (let s = 0; s < count.length; s++) {
    if (!count[s] || done[s]) continue
    let [x1, y1, x2, y2, dark] = [cw, ch, 0, 0, 0]
    const stack = [s]
    done[s] = 1
    while (stack.length) {
      const c = stack.pop()!
      const [x, y] = [c % cw, Math.floor(c / cw)]
      ;[x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)]
      dark += count[c]
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [nx, ny] = [x + dx, y + dy]
        const n = ny * cw + nx
        if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && count[n] && !done[n]) {
          done[n] = 1
          stack.push(n)
        }
      }
    }
    if (scan) {
      if (dark < 8) continue
      const [tw, th] = [(x2 - x1 + 1) / cw, (y2 - y1 + 1) / ch]
      if (((x1 === 0 || x2 === cw - 1) && tw < 0.05) || ((y1 === 0 || y2 === ch - 1) && th < 0.05)) continue
      // A shadow all around the sheet is one piece.
      if (x1 === 0 && y1 === 0 && x2 === cw - 1 && y2 === ch - 1 && dark < w * h * 0.1) continue
    }
    add(x1 * CELL, y1 * CELL, Math.min(w, (x2 + 1) * CELL), Math.min(h, (y2 + 1) * CELL))
  }
  if (!box) return null
  const [x1, y1, x2, y2] = box as [number, number, number, number]
  return { top: y1, left: x1, right: w - x2, bottom: h - y2 }
}
