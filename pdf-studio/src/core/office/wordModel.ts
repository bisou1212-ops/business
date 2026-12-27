import { math, numeral, symbol } from './body'
import { formatValue } from './numfmt'
import type { Inline, Para, Style, Tab } from './text'
import { color as drawColor, type Ctx, fontName, mix, named } from './theme'
import { type El, flag, kid, kids, n, num, textOf } from './xml'

export const TW = 20
export interface Edge {
  color: string
  width: number
  dash?: number[]
  double?: boolean
  space: number
}
export type Edges = Partial<Record<'top' | 'left' | 'bottom' | 'right' | 'insideH' | 'insideV' | 'between', Edge | null>>
/** Something that stands at a place of its own, anchored to a paragraph. */
export interface Float {
  el: El
  part: string
  kind: 'drawing' | 'vml' | 'frame'
  blocks?: Block[]
}
export type Piece = Inline | { type: 'field'; kind: string; style: Style } | { type: 'object'; el: El; part: string; vml: boolean; style: Style }
export interface P {
  t: 'p'
  pieces: Piece[]
  floats: Float[]
  para: Para
  base: Style
  before: number
  after: number
  contextual: boolean
  style: string
  keepNext: boolean
  keepLines: boolean
  widow: boolean
  breakBefore: boolean
  shade: string | null
  borders: Edges | null
  /** Tells apart borders that must not be joined with those of the next paragraph. */
  borderKey: string
  snap: boolean
  /** Space before and after as web pages have it, and whether it is an item of a list. */
  auto: [boolean, boolean]
  item: boolean
}
export interface Cell {
  c: number
  span: number
  merge: 'restart' | 'continue' | null
  blocks: Block[]
  margins: [number, number, number, number]
  shade: string | null
  borders: Edges
  align: string
  dir: string
  width: number | null
  fixed: boolean
}
export interface Row {
  cells: Cell[]
  height: number
  exact: boolean
  header: boolean
  whole: boolean
  skip: number
}
export interface T {
  t: 't'
  cols: number[]
  rows: Row[]
  align: string
  indent: number
  width: { type: string; value: number }
  fixed: boolean
  gap: number
}
export type Block = P | T
export interface Section {
  blocks: Block[]
  pr: El | null
}

type Props = Map<string, El>
const MERGE = /^(rFonts|ind|spacing|lang)$/
function lay(base: Props, el: El | null | undefined): Props {
  if (!el?.kids.length) return base
  const out = new Map(base)
  for (const k of kids(el)) {
    const old = out.get(k.name)
    if (old && MERGE.test(k.name)) {
      const attrs = { ...old.attrs }
      for (const [key, v] of Object.entries(k.attrs)) {
        attrs[key] = v
        // A plain name takes the place of one from the theme, and the other way round.
        if (k.name === 'rFonts') delete attrs[key.endsWith('Theme') ? key.slice(0, -5) : `${key}Theme`]
        if (key === 'hanging') delete attrs.firstLine
        if (key === 'firstLine') delete attrs.hanging
        if (key === 'firstLine' || key === 'hanging') for (const x of ['firstLineChars', 'hangingChars']) if (!(x in k.attrs)) delete attrs[x]
        if (key === 'left' || key === 'start') delete attrs.leftChars
      }
      out.set(k.name, { ...k, attrs })
    } else if (old && k.name === 'tabs') out.set(k.name, { ...k, kids: [...old.kids, ...k.kids] })
    else out.set(k.name, k)
  }
  return out
}
const on = (p: Props, name: string) => {
  const k = p.get(name)
  return k ? !/^(0|false|off)$/.test(k.attrs.val ?? '') : false
}

interface Chain {
  pPr: El[]
  rPr: El[]
  tblPr: El[]
  tcPr: El[]
  trPr: El[]
  cond: Map<string, El[]>
}
interface Level {
  el: El
}
interface Note {
  number: string
  blocks: Block[]
}

const EDGE: Record<string, number[] | undefined> = { dashed: [4, 3], dashSmallGap: [4, 1.5], dotted: [1, 1.5], dotDash: [4, 2, 1, 2], dotDotDash: [4, 2, 1, 2, 1, 2] }

/** Reads a Word file into paragraphs and tables with everything resolved that styles and lists say. */
export class WordModel {
  private styles = new Map<string, El>()
  private chains = new Map<string, Chain>()
  private defaults: { pPr: El | null; rPr: El | null }
  private normal: Record<string, string> = {}
  private nums = new Map<string, { id: string; levels: (Level | null)[]; starts: (number | undefined)[] }>()
  private counters = new Map<string, number[]>()
  private started = new Set<string>()
  readonly settings: El | null
  readonly main: string
  readonly modern: boolean
  readonly defaultTab: number
  readonly notes = new Map<string, Note>()
  /** Fields whose value is known only once everything is set. */
  needsTotal = false
  private fields: { code: string; phase: 'code' | 'result'; hide: boolean; form?: El | null; url?: string }[] = []
  private links = new Map<El, Block[]>()
  private noteCount = { footnote: 0, endnote: 0 }
  private noteMark = ''

