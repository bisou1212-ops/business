export const BUILTIN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '₩#,##0;-₩#,##0', 6: '₩#,##0;[Red]-₩#,##0', 7: '₩#,##0.00;-₩#,##0.00', 8: '₩#,##0.00;[Red]-₩#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm',
  27: 'yyyy"年" mm"月" dd"日"', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"', 32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"', 37: '#,##0;-#,##0', 38: '#,##0;[Red]-#,##0', 39: '#,##0.00;-#,##0.00', 40: '#,##0.00;[Red]-#,##0.00',
  41: '_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-₩* #,##0_-;-₩* #,##0_-;_-₩* "-"_-;_-@_-', 43: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-', 44: '_-₩* #,##0.00_-;-₩* #,##0.00_-;_-₩* "-"??_-;_-@_-',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@', 57: 'yyyy"년" mm"월" dd"일"', 58: 'mm-dd',
}
export interface Formatted {
  text: string
  color?: string
  /** Where the text is stretched to the width of the cell. */
  fill?: number
}
const COLORS: Record<string, string> = { black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00ff00', magenta: '#ff00ff', red: '#ff0000', white: '#ffffff', yellow: '#ffff00', 검정: '#000000', 파랑: '#0000ff', 녹색: '#00ff00', 빨강: '#ff0000' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A number the way Excel shows it without a format: up to 11 characters. */
export function general(v: number): string {
  if (!Number.isFinite(v)) return '#NUM!'
  const a = Math.abs(v)
  if (a && (a >= 1e11 || a < 1e-9)) return exponent(v, 5)
  const whole = Math.trunc(a).toString().length
  return String(+v.toFixed(Math.max(0, Math.min(9, 10 - whole))))
}
const exponent = (v: number, digits: number) => {
  const [m, e] = v.toExponential(digits).split('e')
  return `${m.includes('.') ? m.replace(/\.?0+$/, '') : m}E${e[0]}${e.slice(1).padStart(2, '0')}`
}

type Token = { t: 'lit' | 'date' | 'digit' | 'point' | 'comma' | 'percent' | 'exp' | 'text' | 'general' | 'fill' | 'elapsed' | 'ampm' | 'slash'; v: string }
interface Section {
  tokens: Token[]
  color?: string
  when?: (v: number) => boolean
}
const cache = new Map<string, Section[]>()

function parse(format: string): Section[] {
  const known = cache.get(format)
  if (known) return known
  const out: Section[] = []
  let s: Section = { tokens: [] }
  const add = (t: Token['t'], v: string) => {
    const last = s.tokens[s.tokens.length - 1]
    if (last?.t === t && t === 'lit') last.v += v
    else s.tokens.push({ t, v })
  }
  for (let i = 0; i < format.length; i++) {
    const c = format[i]
    const rest = format.slice(i)
    let m: RegExpExecArray | null
    if (c === ';') {
      out.push(s)
      s = { tokens: [] }
    } else if (c === '"') {
      const end = format.indexOf('"', i + 1)
      add('lit', format.slice(i + 1, end < 0 ? undefined : end))
      i = end < 0 ? format.length : end
    } else if (c === '\\') add('lit', format[++i] ?? '')
    else if (c === '_') {
      add('lit', ' ')
      i++
    } else if (c === '*') s.tokens.push({ t: 'fill', v: format[++i] ?? ' ' })
    else if (c === '[' && (m = /^\[([^\]]*)\]/.exec(rest))) {
      i += m[0].length - 1
      const b = m[1]
      const cond = /^(<=|>=|<>|<|>|=)(-?[\d.]+)$/.exec(b)
      if (cond) {
        const n = Number(cond[2])
        s.when = { '<': (v: number) => v < n, '>': (v: number) => v > n, '<=': (v: number) => v <= n, '>=': (v: number) => v >= n, '=': (v: number) => v === n, '<>': (v: number) => v !== n }[cond[1]]
      } else if (/^[hms]+$/i.test(b)) add('elapsed', b.toLowerCase())
      else if (b[0] === '$') add('lit', b.slice(1).split('-')[0])
      else if (COLORS[b.toLowerCase()]) s.color = COLORS[b.toLowerCase()]
    } else if ((m = /^(AM\/PM|A\/P|오전\/오후)/i.exec(rest))) {
      add('ampm', m[0])
      i += m[0].length - 1
    } else if ((m = /^general/i.exec(rest)) || (m = /^G\/표준/.exec(rest))) {
      add('general', '')
      i += m[0].length - 1
    } else if ((m = /^E[+-]/i.exec(rest))) {
      add('exp', m[0])
      i++
    } else if ((m = /^(y+|m+|d+|h+|s+|a{3,}|g+(?=e)|e+)/i.exec(rest))) {
      add('date', m[0].toLowerCase())
      i += m[0].length - 1
    } else if ('0#?'.includes(c)) add('digit', c)
    else if (c === '.') add('point', c)
    else if (c === ',') add('comma', c)
    else if (c === '%') add('percent', c)
    else if (c === '@') add('text', c)
    else if (c === '/') add('slash', c)
    else add('lit', c)
  }
  out.push(s)
  cache.set(format, out)
  return out
}

