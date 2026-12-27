/** Element of an XML file. Names have no prefix; attributes keep only `r:`, which tells references from plain ids. */
export interface El {
  name: string
  attrs: Record<string, string>
  kids: (El | string)[]
}

const MAX_DEPTH = 600
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) =>
  s.includes('&') ? s.replace(/&(#x?[\da-fA-F]+|\w+);/g, (all, e: string) => {
    if (e[0] !== '#') return NAMED[e] ?? all
    const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  }) : s
const local = (s: string) => s.slice(s.indexOf(':') + 1)

/** Reads XML as Office writes it. Entities of its own and document types are not supported, on purpose. */
export function parseXml(text: string): El {
  const root: El = { name: '', attrs: {}, kids: [] }
  const open = [root]
  const re = /<(?:!--[\s\S]*?-->|\?[\s\S]*?\?>|!\[CDATA\[([\s\S]*?)\]\]>|!DOCTYPE[^>]*>|\/([^\s>]+)\s*>|([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>)/g
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const top = open[open.length - 1]
    if (m.index > last) top.kids.push(decode(text.slice(last, m.index).replace(/\r\n?/g, '\n')))
    last = re.lastIndex
    if (m[1] !== undefined) top.kids.push(m[1])
    else if (m[2] !== undefined) {
      if (open.length > 1) open.pop()
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {}
      for (const [, k, a, b] of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[k.startsWith('r:') ? k : local(k)] = decode(a ?? b)
      const el: El = { name: local(m[3]), attrs, kids: [] }
      top.kids.push(el)
      if (!m[5] && open.push(el) > MAX_DEPTH) throw new Error('nested too deeply')
    }
  }
  return choose(root)
}

/** Newer features come with a replacement for older programs. What is drawn here is mostly in the first choice. */
function choose(root: El): El {
  const walk = (el: El) => {
    if (el.kids.some((k) => typeof k !== 'string' && k.name === 'AlternateContent'))
      el.kids = el.kids.flatMap((k) => {
        if (typeof k === 'string' || k.name !== 'AlternateContent') return [k]
        const pick = kids(k, 'Choice').find((c) => /^(wps|wpg|wpc|a14|p14|x14|cx1|v)$/.test(c.attrs.Requires ?? '') && c.attrs.Requires !== 'cx1') ?? kid(k, 'Fallback')
        return pick ? pick.kids : []
      })
    for (const k of el.kids) if (typeof k !== 'string') walk(k)
  }
  walk(root)
  return root
}

export const kids = (el: El | null | undefined, name?: string): El[] => (el ? el.kids.filter((k): k is El => typeof k !== 'string' && (!name || k.name === name)) : [])
export const kid = (el: El | null | undefined, name: string): El | null => (el?.kids.find((k) => typeof k !== 'string' && k.name === name) as El | undefined) ?? null
/** First element down a path such as `spPr/xfrm/off`. */
export const at = (el: El | null | undefined, path: string): El | null => path.split('/').reduce<El | null>((e, n) => kid(e, n), el ?? null)
export const textOf = (el: El | null | undefined): string => (el ? el.kids.map((k) => (typeof k === 'string' ? k : textOf(k))).join('') : '')
export function* deep(el: El | null | undefined, name: string): Generator<El> {
  for (const k of kids(el)) {
    if (k.name === name) yield k
    yield* deep(k, name)
  }
}
/** Value of a switch such as `<b/>` or `<b val="0"/>`; undefined when it is not there. */
export const flag = (el: El | null | undefined, name: string): boolean | undefined => {
  const k = kid(el, name)
  return k ? !/^(0|false|off|none)$/.test(k.attrs.val ?? '') : undefined
}
export const num = (v: string | undefined | null): number | undefined => {
  const n = v == null || v === '' ? NaN : Number(v)
  return Number.isFinite(n) ? n : undefined
}
/** Number of an attribute, or `or`. */
export const n = (el: El | null | undefined, key: string, or = 0): number => num(el?.attrs[key]) ?? or
