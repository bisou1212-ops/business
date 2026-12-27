import type { OfficeKind } from './convert'
import type { Marks } from './marks'
import type { PictureKind } from './pagePictures'
import type { OcrLang } from './ocr'
import type { ShrinkLevel } from './shrink'
import type { Watermark } from './watermark'

export type BatchOutput = 'pdf' | 'merge' | OfficeKind | PictureKind
/** One line of text at one place, on every page. */
export interface BatchMark {
  text: string
  row: 'header' | 'footer'
  /** Left, centre, right. */
  at: 0 | 1 | 2
  /** Numbers go on from one file to the next. */
  running: boolean
  /** Takes out page numbers the files already have. */
  replace: boolean
}
/** What is done to every file, in this order; null for what is left out. */
export interface BatchSettings {
  ocr: OcrLang | null
  mark: BatchMark | null
  watermark: Watermark | null
  shrink: ShrinkLevel | null
  /** To open the results with. */
  password: string | null
  output: BatchOutput
  /** Of pictures. */
  dpi: number
  /** Put behind the name of each file. */
  suffix: string
  /** Name of the one file everything is merged into. */
  merged: string
  /** The merged file gets a bookmark for every file in it. */
  outline: boolean
  /** Tried on files that are protected. */
  open: string
  /** Changes signed files too, which makes their signatures invalid. */
  signed: boolean
}

const MM = 72 / 25.4
const FILE = /\{(?:파일|file)\}/gi
export const TOTAL_PAGES = /\{(?:전체|pages)\}/i

export function marksOf(m: BatchMark, file: string, start: number): Marks {
  const row = (r: BatchMark['row']): Marks['header'] => [0, 1, 2].map((k) => (r === m.row && k === m.at ? m.text.replace(FILE, () => file) : '')) as Marks['header']
  return { header: row('header'), footer: row('footer'), font: 'sans', bold: false, size: 10, color: '#333333', top: 10 * MM, bottom: 10 * MM, side: 20 * MM, start, all: true }
}

export const isPicture = (o: BatchOutput): o is PictureKind => o === 'png' || o === 'jpg'

/** Settings that make no sense for the kind of result are left aside. */
export const effective = (s: BatchSettings): BatchSettings =>
  s.output === 'pdf' || s.output === 'merge' ? s : { ...s, watermark: isPicture(s.output) ? s.watermark : null, shrink: null, password: null }

/** A name without what file systems do not take, or null when nothing is left. */
export function fileName(s: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim()
  return clean && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? clean : null
}
export const stemOf = (name: string) => name.replace(/\.[^.]+$/, '')
