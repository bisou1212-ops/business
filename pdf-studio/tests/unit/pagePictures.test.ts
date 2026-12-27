import { crc32, deflateSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { encodeJpeg } from '../../src/core/jpeg'
import { MAX_PIXELS, MAX_SIDE, pictureNames, pictureSize, strips, withDpi } from '../../src/core/pagePictures'

test('해상도에 맞는 크기를 내고 아주 큰 쪽은 낮춘다', () => {
  expect(pictureSize(595.28, 841.89, 150)).toEqual({ w: 1240, h: 1754, dpi: 150 })
  for (const [w, h] of [[14400, 14400], [100, 14400], [2384, 3370]]) {
    const s = pictureSize(w, h, 600)
    expect(s.w * s.h).toBeLessThanOrEqual(MAX_PIXELS)
    expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(MAX_SIDE)
    expect(s.dpi).toBeLessThan(600)
    expect(s.w / s.h).toBeCloseTo(w / h, 1)
  }
  expect(pictureSize(0.1, 0.1, 96)).toMatchObject({ w: 1, h: 1 })
})

test('이어 붙일 때 한계를 넘지 않게 나누고 빠지는 쪽이 없다', () => {
  expect(strips([{ w: 10, h: 10 }, { w: 20, h: 5 }])).toEqual([[0, 1]])
  const pages = Array.from({ length: 40 }, (_, i) => ({ w: i === 7 ? 9000 : 1240, h: 1754 }))
  const out = strips(pages)
  expect(out.flat()).toEqual(pages.map((_, i) => i))
  expect(out.length).toBeGreaterThan(1)
  for (const g of out) {
    const h = g.reduce((s, i) => s + pages[i].h, 0)
    expect(h).toBeLessThanOrEqual(MAX_SIDE)
    expect(h * Math.max(...g.map((i) => pages[i].w))).toBeLessThanOrEqual(MAX_PIXELS)
  }
})

test('이름은 쪽 순서대로 정렬된다', () => {
  expect(pictureNames('견적', [2, 10], 'jpg')).toEqual(['견적_02.jpg', '견적_10.jpg'])
})

test('PNG와 JPG에 해상도를 적는다', () => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const n = Buffer.alloc(8)
    n.writeUInt32BE(data.length)
    n.writeUInt32BE(crc32(body), 4)
    return Buffer.concat([n.subarray(0, 4), body, n.subarray(4)])
  }
  const head = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])
  const rest = Buffer.concat([chunk('IDAT', deflateSync(Buffer.from([0, 9]))), chunk('IEND', Buffer.alloc(0))])
  const start = Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head)])
  const phys = Buffer.from([0, 0, 46, 35, 0, 0, 46, 35, 1])
  const png = withDpi(new Uint8Array(Buffer.concat([start, rest])), 300)
  expect(Buffer.from(png)).toEqual(Buffer.concat([start, chunk('pHYs', phys), rest]))
  expect(withDpi(png, 300)).toBe(png)

  const jpg = encodeJpeg(new Uint8Array(64).fill(90), 8, 8, 1, 90)
  const out = withDpi(jpg, 300)
  expect(out.length).toBe(jpg.length)
  if (String.fromCharCode(...jpg.subarray(6, 10)) === 'JFIF') expect([...out.subarray(13, 18)]).toEqual([1, 1, 44, 1, 44])
})
