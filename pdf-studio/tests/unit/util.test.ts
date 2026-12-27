import { describe, expect, it } from 'vitest'
import { impose, type PrintLayout, sheetFor } from '../../src/core/paper'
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

describe('모아찍기', () => {
  const p = (width: number, height: number) => ({ id: '', src: null, index: 0, width, height, baseRotate: 0 as const, rotate: 0 as const, objects: [] })
  const list = (n: number, w = 595, h = 842) => Array.from({ length: n }, () => p(w, h))
  const l = (o: Partial<PrintLayout>): PrintLayout => ({ paper: 'a4', kind: 'many', per: 4, order: 'across', border: false, ...o })
  it.each([2, 4, 6, 8, 9, 16])('한 면에 %i쪽을 겹치지 않고 용지 안에 놓는다', (per) => {
    for (const [w, h] of [[595, 842], [960, 540]]) {
      const sides = impose(list(per + 1, w, h), l({ per }))
      expect(sides.map((s) => s.cells.length)).toEqual([per, 1])
      const { cells, paper } = sides[0]
      for (const [i, c] of cells.entries()) {
        expect(Math.min(c.x, c.y, paper[0] - c.x - c.w, paper[1] - c.y - c.h)).toBeGreaterThan(13.9)
        expect(c.w / c.h).toBeCloseTo(w / h)
        for (const o of cells.slice(i + 1)) expect(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y).toBe(true)
      }
      expect(sides[1].cells[0]).toMatchObject({ x: cells[0].x, y: cells[0].y, page: per })
    }
  })
  it('용지를 쪽이 크게 나오는 쪽으로 돌리고 순서를 지킨다', () => {
    expect(impose(list(2), l({ per: 2 }))[0].paper).toEqual([841.89, 595.28])
    expect(impose(list(2, 960, 540), l({ per: 2 }))[0].paper).toEqual([595.28, 841.89])
    const at = (order: 'across' | 'down') => impose(list(4), l({ order }))[0].cells.map((c) => [c.x > 200, c.y > 200].map(Number).join(''))
    expect(at('across')).toEqual(['00', '10', '01', '11'])
    expect(at('down')).toEqual(['00', '01', '10', '11'])
  })
  it('소책자는 접었을 때 순서대로 넘어간다', () => {
    const show = (n: number) => impose(list(n), l({ kind: 'booklet' })).map((s) => ['', ''].map((_, half) => s.cells.find((c) => +(c.x > 400) === half)?.page ?? '-').join(' '))
    expect(show(8)).toEqual(['7 0', '1 6', '5 2', '3 4'])
    expect(show(5)).toEqual(['- 0', '1 -', '- 2', '3 4'])
    expect(show(1)).toEqual(['- 0', '- -'])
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
