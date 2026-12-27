import { PDFDocument, rgb } from 'pdf-lib'
import type { Change } from '../core/compare'
import { layoutText } from '../core/textLayout'
import { type Obj, type Page, uid } from '../core/types'
import { buildPdf } from '../core/writer'
import type { Key } from '../state/i18n'
import type { Compared } from './compare'
import { loadFonts } from './fonts'

export type ChangeSort = 'changed' | 'added' | 'removed' | 'moved' | 'style'
export const sortOf = (c: Change): ChangeSort => (c.kind === 'moved' || c.kind === 'style' ? c.kind : !c.a.length ? 'added' : !c.b.length ? 'removed' : 'changed')
type Say = (key: Key, ...values: (string | number)[]) => string
export const changeLabel = (c: Change, t: Say) =>
  [c.edge ? t('compareEdge') : c.kind === 'picture' ? t('comparePicture') : '', t(`compareIs_${sortOf(c)}`)].filter(Boolean).join(' ')
export const looksLabel = (c: Change, t: Say) =>
  c.looks!.map((l) => (l.what === 'size' || l.what === 'color' ? t(`compareLook_${l.what}`, l.from, l.to) : t(`compareLook_${l.what}${l.to === 'true' ? 'On' : 'Off'}`))).join(', ')

const COLOR: Record<ChangeSort, [number, number, number]> = { changed: [0.71, 0.33, 0.04], added: [0.08, 0.5, 0.24], removed: [0.75, 0.15, 0.15], moved: [0.11, 0.31, 0.85], style: [0.49, 0.23, 0.93] }
const [W, H] = [841.89, 595.28]
const LIST = 9

/** The list of differences, followed by the pages next to each other with numbers at the differences. */
export async function report({ changes, rows, sides }: Compared, names: [string, string], t: Say): Promise<Uint8Array> {
  const fonts = await loadFonts()
  const base = await PDFDocument.create()
  const pages: Page[] = []
  const add = (objects: Obj[]) => pages.push({ id: uid(), src: 'report', index: pages.length, width: W, height: H, baseRotate: 0, rotate: 0, objects })
  const text = (s: string, x: number, y: number, w: number, size: number, color = '#172324', bold = false): Obj & { type: 'text' } => ({ id: uid(), type: 'text', text: s, font: 'sans', bold, size, color, align: 'left', frame: 0, x, y, w, h: size * 1.6, opacity: 1 })
  const height = (o: ReturnType<typeof text>) => layoutText(o.text, o.size, o.w, o.align, fonts.chain(o.font, o.bold)).height

  // The list.
  let objects: Obj[] = []
  let y = 40
  const flush = () => {
    base.addPage([W, H])
    add(objects)
    objects = []
    y = 40
  }
  const line = (o: ReturnType<typeof text>, gap = 4) => {
    const h = height(o)
    if (y + h > H - 36 && objects.length) flush()
    objects.push({ ...o, y, h })
    y += h + gap
  }
  line(text(t('compareTitle'), 40, 0, W - 80, 16, '#172324', true), 6)
  names.forEach((n, i) => line(text(`${t(i ? 'compareNew' : 'compareOld')}: ${n}`, 40, 0, W - 80, 10), 2))
  line(text(t('compareCount', changes.length), 40, 0, W - 80, 10), 12)
  const cut = (s: string) => (s.length > 300 ? `${s.slice(0, 300)}…` : s)
  for (const c of changes) {
    const at = [c.a[0] && `${t('compareOld')} ${t('comparePages', c.a[0].page + 1)}`, c.b[0] && `${t('compareNew')} ${t('comparePages', c.b[0].page + 1)}`].filter(Boolean).join(' → ')
    const what = c.kind === 'text' ? [c.before, c.after].map((s) => (s ? `“${cut(s)}”` : '')).filter(Boolean).join(' → ') : c.kind === 'picture' ? '' : `“${cut(c.after)}”${c.looks ? ` (${looksLabel(c, t)})` : ''}`
    line(text(`${c.id + 1}. ${changeLabel(c, t)}, ${at}${what ? `: ${what}` : ''}`, 40, 0, W - 80, LIST))
  }
  flush()

  // The pages.
  const files = await Promise.all(sides.map((s) => PDFDocument.load(s.bytes, { updateMetadata: false })))
  for (const row of rows) {
    const sheet = base.addPage([W, H])
    const labels: Obj[] = []
    for (const s of [0, 1] as const) {
      const n = row[s]
      const left = s ? W / 2 + 6 : 24
      const room = W / 2 - 30
      labels.push(text(`${t(s ? 'compareNew' : 'compareOld')} ${n === null ? `- ${t('compareNoPage')}` : t('comparePages', n + 1)}`, left, 12, room, 9))
      if (n === null) continue
      const { w, h } = sides[s].pages[n]
      const k = Math.min(room / w, (H - 52) / h)
      const x = left + (room - w * k) / 2
      const top = H - 32
      const source = files[s].getPage(n)
      const c = source.getCropBox()
      const m = source.getMediaBox()
      const [x1, y1] = [Math.max(c.x, m.x), Math.max(c.y, m.y)]
      const box = { left: x1, bottom: y1, right: Math.min(c.x + c.width, m.x + m.width), top: Math.min(c.y + c.height, m.y + m.height) }
      const [bw, bh] = [box.right - box.left, box.top - box.bottom]
      const turn = ((source.getRotation().angle % 360) + 360) % 360
      // The page as displayed, turned upright.
      const [cos, sin, dx, dy] = turn === 90 ? [0, -1, 0, bw] : turn === 180 ? [-1, 0, bw, bh] : turn === 270 ? [0, 1, bh, 0] : [1, 0, 0, 0]
      if (source.node.Contents()) {
        const drawn = await base.embedPage(source, box, [cos, sin, -sin, cos, dx - cos * x1 + sin * y1, dy - sin * x1 - cos * y1])
        sheet.drawPage(drawn, { x, y: top - h * k, xScale: k, yScale: k })
      }
      sheet.drawRectangle({ x, y: top - h * k, width: w * k, height: h * k, borderColor: rgb(0.7, 0.75, 0.75), borderWidth: 0.5 })
      const numbered = new Set<number>()
      for (const change of changes) for (const p of s ? change.b : change.a) {
        if (p.page !== n) continue
        const color = rgb(...COLOR[sortOf(change)])
        const b = p.box
        const picture = change.kind === 'picture'
        sheet.drawRectangle({ x: x + b.x * k, y: top - (b.y + b.h) * k, width: b.w * k, height: b.h * k, color: picture ? undefined : color, opacity: picture ? 0 : 0.22, borderColor: color, borderWidth: picture ? 1 : 0, borderOpacity: 1 })
        if (numbered.has(change.id)) continue
        numbered.add(change.id)
        labels.push(text(String(change.id + 1), x + b.x * k - 1, 32 + b.y * k - 7, 30, 6, `#${COLOR[sortOf(change)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`, true))
      }
    }
    add(labels)
  }
  const bytes = await base.save({ updateFieldAppearances: false })
  return buildPdf({ pages, mode: 'document', source: () => bytes, asset: () => { throw new Error('unused') }, fonts: async () => fonts })
}
