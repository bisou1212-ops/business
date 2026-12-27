import { Encodings, Font as StdFont, FontNames } from '@pdf-lib/standard-fonts'
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, type PDFObject, PDFRawStream, PDFStream } from 'pdf-lib'
import { Lexer, type Tok } from './lexer'
import { shapes } from './outline'

const N = (s: string) => PDFName.of(s)

export function streamBytes(s: PDFObject | undefined): Uint8Array | null {
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode()
  if (s instanceof PDFStream) return s.getContents()
  return null
}

/** One character code as it appears in a string. */
export interface Code {
  bytes: Uint8Array
  /** What it stands for; U+FFFD when the file does not say. */
  ch: string
  /** Width in em. */
  w: number
  /** The width is a guess, so what follows may be elsewhere. */
  unsure?: boolean
}

const UNKNOWN = '\ufffd'
const num = (o: PDFObject | undefined, d = 0) => (o instanceof PDFNumber ? o.asNumber() : d)
const key = (b: Uint8Array) => {
  let k = b.length
  for (const x of b) k = k * 256 + x
  return k
}
const number = (b: Uint8Array) => b.reduce((n, x) => n * 256 + x, 0)
const bytesOf = (code: number, len: number) => Uint8Array.from({ length: len }, (_, i) => (code / 256 ** (len - 1 - i)) & 255)

const table = (label: string) => {
  const d = new TextDecoder(label)
  return Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : d.decode(Uint8Array.of(i))))
}
const WIN = table('windows-1252')
const MAC = table('macintosh')
const NAMES = new Map<string, string>([['nbspace', ' '], ['nonbreakingspace', ' '], ['sfthyphen', '-'], ['fi', 'fi'], ['fl', 'fl'], ['ff', 'ff'], ['ffi', 'ffi'], ['ffl', 'ffl'], ['f_i', 'fi'], ['f_f', 'ff'], ['f_l', 'fl']])
const GLYPH_NAME = new Map<string, string>()
for (const cp of Encodings.WinAnsi.supportedCodePoints) {
  const { name } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp)
  NAMES.set(name, String.fromCodePoint(cp))
  GLYPH_NAME.set(String.fromCodePoint(cp), name)
}
const byName = (n: string) => {
  const known = NAMES.get(n)
  if (known) return known
  const m = /^(?:uni((?:[0-9A-F]{4})+)|u([0-9A-F]{4,6}))(?:\.|$)/.exec(n)
  if (m?.[1]) return String.fromCharCode(...m[1].match(/.{4}/g)!.map((h) => parseInt(h, 16)))
  if (m?.[2] && parseInt(m[2], 16) < 0x110000) return String.fromCodePoint(parseInt(m[2], 16))
  return ''
}

interface CMap {
  /** Byte lengths of codes, by first byte. */
  len: (first: number) => number
  uni: Map<number, string>
  cid: { lo: number; hi: number; cid: number }[]
  spaces: number
  partial: boolean
}

