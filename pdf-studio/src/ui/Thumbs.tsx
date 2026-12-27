import { useEffect, useRef, useState } from 'react'
import { rotatedSize } from '../core/geometry'
import { totalRot } from '../core/types'
import { fromFileList } from '../services/platform'
import { deletePages, insertFiles, movePages, selectedPages } from '../state/actions'
import { useT } from '../state/i18n'
import { type Doc, goTo, patchDoc } from '../state/store'
import { PageCanvas } from './PageCanvas'
import { MarkLayer } from './MarkLayer'
import { WatermarkLayer } from './WatermarkLayer'
import { shownSize } from '../core/trim'
import { Sheet } from './Sheet'
import { StaticObjects } from './Shape'

const ROW = 184
const BOX = { w: 124, h: 148 }
const DRAG = 'application/x-pdf-studio-pages'

export function Thumbs({ doc }: { doc: Doc }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(600)
  const [drop, setDrop] = useState<number | null>(null)
  const anchor = useRef(0)

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const el = box.current!
    const top = doc.current * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
  }, [doc.current, doc.id])

  const choose = (i: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const id = doc.pages[i].id
    let selection = [id]
    if (e.shiftKey) selection = doc.pages.slice(Math.min(anchor.current, i), Math.max(anchor.current, i) + 1).map((p) => p.id)
    else {
      if (e.ctrlKey || e.metaKey) {
        const now = selectedPages(doc).map((p) => p.id)
        selection = now.includes(id) && now.length > 1 ? now.filter((x) => x !== id) : [...now, id]
      }
      anchor.current = i
    }
    patchDoc(doc.id, { selection, object: null })
    goTo(i)
  }

  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5, Home: -1e9, End: 1e9 }[e.key]
    if (step !== undefined) choose(Math.max(0, Math.min(doc.pages.length - 1, doc.current + step)), { shiftKey: e.shiftKey, ctrlKey: false, metaKey: false })
    else if (e.key === 'Delete') deletePages()
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') patchDoc(doc.id, { selection: doc.pages.map((p) => p.id) })
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const target = (e: React.DragEvent) => {
    const el = box.current!
    const y = e.clientY - el.getBoundingClientRect().top + el.scrollTop
    return Math.max(0, Math.min(doc.pages.length, Math.round(y / ROW)))
  }

  const selected = new Set(selectedPages(doc).map((p) => p.id))
  const first = Math.max(0, Math.floor(scroll / ROW) - 1)
  const shown = doc.pages.slice(first, Math.ceil((scroll + height) / ROW) + 1)

  return (
    <div
      ref={box}
      role="listbox"
      aria-label={t('thumbs')}
      aria-multiselectable
      tabIndex={0}
      data-testid="thumbs"
      className="relative min-h-0 flex-1 overflow-y-auto outline-offset-[-2px]"
      onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      onKeyDown={onKey}
      onDragOver={(e) => {
        if (doc.locked || !(e.dataTransfer.types.includes(DRAG) || e.dataTransfer.types.includes('Files'))) return
        e.preventDefault()
        e.stopPropagation()
        setDrop(target(e))
        const r = box.current!.getBoundingClientRect()
        if (e.clientY < r.top + 40) box.current!.scrollTop -= 12
        if (e.clientY > r.bottom - 40) box.current!.scrollTop += 12
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}
      onDragEnd={() => setDrop(null)}
      onDrop={async (e) => {
        if (doc.locked) return
        e.preventDefault()
        e.stopPropagation()
        const to = target(e)
        setDrop(null)
        if (e.dataTransfer.types.includes(DRAG)) movePages(to)
        else await insertFiles(await fromFileList(e.dataTransfer.files), to)
      }}
    >
      <div className="relative" style={{ height: doc.pages.length * ROW }}>
        {shown.map((p, k) => {
          const i = first + k
          const [w, h] = shownSize(p)
          const whole = rotatedSize(totalRot(p), p.width, p.height)
          const s = Math.min(BOX.w / w, BOX.h / h)
          const on = selected.has(p.id)
          return (
            <div
              key={p.id}
              role="option"
              aria-selected={on}
              aria-label={`${t('page')} ${i + 1}`}
              draggable={!doc.locked}
              onDragStart={(e) => {
                if (!on) patchDoc(doc.id, { selection: [p.id], current: i })
                e.dataTransfer.setData(DRAG, p.id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onClick={(e) => choose(i, e)}
              className={`absolute inset-x-2 flex cursor-pointer flex-col items-center justify-end gap-1 rounded-md pb-1 ${on ? 'bg-accent-soft' : 'hover:bg-hover'}`}
              style={{ top: i * ROW + 3, height: ROW - 6 }}
            >
              <div className="grid flex-1 place-items-center">
                <div className={`relative isolate bg-white shadow-sm ${i === doc.current ? 'outline-2 outline-accent' : 'outline outline-edge'}`} style={{ width: w * s, height: h * s }}>
                 <Sheet page={p} px={s}>
                  {p.watermark?.under && <WatermarkLayer page={p} />}
                  <PageCanvas page={p} pxPerPt={s} />
                  <StaticObjects page={p} w={whole[0]} h={whole[1]} />
                  <MarkLayer page={p} pages={doc.pages} />
                  {p.watermark && !p.watermark.under && <WatermarkLayer page={p} />}
                 </Sheet>
                </div>
              </div>
              <span className={on ? 'font-semibold' : 'text-dim'}>{i + 1}</span>
            </div>
          )
        })}
        {drop !== null && <div className="pointer-events-none absolute inset-x-2 h-[3px] rounded bg-accent" style={{ top: Math.max(0, drop * ROW - 2) }} />}
      </div>
    </div>
  )
}
