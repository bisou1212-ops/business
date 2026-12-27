import { type BodyEnv, numeral } from './body'
import { type Box, type DrawEnv, graphic, missing } from './drawing'
import { PdfWriter, rectPath, type Sheet } from './pdf'
import { Breaker, drawLine, extent, type Inline, type Line } from './text'
import { colorMap, type Ctx, named } from './theme'
import { type Block, type Cell, type Edge, type Edges, type Float, type P, type Row, type Section, type T, TW, WordModel } from './wordModel'
import { type El, kid, kids, n, num, textOf } from './xml'

const EMU = 12700
/** A piece that is not divided any more: a line, or a row of a table inside a cell. */
interface Item {
  h: number
  draw: (s: Sheet, x: number, y: number) => void
  notes: string[]
}
interface Geometry {
  w: number
  h: number
  top: number
  bottom: number
  left: number
  right: number
  header: number
  footer: number
  cols: { x: number; w: number }[]
  grid?: number
}
/** Where an anchored object may refer to. */
interface Place {
  x: number
  w: number
  y: number
}

export async function drawWord(ctx: Ctx, pdf: PdfWriter, step: (done: number) => Promise<void>, name: string, now = new Date()) {
  let total = 0
  for (let pass = 0; pass < 2; pass++) {
    // The number of pages is known once all of them are set.
    const model = new WordModel(ctx, name, now)
    const sections = model.sections()
    const out = pass ? pdf : new PdfWriter()
    const w = new WordLayout(model, sections, out, total)
    const both = model.needsTotal || w.usesTotal()
    const target = both && !pass ? w : pass ? w : new WordLayout(model, sections, pdf, total)
    await target.run((d) => step(both ? (pass + d) / 2 : d))
    if (!both || pass) return
    total = out.pages.length
  }
}

const geometry = (pr: El | null): Geometry => {
  const size = kid(pr, 'pgSz')
  const mar = kid(pr, 'pgMar')
  const tw = (el: El | null, k: string, or: number) => n(el, k, or) / TW
  const [w, h] = [tw(size, 'w', 11906), tw(size, 'h', 16838)]
  const gutter = tw(mar, 'gutter', 0)
  const left = tw(mar, 'left', 1440) + gutter
  const right = tw(mar, 'right', 1440)
  const inner = Math.max(20, w - left - right)
  const c = kid(pr, 'cols')
  const own = kids(c, 'col')
  const count = Math.max(1, own.length || n(c, 'num', 1))
  let cols: Geometry['cols']
  if (own.length && /^(0|false|off)$/.test(c!.attrs.equalWidth ?? '')) {
    let x = left
    cols = own.map((k) => {
      const at = x
      x += tw(k, 'w', 0) + tw(k, 'space', 0)
      return { x: at, w: Math.max(10, tw(k, 'w', 0)) }
    })
  } else {
    const gap = tw(c, 'space', 720)
    const cw = Math.max(10, (inner - gap * (count - 1)) / count)
    cols = Array.from({ length: count }, (_, i) => ({ x: left + i * (cw + gap), w: cw }))
  }
  const g = kid(pr, 'docGrid')
  const pitch = /^(lines|linesAndChars|snapToChars)$/.test(g?.attrs.type ?? '') ? n(g, 'linePitch') / TW : 0
  return { w, h, top: tw(mar, 'top', 1440), bottom: tw(mar, 'bottom', 1440), left, right, header: tw(mar, 'header', 720), footer: tw(mar, 'footer', 720), cols, grid: pitch > 4 ? pitch : undefined }
}

class WordLayout {
  private ctx: Ctx
  private g!: Geometry
  private pr: El | null = null
  private sheet!: Sheet
  private col = 0
  private y = 0
  private top = 0
  private bottom = 0
  /** Nothing stands in this column yet, and it was not the document that asked for a new one. */
  private fresh = false
  private empty = true
  private notes: string[] = []
  private notesHeight = 0
  private walls: Box[] = []
  private front: (() => void)[] = []
  private pageNo = 0
  private pageForm = 'decimal'
  private firstOfSection = true
  private refs = new Map<string, El>()
  private regionTop = 0
  private deepest = 0
  private measured = new WeakMap<P, { w: number; lines: Line[]; grid?: number }>()
  private wide = new WeakMap<Block, [number, number]>()
  private noteItems = new Map<string, Item[]>()
  private tables = new WeakMap<T, Map<number, TableLayout>>()
  private map
  /** Notes already placed in this document. */
  private endnotes: string[] = []

  constructor(private m: WordModel, private sections: Section[], private pdf: PdfWriter, private total: number) {
    this.ctx = m.ctx
    this.map = colorMap(kid(m.settings, 'clrSchemeMapping'))
  }
  usesTotal() {
    for (const s of this.sections)
      for (const r of kids(s.pr)) {
        if (!/^(header|footer)Reference$/.test(r.name)) continue
        const path = this.ctx.opc.rels(this.m.main).get(r.attrs['r:id'])?.target
        const el = this.ctx.opc.xml(path)
        if (el && /NUMPAGES|SECTIONPAGES/.test(allCodes(el))) return true
      }
    return this.m.needsTotal
  }

  async run(step: (d: number) => Promise<void>) {
    const count = this.sections.reduce((q, s) => q + s.blocks.length, 0) || 1
    let done = 0
    let last = Date.now()
    for (const [i, s] of this.sections.entries()) {
      const type = kid(s.pr, 'type')?.attrs.val ?? 'nextPage'
      this.begin(s.pr, i ? type : 'nextPage')
      const next = this.sections[i + 1]
      this.balance(s, !!next && kid(next.pr, 'type')?.attrs.val === 'continuous')
      for (let k = 0; k < s.blocks.length; k++) {
        this.block(s.blocks, k)
        done++
        if (Date.now() - last > 60) {
          await step(done / count)
          last = Date.now()
        }
      }
      this.deepest = Math.max(this.deepest, this.y)
    }
    if (this.endnotes.length) this.placeEndnotes()
    this.endPage()
  }

  // ---------------------------------------------------------------- pages