  constructor(readonly ctx: Ctx, private fileName: string, private now: Date) {
    const { opc } = ctx
    this.main = opc.main
    const styles = opc.xml(opc.part(this.main, 'styles'))
    for (const s of kids(styles, 'style')) {
      this.styles.set(s.attrs.styleId, s)
      if (/^(1|true)$/.test(s.attrs.default ?? '')) this.normal[s.attrs.type ?? 'paragraph'] = s.attrs.styleId
    }
    const dd = kid(styles, 'docDefaults')
    this.defaults = { pPr: kid(kid(dd, 'pPrDefault'), 'pPr'), rPr: kid(kid(dd, 'rPrDefault'), 'rPr') }
    this.settings = opc.xml(opc.part(this.main, 'settings'))
    const mode = kids(kid(this.settings, 'compat'), 'compatSetting').find((c) => c.attrs.name === 'compatibilityMode')
    this.modern = (num(mode?.attrs.val) ?? 12) >= 15
    this.defaultTab = n(kid(this.settings, 'defaultTabStop'), 'val', 720) / TW || 36
    const file = opc.xml(opc.part(this.main, 'numbering'))
    const abstract = new Map(kids(file, 'abstractNum').map((a) => [a.attrs.abstractNumId, a]))
    for (const a of kids(file, 'num')) {
      let base = abstract.get(kid(a, 'abstractNumId')?.attrs.val ?? '')
      const link = kid(base, 'numStyleLink')?.attrs.val
      if (link) base = [...abstract.values()].find((x) => kid(x, 'styleLink')?.attrs.val === link) ?? base
      const levels: (Level | null)[] = Array(9).fill(null)
      for (const l of kids(base, 'lvl')) levels[n(l, 'ilvl')] = { el: l }
      const starts: (number | undefined)[] = []
      for (const o of kids(a, 'lvlOverride')) {
        const i = n(o, 'ilvl')
        starts[i] = num(kid(o, 'startOverride')?.attrs.val)
        const own = kid(o, 'lvl')
        if (own) levels[i] = { el: own }
      }
      this.nums.set(a.attrs.numId, { id: base?.attrs.abstractNumId ?? a.attrs.numId, levels, starts })
    }
  }

  private chain(id: string | undefined): Chain {
    const key = id ?? ''
    let c = this.chains.get(key)
    if (c) return c
    c = { pPr: [], rPr: [], tblPr: [], tcPr: [], trPr: [], cond: new Map() }
    this.chains.set(key, c)
    const list: El[] = []
    for (let s = this.styles.get(key); s && !list.includes(s) && list.length < 20; s = this.styles.get(kid(s, 'basedOn')?.attrs.val ?? '')) list.unshift(s)
    for (const s of list) {
      for (const k of ['pPr', 'rPr', 'tblPr', 'tcPr', 'trPr'] as const) {
        const el = kid(s, k)
        if (el) c[k].push(el)
      }
      for (const t of kids(s, 'tblStylePr')) c.cond.set(t.attrs.type, [...(c.cond.get(t.attrs.type) ?? []), t])
    }
    return c
  }