export function formatValue(value: number | string | boolean, format: string, date1904 = false): Formatted {
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' }
  const sections = parse(format || 'General')
  if (typeof value === 'string') {
    const s = sections.length > 3 ? sections[3] : sections.find((x) => x.tokens.some((t) => t.t === 'text'))
    if (!s) return { text: value }
    return { text: s.tokens.map((t) => (t.t === 'text' ? value : t.t === 'lit' ? t.v : '')).join(''), color: s.color }
  }
  let s: Section
  let v = value
  const conditional = sections.some((x) => x.when)
  if (conditional) {
    s = sections.find((x) => x.when?.(value)) ?? sections.find((x) => !x.when) ?? sections[0]
    if (s.when && value < 0) v = Math.abs(value)
  } else if (value < 0 && sections.length > 1) [s, v] = [sections[1], -value]
  else s = value === 0 && sections.length > 2 ? sections[2] : sections[0]
  if (!s.tokens.length) return { text: '', color: s.color }
  const has = (t: Token['t']) => s.tokens.some((x) => x.t === t)
  if (has('date') || has('elapsed')) return { text: date(v, s.tokens, date1904), color: s.color }
  if (has('general')) return { ...join(s.tokens.map((t) => (t.t === 'general' ? general(v) : t.t === 'lit' ? t.v : ''))), color: s.color }
  if (!has('digit')) return { ...number('', s.tokens, v < 0 && !!s.tokens.length), color: s.color }
  return { ...number(null, s.tokens, false, v), color: s.color }
}
const join = (parts: string[]): Formatted => ({ text: parts.join('') })