  private begin(pr: El | null, type: string) {
    this.pr = pr
    const g = geometry(pr)
    const same = this.g && Math.abs(g.w - this.g.w) < 1 && Math.abs(g.h - this.g.h) < 1
    for (const r of kids(pr)) if (/^(header|footer)Reference$/.test(r.name)) this.refs.set(`${r.name.slice(0, 6)}:${r.attrs.type ?? 'default'}`, r)
    const num0 = kid(pr, 'pgNumType')
    this.pageForm = num0?.attrs.fmt ?? 'decimal'
    if (type === 'continuous' && same && this.sheet) {
      // Goes on below everything set so far; its headers begin with the next page.
      const y = Math.max(this.y, this.deepest)
      this.g = g
      this.regionTop = this.y = y
      this.col = 0
      this.deepest = y
      this.fresh = false
      return
    }
    this.g = g
    this.firstOfSection = true
    const start = num(num0?.attrs.start)
    if (start !== undefined) this.pageNo = start - 1
    if (this.sheet) this.endPage()
    if (type === 'oddPage' || type === 'evenPage') {
      if (this.pdf.pages.length && (this.pageNo + 1) % 2 !== (type === 'oddPage' ? 1 : 0)) {
        this.pdf.page(g.w, g.h)
        this.pageNo++
      }
    }
    this.newPage(false)
  }
  private newPage(auto: boolean) {
    this.pageNo++
    this.sheet = this.pdf.page(this.g.w, this.g.h)
    this.walls = []
    this.front = []
    this.notes = []
    this.notesHeight = 0
    const g = this.g
    let [top, bottom] = [Math.abs(g.top), g.h - Math.abs(g.bottom)]
    const head = this.edgeStory('header')
    if (head) {
      const h = this.height(head.items)
      if (g.top > 0) top = Math.max(top, g.header + h)
      this.drawItems(head.items, this.sheet, g.left, g.header)
    }
    const foot = this.edgeStory('footer')
    if (foot) {
      const h = this.height(foot.items)
      if (g.bottom > 0) bottom = Math.min(bottom, g.h - g.footer - h)
      this.drawItems(foot.items, this.sheet, g.left, g.h - g.footer - h)
    }
    this.firstOfSection = false
    if (bottom - top < 30) bottom = top + 30
    ;[this.top, this.bottom] = [top, bottom]
    this.col = 0
    this.y = this.regionTop = this.deepest = top
    this.fresh = auto
    this.empty = true
    this.border()
  }
  private border() {
    const b = kid(this.pr, 'pgBorders')
    if (!b) return
    const fromText = b.attrs.offsetFrom !== 'page'
    const g = this.g
    const e = (k: string) => this.m.edge(kid(b, k))
    const [t, l, d, r] = [e('top'), e('left'), e('bottom'), e('right')]
    const pos = (q: Edge | null | undefined, page: number, text: number) => (fromText ? text - (q?.space ?? 0) : page + (q?.space ?? 0))
    const [x1, y1] = [pos(l, 0, g.left), pos(t, 0, this.top)]
    const [x2, y2] = [g.w - pos(r, 0, g.right), g.h - pos(d, 0, g.h - this.bottom)]
    if (t) line(this.sheet, x1, y1, x2, y1, t)
    if (d) line(this.sheet, x1, y2, x2, y2, d)
    if (l) line(this.sheet, x1, y1, x1, y2, l)
    if (r) line(this.sheet, x2, y1, x2, y2, r)
  }
  private edgeStory(kind: 'header' | 'footer') {
    const title = kid(this.pr, 'titlePg')
    const on = (el: El | null) => !!el && !/^(0|false|off)$/.test(el.attrs.val ?? '')
    const type = this.firstOfSection && on(title) ? 'first' : on(kid(this.m.settings, 'evenAndOddHeaders')) && this.pageNo % 2 === 0 ? 'even' : 'default'
    const ref = this.refs.get(`${kind}:${type}`)
    if (!ref) return null
    const path = this.ctx.opc.rels(this.m.main).get(ref.attrs['r:id'])?.target
    const el = this.ctx.opc.xml(path)
    if (!el || !path) return null
    const blocks = this.m.story(el, path)
    return { items: this.stack(blocks, this.g.w - this.g.left - this.g.right, true) }
  }
  private endPage() {
    if (this.notes.length) {
      let y = this.bottom - this.notesHeight + 6
      this.sheet.line(this.g.left, y - 3, this.g.left + 144, y - 3, { color: '#000000', width: 0.5 })
      for (const id of this.notes) for (const it of this.note(id)) {
        it.draw(this.sheet, this.g.left, y)
        y += it.h
      }
      this.notes = []
      this.notesHeight = 0
    }
    this.front.forEach((f) => f())
    this.front = []
  }
  private advance(auto = true) {
    this.deepest = Math.max(this.deepest, this.y)
    if (this.col < this.g.cols.length - 1) {
      this.col++
      this.y = this.regionTop
      this.fresh = auto
      this.empty = true
      return
    }
    this.limit = null
    this.endPage()
    this.newPage(auto)
  }
  private forcePage() {
    this.limit = null
    this.endPage()
    this.newPage(false)
  }
  /** Lower edge of a region whose columns are to end level. */
  private limit: number | null = null
  private get floor() {
    const b = this.bottom - this.notesHeight
    return this.limit !== null && this.col < this.g.cols.length - 1 ? Math.min(b, this.limit) : b
  }
  private balance(s: Section, wanted: boolean) {
    this.limit = null
    const k = this.g.cols.length
    if (!wanted || k < 2 || s.blocks.length > 400) return
    const items = this.stack(s.blocks, this.g.cols[0].w, false)
    const each = this.height(items) / k + Math.max(0, ...items.map((i) => i.h)) * 0.6
    if (this.y + each < this.bottom) this.limit = this.y + each
  }
  private get area() {
    return this.g.cols[Math.min(this.col, this.g.cols.length - 1)]
  }

  // ---------------------------------------------------------------- text

  /** Letters of a paragraph, with the fields filled in. */
  private items(p: P): Inline[] {
    return p.pieces.map((q): Inline => {
      if (q.type === 'field') {
        const [name, form] = q.kind.split(':')
        const v = name === 'PAGE' ? this.pageNo : this.total || 1
        const f = form ? { roman: 'lowerRoman', ROMAN: 'upperRoman', alphabetic: 'lowerLetter', ALPHABETIC: 'upperLetter' }[form] ?? 'decimal' : name === 'PAGE' ? this.pageForm : 'decimal'
        return { type: 'text', text: numeral(v, f), style: q.style }
      }
      if (q.type === 'object') {
        const b = q.vml ? vmlSize(q.el) : { w: n(kid(q.el, 'extent'), 'cx') / EMU, h: n(kid(q.el, 'extent'), 'cy') / EMU }
        const rule = q.vml && /^(t|true|1)$/.test(q.el.attrs.hr ?? '')
        const w = rule && (num(q.el.attrs.hrpct) !== 0 || !b.w) ? 1e4 : b.w
        return { type: 'box', w, h: Math.max(b.h, rule ? 1.5 : 0), style: q.style, draw: (s, x, y) => this.object(s, q.el, q.part, q.vml, { x, y, w, h: b.h }) }
      }
      return q
    })
  }
  private breaker(p: P, width: number) {
    const items = this.items(p).map((i) => (i.type === 'box' && i.w > 9e3 ? { ...i, w: width, draw: (s: Sheet, x: number, y: number) => i.draw(clipWidth(s, width), x, y) } : i.type === 'box' && i.w > width && i.w < width * 1.02 ? { ...i, w: width } : i))
    ruleWidth = width
    return new Breaker(items, { ...p.para, grid: p.snap ? this.g?.grid : undefined }, this.ctx.fonts, p.base)
  }
  private lines(p: P, width: number, live = false): Line[] {
    const old = this.measured.get(p)
    if (!live && old && Math.abs(old.w - width) < 0.01 && old.grid === this.g.grid) return old.lines
    const b = this.breaker(p, width)
    const out: Line[] = []
    while (!b.done) {
      const l = b.next(0, width)
      if (!l) break
      out.push(l)
    }
    if (!live) this.measured.set(p, { w: width, lines: out, grid: this.g.grid })
    return out
  }
  private hasFields = (p: P) => p.pieces.some((q) => q.type === 'field')

