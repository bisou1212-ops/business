import type { Sheet } from './pdf'
import { drawLine, type Inline, type Line, layout, PARA, type Para, type Style } from './text'
import { color, type ColorMap, type Ctx, fontName, paint } from './theme'
import { at, type El, flag, kid, kids, n, num, textOf } from './xml'

/** Elements with paragraph properties per level, weakest first. */
export interface BodyEnv {
  ctx: Ctx
  map: ColorMap
  /** Path of the part, for links. */
  part: string
  /** Holders of `lvl1pPr`, `lvl2pPr` and so on. */
  lists: (El | null | undefined)[]
  /** Style before anything else is said. */
  style: Partial<Style>
  fields?: (type: string) => string | null
}
interface Block {
  lines: Line[]
  para: Para
  before: number
  after: number
  bullet: { inline: Inline[]; x: number } | null
  height: number
}
export interface Body {
  blocks: Block[]
  height: number
  width: number
}

const merged = (els: (El | null | undefined)[]): { attrs: Record<string, string>; kid: (name: string) => El | null; any: (re: RegExp) => El | null } => {
  const list = els.filter((e): e is El => !!e)
  const pick = (test: (k: El) => boolean) => {
    for (let i = list.length - 1; i >= 0; i--) {
      const hit = kids(list[i]).find(test)
      if (hit) return hit
    }
    return null
  }
  return { attrs: Object.assign({}, ...list.map((e) => e.attrs)), kid: (name) => pick((k) => k.name === name), any: (re) => pick((k) => re.test(k.name)) }
}

