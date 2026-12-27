import { PDFDocument } from 'pdf-lib'
import { fixAnnotations } from '../convert'
import { type Block, readLayout } from '../convert/layout'
import { type Box, rotation, transformBox } from '../geometry'
import { type EdgeLine, edgeLines } from '../marks'
import { type PageText, onPage, readPageText, type TextLine } from '../pageText'
import { type EditFonts, isBold } from '../textEdit'
import type { Rot } from '../types'

/** The smallest piece of text that is compared: a word or number, or a single letter of Korean, Chinese or Japanese. */
export interface Token {
  text: string
  page: number
  box: Box
  /** Line it stands on. */
  line: string
  /** Begins a word. */
  start: boolean
  /** Written from left to right on the displayed page. */
  level: boolean
  size: number
  bold: boolean
  italic: boolean
  color: string | null
  /** Place in the reading order of the layout; that of the file is the order of the list. */
  rank: number
}
export interface ComparedPage {
  /** As displayed. */
  w: number
  h: number
  /** Nothing but a picture as large as the page; `read` when its text has been recognised. */
  scan: 'read' | 'blind' | null
  edges: (EdgeLine & { said: string })[]
}
export interface Side {
  /** The file with fields and stamps made part of its pages. */
  bytes: Uint8Array
  pages: ComparedPage[]
  tokens: Token[]
}

const SINGLE = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff]/
const WORD = /[\p{L}\p{N}\p{M}]/u
const DIGIT = /\d/
const ODD = '\ufffd'

export async function readSide(file: Uint8Array, fonts: EditFonts, step: (done: number) => Promise<void>): Promise<Side> {
  const doc = await PDFDocument.load(file, { updateMetadata: false })
  const pages: ComparedPage[] = []
  const tokens: Token[] = []
  const all = doc.getPages()
  for (const [i, p] of all.entries()) {
    await step(i / all.length)
    fixAnnotations(doc, p.node)
    const rot = ((((p.getRotation().angle % 360) + 360) % 360) as Rot)
    const seen = onPage(readPageText(doc.context, p.node))
    for (const f of seen.fonts) {
      const family = f.serif ? 'serif' : 'sans'
      f.bold ||= isBold(f, fonts.chain(family, false)[0], fonts.chain(family, true)[0])
    }
    const count = (t: PageText) => t.lines.reduce((n, l) => n + l.chars.length, 0)
    const { w, h } = seen.crop
    const covered = seen.units.some((u) => !u.inner && (Math.min(u.box[2], w) - Math.max(u.box[0], 0)) * (Math.min(u.box[3], h) - Math.max(u.box[1], 0)) > w * h * 0.6)
    const under = onPage(readPageText(doc.context, p.node, true))
    const read = count(under) > count(seen) * 2
    const text = read ? { ...under, lines: [...under.lines, ...seen.lines] } : seen
    const view = rotation(rot, w, h)
    pages.push({
      w: rot % 180 ? h : w, h: rot % 180 ? w : h,
      scan: read ? 'read' : covered && count(seen) < 8 ? 'blind' : null,
      edges: edgeLines(text).map((e) => ({ ...e, said: said(text.lines.find((l) => l.id === e.gone.line)!) })),
    })
    const own = text.lines.flatMap((l) => split(l, i, view))
    rank(own, text, rot, read)
    for (const t of own) tokens.push(t)
  }
  return { bytes: await doc.save({ updateFieldAppearances: false }), pages, tokens }
}

const said = (l: TextLine) => l.chars.map((c) => c.ch).join('').normalize('NFKC').trim()