  /** Everything in a box of its own, as pieces one below the other. */
  private stack(blocks: Block[], width: number, live: boolean): Item[] {
    const out: Item[] = []
    blocks.forEach((b, i) => {
      if (b.t === 't') {
        const t = this.table(b, width)
        t.rows.forEach((r, k) => out.push({ h: r.h, notes: [], draw: (s, x, y) => t.drawRow(this, s, k, x + t.x, y) }))
        return
      }
      const ghost = isGhost(b)
      const { before, after } = this.gaps(blocks, i)
      const lines = ghost ? [] : this.lines(b, width, live || this.hasFields(b))
      if (ghost || !lines.length) {
        out.push({ h: 0, notes: [], draw: (s, x, y) => this.floats(b, s, { x, w: width, y }, false) })
        return
      }
      lines.forEach((l, k) => {
        const [t, d] = [k ? 0 : i || !live ? before : before, k === lines.length - 1 ? after : 0]
        out.push({
          h: t + l.height + d, notes: l.marks,
          draw: (s, x, y) => {
            if (!k && b.floats.length) this.floats(b, s, { x, w: width, y: y + t }, false)
            this.decorate(s, blocks, i, x, width, y + t, l.height, !k, k === lines.length - 1, d)
            drawLine(s, l, b.para, x, y + t)
          },
        })
      })
    })
    return out
  }
  private height = (items: Item[]) => items.reduce((q, i) => q + i.h, 0)
  private drawItems(items: Item[], s: Sheet, x: number, y: number) {
    for (const i of items) {
      i.draw(s, x, y)
      y += i.h
    }
  }
  private gaps(blocks: Block[], i: number): { before: number; after: number } {
    const p = blocks[i] as P
    const [prev, next] = [blocks[i - 1], blocks[i + 1]]
    const like = (o: Block | undefined) => o?.t === 'p' && !isGhost(o) && o.style === p.style
    const joined = (o: Block | undefined) => o?.t === 'p' && !!p.borders && o.borderKey === p.borderKey
    return { before: (p.contextual && like(prev)) || (p.auto[0] && prev?.t === 'p' && prev.auto[1]) ? 0 : p.before + (p.borders?.top && !joined(prev) ? p.borders.top.space + p.borders.top.width : 0), after: (p.contextual && like(next)) || (p.auto[1] && p.item && next?.t === 'p' && next.item && next.auto[0]) ? 0 : p.after + (p.borders?.bottom && !joined(next) ? p.borders.bottom.space + p.borders.bottom.width : 0) }
  }
  /** Shading and borders around a line of a paragraph. */
  private decorate(s: Sheet, blocks: Block[], i: number, x: number, width: number, y: number, h: number, first: boolean, last: boolean, after: number) {
    const p = blocks[i] as P
    if (!p.shade && !p.borders) return
    const b = p.borders ?? {}
    const l = x + p.para.left + Math.min(0, p.para.first) - (b.left?.space ?? (p.borders ? 0 : 0))
    const r = x + width - p.para.right + (b.right?.space ?? 0)
    const [prev, next] = [blocks[i - 1], blocks[i + 1]]
    const joined = (o: Block | undefined) => o?.t === 'p' && !!p.borders && o.borderKey === p.borderKey
    const up = first && b.top && !joined(prev) ? b.top.space : 0
    const down = last ? (joined(next) ? after : b.bottom ? b.bottom.space : 0) : 0
    if (p.shade) s.rect(l, y - up, r - l, h + up + down + 0.2, p.shade)
    if (b.left) line(s, l, y - up, l, y + h + down, b.left)
    if (b.right) line(s, r, y - up, r, y + h + down, b.right)
    if (first && b.top && !joined(prev)) line(s, l, y - up, r, y - up, b.top)
    if (first && b.between && joined(prev)) line(s, l, y, r, y, b.between)
    if (last && b.bottom && !joined(next)) line(s, l, y + h + down, r, y + h + down, b.bottom)
  }

  // ---------------------------------------------------------------- the main text

  private block(blocks: Block[], i: number) {
    const b = blocks[i]
    if (b.t === 't') return this.placeTable(b)
    const width = this.area.w
    if (b.breakBefore && !(this.empty && !this.fresh)) this.forcePage()
    if (b.keepNext && !this.empty) this.keep(blocks, i)
    const { before, after } = this.gaps(blocks, i)
    const gap = this.fresh && this.empty ? 0 : before
    const [x] = [this.area.x]
    if (isGhost(b)) {
      this.floats(b, this.sheet, { x, w: width, y: this.y }, true)
      return
    }
    if (b.floats.length) {
      const first = this.lines(b, width)[0]?.height ?? 0
      if (this.y + gap + first > this.floor && !this.empty) this.advance()
      this.floats(b, this.sheet, { x: this.area.x, w: width, y: this.y + gap }, true)
    }
    let y = this.y + gap
    const all = this.lines(b, width, this.hasFields(b))
    const total = all.reduce((q, l) => q + l.height, 0)
    if (b.keepLines && !this.empty && y + total > this.floor && total < this.bottom - this.top) {
      this.advance()
      y = this.y
    }
    const near = () => this.walls.some((q) => q.y < y + total && q.y + q.h > y)
    if (near()) {
      this.y = y
      this.around(blocks, i, after)
      return
    }
    let k = 0
    while (k < all.length) {
      // As many lines as fit, but no single line left behind or alone on the next page.
      let [h, end] = [0, k]
      let force: Line['then']
      for (; end < all.length; end++) {
        const l = all[end]
        const extra = this.noteRoom(l.marks)
        if (y + h + l.height > this.floor - extra + 0.05 && !(this.empty && end === k)) break
        this.addNotes(l.marks)
        h += l.height
        if (l.then) {
          force = l.then
          end++
          break
        }
      }
      if (end < all.length && !force) {
        let back = end
        if (b.widow && all.length > 1) {
          if (all.length - end === 1) back = end - 1
          if (back - k === 1 && k === 0 && !this.empty) back = k
          if (back <= k && k > 0) back = end
          if (back <= k && this.empty) back = end
        }
        if (back === k && this.empty) back = Math.max(end, k + 1)
        for (const l of all.slice(back, end)) this.dropNotes(l.marks)
        end = back
      }
      for (const [q, l] of all.slice(k, end).entries()) {
        this.decorate(this.sheet, blocks, i, this.area.x, width, y, l.height, k + q === 0, k + q === all.length - 1, after)
        drawLine(this.sheet, l, b.para, this.area.x, y)
        y += l.height
        this.empty = false
      }
      this.y = y
      k = end
      if (force) {
        if (force === 'page') this.forcePage()
        else this.advance(false)
        y = this.y
      } else if (k < all.length) {
        this.advance()
        y = this.y
      }
    }
    this.y += after
    if (this.y > this.floor) this.y = Math.min(this.y, this.bottom)
  }
  /** Moves on when a paragraph would be parted from what it belongs to. */
  private keep(blocks: Block[], i: number) {
    let h = 0
    const w = this.area.w
    for (let k = i; k < blocks.length && k < i + 30; k++) {
      const b = blocks[k]
      if (b.t === 't') {
        h += this.table(b, w).rows[0]?.h ?? 0
        break
      }
      const lines = this.lines(b, w)
      const g = this.gaps(blocks, k)
      if (!b.keepNext) {
        h += g.before + lines.slice(0, 2).reduce((q, l) => q + l.height, 0)
        break
      }
      h += g.before + g.after + lines.reduce((q, l) => q + l.height, 0)
    }
    if (this.y + h > this.floor && h < (this.bottom - this.top) * 0.9) this.advance()
  }
  /** Sets a paragraph line by line beside the objects that stand in its way. */
  private around(blocks: Block[], i: number, after: number) {
    const p = blocks[i] as P
    const br = this.breaker(p, this.area.w)
    let first = true
    let guess = p.base.size * 1.3
    for (let guard = 0; !br.done && guard < 5000; guard++) {
      const { x, w } = this.area
      const start = br.pos
      const gap = this.free(x, w, this.y, guess, p.para.left)
      if (!gap) {
        // No room beside them: go on below the nearest one.
        const edge = Math.min(...this.walls.filter((q) => q.y + q.h > this.y + 0.01 && q.y < this.y + guess).map((q) => q.y + q.h))
        this.y = Number.isFinite(edge) ? edge + 0.01 : this.y + guess
        if (this.y + guess > this.floor) this.advance()
        continue
      }
      const l = br.next(gap[0], gap[1])
      if (!l) break
      if (Math.abs(l.height - guess) > 0.5 && this.walls.some((q) => q.y < this.y + l.height && q.y + q.h > this.y) && guard < 4000 && l.height > guess) {
        guess = l.height
        br.back(start)
        continue
      }
      if (this.y + l.height > this.floor - this.noteRoom(l.marks) && !this.empty) {
        br.back(start)
        this.advance()
        continue
      }
      this.addNotes(l.marks)
      this.decorate(this.sheet, blocks, i, x, w, this.y, l.height, first, br.done, after)
      drawLine(this.sheet, l, p.para, x, this.y)
      this.y += l.height
      first = this.empty = false
      if (l.then === 'page') this.forcePage()
      else if (l.then === 'column') this.advance(false)
    }
    this.y += after
  }
  /** The widest free stretch of a line, from the left edge of the column. */
  private free(x: number, w: number, y: number, h: number, left: number): [number, number] | null {
    let spans: [number, number][] = [[0, w]]
    for (const q of this.walls) {
      if (q.y >= y + h || q.y + q.h <= y) continue
      const [a, b] = [q.x - x, q.x + q.w - x]
      spans = spans.flatMap(([l, r]): [number, number][] => (b <= l || a >= r ? [[l, r]] : [[l, Math.min(r, a)], [Math.max(l, b), r]]))
    }
    const fit = spans.filter(([l, r]) => r - Math.max(l, left) > Math.min(w * 0.5, left || w < 144 ? 36 : 72))
    if (!fit.length) return null
    return fit.reduce((q, s) => (s[1] - s[0] > q[1] - q[0] + 1 ? s : q))
  }