export function runStyle(env: BodyEnv, rprs: (El | null | undefined)[], scale = 1): Style {
  const { theme, opc } = env.ctx
  const m = merged(rprs)
  const a = m.attrs
  const size = ((num(a.sz) ?? (env.style.size ?? 18) * 100) / 100) * scale
  const f = m.any(/Fill$/)
  let hex = env.style.color ?? '#000000'
  if (f) {
    const p = paint({ name: '', attrs: {}, kids: [f] }, theme, env.map)
    if (p?.fill) hex = typeof p.fill === 'string' ? p.fill : p.fill.stops[0].color
  }
  const link = m.kid('hlinkClick')
  const id = link?.attrs['r:id']
  const rel = id ? opc.rels(env.part).get(id) : undefined
  const url = rel?.external ? rel.target : undefined
  if (url) hex = theme.colors[env.map.hlink ?? 'hlink'] ?? hex
  const face = (name: string, asian: boolean) => fontName(theme, m.kid(name)?.attrs.typeface, asian)
  const latin = face('latin', false) ?? env.style.latin ?? theme.minor.latin
  const u = a.u
  const on = (v: string | undefined) => (v === undefined ? undefined : v === '1' || v === 'true')
  const base = num(a.baseline) ?? 0
  const hi = color(m.kid('highlight'), theme, env.map)
  return {
    latin, asian: face('ea', true) ?? env.style.asian ?? theme.minor.asian,
    size: base ? size * 0.66 : size, bold: on(a.b) ?? env.style.bold ?? false, italic: on(a.i) ?? env.style.italic ?? false, color: hex,
    underline: url || (u && u !== 'none') ? (u === 'dbl' ? 'double' : u === 'heavy' ? 'thick' : 'single') : undefined,
    strike: !!a.strike && a.strike !== 'noStrike', highlight: hi?.hex, caps: a.cap === 'all' || a.cap === 'small' ? a.cap : undefined,
    raise: (size * base) / 100000, spacing: ((num(a.spc) ?? 0) / 100) * scale, scale: 100, url,
  }
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
/** Number of a list item, in one of the ways Office counts. */
export function numeral(v: number, kind: string): string {
  const alpha = (x: number) => {
    const c = String.fromCharCode(97 + ((x - 1) % 26))
    return c.repeat(Math.floor((x - 1) / 26) + 1)
  }
  const roman = (x: number) => {
    let s = ''
    for (const [k, r] of ROMAN) while (x >= k) [s, x] = [s + r, x - k]
    return s
  }
  const cycle = (list: string) => [...list][(v - 1) % [...list].length] ?? String(v)
  const count = (digits: string, tens: string[], bareOne: boolean) => {
    const d = [...digits]
    let [s, x] = ['', v]
    for (let i = tens.length - 1; i >= 0; i--) {
      const q = Math.floor(x / 10 ** (i + 1))
      if (q) s += (q === 1 && bareOne ? '' : d[q]) + tens[i]
      x %= 10 ** (i + 1)
    }
    return s + (x ? d[x] : '')
  }
  if (v < 1 && !/^(decimal|none|arabic)/.test(kind)) return String(v)
  switch (kind) {
    case 'lowerLetter': return alpha(v)
    case 'upperLetter': return alpha(v).toUpperCase()
    case 'lowerRoman': return roman(v)
    case 'upperRoman': return roman(v).toUpperCase()
    case 'decimalZero': return String(v).padStart(2, '0')
    case 'ganada': return cycle('가나다라마바사아자차카타파하')
    case 'chosung': return cycle('ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ')
    case 'decimalEnclosedCircle': case 'decimalEnclosedCircleChinese': return v <= 20 ? String.fromCodePoint(0x2460 + v - 1) : String(v)
    case 'decimalEnclosedParen': return v <= 20 ? String.fromCodePoint(0x2474 + v - 1) : `(${v})`
    case 'decimalFullWidth': case 'decimalFullWidth2': return String(v).replace(/\d/g, (c) => String.fromCharCode(0xff10 + +c))
    case 'koreanDigital': case 'koreanLegal': case 'koreanCounting': return kind === 'koreanDigital' ? String(v).replace(/\d/g, (c) => '영일이삼사오육칠팔구'[+c]) : count('영일이삼사오육칠팔구', ['십', '백', '천'], true)
    case 'koreanDigital2': return String(v).replace(/\d/g, (c) => '零一二三四五六七八九'[+c])
    case 'chineseCounting': case 'chineseCountingThousand': case 'ideographDigital': case 'japaneseCounting': case 'taiwaneseCountingThousand': return count('〇一二三四五六七八九', ['十', '百', '千'], true)
    case 'ideographTraditional': return cycle('甲乙丙丁戊己庚辛壬癸')
    case 'ideographZodiac': return cycle('子丑寅卯辰巳午未申酉戌亥')
    case 'ordinal': return `${v}${v % 100 > 10 && v % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][v % 10] ?? 'th')}`
    case 'numberInDash': return `- ${v} -`
    case 'none': return ''
    default: return String(v)
  }
}
/** Symbols of old fonts as characters any font may have. */
export function symbol(ch: string, font: string): string {
  const c = ch.codePointAt(0)! & 0xff
  if (/wingdings$/i.test(font.trim())) return { 0x6c: '●', 0x6d: '○', 0x6e: '■', 0x6f: '□', 0x70: '□', 0x71: '□', 0x72: '□', 0x73: '⬧', 0x74: '⧫', 0x75: '◆', 0x76: '❖', 0x77: '◆', 0x78: '☒', 0x9e: '·', 0x9f: '•', 0xa0: '▪', 0xa1: '○', 0xa7: '▪', 0xa8: '□', 0xd8: '▷', 0xdc: '→', 0xe0: '→', 0xe8: '→', 0xf0: '⇨', 0xfb: '✗', 0xfc: '✓', 0xfd: '☒', 0xfe: '☑', 0x4a: '☺', 0x46: '☞', 0x28: '☎', 0x2a: '✉' }[c] ?? '•'
  if (/wingdings|webdings|marlett/i.test(font)) return { 0x50: '✓', 0x51: '✗', 0x52: '☑', 0x53: '☒', 0x97: '●', 0xa3: '□' }[c] ?? '•'
  if (/^symbol$/i.test(font.trim())) return { 0xb7: '•', 0xa7: '♣', 0xa8: '♦', 0xae: '→', 0xac: '←', 0xad: '↑', 0xaf: '↓', 0xb0: '°', 0xb1: '±', 0xb3: '≥', 0xa3: '≤', 0xb9: '≠', 0xb4: '×', 0xb8: '÷', 0xd0: '∠', 0x61: 'α', 0x62: 'β', 0x67: 'γ', 0x64: 'δ', 0x6d: 'μ', 0x70: 'π', 0x73: 'σ', 0x57: 'Ω', 0x44: 'Δ', 0x53: 'Σ', 0x71: 'θ', 0x6c: 'λ', 0x66: 'φ', 0x2d: '−', 0xa5: '∞', 0xd6: '√' }[c] ?? (c > 0x20 && c < 0x7f ? String.fromCharCode(c) : '•')
  return ch
}

const AUTO: [RegExp, string][] = [[/^alphaLc/, 'lowerLetter'], [/^alphaUc/, 'upperLetter'], [/^romanLc/, 'lowerRoman'], [/^romanUc/, 'upperRoman'], [/^circleNum/, 'decimalEnclosedCircle'], [/^ea1/, 'chineseCounting']]
const autoNumber = (v: number, type: string) => {
  const s = numeral(v, AUTO.find(([re]) => re.test(type))?.[1] ?? 'decimal')
  return /ParenBoth$/.test(type) ? `(${s})` : /ParenR$/.test(type) ? `${s})` : /Period$/.test(type) ? `${s}.` : /Minus$/.test(type) ? `- ${s} -` : s
}

/** Lays out a `txBody` in a width. `scale` shrinks the letters, `tighten` the space between lines. */
export function layoutBody(tx: El, env: BodyEnv, width: number, scale = 1, tighten = 0, wrap = true): Body {
  const { ctx } = env
  const counters: number[] = []
  const blocks: Block[] = []
  const own = kid(tx, 'lstStyle')
  for (const p of kids(tx, 'p')) {
    const pPr = kid(p, 'pPr')
    const lvl = n(pPr, 'lvl')
    const name = `lvl${lvl + 1}pPr`
    const sources = [...env.lists, own].map((l) => kid(l, name))
    const all = [...[...env.lists, own].map((l) => kid(l, 'defPPr')), ...sources, pPr]
    const m = merged(all)
    const defs = all.slice(0, -1).map((s) => kid(s, 'defRPr'))
    const base = runStyle(env, [...defs, kids(p, 'r').length ? kid(kids(p, 'r')[0], 'rPr') : kid(p, 'endParaRPr')], scale)
    const items: Inline[] = []
    for (const r of kids(p)) {
      if (r.name === 'r' || r.name === 'fld') {
        const style = runStyle(env, [...defs, kid(r, 'rPr')], scale)
        let text = textOf(kid(r, 't'))
        if (r.name === 'fld') text = env.fields?.(r.attrs.type ?? '') ?? text
        text.split(/([\t\v\n])/).forEach((s) => {
          if (s === '\t') items.push({ type: 'tab', style })
          else if (s === '\v' || s === '\n') items.push({ type: 'break', kind: 'line', style })
          else if (s) items.push({ type: 'text', text: s, style })
        })
      } else if (r.name === 'br') items.push({ type: 'break', kind: 'line', style: runStyle(env, [...defs, kid(r, 'rPr')], scale) })
      else if (r.name === 'm' || r.name === 'oMathPara' || r.name === 'oMath') {
        ctx.lost.add('equation')
        items.push({ type: 'text', text: math(r), style: base })
      }
    }
    const a = m.attrs
    const pts = (k: string, or: number) => (num(a[k]) ?? or) / 12700
    const space = (k: string) => {
      const e = m.kid(k)
      const pct = kid(e, 'spcPct')
      return pct ? { pct: parsePct(pct.attrs.val) } : { pts: n(kid(e, 'spcPts'), 'val') / 100 }
    }
    const ln = space('lnSpc')
    const line: Para['line'] = 'pct' in ln ? { rule: 'auto', value: Math.max(0.1, ln.pct! - tighten) } : ln.pts ? { rule: 'exact', value: ln.pts * scale } : { rule: 'auto', value: 1 - tighten }
    const left = pts('marL', 0)
    let first = pts('indent', 0)
    const bu = m.any(/^bu(None|Char|AutoNum|Blip)$/)
    let bullet: Block['bullet'] = null
    const visible = items.some((i) => i.type !== 'text' || i.text)
    if (bu && bu.name !== 'buNone' && visible) {
      const pct = parsePct(m.kid('buSzPct')?.attrs.val ?? '100000')
      const points = num(m.kid('buSzPts')?.attrs.val)
      const c = color(m.kid('buClr'), ctx.theme, env.map)
      const font = m.kid('buFont')?.attrs.typeface
      const st: Style = { ...base, size: points ? (points / 100) * scale : base.size * (pct || 1), color: c?.hex ?? base.color, underline: undefined, strike: false, url: undefined, raise: 0, highlight: undefined, latin: fontName(ctx.theme, font, false) ?? base.latin }
      let text = '•'
      if (bu.name === 'buChar') text = symbol(bu.attrs.char ?? '•', font ?? '')
      else if (bu.name === 'buAutoNum') {
        counters[lvl] = counters[lvl] === undefined ? n(bu, 'startAt', 1) : counters[lvl] + 1
        text = autoNumber(counters[lvl], bu.attrs.type ?? '')
      }
      bullet = { inline: [{ type: 'text', text, style: st }], x: Math.max(0, left + first) }
      const [w] = [layout(bullet.inline, PARA, 1e5, ctx.fonts, st)[0]?.width ?? 0]
      // The text begins at the indent, or after a mark that is wider than that.
      first = Math.max(0, bullet.x + w + (first < 0 ? 0 : st.size * 0.3) - left)
      if (first && bullet.x + w <= left) first = 0
    }
    if (!bu || bu.name !== 'buAutoNum') counters.length = Math.min(counters.length, lvl)
    else counters.length = lvl + 1
    const algn = a.algn
    const para: Para = {
      align: algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' || algn === 'justLow' ? 'both' : algn === 'dist' ? 'distribute' : 'left',
      left, right: pts('marR', 0), first: bullet ? first : Math.max(-left, first), line, defaultTab: pts('defTabSz', 914400) || 72, cutWords: a.latinLnBrk === '1',
      tabs: kids(m.kid('tabLst'), 'tab').map((t) => ({ pos: n(t, 'pos') / 12700, kind: t.attrs.algn === 'ctr' ? 'center' as const : t.attrs.algn === 'r' ? 'right' as const : t.attrs.algn === 'dec' ? 'decimal' as const : 'left' as const })),
    }
    const lines = layout(items, para, wrap ? width : 1e5, ctx.fonts, base)
    const gap = (s: { pct?: number; pts?: number }) => (s.pct !== undefined ? s.pct * base.size * 1.2 : s.pts! * scale)
    blocks.push({ lines, para, before: gap(space('spcBef')), after: gap(space('spcAft')), bullet, height: lines.reduce((s, l) => s + l.height, 0) })
  }
  const height = blocks.reduce((s, b, i) => s + b.height + (i ? b.before : 0) + (i < blocks.length - 1 ? b.after : 0), 0)
  const wide = Math.max(0, ...blocks.flatMap((b) => b.lines.map((l) => l.x + l.width)))
  if (!wrap) for (const b of blocks) for (const l of b.lines) l.room = width - l.x - b.para.right
  return { blocks, height, width: wide }
}
const parsePct = (v: string | undefined) => (v?.endsWith('%') ? parseFloat(v) / 100 : (num(v) ?? 100000) / 100000)

export function drawBody(s: Sheet, body: Body, ctx: Ctx, x: number, y: number) {
  body.blocks.forEach((b, i) => {
    if (i) y += b.before
    b.lines.forEach((l, k) => {
      if (!k && b.bullet) {
        const mark = layout(b.bullet.inline, PARA, 1e5, ctx.fonts, b.bullet.inline[0].style)[0]
        const shift = b.para.align === 'center' ? (l.room - l.width) / 2 : b.para.align === 'right' ? l.room - l.width : 0
        if (mark) drawLine(s, { ...mark, ascent: l.ascent }, PARA, x + b.bullet.x + shift, y)
      }
      drawLine(s, l, b.para, x, y)
      y += l.height
    })
    y += b.after
  })
}

/** Draws text in a box, turned and shrunk as `bodyPr` says. */
export function drawBox(s: Sheet, tx: El, bodyPrs: (El | null | undefined)[], env: BodyEnv, x: number, y: number, w: number, h: number, plain = false) {
  const m = merged(bodyPrs)
  const a = m.attrs
  const inset = (k: string, or: number) => (plain ? 0 : (num(a[k]) ?? or) / 12700)
  const [l, t, r, b] = [inset('lIns', 91440), inset('tIns', 45720), inset('rIns', 91440), inset('bIns', 45720)]
  const vert = a.vert && a.vert !== 'horz' ? a.vert : null
  let [bx, by, bw, bh] = [x + l, y + t, w - l - r, h - t - b]
  s.save()
  const spin = (num(a.rot) ?? 0) / 60000
  if (spin) s.turn(spin, x + w / 2, y + h / 2)
  if (vert) {
    s.turn(vert === 'vert270' ? -90 : 90, bx + bw / 2, by + bh / 2)
    ;[bx, by, bw, bh] = [bx + (bw - bh) / 2, by + (bh - bw) / 2, bh, bw]
  }
  bw = Math.max(1, bw)
  const wrap = a.wrap !== 'none'
  const cols = Math.max(1, num(a.numCol) ?? 1)
  const gap = (num(a.spcCol) ?? 0) / 12700
  const cw = (bw - gap * (cols - 1)) / cols
  const fit = m.any(/^(normAutofit|noAutofit|spAutoFit)$/)
  let body = layoutBody(tx, env, cw, 1, 0, wrap)
  if (fit?.name === 'normAutofit') {
    const scale = num(fit.attrs.fontScale)
    const given = scale === undefined ? 1 : parsePct(fit.attrs.fontScale)
    const less = fit.attrs.lnSpcReduction ? parsePct(fit.attrs.lnSpcReduction) : 0
    if (given < 1 || less) body = layoutBody(tx, env, cw, given, less, wrap)
    // Letters here may be wider than in the font the size was chosen for.
    for (let k = given * 0.95; body.height > bh * cols * 1.02 && k > 0.25; k *= 0.93) body = layoutBody(tx, env, cw, k, Math.max(less, 0.1), wrap)
  }
  const anchor = a.anchor ?? 't'
  const top = (hh: number) => (anchor === 'ctr' ? by + (bh - hh) / 2 : anchor === 'b' ? by + bh - hh : by)
  if (cols > 1) {
    let col = 0
    let used = 0
    const target = Math.max(bh, body.height / cols)
    for (const block of body.blocks) {
      if (used + block.height > target + 0.5 && used && col < cols - 1) [col, used] = [col + 1, 0]
      drawBody(s, { ...body, blocks: [block] }, env.ctx, bx + col * (cw + gap), by + used)
      used += block.before + block.height + block.after
    }
  } else drawBody(s, body, env.ctx, bx + (wrap ? 0 : 0), top(body.height))
  s.restore()
  return body.height
}

/** An equation written in one line. */
export function math(el: El): string {
  const arg = (name: string) => kids(kid(el, name)).map(math).join('')
  const group = (s: string) => (s.length > 1 ? `(${s})` : s)
  switch (el.name) {
    case 't': return textOf(el)
    case 'f': return `${group(arg('num'))}/${group(arg('den'))}`
    case 'sSup': return `${arg('e')}${/^[\d+-]+$/.test(arg('sup')) ? [...arg('sup')].map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c] ?? (c === '-' ? '⁻' : '⁺')).join('') : `^${group(arg('sup'))}`}`
    case 'sSub': return `${arg('e')}${/^\d+$/.test(arg('sub')) ? [...arg('sub')].map((c) => '₀₁₂₃₄₅₆₇₈₉'[+c]).join('') : `_${group(arg('sub'))}`}`
    case 'sSubSup': return `${arg('e')}_${group(arg('sub'))}^${group(arg('sup'))}`
    case 'rad': return `${arg('deg')}√${group(arg('e'))}`
    case 'nary': return `${at(el, 'naryPr/chr')?.attrs.val ?? '∫'}${arg('sub') ? `_${group(arg('sub'))}` : ''}${arg('sup') ? `^${group(arg('sup'))}` : ''} ${arg('e')}`
    case 'd': return `${at(el, 'dPr/begChr')?.attrs.val ?? '('}${kids(el, 'e').map((e) => kids(e).map(math).join('')).join(at(el, 'dPr/sepChr')?.attrs.val ?? ', ')}${at(el, 'dPr/endChr')?.attrs.val ?? ')'}`
    case 'm': return kids(el, 'mr').length ? `[${kids(el, 'mr').map((r) => kids(r, 'e').map((e) => kids(e).map(math).join('')).join(' ')).join('; ')}]` : kids(el).map(math).join('')
    default: return /Pr$/.test(el.name) ? '' : kids(el).map(math).join('')
  }
}
export { flag }
