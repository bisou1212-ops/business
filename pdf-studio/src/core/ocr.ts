import type { Box } from './geometry'
import type { Rot } from './types'

/**
 * Text recognition for scanned pages with Tesseract. Independent of the browser: a worker feeds it
 * grey pictures, and what it finds is written as invisible text over the scan.
 */
export interface OcrWord {
  text: string
  /** Distance from the start of the line, and width. */
  x: number
  w: number
  /** A space follows. */
  gap: boolean
  /** How sure the engine was, 0 to 100. Not known for files saved by 0.8.0. */
  conf?: number
}
export interface OcrLine {
  /** Start of the baseline. */
  x: number
  y: number
  /** Direction of writing in radians, clockwise as seen. */
  angle: number
  size: number
  words: OcrWord[]
  /** 0 to 100. */
  conf: number
}
export interface Ocr {
  /** Page rotation the coordinates belong to, as for objects. */
  frame: Rot
  lines: OcrLine[]
  conf: number
  /** Exactly what the source file holds already. */
  stored?: true
}

export type OcrLang = 'kor' | 'eng'
export interface Gray {
  data: Uint8Array
  w: number
  h: number
}

export const lineText = (l: OcrLine) => l.words.map((w) => w.text + (w.gap ? ' ' : '')).join('').trim()
export const ocrText = (o: Ocr) => o.lines.map(lineText).filter(Boolean).join('\n')
const letters = (s: string) => s.match(/[\p{L}\p{N}]/gu)?.length ?? 0
export const meanConf = (lines: OcrLine[]) => {
  const n = lines.reduce((s, l) => s + letters(lineText(l)), 0)
  return n ? lines.reduce((s, l) => s + l.conf * letters(lineText(l)), 0) / n : 0
}

// ---------------------------------------------------------------- corrections

const DOUBT = 80
export const doubtful = (w: OcrWord) => (w.conf ?? 100) < DOUBT && /[\p{L}\p{N}]/u.test(w.text)
const confOf = (words: OcrWord[]) => {
  const n = words.reduce((s, w) => s + w.text.length, 0)
  return n ? words.reduce((s, w) => s + (w.conf ?? 100) * w.text.length, 0) / n : 100
}
/** The line has been compared with the scan. */
export const confirmLine = (l: OcrLine): OcrLine => ({ ...l, conf: 100, words: l.words.map((w) => ({ ...w, conf: 100 })) })
export const withLine = (o: Ocr, i: number, line: OcrLine): Ocr => {
  const lines = o.lines.map((l, j) => (j === i ? line : l))
  return { frame: o.frame, lines, conf: meanConf(lines) }
}

/** Width in half letters: Hangul and the like take two. */
const units = (s: string) => [...s].reduce((n, c) => n + (c.codePointAt(0)! >= 0x1100 ? 2 : 1), 0)

/** Gives a line other text. Words that stay keep their places; new ones share the room of those they replace. */
export function rewriteLine(l: OcrLine, text: string): OcrLine {
  const old: { words: OcrWord[]; text: string; x: number; end: number }[] = []
  let open = false
  for (const w of l.words) {
    if (!open) old.push({ words: [], text: '', x: w.x, end: 0 })
    const g = old.at(-1)!
    g.words.push(w)
    g.text += w.text
    g.end = w.x + w.w
    open = !w.gap
  }
  const next = text.normalize('NFC').split(/\s+/).filter(Boolean)
  // Longest common sequence of words.
  const best = Array.from({ length: old.length + 1 }, () => new Uint16Array(next.length + 1))
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = next.length - 1; j >= 0; j--) best[i][j] = old[i].text === next[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  const words: OcrWord[] = []
  const put = (part: OcrWord[]) => words.push(...part.map((w, k) => ({ ...w, gap: k === part.length - 1 })))
  const changed = (texts: string[], from: number, to: number) => {
    const all = units(texts.join(' '))
    let x = from
    for (const t of texts) {
      const w = ((to - from) * units(t)) / all
      put([{ text: t, x, w, gap: true, conf: 100 }])
      x += w + (to - from) / all
    }
  }
  let [i, j] = [0, 0]
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i].text === next[j]) {
      put(old[i].words)
      i++
      j++
      continue
    }
    const [i0, j0] = [i, j]
    while ((i < old.length || j < next.length) && !(i < old.length && j < next.length && old[i].text === next[j])) {
      if (j >= next.length || (i < old.length && best[i + 1][j] >= best[i][j + 1])) i++
      else j++
    }
    const texts = next.slice(j0, j)
    if (!texts.length) continue
    if (i - i0 === texts.length) {
      texts.forEach((t, k) => put([{ text: t, x: old[i0 + k].x, w: old[i0 + k].end - old[i0 + k].x, gap: true, conf: 100 }]))
    } else if (i > i0) changed(texts, old[i0].x, old[i - 1].end)
    else {
      // Nothing was read here. Take the gap if it is wide enough, or share a neighbour's place.
      const need = units(texts.join(' ')) * l.size * 0.5
      const space = l.size * 0.25
      const [before, after] = [old[i0 - 1], old[i]]
      if (before && !after) changed(texts, before.end + space, before.end + space + need)
      else if (before && after.x - before.end > need * 0.7) changed(texts, before.end + space, Math.min(after.x - space, before.end + space + need))
      else if (after) {
        changed([...texts, after.text], after.x, after.end)
        i++
        j++
      }
    }
  }
  if (words.length) words.at(-1)!.gap = false
  return { ...l, words, conf: confOf(words) }
}