function parseCMap(bytes: Uint8Array): CMap {
  const lx = new Lexer(bytes)
  const uni = new Map<number, string>()
  const cid: CMap['cid'] = []
  const ranges: { lo: Uint8Array; hi: Uint8Array }[] = []
  let partial = false
  let list: Tok[] = []
  const utf16 = (b: Uint8Array) => {
    let s = ''
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] * 256 + b[i + 1])
    return b.length === 1 ? String.fromCharCode(b[0]) : s
  }
  for (let t = lx.next(); t; t = lx.next()) {
    if (t.t !== 'word') {
      list.push(t)
      continue
    }
    const str = (i: number) => (list[i]?.t === 'str' ? (list[i] as { v: Uint8Array }).v : null)
    if (t.v === 'usecmap') partial = true
    if (t.v === 'endcodespacerange') for (let i = 0; i + 1 < list.length; i += 2) str(i) && str(i + 1) && ranges.push({ lo: str(i)!, hi: str(i + 1)! })
    if (t.v === 'endbfchar') for (let i = 0; i + 1 < list.length; i += 2) str(i) && str(i + 1) && uni.set(key(str(i)!), utf16(str(i + 1)!))
    if (t.v === 'endbfrange')
      for (let i = 0; i + 2 < list.length; i += 3) {
        const [a, b, to] = [str(i), str(i + 1), list[i + 2]]
        if (!a || !b) continue
        const lo = key(a)
        const n = Math.min(key(b) - lo, 65535)
        for (let k = 0; k <= n; k++) {
          if (to.t === 'arr') {
            const x = to.v[k]
            if (x?.t === 'str') uni.set(lo + k, utf16(x.v))
          } else if (to.t === 'str') {
            const s = utf16(to.v)
            uni.set(lo + k, s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + k))
          }
        }
      }
    if (t.v === 'endcidrange') for (let i = 0; i + 2 < list.length; i += 3) str(i) && str(i + 1) && list[i + 2].t === 'num' && cid.push({ lo: key(str(i)!), hi: key(str(i + 1)!), cid: list[i + 2].v as number })
    if (t.v === 'endcidchar') for (let i = 0; i + 1 < list.length; i += 2) str(i) && list[i + 1].t === 'num' && cid.push({ lo: key(str(i)!), hi: key(str(i)!), cid: list[i + 1].v as number })
    list = []
  }
  const len = (first: number) => ranges.find((r) => first >= r.lo[0] && first <= r.hi[0])?.lo.length ?? ranges[0]?.lo.length ?? 2
  return { len, uni, cid, spaces: ranges.length, partial }
}

/** Which glyphs of an embedded TrueType file have an outline, and its character map if it kept one. */
function readTrueType(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const tables = new Map<string, number>()
  for (let i = 0, n = v.getUint16(4); i < n; i++) tables.set(String.fromCharCode(...b.subarray(12 + i * 16, 16 + i * 16)), v.getUint32(20 + i * 16))
  const [glyf, loca, head, maxp, cmap] = ['glyf', 'loca', 'head', 'maxp', 'cmap'].map((t) => tables.get(t))
  if (glyf === undefined || loca === undefined || head === undefined || maxp === undefined) return null
  const { has, shape } = shapes(v, { glyf, loca, head, maxp })
  const maps: { platform: number; get: (c: number) => number }[] = []
  if (cmap !== undefined)
    for (let i = 0, n = v.getUint16(cmap + 2); i < n; i++) {
      const o = cmap + v.getUint32(cmap + 8 + i * 8)
      const platform = v.getUint16(cmap + 4 + i * 8)
      const format = v.getUint16(o)
      if (format === 0) maps.push({ platform, get: (c) => (c < 256 ? b[o + 6 + c] : 0) })
      if (format === 6) maps.push({ platform, get: (c) => { const k = c - v.getUint16(o + 6); return k >= 0 && k < v.getUint16(o + 8) ? v.getUint16(o + 10 + k * 2) : 0 } })
      if (format === 4) {
        const seg = v.getUint16(o + 6)
        maps.push({ platform, get: (c) => {
          for (let k = 0; k < seg; k += 2) {
            if (c > v.getUint16(o + 14 + k)) continue
            const start = v.getUint16(o + 16 + seg + k)
            if (c < start) return 0
            const p = o + 16 + seg * 3 + k
            const r = v.getUint16(p)
            const g = r ? v.getUint16(p + r + (c - start) * 2) : c
            return g ? (g + v.getUint16(o + 16 + seg * 2 + k)) & 0xffff : 0
          }
          return 0
        } })
      }
    }
  return { has, shape, maps }
}

const STANDARD: [RegExp, FontNames[]][] = [
  [/^(helvetica|arial)/, [FontNames.Helvetica, FontNames.HelveticaBold, FontNames.HelveticaOblique, FontNames.HelveticaBoldOblique]],
  [/^times/, [FontNames.TimesRoman, FontNames.TimesRomanBold, FontNames.TimesRomanItalic, FontNames.TimesRomanBoldItalic]],
  [/^courier/, [FontNames.Courier, FontNames.CourierBold, FontNames.CourierOblique, FontNames.CourierBoldOblique]],
]
const LEGACY: [RegExp, string][] = [[/^KSC(ms-UHC|-EUC)-H$/, 'euc-kr'], [/^90ms-RKSJ-H$/, 'shift_jis'], [/^GB(K|Kp|pc)?-EUC-H$/, 'gbk'], [/^ETen-B5-H$/, 'big5']]

