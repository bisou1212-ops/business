import type { Box } from '../geometry'
import { esc, type Image, isPale, officeFont, Package, rgb } from './office'
import { around, type Block, type Columns, type PageLayout, type Para, type Run, type Table } from './layout'

export interface WordPage extends PageLayout {
  /** The number this page shows, when headers and footers are kept apart. */
  number: number | null
}
export interface WordInput {
  pages: WordPage[]
  picture(page: number, box: Box): Promise<Image>
  progress?(page: number): void
}

const tw = (pt: number) => Math.round(pt * 20)
const emu = (pt: number) => Math.max(1, Math.round(pt * 12700))
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
const DIGITS = /\d+/

interface Region {
  left: number
  right: number
}
/** Space of a cell at its sides. */
const PAD = 2

export async function writeDocx({ pages, picture, progress }: WordInput): Promise<Uint8Array> {
  const pkg = new Package()
  const DOC = 'word/document.xml'
  let drawings = 0
  let page = 0
  /** Where the next thing starts, down the page. */
  let y = 0
  let fresh = false
  /** Drawings waiting for a paragraph to hang on. */
  let hanging = ''

  const drawing = async (box: Box, float: boolean) => {
    const rel = pkg.link(DOC, 'image', pkg.image('word', await picture(page, box)))
    const id = ++drawings
    const size = `cx="${emu(box.w)}" cy="${emu(box.h)}"`
    const body = `<wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`
    return `<w:r><w:drawing>${float
      ? `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${Math.round(box.x * 12700)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${Math.round(box.y * 12700)}</wp:posOffset></wp:positionV><wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>${body}</wp:anchor>`
      : `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/>${body}</wp:inline>`}</w:drawing></w:r>`
  }

  /** A paragraph; the parts of its properties come in the order the format wants. */
  const p = (o: { shade?: string | null; tabs?: string; spacing: string; ind?: string; jc?: string; section?: string }, runs: string) => {
    const start = fresh ? '<w:pageBreakBefore/>' : ''
    fresh = false
    const hang = hanging
    hanging = ''
    return `<w:p><w:pPr>${start}${o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${rgb(o.shade)}"/>` : ''}${o.tabs ? `<w:tabs>${o.tabs}</w:tabs>` : ''}<w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:spacing ${o.spacing}/>${o.ind ? `<w:ind ${o.ind}/>` : ''}${o.jc ? `<w:jc w:val="${o.jc}"/>` : ''}${o.section ?? ''}</w:pPr>${hang}${runs}</w:p>`
  }
  /** Empty space of a certain height; tables need one before them. */
  const filler = (height: number, section?: string) => p({ spacing: `w:before="0" w:after="0" w:line="${Math.max(20, tw(height))}" w:lineRule="exact"`, section }, '')

  const block = async (b: Block, region: Region): Promise<string> => {
    if (b.kind === 'text') return para(b, region)
    if (b.kind === 'picture') {
      const before = Math.max(0, b.box.y - y)
      y = Math.max(y, b.box.y) + b.box.h
      const { ind, jc } = place(b.box, region, 12)
      return p({ spacing: `w:before="${tw(before)}" w:after="0" w:line="240" w:lineRule="auto"`, ind, jc }, await drawing(b.box, false))
    }
    if (b.kind === 'columns') return table(asTable(b), region)
    return table(b, region)
  }

  const para = (b: Para, region: Region): string => {
    const line = b.lead || b.size * 1.3
    const top = b.box.y + b.size * 0.52 - line / 2
    const before = Math.max(0, top - y)
    y = Math.max(y, top) + line * b.rows
    const spacing = `w:before="${tw(before)}" w:after="0" w:line="${tw(line)}" w:lineRule="exact"`
    let ind: string | undefined
    let jc: string | undefined
    let tabs = ''
    if (b.parts.length > 1) {
      ind = `w:left="${tw(Math.max(0, b.box.x - region.left))}"`
      tabs = b.parts.slice(1).map((x) => `<w:tab w:val="left" w:pos="${tw(x.x - region.left)}"/>`).join('')
    } else if (b.rows > 1) {
      const left = Math.max(0, b.left - region.left)
      const first = b.align === 'center' || b.align === 'right' ? 0 : b.first - b.left
      ind = `w:left="${tw(left)}" w:right="${tw(Math.max(0, region.right - b.right))}"${first > 0.5 ? ` w:firstLine="${tw(first)}"` : first < -0.5 && left + first > -0.5 ? ` w:hanging="${tw(-first)}"` : ''}`
      jc = b.align === 'justify' ? 'both' : b.align === 'left' ? undefined : b.align
    } else ({ ind, jc } = place(b.box, region, b.size, b.align))
    return p({ shade: b.fill, tabs, spacing, ind, jc }, b.parts.map((x, i) => (i ? '<w:r><w:tab/></w:r>' : '') + x.runs.map((r) => run(r, b.fill)).join('')).join(''))
  }

  const table = async (t: Table, region: Region): Promise<string> => {
    let out = filler(Math.max(1, t.box.y - y))
    const start = Math.max(y + 1, t.box.y)
    const widths = t.xs.slice(1).map((x, i) => tw(x - t.xs[i]))
    const rows: string[] = []
    for (let r = 0; r + 1 < t.ys.length; r++) {
      let cells = ''
      for (let c = 0; c + 1 < t.xs.length; ) {
        const cell = t.cells.find((k) => r >= k.row && r < k.row + k.rows && c >= k.col && c < k.col + k.cols)
        if (!cell) { c++; continue }
        const box = { x: t.xs[cell.col], y: t.ys[cell.row], w: t.xs[cell.col + cell.cols] - t.xs[cell.col], h: t.ys[cell.row + cell.rows] - t.ys[cell.row] }
        const side = (name: string, on: boolean) => (on ? `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="000000"/>` : '')
        const [st, sr, sb, sl] = cell.lines
        const borders = side('top', st) + side('left', sl) + side('bottom', sb) + side('right', sr)
        let body = ''
        let middle = false
        if (cell.row === r) {
          if (cell.blocks.length) {
            const inner = around(cell.blocks.map((k) => k.box))
            const [above, below] = [inner.y - box.y, box.y + box.h - inner.y - inner.h]
            middle = Math.abs(above - below) < Math.max(4, box.h * 0.12)
            y = middle || !t.ruled ? inner.y : box.y
            for (const [i, k] of cell.blocks.entries()) {
              // Lines in the middle need no space above the first of them.
              if (!i && k.kind === 'text') y = Math.max(y, middle || !t.ruled ? k.box.y + k.size * 0.52 - (k.lead || k.size * 1.3) / 2 : y)
              body += await block(k, { left: box.x + PAD, right: box.x + box.w - PAD })
            }
          }
        }
        if (!body || /<\/w:tbl>$/.test(body)) body += filler(1)
        cells += `<w:tc><w:tcPr><w:tcW w:w="${widths.slice(cell.col, cell.col + cell.cols).reduce((a, b) => a + b, 0)}" w:type="dxa"/>${cell.cols > 1 ? `<w:gridSpan w:val="${cell.cols}"/>` : ''}${cell.rows > 1 ? (cell.row === r ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>') : ''}${borders ? `<w:tcBorders>${borders}</w:tcBorders>` : ''}${cell.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${rgb(cell.fill)}"/>` : ''}${middle && t.ruled ? '<w:vAlign w:val="center"/>' : ''}</w:tcPr>${body}</w:tc>`
        c = cell.col + cell.cols
      }
      if (cells) rows.push(`<w:tr><w:trPr><w:trHeight w:val="${tw(t.ys[r + 1] - t.ys[r])}" w:hRule="atLeast"/></w:trPr>${cells}</w:tr>`)
    }
    y = start + t.ys[t.ys.length - 1] - t.ys[0]
    out += `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblInd w:w="${tw(t.xs[0] - region.left)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${tw(PAD)}" w:type="dxa"/><w:right w:w="${tw(PAD)}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`
    return out
  }

  // ------------------------------------------------ sections

  const kept = pages.some((x) => x.marks.length)
  const refs = kept ? headers(pkg, DOC, pages, run, edgesOf(pages.filter((x) => x.w === pages[0].w))) : ''
  const titled = kept && pages.length > 1 && !pages[0].marks.length
  const first = pages.find((x) => x.number !== null)
  const begin = first ? first.number! - pages.indexOf(first) : null

  interface Part {
    w: number
    h: number
    /** Edges of the content: left, top, right, bottom. */
    edge: [number, number, number, number]
    cols: Columns['cols'] | null
    next: boolean
  }
  const sectPr = (s: Part, opening: boolean) => {
    const [l, t, r, b] = s.edge
    const cols = s.cols
      ? `<w:cols w:num="${s.cols.length}" w:equalWidth="0">${s.cols.map((c, i) => `<w:col w:w="${tw((s.cols![i + 1] ? Math.min(c.right, s.cols![i + 1].left - 2) : c.right) - c.left)}"${s.cols![i + 1] ? ` w:space="${tw(Math.max(2, s.cols![i + 1].left - c.right))}"` : ''}/>`).join('')}</w:cols>`
      : '<w:cols w:space="720"/>'
    const head = Math.min(...pages.flatMap((x) => x.marks.filter((m) => m.box.y < x.h / 2).map((m) => m.box.y)), t)
    const foot = Math.min(...pages.flatMap((x) => x.marks.filter((m) => m.box.y >= x.h / 2).map((m) => x.h - m.box.y - m.box.h)), 36)
    return `<w:sectPr>${opening ? refs : ''}<w:type w:val="${s.next ? 'nextPage' : 'continuous'}"/><w:pgSz w:w="${tw(s.w)}" w:h="${tw(s.h)}"${s.w > s.h ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(t)}" w:right="${tw(s.w - r)}" w:bottom="${tw(b)}" w:left="${tw(l)}" w:header="${tw(Math.max(0, head))}" w:footer="${tw(Math.max(0, foot))}" w:gutter="0"/>${opening && begin !== null && begin !== 1 && begin >= 0 ? `<w:pgNumType w:start="${begin}"/>` : ''}${cols}${opening && titled ? '<w:titlePg/>' : ''}</w:sectPr>`
  }
  function edgesOf(list: PageLayout[]): Part['edge'] {
    const boxes = list.flatMap((x) => x.blocks.flatMap((b) => (b.kind === 'text' && b.rows > 1 ? { ...b.box, x: Math.min(b.left, b.first), w: b.right - Math.min(b.left, b.first) } : b.box)))
    const { w, h } = list[0]
    if (!boxes.length) return [36, 36, w - 36, 36]
    const all = around(boxes)
    const foot = Math.min(...list.flatMap((x) => x.marks.filter((m) => m.box.y >= h / 2).map((m) => h - m.box.y + 2)), Infinity)
    // Text set in another font may need a little more room than it had.
    const room = h - all.y - all.h
    const low = foot < Infinity ? foot : Math.max(Math.min(18, room), Math.min(40, room - 14 - all.h * 0.05))
    return [Math.max(0, all.x), Math.max(0, all.y - 4), Math.min(w, Math.max(all.x + all.w, w - Math.max(18, all.x))), Math.max(0, low)]
  }

  const out: string[] = []
  let opening = true
  const close = (s: Part, final: boolean) => {
    const pr = sectPr(s, opening)
    opening = false
    out.push(final ? pr : filler(1, pr))
  }
  for (let i = 0; i < pages.length; ) {
    const columned = (x: PageLayout) => x.blocks.some((b) => b.kind === 'columns')
    let end = i + 1
    if (!columned(pages[i])) while (end < pages.length && !columned(pages[end]) && Math.abs(pages[end].w - pages[i].w) < 1 && Math.abs(pages[end].h - pages[i].h) < 1) end++
    const group = pages.slice(i, end)
    const edge = edgesOf(group)
    const part: Part = { w: group[0].w, h: group[0].h, edge: columned(group[0]) && !group[0].marks.length ? [edge[0], edge[1], edge[2], Math.min(18, edge[3])] : edge, cols: null, next: true }
    const region = { left: edge[0], right: edge[2] }
    for (const [k, x] of group.entries()) {
      progress?.(i + k)
      page = i + k
      y = edge[1]
      fresh = k > 0
      hanging = ''
      for (const f of x.floats) hanging += await drawing(f.box, true)
      let open = part
      for (const [n, b] of x.blocks.entries()) {
        if (b.kind !== 'columns') {
          if (open.cols) {
            close(open, false)
            open = { ...part, next: false }
          }
          out.push(await block(b, region))
          continue
        }
        // What came before ends its section; a page that starts with columns has none.
        if (n || hanging) {
          if (b.box.y - y > 4) {
            out.push(filler(b.box.y - y - 2))
            y = b.box.y - 2
          }
          close(open, false)
          open = { ...part, cols: b.cols, next: false }
        } else open = { ...part, cols: b.cols }
        const from = y
        let low = y
        for (const [c, col] of b.cols.entries()) {
          y = from
          if (c) out.push(p({ spacing: 'w:before="0" w:after="0" w:line="20" w:lineRule="exact"' }, '<w:r><w:br w:type="column"/></w:r>'))
          for (const inner of col.blocks) out.push(await block(inner, col))
          low = Math.max(low, y)
        }
        y = low
      }
      if (hanging || fresh) out.push(filler(1))
      if (k === group.length - 1) close(open, end === pages.length)
    }
    i = end
  }

  // A table must be followed by a paragraph.
  const body = out.join('').replace(/<\/w:tbl>(?=<w:sectPr>)/g, `</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>`)
  pkg.part(DOC, 'officedocument.wordprocessingml.document.main', `<w:document ${NS}><w:body>${body}</w:body></w:document>`)
  pkg.part('word/styles.xml', 'officedocument.wordprocessingml.styles', `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="맑은 고딕" w:hAnsi="맑은 고딕" w:eastAsia="맑은 고딕" w:cs="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/><w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:snapToGrid w:val="0"/></w:pPr></w:style></w:styles>`)
  pkg.part('word/settings.xml', 'officedocument.wordprocessingml.settings', `<w:settings ${NS}><w:defaultTabStop w:val="800"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`)
  pkg.link(DOC, 'styles', 'styles.xml')
  pkg.link(DOC, 'settings', 'settings.xml')
  pkg.link('', 'officeDocument', DOC)
  return pkg.zip()
}

