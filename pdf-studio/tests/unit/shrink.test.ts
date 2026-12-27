import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
// The decoder PDF.js uses for its own pictures.
// @ts-expect-error It comes without types.
import { JpegImage } from 'pdfjs-dist/image_decoders/pdf.image_decoders.mjs'
import { encodeJpeg, jpegInfo, plainJpeg } from '../../src/core/jpeg'
import { collectGarbage } from '../../src/core/pageTree'
import { type Pixels, scaleDown, type ShrinkLevel, shrinkPdf } from '../../src/core/shrink'
import { makePdf, openPdf } from './helpers'

const decode = (b: Uint8Array): Pixels => {
  const j = new JpegImage()
  j.parse(b)
  const comps = jpegInfo(b)!.comps as 1 | 3
  return { data: new Uint8Array(j.getData({ width: j.width, height: j.height, forceRGB: comps === 3 })), w: j.width, h: j.height, comps }
}
const readJpeg = async (b: Uint8Array) => decode(b)
/** Soft waves with a sharp dark block, as in a photo with some print on it. */
const photo = (w: number, h: number, comps: 1 | 3): Pixels => {
  const data = new Uint8Array(w * h * comps)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < comps; c++) data[(y * w + x) * comps + c] = x > w * 0.6 && y > h * 0.7 ? 20 : 128 + 90 * Math.sin((x / w) * 6 + c) * Math.cos((y / h) * 5) + ((x * 7 + y * 13) % 9)
  return { data, w, h, comps }
}
const off = (a: Uint8Array, b: Uint8Array) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length

describe('JPEG', () => {
  it.each([[64, 64, 1], [37, 51, 1], [1, 1, 3], [130, 77, 3], [16, 200, 3]] as const)('writes %i×%i with %i colours so that others can read it', (w, h, comps) => {
    const p = photo(w, h, comps)
    for (const q of [60, 85, 95]) {
      const back = decode(encodeJpeg(p.data, w, h, comps, q))
      expect([back.w, back.h, back.comps]).toEqual([w, h, comps])
      expect(off(p.data, back.data)).toBeLessThan(q > 90 ? 4 : 9)
    }
  })

  it('copes with noise, and leaves out what viewers of a PDF ignore', () => {
    const w = 96
    let r = 1
    const noise = new Uint8Array(w * w).map(() => (r = (r * 1103515245 + 12345) & 0x7fffffff) >> 16)
    const jpg = encodeJpeg(noise, w, w, 1, 100)
    expect(off(noise, decode(jpg).data)).toBeLessThan(2)
    const exif = new Uint8Array([...jpg.subarray(0, 2), 0xff, 0xe1, 0, 8, 1, 2, 3, 4, 5, 6, ...jpg.subarray(2)])
    expect(plainJpeg(exif)).toEqual(jpg)
  })

  it('averages when scaling down', () => {
    const s = scaleDown({ data: Uint8Array.from([0, 100, 200, 0, 100, 200]), w: 3, h: 2, comps: 1 }, 2, 1)
    expect([...s.data]).toEqual([33, 167])
  })
})