/** Fonts are often named in the bytes of the author's own code page. */
function readName(n: PDFName | undefined) {
  if (!n) return ''
  const b = n.asBytes()
  for (const label of ['utf-8', 'euc-kr']) {
    try {
      return new TextDecoder(label, { fatal: true }).decode(b)
    } catch {
      // try the next one
    }
  }
  return n.decodeText()
}

/** A font used by the file: turns codes into characters and back. */
export class PdfFont {
  /** Without the subset prefix. */
  readonly name: string
  readonly bold: boolean
  readonly italic: boolean
  readonly serif: boolean
  /** False when the codes cannot be read reliably. */
  readonly ok: boolean = true
  readonly composite: boolean
  /** The shapes of its letters are in the file. */
  get hasFile() {
    return this.embedded
  }
  private toUni: CMap | null = null
  private enc: CMap | null = null
  private simple: string[] = []
  private widths = new Map<number, number>()
  private dw = 0
  private std: StdFont | null = null
  private legacy: string | null = null
  private unicodeCodes = false
  private embedded: boolean
  private used = new Map<string, Code>()
  private reverse: Map<string, Uint8Array> | null = null
  private file: ReturnType<typeof readTrueType> = null
  private gidMap: Uint8Array | null = null

  constructor(readonly id: string, readonly raw: PDFObject, dict: PDFDict) {
    const get = (d: PDFDict | null, k: string) => d?.lookup(N(k))
    const text = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : '')
    const subtype = text(get(dict, 'Subtype'))
    this.composite = subtype === 'Type0'
    const desc = this.composite ? get(dict, 'DescendantFonts') : undefined
    const cidFont = desc instanceof PDFArray ? (desc.lookup(0) as PDFDict) : null
    const fd = get(cidFont ?? dict, 'FontDescriptor')
    const descriptor = fd instanceof PDFDict ? fd : null
    const base = get(dict, 'BaseFont')
    this.name = readName(base instanceof PDFName ? base : undefined).replace(/^[A-Z]{6}\+/, '') || '?'
    const flags = num(get(descriptor, 'Flags'))
    this.bold = /bold|black|heavy|굵/i.test(this.name) || num(get(descriptor, 'FontWeight')) >= 600 || !!(flags & (1 << 18))
    this.italic = /italic|oblique/i.test(this.name) || !!(flags & 64)
    this.serif = !/sans|gothic|고딕|arial|helvet/i.test(this.name) && (!!(flags & 2) || /myeong|myung|batang|serif|times|roman|명조|바탕|궁서|georgia|garamond|cambria/i.test(this.name))
    const file2 = get(descriptor, 'FontFile2')
    this.embedded = !!(file2 ?? get(descriptor, 'FontFile') ?? get(descriptor, 'FontFile3'))
    try {
      const bytes = streamBytes(file2)
      if (bytes) this.file = readTrueType(bytes)
    } catch {
      // Unreadable font data: only characters already on the page are then reused.
    }
    const tu = streamBytes(get(dict, 'ToUnicode'))
    if (tu) this.toUni = parseCMap(tu)

