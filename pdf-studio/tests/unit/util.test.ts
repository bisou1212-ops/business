import { describe, expect, it } from 'vitest'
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

describe('search', () => {
  it('matches across text pieces and line breaks, ignoring case', () => {
    expect(findInItems(items('계약', '서 검토'), '계약서')).toEqual([[[0, 0, 2], [1, 0, 1]]])
    expect(findInItems(items('계약|', '서'), '계약서')).toEqual([[[0, 0, 2], [1, 0, 1]]])
    expect(findInItems(items('Hello|', 'World'), 'hello world')).toHaveLength(1)
    expect(findInItems(items('a.b axb'), 'a.b')).toEqual([[[0, 0, 3]]])
    expect(findInItems(items('x'), '  ')).toEqual([])
  })
})
