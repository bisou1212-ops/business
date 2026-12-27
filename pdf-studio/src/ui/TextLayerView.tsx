import { useEffect, useRef, useState } from 'react'
import { apply, applyVec, frameToView, rotatedSize } from '../core/geometry'
import { findInItems, type TextItem } from '../core/search'
import { type Page, totalRot } from '../core/types'
import { TextLayer } from '../services/pdfjs'
import { pageView } from '../services/pageDoc'
import { boxesWith, pageText } from '../state/actions'
import { useStore } from '../state/store'

interface Mark {
  rects: { x: number; y: number; w: number; h: number }[]
  n: number
}

/** Recognised text on a tilted scan is stored level, in steps. Here it can follow the lines of the picture. */
function tilt(page: Page, divs: HTMLElement[], items: TextItem[], toView: (x: number, y: number) => [number, number]) {
  const ocr = page.ocr!
  const m = frameToView(ocr.frame, totalRot(page), page.width, page.height)
  const lines = ocr.lines.flatMap((l) => {
    const last = l.words.at(-1)
    const dir = applyVec(m, [Math.cos(l.angle), Math.sin(l.angle)])
    return last ? [{ at: apply(m, [l.x, l.y]), dir, size: l.size, width: last.x + last.w }] : []
  })
  divs.forEach((div, i) => {
    const t = items[i]?.transform
    if (!t || !items[i].str.trim()) return
    const [x, y] = toView(t[4], t[5])
    let near = 0.6
    for (const l of lines) {
      const [dx, dy] = [x - l.at[0], y - l.at[1]]
      const [along, off] = [dx * l.dir[0] + dy * l.dir[1], Math.abs(dy * l.dir[0] - dx * l.dir[1]) / l.size]
      if (off >= near || along < -l.size || along > l.width) continue
      near = off
      // The whole layer is turned with the page.
      div.style.setProperty('--rotate', `${(Math.atan2(l.dir[1], l.dir[0]) * 180) / Math.PI - totalRot(page)}deg`)
    }
  })
}

/** Selectable text plus search matches. */
export function TextLayerView({ page, pxPerPt, selectable }: { page: Page; pxPerPt: number; selectable: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [layer, setLayer] = useState<{ divs: HTMLElement[]; items: TextItem[] } | null>(null)
  const [marks, setMarks] = useState<Mark[]>([])
  const rotation = totalRot(page)
  const { src, index } = page
  const query = useStore((s) => (s.search.open ? s.search.query : ''))
  const active = useStore((s) => {
    const h = s.search.hits[s.search.at]
    return h?.page === page.id ? h.n : -1
  })

  useEffect(() => {
    const el = host.current!
    if (!src && !page.flow && !page.ocr) return
    let stopped = false
    let tl: TextLayer | null = null
    const load = async () => {
      const { pdf, index: at } = await pageView(page)
      const p = await pdf.getPage(at + 1)
      const items = await pageText(page)
      if (stopped) return
      tl = new TextLayer({ textContentSource: p.streamTextContent(), container: el, viewport: p.getViewport({ scale: 1 / p.userUnit, rotation }) } as never)
      await tl.render()
      if (stopped) return
      if (page.ocr) tilt(page, tl.textDivs, items, (x, y) => p.getViewport({ scale: 1 / p.userUnit, rotation }).convertToViewportPoint(x, y) as [number, number])
      setLayer({ divs: tl.textDivs, items })
    }
    // Not on every keystroke while text is being edited.
    const timer = setTimeout(() => load().catch((e) => !stopped && console.warn(e)), page.edits || page.flow || (page.ocr && !page.ocr.stored) ? 400 : 0)
    return () => {
      stopped = true
      clearTimeout(timer)
      tl?.cancel()
      el.replaceChildren()
      setLayer(null)
    }
    // Text depends only on the source page and rotation, not on added objects.
  }, [src, index, rotation, page.edits, page.flow, page.ocr])

  useEffect(() => {
    if (!query.trim()) return setMarks([])
    // A page with text of its own is searched when that has been read.
    if (!layer && (src || page.flow || page.ocr)) return setMarks([])
    let gone = false
    const box = host.current!.parentElement!.getBoundingClientRect()
    const items = layer?.items ?? []
    const own = findInItems(items, query).map((hit, n) => ({
        n,
        rects: hit.flatMap(([i, from, to]) => {
          const node = layer!.divs[i]?.firstChild
          if (!node) return []
          const range = document.createRange()
          range.setStart(node, Math.min(from, node.textContent!.length))
          range.setEnd(node, Math.min(to, node.textContent!.length))
          return [...range.getClientRects()].map((r) => ({
            x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width, h: r.height / box.height,
          }))
        }),
      }))
    setMarks(own)
    const [w, h] = rotatedSize(rotation, page.width, page.height)
    boxesWith(page, query).then((extra) => {
      if (!gone && extra.length) setMarks([...own, ...extra.map((b, i) => ({ n: own.length + i, rects: [{ x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h }] }))])
    }, () => {})
    return () => void (gone = true)
  }, [layer, query, page])

  useEffect(() => {
    if (active >= 0) host.current?.parentElement?.querySelector('[data-hit=active]')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [active, marks])

  return (
    <>
      <div
        ref={host}
        className="textLayer"
        style={{ '--total-scale-factor': pxPerPt, '--scale-round-x': '1px', '--scale-round-y': '1px', ...(selectable ? {} : { pointerEvents: 'none', userSelect: 'none' }) } as React.CSSProperties}
      />
      {marks.map((m) =>
        m.rects.map((r, i) => (
          <div
            key={`${m.n}-${i}`}
            data-hit={m.n === active ? 'active' : 'other'}
            className="pointer-events-none absolute rounded-xs mix-blend-multiply"
            style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%`, background: m.n === active ? '#ff9f43' : '#ffe58a' }}
          />
        )),
      )}
    </>
  )
}
