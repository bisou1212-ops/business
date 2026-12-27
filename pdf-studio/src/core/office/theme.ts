import type { Fonts } from './fonts'
import type { Opc } from './opc'
import type { Fill, Gradient, Picture, Stroke } from './pdf'
import { at, type El, flag, kid, kids, n, num } from './xml'

export type Lost = 'picture' | 'chart' | 'object' | 'formula' | 'equation' | 'letter'
/** What all parts of a conversion share. */
export interface Ctx {
  opc: Opc
  fonts: Fonts
  /** Pictures by the path of their part; null when they cannot be shown. */
  picture: (path: string) => Picture | null
  theme: Theme
  /** What could not be shown. */
  lost: Set<Lost>
  /** Values of cells a chart refers to, when the file does not repeat them. */
  lookup?: (ref: string) => (string | number | null)[]
}
export interface Theme {
  colors: Record<string, string>
  major: { latin: string; asian: string }
  minor: { latin: string; asian: string }
  fills: El[]
  lines: El[]
  backs: El[]
}

const DEFAULT = { dk1: '#000000', lt1: '#ffffff', dk2: '#44546a', lt2: '#e7e6e6', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', hlink: '#0563c1', folHlink: '#954f72' }
export function readTheme(el: El | null): Theme {
  const colors: Record<string, string> = { ...DEFAULT }
  for (const c of kids(at(el, 'themeElements/clrScheme'))) {
    const v = kids(c)[0]
    const hex = v?.name === 'sysClr' ? (v.attrs.lastClr ?? (v.attrs.val === 'window' ? 'FFFFFF' : '000000')) : v?.attrs.val
    if (hex && /^[\da-f]{6}$/i.test(hex)) colors[c.name] = `#${hex.toLowerCase()}`
  }
  const font = (name: string) => {
    const f = at(el, `themeElements/fontScheme/${name}`)
    const korean = kids(f, 'font').find((x) => x.attrs.script === 'Hang')?.attrs.typeface
    return { latin: kid(f, 'latin')?.attrs.typeface || 'Calibri', asian: kid(f, 'ea')?.attrs.typeface || korean || '맑은 고딕' }
  }
  const list = (name: string) => kids(at(el, `themeElements/fmtScheme/${name}`))
  return { colors, major: font('majorFont'), minor: font('minorFont'), fills: list('fillStyleLst'), lines: list('lnStyleLst'), backs: list('bgFillStyleLst') }
}
/** Name of a font that may stand for one of the theme. */
export const fontName = (t: Theme, face: string | undefined, asian: boolean): string | undefined => {
  if (!face) return undefined
  const m = /^\+(mj|mn)-(lt|ea|cs)$/.exec(face)
  if (!m) return face.replace(/^@/, '')
  const f = m[1] === 'mj' ? t.major : t.minor
  return m[2] === 'ea' || asian ? f.asian : f.latin
}

type Rgb = [number, number, number]
export const toRgb = (c: string): Rgb => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as Rgb
export const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`
export function toHsl([r, g, b]: Rgb): Rgb {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)]
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0, l]
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, d / (1 - Math.abs(2 * l - 1)), l]
}
export function fromHsl([h, s, l]: Rgb): Rgb {
  const f = (k: number) => {
    const t = (k + h * 12) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(t - 3, 9 - t, 1))
  }
  return [f(0), f(8), f(4)]
}
export const mix = (a: string, b: string, t: number) => {
  const [x, y] = [toRgb(a), toRgb(b)]
  return toHex(x.map((v, i) => v + (y[i] - v) * t))
}
const NAMES: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', cyan: '#00ffff', magenta: '#ff00ff', orange: '#ffa500', purple: '#800080', navy: '#000080',
  silver: '#c0c0c0', maroon: '#800000', olive: '#808000', teal: '#008080', lime: '#00ff00', aqua: '#00ffff', fuchsia: '#ff00ff', darkblue: '#00008b', dkblue: '#00008b', darkred: '#8b0000', dkred: '#8b0000', darkgreen: '#006400', dkgreen: '#006400',
  lightgray: '#d3d3d3', ltgray: '#d3d3d3', darkgray: '#a9a9a9', dkgray: '#a9a9a9', lightgrey: '#d3d3d3', darkgrey: '#a9a9a9', lightblue: '#add8e6', ltblue: '#add8e6', skyblue: '#87ceeb', pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700', darkcyan: '#008b8b', darkmagenta: '#8b008b', darkyellow: '#808000', steelblue: '#4682b4', tomato: '#ff6347', royalblue: '#4169e1',
}
export const named = (s: string | undefined): string | undefined => {
  if (!s) return undefined
  const v = s.trim().toLowerCase().split(/\s+/)[0]
  if (/^#[\da-f]{6}$/.test(v)) return v
  if (/^[\da-f]{6}$/.test(v)) return `#${v}`
  if (/^#[\da-f]{3}$/.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join('')}`
  return NAMES[v]
}

export interface Color {
  hex: string
  alpha: number
}
export type ColorMap = Record<string, string>
const MAP: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }
/** Word has names of its own for the same colours. */
const WORDY: Record<string, string> = { light1: 'lt1', dark1: 'dk1', light2: 'lt2', dark2: 'dk2', hyperlink: 'hlink', followedHyperlink: 'folHlink' }
export const colorMap = (el: El | null | undefined): ColorMap =>
  el ? { ...MAP, ...Object.fromEntries(Object.entries(el.attrs).map(([k, v]) => [/^t[12]$/.test(k) ? `tx${k[1]}` : (WORDY[k] ?? k), WORDY[v] ?? v])) } : MAP

