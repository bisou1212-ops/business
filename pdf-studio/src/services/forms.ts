import type { FieldValue, Page } from '../core/types'
import { totalRot } from '../core/types'
import { sources } from '../state/store'
import { pageView } from './pageDoc'
import type { PDFDocumentProxy } from './pdfjs'

export interface FormInfo {
  /** Page numbers (from 0) by field name; empty when the file does not say. */
  fields: Map<string, number[]>
  /** Some values are worked out by the form itself, which is not done here. */
  calculates: boolean
}

type Raw = { type?: string; page?: number; actions?: Record<string, unknown> | null }
const FILLABLE = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox'])

export async function readForm(pdf: PDFDocumentProxy): Promise<FormInfo | undefined> {
  const found = (await pdf.getFieldObjects()) as unknown as Map<string, Raw[]> | null
  if (!found) return undefined
  const fields = new Map<string, number[]>()
  let calculates = false
  for (const [name, list] of found) {
    const own = list.filter((f) => FILLABLE.has(f.type ?? ''))
    if (!own.length) continue
    fields.set(name, own.some((f) => (f.page ?? -1) < 0) ? [] : [...new Set(own.map((f) => f.page!))])
    calculates ||= own.some((f) => !!f.actions && 'Calculate' in f.actions)
  }
  calculates ||= !!(await pdf.getCalculationOrderIds())?.length
  return fields.size ? { fields, calculates } : undefined
}

export interface Field {
  id: string
  name: string
  label: string
  kind: 'text' | 'check' | 'radio' | 'combo' | 'list'
  /** On the page as displayed, in points. */
  x: number
  y: number
  w: number
  h: number
  value: FieldValue
  readOnly: boolean
  required: boolean
  multiline: boolean
  password: boolean
  comb: boolean
  several: boolean
  /** Takes text that is not in the list. */
  open: boolean
  max: number
  size: number
  align: 'left' | 'center' | 'right'
  /** What "on" is called. */
  on: string
  options: { value: string; label: string }[]
}

const EDITABLE_COMBO = 1 << 18

export const hasForm = (p: Page) => !!((p.src && sources.get(p.src)?.form) || (p.flow?.carry?.page.src && sources.get(p.flow.carry.page.src)?.form))

/** The fields shown on a page, with the values the file came with. */
export async function pageFields(page: Page): Promise<Field[]> {
  const { pdf, index } = await pageView({ ...page, form: undefined })
  const p = await pdf.getPage(index + 1)
  const view = p.getViewport({ scale: 1 / p.userUnit, rotation: totalRot(page) })
  const list = (await p.getAnnotations()) as any[]
  return list.flatMap((a): Field[] => {
    if (a.subtype !== 'Widget' || a.hidden || (a.annotationFlags ?? 0) & (2 | 32) || !a.fieldName) return []
    const kind = a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? (a.combo ? 'combo' : 'list') : a.checkBox ? 'check' : a.radioButton ? 'radio' : null
    if (!kind) return []
    const [[x1, y1], [x2, y2]] = [view.convertToViewportPoint(a.rect[0], a.rect[1]), view.convertToViewportPoint(a.rect[2], a.rect[3])]
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
    if (box.w < 2 || box.h < 2) return []
    const raw = a.fieldValue
    const options = (a.options ?? []).map((o: { exportValue: string; displayValue: string }) => ({ value: o.exportValue, label: o.displayValue }))
    const button = kind === 'check' || kind === 'radio'
    return [{
      ...box, kind, id: a.id, name: a.fieldName, label: a.alternativeText || a.fieldName,
      value: kind === 'list' ? (Array.isArray(raw) ? raw : raw ? [raw] : []) : button ? (raw && raw !== 'Off' ? String(raw) : '') : String((Array.isArray(raw) ? raw[0] : raw) ?? ''),
      readOnly: !!a.readOnly, required: !!a.required, multiline: !!a.multiLine, password: !!a.password, comb: !!a.comb, several: !!a.multiSelect,
      open: !!((a.fieldFlags ?? 0) & EDITABLE_COMBO), max: a.maxLen || 0, size: a.defaultAppearanceData?.fontSize || 0,
      align: (['left', 'center', 'right'] as const)[a.textAlignment ?? 0] ?? 'left', on: String((kind === 'radio' ? a.buttonValue : a.exportValue) ?? 'Yes'), options,
    }]
  })
}