function number(given: string | null, tokens: Token[], minus: boolean, v = 0): Formatted {
  let text = ''
  let fill: number | undefined
  if (given !== null) {
    for (const t of tokens) {
      if (t.t === 'fill') fill = text.length
      else if (t.t === 'lit' || t.t === 'percent' || t.t === 'slash') text += t.v
    }
    return { text: (minus ? '-' : '') + text, fill }
  }
  const slash = tokens.findIndex((t) => t.t === 'slash')
  if (slash > 0 && tokens[slash - 1].t === 'digit') return fraction(v, tokens, slash)
  const first = tokens.findIndex((t) => t.t === 'digit')
  let last = tokens.length - 1
  while (tokens[last].t !== 'digit') last--
  const point = tokens.findIndex((t) => t.t === 'point')
  const exp = tokens.findIndex((t) => t.t === 'exp')
  const digits = (from: number, to: number) => tokens.slice(from, to).filter((t) => t.t === 'digit').map((t) => t.v)
  const stop = exp < 0 ? tokens.length : exp
  const whole = digits(0, point < 0 ? stop : point)
  const part = point < 0 ? [] : digits(point, stop)
  v *= 100 ** tokens.filter((t) => t.t === 'percent').length
  // Commas after the last digit divide by a thousand each; others separate thousands.
  let end = last + 1
  while (tokens[end]?.t === 'comma') {
    v /= 1000
    end++
  }
  const group = tokens.slice(0, last).some((t) => t.t === 'comma')
  let power = 0
  if (exp >= 0 && v) {
    const step = Math.max(1, whole.length)
    power = Math.floor(Math.log10(Math.abs(v)) / step) * step
    if (whole.length <= 1) power = Math.floor(Math.log10(Math.abs(v)))
    v /= 10 ** power
  }
  const neg = v < 0
  const rounded = roundHalf(Math.abs(v), part.length)
  let [a, b = ''] = rounded.split('.')
  let used = part.length
  while (used && part[used - 1] !== '0' && (b[used - 1] ?? '0') === '0') used--
  b = b.slice(0, used)
  const need = whole.filter((c) => c === '0').length
  if (a === '0' && !need) a = ''
  a = a.padStart(need, '0')
  const spaces = Math.max(0, whole.filter((c) => c !== '#').length - a.length)
  if (group) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  a = ' '.repeat(spaces) + a
  const isZero = !/[1-9]/.test(a + b)
  // Letters between the digits, as in 000-0000, are kept in place when the digits allow it.
  const mixed = point < 0 && exp < 0 && tokens.slice(first, last).some((t) => t.t === 'lit')
  if (mixed) {
    const list = [...a.replaceAll(',', '')]
    const slots = tokens.filter((t) => t.t === 'digit').length
    const extra = list.splice(0, Math.max(0, list.length - slots)).join('')
    let skip = slots - list.length
    let started = false
    for (const t of tokens) {
      if (t.t === 'digit') {
        if (skip-- > 0) continue
        text += (started ? '' : extra) + (list.shift() ?? '')
        started = true
      } else if (t.t === 'lit') text += t.v
      else if (t.t === 'fill') fill = text.length
    }
    return { text: (neg && !isZero ? '-' : '') + text, fill }
  }
  let done = false
  tokens.forEach((t, i) => {
    if (t.t === 'digit' && !done && (i === first || exp < 0)) {
      text += a + (point >= 0 && (b || part.length) ? `.${b}` : '')
      done = true
    } else if (t.t === 'exp') {
      const n = digits(exp, tokens.length).length
      text += `E${power < 0 ? '-' : t.v[1] === '+' ? '+' : ''}${String(Math.abs(power)).padStart(n, '0')}`
    } else if (t.t === 'lit' || t.t === 'percent') text += t.v
    else if (t.t === 'fill') fill = text.length
    else if (t.t === 'point' && !done && first > i) {
      text += `${a}.${b}`
      done = true
    }
  })
  const sign = neg && !isZero ? '-' : ''
  return { text: sign + text, fill: fill === undefined ? undefined : fill + sign.length }
}
function roundHalf(v: number, digits: number) {
  if (v >= 1e21) return BigInt(Math.round(v)).toString()
  const [m, e = '0'] = String(v).split('e')
  const shifted = Math.round(Number(`${m}e${Number(e) + digits}`))
  const back = Number.isFinite(shifted) && shifted < 1e21 ? Number(`${shifted}e-${digits}`) : v
  return back.toFixed(Math.min(100, digits))
}
function fraction(v: number, tokens: Token[], slash: number): Formatted {
  const whole = tokens.slice(0, slash).some((t, i) => t.t === 'lit' && tokens.slice(0, i).some((x) => x.t === 'digit'))
  let size = 0
  for (let i = slash + 1; tokens[i]?.t === 'digit'; i++) size++
  const fixed = Number(tokens.slice(slash + 1).filter((t) => t.t === 'lit').map((t) => t.v).join('').trim())
  const a = Math.abs(v)
  const base = whole ? Math.floor(a) : 0
  let best = [0, 1]
  if (fixed > 0) best = [Math.round((a - base) * fixed), fixed]
  else {
    let error = Infinity
    for (let d = 1; d < 10 ** Math.max(1, size); d++) {
      const n = Math.round((a - base) * d)
      const off = Math.abs(a - base - n / d)
      if (off < error - 1e-12) [best, error] = [[n, d], off]
    }
  }
  const sum = best[0] === best[1] ? base + 1 : base
  const part = best[0] && best[0] !== best[1] ? `${best[0]}/${best[1]}` : ''
  return { text: (v < 0 ? '-' : '') + ([whole && (sum || !part) ? String(sum) : '', part].filter(Boolean).join(' ') || '0') }
}

