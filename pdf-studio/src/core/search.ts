export interface TextItem {
  str: string
  hasEOL: boolean
  transform?: number[]
}
/** A match as pieces of text items: [item, from, to]. */
export type Hit = [item: number, from: number, to: number][]

const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Case-insensitive; a match may continue across a line break. */
export function findInItems(items: TextItem[], query: string): Hit[] {
  const chars = [...query.trim().normalize('NFC')]
  if (!chars.length) return []
  const re = new RegExp(chars.map((c, i) => (/\s/.test(c) ? (/\s/.test(chars[i - 1]) ? '' : '\\s+') : escape(c))).filter(Boolean).join('\\n?').replaceAll('\\n?\\s+\\n?', '\\s+'), 'giu')
  let text = ''
  const starts: number[] = []
  for (const it of items) {
    starts.push(text.length)
    text += it.str + (it.hasEOL ? '\n' : '')
  }
  const hits: Hit[] = []
  let k = 0
  for (const m of text.matchAll(re)) {
    const end = m.index + m[0].length
    while (k + 1 < starts.length && starts[k + 1] <= m.index) k++
    const hit: Hit = []
    for (let i = k; i < items.length && starts[i] < end; i++) {
      const from = Math.max(0, m.index - starts[i])
      const to = Math.min(items[i].str.length, end - starts[i])
      if (to > from) hit.push([i, from, to])
    }
    if (hit.length) hits.push(hit)
  }
  return hits
}
