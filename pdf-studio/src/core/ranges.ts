/** "1-3, 5" for the pages that are on. */
export const listed = (on: boolean[]) => {
  const out: string[] = []
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue
    let j = i
    while (on[j + 1]) j++
    out.push(i === j ? `${i + 1}` : `${i + 1}-${j + 1}`)
    i = j
  }
  return out.join(', ')
}

/** "1-3, 5" → [[0,1,2],[4]]; null when anything is malformed or out of bounds. */
export function parseRanges(input: string, count: number): number[][] | null {
  const parts = input.split(',').map((s) => s.trim())
  const out: number[][] = []
  for (const part of parts) {
    const m = /^(\d+)(?:\s*[-~]\s*(\d+))?$/.exec(part)
    if (!m) return null
    const a = Number(m[1])
    const b = Number(m[2] ?? m[1])
    if (a < 1 || b > count || a > b) return null
    out.push(Array.from({ length: b - a + 1 }, (_, i) => a - 1 + i))
  }
  return out
}

export const chunk = (count: number, size: number) =>
  Array.from({ length: Math.ceil(count / size) }, (_, i) => Array.from({ length: Math.min(size, count - i * size) }, (_, k) => i * size + k))

/** Moves the selected items so they sit together before position `to` of the original list. */
export function moveItems<T>(items: T[], picked: (t: T) => boolean, to: number): T[] {
  const moving = items.filter(picked)
  if (!moving.length) return items
  const out = [...items.slice(0, to).filter((t) => !picked(t)), ...moving, ...items.slice(to).filter((t) => !picked(t))]
  return out.every((t, i) => t === items[i]) ? items : out
}