/** An empty line in a box that was drawn around text that had been missed. It runs like the other lines of the page. */
export function lineIn(o: Ocr, { x, y, w, h }: Box): OcrLine {
  const angles = o.lines.filter((l) => l.words.length).map((l) => l.angle).sort((a, b) => a - b)
  const angle = angles[angles.length >> 1] ?? 0
  const level = Math.round(angle / (Math.PI / 2))
  const [along, box] = level % 2 ? [h, w] : [w, h]
  // A tilted line needs a higher box than its letters.
  const high = Math.max(box * 0.4, box - along * Math.abs(Math.tan(angle - level * (Math.PI / 2))))
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const down = high * 0.28
  return { x: x + w / 2 - (c * along) / 2 - s * down, y: y + h / 2 - (s * along) / 2 + c * down, angle, size: high * 0.8, conf: 100, words: [{ text: '\u0001', x: 0, w: along, gap: false, conf: 100 }] }
}
/** Puts a line where it belongs in reading order: below the one above it, in its own column. */
export function addLine(o: Ocr, line: OcrLine): { ocr: Ocr; at: number } {
  const [c, s] = [Math.cos(line.angle), Math.sin(line.angle)]
  const span = (l: OcrLine) => {
    const start = c * l.x + s * l.y
    return { a: start, b: start + (l.words.at(-1)?.x ?? 0) + (l.words.at(-1)?.w ?? 0), d: c * l.y - s * l.x }
  }
  const me = span(line)
  const all = o.lines.flatMap((l, i) => (l.words.length ? [{ i, ...span(l) }] : []))
  const column = all.filter((l) => Math.min(l.b, me.b) - Math.max(l.a, me.a) > 0)
  const list = column.length ? column : all
  const above = list.filter((l) => l.d <= me.d).sort((p, q) => q.d - p.d)[0]
  const below = list.filter((l) => l.d > me.d).sort((p, q) => p.d - q.d)[0]
  const at = above ? above.i + 1 : below ? below.i : o.lines.length
  const lines = o.lines.toSpliced(at, 0, line)
  return { ocr: { frame: o.frame, lines, conf: meanConf(lines) }, at }
}

// ---------------------------------------------------------------- pictures

