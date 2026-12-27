import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { rotatedSize } from '../core/geometry'
import type { MarkupObj, Page } from '../core/types'
import { isRead, totalRot } from '../core/types'
import { useT } from '../state/i18n'
import { type Doc, get, patchDoc, selectObject, set, useDoc, useStore } from '../state/store'
import { setViewPlace } from '../services/viewPlace'
import { markSelection } from './markup'
import { MarkLayer } from './MarkLayer'
import { WatermarkLayer } from './WatermarkLayer'
import { shownBox, shownSize } from '../core/trim'
import { Sheet } from './Sheet'
import { StaticObjects } from './Shape'
import { FillLayer } from './FillLayer'
import { FormLayer } from './FormLayer'
import { ObjectLayer } from './ObjectLayer'
import { PageCanvas } from './PageCanvas'
import { PictureLayer } from './PictureLayer'
import { TextEditLayer } from './TextEditLayer'
import { TextLayerView } from './TextLayerView'

/** CSS pixels per point at 100 %. */
const PX = 96 / 72
const GAP = 14
const PAD = 18
export const clampZoom = (z: number) => Math.min(6, Math.max(0.1, z))

export const setZoom = (scale: number) => set({ zoom: { mode: 'custom', scale: clampZoom(scale) } })
/** The scale on screen right now, whatever the zoom mode. */
export let liveScale = 1

export function Viewer({ doc }: { doc: Doc }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [scroll, setScroll] = useState(0)
  const zoom = useStore((s) => s.zoom)
  const tool = useStore((s) => s.tool)
  const jump = useStore((s) => s.jump)
  // Its properties window may reach over the next page.
  const textPage = useStore((s) => s.textEdit?.page)
  const picturePage = useStore((s) => s.picture?.page)
  /** Set by jumps so that a page too short to reach the top still counts as current. */
  const pinned = useRef<{ top: number } | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)

  const sizes = useMemo(() => doc.pages.map(shownSize), [doc.pages])
  const widest = useMemo(() => Math.max(...sizes.map((s) => s[0])), [sizes])
  const current = sizes[doc.current] ?? sizes[0]
  const room = Math.max(50, size.w - PAD * 2)
  const scale =
    zoom.mode === 'width' ? clampZoom(room / widest / PX) : zoom.mode === 'page' ? clampZoom(Math.min(room / current[0], (size.h - PAD * 2) / current[1]) / PX) : zoom.scale
  const px = scale * PX
  liveScale = scale

  const layout = useMemo(() => {
    const tops: number[] = []
    let y = PAD
    for (const [, h] of sizes) {
      tops.push(y)
      y += h * px + GAP
    }
    return { tops, height: y - GAP + PAD, width: Math.max(size.w, widest * px + PAD * 2) }
  }, [sizes, px, widest, size.w])
  const last = useRef({ layout, px, doc: doc.id })

  useLayoutEffect(() => {
    const el = box.current!
    const observe = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    observe()
    const ro = new ResizeObserver(observe)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Keep the same spot of the page under the pointer (or the middle of the window) when zooming.
  useLayoutEffect(() => {
    const el = box.current!
    const prev = last.current
    last.current = { layout, px, doc: doc.id }
    if (prev.doc !== doc.id || prev.px === px) return
    const at = pointer.current ?? { x: el.clientWidth / 2, y: 0 }
    pointer.current = null
    const y = el.scrollTop + at.y
    const i = pageAt(prev.layout.tops, y)
    const inside = (y - prev.layout.tops[i]) / prev.px
    el.scrollTop = layout.tops[i] + (inside < 0 ? inside * prev.px : inside * px) - at.y
    const fromCentre = (el.scrollLeft + at.x - prev.layout.width / 2) / prev.px
    el.scrollLeft = layout.width / 2 + fromCentre * px - at.x
    if (pinned.current) pinned.current = { top: el.scrollTop }
  }, [layout, px, doc.id])

  const show = useCallback((index: number, down = 0) => {
    const el = box.current!
    const top = last.current.layout.tops[index]
    if (top === undefined) return
    el.scrollTop = top - PAD + down * last.current.px
    pinned.current = { top: el.scrollTop }
    setScroll(el.scrollTop)
  }, [])

  useLayoutEffect(() => {
    const el = box.current!
    show(doc.current)
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
    // Only when switching documents; `current` changes while scrolling.
  }, [doc.id, show, size.w > 0])

  // A layout effect, so that it runs before a search match scrolls itself into view.
  useLayoutEffect(() => {
    if (!jump.seq) return
    patchDoc(doc.id, { current: jump.index })
    show(jump.index, jump.top)
  }, [jump])

  useEffect(() => setViewPlace(() => {
    const d = get().docs.find((x) => x.id === last.current.doc)
    const index = d?.current ?? 0
    const { tops } = last.current.layout
    return { index, top: Math.max(0, (box.current!.scrollTop + PAD - (tops[index] ?? 0)) / last.current.px) }
  }), [])

  // Wheel must be registered by hand to be able to stop the browser's own zoom.
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top }
      setZoom(liveScale * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.003))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const onScroll = () => {
    const el = box.current!
    setScroll(el.scrollTop)
    if (pinned.current && Math.abs(el.scrollTop - pinned.current.top) < 3) return
    pinned.current = null
    const now = pageAt(last.current.layout.tops, el.scrollTop + el.clientHeight * 0.4)
    // A single selected page follows the view, so page commands act on what is visible.
    patchDoc(doc.id, (d) => (d.current === now ? {} : { current: now, selection: d.selection.length > 1 ? d.selection : [] }))
  }

  const pan = (e: React.PointerEvent) => {
    const el = box.current!
    if (!(tool === 'hand' && e.button === 0) && e.button !== 1) return
    e.preventDefault()
    const from = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop }
    const move = (m: PointerEvent) => el.scrollTo(from.x - m.clientX, from.y - m.clientY)
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  // The page with the open text hosts its editor, also while the end of that text is on a later page.
  const markup = (['highlight', 'underline', 'strikeout'] as string[]).includes(tool) ? (tool as MarkupObj['type']) : null
  const first = Math.max(0, pageAt(layout.tops, scroll) - 1)
  const end = Math.min(doc.pages.length - 1, pageAt(layout.tops, scroll + size.h) + 1)
  const host = textPage ? doc.pages.findIndex((p) => p.id === textPage) : -1
  const shown = doc.pages.map((_, i) => i).filter((i) => (i >= first && i <= end) || i === host)

  return (
    <div
      ref={box}
      tabIndex={0}
      aria-label={doc.name}
      data-testid="viewer"
      className="absolute inset-0 overflow-auto bg-desk outline-none"
      style={{ cursor: tool === 'hand' ? 'grab' : undefined }}
      onScroll={onScroll}
      onPointerDownCapture={pan}
      onPointerDown={(e) => {
        if (tool === 'select' && !get().placing && !(e.target as Element).closest('[data-object],[data-handle],textarea,.form-field')) selectObject(null)
      }}
      onPointerUp={() => markup && markSelection(markup, getSelection()?.isCollapsed)}
    >
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        {size.w > 0 &&
          shown.map((i) => {
            const p = doc.pages[i]
            const [w, h] = sizes[i]
            return (
              <div key={p.id} className="absolute" style={{ left: (layout.width - w * px) / 2, top: layout.tops[i], width: w * px, height: h * px, zIndex: p.id === textPage || p.id === picturePage ? 1 : undefined }}>
                <PageView page={p} px={px} index={i} selectable={(tool === 'select' || !!markup) && doc.canCopy} />
              </div>
            )
          })}
      </div>
    </div>
  )
}