const COLOR = /^(srgbClr|schemeClr|sysClr|prstClr|scrgbClr|hslClr)$/
/** Colour given by an element that holds one. `own` stands in for the colour of the shape that uses a theme's style. */
export function color(holder: El | null | undefined, theme: Theme, map: ColorMap = MAP, own?: Color): Color | null {
  const el = holder && (COLOR.test(holder.name) ? holder : kids(holder).find((k) => COLOR.test(k.name)))
  if (!el) return null
  let c: Color
  const v = el.attrs.val ?? ''
  const pct = (k: string) => n(el, k) / 100000
  if (el.name === 'srgbClr') c = { hex: named(v) ?? '#000000', alpha: 1 }
  else if (el.name === 'sysClr') c = { hex: named(el.attrs.lastClr) ?? (/window$/i.test(v) ? '#ffffff' : '#000000'), alpha: 1 }
  else if (el.name === 'prstClr') c = { hex: named(v) ?? '#808080', alpha: 1 }
  else if (el.name === 'scrgbClr') c = { hex: toHex([pct('r'), pct('g'), pct('b')].map((x) => x ** (1 / 2.2))), alpha: 1 }
  else if (el.name === 'hslClr') c = { hex: toHex(fromHsl([n(el, 'hue') / 21600000, pct('sat'), pct('lum')])), alpha: 1 }
  else if (v === 'phClr') c = own ?? { hex: '#000000', alpha: 1 }
  else c = { hex: theme.colors[map[v] ?? v] ?? '#000000', alpha: 1 }
  let hsl = toHsl(toRgb(c.hex))
  let alpha = c.alpha
  let hex = c.hex
  for (const m of kids(el)) {
    const p = n(m, 'val') / 100000
    if (m.name === 'alpha') alpha = p
    else if (m.name === 'alphaMod') alpha *= p
    else if (m.name === 'tint') hex = mix('#ffffff', hex, p)
    else if (m.name === 'shade') hex = mix('#000000', hex, p ** 0.6)
    else if (m.name === 'gray') hex = toHex(Array(3).fill(toRgb(hex).reduce((s, x) => s + x, 0) / 3))
    else {
      hsl = toHsl(toRgb(hex))
      if (m.name === 'lumMod') hsl[2] *= p
      else if (m.name === 'lumOff') hsl[2] += p
      else if (m.name === 'lum') hsl[2] = p
      else if (m.name === 'satMod') hsl[1] *= p
      else if (m.name === 'satOff') hsl[1] += p
      else if (m.name === 'hueMod') hsl[0] = (hsl[0] * p) % 1
      else if (m.name === 'hueOff') hsl[0] = (hsl[0] + n(m, 'val') / 21600000 + 1) % 1
      else continue
      hsl = [hsl[0], Math.min(1, Math.max(0, hsl[1])), Math.min(1, Math.max(0, hsl[2]))]
      hex = toHex(fromHsl(hsl))
    }
  }
  return { hex, alpha }
}