describe('making a file smaller', () => {
  type Draw = [w: number, h: number]
  const file = async (dict: Record<string, unknown>, bytes: Uint8Array, draws: Draw[] = [[200, 200]], more?: (doc: PDFDocument, image: PDFRef) => void) => {
    const doc = await PDFDocument.load(await makePdf('Text', draws.length))
    const image = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, ...dict } as never) as unknown as PDFDict, bytes))
    draws.forEach(([w, h], i) => {
      const p = doc.getPage(i)
      const im = p.node.newXObject('Im', image)
      p.node.addContentStream(doc.context.register(doc.context.stream(`\nq ${w} 0 0 ${h} 50 300 cm ${im} Do Q`)))
    })
    more?.(doc, image)
    return doc.save()
  }
  const run = async (b: Uint8Array, level: ShrinkLevel = 'normal') => {
    const r = await shrinkPdf(b, { level, readJpeg })
    const doc = await PDFDocument.load(r.bytes)
    const images = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image') ? [o] : []))
    return { ...r, doc, images, size: images.map((i) => (i.dict.get(PDFName.of('Width')) as PDFNumber).asNumber()) }
  }
  const flate = (p: Pixels) => zlibSync(p.data)
  const RGB = { Width: 1200, Height: 1200, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }

  it('brings pictures to the resolution they are shown at, and leaves the text', async () => {
    const p = photo(1200, 1200, 3)
    const src = await file({ ...RGB, Filter: 'DCTDecode' }, encodeJpeg(p.data, 1200, 1200, 3, 92))
    const r = await run(src)
    // 200 pt at 150 dpi.
    expect(r.size).toEqual([417])
    expect([r.pictures, r.changed, r.skipped]).toEqual([1, 1, 0])
    expect(r.bytes.length).toBeLessThan(src.length / 4)
    expect(off(decode(r.images[0].contents).data, scaleDown(p, 417, 417).data)).toBeLessThan(6)
    expect((await openPdf(r.bytes)).pages[0].text).toBe('Text-1')
    expect((await run(src, 'small')).size).toEqual([278])
    expect((await run(src, 'lossless')).images[0].contents).toEqual(encodeJpeg(p.data, 1200, 1200, 3, 92))
  })

  it('goes by the largest place a picture is used in', async () => {
    const p = photo(1200, 1200, 3)
    expect((await run(await file(RGB, flate(p), [[50, 50], [400, 400]]))).size).toEqual([833])
    // Turned by a quarter, and nested in a form.
    expect((await run(await file(RGB, flate(p), [[200, 200]], (doc, image) => {
      const form = doc.context.register(doc.context.stream('0 2 -2 0 0 0 cm 100 0 0 100 0 0 cm /Z Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 500, 500], Matrix: [2, 0, 0, 2, 0, 0], Resources: { XObject: { Z: image } } as never }))
      const f = doc.getPage(0).node.newXObject('F', form)
      doc.getPage(0).node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`${f} Do`)))
    }))).size).toEqual([833])
  })

  it('leaves pictures alone whose size it cannot know or whose kind it does not handle', async () => {
    const p = photo(1200, 1200, 3)
    const pattern = await file(RGB, flate(p), [[200, 200]], (doc, image) => {
      doc.context.register(doc.context.stream('/P Do', { PatternType: 1, Resources: { XObject: { P: image } } as never }))
      const n = doc.context.largestObjectNumber
      doc.catalog.set(PDFName.of('Keep'), PDFRef.of(n))
    })
    expect(await run(pattern)).toMatchObject({ size: [1200], skipped: 1 })
    const same = { size: [1200], changed: 0 }
    expect(await run(await file({ ...RGB, ColorSpace: 'DeviceCMYK' }, zlibSync(new Uint8Array(1200 * 1200 * 4).map((_, i) => (i * i) >> 7))))).toMatchObject(same)
    expect(await run(await file({ ...RGB, Decode: [1, 0, 1, 0, 1, 0] }, flate(p)))).toMatchObject(same)
    expect(await run(await file({ ...RGB, Mask: [0, 5, 0, 5, 0, 5] }, flate(p)))).toMatchObject(same)
    expect(await run(await file({ ...RGB, Filter: 'JPXDecode' }, flate(p)))).toMatchObject(same)
    // A damaged one does not stop the rest.
    expect(await run(await file(RGB, flate(p).slice(0, 5000)))).toMatchObject(same)
  })

  it('reads numbered colours and prepared rows, and scales masks along', async () => {
    const w = 1200
    const at = (i: number) => Math.floor((i % w) / 100) + ((i / w / 200) | 0)
    const indexed = await run(await file({ Width: w, Height: w, Filter: 'FlateDecode', ColorSpace: ['Indexed', 'DeviceGray', 255, null] }, zlibSync(new Uint8Array(w * w)), [[200, 200]]))
    expect(indexed.changed).toBe(0) // No table of colours; nothing to go by.
    const p = photo(w, w, 1)
    const rows = new Uint8Array((w + 1) * w)
    for (let y = 0; y < w; y++) {
      rows[y * (w + 1)] = 1 + (y % 4)
      for (let x = 0; x < w; x++) {
        const [l, u, c] = [x ? p.data[y * w + x - 1] : 0, y ? p.data[(y - 1) * w + x] : 0, x && y ? p.data[(y - 1) * w + x - 1] : 0]
        const q = l + u - c
        const paeth = Math.abs(q - l) <= Math.abs(q - u) && Math.abs(q - l) <= Math.abs(q - c) ? l : Math.abs(q - u) <= Math.abs(q - c) ? u : c
        rows[y * (w + 1) + 1 + x] = p.data[y * w + x] - [l, u, (l + u) >> 1, paeth][y % 4]
      }
    }
    const r = await run(await file({ Width: w, Height: w, ColorSpace: 'DeviceGray', Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Columns: w } }, zlibSync(rows), [[200, 200]], (doc, image) => {
      const mask = new Uint8Array(w * w).map((_, i) => (at(i) * 37 + ((i * 31) % 7)) & 255)
      const ref = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, Width: w, Height: w, ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }) as PDFDict, zlibSync(mask)))
      ;(doc.context.lookup(image) as PDFRawStream).dict.set(PDFName.of('SMask'), ref)
    }))
    expect(r.size).toEqual([417, 417])
    const main = r.images.find((i) => i.dict.has(PDFName.of('SMask')))!
    expect(main.dict.has(PDFName.of('DecodeParms'))).toBe(false)
    expect(jpegInfo(main.contents)!.comps).toBe(1)
    expect(off(decode(main.contents).data, scaleDown(p, 417, 417).data)).toBeLessThan(6)
  })

  it('keeps what is in the file several times only once, and packs loose content', async () => {
    const p = photo(300, 300, 3)
    const doc = await PDFDocument.create()
    const long = '0 0 m 10 10 l S\n'.repeat(5000)
    for (let i = 0; i < 6; i++) {
      const page = doc.addPage([300, 300])
      const im = page.node.newXObject('Im', doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, Width: 300, Height: 300, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' }) as PDFDict, flate(p))))
      page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`${long}q 250 0 0 250 ${i} 0 cm ${im} Do Q`)))
    }
    const src = await doc.save()
    const r = await run(src, 'lossless')
    expect(r.images).toHaveLength(1)
    expect(r.bytes.length).toBeLessThan(src.length / 5)
    const refs = r.doc.getPages().map((q) => (q.node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict).values()[0])
    expect(new Set(refs).size).toBe(1)
    expect(new Set(r.doc.getPages().map((q) => String(q.node.get(PDFName.of('Contents'))))).size).toBe(6)
  })
})

it('keeps what an unreadable object refers to', async () => {
  const doc = await PDFDocument.create()
  doc.addPage()
  const target = doc.context.register(PDFArray.withContext(doc.context))
  doc.catalog.set(PDFName.of('X'), doc.context.register(PDFInvalidObject.of(new TextEncoder().encode(`<< /A ${target.objectNumber} 0 R /B (`))))
  collectGarbage(doc.context)
  expect(doc.context.lookup(target)).toBeInstanceOf(PDFArray)
})
