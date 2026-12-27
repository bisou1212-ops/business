import { createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { compare, type Comparison, rasterScale, readSide, type Raster } from '../../src/core/compare'
import { fonts as plain } from './helpers'

const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

export async function compareFiles(files: [Uint8Array, Uint8Array], limit = Infinity): Promise<Comparison> {
  const step = async () => {}
  const fonts = await plain()
  const sides = [await readSide(files[0], fonts, step), await readSide(files[1], fonts, step)] as const
  const open = await Promise.all(sides.map((s) => getDocument({
    data: s.bytes.slice(), verbosity: 0, standardFontDataUrl: `${root}node_modules/pdfjs-dist/standard_fonts/`, cMapUrl: `${root}node_modules/pdfjs-dist/cmaps/`, wasmUrl: `${root}node_modules/pdfjs-dist/wasm/`,
  }).promise))
  const draw = async (s: 0 | 1, i: number): Promise<Raster | null> => {
    if (i >= limit) return null
    const p = await open[s].getPage(i + 1)
    const base = p.getViewport({ scale: 1 / p.userUnit })
    const scale = rasterScale(base.width, base.height)
    const viewport = p.getViewport({ scale: scale / p.userUnit })
    const [w, h] = [Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height))]
    const canvas = createCanvas(w, h)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    await p.render({ canvas: canvas as never, canvasContext: ctx as never, viewport, annotationMode: 0 }).promise
    return { w, h, scale, data: ctx.getImageData(0, 0, w, h).data as unknown as Uint8ClampedArray }
  }
  try {
    return await compare({ sides: [sides[0], sides[1]], draw, step })
  } finally {
    for (const f of open) void f.loadingTask.destroy()
  }
}