  color(el: El | null | undefined, val = 'val', theme = 'themeColor'): string | null {
    if (!el) return null
    const t = el.attrs[theme]
    if (t && t !== 'none') {
      const key = { text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2', dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink' }[t] ?? t
      const base = this.ctx.theme.colors[key]
      if (base) {
        const prefix = theme === 'themeColor' ? 'theme' : theme
        const [tint, shade] = [el.attrs[`${prefix}Tint`], el.attrs[`${prefix}Shade`]]
        if (tint) return mix('#ffffff', base, parseInt(tint, 16) / 255)
        if (shade) return mix('#000000', base, parseInt(shade, 16) / 255)
        return base
      }
    }
    return named(el.attrs[val]) ?? null
  }
  shade(el: El | null | undefined): string | null {
    if (!el) return null
    const fill = this.color(el, 'fill', 'themeFill')
    const v = el.attrs.val ?? 'clear'
    if (v === 'clear' || v === 'nil') return fill
    const ink = this.color(el) ?? '#000000'
    if (v === 'solid') return ink
    const pct = num(/^pct(\d+)$/.exec(v)?.[1])
    return mix(fill ?? '#ffffff', ink, pct === undefined ? 0.3 : pct / 100)
  }
  private style(p: Props, extra?: { url?: string }): Style {
    const { theme } = this.ctx
    const f = p.get('rFonts')?.attrs ?? {}
    const themed = (v: string | undefined, asian: boolean) => {
      if (!v) return undefined
      const t = v.startsWith('major') ? theme.major : theme.minor
      return asian ? t.asian : /EastAsia/.test(v) ? t.asian : t.latin
    }
    const latin = themed(f.asciiTheme, false) ?? f.ascii ?? themed(f.hAnsiTheme, false) ?? f.hAnsi ?? 'Times New Roman'
    const asian = themed(f.eastAsiaTheme, true) ?? f.eastAsia ?? '바탕'
    const size = n(p.get('sz') ?? null, 'val', 20) / 2 || 10
    const u = p.get('u')?.attrs.val
    const va = p.get('vertAlign')?.attrs.val
    const small = va === 'superscript' || va === 'subscript'
    return {
      latin: fontName(theme, latin, false)!, asian: fontName(theme, asian, true)!, size: small ? size * 0.65 : size,
      bold: on(p, 'b'), italic: on(p, 'i'), color: this.color(p.get('color')) ?? '#000000',
      underline: u && u !== 'none' ? (u === 'double' || u === 'wavyDouble' ? 'double' : /thick|heavy/i.test(u) ? 'thick' : 'single') : undefined,
      strike: on(p, 'strike') || on(p, 'dstrike'), highlight: named(p.get('highlight')?.attrs.val) ?? this.shade(p.get('shd')) ?? undefined,
      caps: on(p, 'caps') ? 'all' : on(p, 'smallCaps') ? 'small' : undefined,
      raise: va === 'superscript' ? size * 0.35 : va === 'subscript' ? -size * 0.14 : n(p.get('position') ?? null, 'val') / 2,
      spacing: n(p.get('spacing') ?? null, 'val') / TW, scale: n(p.get('w') ?? null, 'val', 100) || 100, url: extra?.url,
    }
  }
  edge(el: El | null | undefined): Edge | null | undefined {
    if (!el) return undefined
    const v = el.attrs.val ?? 'single'
    if (v === 'nil' || v === 'none') return null
    const w = n(el, 'sz', 4) / 8
    return { color: this.color(el, 'color') ?? '#000000', width: Math.max(0.25, Math.min(w, 12)), dash: EDGE[v], double: /double|triple|thinThick|thickThin/i.test(v), space: n(el, 'space') }
  }
  private edges(el: El | null | undefined): Edges {
    const out: Edges = {}
    for (const k of kids(el)) {
      const e = this.edge(k)
      const name = k.name === 'start' ? 'left' : k.name === 'end' ? 'right' : k.name
      if (e !== undefined && /^(top|left|bottom|right|insideH|insideV|between)$/.test(name)) out[name as keyof Edges] = e
    }
    return out
  }

  /** Paragraphs and tables of the document, by section. */
  sections(): Section[] {
    const body = kid(this.ctx.opc.xml(this.main), 'body')
    const out: Section[] = []
    let blocks: Block[] = []
    for (const el of this.flat(body)) {
      if (el.name === 'p') {
        blocks.push(...this.paragraph(el, this.main))
        const pr = kid(kid(el, 'pPr'), 'sectPr')
        if (pr) {
          out.push({ blocks, pr })
          blocks = []
        }
      } else if (el.name === 'tbl') blocks.push(this.table(el, this.main))
    }
    out.push({ blocks, pr: kid(body, 'sectPr') })
    return out
  }
  /** Content of a header, a note or a text box. */
  story(el: El, part: string): Block[] {
    let b = this.links.get(el)
    if (!b) {
      const open = this.fields
      this.fields = []
      b = this.flat(el).flatMap((k): Block[] => (k.name === 'p' ? this.paragraph(k, part) : k.name === 'tbl' ? [this.table(k, part)] : []))
      this.fields = open
      this.links.set(el, b)
    }
    return b
  }
  /** Children without the wrappers around them. */
  private flat(el: El | null): El[] {
    return kids(el).flatMap((k) => (k.name === 'sdt' ? this.flat(kid(k, 'sdtContent')) : /^(ins|moveTo|customXml|smartTag)$/.test(k.name) ? this.flat(k) : [k]))
  }

  private numbering(numId: string | undefined, lvl: number): { level: El; text: string } | null {
    const list = numId ? this.nums.get(numId) : undefined
    const level = list?.levels[lvl]?.el
    if (!list || !level) return null
    let c = this.counters.get(list.id)
    if (!c) this.counters.set(list.id, (c = []))
    const start = (i: number) => n(kid(list.levels[i]?.el, 'start'), 'val', kid(list.levels[i]?.el, 'start') ? 0 : 1)
    const key = `${numId}/${lvl}`
    if (list.starts[lvl] !== undefined && !this.started.has(key)) c[lvl] = list.starts[lvl]!
    else c[lvl] = c[lvl] === undefined ? start(lvl) : c[lvl] + 1
    this.started.add(key)
    for (let i = 0; i < lvl; i++) c[i] ??= start(i)
    // Deeper levels begin again.
    for (let i = lvl + 1; i < 9; i++) {
      const r = num(kid(list.levels[i]?.el, 'lvlRestart')?.attrs.val)
      if (r === undefined || (r > 0 && lvl < r)) delete c[i]
    }
    const kind = (i: number) => kid(list.levels[i]?.el, 'numFmt')?.attrs.val ?? 'decimal'
    const legal = flag(level, 'isLgl')
    const text = (kid(level, 'lvlText')?.attrs.val ?? '').replace(/%(\d)/g, (_, d: string) => numeral(c[+d - 1] ?? start(+d - 1), legal && +d - 1 < lvl ? 'decimal' : kind(+d - 1)))
    return { level, text: kind(lvl) === 'none' ? text.replace(/%\d/g, '') : text }
  }