export interface Paint {
  fill?: Fill
  alpha: number
  picture?: El
}
/** The fill among an element's children; undefined when none is given, null for "no fill". */
export function paint(holder: El | null | undefined, theme: Theme, map: ColorMap, own?: Color): Paint | null | undefined {
  for (const k of kids(holder)) {
    if (k.name === 'noFill') return null
    if (k.name === 'solidFill') {
      const c = color(k, theme, map, own)
      return c ? { fill: c.hex, alpha: c.alpha } : null
    }
    if (k.name === 'gradFill') {
      const stops = kids(kid(k, 'gsLst'), 'gs').map((g) => ({ at: n(g, 'pos') / 100000, c: color(g, theme, map, own) })).filter((s) => s.c).sort((a, b) => a.at - b.at)
      if (!stops.length) return undefined
      if (stops[0].at > 0) stops.unshift({ ...stops[0], at: 0 })
      if (stops[stops.length - 1].at < 1) stops.push({ ...stops[stops.length - 1], at: 1 })
      const g: Gradient = { stops: stops.map((s) => ({ at: s.at, color: s.c!.hex })).filter((s, i, all) => !i || s.at > all[i - 1].at || i === all.length - 1), angle: n(kid(k, 'lin'), 'ang', 5400000) / 60000 }
      const round = kid(k, 'path')
      if (round) {
        const r = kid(round, 'fillToRect')
        g.centre = [(n(r, 'l') + 100000 - n(r, 'r')) / 200000, (n(r, 't') + 100000 - n(r, 'b')) / 200000]
      }
      return { fill: g, alpha: stops.reduce((s, x) => s + x.c!.alpha, 0) / stops.length }
    }
    if (k.name === 'pattFill') {
      const [a, b] = [color(kid(k, 'fgClr'), theme, map, own), color(kid(k, 'bgClr'), theme, map, own)]
      const dense = num(/^pct(\d+)$/.exec(k.attrs.prst ?? '')?.[1])
      return { fill: mix(b?.hex ?? '#ffffff', a?.hex ?? '#000000', dense === undefined ? 0.3 : dense / 100), alpha: 1 }
    }
    if (k.name === 'blipFill') return { picture: k, alpha: 1 }
  }
  return undefined
}
const DASH: Record<string, number[]> = { dash: [4, 3], sysDash: [3, 1], dot: [1, 3], sysDot: [1, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1] }
export interface Pen extends Stroke {
  alpha: number
  head?: string
  tail?: string
}
/** Outline from `<a:ln>`, on top of the one the style names. */
export function pen(ln: El | null, base: El | null, theme: Theme, map: ColorMap, own?: Color): Pen | null {
  const p = paint(ln, theme, map, own)
  const under = p === undefined ? paint(base, theme, map, own) : p
  if (!under || (!under.fill && !under.picture)) return null
  const fill = under.fill ?? '#000000'
  const width = (num(ln?.attrs.w) ?? num(base?.attrs.w) ?? 9525) / 12700
  const kind = kid(ln, 'prstDash')?.attrs.val ?? kid(base, 'prstDash')?.attrs.val
  const end = (name: string) => {
    const t = kid(ln, name)?.attrs.type
    return t && t !== 'none' ? t : undefined
  }
  return { color: typeof fill === 'string' ? fill : fill.stops[0].color, width, dash: DASH[kind ?? '']?.map((d) => d * Math.max(0.75, width)), alpha: under.alpha, head: end('headEnd'), tail: end('tailEnd') }
}
export { flag }