/** Evens out shadows and tinted paper. Dark areas stay as they are, so that white text on them survives. */
export function flatten({ data, w, h }: Gray): Gray {
  const cell = 32
  const [cw, ch] = [Math.ceil(w / cell), Math.ceil(h / cell)]
  let bg = new Float32Array(cw * ch)
  const hist = new Uint32Array(256)
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      hist.fill(0)
      let n = 0
      for (let y = cy * cell; y < Math.min(h, (cy + 1) * cell); y += 2)
        for (let x = cx * cell; x < Math.min(w, (cx + 1) * cell); x += 2) {
          hist[data[y * w + x]]++
          n++
        }
      let v = 255
      for (let left = n * 0.15; v > 0 && (left -= hist[v]) > 0; v--);
      bg[cy * cw + cx] = v
    }
  // Text and lines leave dents in the paper's brightness; neighbours fill them.
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(bg.length)
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) {
        let [sum, n] = [0, 0]
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const v = bg[Math.min(ch - 1, Math.max(0, y + dy)) * cw + Math.min(cw - 1, Math.max(0, x + dx))]
            // A solid dark area is no shadow.
            if (Math.abs(v - bg[y * cw + x]) < 50) [sum, n] = [sum + v, n + 1]
          }
        next[y * cw + x] = sum / n
      }
    bg = next
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(ch - 1, Math.max(0, y / cell - 0.5))
    const [y0, ty] = [Math.floor(fy), fy % 1]
    const y1 = Math.min(ch - 1, y0 + 1)
    for (let x = 0; x < w; x++) {
      const fx = Math.min(cw - 1, Math.max(0, x / cell - 0.5))
      const [x0, tx] = [Math.floor(fx), fx % 1]
      const x1 = Math.min(cw - 1, x0 + 1)
      const b = (bg[y0 * cw + x0] * (1 - tx) + bg[y0 * cw + x1] * tx) * (1 - ty) + (bg[y1 * cw + x0] * (1 - tx) + bg[y1 * cw + x1] * tx) * ty
      const v = data[y * w + x]
      out[y * w + x] = b > 90 ? Math.min(255, (v * 250) / b) : v
    }
  }
  return { data: out, w, h }
}

/** A light blur. Razor-sharp pictures make the layout step lose whole paragraphs. */
export function soften({ data, w, h }: Gray): Gray {
  const pass = (src: Uint8Array, step: number, along: number, across: number, jump: number) => {
    const out = new Uint8Array(src.length)
    for (let a = 0; a < across; a++) {
      const row = a * jump
      const at = (i: number) => src[row + Math.min(along - 1, Math.max(0, i)) * step]
      for (let i = 0; i < along; i++) out[row + i * step] = (at(i - 2) + 4 * at(i - 1) + 6 * at(i) + 4 * at(i + 1) + at(i + 2)) >> 4
    }
    return out
  }
  return { data: pass(pass(data, 1, w, h, w), w, h, w, 1), w, h }
}

/** Turns a picture clockwise about its middle; the result is as large as it has to be. */
export function turn({ data, w, h }: Gray, angle: number): Gray {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const [W, H] = [Math.round(Math.abs(w * c) + Math.abs(h * s)), Math.round(Math.abs(w * s) + Math.abs(h * c))]
  const out = new Uint8Array(W * H).fill(255)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [dx, dy] = [x + 0.5 - W / 2, y + 0.5 - H / 2]
      const [sx, sy] = [c * dx + s * dy + w / 2 - 0.5, -s * dx + c * dy + h / 2 - 0.5]
      const [x0, y0] = [Math.floor(sx + 1e-6), Math.floor(sy + 1e-6)]
      if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) continue
      const [x1, y1] = [Math.min(w - 1, x0 + 1), Math.min(h - 1, y0 + 1)]
      const [tx, ty] = [Math.max(0, sx - x0), Math.max(0, sy - y0)]
      out[y * W + x] = (data[y0 * w + x0] * (1 - tx) + data[y0 * w + x1] * tx) * (1 - ty) + (data[y1 * w + x0] * (1 - tx) + data[y1 * w + x1] * tx) * ty
    }
  return { data: out, w: W, h: H }
}

/** The busiest part of the picture, enough to tell which way up it is. */
function middle(g: Gray): Gray {
  const side = Math.min(1400, g.w, g.h)
  let best = { n: -1, x: 0, y: 0 }
  for (let y = 0; y + side <= g.h; y += Math.max(1, Math.min(side >> 1, g.h - side - y) || side))
    for (let x = 0; x + side <= g.w; x += Math.max(1, Math.min(side >> 1, g.w - side - x) || side)) {
      let n = 0
      for (let v = y; v < y + side; v += 8) for (let u = x; u < x + side; u += 8) if (g.data[v * g.w + u] < 150) n++
      if (n > best.n) best = { n, x, y }
    }
  const out = new Uint8Array(side * side)
  for (let y = 0; y < side; y++) out.set(g.data.subarray((best.y + y) * g.w + best.x, (best.y + y) * g.w + best.x + side), y * side)
  return { data: out, w: side, h: side }
}

/** Half the size, for a quick look. */
function halve({ data, w, h }: Gray): Gray {
  const [W, H] = [w >> 1, h >> 1]
  const out = new Uint8Array(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = 2 * y * w + 2 * x
      out[y * W + x] = (data[i] + data[i + 1] + data[i + w] + data[i + w + 1]) >> 2
    }
  return { data: out, w: W, h: H }
}

