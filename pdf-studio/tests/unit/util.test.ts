import { describe, expect, it } from 'vitest'
import { sheetFor } from '../../src/core/paper'
import { chunk, moveItems, parseRanges } from '../../src/core/ranges'
import { findInItems } from '../../src/core/search'

const items = (...s: string[]) => s.map((str) => ({ str: str.replace('|', ''), hasEOL: str.endsWith('|') }))

describe('ranges', () => {
  it('parses and rejects', () => {
    expect(parseRanges('1-3, 5', 5)).toEqual([[0, 1, 2], [4]])
    for (const bad of ['', '0', '6', '3-1', '1-', 'a', '1,,2']) expect(parseRanges(bad, 5)).toBeNull()
    expect(chunk(5, 2)).toEqual([[0, 1], [2, 3], [4]])
  })
  it('moves a scattered selection together', () => {
    const at = (picked: number[], to: number) => moveItems([0, 1, 2, 3, 4], (n) => picked.includes(n), to).join('')
    expect(at([0, 2], 4)).toBe('13024')
    expect(at([4], 0)).toBe('40123')
    const same = [1, 2]
    expect(moveItems(same, (n) => n === 1, 1)).toBe(same)
  })
})

describe('print paper', () => {
  const p = (width: number, height: number, rotate: 0 | 90 = 0) => ({ id: '', src: null, index: 0, width, height, baseRotate: 0 as const, rotate, objects: [] })
  it('turns the paper, shrinks large pages and leaves small ones alone', () => {
    expect(sheetFor(p(595, 842), 'a4')).toEqual({ paper: [595.28, 841.89], w: 595, h: 842 })
    expect(sheetFor(p(595, 842, 90), 'a4').paper).toEqual([841.89, 595.28])
    const a3 = sheetFor(p(1190.55, 841.89), 'a4')
    expect(a3.w).toBeCloseTo(841.89, 0)
    expect(a3.h).toBeCloseTo(595.28, 0)
    expect(sheetFor(p(200, 100), 'a4')).toEqual({ paper: [841.89, 595.28], w: 200, h: 100 })
    expect(sheetFor(p(200, 100), 'original').paper).toEqual([200, 100])
  })
})

describe('search', () => {
  it('matches across text pieces and line breaks, ignoring case', () => {
    expect(findInItems(items('계약', '서 검토'), '계약서')).toEqual([[[0, 0, 2], [1, 0, 1]]])
    expect(findInItems(items('계약|', '서'), '계약서')).toEqual([[[0, 0, 2], [1, 0, 1]]])
    expect(findInItems(items('Hello|', 'World'), 'hello world')).toHaveLength(1)
    expect(findInItems(items('a.b axb'), 'a.b')).toEqual([[[0, 0, 3]]])
    expect(findInItems(items('x'), '  ')).toEqual([])
  })
})