  // ---------------------------------------------------------------- notes

  private note(id: string): Item[] {
    let it = this.noteItems.get(id)
    if (!it) this.noteItems.set(id, (it = this.stack(this.m.notes.get(id)?.blocks ?? [], this.g.w - this.g.left - this.g.right, false)))
    return it
  }
  private noteRoom(ids: string[]) {
    const fresh = ids.filter((q) => q.startsWith('foot') && !this.notes.includes(q))
    if (!fresh.length) return 0
    return Math.min(this.height(fresh.flatMap((q) => this.note(q))) + (this.notes.length ? 0 : 8), (this.bottom - this.top) * 0.6)
  }
  private addNotes(ids: string[]) {
    for (const q of ids) {
      if (q.startsWith('end')) {
        if (!this.endnotes.includes(q)) this.endnotes.push(q)
        continue
      }
      if (this.notes.includes(q)) continue
      this.notesHeight += this.height(this.note(q)) + (this.notes.length ? 0 : 8)
      this.notes.push(q)
    }
  }
  private dropNotes(ids: string[]) {
    for (const q of ids) {
      const i = this.notes.indexOf(q)
      if (i < 0) continue
      this.notes.splice(i, 1)
      this.notesHeight -= this.height(this.note(q)) + (this.notes.length ? 0 : 8)
    }
  }
  private placeEndnotes() {
    const items = this.endnotes.flatMap((q) => this.note(q))
    if (this.y + 12 + (items[0]?.h ?? 0) > this.floor) this.advance()
    this.sheet.line(this.area.x, this.y + 6, this.area.x + 144, this.y + 6, { color: '#000000', width: 0.5 })
    this.y += 10
    for (const it of items) {
      if (this.y + it.h > this.floor && !this.empty) this.advance()
      it.draw(this.sheet, this.area.x, this.y)
      this.y += it.h
      this.empty = false
    }
  }

  // ---------------------------------------------------------------- tables

  table(t: T, width: number): TableLayout {
    let by = this.tables.get(t)
    if (!by) this.tables.set(t, (by = new Map()))
    const key = Math.round(width * 10)
    let l = by.get(key)
    if (!l) by.set(key, (l = new TableLayout(t, width, this, this.m.modern)))
    return l
  }
  cellItems = (blocks: Block[], width: number) => this.stack(blocks, width, false)
  /** Narrowest and widest a cell's content wants to be. */
  extent(blocks: Block[]): [number, number] {
    let [min, max] = [0, 0]
    for (const b of blocks) {
      let e = this.wide.get(b)
      if (!e) {
        if (b.t === 'p') e = extent(this.items(b).filter((i) => i.type !== 'box' || i.w < 9e3), b.para, this.ctx.fonts, b.base)
        else {
          const w = b.width.type === 'dxa' ? b.width.value / TW : b.cols.reduce((q, c) => q + c, 0)
          e = [w * 0.6, w]
        }
        this.wide.set(b, e)
      }
      ;[min, max] = [Math.max(min, e[0]), Math.max(max, e[1])]
    }
    return [min, max]
  }