function split(l: TextLine, page: number, view: ReturnType<typeof rotation>): Token[] {
  const visible = l.chars.filter((c) => c.ch.trim())
  // Letters that cannot be told are compared as pictures.
  if (visible.filter((c) => c.ch.includes(ODD)).length > visible.length * 0.3) return []
  const out: Token[] = []
  let gap = true
  const level = Math.abs(view[1] * l.dir[0] + view[3] * l.dir[1]) < 0.05 && view[0] * l.dir[0] + view[2] * l.dir[1] > 0
  let open: { t: Token; from: number; to: number } | null = null
  const place = (from: number, to: number, size: number): Box => {
    const pts = [[from, 0.86], [to, 0.86], [to, -0.2], [from, -0.2]].map(([x, y]) => [l.x + l.dir[0] * x + l.up[0] * y * size, l.y + l.dir[1] * x + l.up[1] * y * size])
    const [x1, y1] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))]
    return transformBox(view, { x: x1, y: y1, w: Math.max(...pts.map((p) => p[0])) - x1, h: Math.max(...pts.map((p) => p[1])) - y1 })
  }
  // Bullets come out differently from every program, and a sign that cannot be told is no text.
  const clean = (s: string) => s.normalize('NFKC').replace(/[\u00ad\u200b-\u200d\ufeff\ufffd]/g, '').replace(/[\u25aa\u25cf\u25e6\u2023\u2043\ue000-\uf8ff]/g, '•')
  const chars = l.chars.flatMap((c) => [...clean(c.ch)].map((ch) => ({ ch, c })))
  chars.forEach(({ ch, c }, i) => {
    if (!ch.trim()) {
      gap = true
      open = null
      return
    }
    const s = l.styles[c.style]
    const [from, to] = [c.at, c.at + c.adv]
    const before = open?.t.text.at(-1) ?? ''
    const next = chars[i + 1]?.ch ?? ''
    const joins = open && !SINGLE.test(ch) && !SINGLE.test(before) && (
      (WORD.test(ch) && (WORD.test(before) || (/[.,:/-]/.test(before) && DIGIT.test(ch) && DIGIT.test(open.t.text.at(-2) ?? ''))))
      || (/[.,:/-]/.test(ch) && DIGIT.test(before) && DIGIT.test(next))
      // Rows of dots count as one, however long.
      || (/[.·…_-]/.test(ch) && ch === before && /^(.)\1*$/.test(open.t.text)))
    if (open && joins) {
      open.t.text += ch
      open.to = Math.max(open.to, to)
      open.t.box = place(open.from, open.to, s.size)
    } else {
      const t: Token = { text: ch, page, box: place(from, to, s.size), line: `${page}/${l.id}`, start: gap, level, size: s.size, bold: s.font.bold || !!s.shift, italic: s.font.italic, color: s.color, rank: 0 }
      out.push(t)
      open = { t, from, to }
    }
    gap = false
  })
  for (const t of out) if (/^([.·…_-])\1{2,}$/.test(t.text)) t.text = '…'
  return out
}

/** Tells where each piece comes when the page is read by its layout: columns one by one, tables row by row. */
function rank(tokens: Token[], text: PageText, rot: Rot, scanned: boolean) {
  const paras: { box: Box; lines: Set<string> }[] = []
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.kind === 'text') paras.push({ box: b.box, lines: new Set(b.lines) })
      else if (b.kind === 'table') for (const c of [...b.cells].sort((x, y) => x.row - y.row || x.col - y.col)) walk(c.blocks)
      else if (b.kind === 'columns') for (const c of b.cols) walk(c.blocks)
    }
  }
  try {
    walk(readLayout(text, rot, { scanned }).blocks)
  } catch (e) {
    console.warn(e)
  }
  const byLine = new Map<string, number[]>()
  paras.forEach((p, i) => p.lines.forEach((id) => byLine.set(id, [...(byLine.get(id) ?? []), i])))
  let last = 0
  for (const t of tokens) {
    const list = byLine.get(t.line.slice(t.line.indexOf('/') + 1)) ?? []
    const [x, y] = [t.box.x + t.box.w / 2, t.box.y + t.box.h / 2]
    const hit = list.find((i) => { const b = paras[i].box; return x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 2 && y <= b.y + b.h + 2 }) ?? list[0]
    t.rank = last = hit ?? last
  }
}
