import { rotatedSize } from './geometry'
import { type Page, totalRot } from './types'

/** Portrait sizes in points. */
export const PAPERS = { a4: [595.28, 841.89], a3: [841.89, 1190.55], letter: [612, 792] } as const
export type Paper = keyof typeof PAPERS | 'original'

export interface Sheet {
  /** Paper size, turned to match the page. */
  paper: [number, number]
  /** Printed size of the page, centred on the paper. */
  w: number
  h: number
}

/** Shrinks pages that are larger than the paper; smaller ones keep their real size. */
export function sheetFor(page: Page, paper: Paper): Sheet {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  if (paper === 'original') return { paper: [w, h], w, h }
  const [short, long] = PAPERS[paper]
  const size: [number, number] = w > h ? [long, short] : [short, long]
  const k = Math.min(1, size[0] / w, size[1] / h)
  // A difference of a point is rounding in the file, not a smaller page.
  const s = k > 0.995 ? 1 : k
  return { paper: size, w: w * s, h: h * s }
}
