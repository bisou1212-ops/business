import { expect, test } from 'vitest'
import { type BatchSettings, effective, fileName, marksOf, stemOf } from '../../src/core/batch'
const defaultMark = { text: '', row: 'footer', at: 1, running: false, replace: false } as const

test('결과 파일 이름은 윈도우에서 쓸 수 있는 것만 받는다', () => {
  expect(fileName('견적서 모음')).toBe('견적서 모음')
  expect(fileName('a/b:c')).toBe('abc')
  expect(fileName('끝. .')).toBe('끝')
  for (const bad of ['', '  ', '???', 'CON', 'lpt1']) expect(fileName(bad)).toBeNull()
  expect(stemOf('v1.2 견적.pdf')).toBe('v1.2 견적')
})

test('글은 고른 자리에만 들어가고 파일 이름이 채워진다', () => {
  const m = marksOf({ ...defaultMark, text: '{파일} {쪽}', row: 'header', at: 2 }, '값$&', 7)
  expect([m.header, m.footer, m.start]).toEqual([['', '', '값$& {쪽}'], ['', '', ''], 7])
})

test('Office로 바꿀 때 맞지 않는 설정은 빼고 넘긴다', () => {
  const s: BatchSettings = { ocr: 'kor', mark: null, watermark: null, shrink: 'small', password: 'x', output: 'docx', dpi: 150, suffix: '', merged: '', outline: true, open: '', signed: false }
  expect(effective(s)).toMatchObject({ ocr: 'kor', shrink: null, password: null })
  expect(effective({ ...s, output: 'merge' })).toMatchObject({ shrink: 'small', password: 'x' })
})
