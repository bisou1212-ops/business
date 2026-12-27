import { createCanvas } from '@napi-rs/canvas'
import { zlibSync } from 'fflate'
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { cutArea, cutLines } from '../../src/core/cut'
import { findPrivate, KINDS } from '../../src/core/findPrivate'
import { encodeJpeg } from '../../src/core/jpeg'
import { type Bounds, readPageText } from '../../src/core/pageText'
import { checkRedacted, redactPdf, type RedactInput, type RedactTools } from '../../src/core/redact'
import { buildPdf } from '../../src/core/writer'
import { fonts, openPdf, page, textObj } from './helpers'

const N = (s: string) => PDFName.of(s)

async function render(pdf: Uint8Array, index: number, scale: number) {
  const doc = await getDocument({ data: pdf.slice(), verbosity: 0, standardFontDataUrl: `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/` }).promise
  const p = await doc.getPage(index + 1)
  const v = p.getViewport({ scale, rotation: 0 })
  const canvas = createCanvas(Math.round(v.width), Math.round(v.height))
  await p.render({ canvas: canvas as never, viewport: v, annotationMode: 0 }).promise
  const [w, h] = [canvas.width, canvas.height]
  return { data: canvas.getContext('2d').getImageData(0, 0, w, h).data, w, h }
}
const tools: RedactTools = {
  readJpeg: async (b) => {
    const { loadImage } = await import('@napi-rs/canvas')
    const img = await loadImage(Buffer.from(b))
    const c = createCanvas(img.width, img.height)
    c.getContext('2d').drawImage(img, 0, 0)
    const d = c.getContext('2d').getImageData(0, 0, img.width, img.height).data
    const data = new Uint8Array(img.width * img.height * 3)
    for (let i = 0; i < data.length; i++) data[i] = d[Math.floor(i / 3) * 4 + (i % 3)]
    return { data, w: img.width, h: img.height, comps: 3 }
  },
  draw: async (pdf) => (await render(pdf, 0, 1)).data,
  drawPage: (pdf, i, dpi) => render(pdf, i, dpi / 72),
}
/** Every byte of the file that says something, unpacked. */
async function insides(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  return doc.context.enumerateIndirectObjects().map(([, o]) => {
    if (!(o instanceof PDFRawStream)) return o.toString()
    try {
      return `${o.dict} ${Buffer.from(decodePDFRawStream(o).decode()).toString('latin1')}`
    } catch {
      return `${o.dict}`
    }
  }).join('\n')
}
const hexed = (s: string) => Buffer.from(s, 'latin1').toString('hex')
const run = async (file: Uint8Array, boxes: Bounds[], extra: Partial<RedactInput> = {}) => {
  const input: RedactInput = { marks: [{ page: 0, boxes }], color: 'black', words: [], tools, ...extra }
  const r = await redactPdf(file, input)
  await checkRedacted(r.bytes, input)
  return r
}
/** A page of 400 × 300 with this content. */
async function made(content: string, fill: (doc: PDFDocument, res: PDFDict) => void = () => {}) {
  const doc = await PDFDocument.create()
  const p = doc.addPage([400, 300])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  await font.embed()
  const res = doc.context.obj({ Font: { F: font.ref }, XObject: {}, Properties: {}, ExtGState: {}, Pattern: {} }) as PDFDict
  fill(doc, res)
  p.node.set(N('Resources'), res)
  p.node.set(N('Contents'), doc.context.register(doc.context.flateStream(content)))
  return doc.save()
}
const put = (res: PDFDict, kind: string, name: string, v: never) => (res.lookup(N(kind)) as PDFDict).set(N(name), v)
const at = (r: { data: Uint8ClampedArray; w: number }, x: number, y: number) => [...r.data.slice((Math.round(y) * r.w + Math.round(x)) * 4, (Math.round(y) * r.w + Math.round(x)) * 4 + 3)]

