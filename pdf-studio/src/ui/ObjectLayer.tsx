import { useEffect, useRef, useState } from 'react'
import { applyVec, apply, type Box, frameToView, invert, rotatedSize } from '../core/geometry'
import { LINE_HEIGHT } from '../core/textLayout'
import { type FieldObj, type InkObj, isRead, layerOf, type LineObj, type Obj, isRedact, type Page, type Point, type RedactObj, type ShapeObj, type TextObj, totalRot, uid, zOrder } from '../core/types'
import { NOTE_SIZE } from '../core/writer'
import { loadFonts } from '../services/fonts'
import { tr } from '../state/i18n'
import { activeDoc, addObject, assets, get, patchDoc, removeObject, selectObject, set, sources, toast, updateObject, useDoc, useStore } from '../state/store'
import { fitText, fontNames, frameTransform, Shape } from './Shape'

const MIN = 6

type Drag =
  | { kind: 'move' | 'resize'; pointer: number; start: Point; from: Obj; corner: [number, number]; now: Obj }
  | { kind: 'draw'; pointer: number; start: Point; points: Point[] }

/** Handles that can be dragged, as positions on the box (0, 0.5 or 1). */
const handles = (o: Obj): [number, number][] => {
  switch (o.type) {
    case 'text':
      return [[0, 0.5], [1, 0.5]]
    case 'line':
    case 'arrow':
      return [o.from, [1 - o.from[0], 1 - o.from[1]]]
    case 'highlight':
    case 'underline':
    case 'strikeout':
    case 'note':
      return []
    default:
      return [[0, 0], [1, 0], [0, 1], [1, 1]]
  }
}
const movable = (o: Obj) => !('rects' in o)

function resize(o: Obj, [cx, cy]: [number, number], [dx, dy]: Point, free: boolean): Obj {
  if (o.type === 'text') {
    const w = Math.max(o.size * 1.5, cx ? o.w + dx : o.w - dx)
    return fitText({ ...o, w, x: cx ? o.x : o.x + o.w - w })
  }
  if (o.type === 'line' || o.type === 'arrow') {
    const fixed: Point = [o.x + o.w * (1 - cx), o.y + o.h * (1 - cy)]
    const moved: Point = [o.x + o.w * cx + dx, o.y + o.h * cy + dy]
    const movesStart = cx === o.from[0] && cy === o.from[1]
    return { ...o, ...lineBox(movesStart ? moved : fixed, movesStart ? fixed : moved) }
  }
  let w = Math.max(MIN, cx ? o.w + dx : o.w - dx)
  let h = Math.max(MIN, cy ? o.h + dy : o.h - dy)
  if ((o.type === 'image' || o.type === 'signature') && !free) {
    const k = Math.max(w / o.w, h / o.h)
    w = o.w * k
    h = o.h * k
  }
  return { ...o, w, h, x: cx ? o.x : o.x + o.w - w, y: cy ? o.y : o.y + o.h - h }
}

const lineBox = (a: Point, b: Point): Box & Pick<LineObj, 'from'> => ({
  x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]),
  from: [a[0] > b[0] ? 1 : 0, a[1] > b[1] ? 1 : 0],
})

/** "Name 3": the first number that no field here has yet. */
function freeName(kind: FieldObj['kind']): string {
  const taken = new Set(activeDoc()?.pages.flatMap((p) => [...p.objects.flatMap((o) => (o.type === 'field' ? [o.name] : [])), ...((p.src && sources.get(p.src)?.form?.fields.keys()) || [])]))
  for (let i = 1; ; i++) if (!taken.has(`${tr(`field_${kind}`)} ${i}`)) return `${tr(`field_${kind}`)} ${i}`
}

