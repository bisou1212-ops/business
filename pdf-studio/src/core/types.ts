import type { Box } from './geometry'
import type { Cell } from './blanks'
import type { Marks } from './marks'
import type { Ocr } from './ocr'
import type { PictureEdit } from './pictures'
import type { FlowIn } from './push'
import type { TextEdit } from './textEdit'
import type { Watermark } from './watermark'

export type Rot = 0 | 90 | 180 | 270
export type Point = [number, number]

/**
 * Objects the user adds on top of a page.
 *
 * Geometry is in points, top-left origin, y down, in the page as it was displayed when the object
 * was created (`frame` = the page's total rotation at that moment). That keeps every object
 * axis-aligned in its own frame; geometry.ts converts frames to the current view and to PDF space.
 */
interface Base {
  id: string
  frame: Rot
  x: number
  y: number
  w: number
  h: number
  opacity: number
}

export type FontFamily = 'sans' | 'serif'

export interface TextObj extends Base {
  type: 'text'
  text: string
  font: FontFamily
  bold: boolean
  size: number
  color: string
  align: 'left' | 'center' | 'right'
  /** Written in a cell or on a rule of a form, where it has to fit. */
  cell?: Cell
  /** Header, footer or page number: not part of the text itself. */
  pagination?: boolean
}
export interface ImageObj extends Base {
  type: 'image'
  asset: string
  /** Its text has been recognised: it stays in place under that text. */
  read?: boolean
}
export interface MarkupObj extends Base {
  type: 'highlight' | 'underline' | 'strikeout'
  color: string
  /** One rectangle per text line: x, y, w, h. */
  rects: [number, number, number, number][]
}
export interface NoteObj extends Base {
  type: 'note'
  color: string
  text: string
}
export interface ShapeObj extends Base {
  type: 'rect' | 'ellipse'
  color: string
  fill: string | null
  stroke: number
}
export interface LineObj extends Base {
  type: 'line' | 'arrow'
  color: string
  stroke: number
  /** Which corner of the box the line starts from (0 or 1 on each axis); it ends at the opposite one. */
  from: [0 | 1, 0 | 1]
}
export interface InkObj extends Base {
  type: 'ink' | 'signature'
  color: string
  stroke: number
  /** Points relative to the box, 0..1. */
  paths: Point[][]
}
/** A place to be deleted for good. Only a mark: never written into a file. */
export interface RedactObj extends Base {
  type: 'redact'
  /** What was found there, if it was found by searching. */
  text?: string
}
/** A new field of a form. Once saved, it is one like any other in the file. */
export interface FieldObj extends Base {
  type: 'field'
  kind: 'text' | 'check' | 'list'
  name: string
  multiline: boolean
  required: boolean
  /** 0 = as large as fits. */
  size: number
  options: string[]
  value: string
  border: boolean
}
export type Obj = FieldObj | TextObj | ImageObj | MarkupObj | NoteObj | ShapeObj | LineObj | InkObj | RedactObj
export type ObjType = Obj['type']

/** Written into the page content; everything else becomes a standard PDF annotation. */
export const isContent = (o: Obj) => o.type === 'text' || o.type === 'image' || o.type === 'signature'
/** Drawing order, on screen and in the file: page content, then highlights, then other annotations. */
export const layerOf = (o: Obj) => (isContent(o) ? 0 : o.type === 'highlight' ? 1 : 2)
export const zOrder = (objs: Obj[]) => [0, 1, 2].flatMap((n) => objs.filter((o) => layerOf(o) === n))

export interface Page {
  id: string
  /** null = blank page */
  src: string | null
  index: number
  /** Unrotated visible size (crop box). */
  width: number
  height: number
  baseRotate: Rot
  /** Rotation added by the user. */
  rotate: Rot
  /** The part that is shown, in the upright page (y down); the rest is cut off but still there. */
  trim?: Box
  objects: Obj[]
  /** Changes to text that was already in the file. */
  edits?: TextEdit[]
  /** Changes to pictures that came with the file. */
  pictures?: PictureEdit[]
  /** Set where text runs over from one page to the next. */
  flow?: PageFlow
  /** Headers, footers and page numbers added here. */
  marks?: Marks
  watermark?: Watermark
  /** Form fields filled in here, by name. */
  form?: FieldValues
  /** Text recognised on a scan, kept invisible over it. */
  ocr?: Ocr
}

/** Text, or the state of a button ('' = off); several for lists. */
export type FieldValue = string | string[]
export type FieldValues = Record<string, FieldValue>

export interface PageFlow extends FlowIn {
  carry?: Carry
  /** Put in for the overflow alone; goes away with it. */
  auto?: boolean
}
/** Part of an earlier page shown on this one. Complete in itself, so that pages can be moved or taken out. */
export interface Carry {
  /** Id of the page it comes from. */
  from: string
  /** That page as it was written, without objects and without what it took over itself. */
  page: Page
  /** Which part of it (from 1), what heights that covers, and where it begins on this page. */
  part: number
  lo: number
  hi: number
  at: number
}

export interface Asset {
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

export const totalRot = (p: Page) => ((p.baseRotate + p.rotate) % 360) as Rot

export const isRedact = (o: Obj): o is RedactObj => o.type === 'redact'
export const isRead = (o: Obj) => o.type === 'image' && !!o.read

let n = 0
export const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
