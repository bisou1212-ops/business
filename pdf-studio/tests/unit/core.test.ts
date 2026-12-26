import { describe, expect, it } from 'vitest'
import { apply, frameToView, invert, mul, rotatedSize, rotation } from '../../src/core/geometry'
import { check, encrypt, isOwnerPassword, decrypt } from '../../src/core/qpdf'
import { layoutText } from '../../src/core/textLayout'
import { Ttf } from '../../src/core/ttf'
import type { Rot } from '../../src/core/types'
import { font, makePdf, openPdf, sans, serif, subsetter } from './helpers'

describe('geometry', () => {
  it('maps the page corners onto the rotated page', () => {
    for (const r of [0, 90, 180, 270] as Rot[]) {
      const m = rotation(r, 100, 200)
      const [w, h] = rotatedSize(r, 100, 200)
      for (const c of [[0, 0], [100, 0], [0, 200], [100, 200]] as [number, number][]) {
        const [x, y] = apply(m, c)
        expect([0, w]).toContain(x + 0)
        expect([0, h]).toContain(y + 0)
      }
      mul(m, invert(m)).forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 1, 0, 0][i]))
    }
    // Clockwise: the top-left corner moves to the top right.
    expect(apply(frameToView(0, 90, 100, 200), [0, 0])).toEqual([200, 0])
  })
})

describe('text layout', () => {
  const lines = (s: string, w: number) => layoutText(s, 10, w, 'left', [sans]).runs.map((r) => r.text)
  it('breaks English between words and Korean between syllables, never before punctuation', () => {
    expect(lines('hello wonderful world', 60)).toEqual(['hello ', 'wonderful ', 'world'])
    expect(lines('가나다라마', 30)).toEqual(['가나다', '라마'])
    expect(lines('가나다.라마', 30).every((l) => !l.startsWith('.'))).toBe(true)
    expect(lines('abcdefghijklmnop', 30).join('')).toBe('abcdefghijklmnop')
  })
  it('falls back per character and reports what no font has', () => {
    const l = layoutText('가漢나😀', 10, 500, 'left', [serif, sans])
    expect(l.runs.map((r) => r.font === serif)).toEqual([true, false, true])
    expect(l.missing).toEqual(['😀'])
  })
  it('composes decomposed Hangul and keeps empty lines', () => {
    expect(lines('한글'.normalize('NFD'), 500)).toEqual(['한글'])
    expect(layoutText('a\n\nb', 10, 500, 'left', [sans]).height).toBeCloseTo(42)
  })
})

describe('font subset', () => {
  // pdf-lib's subsetter produced files whose text could be extracted but not seen.
  it.each(['NotoSansKR-Regular', 'NotoSansKR-Bold', 'NanumMyeongjo-Regular', 'NanumMyeongjo-Bold'])('keeps every outline of %s', async (n) => {
    const full = font(n)
    const gids = [...'가뷁힣AgT123쀍'].map((c) => full.glyph(c.codePointAt(0)!))
    expect(gids.every(Boolean)).toBe(true)
    const small = new Ttf((await subsetter)(full.bytes, gids), n)
    expect(small.bytes.length).toBeLessThan(150_000)
    for (const g of gids) {
      expect(glyphLength(small.bytes, g), `glyph ${g}`).toBeGreaterThan(10)
      expect(small.advance(g)).toBe(full.advance(g))
    }
  })
})

function glyphLength(b: Uint8Array, gid: number) {
  const v = new DataView(b.buffer, b.byteOffset)
  const table = (t: string) => {
    for (let i = 0; i < v.getUint16(4); i++) if (String.fromCharCode(...b.subarray(12 + i * 16, 16 + i * 16)) === t) return v.getUint32(20 + i * 16)
    throw new Error(t)
  }
  const loca = table('loca')
  return v.getInt16(table('head') + 50) ? v.getUint32(loca + gid * 4 + 4) - v.getUint32(loca + gid * 4) : 2 * (v.getUint16(loca + gid * 2 + 2) - v.getUint16(loca + gid * 2))
}

describe('qpdf', () => {
  it('encrypts and decrypts with a Korean password', async () => {
    const a = await makePdf('A', 1)
    const e = await encrypt(a, '비밀번호1!')
    await expect(openPdf(e)).rejects.toThrow()
    expect((await openPdf(e, '비밀번호1!')).pages[0].text).toBe('A-1')
    expect(await isOwnerPassword(e, '비밀번호1!')).toBe(true)
    expect((await openPdf(await decrypt(e, '비밀번호1!'))).pages[0].text).toBe('A-1')
    await expect(decrypt(e, 'wrong')).rejects.toThrow(/password/)
  })
  it('reports structural damage', async () => {
    const a = await makePdf('A', 2)
    expect(await check(a)).toBeNull()
    expect(await check(a.slice(0, a.length / 2))).not.toBeNull()
  })
})