  private placeTable(b: T) {
    const t = this.table(b, this.area.w)
    if (!t.rows.length) return
    let heads = 0
    while (heads < b.rows.length - 1 && b.rows[heads].header) heads++
    const headHeight = t.rows.slice(0, heads).reduce((q, r) => q + r.h, 0)
    const repeat = heads > 0 && headHeight < (this.bottom - this.top) * 0.5
    /** Cells that reach over several rows, and what is still to be drawn of them. */
    let open: { c: LaidCell; items: Item[]; y: number; end: number }[] = []
    const left = () => this.area.x + t.x
    const close = (o: (typeof open)[number], to: number, final: boolean) => {
      const fit: Item[] = []
      let h = 0
      while (o.items.length && (final || h + o.items[0].h <= to - o.y + 0.5 || !fit.length && o.items[0].h > this.bottom - this.top)) {
        h += o.items[0].h
        fit.push(o.items.shift()!)
      }
      t.paint(this.sheet, o.c, left(), o.y, to - o.y)
      t.fill(this.sheet, o.c, fit, left(), o.y, to - o.y)
    }
    const turn = (auto = true) => {
      for (const o of open) close(o, this.y, false)
      this.advance(auto)
      if (repeat && row >= heads) {
        for (let k = 0; k < heads; k++) {
          t.drawRow(this, this.sheet, k, left(), this.y)
          this.y += t.rows[k].h
        }
      }
      for (const o of open) o.y = this.y
    }
    let row = 0
    for (; row < t.rows.length; row++) {
      const r = t.rows[row]
      const ids = r.cells.flatMap((c) => c.items.flatMap((q) => q.notes))
      const room = () => this.floor - this.noteRoom(ids)
      const plain = r.cells.filter((c) => c.rows === 1)
      // Rows that cannot be parted from the next one, such as a heading.
      if (!row && heads && !this.empty && this.y + headHeight + (t.rows[heads]?.h ?? 0) > this.floor && headHeight + (t.rows[heads]?.h ?? 0) < this.bottom - this.top) turn()
      if (this.y + r.h > room() + 0.05) {
        const tall = r.h > this.bottom - this.top - (repeat && row >= heads ? headHeight : 0)
        const space = room() - this.y
        const can = (tall || !b.rows[row].whole) && !b.rows[row].exact && plain.every((c) => c.items.length < 2 || fits(c, space, tall)) && plain.some((c) => c.items.length > 1)
        if (can && (tall || space > 24)) {
          this.addNotes(ids)
          for (const c of r.cells) if (c.rows > 1) open.push({ c, items: [...c.items], y: this.y, end: row + c.rows - 1 })
          let parts = plain.map((c) => ({ c, items: [...c.items] }))
          for (let guard = 0; guard < 500; guard++) {
            const from = this.y
            const max = this.floor - from
            const rest = Math.max(0, ...parts.map((p) => this.height(p.items) + p.c.pad[1] + p.c.pad[3]))
            const lastPart = rest <= max + 0.05
            const h = lastPart ? Math.max(rest, guard ? 0 : 0) : max
            parts = parts.map((p) => {
              const fit: Item[] = []
              let used = p.c.pad[1] + p.c.pad[3]
              while (p.items.length && (used + p.items[0].h <= h + 0.05 || (!fit.length && this.empty && p.items[0].h > max))) {
                used += p.items[0].h
                fit.push(p.items.shift()!)
              }
              t.paint(this.sheet, p.c, left(), from, h)
              t.fill(this.sheet, p.c, fit, left(), from, h)
              return p
            })
            this.y = from + h
            this.empty = false
            if (lastPart || parts.every((p) => !p.items.length)) break
            turn()
          }
          for (const o of open.filter((q) => q.end === row)) close(o, this.y, true)
          open = open.filter((q) => q.end !== row)
          continue
        }
        if (!this.empty) turn()
      }
      this.addNotes(ids)
      for (const c of r.cells) {
        if (c.rows > 1) open.push({ c, items: [...c.items], y: this.y, end: row + c.rows - 1 })
        else {
          t.paint(this.sheet, c, left(), this.y, r.h)
          t.fill(this.sheet, c, c.items, left(), this.y, r.h)
        }
      }
      this.y += r.h
      this.empty = false
      for (const o of open.filter((q) => q.end === row)) close(o, this.y, true)
      open = open.filter((q) => q.end !== row)
    }
    for (const o of open) close(o, this.y, true)
  }

  // ---------------------------------------------------------------- objects

  private env(part: string): DrawEnv {
    return {
      ctx: this.ctx, map: this.map, part,
      body: (_, own): BodyEnv => ({ ctx: this.ctx, map: this.map, part, lists: [], style: { size: 18, color: own.color } }),
      words: (s, content, pr, box, own) => this.words(s, content, part, pr, box, own.color),
    }
  }
  /** Text of a box. */
  private words(s: Sheet, content: El, part: string, pr: El | null, box: Box, color?: string) {
    const a = pr?.attrs ?? {}
    const inset = (k: string, or: number) => (num(a[k]) ?? or) / EMU
    const [l, t, r, b] = [inset('lIns', 91440), inset('tIns', 45720), inset('rIns', 91440), inset('bIns', 45720)]
    let blocks = this.m.story(content, part)
    if (color && color !== '#000000') blocks = blocks.map((q) => tinted(q, color))
    let [x, y, w, h] = [box.x + l, box.y + t, box.w - l - r, box.h - t - b]
    s.save()
    if (a.vert && a.vert !== 'horz') {
      s.turn(a.vert === 'vert270' ? -90 : 90, x + w / 2, y + h / 2)
      ;[x, y, w, h] = [x + (w - h) / 2, y + (h - w) / 2, h, w]
    }
    const items = this.stack(blocks, Math.max(5, w), true)
    const used = this.height(items)
    this.drawItems(items, s, x, a.anchor === 'ctr' ? y + Math.max(0, (h - used) / 2) : a.anchor === 'b' ? y + Math.max(0, h - used) : y)
    s.restore()
  }
  private object(s: Sheet, el: El, part: string, vml: boolean, box: Box) {
    if (vml) return this.vml(s, el, part, box)
    const data = kid(kid(el, 'graphic'), 'graphicData')
    if (data) graphic(s, data, this.env(part), box)
  }