/** Whether something stands in the middle, at the right or at a certain distance. */
function place(box: Box, region: Region, size: number, align?: Para['align']): { ind?: string; jc?: string } {
  const [l, r] = [box.x - region.left, region.right - box.x - box.w]
  if (Math.abs(l - r) < Math.max(3, size * 0.4) && l > size * 1.5) return { jc: 'center' }
  if (align === 'center' && l + r > 0) {
    // In the middle of something narrower.
    const d = l - r
    return { jc: 'center', ind: d > 0 ? `w:left="${tw(d)}"` : `w:right="${tw(-d)}"` }
  }
  if (r < size && l > size * 6 || align === 'right') return { jc: 'right', ind: r > 0.5 ? `w:right="${tw(r)}"` : undefined }
  return { ind: l > 0.5 ? `w:left="${tw(l)}"` : undefined }
}

const asTable = (c: Columns): Table => ({
  kind: 'table', box: c.box, xs: [...c.cols.map((k) => k.left - PAD), c.cols[c.cols.length - 1].right + PAD], ys: [c.box.y, c.box.y + c.box.h], ruled: false,
  cells: c.cols.map((k, col) => ({ row: 0, col, rows: 1, cols: 1, fill: null, lines: [false, false, false, false], blocks: k.blocks })),
})