/** Parts of a date counted in days from 1900. */
export function dateParts(v: number, date1904 = false) {
  if (date1904) v += 1462
  const total = Math.round((v % 1) * 86400 * 1000) / 1000
  let day = Math.floor(v)
  let seconds = total
  if (Math.round(total) >= 86400) [day, seconds] = [day + 1, 0]
  // Excel counts a 29 February 1900 that never was.
  const d = new Date(Date.UTC(1899, 11, day < 61 ? 31 : 30) + day * 86400000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay(), s: seconds }
}
function date(v: number, tokens: Token[], date1904: boolean) {
  if (v < 0) return '#'.repeat(8)
  const fine = tokens.findIndex((t, i) => t.t === 'point' && tokens[i + 1]?.t === 'digit' && /s/.test(tokens[i - 1]?.v ?? ''))
  const digits = fine < 0 ? 0 : tokens.slice(fine + 1).findIndex((t) => t.t !== 'digit')
  const frac = fine < 0 ? 0 : digits < 0 ? tokens.length - fine - 1 : digits
  const p = dateParts(v, date1904)
  const sec = frac ? Math.floor(p.s) : Math.round(p.s)
  const [h, mi, se] = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
  const half = tokens.some((t) => t.t === 'ampm')
  const pad = (n: number, len: number) => String(n).padStart(len > 1 ? 2 : 1, '0')
  let out = ''
  tokens.forEach((t, i) => {
    if (t.t === 'lit' || t.t === 'slash' || t.t === 'comma') out += t.v
    else if (t.t === 'ampm') out += t.v[0] === '오' ? (h < 12 ? '오전' : '오후') : t.v.length > 3 ? (h < 12 ? 'AM' : 'PM') : h < 12 ? 'A' : 'P'
    else if (t.t === 'elapsed') {
      const all = Math.round(v * 86400)
      out += String(t.v[0] === 'h' ? Math.floor(all / 3600) : t.v[0] === 'm' ? Math.floor(all / 60) : all).padStart(t.v.length, '0')
    } else if (t.t === 'point' && i === fine) out += '.' + String(Math.floor((p.s % 1) * 10 ** frac + 1e-6)).padStart(frac, '0')
    else if (t.t === 'point') out += '.'
    else if (t.t === 'date') {
      const len = t.v.length
      const near = (dir: 1 | -1) => {
        for (let k = i + dir; k >= 0 && k < tokens.length; k += dir) if (tokens[k].t === 'date' || tokens[k].t === 'elapsed') return tokens[k].v[0]
        return ''
      }
      switch (t.v[0]) {
        case 'y': out += len > 2 ? String(p.y) : String(p.y % 100).padStart(2, '0'); break
        case 'e': out += String(p.y); break
        case 'm':
          if (len < 3 && (near(-1) === 'h' || near(1) === 's')) out += pad(mi, len)
          else out += len > 4 ? MONTHS[p.m - 1][0] : len === 4 ? MONTHS[p.m - 1] : len === 3 ? MONTHS[p.m - 1].slice(0, 3) : pad(p.m, len)
          break
        case 'd': out += len > 3 ? DAYS[p.w] : len === 3 ? DAYS[p.w].slice(0, 3) : pad(p.d, len); break
        case 'a': out += '일월화수목금토'[p.w] + (len > 3 ? '요일' : ''); break
        case 'h': out += pad(half ? h % 12 || 12 : h, len); break
        case 's': out += pad(se, len); break
      }
    }
  })
  return out
}
