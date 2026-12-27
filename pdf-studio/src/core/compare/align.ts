/** Pairs up two sequences: for each item of `a` its partner in `b`, or -1. Partners keep their order. */
export function align(a: Int32Array, b: Int32Array): Int32Array {
  const out = new Int32Array(a.length).fill(-1)
  /** Up to this many cells, the best pairing is worked out exactly. */
  const EXACT = 1e6
  const work: [number, number, number, number, number][] = [[0, a.length, 0, b.length, 0]]
  const STEPS = [16, 8, 4, 2, 1]
  while (work.length) {
    let [a0, a1, b0, b1, level] = work.pop()!
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out[a0++] = b0++
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) out[--a1] = --b1
    const cells = (a1 - a0) * (b1 - b0)
    if (!cells) continue
    if (cells <= EXACT) {
      exact(a, b, a0, a1, b0, b1, out)
      continue
    }
    // Long stretches: runs that occur just once on both sides hold everything else in place.
    let found: [number, number][] = []
    while (level < STEPS.length && !(found = anchors(a, b, a0, a1, b0, b1, STEPS[level])).length) level++
    if (!found.length) {
      if (cells <= EXACT * 16) exact(a, b, a0, a1, b0, b1, out)
      continue
    }
    let [ca, cb] = [a0, b0]
    for (let [i, j] of found) {
      if (i < ca || j < cb) continue
      work.push([ca, i, cb, j, level])
      while (i < a1 && j < b1 && a[i] === b[j]) out[i++] = j++
      ;[ca, cb] = [i, j]
    }
    work.push([ca, a1, cb, b1, level])
  }
  return out
}

function anchors(a: Int32Array, b: Int32Array, a0: number, a1: number, b0: number, b1: number, k: number): [number, number][] {
  const once = (s: Int32Array, from: number, to: number) => {
    const at = new Map<string, number>()
    for (let i = from; i + k <= to; i++) {
      const key = s.subarray(i, i + k).join()
      at.set(key, at.has(key) ? -1 : i)
    }
    return at
  }
  const there = once(b, b0, b1)
  const pairs: [number, number][] = []
  for (const [key, i] of once(a, a0, a1)) {
    const j = there.get(key)
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j])
  }
  // The longest chain that goes forward in both.
  const tails: number[] = []
  const prev = new Int32Array(pairs.length).fill(-1)
  pairs.forEach(([, j], n) => {
    let [lo, hi] = [0, tails.length]
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pairs[tails[mid]][1] < j) lo = mid + 1
      else hi = mid
    }
    if (lo) prev[n] = tails[lo - 1]
    tails[lo] = n
  })
  const out: [number, number][] = []
  for (let n = tails.length ? tails[tails.length - 1] : -1; n >= 0; n = prev[n]) out.push(pairs[n])
  return out.reverse()
}

/** Longest common subsequence that prefers a few long runs to many short ones. */
function exact(a: Int32Array, b: Int32Array, a0: number, a1: number, b0: number, b1: number, out: Int32Array) {
  const [n, m] = [a1 - a0, b1 - b0]
  /** 1 up, 2 left, 3 pair. */
  const trace = new Uint8Array((n + 1) * (m + 1))
  let last = new Float64Array(m + 1)
  let now = new Float64Array(m + 1)
  for (let i = 1; i <= n; i++) {
    const row = i * (m + 1)
    for (let j = 1; j <= m; j++) {
      let [best, how] = last[j] >= now[j - 1] ? [last[j], 1] : [now[j - 1], 2]
      if (a[a0 + i - 1] === b[b0 + j - 1]) {
        const v = last[j - 1] + 2 + (trace[row - m - 1 + j - 1] === 3 ? 1 : 0)
        if (v > best) [best, how] = [v, 3]
      }
      now[j] = best
      trace[row + j] = how
    }
    ;[last, now] = [now, last]
  }
  for (let i = n, j = m; i && j; ) {
    const how = trace[i * (m + 1) + j]
    if (how === 3) out[a0 + --i] = b0 + --j
    else if (how === 1) i--
    else j--
  }
}