// ---------------------------------------------------------------- engine

interface BBox {
  x0: number
  y0: number
  x1: number
  y1: number
}
interface RawWord {
  text: string
  confidence: number
  bbox: BBox
  symbols: { text: string; bbox: BBox }[]
}
interface RawLine {
  text: string
  bbox: BBox
  baseline: BBox
  words: RawWord[]
}
interface Api {
  Init(path: null, langs: string, mode: number): number
  SetVariable(name: string, value: string): boolean
  SetImageFile(exif: number, angle: number): number
  SetRectangle(x: number, y: number, w: number, h: number): void
  FindLines(): unknown
  GetGradient(): number
  Recognize(monitor: null): number
  GetJSONText(): string
}
export interface TesseractModule {
  FS: { writeFile(path: string, data: Uint8Array): void }
  TessBaseAPI: new () => Api
}

const HANGUL = /[가-힣]/
const area = (b: BBox) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)

export class Engine {
  private main: Api
  private korean: Api | null

  constructor(private module: TesseractModule, data: Partial<Record<OcrLang, Uint8Array>>) {
    for (const [lang, bytes] of Object.entries(data)) module.FS.writeFile(`${lang}.traineddata`, bytes)
    this.main = this.open(data.kor ? 'kor+eng' : 'eng')
    this.korean = data.kor ? this.open('kor') : null
    this.korean?.SetVariable('tessedit_pageseg_mode', '7')
  }

  private open(langs: string) {
    const api = new this.module.TessBaseAPI()
    if (api.Init(null, langs, 1) !== 0) throw new Error('Tesseract')
    // Widely set Korean is otherwise taken for vertical writing.
    for (const [k, v] of Object.entries({ textord_tabfind_vertical_text: '0', preserve_interword_spaces: '1', user_defined_dpi: '300' })) api.SetVariable(k, v)
    return api
  }