  /** Paragraphs so far, and the last one with a frame: those that follow with the same one share it. */
  private count = 0
  private lastFrame: { key: string; blocks: Block[]; at: number } | null = null

  /** `under` are the properties a table's style gives to what is in it. */
  private paragraph(el: El, part: string, under: { pPr: El[]; rPr: El[] } = { pPr: [], rPr: [] }): P[] {
    this.count++
    const pPr = kid(el, 'pPr')
    if (kid(kid(pPr, 'rPr'), 'del') && !this.flat(el).some((k) => k.name === 'r')) return []
    const id = kid(pPr, 'pStyle')?.attrs.val ?? this.normal.paragraph
    const chain = this.chain(id)
    let props: Props = lay(new Map(), this.defaults.pPr)
    for (const e of under.pPr) props = lay(props, e)
    let styled: Props = props
    for (const e of chain.pPr) styled = lay(styled, e)
    const own = kid(pPr, 'numPr')
    const numPr = own ?? styled.get('numPr')
    let numId = kid(numPr, 'numId')?.attrs.val ?? kid(styled.get('numPr'), 'numId')?.attrs.val
    if (numId === '0') numId = undefined
    let lvl = num(kid(numPr, 'ilvl')?.attrs.val)
    if (lvl === undefined && numId) lvl = this.nums.get(numId)?.levels.findIndex((l) => kid(l?.el, 'pStyle')?.attrs.val === id)
    const mark = numPr && numId ? this.numbering(numId, Math.max(0, lvl ?? 0)) : null
    if (mark) {
      const at = kid(mark.level, 'pPr')
      if (own) props = lay(styled, at)
      else {
        props = lay(props, at)
        for (const e of chain.pPr) props = lay(props, e)
      }
    } else props = styled
    props = lay(props, pPr)

    let run: Props = lay(new Map(), this.defaults.rPr)
    for (const e of under.rPr) run = lay(run, e)
    for (const e of chain.rPr) run = lay(run, e)
    const base = this.style(lay(run, kid(pPr, 'rPr')))

    const ind = props.get('ind')?.attrs ?? {}
    const tw = (v: string | undefined) => (num(v) ?? 0) / TW
    const chars = (v: string | undefined) => (num(v) !== undefined && num(v) !== 0 ? (num(v)! / 100) * this.style(run).size : null)
    const left = chars(ind.leftChars ?? ind.startChars) !== null && ind.left === undefined && ind.start === undefined ? chars(ind.leftChars)! : tw(ind.left ?? ind.start)
    const first = ind.hanging !== undefined ? -tw(ind.hanging) : ind.hangingChars && num(ind.hangingChars) ? -chars(ind.hangingChars)! : ind.firstLineChars && num(ind.firstLineChars) ? chars(ind.firstLineChars)! : tw(ind.firstLine)
    const sp = props.get('spacing')?.attrs ?? {}
    const line = num(sp.line)
    const rule = sp.lineRule === 'exact' ? 'exact' as const : sp.lineRule === 'atLeast' ? 'atLeast' as const : 'auto' as const
    const jc = props.get('jc')?.attrs.val
    const tabs: Tab[] = []
    for (const t of kids(props.get('tabs'), 'tab')) {
      const pos = n(t, 'pos') / TW
      const old = tabs.findIndex((x) => Math.abs(x.pos - pos) < 0.5)
      if (old >= 0) tabs.splice(old, 1)
      const v = t.attrs.val
      if (v === 'clear' || v === 'bar') continue
      tabs.push({ pos, kind: v === 'center' ? 'center' : v === 'right' || v === 'end' ? 'right' : v === 'decimal' ? 'decimal' : 'left', leader: t.attrs.leader && t.attrs.leader !== 'none' ? t.attrs.leader : undefined })
    }
    tabs.sort((a, b) => a.pos - b.pos)
    const para: Para = {
      align: jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' ? 'both' : jc === 'distribute' ? 'distribute' : 'left',
      left, right: tw(ind.right ?? ind.end), first, line: { rule, value: line === undefined ? 1 : rule === 'auto' ? line / 240 : line / TW }, tabs, defaultTab: this.defaultTab,
      cutWords: props.has('wordWrap') && !on(props, 'wordWrap'),
    }
    const pieces: Piece[] = []
    const floats: Float[] = []
    if (mark) {
      const lr = lay(lay(run, kid(pPr, 'rPr')), kid(mark.level, 'rPr'))
      const st = { ...this.style(lr), underline: undefined, highlight: undefined }
      const font = lr.get('rFonts')?.attrs.ascii ?? ''
      const text = /symbol|wingdings|webdings/i.test(font) ? [...mark.text].map((c) => symbol(c, font)).join('') : [...mark.text].map((c) => (c >= '\uf000' && c <= '\uf0ff' ? symbol(c, 'Symbol') : c)).join('')
      const pic = kid(mark.level, 'lvlPicBulletId') && !text ? '•' : text
      if (pic) pieces.push({ type: 'text', text: pic, style: st })
      const suff = kid(mark.level, 'suff')?.attrs.val ?? 'tab'
      if (suff === 'tab' && pic) pieces.push({ type: 'tab', style: st })
      else if (suff === 'space') pieces.push({ type: 'text', text: ' ', style: st })
    }
    this.runs(el, part, run, pieces, floats)
    const auto = (v: string | undefined) => /^(1|true|on)$/.test(v ?? '')
    const edges = props.has('pBdr') ? this.edges(props.get('pBdr')) : null
    const p: P = {
      t: 'p', pieces, floats, para, base, style: id ?? '', contextual: on(props, 'contextualSpacing'), keepNext: on(props, 'keepNext'), keepLines: on(props, 'keepLines'), breakBefore: on(props, 'pageBreakBefore'),
      before: auto(sp.beforeAutospacing) ? 14 : sp.beforeLines && num(sp.beforeLines) ? (num(sp.beforeLines)! / 100) * 12 : tw(sp.before), after: auto(sp.afterAutospacing) ? 14 : sp.afterLines && num(sp.afterLines) ? (num(sp.afterLines)! / 100) * 12 : tw(sp.after),
      widow: !props.has('widowControl') || on(props, 'widowControl'), shade: this.shade(props.get('shd')), borders: edges && Object.values(edges).some(Boolean) ? edges : null,
      auto: [auto(sp.beforeAutospacing), auto(sp.afterAutospacing)], item: !!mark,
      borderKey: edges ? JSON.stringify([edges, left, para.right]) : '', snap: !props.has('snapToGrid') || on(props, 'snapToGrid'),
    }
    const frame = kid(pPr, 'framePr') ?? props.get('framePr')
    if (frame && (frame.attrs.w || frame.attrs.x || frame.attrs.y || frame.attrs.xAlign || frame.attrs.yAlign || frame.attrs.dropCap)) {
      // It stands beside the paragraph that follows.
      const holder: P = { ...p, pieces: [], before: 0, after: 0, shade: null, borders: null, borderKey: '', floats: [{ el: frame, part, kind: 'frame', blocks: [p] }] }
      const same = JSON.stringify(frame.attrs)
      const last = this.lastFrame
      if (last && last.key === same && last.at === this.count - 1 && !frame.attrs.dropCap) {
        last.blocks.push(p)
        this.lastFrame = { ...last, at: this.count }
        return []
      }
      this.lastFrame = { key: same, blocks: holder.floats[0].blocks!, at: this.count }
      return [Object.assign(holder, { ghost: true })]
    }
    return [p]
  }

