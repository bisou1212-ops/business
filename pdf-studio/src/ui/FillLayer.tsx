import { useMemo, useRef, useState } from 'react'
import { blankAt, placeIn, readSheet } from '../core/blanks'
import { apply, type Box, frameToView, invert, rotatedSize, rotation } from '../core/geometry'
import { LINE_HEIGHT } from '../core/textLayout'
import { type Page, type TextObj, totalRot, uid } from '../core/types'
import { loadFonts } from '../services/fonts'
import { tr } from '../state/i18n'
import { addObject, get, removeObject, set, toast } from '../state/store'
import { fitText } from './Shape'
import { usePageText } from './TextEditLayer'

const TICK = '✓'

/** Finds the place to write in on a form that is only drawn: a cell, a line or a box to tick. */
export function FillLayer({ page, px }: { page: Page; px: number }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const ref = useRef<HTMLDivElement>(null)
  const [pointer, setPointer] = useState<[number, number] | null>(null)
  const text = usePageText(page)
  const sheet = useMemo(() => text && readSheet(text, rotation(totalRot(page), page.width, page.height), w, h), [text, page.baseRotate, page.rotate, w, h])

  const hover = useMemo(() => (sheet && pointer ? blankAt(sheet, ...pointer) : null), [sheet, pointer])

  const at = (e: React.MouseEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
  }
  /** Text put there before is changed rather than written over. */
  const taken = (x: number, y: number) =>
    page.objects.findLast((o): o is TextObj => {
      if (o.type !== 'text') return false
      const [a, b] = apply(invert(frameToView(o.frame, totalRot(page), page.width, page.height)), [x, y])
      const used = usedPart(o)
      return a >= used.x && a <= used.x + used.w && b >= used.y && b <= used.y + used.h
    })

  const click = async (e: React.MouseEvent) => {
    const [x, y] = at(e)
    try {
      await loadFonts()
    } catch (err) {
      return toast(tr('failed', String(err)), 'error')
    }
    const old = taken(x, y)
    if (old?.text === TICK) return removeObject(page.id, old.id)
    if (old) return set({ editing: old.id })
    const { text: color, font, size, sized, bold } = get().style
    const base = { id: uid(), type: 'text' as const, frame: totalRot(page), opacity: 1, color, h: 0 }
    const blank = sheet && blankAt(sheet, x, y)
    if (blank?.kind === 'tick') {
      const { box } = blank
      const s = Math.min(box.w, box.h) * 1.15
      const cx = box.x + box.w / 2
      return addObject(page.id, fitText({ ...base, text: TICK, font: 'sans', bold: false, align: 'center', size: +s.toFixed(1), x: cx - s, y: box.y + box.h / 2 - (s * LINE_HEIGHT) / 2, w: s * 2 }), false)
    }
    // Written like the rest of the page, unless a size was chosen.
    const like = sized || !sheet?.size ? size : +Math.min(14, Math.max(7, sheet.size)).toFixed(1)
    const room = blank && placeIn(blank, like)
    const where = room ? { ...room, y: room.cell.y, size: room.cell.size, align: blank.align } : { x, y: y - (like * LINE_HEIGHT) / 2, w: Math.max(like * 4, Math.min(260, w - x - 12)), size: like, align: 'left' as const }
    addObject(page.id, fitText({ ...base, text: '', font, bold, ...where }))
    set({ editing: base.id })
  }

  return (
    <div
      ref={ref}
      data-testid="fill"
      className="absolute inset-0"
      style={{ cursor: hover?.kind === 'tick' ? 'pointer' : 'text' }}
      onPointerMove={(e) => setPointer(at(e))}
      onPointerLeave={() => setPointer(null)}
      onClick={click}
    >
      {hover && <Spot box={hover.box} px={px} />}
    </div>
  )
}

const Spot = ({ box, px }: { box: Box; px: number }) => (
  <div className="pointer-events-none absolute rounded-[2px] bg-[rgb(11_122_117/0.12)] outline outline-[rgb(11_122_117/0.6)]" style={{ left: box.x * px, top: box.y * px, width: box.w * px, height: box.h * px }} />
)

/** The box of a tick is wider than what is seen of it. */
const usedPart = (o: TextObj): Box => (o.text === TICK ? { x: o.x + o.w / 4, y: o.y, w: o.w / 2, h: o.h } : o)
