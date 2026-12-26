import type { MarkupObj } from '../core/types'
import { totalRot, uid } from '../core/types'
import { tr } from '../state/i18n'
import { activeDoc, edit, get, selectObject, toast } from '../state/store'

type R = [number, number, number, number]

/** Joins the pieces of a line so each line gets one bar. */
export function mergeLines(rects: R[]): R[] {
  const out: R[] = []
  for (const r of rects) {
    if (r[2] < 0.5 || r[3] < 0.5) continue
    const last = out[out.length - 1]
    if (last) {
      const overlap = Math.min(last[1] + last[3], r[1] + r[3]) - Math.max(last[1], r[1])
      const small = Math.min(last[3], r[3])
      const gap = Math.max(last[0], r[0]) - Math.min(last[0] + last[2], r[0] + r[2])
      if (overlap > small * 0.6 && gap < small * 1.5) {
        const x = Math.min(last[0], r[0])
        const y = Math.min(last[1], r[1])
        out[out.length - 1] = [x, y, Math.max(last[0] + last[2], r[0] + r[2]) - x, Math.max(last[1] + last[3], r[1] + r[3]) - y]
        continue
      }
    }
    out.push(r)
  }
  return out
}

/** Turns the current text selection into highlight, underline or strikeout; it may span pages. */
export function markSelection(type: MarkupObj['type'], quiet = false) {
  const doc = activeDoc()
  const sel = getSelection()
  if (!doc || doc.locked) return
  const added = new Map<string, MarkupObj>()
  if (sel && !sel.isCollapsed && sel.rangeCount) {
    const range = sel.getRangeAt(0)
    for (const el of document.querySelectorAll<HTMLElement>('[data-page]')) {
      const layer = el.querySelector('.textLayer')
      const page = doc.pages.find((p) => p.id === el.dataset.page)
      if (!layer || !page || !range.intersectsNode(layer)) continue
      const box = el.getBoundingClientRect()
      const k = (totalRot(page) % 180 ? page.height : page.width) / box.width
      const rects: R[] = []
      const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!range.intersectsNode(n) || !n.textContent?.trim()) continue
        const part = document.createRange()
        part.setStart(n, n === range.startContainer ? range.startOffset : 0)
        part.setEnd(n, n === range.endContainer ? range.endOffset : n.textContent.length)
        for (const r of part.getClientRects()) rects.push([(r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k])
      }
      const lines = mergeLines(rects)
      if (!lines.length) continue
      const x = Math.min(...lines.map((r) => r[0]))
      const y = Math.min(...lines.map((r) => r[1]))
      const { style } = get()
      added.set(page.id, {
        id: uid(), type, frame: totalRot(page), opacity: 1, color: type === 'highlight' ? style.highlight : style.line, rects: lines,
        x, y, w: Math.max(...lines.map((r) => r[0] + r[2])) - x, h: Math.max(...lines.map((r) => r[1] + r[3])) - y,
      })
    }
  }
  if (!added.size) {
    if (!quiet) toast(tr('noSelection'))
    return
  }
  edit((pages) => pages.map((p) => (added.has(p.id) ? { ...p, objects: [...p.objects, added.get(p.id)!] } : p)))
  sel!.removeAllRanges()
  if (get().tool === 'select' && added.size === 1) {
    const [[page, o]] = added
    selectObject({ page, id: o.id })
  }
}