  private runs(el: El, part: string, base: Props, out: Piece[], floats: Float[], url?: string) {
    for (const k of kids(el)) {
      switch (k.name) {
        case 'r': this.run(k, part, base, out, floats, url); break
        case 'hyperlink': {
          const rel = this.ctx.opc.rels(part).get(k.attrs['r:id'] ?? '')
          this.runs(k, part, base, out, floats, rel?.external ? rel.target : url)
          break
        }
        case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo': this.runs(k, part, base, out, floats, url); break
        case 'sdt': this.runs(kid(k, 'sdtContent') ?? k, part, base, out, floats, url); break
        case 'fldSimple': {
          const code = k.attrs.instr ?? ''
          const st = this.style(kids(k, 'r')[0] ? this.runProps(kids(k, 'r')[0], base) : base)
          if (!this.field(code, st, out)) this.runs(k, part, base, out, floats, url)
          break
        }
        case 'oMath': case 'oMathPara': {
          this.ctx.lost.add('equation')
          out.push({ type: 'text', text: kids(k, 'oMath').length ? kids(k, 'oMath').map(math).join(' ') : math(k), style: { ...this.style(base), latin: 'Cambria Math' } })
          break
        }
      }
    }
  }
  private runProps(r: El, base: Props): Props {
    const own = kid(r, 'rPr')
    const id = kid(own, 'rStyle')?.attrs.val
    let p = base
    if (id) for (const e of this.chain(id).rPr) p = lay(p, e)
    return lay(p, own)
  }
  /** Puts the value of a field that is worked out here; false when what the file holds will do. */
  private field(code: string, style: Style, out: Piece[]): boolean {
    const m = /^\s*(\w+)(.*)$/s.exec(code)
    const name = m?.[1].toUpperCase() ?? ''
    if (name === 'PAGE' || name === 'NUMPAGES' || name === 'SECTIONPAGES') {
      if (name !== 'PAGE') this.needsTotal = true
      const form = /\\\*\s*(roman|ROMAN|alphabetic|ALPHABETIC|Arabic|ArabicDash)/.exec(m![2])?.[1]
      out.push({ type: 'field', kind: `${name}${form ? `:${form}` : ''}`, style })
      return true
    }
    if (name === 'DATE' || name === 'TIME') {
      const form = /\\@\s*"([^"]*)"/.exec(m![2])?.[1] ?? 'yyyy-MM-dd'
      const d = this.now
      const serial = (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 86400000
      out.push({ type: 'text', text: formatValue(serial, form.replace(/M/g, 'm').replace(/H/g, 'h').replace(/'([^']*)'/g, '"$1"').replace(/am\/pm/i, 'AM/PM')).text, style })
      return true
    }
    if (name === 'FILENAME') {
      out.push({ type: 'text', text: this.fileName, style })
      return true
    }
    return false
  }

  private run(r: El, part: string, base: Props, out: Piece[], floats: Float[], url?: string) {
    const props = this.runProps(r, base)
    const hiddenBy = this.fields.some((f) => f.phase === 'code' || f.hide)
    const fieldUrl = this.fields.find((f) => f.url)?.url
    let style: Style | null = null
    const st = () => (style ??= this.style(props, { url: url ?? fieldUrl }))
    const vanish = on(props, 'vanish')
    const font = props.get('rFonts')?.attrs.ascii ?? ''
    const odd = /^(symbol|wingdings|webdings)/i.test(font)
    for (const k of kids(r)) {
      if (k.name === 'fldChar') {
        const type = k.attrs.fldCharType
        if (type === 'begin') this.fields.push({ code: '', phase: 'code', hide: false, form: kid(k, 'ffData') })
        else if (type === 'separate') {
          const f = this.fields[this.fields.length - 1]
          if (f) {
            f.phase = 'result'
            const outer = this.fields.slice(0, -1).some((x) => x.phase === 'code' || x.hide)
            if (!outer) f.hide = this.field(f.code, st(), out)
            f.url = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(f.code)?.[1]
          }
        } else if (type === 'end') {
          const f = this.fields.pop()
          const tick = /FORMCHECKBOX/.test(f?.code ?? '') && kid(f?.form, 'checkBox')
          const list = /FORMDROPDOWN/.test(f?.code ?? '') && kid(f?.form, 'ddList')
          if (tick) out.push({ type: 'text', text: (flag(tick, 'checked') ?? flag(tick, 'default')) ? '☒' : '☐', style: st() })
          if (list) out.push({ type: 'text', text: kids(list, 'listEntry')[n(kid(list, 'result') ?? kid(list, 'default'), 'val')]?.attrs.val ?? '', style: st() })
          if (f?.phase === 'code' && !this.fields.some((x) => x.phase === 'code' || x.hide)) this.field(f.code, st(), out)
        }
        continue
      }
      if (k.name === 'instrText') {
        const f = this.fields[this.fields.length - 1]
        if (f) f.code += textOf(k)
        continue
      }
      if (hiddenBy || vanish) continue
      switch (k.name) {
        case 't': case 'delText': {
          if (k.name === 'delText') break
          let text = textOf(k)
          if (k.attrs.space !== 'preserve') text = text.replace(/^[ \n\t]+|[ \n\t]+$/g, '')
          if (odd || /[\uf000-\uf0ff]/.test(text)) text = [...text].map((c) => (c >= '\uf000' && c <= '\uf0ff' ? symbol(c, font || 'Symbol') : odd && c > ' ' ? symbol(c, font) : c)).join('')
          if (text) out.push({ type: 'text', text: text.replace(/[\n\t]/g, ' '), style: st() })
          break
        }
        case 'tab': case 'ptab': out.push({ type: 'tab', style: st() }); break
        case 'cr': out.push({ type: 'break', kind: 'line', style: st() }); break
        case 'br': out.push({ type: 'break', kind: k.attrs.type === 'page' ? 'page' : k.attrs.type === 'column' ? 'column' : 'line', style: st() }); break
        case 'noBreakHyphen': out.push({ type: 'text', text: '\u2011', style: st() }); break
        case 'sym': out.push({ type: 'text', text: symbol(String.fromCharCode(parseInt(k.attrs.char ?? '20', 16)), k.attrs.font ?? ''), style: st() }); break
        case 'pgNum': out.push({ type: 'field', kind: 'PAGE', style: st() }); break
        case 'footnoteReference': case 'endnoteReference': {
          const kind = k.name === 'footnoteReference' ? 'footnote' as const : 'endnote' as const
          const id = `${kind}:${k.attrs.id}`
          const file = this.ctx.opc.part(this.main, `${kind}s`)
          const el = kids(this.ctx.opc.xml(file), kind).find((e) => e.attrs.id === k.attrs.id)
          if (!el || !file) break
          const custom = /^(1|true|on)$/.test(k.attrs.customMarkFollows ?? '')
          const fmt = kid(kid(this.settings, `${kind}Pr`), 'numFmt')?.attrs.val ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman')
          const number = custom ? '' : numeral(++this.noteCount[kind], fmt)
          if (!this.notes.has(id)) {
            const old = this.noteMark
            this.noteMark = number
            this.notes.set(id, { number, blocks: this.story(el, file) })
            this.noteMark = old
          }
          if (number) out.push({ type: 'text', text: number, style: st() })
          out.push({ type: 'mark', mark: id, style: st() })
          break
        }
        case 'footnoteRef': case 'endnoteRef': if (this.noteMark) out.push({ type: 'text', text: this.noteMark, style: st() }); break
        case 'drawing': {
          const d = kids(k)[0]
          if (d?.name === 'inline') out.push({ type: 'object', el: d, part, vml: false, style: st() })
          else if (d) floats.push({ el: d, part, kind: 'drawing' })
          break
        }
        case 'pict': case 'object': {
          for (const v of kids(k)) {
            if (!/^(shape|rect|group|oval|line|roundrect|polyline)$/.test(v.name)) continue
            if (/position:\s*absolute/i.test(v.attrs.style ?? '')) floats.push({ el: v, part, kind: 'vml' })
            else out.push({ type: 'object', el: v, part, vml: true, style: st() })
          }
          break
        }
        case 'ruby': this.runs(kid(k, 'rubyBase') ?? k, part, base, out, floats, url); break
      }
    }
  }

  private table(el: El, part: string, depth = 0): T {
    const pr = kid(el, 'tblPr')
    const chain = this.chain(kid(pr, 'tblStyle')?.attrs.val ?? this.normal.table)
    const from = (name: string, list = [...chain.tblPr, pr]) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const k = kid(list[i], name)
        if (k) return k
      }
      return null
    }
    const look = kid(pr, 'tblLook')
    const bits = look?.attrs.val ? parseInt(look.attrs.val, 16) : 0x04a0
    const has = (name: string, bit: number) => (look?.attrs[name] !== undefined ? /^(1|true|on)$/.test(look.attrs[name]) : !!(bits & bit))
    const use = { firstRow: has('firstRow', 0x20), lastRow: has('lastRow', 0x40), firstCol: has('firstColumn', 0x80), lastCol: has('lastColumn', 0x100), bandH: !has('noHBand', 0x200), bandV: !has('noVBand', 0x400) }
    const bandRows = n(from('tblStyleRowBandSize'), 'val', 1) || 1
    const bandCols = n(from('tblStyleColBandSize'), 'val', 1) || 1
    const cols = kids(kid(el, 'tblGrid'), 'gridCol').map((c) => n(c, 'w') / TW)
    const side = (list: (El | null)[], name: string) => {
      const alt = name === 'left' ? 'start' : name === 'right' ? 'end' : name
      for (let i = list.length - 1; i >= 0; i--) {
        const k = kid(list[i], name) ?? kid(list[i], alt)
        if (k && k.attrs.type !== 'nil') return n(k, 'w') / TW
      }
      return null
    }
    const mars = [...chain.tblPr, pr].map((e) => kid(e, 'tblCellMar'))
    let edges: Edges = {}
    for (const e of [...chain.tblPr, pr]) edges = { ...edges, ...this.edges(kid(e, 'tblBorders')) }
    const trs = this.flat(el).filter((k) => k.name === 'tr' && !kid(kid(k, 'trPr'), 'del'))
    const rows: Row[] = trs.map((tr, r) => {
      const trPr = kid(tr, 'trPr')
      const skip = n(kid(trPr, 'gridBefore'), 'val')
      let c = skip
      const ex = this.edges(kid(kid(tr, 'tblPrEx'), 'tblBorders'))
      const tcs = this.flat(tr).filter((k) => k.name === 'tc')
      const cells: Cell[] = []
      for (const [i, tc] of tcs.entries()) {
        const tcPr = kid(tc, 'tcPr')
        const span = Math.max(1, n(kid(tcPr, 'gridSpan'), 'val', 1))
        const [head, foot, lead, tail] = [use.firstRow && !r, use.lastRow && r === trs.length - 1 && r > 0, use.firstCol && !i, use.lastCol && i === tcs.length - 1]
        const cond: string[] = ['wholeTable']
        if (use.bandV && !lead) cond.push(Math.floor((c - (use.firstCol ? 1 : 0)) / bandCols) % 2 ? 'band2Vert' : 'band1Vert')
        if (use.bandH && !head && !foot) cond.push(Math.floor((r - (use.firstRow ? 1 : 0)) / bandRows) % 2 ? 'band2Horz' : 'band1Horz')
        if (tail) cond.push('lastCol')
        if (lead) cond.push('firstCol')
        if (foot) cond.push('lastRow')
        if (head) cond.push('firstRow')
        if (head && tail) cond.push('neCell')
        if (head && lead) cond.push('nwCell')
        if (foot && tail) cond.push('seCell')
        if (foot && lead) cond.push('swCell')
        const parts = cond.flatMap((k) => (chain.cond.get(k) ?? []).map((e) => ({ k, e })))
        const under = { pPr: [...chain.pPr, ...parts.map((p) => kid(p.e, 'pPr')).filter((e): e is El => !!e)], rPr: [...chain.rPr, ...parts.map((p) => kid(p.e, 'rPr')).filter((e): e is El => !!e)] }
        const outer = { top: !r, bottom: r === trs.length - 1, left: c === 0 || !i, right: i === tcs.length - 1 }
        const b: Edges = { ...edges, ...ex }
        const cell: Edges = { top: outer.top ? b.top : b.insideH, bottom: outer.bottom ? b.bottom : b.insideH, left: outer.left ? b.left : b.insideV, right: outer.right ? b.right : b.insideV }
        let shade: string | null = null
        for (const e of [...chain.tcPr]) shade = this.shade(kid(e, 'shd')) ?? shade
        for (const { k, e } of parts) {
          const own = this.edges(kid(kid(e, 'tcPr'), 'tcBorders'))
          const tb = { ...this.edges(kid(kid(e, 'tblPr'), 'tblBorders')), ...own }
          const row = /Row$/.test(k)
          const col = /Col$|Vert$/.test(k)
          const one = /Cell$/.test(k)
          const edge = (s: 'top' | 'left' | 'bottom' | 'right', inner: 'insideH' | 'insideV', at: boolean) => {
            const v = at || (s in own && one) ? tb[s] : tb[inner]
            if (v !== undefined) cell[s] = v
          }
          edge('top', 'insideH', row || one || (col ? outer.top || (use.firstRow && r === 1) : true) && (row || one || outer.top || /band/.test(k)))
          edge('bottom', 'insideH', row || one || outer.bottom || /Horz$/.test(k))
          edge('left', 'insideV', col || one || outer.left)
          edge('right', 'insideV', col || one || outer.right)
          const s = kid(kid(e, 'tcPr'), 'shd')
          if (s) shade = this.shade(s)
        }
        for (const [k, v] of Object.entries(this.edges(kid(tcPr, 'tcBorders')))) if (/^(top|left|bottom|right)$/.test(k)) cell[k as 'top'] = v
        const shd = kid(tcPr, 'shd')
        if (shd) shade = this.shade(shd)
        const mar = [...mars, kid(tcPr, 'tcMar')]
        const m = (['left', 'top', 'right', 'bottom'] as const).map((k) => side(mar, k) ?? (k === 'left' || k === 'right' ? 5.4 : 0)) as Cell['margins']
        const vm = kid(tcPr, 'vMerge')
        const w = kid(tcPr, 'tcW')
        const merge = vm ? (vm.attrs.val === 'restart' ? 'restart' : 'continue') : null
        cells.push({
          c, span, merge, margins: m, shade, borders: cell, align: from('vAlign', [...chain.tcPr, ...parts.map((p) => kid(p.e, 'tcPr')), tcPr])?.attrs.val ?? 'top', dir: kid(tcPr, 'textDirection')?.attrs.val ?? '',
          width: w && w.attrs.type === 'dxa' ? n(w, 'w') / TW : null, fixed: flag(tcPr, 'noWrap') === true,
          blocks: this.flat(tc).flatMap((k): Block[] => (k.name === 'p' ? this.paragraph(k, part, under) : k.name === 'tbl' && depth < 8 ? [this.table(k, part, depth + 1)] : [])),
        })
        c += span
      }
      const h = kid(trPr, 'trHeight')
      return { cells, skip, height: n(h, 'val') / TW, exact: h?.attrs.hRule === 'exact', header: flag(trPr, 'tblHeader') === true, whole: flag(trPr, 'cantSplit') === true }
    })
    const count = Math.max(cols.length, ...rows.map((r) => r.cells.reduce((q, c) => Math.max(q, c.c + c.span), 0)))
    while (cols.length < count) cols.push(0)
    const w = from('tblW')
    const pct = w?.attrs.w?.endsWith('%')
    const pos = kid(pr, 'tblpPr')
    return {
      t: 't', cols, rows, align: from('jc')?.attrs.val ?? (pos?.attrs.tblpXSpec ?? 'left'), indent: n(from('tblInd'), 'w') / TW, fixed: from('tblLayout')?.attrs.type === 'fixed', gap: 0,
      width: { type: pct ? 'pct' : (w?.attrs.type ?? 'auto'), value: pct ? parseFloat(w!.attrs.w) * 50 : n(w, 'w') },
    }
  }
}
export { drawColor }
