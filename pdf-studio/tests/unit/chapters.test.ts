import { describe, expect, it } from 'vitest'
import { chapters, goesOn, type HeadLine, partNames, type Start, startsOf } from '../../src/core/chapters'

const at = (title: string, page: number, depth = 0, mid = false, parent: string | null = null): Start => ({ id: title, title, depth, parent, page, top: mid ? 400 : 0, mid })
const show = (p: ReturnType<typeof chapters>) => p.map((x) => `${x.title ?? '-'} ${x.from}-${x.to} [${x.marks}]`)

describe('장마다 나누기', () => {
  const list = [at('A', 1), at('A1', 1, 1), at('A2', 3, 1, true), at('B', 5, 0, true), at('B1', 6, 1)]
  it('쪽 중간에서 바뀌면 그 쪽을 양쪽에 넣거나 뒤쪽에만 넣는다', () => {
    expect(show(chapters(list, 9, 1, true))).toEqual(['- 0-0 []', 'A 1-5 [A,A1,A2]', 'B 5-8 [B,B1]'])
    expect(show(chapters(list, 9, 1, false))).toEqual(['- 0-0 []', 'A 1-4 [A,A1,A2]', 'B 5-8 [B,B1]'])
  })
  it('같은 쪽에서 시작하는 장과 첫 절은 한 파일로 만든다', () => {
    expect(show(chapters(list, 9, 2, true))).toEqual(['- 0-0 []', 'A1 1-3 [A,A1]', 'A2 3-5 [A2]', 'B 5-5 [B]', 'B1 6-8 [B1]'])
  })
  it('한 쪽에 여러 장이 있어도 모든 쪽이 어딘가에 들어간다', () => {
    const same = [at('A', 0), at('B', 0, 0, true), at('C', 0, 0, true), at('D', 2, 0, true)]
    expect(show(chapters(same, 4, 1, true))).toEqual(['A 0-0 [A]', 'B 0-0 [B]', 'C 0-2 [C]', 'D 2-3 [D]'])
    expect(show(chapters(same, 4, 1, false))).toEqual(['A 0-1 [A,B,C]', 'D 2-3 [D]'])
    expect(chapters([], 4, 1, true)).toEqual([])
  })
  it('책갈피를 쪽 순서로 놓고 쪽이 없는 것은 뺀다', () => {
    const b = (id: string, depth: number, page: string | null, y: number | null = null) => ({ id, title: id, depth, page, x: null, y })
    const starts = startsOf([b('z', 0, '2'), b('h', 0, null), b('a', 1, '1', 50), b('b', 1, '1', 20)], Number, (x) => x.y ?? 0)
    expect(starts.map((s) => [s.id, s.parent])).toEqual([['b', 'h'], ['a', 'h'], ['z', null]])
  })
  it('파일 이름은 순서대로, 쓸 수 없는 글자 없이, 겹치면 위 단계와 함께', () => {
    const parts = chapters([at('제1장: 총칙/정의', 0), at('개요', 2, 1, false, '제1장'), at('개요', 4, 1, false, '제2장'), at('???', 5), at('가'.repeat(100), 6)], 8, 2, true)
    expect(partNames(parts, '앞부분', '')).toEqual(['01_제1장 총칙정의', '02_제1장 개요', '03_제2장 개요', '04', `05_${'가'.repeat(70)}`])
    expect(partNames(chapters([at('A', 1)], 2, 1, true), '앞부분', '문서')).toEqual(['문서_01_앞부분', '문서_02_A'])
  })
})

describe('쪽 중간에서 시작하는지', () => {
  const l = (y: number, text: string): HeadLine => ({ at: y, text })
  const around = [[l(0.05, '연간 보고서 3'), l(0.2, '다른 글')]]
  it('머리말과 쪽 번호, 제목 자신은 앞 내용으로 치지 않는다', () => {
    expect(goesOn(0.12, '제2장 결과', [l(0.05, '연간 보고서 4'), l(0.03, '- 4 -'), l(0.11, '제2장'), l(0.3, '본문')], around)).toBe(false)
    expect(goesOn(0.12, '결과', [l(0.05, '제2장 결과와 분석 요약'), l(0.3, '본문')], around)).toBe(false)
    expect(goesOn(0, '결과', [l(0.1, '글')], [])).toBe(false)
  })
  it('앞 장의 글이나 그림이 있으면 중간에서 시작한 것이다', () => {
    expect(goesOn(0.2, '결과', [l(0.05, '연간 보고서 4'), l(0.1, '앞 장의 마지막 줄.')], around)).toBe(true)
    expect(goesOn(0.6, '결과', [], [])).toBe(true)
  })
})