/** Builds the object being drawn from the pointer's path, in view coordinates. */
function drawn(page: Page, points: Point[], square: boolean): ShapeObj | LineObj | InkObj | RedactObj | FieldObj | null {
  const { tool, style } = get()
  const base = { id: uid(), frame: totalRot(page), opacity: 1, color: style.line, stroke: style.stroke }
  const a = points[0]
  let b = points[points.length - 1]
  if (tool === 'ink') {
    const xs = points.map((p) => p[0])
    const ys = points.map((p) => p[1])
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    const w = Math.max(1, Math.max(...xs) - x)
    const h = Math.max(1, Math.max(...ys) - y)
    return { ...base, type: 'ink', x, y, w, h, paths: [points.map(([px, py]) => [(px - x) / w, (py - y) / h])] }
  }
  let [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  if (tool === 'line' || tool === 'arrow') {
    if (square) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
    b = [a[0] + dx, a[1] + dy]
    return Math.hypot(dx, dy) < 4 ? null : { ...base, type: tool, ...lineBox(a, b) }
  }
  if (tool === 'redact') {
    const { from: _, ...box } = lineBox(a, b)
    return box.w < 3 || box.h < 3 ? null : { id: base.id, frame: base.frame, opacity: 1, type: 'redact', ...box }
  }
  if (tool === 'field') {
    const { from: _, ...box } = lineBox(a, b)
    const kind = get().fieldKind
    // A click is enough for one of the usual size.
    const [W, H] = kind === 'check' ? [14, 14] : [kind === 'text' ? 160 : 120, 20]
    const place = box.w < 6 || box.h < 6 ? { x: a[0], y: a[1] - H / 2, w: W, h: H } : box
    return { id: base.id, frame: base.frame, opacity: 1, type: 'field', kind, name: freeName(kind), multiline: kind === 'text' && place.h > 44, required: false, size: 0, options: kind === 'list' ? [`${tr('fieldOption')} 1`, `${tr('fieldOption')} 2`] : [], value: '', border: true, ...place }
  }
  if (tool !== 'rect' && tool !== 'ellipse') return null
  if (square) {
    const s = Math.max(Math.abs(dx), Math.abs(dy))
    dx = dx < 0 ? -s : s
    dy = dy < 0 ? -s : s
  }
  const { from: _, ...box } = lineBox(a, [a[0] + dx, a[1] + dy])
  return box.w < 4 || box.h < 4 ? null : { ...base, type: tool, fill: style.fill, ...box }
}

export function ObjectLayer({ page, px }: { page: Page; px: number }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const doc = useDoc()!
  const tool = useStore((s) => s.tool)
  const placing = useStore((s) => s.placing)
  const editing = useStore((s) => s.editing)
  const selected = doc.object?.page === page.id ? doc.object.id : null
  const drawing = ['rect', 'ellipse', 'line', 'arrow', 'ink', 'redact', 'field'].includes(tool)
  const capturing = !doc.locked && (drawing || tool === 'text' || tool === 'note' || !!placing)
  const interactive = !doc.locked && tool === 'select' && !placing

  // Have the fonts ready by the time the user clicks.
  useEffect(() => {
    if (tool === 'text') loadFonts().catch(() => {}) // reported on click
  }, [tool])

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect()
    return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
  }
  const toFrame = (o: Obj) => invert(frameToView(o.frame, totalRot(page), page.width, page.height))
  const objs = page.objects.filter((o) => !isRead(o)).map((o) => (drag && drag.kind !== 'draw' && drag.now.id === o.id ? drag.now : o))

  const click = async (p: Point) => {
    const frame = totalRot(page)
    const { style } = get()
    if (placing) {
      const natural = placing.type === 'image' ? assets.get(placing.asset)! : null
      let bw = natural ? Math.min(natural.width * 0.75, w * 0.5) : 150
      let bh = bw * (natural ? natural.height / natural.width : (placing as { ratio: number }).ratio)
      if (bh > h * 0.5) [bw, bh] = [(bw * h * 0.5) / bh, h * 0.5]
      const box = { x: p[0] - bw / 2, y: p[1] - bh / 2, w: bw, h: bh }
      set({ placing: null })
      if (placing.type === 'image') addObject(page.id, { id: uid(), type: 'image', frame, opacity: 1, asset: placing.asset, ...box })
      else addObject(page.id, { id: uid(), type: 'signature', frame, opacity: 1, color: '#101828', stroke: 1.8, paths: placing.paths, ...box })
    } else if (tool === 'note') {
      addObject(page.id, { id: uid(), type: 'note', frame, opacity: 1, color: style.highlight, text: '', x: p[0], y: p[1] - NOTE_SIZE, w: NOTE_SIZE, h: NOTE_SIZE })
      set((s) => ({ tool: 'select', panels: { ...s.panels, inspector: true } }))
    } else if (tool === 'text') {
      try {
        await loadFonts()
      } catch (e) {
        return toast(tr('failed', String(e)), 'error')
      }
      const { text: color, font, size, bold } = style
      const width = Math.max(size * 4, Math.min(260, w - p[0] - 12))
      const id = uid()
      addObject(page.id, fitText({ id, type: 'text', frame, opacity: 1, text: '', color, font, size, bold, align: 'left', x: p[0], y: p[1] - (size * LINE_HEIGHT) / 2, w: width, h: 0 }))
      set({ tool: 'select', editing: id })
    }
  }

  const tapped = useRef({ id: '', at: 0 })
  const onMove = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointer) return
    const p = at(e)
    if (drag.kind === 'draw') {
      if (tool === 'ink') {
        // Fast strokes arrive as several positions per event.
        const more = (e.nativeEvent.getCoalescedEvents?.() ?? []).map(at)
        const points = [...drag.points]
        for (const q of more.length ? more : [p]) {
          const last = points[points.length - 1]
          if (Math.hypot(q[0] - last[0], q[1] - last[1]) > 0.7) points.push(q)
        }
        setDrag({ ...drag, points })
      } else setDrag({ ...drag, points: [drag.start, p] })
      return
    }
    const d = applyVec(toFrame(drag.from), [p[0] - drag.start[0], p[1] - drag.start[1]])
    const now = drag.kind === 'move' ? { ...drag.from, x: drag.from.x + d[0], y: drag.from.y + d[1] } : resize(drag.from, drag.corner, d, e.shiftKey)
    setDrag({ ...drag, now })
  }

  const onUp = (e: React.PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointer) return
    setDrag(null)
    if (drag.kind === 'draw') {
      const o = drawn(page, drag.points, e.shiftKey)
      // Keep the pen active for the next stroke; other tools return to selecting.
      const again = tool === 'ink' || tool === 'redact'
      if (o) addObject(page.id, o, !again)
      if (o && !again) set({ tool: 'select' })
      // A click on a mark picks it, to be moved or taken away.
      const hit = !o && tool === 'redact' && page.objects.findLast((m) => {
        const [x, y] = apply(toFrame(m), drag.start)
        return isRedact(m) && x >= m.x && y >= m.y && x <= m.x + m.w && y <= m.y + m.h
      })
      if (hit) {
        set({ tool: 'select' })
        selectObject({ page: page.id, id: hit.id })
      }
    } else {
      const p = at(e)
      if (Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) * px > 2) updateObject(page.id, drag.now.id, drag.now)
      else if (drag.kind === 'move' && drag.now.type === 'text') {
        // While the pointer is captured, the browser's own double click may end up elsewhere.
        if (tapped.current.id === drag.now.id && e.timeStamp - tapped.current.at < 500) set({ editing: drag.now.id })
        tapped.current = { id: drag.now.id, at: e.timeStamp }
      }
    }
  }

  const grab = (e: React.PointerEvent, o: Obj, corner?: [number, number]) => {
    if (!interactive || e.button) return
    e.stopPropagation()
    e.preventDefault()
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    selectObject({ page: page.id, id: o.id })
    patchDoc(doc.id, { current: doc.pages.findIndex((p) => p.id === page.id) })
    if (!corner && !movable(o)) return
    svg.current!.setPointerCapture(e.pointerId)
    setDrag({ kind: corner ? 'resize' : 'move', pointer: e.pointerId, start: at(e), from: o, corner: corner ?? [0, 0], now: o })
  }

  const preview = drag?.kind === 'draw' ? drawn(page, drag.points, false) : null
  const layers = [0, 1, 2].map((n) => zOrder(objs).filter((o) => layerOf(o) === n))
  const current = objs.find((o) => o.id === selected)
  const text = objs.find((o): o is TextObj => o.type === 'text' && o.id === editing)

  const draw = (o: Obj) => (
    <g
      key={o.id}
      data-object={o.type}
      transform={frameTransform(o, page)}
      onPointerDown={(e) => grab(e, o)}
      onDoubleClick={() => o.type === 'text' && interactive && set({ editing: o.id })}
      style={{ pointerEvents: interactive ? 'all' : 'none', cursor: movable(o) ? 'move' : 'pointer' }}
    >
      <Shape o={o} hideText={o.id === editing} />
      {/* A comfortable target for thin lines and empty areas. */}
      {o.type === 'line' || o.type === 'arrow' ? (
        <line x1={o.x + o.w * o.from[0]} y1={o.y + o.h * o.from[1]} x2={o.x + o.w * (1 - o.from[0])} y2={o.y + o.h * (1 - o.from[1])} stroke="transparent" strokeWidth={12 / px} />
      ) : 'rects' in o ? (
        o.rects.map(([x, y, rw, rh], i) => <rect key={i} x={x} y={y} width={rw} height={rh} fill="transparent" />)
      ) : (
        <rect x={o.x} y={o.y} width={o.w} height={o.h} fill="transparent" pointerEvents={(o.type === 'rect' || o.type === 'ellipse') && !o.fill ? 'none' : undefined} stroke="transparent" strokeWidth={(o.type === 'rect' || o.type === 'ellipse') && !o.fill ? 8 / px : 0} />
      )}
    </g>
  )

  return (
    <>
      {layers.map((list, n) => (
        <svg key={n} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 size-full" style={n === 1 ? { mixBlendMode: 'multiply' } : undefined}>
          {list.map(draw)}
        </svg>
      ))}
      <svg
        ref={svg}
        viewBox={`0 0 ${w} ${h}`}
        className="absolute inset-0 size-full touch-none"
        style={{ pointerEvents: capturing || drag ? 'all' : 'none', cursor: capturing ? (tool === 'text' ? 'text' : 'crosshair') : undefined }}
        onPointerDown={(e) => {
          if (!capturing || e.button) return
          e.preventDefault()
          e.stopPropagation() // the viewer would take this as a click on empty space and deselect
          const p = at(e)
          if (!drawing) return void click(p)
          svg.current!.setPointerCapture(e.pointerId)
          setDrag({ kind: 'draw', pointer: e.pointerId, start: p, points: [p] })
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setDrag(null)}
      >
        {preview && <Shape o={preview} />}
        {current && !preview && (
          <g transform={frameTransform(current, page)}>
            <rect x={current.x} y={current.y} width={current.w} height={current.h} fill="none" stroke="#0b7a75" strokeWidth={1.25 / px} strokeDasharray={movable(current) ? undefined : `${4 / px} ${3 / px}`} pointerEvents="none" />
            {current.id !== editing &&
              interactive &&
              handles(current).map((c) => (
                <rect
                  key={c.join()}
                  data-handle={c.join()}
                  x={current.x + current.w * c[0] - 4.5 / px}
                  y={current.y + current.h * c[1] - 4.5 / px}
                  width={9 / px}
                  height={9 / px}
                  fill="#fff"
                  stroke="#0b7a75"
                  strokeWidth={1.5 / px}
                  style={{ pointerEvents: 'all', cursor: cursorFor(current, page, c) }}
                  onPointerDown={(e) => grab(e, current, c)}
                />
              ))}
          </g>
        )}
        {text && (
          <g transform={frameTransform(text, page)}>
            <foreignObject x={text.x} y={text.y} width={text.w} height={text.h + 2} style={{ overflow: 'visible', pointerEvents: 'all' }}>
              <TextEditor o={text} page={page.id} />
            </foreignObject>
          </g>
        )}
      </svg>
    </>
  )
}

