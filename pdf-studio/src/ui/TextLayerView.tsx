import { useEffect, useRef, useState } from 'react'
import { findInItems, type TextItem } from '../core/search'
import { type Page, totalRot } from '../core/types'
import { TextLayer } from '../services/pdfjs'
import { pageView } from '../services/pageDoc'
import { pageText } from '../state/actions'
import { useStore } from '../state/store'

interface Mark {
  rects: { x: number; y: number; w: number; h: number }[]
  n: number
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
      if (!stopped) setLayer({ divs: tl.textDivs, items })
    }
    // Not on every keystroke while text is being edited.
    const timer = setTimeout(() => load().catch((e) => !stopped && console.warn(e)), page.edits || page.flow ? 400 : 0)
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
    if (!layer || !query.trim()) return setMarks([])
    const box = host.current!.parentElement!.getBoundingClientRect()
    setMarks(
      findInItems(layer.items, query).map((hit, n) => ({
        n,
        rects: hit.flatMap(([i, from, to]) => {
          const node = layer.divs[i]?.firstChild
          if (!node) return []
          const range = document.createRange()
          range.setStart(node, Math.min(from, node.textContent!.length))
          range.setEnd(node, Math.min(to, node.textContent!.length))
          return [...range.getClientRects()].map((r) => ({
            x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width, h: r.height / box.height,
          }))
        }),
      })),
    )
  }, [layer, query])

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