  /** Draws what is anchored to a paragraph. In the main text, other text keeps clear of it. */
  private floats(p: P, s: Sheet, at: Place, main: boolean) {
    for (const f of p.floats) {
      if (f.kind === 'frame') {
        this.frame(f, s, at, main)
        continue
      }
      const o = f.kind === 'vml' ? this.vmlPlace(f.el, at) : this.anchor(f.el, at)
      if (!o) continue
      const draw = () => this.object(s, f.el, f.part, f.kind === 'vml', o.box)
      if (o.behind || !main) draw()
      else this.front.push(draw)
      if (main && o.wall) this.walls.push(o.wall)
    }
  }
  private anchor(el: El, at: Place): { box: Box; behind: boolean; wall: Box | null } | null {
    const ext = kid(el, 'extent')
    const [w, h] = [n(ext, 'cx') / EMU, n(ext, 'cy') / EMU]
    const g = this.g
    const along = (pos: El | null, size: number, vertical: boolean) => {
      const rel = pos?.attrs.relativeFrom ?? (vertical ? 'paragraph' : 'column')
      let [from, len] = vertical ? [at.y, 0] : [at.x, at.w]
      if (rel === 'page') [from, len] = [0, vertical ? g.h : g.w]
      else if (rel === 'margin') [from, len] = vertical ? [this.top || Math.abs(g.top), (this.bottom || g.h - Math.abs(g.bottom)) - (this.top || Math.abs(g.top))] : [g.left, g.w - g.left - g.right]
      else if (rel === 'leftMargin' || rel === 'insideMargin') [from, len] = [0, g.left]
      else if (rel === 'rightMargin' || rel === 'outsideMargin') [from, len] = [g.w - g.right, g.right]
      else if (rel === 'topMargin') [from, len] = [0, Math.abs(g.top)]
      else if (rel === 'bottomMargin') [from, len] = [g.h - Math.abs(g.bottom), Math.abs(g.bottom)]
      const align = textOf(kid(pos, 'align')).trim()
      if (align) return from + (align === 'center' ? (len - size) / 2 : /right|bottom|outside/.test(align) ? len - size : 0)
      const pct = kids(pos).find((k) => /^pctPos/.test(k.name))
      if (pct) return from + (len * (num(textOf(pct)) ?? 0)) / 100000
      return from + (num(textOf(kid(pos, 'posOffset'))) ?? 0) / EMU
    }
    const simple = /^(1|true)$/.test(el.attrs.simplePos ?? '') ? kid(el, 'simplePos') : null
    const x = simple ? n(simple, 'x') / EMU : along(kid(el, 'positionH'), w, false)
    let y = simple ? n(simple, 'y') / EMU : along(kid(el, 'positionV'), h, true)
    // An object may not hang over the lower edge of the page.
    if (y + h > g.h && h < g.h && !/^(1|true)$/.test(el.attrs.behindDoc ?? '')) y = g.h - h
    const wrap = kids(el).find((k) => /^wrap/.test(k.name))?.name ?? 'wrapNone'
    const d = (k: string) => n(el, k) / EMU
    const wall = wrap === 'wrapNone' ? null : wrap === 'wrapTopAndBottom' ? { x: 0, y: y - d('distT'), w: g.w, h: h + d('distT') + d('distB') } : { x: x - d('distL'), y: y - d('distT'), w: w + d('distL') + d('distR'), h: h + d('distT') + d('distB') }
    return { box: { x, y, w, h }, behind: /^(1|true)$/.test(el.attrs.behindDoc ?? ''), wall }
  }
  private vmlPlace(el: El, at: Place) {
    const st = css(el)
    const { w, h } = vmlSize(el)
    const g = this.g
    const rel = (v: boolean) => st[v ? 'mso-position-vertical-relative' : 'mso-position-horizontal-relative'] ?? (v ? 'text' : 'text')
    const along = (v: boolean, size: number) => {
      const r = rel(v)
      const [from, len] = r === 'page' ? [0, v ? g.h : g.w] : r === 'margin' ? (v ? [this.top || Math.abs(g.top), (this.bottom || g.h) - (this.top || 0)] : [g.left, g.w - g.left - g.right]) : v ? [at.y, 0] : [at.x, at.w]
      const align = st[v ? 'mso-position-vertical' : 'mso-position-horizontal']
      if (align && align !== 'absolute') return from + (align === 'center' ? (len - size) / 2 : /right|bottom/.test(align) ? len - size : 0)
      return from + length(st[v ? 'margin-top' : 'margin-left'] ?? st[v ? 'top' : 'left'])
    }
    if (el.name === 'line') {
      const [a, b] = [pair(el.attrs.from), pair(el.attrs.to)]
      const [ox, oy] = [rel(false) === 'page' ? 0 : at.x, rel(true) === 'page' ? 0 : at.y]
      return { box: { x: a[0] + ox, y: a[1] + oy, w: b[0] - a[0], h: b[1] - a[1] }, behind: false, wall: null }
    }
    const box = { x: along(false, w), y: along(true, h), w, h }
    const wrap = kid(el, 'wrap')?.attrs.type
    return { box, behind: (num(st['z-index']) ?? 0) < 0, wall: wrap === 'square' || wrap === 'tight' || wrap === 'through' ? { ...box, x: box.x - 6, w: w + 12 } : wrap === 'topAndBottom' ? { ...box, x: 0, w: g.w } : null }
  }
  /** Pictures and boxes the way older versions of Word wrote them. */
  private vml(s: Sheet, el: El, part: string, box: Box) {
    const { x, y, w, h } = box
    const st = css(el)
    if (st.visibility === 'hidden') return
    const no = (v: string | undefined) => /^(f|false|0)$/.test(v ?? '')
    if (/^(t|true|1)$/.test(el.attrs.hr ?? '')) {
      const wide = w > 9e3 ? ruleWidth : w
      const c = named(el.attrs.fillcolor) ?? '#a0a0a0'
      s.rect(x, y, wide * ((num(el.attrs.hrpct) ?? 1000) > 0 ? Math.min(1, (num(el.attrs.hrpct) ?? 1000) / 1000) : 1), Math.max(0.75, h), c)
      return
    }
    s.save()
    const spin = num(st.rotation?.replace(/fd$/, ''))
    if (spin) s.turn(st.rotation.endsWith('fd') ? spin / 65536 : spin, x + w / 2, y + h / 2)
    if (el.name === 'group') {
      const [cx, cy] = coords(el.attrs.coordsize, 1000)
      const [ox, oy] = coords(el.attrs.coordorigin, 0)
      for (const k of kids(el)) {
        if (!/^(shape|rect|group|oval|line|roundrect)$/.test(k.name)) continue
        const q = css(k)
        const v = (name: string) => num(q[name]?.replace(/[a-z]+$/, '')) ?? 0
        const [a, b] = k.name === 'line' ? [k.attrs.from, k.attrs.to].map((c) => coords(c, 0)) : [[v('left'), v('top')], [v('left') + v('width'), v('top') + v('height')]]
        this.vml(s, k, part, { x: x + ((a[0] - ox) / cx) * w, y: y + ((a[1] - oy) / cy) * h, w: ((b[0] - a[0]) / cx) * w, h: ((b[1] - a[1]) / cy) * h })
      }
      s.restore()
      return
    }
    const img = kid(el, 'imagedata')
    const line0 = el.name === 'line'
    const typed = img || /_x0000_t75/.test(el.attrs.type ?? '')
    const word = kid(el, 'textpath')?.attrs.string
    const fill = kid(el, 'fill')
    const alpha = num(fill?.attrs.opacity?.replace(/f$/, ''))
    if (word) this.watermark(s, el, word, box, named(el.attrs.fillcolor) ?? '#c0c0c0', alpha === undefined ? 1 : alpha > 1 ? alpha / 65536 : alpha)
    else {
      const round = el.name === 'oval'
      const path = round ? ellipse(x, y, w, h) : rectPath(x, y, w, h)
      if (!typed && !line0 && !no(el.attrs.filled) && !no(fill?.attrs.on)) s.fill(path, named(el.attrs.fillcolor) ?? '#ffffff')
      if (img) {
        const rel = this.ctx.opc.rels(part).get(img.attrs['r:id'] ?? img.attrs.relid ?? '')
        const pic = rel && !rel.external ? this.ctx.picture(rel.target) : null
        if (pic) s.image(pic, x, y, w, h)
        else missing(s, this.ctx, box)
      }
      const stroke = typed ? /^(t|true|1)$/.test(el.attrs.stroked ?? '') : !no(el.attrs.stroked)
      if (stroke) {
        const pen = { color: named(el.attrs.strokecolor) ?? '#000000', width: length(el.attrs.strokeweight) || 0.75, dash: /dash|dot/i.test(kid(el, 'stroke')?.attrs.dashstyle ?? '') ? [3, 2] : undefined }
        if (line0) s.line(x, y, x + w, y + h, pen)
        else s.stroke(path, pen)
      }
      const tb = kid(el, 'textbox')
      const content = kid(tb, 'txbxContent')
      if (content) {
        const ins = (tb!.attrs.inset ?? '').split(',').map((v) => (v.trim() ? length(v) * EMU : NaN))
        const q = (i: number, or: number) => String(Number.isFinite(ins[i]) ? ins[i] : or)
        this.words(s, content, part, { name: 'bodyPr', attrs: { lIns: q(0, 91440), tIns: q(1, 45720), rIns: q(2, 91440), bIns: q(3, 45720), anchor: st['v-text-anchor'] === 'middle' ? 'ctr' : st['v-text-anchor'] === 'bottom' ? 'b' : 't' }, kids: [] }, box)
      }
    }
    s.restore()
  }
  private watermark(s: Sheet, el: El, text: string, b: Box, color: string, alpha: number) {
    const st = css(kid(el, 'textpath')!)
    const font = (st['font-family'] ?? '').replace(/["']/g, '') || '맑은 고딕'
    const style = { latin: font, asian: font, size: 100, bold: /bold/.test(st['font-weight'] ?? ''), italic: false, color, raise: 0, spacing: 0, scale: 100 }
    const para = { align: 'left' as const, left: 0, right: 0, first: 0, line: { rule: 'auto' as const, value: 1 }, tabs: [], defaultTab: 36, cutWords: false }
    const l = new Breaker([{ type: 'text', text, style }], para, this.ctx.fonts, style).next(0, 1e6)
    if (!l?.width) return
    s.save()
    s.alpha(alpha)
    s.transform(b.w / l.width, 0, 0, b.h / 100, b.x, b.y)
    drawLine(s, l, para, 0, 88 - l.ascent)
    s.restore()
  }
  /** A paragraph with a frame, such as a large first letter. */
  private frame(f: Float, s: Sheet, at: Place, main: boolean) {
    const a = f.el.attrs
    const tw = (k: string) => (num(a[k]) ?? 0) / TW
    const w = tw('w') || Math.min(at.w, this.extent(f.blocks!)[1] + 1)
    const items = this.stack(f.blocks!, w, true)
    const h = a.hRule === 'exact' && a.h ? tw('h') : Math.max(this.height(items), tw('h'))
    const g = this.g
    const [hx, hw] = a.hAnchor === 'page' ? [0, g.w] : a.hAnchor === 'margin' ? [g.left, g.w - g.left - g.right] : [at.x, at.w]
    const drop = a.dropCap === 'drop' || a.dropCap === 'margin'
    let x = a.xAlign ? hx + (a.xAlign === 'center' ? (hw - w) / 2 : /right|outside/.test(a.xAlign) ? hw - w : 0) : hx + tw('x')
    if (a.dropCap === 'margin') x -= w
    const vert = a.vAnchor ?? (a.y ? 'text' : 'margin')
    const vy = vert === 'page' ? 0 : vert === 'margin' ? this.top : at.y
    const y = drop ? at.y : a.yAlign ? (vert === 'page' ? g.h - h : this.bottom - h) * (a.yAlign === 'bottom' ? 1 : a.yAlign === 'center' ? 0.5 : 0) + (a.yAlign === 'top' ? vy : 0) : vy + tw('y')
    this.drawItems(items, s, x, y)
    if (main && (a.wrap === 'notBeside' || a.wrap === 'topAndBottom')) this.walls.push({ x: 0, y: y - tw('vSpace'), w: g.w, h: h + tw('vSpace') * 2 })
    else if (main && a.wrap !== 'none') this.walls.push({ x: x - tw('hSpace'), y: y - tw('vSpace'), w: w + tw('hSpace') * 2, h: h + tw('vSpace') * 2 })
  }
}

/** Width of the text a horizontal rule goes across. */
let ruleWidth = 450
const clipWidth = (s: Sheet, w: number) => {
  ruleWidth = w
  return s
}
const isGhost = (b: Block) => (b as P & { ghost?: boolean }).ghost === true
const allCodes = (el: El): string => el.kids.map((k) => (typeof k === 'string' ? '' : k.name === 'instrText' ? textOf(k) : k.name === 'fldSimple' ? `${k.attrs.instr} ` : allCodes(k))).join('')
/** Text of a shape whose style names a colour, where the text itself names none. */
function tinted(b: Block, color: string): Block {
  if (b.t === 't') return b
  return { ...b, pieces: b.pieces.map((q) => ('style' in q && q.style.color === '#000000' ? { ...q, style: { ...q.style, color } } : q)) }
}
const css = (el: El): Record<string, string> => Object.fromEntries((el.attrs.style ?? '').split(';').map((s) => s.split(':').map((q) => q.trim())).filter((q) => q.length > 1).map(([k, ...v]) => [k.toLowerCase(), v.join(':')]))
function length(v: string | undefined): number {
  const m = /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|pc|emu)?/.exec(v ?? '')
  if (!m) return 0
  return Number(m[1]) * ({ pt: 1, in: 72, cm: 28.3465, mm: 2.83465, px: 0.75, pc: 12, emu: 1 / EMU }[m[2] ?? 'px'] ?? 1)
}
const pair = (v: string | undefined) => (v ?? '0,0').split(',').map((q) => length(q)) as [number, number]
const coords = (v: string | undefined, or: number) => {
  const [a, b] = (v ?? '').split(',').map((q) => num(q.trim()) ?? or)
  return [a ?? or, b ?? or]
}
const vmlSize = (el: El) => {
  const s = css(el)
  return { w: length(s.width), h: length(s.height) }
}
const ellipse = (x: number, y: number, w: number, h: number) => {
  const [a, b, k] = [w / 2, h / 2, 0.5523]
  const [cx, cy] = [x + a, y + b]
  return [['M', x, cy], ['C', x, cy - b * k, cx - a * k, y, cx, y], ['C', cx + a * k, y, x + w, cy - b * k, x + w, cy], ['C', x + w, cy + b * k, cx + a * k, y + h, cx, y + h], ['C', cx - a * k, y + h, x, cy + b * k, x, cy], ['Z']] as Parameters<Sheet['fill']>[0]
}
export function line(s: Sheet, x1: number, y1: number, x2: number, y2: number, e: Edge) {
  if (!e.double) return s.line(x1, y1, x2, y2, { color: e.color, width: e.width, dash: e.dash?.map((d) => d * Math.max(0.75, e.width)) })
  const d = Math.max(0.6, e.width)
  const [dx, dy] = x1 === x2 ? [d, 0] : [0, d]
  s.line(x1 - dx, y1 - dy, x2 - dx, y2 - dy, { color: e.color, width: e.width / 2 })
  s.line(x1 + dx, y1 + dy, x2 + dx, y2 + dy, { color: e.color, width: e.width / 2 })
}

interface LaidCell {
  cell: Cell
  x: number
  w: number
  rows: number
  items: Item[]
  /** Needed height with the margins. */
  need: number
  pad: [number, number, number, number]
  turned: number
}
/** Whether at least two lines of a cell stand before a break, and two after it. */
function fits(c: LaidCell, space: number, tall: boolean) {
  let [h, k] = [c.pad[1] + c.pad[3], 0]
  while (k < c.items.length && h + c.items[k].h <= space) h += c.items[k++].h
  return k === c.items.length || (tall ? k >= 1 : k >= 2 && c.items.length - k >= 2)
}

class TableLayout {
  readonly cols: number[]
  readonly rows: { h: number; cells: LaidCell[] }[]
  readonly x: number