function cursorFor(o: Obj, page: Page, [cx, cy]: [number, number]) {
  if (o.type === 'line' || o.type === 'arrow') return 'crosshair'
  const m = frameToView(o.frame, totalRot(page), page.width, page.height)
  const mid = apply(m, [o.x + o.w / 2, o.y + o.h / 2])
  const p = apply(m, [o.x + o.w * cx, o.y + o.h * cy])
  const [dx, dy] = [p[0] - mid[0], p[1] - mid[1]]
  if (Math.abs(dx) < 0.01) return 'ns-resize'
  if (Math.abs(dy) < 0.01) return 'ew-resize'
  return dx * dy > 0 ? 'nwse-resize' : 'nesw-resize'
}

function TextEditor({ o, page }: { o: TextObj; page: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(o)
  latest.current = o
  useEffect(() => {
    const el = ref.current!
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const done = () => {
    if (get().editing === o.id) set({ editing: null })
    if (!latest.current.text.trim()) removeObject(page, o.id)
  }
  return (
    <textarea
      ref={ref}
      value={o.text}
      spellCheck={false}
      onChange={(e) => {
        const next = fitText({ ...latest.current, text: e.target.value })
        updateObject(page, o.id, { text: next.text, h: next.h, y: next.y, size: next.size, cell: next.cell }, `text:${o.id}`)
      }}
      onBlur={done}
      onKeyDown={(e) => {
        // Saving and the like work while typing too.
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
        // Esc while composing Hangul only ends the composition.
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) ref.current?.blur()
      }}
      className="added-text block size-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
      style={{ whiteSpace: 'pre-wrap', color: o.color, fontSize: o.size, lineHeight: LINE_HEIGHT, textAlign: o.align, fontFamily: fontNames(o).join(',') }}
    />
  )
}