  private load(api: Api, { data, w, h }: Gray) {
    const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`)
    const file = new Uint8Array(head.length + data.length)
    file.set(head)
    file.set(data, head.length)
    this.module.FS.writeFile('/input', file)
    if (api.SetImageFile(1, 0) === 1) throw new Error('Picture')
  }

  private read(api: Api): RawLine[] {
    api.Recognize(null)
    const { blocks } = JSON.parse(api.GetJSONText()) as { blocks: { paragraphs?: { lines: RawLine[] }[] }[] | null }
    return (blocks ?? []).flatMap((b) => (b.paragraphs ?? []).flatMap((p) => p.lines))
  }

  /** Finds the text of a picture; coordinates are those of the picture. */
  recognize(input: Gray): OcrLine[] {
    const flat = flatten(input)
    if (!inked(flat)) return []
    const img = soften(flat)
    const angle = this.upright(img)
    if (!angle) {
      const { lines, back } = this.pass(img)
      return lines.flatMap((l) => tidy(l, back))
    }
    const turned = turn(img, angle)
    const { lines, back: inner } = this.pass(turned)
    const undo = backFrom(img, turned, angle)
    const back = { at: (x: number, y: number) => undo.at(...inner.at(x, y)), angle: inner.angle + undo.angle }
    return lines.flatMap((l) => tidy(l, back))
  }

  /** How far a page that was scanned sideways or upside down has to be turned, from a quick look at a part of it. */
  private upright(img: Gray): number {
    const part = halve(middle(img))
    const look = (q: number) => {
      this.main.SetVariable('tessedit_pageseg_mode', '6')
      this.load(this.main, q ? turn(part, (q * Math.PI) / 2) : part)
      const lines = this.read(this.main)
      return { q, conf: average(lines), score: weight(lines) }
    }
    const now = look(0)
    if (now.conf > 68) return 0
    const best = [1, 3, 2].map(look).sort((a, b) => b.score - a.score)[0]
    return best.conf > now.conf + 8 && best.score > Math.max(10, now.score * 1.3) ? (best.q * Math.PI) / 2 : 0
  }

  private pass(img: Gray): { lines: RawLine[]; back: Back } {
    const api = this.main
    api.SetVariable('tessedit_pageseg_mode', '3')
    this.load(api, img)
    let used = img
    let back: Back = { at: (x, y) => [x, y], angle: 0 }
    api.FindLines()
    const tilt = api.GetGradient()
    if (Math.abs(tilt) > 0.004 && Math.abs(tilt) < 0.5) {
      used = turn(img, tilt)
      back = backFrom(img, used, tilt)
      this.load(api, used)
    }
    let lines = this.read(api)
    // Where little can be read at all, another script perhaps, trying again only takes time.
    if ((!lines.length || average(lines) > 60) && missed(used, lines)) {
      // The layout step has left something out; a simpler layout often has it.
      api.SetVariable('tessedit_pageseg_mode', '4')
      this.load(api, used)
      const other = this.read(api)
      if (weight(other) > weight(lines) * 1.01) lines = other
    }
    this.correct(used, lines)
    return { lines, back }
  }

  /** With both languages on, short Korean words can come out as Latin letters or digits. Korean alone gets those right. */
  private correct(img: Gray, lines: RawLine[]) {
    const api = this.korean
    if (!api) return
    let loaded = false
    for (const l of lines) {
      // Part numbers such as HC-50 are what they seem.
      const doubtful = l.words.filter((w) => w.confidence < 88 && !HANGUL.test(w.text) && !/^[(]?[A-Z]{1,4}[-\d]/.test(w.text) && /[\p{L}\p{N}]/u.test(w.text))
      if (!doubtful.length || !(HANGUL.test(l.text) || l.words.length < 4)) continue
      if (!loaded) this.load(api, img)
      loaded = true
      const { x0, y0, x1, y1 } = l.bbox
      const [x, y] = [Math.max(0, x0 - 8), Math.max(0, y0 - 8)]
      api.SetRectangle(x, y, Math.min(img.w, x1 + 8) - x, Math.min(img.h, y1 + 8) - y)
      const again = this.read(api).flatMap((r) => r.words)
      for (const w of doubtful) {
        const inside = (b: BBox) => (b.x0 + b.x1) / 2 > w.bbox.x0 && (b.x0 + b.x1) / 2 < w.bbox.x1
        const found = again.flatMap((v) => v.symbols.filter((s) => inside(s.bbox)).map((s) => ({ ...s, conf: v.confidence })))
        if (!found.length) continue
        const text = found.map((s) => s.text).join('')
        const conf = Math.min(...found.map((s) => s.conf))
        const cover = (found.at(-1)!.bbox.x1 - found[0].bbox.x0) / (w.bbox.x1 - w.bbox.x0)
        if (!HANGUL.test(text) || conf <= w.confidence || cover < 0.7 || cover > 1.4) continue
        l.text = l.text.replace(w.text, () => text)
        w.text = text
        w.confidence = conf
      }
    }
  }
}

/** From a turned picture back to the one before. */
interface Back {
  at(x: number, y: number): [number, number]
  /** Direction that lines of the turned picture have there. */
  angle: number
}
function backFrom(before: Gray, after: Gray, angle: number): Back {
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  return {
    at: (x, y) => {
      const [dx, dy] = [x - after.w / 2, y - after.h / 2]
      return [c * dx + s * dy + before.w / 2, -s * dx + c * dy + before.h / 2]
    },
    angle: -angle,
  }
}

const average = (lines: RawLine[]) => {
  const words = lines.flatMap((l) => l.words).filter((w) => letters(w.text))
  const n = words.reduce((s, w) => s + letters(w.text), 0)
  return n ? words.reduce((s, w) => s + w.confidence * letters(w.text), 0) / n : 0
}
/** How much was read with some certainty. */
const weight = (lines: RawLine[]) => lines.reduce((s, l) => s + l.words.reduce((t, w) => t + letters(w.text) * Math.max(0, w.confidence - 50) / 50, 0), 0)

const inked = ({ data }: Gray) => {
  let n = 0
  for (let i = 0; i < data.length; i += 3) if (data[i] < 150) n++
  return n * 3 > data.length * 0.00005
}

/** Whether ink is left that is in no line. Rules do not count, but solid areas do: there may be white text on them. */
function missed({ data, w, h }: Gray, lines: RawLine[]): boolean {
  const step = 3
  const long = 50
  const [W, H] = [Math.ceil(w / step), Math.ceil(h / step)]
  const mask = new Uint8Array(W * H)
  for (const { bbox: b } of lines)
    for (let y = Math.max(0, Math.floor((b.y0 - 6) / step)); y < Math.min(H, (b.y1 + 6) / step); y++) mask.fill(1, y * W + Math.max(0, Math.floor((b.x0 - 6) / step)), y * W + Math.min(W, Math.ceil((b.x1 + 6) / step)))
  const ink = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[y * step * w + x * step] < 150) ink[y * W + x] = 1
  // 2: part of a long run across, 4: part of a long run down.
  const runs = (outer: number, inner: number, a: number, b: number, bit: number) => {
    for (let i = 0; i < outer; i++)
      for (let k = 0, n = 0; k <= inner; k++) {
        if (k < inner && ink[i * a + k * b]) n++
        else {
          if (n >= long) for (let m = k - n; m < k; m++) ink[i * a + m * b] |= bit
          n = 0
        }
      }
  }
  runs(H, W, W, 1, 2)
  runs(W, H, 1, W, 4)
  let [all, out, solid] = [0, 0, 0]
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] === 1) {
      all++
      if (!mask[i]) out++
    } else if (ink[i] && !mask[i]) solid++
  }
  return out > all * 0.04 || solid > W * H * 0.015
}

/** Drops rules and specks taken for letters, and finds out where the spaces are. */
function tidy(l: RawLine, back: Back): OcrLine[] {
  const kept: { text: string; box: BBox; conf: number; space: boolean }[] = []
  let at = 0
  for (const w of l.words) {
    const found = l.text.indexOf(w.text, at)
    // Korean is cut into more words than there are; only the text of the line has the real spaces.
    const space = found < 0 || /\s/.test(l.text.slice(at, found))
    if (found >= 0) at = found + w.text.length
    const text = w.text.normalize('NFC').replace(/^[|ㅣ_]+(?=.)|(?<=.)[|_]+$/g, '').trim()
    const rule = /^[|ㅣ_—–=~]+$/.test(text)
    if (!text || rule || w.confidence < 20 || (!letters(text) && w.confidence < 60) || !area(w.bbox)) {
      if (space && kept.length) kept.at(-1)!.space = true
      continue
    }
    const prev = kept.at(-1)
    if (prev && space) prev.space = true
    kept.push({ text, box: w.bbox, conf: w.confidence, space: false })
  }
  if (!kept.some((w) => letters(w.text))) return []
  const n = kept.reduce((s, w) => s + w.text.length, 0)
  const conf = kept.reduce((s, w) => s + w.conf * w.text.length, 0) / n
  if (conf < 30) return []
  const tall = kept.map((w) => w.box.y1 - w.box.y0).sort((a, b) => a - b)
  const size = tall[Math.floor(tall.length * 0.6)] * 1.08
  const x0 = kept[0].box.x0
  const base = Math.min(l.baseline.y0 || l.bbox.y1, l.bbox.y1)
  const [x, y] = back.at(x0, Math.max(base, l.bbox.y1 - size * 0.35))
  return [{
    x, y, size, conf, angle: back.angle,
    words: kept.map((w, i) => {
      const next = kept[i + 1]
      const end = next && !w.space ? Math.max(w.box.x0 + 1, next.box.x0) : w.box.x1
      return { text: w.text, x: w.box.x0 - x0, w: end - w.box.x0, gap: w.space && !!next, conf: Math.round(w.conf) }
    }),
  }]
}

// ---------------------------------------------------------------- on the page

/** From pixels to points, leaving out words where the page has text of its own already. */
export function toPage(lines: OcrLine[], scale: number, frame: Rot, taken: { x: number; y: number; w: number; h: number }[]): Ocr {
  const out = lines.flatMap((l) => {
    const [c, s] = [Math.cos(l.angle), Math.sin(l.angle)]
    const words = l.words.filter((w) => {
      // Middle of the word, a little above the baseline.
      const [dx, dy] = [w.x + w.w / 2, -l.size * 0.35]
      const [x, y] = [(l.x + dx * c - dy * s) / scale, (l.y + dx * s + dy * c) / scale]
      return !taken.some((t) => x > t.x && x < t.x + t.w && y > t.y && y < t.y + t.h)
    })
    if (!words.length) return []
    return [{ ...l, x: l.x / scale, y: l.y / scale, size: l.size / scale, words: words.map((w) => ({ ...w, x: w.x / scale, w: w.w / scale })) }]
  })
  return { frame, lines: out, conf: meanConf(out) }
}