function run(r: Run, fill: string | null, field?: string): string {
  const f = officeFont(r.font, r.serif)
  // White letters stood on something dark that is not there any more.
  const color = !fill && isPale(r.color) ? '#000000' : r.color
  const sz = Math.max(2, Math.round((r.shift ? r.size * 1.5 : r.size) * 2))
  const pr = `<w:rPr><w:rFonts w:ascii="${esc(f.latin)}" w:hAnsi="${esc(f.latin)}" w:eastAsia="${esc(f.asian)}" w:cs="${esc(f.latin)}"/>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}${r.strike ? '<w:strike/>' : ''}${color === '#000000' ? '' : `<w:color w:val="${rgb(color)}"/>`}${Math.abs(r.spread) > 0.1 ? `<w:spacing w:val="${tw(r.spread)}"/>` : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${r.underline ? '<w:u w:val="single"/>' : ''}${r.shift ? `<w:vertAlign w:val="${r.shift}script"/>` : ''}</w:rPr>`
  const text = (s: string) => (s ? `<w:r>${pr}<w:t xml:space="preserve">${esc(s)}</w:t></w:r>` : '')
  if (field === undefined) return text(r.text)
  const at = DIGITS.exec(r.text)
  if (!at) return text(r.text)
  return text(r.text.slice(0, at.index)) + `<w:fldSimple w:instr=" PAGE "><w:r>${pr}<w:t>${at[0]}</w:t></w:r></w:fldSimple>` + text(r.text.slice(at.index + at[0].length))
}