  constructor(t: T, width: number, w: WordLayout, modern: boolean) {
    this.cols = columns(t, width, w)
    const xs = [0]
    for (const c of this.cols) xs.push(xs[xs.length - 1] + c)
    const total = xs[xs.length - 1]
    const pad = t.rows[0]?.cells[0]?.margins[0] ?? 0
    this.x = t.align === 'center' ? (width - total) / 2 : t.align === 'right' || t.align === 'end' ? width - total : t.indent - (modern ? 0 : pad)
    this.rows = t.rows.map((r, i) => ({
      h: 0,
      cells: r.cells.filter((c) => c.merge !== 'continue' || !above(t.rows, i, c)).map((c): LaidCell => {
        let rows = 1
        if (c.merge) while (i + rows < t.rows.length && t.rows[i + rows].cells.some((o) => o.c === c.c && o.merge === 'continue')) rows++
        const cw = xs[Math.min(xs.length - 1, c.c + c.span)] - xs[c.c]
        const m = c.margins
        const turned = /^(btLr|tbRl|tbRlV|tbLrV)$/.test(c.dir) ? (c.dir === 'btLr' ? -90 : 90) : 0
        const inner = turned ? Math.max(10, (r.height || Math.min(200, w.extent(c.blocks)[1] + 4)) - m[1] - m[3]) : Math.max(4, cw - m[0] - m[2])
        const items = w.cellItems(c.blocks, inner)
        const h = items.reduce((q, it) => q + it.h, 0)
        return { cell: c, x: xs[c.c], w: cw, rows, items, need: (turned ? inner : h) + m[1] + m[3], pad: m, turned }
      }),
    }))
    this.rows.forEach((r, i) => {
      const src = t.rows[i]
      const need = Math.max(0, ...r.cells.filter((c) => c.rows === 1).map((c) => c.need), ...(r.cells.some((c) => c.rows === 1) ? [] : [src.height || 12]))
      r.h = src.exact && src.height ? src.height : Math.max(src.height, need)
    })
    this.rows.forEach((r, i) => {
      for (const c of r.cells) {
        if (c.rows < 2) continue
        const span = this.rows.slice(i, i + c.rows)
        const have = span.reduce((q, s) => q + s.h, 0)
        if (c.need > have) span[span.length - 1].h += c.need - have
      }
    })
  }
  paint(s: Sheet, c: LaidCell, x: number, y: number, h: number) {
    if (c.cell.shade) s.rect(x + c.x, y, c.w, h, c.cell.shade)
    this.borders(s, c.cell.borders, x + c.x, y, c.w, h)
  }
  private borders(s: Sheet, b: Edges, x: number, y: number, w: number, h: number) {
    if (b.top) line(s, x, y, x + w, y, b.top)
    if (b.bottom) line(s, x, y + h, x + w, y + h, b.bottom)
    if (b.left) line(s, x, y, x, y + h, b.left)
    if (b.right) line(s, x + w, y, x + w, y + h, b.right)
  }
  fill(s: Sheet, c: LaidCell, items: Item[], x: number, y: number, h: number) {
    if (!items.length) return
    const used = items.reduce((q, i) => q + i.h, 0)
    const [l, t, , b] = c.pad
    if (c.turned) {
      s.save()
      const [cx, cy] = [x + c.x + c.w / 2, y + h / 2]
      s.turn(c.turned, cx, cy)
      const inner = h - t - b
      let at = cy - (c.cell.align === 'center' ? used / 2 : c.w / 2 - l)
      for (const i of items) {
        i.draw(s, cx - inner / 2, at)
        at += i.h
      }
      s.restore()
      return
    }
    const free = Math.max(0, h - t - b - used)
    let at = y + t + (c.cell.align === 'center' ? free / 2 : c.cell.align === 'bottom' ? free : 0)
    for (const i of items) {
      i.draw(s, x + c.x + l, at)
      at += i.h
    }
  }
  /** Draws a row as a whole; cells over several rows are drawn with their first. */
  drawRow(_: WordLayout, s: Sheet, i: number, x: number, y: number) {
    for (const c of this.rows[i].cells) {
      const h = this.rows.slice(i, i + c.rows).reduce((q, r) => q + r.h, 0)
      this.paint(s, c, x, y, h)
      this.fill(s, c, c.items, x, y, h)
    }
  }
}
const above = (rows: Row[], i: number, c: Cell) => {
  for (let k = i - 1; k >= 0; k--) {
    const o = rows[k].cells.find((q) => q.c === c.c)
    if (!o?.merge) return false
    if (o.merge === 'restart') return true
  }
  return false
}

/** Widths of the columns of a table. */
function columns(t: T, width: number, w: WordLayout): number[] {
  const count = t.cols.length
  let cols = [...t.cols]
  const sum = () => cols.reduce((q, c) => q + c, 0)
  const wish = t.width.type === 'pct' && t.width.value ? (t.width.value / 5000) * width : t.width.type === 'dxa' && t.width.value ? t.width.value / TW : null
  // Widths of the cells say more than those of the grid, when they fill it.
  const own: (number | null)[] = Array(count).fill(null)
  for (const r of t.rows) for (const c of r.cells) if (c.span === 1 && c.width) own[c.c] = Math.max(own[c.c] ?? 0, c.width)
  const full = own.every((v) => v)
  if (full && (t.fixed || !sum() || Math.abs(sum() - own.reduce<number>((q, v) => q + v!, 0)) > sum() * 0.02)) cols = own as number[]
  const min: number[] = Array(count).fill(0)
  const max: number[] = Array(count).fill(0)
  if (!t.fixed)
    for (const r of t.rows.slice(0, 400)) for (const c of r.cells) {
      if (c.span !== 1 || c.dir.length > 4) continue
      const [a, b] = w.extent(c.blocks)
      const pad = c.margins[0] + c.margins[2]
      min[c.c] = Math.max(min[c.c], (c.fixed ? b : a) + pad)
      max[c.c] = Math.max(max[c.c], b + pad + 0.5)
    }
  if (!sum() || (!t.fixed && !wish && !full && t.width.type === 'auto' && cols.some((c) => c < 2))) {
    const [a, b] = [min.reduce((q, v) => q + v, 0), max.reduce((q, v) => q + v, 0)]
    const goal = wish ?? Math.min(b, width)
    if (!b) return cols.map(() => goal / count || width / count)
    if (b <= goal) return max.map((v) => v + (wish ? ((goal - b) * v) / b : 0))
    if (a >= goal) return min.map((v) => (v * goal) / a)
    return min.map((v, i) => v + ((max[i] - v) * (goal - a)) / (b - a))
  }
  if (wish && Math.abs(sum() - wish) > 0.5) {
    const k = wish / sum()
    cols = cols.map((c) => c * k)
  }
  if (!t.fixed) {
    // A column is never narrower than its longest word, if the others can spare the room.
    const lack = cols.reduce((q, c, i) => q + Math.max(0, min[i] - c), 0)
    const spare = cols.reduce((q, c, i) => q + Math.max(0, c - min[i]), 0)
    if (lack > 0.1 && spare > 0) {
      const k = Math.min(1, lack / spare)
      const give = Math.min(1, spare / lack)
      cols = cols.map((c, i) => (c < min[i] ? c + (min[i] - c) * give : c - (c - min[i]) * k))
    }
  }
  return cols
}