describe('영구 삭제', () => {
  it('표시한 글자만 파일에서 빠지고 나머지는 제자리에 있다', async () => {
    const file = await made('BT /F 12 Tf 50 200 Td (Name KIM-SECRET, office) Tj 0 -14 Td (next line) Tj ET')
    const doc = await PDFDocument.load(file)
    const text = readPageText(doc.context, doc.getPage(0).node)
    const [hit] = findPrivate([text], [], ['kim-secret'])
    const r = await run(file, hit.boxes)
    expect(r).toMatchObject({ letters: 10, flattened: [] })
    const [before, after] = [await openPdf(file), await openPdf(r.bytes)]
    expect(after.pages[0].text.replace(/\s+/g, ' ')).toBe('Name , officenext line')
    const x = (p: typeof after) => p.pages[0].items.find((i) => i.str.includes('next'))!.transform
    expect(x(after)).toEqual(x(before))
    const all = await insides(r.bytes)
    expect(all).not.toMatch(/SECRET/)
    expect(all.toLowerCase()).not.toContain(hexed('SECRET'))
  })

  it('안 보이는 글자, 폼 속 글자, 화면 낭독용 글도 지운다', async () => {
    const file = await made('/Span <</ActualText (SECRET1)>> BDC BT /F 12 Tf 50 200 Td (SECRET1) Tj ET EMC BT 3 Tr /F 12 Tf 50 200 Td (SECRET1) Tj ET /P /MC0 BDC q 1 0 0 1 0 -30 cm /Fm Do Q EMC q 1 0 0 1 0 -100 cm /Fm Do Q', (doc, res) => {
      const fm = doc.context.flateStream('BT /F 12 Tf 50 200 Td (SECRET2) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 300], Resources: { Font: { F: (res.lookup(N('Font')) as PDFDict).get(N('F'))! } } })
      put(res, 'XObject', 'Fm', doc.context.register(fm) as never)
      put(res, 'Properties', 'MC0', doc.context.obj({ ActualText: PDFString.of('SECRET2') }) as never)
    })
    const r = await run(file, [[45, 80, 200, 135]])
    const all = await insides(r.bytes)
    expect(all).not.toContain('SECRET1')
    // The form is drawn again further down, where nothing was marked.
    expect((await openPdf(r.bytes)).pages[0].text).toBe('SECRET2')
    expect(all.match(/SECRET2/g)).toHaveLength(1)
  })

  it('스캔 위에 안 보이게 깔린 글자에서도 찾는다', async () => {
    const file = await made('BT 3 Tr /F 12 Tf 50 200 Td (900101-1234567 rest) Tj ET')
    const doc = await PDFDocument.load(file)
    const node = doc.getPage(0).node
    const [hit] = findPrivate([readPageText(doc.context, node), readPageText(doc.context, node, true)], ['resident'], [])
    const r = await run(file, hit.boxes)
    expect((await openPdf(r.bytes)).pages[0].text.trim()).toBe('rest')
  })

  it('자기를 다시 그리는 폼이 있는 쪽은 그림으로 바꾼다', async () => {
    const file = await made('/Fm Do', (doc, res) => {
      const ref = doc.context.nextRef()
      doc.context.assign(ref, doc.context.flateStream('BT /F 12 Tf 50 200 Td (SECRET) Tj ET q 1 0 0 1 0 -50 cm /Fm Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 300], Resources: { Font: { F: (res.lookup(N('Font')) as PDFDict).get(N('F'))! }, XObject: { Fm: ref } } }))
      put(res, 'XObject', 'Fm', ref as never)
    })
    const r = await run(file, [[45, 80, 200, 110]])
    expect(r.flattened).toEqual([0])
    expect(await insides(r.bytes)).not.toContain('SECRET')
  })

  it('그림에서 표시한 곳의 화소를 지우고, 다른 쪽 목록에 남은 원래 그림도 지운다', async () => {
    const [w, h] = [40, 30]
    const rgb = Uint8Array.from({ length: w * h * 3 }, (_, i) => 100 + ((i * 7) % 120))
    const grey = Uint8Array.from({ length: w * h }, (_, i) => 60 + (i % 50))
    const doc = await PDFDocument.create()
    const raw = (d: Record<string, unknown>, data: Uint8Array) => doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ...d } as never) as unknown as PDFDict, data))
    const shape = raw({ ColorSpace: 'DeviceGray', Filter: 'FlateDecode' }, zlibSync(grey))
    const flate = raw({ ColorSpace: 'DeviceRGB', Filter: 'FlateDecode', SMask: shape }, zlibSync(rgb))
    const jpg = raw({ ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }, encodeJpeg(rgb, w, h, 3, 90))
    const cmyk = raw({ ColorSpace: 'DeviceCMYK', Filter: 'FlateDecode' }, zlibSync(Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 90)))
    const bits = raw({ ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'FlateDecode' }, zlibSync(Uint8Array.from({ length: 5 * h }, () => 0xaa)))
    const res = doc.context.register(doc.context.obj({ XObject: { A: flate, B: jpg, C: cmyk, D: bits } }))
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([400, 300])
      p.node.set(N('Resources'), res)
      p.node.set(N('Contents'), doc.context.register(doc.context.stream(i ? '0 g' : ['A', 'B', 'C', 'D'].map((k, n) => `q 80 0 0 60 ${10 + n * 95} 200 cm /${k} Do Q`).join(' '))))
    }
    const file = await doc.save()
    // The left half of each picture.
    const boxes = [0, 1, 2, 3].map((n): Bounds => [5 + n * 95, 30, 50 + n * 95, 110])
    const r = await run(file, boxes)
    expect(r).toMatchObject({ pictures: 4, flattened: [] })
    const back = await PDFDocument.load(r.bytes)
    const images = back.context.enumerateIndirectObjects().map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image'))
    // Four new ones and the shape of the first; none of the old ones, though the second page still lists them.
    expect(images).toHaveLength(5)
    const first = images.find((o) => o.dict.has(N('SMask')))!
    const data = decodePDFRawStream(first).decode()
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(data[(y * w + x) * 3]).toBe(x < 20 ? 0 : rgb[(y * w + x) * 3])
    const alpha = decodePDFRawStream(first.dict.lookup(N('SMask')) as unknown as PDFRawStream).decode()
    expect([alpha[0], alpha[19], alpha[20]]).toEqual([0, 0, grey[20]])
    const [a, b] = [await render(file, 0, 1), await render(r.bytes, 0, 1)]
    for (const n of [0, 1, 2, 3]) {
      expect(at(b, 30 + n * 95, 70)).toEqual([0, 0, 0])
      const [p, q] = [at(a, 75 + n * 95, 70), at(b, 75 + n * 95, 70)]
      p.forEach((v, i) => expect(Math.abs(v - q[i])).toBeLessThan(26))
    }
  })

  it('흑백 도장 틀과 줄 안에 든 그림도 지운다', async () => {
    const data = String.fromCharCode(...new Uint8Array(8).fill(0x0f))
    const file = await made(`1 0 0 rg q 80 0 0 80 20 200 cm /S Do Q q 80 0 0 80 200 200 cm BI /W 8 /H 8 /BPC 1 /IM true ID ${'\x0f'.repeat(8)} EI Q`, (doc, res) => {
      put(res, 'XObject', 'S', doc.context.register(doc.context.stream(Uint8Array.from(data, (c) => c.charCodeAt(0)), { Type: 'XObject', Subtype: 'Image', Width: 8, Height: 8, BitsPerComponent: 1, ImageMask: true })) as never)
    })
    const r = await run(file, [[15, 15, 105, 60], [195, 15, 285, 60]])
    expect(r).toMatchObject({ pictures: 2, flattened: [] })
    const px = await render(r.bytes, 0, 1)
    for (const x of [20, 200]) {
      expect(at(px, x + 20, 30)).toEqual([0, 0, 0])
      expect(at(px, x + 20, 90)).toEqual([255, 0, 0])
      expect(at(px, x + 60, 90)).toEqual([255, 255, 255])
    }
  })

  it('글자 모양 도형은 잘라 내고 바탕과 표 선은 그대로 둔다', async () => {
    const file = await made('0.9 1 0.9 rg 20 20 360 260 re f 0 G 20 150 m 380 150 l S 0 0 1 rg 60 100 m 100 100 l 80 180 l h 200 100 m 240 100 l 220 180 l f 1 0 0 RG 300 90 m 310 200 330 60 340 190 c S')
    const r = await run(file, [[40, 100, 120, 220], [290, 130, 360, 160]])
    expect(r.flattened).toEqual([])
    const all = await insides(r.bytes)
    expect(all).toContain('20 20 360 260 re f')
    expect(all).toContain('20 150 m 380 150 l S')
    expect(all).not.toContain('80 180 l')
    const [a, b] = [await render(file, 0, 1), await render(r.bytes, 0, 1)]
    expect(at(b, 80, 180)).toEqual([0, 0, 0])
    expect(at(a, 220, 190)).toEqual([0, 0, 255])
    expect(at(b, 220, 190)).toEqual([0, 0, 255])
    let differ = 0
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) {
      if ((x >= 39 && x <= 121 && y >= 99 && y <= 221) || (x >= 289 && x <= 361 && y >= 129 && y <= 161)) continue
      if (at(a, x, y).some((v, i) => Math.abs(v - at(b, x, y)[i]) > 60)) differ++
    }
    // Where a slanted line is cut, a pixel or two right next to the box may change.
    expect(differ).toBeLessThan(5)
  })

  it('나누어 지울 수 없는 쪽은 통째로 그림으로 바꾼다', async () => {
    const file = await made('/Pattern cs /P scn 20 20 360 260 re f', (doc, res) => {
      const tile = doc.context.flateStream('BT /F 12 Tf 5 5 Td (SECRET) Tj ET', { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 60, 20], XStep: 60, YStep: 20, Resources: { Font: { F: (res.lookup(N('Font')) as PDFDict).get(N('F'))! } } })
      put(res, 'Pattern', 'P', doc.context.register(tile) as never)
    })
    const r = await run(file, [[50, 50, 200, 100]])
    expect(r.flattened).toEqual([0])
    expect(await insides(r.bytes)).not.toContain('SECRET')
    const px = await render(r.bytes, 0, 1)
    expect(at(px, 100, 75)).toEqual([0, 0, 0])
    let dark = 0
    for (let x = 210; x < 370; x++) for (let y = 120; y < 250; y++) if (at(px, x, y)[0] < 128) dark++
    expect(dark).toBeGreaterThan(200)
  })

  it('메모, 링크, 입력값과 문서 정보, 책갈피에서도 지운다', async () => {
    const doc = await PDFDocument.create()
    doc.setAuthor('SECRET')
    const p = doc.addPage([400, 300])
    const { context: ctx } = doc
    const tf = doc.getForm().createTextField('who')
    tf.setText('SECRET')
    tf.addToPage(p, { x: 50, y: 100, width: 100, height: 20 })
    const keep = doc.getForm().createTextField('other')
    keep.setText('stays')
    keep.addToPage(p, { x: 250, y: 100, width: 100, height: 20 })
    const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [60, 200, 80, 220], Contents: PDFString.of('SECRET note') }))
    const reply = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 250, 320, 270], IRT: note, Contents: PDFString.of('re SECRET') }))
    const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 180, 90, 230], A: { S: 'URI', URI: PDFString.of('mailto:SECRET@a.kr') } }))
    const annots = p.node.lookup(N('Annots')) as PDFArray
    for (const a of [note, reply, link]) annots.push(a)
    const root = ctx.nextRef()
    const item = ctx.register(ctx.obj({ Title: PDFHexString.fromText('1. SEC RET 계약'), Parent: root, Dest: [p.ref, 'Fit'] }))
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }))
    doc.catalog.set(N('Outlines'), root)
    await doc.attach(new TextEncoder().encode('SECRET file'), 'a.txt')
    const r = await run(await doc.save(), [[45, 60, 160, 210]], { words: ['secret'] })
    expect(r.extras).toBe(3)
    expect(await insides(r.bytes)).not.toMatch(/SECRET/i)
    const back = await PDFDocument.load(r.bytes)
    expect(back.getForm().getFields().map((f) => f.getName())).toEqual(['other'])
    const title = (back.catalog.lookup(N('Outlines')) as PDFDict).lookup(N('First')) as PDFDict
    expect((title.lookup(N('Title')) as PDFHexString).decodeText()).toBe('1. ■■■■■■■ 계약')
    expect(back.context.enumerateIndirectObjects().some(([, o]) => o instanceof PDFStream && String(o.dict.get(N('Type'))) === '/EmbeddedFile')).toBe(false)
  })

  it('개인정보를 형식으로 찾고 비슷한 숫자는 건드리지 않는다', async () => {
    const lines = ['주민번호 900101-1234567 연락처 010-1234-5678', '담당 hong.gd@example.co.kr / 02) 345-6789', '카드 4111-1111-1111-1111 계좌 110-234-567890', '사업자 123-45-67890, 여권 M12345678', '날짜 2024-01-15 금액 1,234,567원 품번 9912-34 모델 991301-1234567', '홍 길 동 귀하']
    const file = await buildPdf({ pages: [page(null, 0, { objects: lines.map((t, i) => textObj(t, { y: 60 + i * 40, w: 480 })) })], source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts })
    const doc = await PDFDocument.load(file)
    const text = readPageText(doc.context, doc.getPage(0).node)
    const found = findPrivate([text], [...KINDS], ['홍길동', '금액'])
    const of = (k: string) => found.filter((f) => f.kind === k).map((f) => f.text)
    expect(of('resident')).toEqual(['900101-1234567'])
    expect(of('phone')).toEqual(['010-1234-5678', '02) 345-6789'])
    expect(of('email')).toEqual(['hong.gd@example.co.kr'])
    expect(of('card')).toEqual(['4111-1111-1111-1111'])
    expect(of('account')).toEqual(['110-234-567890'])
    expect(of('business')).toEqual(['123-45-67890'])
    expect(of('license')).toEqual(['M12345678'])
    expect(of('word')).toEqual(['홍 길 동', '금액'])
    const r = await run(file, found.flatMap((f) => f.boxes))
    const after = (await openPdf(r.bytes)).pages[0].text
    for (const f of found) expect(after).not.toContain(f.text)
    for (const t of ['주민번호', '연락처', '2024-01-15', '1,234,567원', '991301-1234567', '귀하']) expect(after).toContain(t)
  })

  it('칸마다 한 자씩 적은 주민등록번호를 찾는다', async () => {
    const digits = [...'9001012345678']
    const file = await made(`BT /F 12 Tf ${digits.map((d, i) => `1 0 0 1 ${40 + i * 18 + (i > 5 ? 14 : 0)} 200 Tm (${d}) Tj`).join(' ')} ET`)
    const doc = await PDFDocument.load(file)
    const found = findPrivate([readPageText(doc.context, doc.getPage(0).node)], ['resident'], [])
    expect(found).toHaveLength(1)
    const r = await run(file, found[0].boxes)
    expect((await openPdf(r.bytes)).pages[0].text.trim()).toBe('')
  })

  it('돌아간 쪽, 기울어진 글, 잘린 쪽에서도 자리가 맞는다', async () => {
    const doc = await PDFDocument.create()
    const p = doc.addPage([400, 300])
    p.setCropBox(50, 40, 300, 200)
    const { degrees } = await import('pdf-lib')
    p.setRotation(degrees(90))
    p.drawText('SECRET', { x: 100, y: 100, size: 14, rotate: degrees(30) })
    p.drawText('visible', { x: 200, y: 60, size: 14 })
    const file = await doc.save()
    const d = await PDFDocument.load(file)
    const [hit] = findPrivate([readPageText(d.context, d.getPage(0).node)], [], ['SECRET'])
    const r = await run(file, hit.boxes)
    expect((await openPdf(r.bytes)).pages[0].text).toBe('visible')
  })
})

describe('도형 자르기', () => {
  it('넓이는 상자만큼 줄고 선은 상자 밖만 남는다', () => {
    const area = (p: [number, number][]) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2
    const left = cutArea([[[0, 0], [10, 0], [10, 10], [0, 10]]], [2, 3, 5, 12])
    expect(left.reduce((n, p) => n + area(p), 0)).toBeCloseTo(100 - 3 * 7)
    expect(cutLines([{ points: [[0, 5], [10, 5]], closed: false }], [2, 3, 5, 12])).toEqual([{ points: [[0, 5], [2, 5]], closed: false }, { points: [[5, 5], [10, 5]], closed: false }])
  })
})
