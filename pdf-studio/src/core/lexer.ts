/** Tokens of PDF content streams and CMaps. `s`/`e` are byte offsets, so edits can be spliced in. */
export type Tok =
  | { t: 'num'; v: number; s: number; e: number }
  | { t: 'name'; v: string; s: number; e: number }
  | { t: 'str'; v: Uint8Array; s: number; e: number }
  | { t: 'arr'; v: Tok[]; s: number; e: number }
  | { t: 'dict'; v: Entry[]; s: number; e: number }
  | { t: 'word'; v: string; s: number; e: number }
export interface Entry {
  key: string
  value: Tok
  s: number
  e: number
}
export interface Op {
  op: string
  args: Tok[]
  s: number
  e: number
}

const enum C { Space = 1, Delim = 2 }
const KIND = new Uint8Array(256)
for (const c of [0, 9, 10, 12, 13, 32]) KIND[c] = C.Space
for (const c of '()<>[]{}/%') KIND[c.charCodeAt(0)] = C.Delim
const hexDigit = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1)
const ESC: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }

export class Lexer {
  pos = 0
  constructor(readonly b: Uint8Array) {}

  private skip() {
    const { b } = this
    while (this.pos < b.length) {
      const c = b[this.pos]
      if (KIND[c] === C.Space) this.pos++
      else if (c === 37) while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++
      else break
    }
  }

  next(): Tok | null {
    this.skip()
    const { b } = this
    const s = this.pos
    if (s >= b.length) return null
    const c = b[s]
    if (c === 47) return this.name()
    if (c === 40) return this.literal()
    if (c === 60) return b[s + 1] === 60 ? this.dict() : this.hex()
    if (c === 91) {
      this.pos++
      const v: Tok[] = []
      for (;;) {
        this.skip()
        if (this.pos >= b.length) break
        if (b[this.pos] === 93) {
          this.pos++
          break
        }
        const x = this.next()
        if (x) v.push(x)
      }
      return { t: 'arr', v, s, e: this.pos }
    }
    if (KIND[c] === C.Delim) {
      this.pos += c === 62 && b[s + 1] === 62 ? 2 : 1
      return { t: 'word', v: String.fromCharCode(...b.subarray(s, this.pos)), s, e: this.pos }
    }
    while (this.pos < b.length && !KIND[b[this.pos]]) this.pos++
    const w = String.fromCharCode(...b.subarray(s, Math.min(this.pos, s + 200)))
    if (/^[+\-.\d]/.test(w)) {
      // "0.5-3" and "--5" occur in the wild; read them the way viewers do. "12Tf" without a space too.
      const m = /^[+\-.\d]+/.exec(w)![0]
      if (/\d/.test(m)) {
        this.pos = s + m.length
        return { t: 'num', v: parseFloat(m.replace(/^[+-]*(?=[+-])/, '')) || 0, s, e: this.pos }
      }
    }
    return { t: 'word', v: w, s, e: this.pos }
  }

  private name(): Tok {
    const { b } = this
    const s = this.pos++
    let v = ''
    while (this.pos < b.length && !KIND[b[this.pos]]) {
      let c = b[this.pos++]
      if (c === 35 && hexDigit(b[this.pos]) >= 0 && hexDigit(b[this.pos + 1]) >= 0) {
        c = hexDigit(b[this.pos]) * 16 + hexDigit(b[this.pos + 1])
        this.pos += 2
      }
      v += String.fromCharCode(c)
    }
    return { t: 'name', v, s, e: this.pos }
  }

  private literal(): Tok {
    const { b } = this
    const s = this.pos++
    const out: number[] = []
    for (let depth = 1; this.pos < b.length; ) {
      let c = b[this.pos++]
      if (c === 40) depth++
      else if (c === 41 && !--depth) break
      else if (c === 13) {
        if (b[this.pos] === 10) this.pos++
        c = 10
      } else if (c === 92) {
        c = b[this.pos++]
        if (c === 13 || c === 10) {
          if (c === 13 && b[this.pos] === 10) this.pos++
          continue
        }
        if (c >= 48 && c <= 55) {
          let n = c - 48
          for (let i = 0; i < 2 && b[this.pos] >= 48 && b[this.pos] <= 55; i++) n = n * 8 + b[this.pos++] - 48
          c = n & 255
        } else c = ESC[c] ?? c
      }
      out.push(c)
    }
    return { t: 'str', v: Uint8Array.from(out), s, e: this.pos }
  }

  private hex(): Tok {
    const { b } = this
    const s = this.pos++
    const d: number[] = []
    while (this.pos < b.length) {
      const c = b[this.pos++]
      if (c === 62) break
      const h = hexDigit(c)
      if (h >= 0) d.push(h)
    }
    if (d.length % 2) d.push(0)
    return { t: 'str', v: Uint8Array.from({ length: d.length / 2 }, (_, i) => d[i * 2] * 16 + d[i * 2 + 1]), s, e: this.pos }
  }

  private dict(): Tok {
    const s = this.pos
    this.pos += 2
    const v: Entry[] = []
    for (;;) {
      const key = this.next()
      if (!key || (key.t === 'word' && key.v === '>>')) break
      if (key.t !== 'name') continue
      const value = this.next()
      if (!value || (value.t === 'word' && value.v === '>>')) break
      v.push({ key: key.v, value, s: key.s, e: value.e })
    }
    return { t: 'dict', v, s, e: this.pos }
  }

  /** Past the end of inline image data. The data is binary, so EI must look like an operator. */
  skipInlineImage() {
    const { b } = this
    for (let i = this.pos + 1; i < b.length - 1; i++) {
      if (b[i] !== 69 || b[i + 1] !== 73 || KIND[b[i - 1]] !== C.Space || (i + 2 < b.length && KIND[b[i + 2]] !== C.Space)) continue
      let text = true
      for (let k = i + 2; k < Math.min(b.length, i + 14); k++) if (b[k] > 126 || (b[k] < 32 && KIND[b[k]] !== C.Space)) text = false
      if (!text) continue
      this.pos = i + 2
      return
    }
    this.pos = b.length
  }
}

export function parseOps(bytes: Uint8Array): Op[] {
  const lx = new Lexer(bytes)
  const ops: Op[] = []
  let args: Tok[] = []
  for (let t = lx.next(); t; t = lx.next()) {
    if (t.t !== 'word' || t.v === 'true' || t.v === 'false' || t.v === 'null') {
      args.push(t)
      continue
    }
    if (t.v === 'ID') lx.skipInlineImage()
    ops.push({ op: t.v, args, s: args[0]?.s ?? t.s, e: lx.pos })
    args = []
  }
  return ops
}
