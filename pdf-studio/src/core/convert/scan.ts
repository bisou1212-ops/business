import { type PDFContext, type PDFDocument, PDFDict, PDFName, type PDFPageLeaf } from 'pdf-lib'
import { frameToPdf, rotatedSize } from '../geometry'
import type { OcrLine } from '../ocr'
import { hiddenFont, hiddenText, readHidden, removeHidden } from '../ocrWrite'
import { visibleBox } from '../pageTree'
import { contentBytes } from '../pageText'

const N = (s: string) => PDFName.of(s)

/** Puts operators before and after the contents of a page. */
export function wrap(ctx: PDFContext, leaf: PDFPageLeaf, before: string, after: string) {
  const bytes = (t: string) => [...t].map((c) => c.charCodeAt(0))
  leaf.set(N('Contents'), ctx.register(ctx.flateStream(Uint8Array.from([...bytes(`q ${before}\n`), ...contentBytes(ctx, leaf), ...bytes(`\nQ\n${after}`)]))))
}

/** Width of a text in em, about as most typefaces have it. */
const usualWidth = (t: string) => [...t].reduce((n, c) => n + (c === ' ' ? 0.28 : /[\u1100-\uffdf]/.test(c) ? 0.92 : /[A-Z\d%]/.test(c) ? 0.6 : /[.,:;'"()[\]|il]/.test(c) ? 0.3 : 0.5), 0)

/** Text recognised here follows a tilted scan in steps. It is written again on level lines, at the size its width asks for. */
export function levelRecognized({ context: ctx }: PDFDocument, leaf: PDFPageLeaf) {
  const ocr = readHidden(leaf)
  if (!ocr) return
  const quarter = Math.PI / 2
  const tilts = ocr.lines.filter((l) => l.words.length > 1).map((l) => l.angle - Math.round(l.angle / quarter) * quarter).sort((a, b) => a - b)
  const tilt = tilts[tilts.length >> 1] ?? 0
  const crop = visibleBox(leaf)
  const [cx, cy] = rotatedSize(ocr.frame, crop.w, crop.h).map((v) => v / 2)
  const [cos, sin] = [Math.cos(-tilt), Math.sin(-tilt)]
  const lines = ocr.lines.map((l) => {
    const natural = l.words.reduce((n, w) => n + w.w, 0) / Math.max(0.1, l.words.reduce((n, w) => n + usualWidth(w.text), 0))
    const [dx, dy] = [l.x - cx, l.y - cy]
    return {
      ...l, angle: Math.round(l.angle / quarter) * quarter, size: l.size > natural * 1.25 || l.size < natural * 0.75 ? natural : l.size,
      x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos,
    }
  })
  removeHidden(ctx, leaf)
  if (readHidden(leaf)) return
  const own = ctx.lookup(leaf.getInheritableAttribute(N('Resources')))
  const resources = own instanceof PDFDict ? own.clone(ctx) : ctx.obj({})
  const old = resources.lookup(N('Font'))
  const all = old instanceof PDFDict ? old.clone(ctx) : ctx.obj({})
  all.set(N('PdfStudioT'), hiddenFont(ctx))
  resources.set(N('Font'), all)
  leaf.set(N('Resources'), resources)
  wrap(ctx, leaf, '', `q ${frameToPdf(ocr.frame, crop).map((v) => v.toFixed(4)).join(' ')} cm\n${hiddenText({ ...ocr, lines }, 'PdfStudioT')}\n${tableRules(lines)}\nQ\n`)
}

/**
 * The rules of a scanned table are part of the picture. Rows that leave the same strips empty are a
 * table all the same; its rules are drawn anew, for the reader of the layout to find.
 */
export function tableRules(lines: OcrLine[]): string {
  const out: string[] = ['0.5 w']
  for (const angle of new Set(lines.map((l) => l.angle))) {
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    // Along the lines, and down across them.
    const all = lines.filter((l) => l.angle === angle).map((l) => {
      const u = l.x * c + l.y * s
      const words = l.words.map((w) => ({ a: u + w.x, b: u + w.x + w.w }))
      return { v: l.y * c - l.x * s, size: l.size, words, wide: words.some((w, i) => i > 0 && w.a - words[i - 1].b > l.size) }
    }).sort((p, q) => p.v - q.v)
    type Row = (typeof all)[number]
    const runs: Row[][] = [[]]
    for (const l of all) {
      const run = runs[runs.length - 1]
      const prev = run.at(-1)
      if (prev && l.v - prev.v < l.size * 0.5) run[run.length - 1] = { ...prev, wide: prev.wide || l.wide, words: [...prev.words, ...l.words].sort((p, q) => p.a - q.a) }
      else if (prev && l.v - prev.v < l.size * 3.5 && prev.wide) run.push(l)
      else runs.push([l])
    }
    for (const run of runs) {
      while (run.length && !run[run.length - 1].wide) run.pop()
      if (run.length < 2) continue
      const size = run.map((r) => r.size).sort((p, q) => p - q)[run.length >> 1]
      const [from, to] = [Math.min(...run.map((r) => r.words[0].a)), Math.max(...run.map((r) => Math.max(...r.words.map((w) => w.b))))]
      // Where most rows are empty, best in as many as possible.
      const strips: { a: number; b: number; empty: number }[][] = []
      let open = false
      for (let x = from; x < to; x++) {
        const empty = run.filter((r) => !r.words.some((w) => w.a < x + 1 && w.b > x)).length
        const fits = empty >= run.length * 0.75
        if (fits && !open) strips.push([])
        if (fits) {
          const parts = strips[strips.length - 1]
          const last = parts.at(-1)
          if (last?.empty === empty) last.b = x + 1
          else parts.push({ a: x, b: x + 1, empty })
        }
        open = fits
      }
      const cols = strips.filter((g) => g[g.length - 1].b - g[0].a > size * 0.6 && g[0].a > from && g[g.length - 1].b < to)
        .map((g) => g.reduce((best, x) => (x.empty > best.empty || (x.empty === best.empty && x.b - x.a > best.b - best.a) ? x : best))).map((g) => (g.a + g.b) / 2)
      if (!cols.length) continue
      const pad = size * 0.5
      const mid = run.slice(1).map((r, i) => (run[i].v + run[i].size * 0.2 + r.v - r.size * 0.8) / 2)
      const ys = [run[0].v - run[0].size * 0.8 - pad, ...mid, run[run.length - 1].v + run[run.length - 1].size * 0.2 + pad]
      const rule = (...p: [number, number, number, number]) => out.push(`${[p[0] * c - p[1] * s, p[0] * s + p[1] * c].map((v) => v.toFixed(2)).join(' ')} m ${[p[2] * c - p[3] * s, p[2] * s + p[3] * c].map((v) => v.toFixed(2)).join(' ')} l S`)
      for (const y of ys) rule(from - pad, y, to + pad, y)
      run.forEach((r, i) => {
        // Words that run across belong to a cell that does.
        for (const x of [from - pad, ...cols, to + pad]) if (!r.words.some((w) => w.a < x && w.b > x)) rule(x, ys[i], x, ys[i + 1])
      })
    }
  }
  return out.length > 1 ? out.join('\n') : ''
}