    if (subtype === 'Type3') this.ok = false
    else if (this.composite) this.ok = this.readComposite(dict, cidFont)
    else this.ok = this.readSimple(dict, descriptor, flags)
  }

  private readComposite(dict: PDFDict, cidFont: PDFDict | null): boolean {
    if (!(cidFont instanceof PDFDict)) return false
    this.dw = num(cidFont.lookup(N('DW')), 1000)
    const w = cidFont.lookup(N('W'))
    if (w instanceof PDFArray)
      for (let i = 0; i < w.size(); ) {
        const first = num(w.lookup(i))
        const next = w.lookup(i + 1)
        if (!(first >= 0 && first < 65536)) break
        if (next instanceof PDFArray) {
          for (let k = 0; k < next.size(); k++) this.widths.set(first + k, num(next.lookup(k)))
          i += 2
        } else {
          for (let c = first; c <= Math.min(num(next), first + 65535); c++) this.widths.set(c, num(w.lookup(i + 2)))
          i += 3
        }
      }
    const map = streamBytes(cidFont.lookup(N('CIDToGIDMap')))
    if (map) this.gidMap = map
    const enc = dict.lookup(N('Encoding'))
    if (enc instanceof PDFStream) {
      if (num(enc.dict.lookup(N('WMode')))) return false
      this.enc = parseCMap(streamBytes(enc)!)
      return !this.enc.partial && this.enc.spaces > 0 && !!this.toUni
    }
    const name = enc instanceof PDFName ? enc.decodeText() : ''
    if (name === 'Identity-H') return !!this.toUni
    // Widths go by CID. Without the full tables only plain letters (CID 1-95) and the default are certain.
    if ([...this.widths].some(([cid, x]) => cid > 95 && x !== this.dw)) return false
    if (/^Uni(KS|JIS|JIS2004|GB|CNS)-(UCS2|UTF16)-H$/.test(name)) return (this.unicodeCodes = true)
    this.legacy = LEGACY.find(([re]) => re.test(name))?.[1] ?? null
    return !!this.legacy
  }

  private readSimple(dict: PDFDict, descriptor: PDFDict | null, flags: number): boolean {
    const first = num(dict.lookup(N('FirstChar')))
    const w = dict.lookup(N('Widths'))
    this.dw = num(descriptor?.lookup(N('MissingWidth')))
    if (w instanceof PDFArray) for (let i = 0; i < w.size(); i++) this.widths.set(first + i, num(w.lookup(i)))
    else {
      const set = STANDARD.find(([re]) => re.test(this.name.toLowerCase()))?.[1]
      if (set) this.std = StdFont.load(set[(this.bold ? 1 : 0) + (this.italic ? 2 : 0)])
    }
    const enc = dict.lookup(N('Encoding'))
    const baseName = enc instanceof PDFName ? enc : enc instanceof PDFDict ? enc.lookup(N('BaseEncoding')) : undefined
    const mac = baseName instanceof PDFName && baseName.decodeText() === 'MacRomanEncoding'
    // Without a stated encoding, an embedded symbolic font uses codes of its own.
    const known = baseName instanceof PDFName || !this.embedded || !(flags & 4)
    this.simple = known ? [...(mac ? MAC : WIN)] : new Array<string>(256).fill('')
    if (!(baseName instanceof PDFName)) for (let i = 128; i < 256; i++) this.simple[i] = ''
    const diff = enc instanceof PDFDict ? enc.lookup(N('Differences')) : undefined
    if (diff instanceof PDFArray)
      for (let i = 0, code = 0; i < diff.size(); i++) {
        const x = diff.lookup(i)
        if (x instanceof PDFNumber) code = x.asNumber()
        else if (x instanceof PDFName) this.simple[code++] = byName(x.decodeText())
      }
    return this.widths.size > 0 || !!this.std
  }

  private cid(code: number, len: number, ch: string) {
    if (this.enc) {
      const k = len * 256 ** len + code
      const r = this.enc.cid.find((x) => k >= x.lo && k <= x.hi)
      return r ? r.cid + k - r.lo : 0
    }
    if (this.unicodeCodes || this.legacy) return ch >= ' ' && ch <= '~' ? ch.charCodeAt(0) - 31 : -1
    return code
  }

  private make(bytes: Uint8Array): Code {
    let code = 0
    for (const b of bytes) code = code * 256 + b
    let ch = this.toUni?.uni.get(key(bytes)) ?? ''
    // Some writers list one-byte codes with two digits more.
    if (!ch && this.toUni && !this.composite) ch = this.toUni.uni.get(65536 * 2 + code) ?? ''
    if (!ch || ch.charCodeAt(0) < 32 || ch === UNKNOWN) {
      if (!this.composite) ch = this.simple[code] ?? ''
      else if (this.unicodeCodes) ch = String.fromCharCode(code)
      else if (this.legacy) ch = new TextDecoder(this.legacy).decode(bytes)
      else ch = ''
    }
    ch = ch.replace(/\u00a0/g, ' ').replace(/[\u0000-\u001f]/g, '')
    let w: number
    if (this.composite) w = this.widths.get(this.cid(code, bytes.length, ch)) ?? this.dw
    else if (this.std) w = (GLYPH_NAME.has(ch) ? this.std.getWidthOfGlyph(GLYPH_NAME.get(ch)!) : 0) || 0
    else w = this.widths.get(code) ?? this.dw
    return { bytes, ch: ch || UNKNOWN, w: w / 1000, unsure: !!this.std && !GLYPH_NAME.has(ch) }
  }

  decode(s: Uint8Array): Code[] {
    const out: Code[] = []
    for (let i = 0; i < s.length; ) {
      let len = 1
      if (this.composite) {
        if (this.enc) len = this.enc.len(s[i])
        else if (this.legacy) len = s[i] < 0x81 || (this.legacy === 'shift_jis' && s[i] >= 0xa0 && s[i] < 0xe0) ? 1 : 2
        else len = 2
      }
      const c = this.make(s.slice(i, i + len))
      if (c.ch !== UNKNOWN && !this.used.has(c.ch)) this.used.set(c.ch, c)
      out.push(c)
      i += len
    }
    return out
  }

  /** The code for a character, or null when this font cannot show it. */
  encode(ch: string): Code | null {
    const seen = this.used.get(ch)
    if (seen) return seen
    if (!this.ok) return null
    if (!this.reverse) {
      const r = (this.reverse = new Map<string, Uint8Array>())
      const add = (c: string, b: Uint8Array) => c && !r.has(c) && r.set(c, b)
      if (this.toUni)
        for (const [k, c] of this.toUni.uni) {
          const len = k >= 65536 * 2 ? 2 : 1
          const code = k - len * 256 ** len
          if (this.composite && len === 2 && k < 65536 * 3) add(c, bytesOf(code, 2))
          else if (!this.composite && code < 256) add(c, bytesOf(code, 1))
        }
      if (!this.composite && (!this.toUni || !this.embedded)) this.simple.forEach((c, i) => add(c, Uint8Array.of(i)))
      if (this.legacy) {
        const d = new TextDecoder(this.legacy)
        for (let i = 32; i < 127; i++) add(String.fromCharCode(i), Uint8Array.of(i))
        for (let hi = 0x81; hi < 0xff; hi++)
          for (let lo = 0x40; lo < 0xff; lo++) {
            const s = d.decode(Uint8Array.of(hi, lo))
            if (s.length === 1 && s !== UNKNOWN) add(s, Uint8Array.of(hi, lo))
          }
      }
    }
    if (this.unicodeCodes && ch.length === 1 && !this.embedded) return this.make(bytesOf(ch.charCodeAt(0), 2))
    const bytes = this.reverse.get(ch)
    if (!bytes) return null
    const code = this.make(bytes)
    return code.ch === ch && this.drawable(code) ? code : null
  }

  /** Subset fonts often describe characters whose shapes were left out. */
  private drawable(c: Code) {
    if (!this.embedded) return c.w > 0
    if (!c.w) return false
    if (this.file) return c.ch === ' ' || this.gid(c) > 0
    if (!this.composite && !this.toUni) return false
    const code = number(c.bytes)
    return this.widths.has(this.composite ? this.cid(code, c.bytes.length, c.ch) : code)
  }

  /** Glyph number in the embedded TrueType file, 0 when it has no outline. */
  private gid(c: Code) {
    const { file } = this
    if (!file) return 0
    const code = number(c.bytes)
    const found = (g: number) => (file.has(g) ? g : 0)
    if (this.composite) {
      const cid = this.cid(code, c.bytes.length, c.ch)
      return cid < 0 ? 0 : found(this.gidMap ? this.gidMap[cid * 2] * 256 + this.gidMap[cid * 2 + 1] : cid)
    }
    for (const m of file.maps)
      for (const x of [m.platform === 1 ? code : c.ch.charCodeAt(0), code, 0xf000 + code]) if (found(m.get(x))) return m.get(x)
    return 0
  }

  /** A few characters the page shows in this font, with their shapes where those can be read. */
  samples() {
    return [...this.used.values()].filter((c) => c.ch.trim() && c.ch.length === 1).slice(0, 16).map((c) => ({ ch: c.ch, w: c.w, shape: this.file?.shape(this.gid(c)) ?? null }))
  }
}
