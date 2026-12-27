import type { Subsetter } from '../fontEmbed'
import type { Ttf } from '../ttf'

/** Fonts for a conversion: those of this computer, and the ones that come with the app. */
export interface FontSource {
  /** Font installed under a name such as "맑은 고딕Bold". */
  installed(name: string): Promise<Ttf | null>
  bundled(serif: boolean, bold: boolean): Ttf[]
  subset: Subsetter
}
export interface Face {
  font: Ttf
  gid: number
  /** Must be made bold or slanted, as the font has no such style. */
  thick: boolean
  slant: boolean
}

const key = (s: string) => s.toLowerCase().replace(/[\s\-_]/g, '')
/** English and Korean names of the same font. */
const ALIAS: Record<string, string> = {
  malgungothic: '맑은고딕', batang: '바탕', gulim: '굴림', dotum: '돋움', gungsuh: '궁서', batangche: '바탕체', gulimche: '굴림체', dotumche: '돋움체',
  nanumgothic: '나눔고딕', nanummyeongjo: '나눔명조', nanumbarungothic: '나눔바른고딕', hcrbatang: '함초롬바탕', hcrdotum: '함초롬돋움',
}
const SERIF = /바탕|명조|궁서|신문|times|serif(?!.*sans)|batang|myeongjo|myungjo|gungsuh|georgia|cambria|garamond|palatino|book|roman|mincho|song|century|minion|didot|bodoni/i
export const isSerif = (name: string) => SERIF.test(name) && !/sans|gothic|고딕/i.test(name)

/** Height above and below the baseline, in em, that Office gives a line of these fonts. */
const METRICS: Record<string, [number, number]> = {
  맑은고딕: [1.088, 0.242], 바탕: [1.007, 0.142], 굴림: [1.007, 0.142], 돋움: [1.007, 0.142], 궁서: [1.007, 0.142], 바탕체: [1.007, 0.142], 굴림체: [1.007, 0.142], 돋움체: [1.007, 0.142],
  나눔고딕: [0.92, 0.23], 나눔명조: [0.92, 0.23], arial: [0.938, 0.212], helvetica: [0.938, 0.212], timesnewroman: [0.933, 0.216], calibri: [0.97, 0.25], calibrilight: [0.97, 0.25], cambria: [0.95, 0.222],
  couriernew: [0.833, 0.3], verdana: [1.005, 0.21], tahoma: [1, 0.207], georgia: [0.917, 0.219], segoeui: [1.079, 0.251], consolas: [0.908, 0.264], aptos: [0.98, 0.3], trebuchetms: [0.939, 0.222],
}
/** How wide Latin letters of these fonts are next to those of the replacement. */
const NARROW: Record<string, number> = { calibri: 90, calibrilight: 89, arialnarrow: 80, timesnewroman: 95, garamond: 88, cambria: 97, tahoma: 97 }

const ASIAN = /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/
export const isAsian = (ch: string) => ASIAN.test(ch) || ch > '\ud83f'

/** What comes close to signs that few fonts have. */
const NEAR: Record<string, string> = { '☐': '□', '☒': '▣', '☑': '▣', '✓': '√', '✔': '√', '✗': '×', '✘': '×', '➢': '▷', '➤': '▶', '❖': '◆', '✦': '◆', '▪': '■', '▫': '□', '●': '•', '○': '◦', '◦': '○', '‣': '▶', '⁃': '-', '\u2011': '-', '\u2010': '-', '\u00ad': '', '\u2007': ' ', '\u202f': ' ', '\u2009': ' ', '\u200b': '', '\ufeff': '' }
const OTHERS = ['맑은 고딕', 'MS Gothic', 'Yu Gothic', 'Microsoft YaHei', 'SimSun', 'Segoe UI', 'Segoe UI Symbol', 'Arial']

export class Fonts {
  private faces = new Map<string, Ttf | null>()
  private found = new Map<string, Face & { stretch: number }>()
  /** Names of fonts that were replaced. */
  readonly replaced = new Set<string>()
  /** Letters no font here has. */
  readonly unknown = new Set<string>()

  /** Fonts for letters that neither the wanted font nor those of the app have. */
  private extra: Ttf[] = []

  constructor(private source: FontSource) {}
  /** Looks for the missing letters in fonts most computers have. */
  async more(): Promise<boolean> {
    if (!this.unknown.size || this.extra.length) return false
    for (const name of OTHERS) {
      const font = await this.source.installed(name)
      if (font && [...this.unknown].some((c) => font.glyph(c.codePointAt(0)!))) this.extra.push(font)
    }
    if (!this.extra.length) return false
    this.found.clear()
    this.unknown.clear()
    return true
  }
  get subset() {
    return this.source.subset
  }
  /** Looks the fonts of a document up, before anything is laid out. */
  async load(names: Iterable<string>) {
    for (const name of new Set(names)) {
      // Comes with the app, and may be installed as a variable font that starts at its thinnest.
      if (!name || /^noto ?sans ?(cjk ?)?kr/i.test(name) || this.faces.has(`${name}|00`)) continue
      for (const style of ['', 'Bold', 'Italic', 'BoldItalic']) {
        const font = style && !this.faces.get(`${name}|00`) ? null : await this.source.installed(name + style)
        this.faces.set(`${name}|${+style.includes('Bold')}${+style.includes('Italic')}`, font)
      }
    }
  }
  /** Font and glyph for a character. */
  pick(name: string, bold: boolean, italic: boolean, ch: string): Face & { stretch: number } {
    const id = `${name}|${+bold}${+italic}|${ch}`
    const known = this.found.get(id)
    if (known) return known
    const cp = ch.codePointAt(0)!
    const slot = (b: boolean, i: boolean) => this.faces.get(`${name}|${+b}${+i}`)
    const make = (font: Ttf, thick: boolean, slant: boolean, stretch = 100) => ({ font, gid: font.glyph(cp), thick, slant, stretch })
    let out: (Face & { stretch: number }) | null = null
    for (const [b, i] of [[bold, italic], [bold, false], [false, italic], [false, false]] as const) {
      const font = slot(b, i)
      if (font?.glyph(cp)) {
        out = make(font, bold && !b, italic && !i)
        break
      }
    }
    if (!out) {
      const serif = isSerif(name)
      const list = [...this.source.bundled(serif, bold), ...this.source.bundled(!serif, bold), ...this.extra]
      const near = NEAR[ch]?.codePointAt(0)
      const alike = list.find((x) => x.glyph(cp)) ? undefined : near && list.find((x) => x.glyph(near))
      const font = alike || (list.find((x) => x.glyph(cp)) ?? list[0])
      if (!alike && !font.glyph(cp) && ch.trim() && NEAR[ch] !== '') this.unknown.add(ch)
      const own = slot(false, false)
      if (!own && name && !/^noto ?sans ?(cjk ?)?kr/i.test(name)) this.replaced.add(name)
      out = make(font, false, italic, own || isAsian(ch) ? 100 : (NARROW[key(name)] ?? 100))
      if (alike) out = { ...out, gid: font.glyph(near!) }
    }
    this.found.set(id, out)
    return out
  }
  /** Space above and below the baseline that a line in this font takes, in em. */
  metrics(name: string): [number, number] {
    const k = key(name)
    const known = METRICS[ALIAS[k] ?? k]
    if (known) return known
    const own = this.faces.get(`${name}|00`)
    if (own) return [own.ascent / own.unitsPerEm, -own.descent / own.unitsPerEm]
    return isSerif(name) ? [0.95, 0.24] : [0.98, 0.25]
  }
}