/** Real headers and footers, taken from the first page that has them. */
function headers(pkg: Package, doc: string, pages: WordPage[], write: typeof run, [left, , end]: [number, number, number, number]): string {
  const sample = pages.find((x) => x.marks.length)!
  let refs = ''
  for (const [tag, name, top] of [['hdr', 'header', true], ['ftr', 'footer', false]] as const) {
    const mine = sample.marks.filter((m) => m.box.y < sample.h / 2 === top).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    if (!mine.length) continue
    const rows: Para[][] = []
    for (const m of mine) {
      const row = rows.at(-1)
      if (row && Math.abs(row[0].box.y - m.box.y) < 3) row.push(m)
      else rows.push([m])
    }
    let low = rows[0][0].box.y
    const body = rows.map((row) => {
      row.sort((a, b) => a.box.x - b.box.x)
      const size = Math.max(...row.map((m) => m.size))
      const before = Math.max(0, row[0].box.y - low)
      low = row[0].box.y + size * 1.3
      const said = (m: Para) => m.parts.map((x) => x.runs.map((r) => r.text).join('')).join(' ')
      const numbered = (m: Para) => sample.number !== null && DIGITS.exec(said(m))?.[0] === String(sample.number)
      // Pieces stand left, in the middle and right, or wherever a tab leads.
      const tabs = row.map((m) => {
        const mid = m.box.x + m.box.w / 2
        const centred = Math.abs(mid - sample.w / 2) < size
        const right = !centred && mid > sample.w * 0.6
        return { at: centred ? mid : right ? m.box.x + m.box.w : m.box.x, val: centred ? 'center' : right ? 'right' : 'left' }
      })
      // They may reach further out than the text of the page.
      const over = Math.max(0, ...row.map((m) => m.box.x + m.box.w - end + 1))
      return `<w:p><w:pPr>${tabs.some((t) => t.val !== 'left') || tabs.length > 1 ? `<w:tabs>${tabs.slice(tabs[0].val === 'left' ? 1 : 0).map((t) => `<w:tab w:val="${t.val}" w:pos="${tw(t.at - left)}"/>`).join('')}</w:tabs>` : ''}<w:spacing w:before="${tw(before)}" w:after="0" w:line="${tw(size * 1.3)}" w:lineRule="exact"/><w:ind w:left="${tw(tabs[0].val === 'left' ? tabs[0].at - left : 0)}" w:right="${tw(-over)}"/></w:pPr>${row.map((m, i) => {
        let left = numbered(m)
        return (!i && tabs[0].val === 'left' ? '' : '<w:r><w:tab/></w:r>') + m.parts.flatMap((x) => x.runs).map((r) => {
          const here = left && DIGITS.test(r.text)
          if (here) left = false
          return write(r, null, here ? 'PAGE' : undefined)
        }).join('')
      }).join('')}</w:p>`
    }).join('')
    pkg.part(`word/${name}1.xml`, `officedocument.wordprocessingml.${name}`, `<w:${tag} ${NS}>${body}</w:${tag}>`)
    refs += `<w:${name}Reference w:type="default" r:id="${pkg.link(doc, name, `${name}1.xml`)}"/>`
  }
  return refs
}
