import { PDFDocument, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { FieldObj, Page, Rot } from '../../src/core/types'
import { buildPdf } from '../../src/core/writer'
import { fonts, formPdf, makePdf, openPdf, page } from './helpers'

const build = (pages: Page[], source: Record<string, Uint8Array>) => buildPdf({ pages, source: (id) => source[id], asset: () => { throw new Error() }, fonts })
const field = (o: Partial<FieldObj>): FieldObj => ({ id: String(Math.random()), type: 'field', kind: 'text', frame: 0, opacity: 1, x: 100, y: 100, w: 150, h: 20, name: '이름', multiline: false, required: false, size: 0, options: [], value: '', border: true, ...o })
type A = { fieldName: string; fieldType: string; fieldValue: unknown; rect: number[]; rotation?: number; required?: boolean; multiLine?: boolean; checkBox?: boolean; combo?: boolean; options?: { displayValue: string }[]; textContent?: string[] }
const annots = async (bytes: Uint8Array) => (await openPdf(bytes)).pages.map((p) => p.annotations as unknown as A[])

describe('new form fields', () => {
  it('stand where they were drawn, with their settings, and can be filled in afterwards', async () => {
    const objects = [
      field({ value: '홍길동', required: true }),
      field({ y: 140, h: 60, multiline: true, name: '메모' }),
      field({ kind: 'check', y: 220, w: 14, h: 14, name: '동의', value: 'Yes' }),
      field({ kind: 'list', y: 250, name: '도시', options: ['서울', '', '부산'], value: '부산' }),
    ]
    const bytes = await build([page('s', 0, { objects })], { s: await makePdf('S', 1) })
    const [list] = await annots(bytes)
    expect(list.map((a) => a.fieldName)).toEqual(['이름', '메모', '동의', '도시'])
    const [name, memo, agree, city] = list
    expect(name).toMatchObject({ fieldValue: '홍길동', required: true })
    expect(name.textContent?.join('')).toBe('홍길동')
    expect(memo).toMatchObject({ multiLine: true, required: false })
    expect(agree).toMatchObject({ checkBox: true, fieldValue: 'Yes' })
    expect(city).toMatchObject({ combo: true, fieldValue: ['부산'] })
    expect(city.options!.map((o) => o.displayValue)).toEqual(['서울', '부산'])
    const h = (await PDFDocument.load(bytes)).getPage(0).getHeight()
    expect(name.rect.map(Math.round)).toEqual([100, Math.round(h - 120), 250, Math.round(h - 100)])

    const again = await annots(await build([page('f', 0, { form: { 이름: '김철수', 동의: '', 도시: '서울' } })], { f: bytes }))
    expect(again[0].map((a) => a.fieldValue)).toEqual(['김철수', '', 'Off', ['서울']])
  })

  it('get names of their own, also next to the fields a form has', async () => {
    const objects = [field({ name: 'memo' }), field({ name: 'memo', y: 200 }), field({ name: ' a.b ', y: 300 }), field({ name: ' ', y: 400 })]
    const bytes = await build([page('s', 0, { objects }), page('s', 1)], { s: await formPdf() })
    const names = (await PDFDocument.load(bytes)).getForm().getFields().map((f) => f.getName())
    expect(names).toEqual(expect.arrayContaining(['memo', 'memo_2', 'memo_3', 'a b', 'text']))
    expect(new Set(names).size).toBe(names.length)
  })

  it('stand upright on turned pages', async () => {
    for (const rotate of [90, 180, 270] as Rot[]) {
      const bytes = await build([page('s', 0, { rotate, objects: [field({ frame: rotate, value: 'Up' })] } as Partial<Page>)], { s: await makePdf('S', 1) })
      const doc = await PDFDocument.load(bytes)
      const w = doc.getForm().getTextField('이름').acroField.getWidgets()[0]
      const r = w.getRectangle()
      expect([r.width, r.height].map(Math.round)).toEqual(rotate % 180 ? [20, 150] : [150, 20])
      expect(String(w.dict.lookup(PDFName.of('MK'))).includes(`/R ${rotate}`)).toBe(true)
    }
  })
})