/** Where page `b` lies as seen from the corner of page `a`, in points. */
export function pageOffset(pages: Page[], a: number, b: number, px: number): [number, number] {
  const size = shownSize
  const [from, to] = [shownBox(pages[a]), shownBox(pages[b])]
  let y = 0
  for (let i = Math.min(a, b); i < Math.max(a, b); i++) y += size(pages[i])[1] + GAP / px
  return [(size(pages[a])[0] - size(pages[b])[0]) / 2 + from.x - to.x, (a < b ? y : -y) + from.y - to.y]
}

/** Index of the page at height y (binary search over page tops). */
function pageAt(tops: number[], y: number) {
  let lo = 0
  let hi = tops.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (tops[mid] <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Numbers change with the document even where the page itself stays the same. */
function PageMarks({ page }: { page: Page }) {
  const pages = useDoc()!.pages
  return page.marks ? <MarkLayer page={page} pages={pages} active /> : null
}

const PageView = memo(function PageView({ page, px, index, selectable }: { page: Page; px: number; index: number; selectable: boolean }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const editingText = useStore((s) => s.tool === 'editText')
  const editingPictures = useStore((s) => s.tool === 'editImage')
  const locked = useDoc()!.locked
  const object = useDoc()!.object?.page === page.id
  const filling = useStore((s) => s.tool === 'fillIn') && !locked
  // Windows and handles may reach over the edge.
  const busy = useStore((s) => s.textEdit?.page === page.id || s.picture?.page === page.id) || object
  const size = rotatedSize(totalRot(page), page.width, page.height)
  return (
    <div className="relative isolate size-full bg-white shadow-[0_1px_4px_rgb(0_0_0/0.28)]">
    <Sheet page={page} px={px} open={busy}>
    <section data-page={page.id} aria-label={`${t('page')} ${index + 1}`} className="relative size-full">
      {page.watermark?.under && <WatermarkLayer page={page} />}
      <PageCanvas page={page} pxPerPt={px} onError={setFailed} />
      {failed && <p className="absolute inset-0 grid place-items-center text-[#b42318]">{t('renderFailed')}</p>}
      {page.objects.some(isRead) && <StaticObjects page={{ ...page, objects: page.objects.filter(isRead) }} w={size[0]} h={size[1]} />}
      {(page.src || page.flow || page.ocr) && <TextLayerView page={page} pxPerPt={px} selectable={selectable} />}
      <PageMarks page={page} />
      {filling && <FillLayer page={page} px={px} />}
      {(page.src || page.flow?.carry) && <FormLayer page={page} px={px} />}
      <ObjectLayer page={page} px={px} />
      {page.watermark && !page.watermark.under && <WatermarkLayer page={page} />}
      {editingText && (page.src || page.flow) && <TextEditLayer page={page} px={px} />}
      {editingPictures && (page.src || page.flow || page.objects.length > 0) && !locked && <PictureLayer page={page} px={px} />}
    </section>
    </Sheet>
    </div>
  )
})
