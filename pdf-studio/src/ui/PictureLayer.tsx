import { ImageUp, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { apply, type Box, invert, rotatedSize, rotation, transformBox } from '../core/geometry'
import type { Bounds, PageText } from '../core/pageText'
import { boundsOf, boxOf, findPictures, fitInto, meet, type Picture, type PictureEdit } from '../core/pictures'
import type { PushPlan } from '../core/push'
import { planOf } from '../core/reflow'
import type { EditFonts } from '../core/textEdit'
import { type Page, totalRot } from '../core/types'
import { currentFonts } from '../services/fonts'
import { textNow } from '../services/pageDoc'
import { pickMarkImage } from '../state/actions'
import { type Key, tr, useT } from '../state/i18n'
import { changeContent } from '../state/relay'
import { activeDoc, get, pickTool, selectObject, set, toast, useDoc, useStore } from '../state/store'
import { usePageText } from './TextEditLayer'

type Vec = [number, number]
const CORNERS: Vec[] = [[0, 0], [1, 0], [1, 1], [0, 1]]
const MIN = 6

const shiftBy = (b: Bounds, [x, y]: Vec): Bounds => [b[0] + x, b[1] + y, b[2] + x, b[3] + y]
const middle = (b: Bounds): Vec => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]
/** How far text that has grown moves a picture at this place. */
const shiftAt = (plan: PushPlan, b: Bounds) => plan.point(middle(b), b)
/** Which part of its page it is in: 0 on the page itself, others run over. */
const partOf = (plan: PushPlan, b: Bounds) => (b[3] >= plan.foot - 0.3 ? 0 : plan.strip(middle(b)[1] + shiftAt(plan, b)[1]))
/** The place in the layout before any text has moved that ends up where the user wants it. */
function homeOf(plan: PushPlan, shown: Bounds, old: Vec): Bounds {
  let best = shiftBy(shown, [-old[0], -old[1]])
  for (const guess of [old, shiftAt(plan, shown), [0, 0] as Vec]) {
    const b = shiftBy(shown, [-guess[0], -guess[1]])
    const v = shiftAt(plan, b)
    if (Math.hypot(v[0] - guess[0], v[1] - guess[1]) < 0.01) return b
    best = b
  }
  return best
}

const editOf = (page: Page, id: string) => page.pictures?.find((e) => e.picture === id)

/** Stores a change; without one the picture is as it was in the file. */
function put(page: Page, picture: Picture, patch: Partial<PictureEdit> | null, merge?: string) {
  const fonts = currentFonts()
  if (!fonts) return
  // Recognised text belongs to the scan it was read from.
  const area = (b: Bounds) => (b[2] - b[0]) * (b[3] - b[1])
  const scan = !!page.ocr && area(picture.box) > page.width * page.height * 0.5
  changeContent(page.id, (p) => {
    const rest = p.pictures?.filter((e) => e.picture !== picture.id) ?? []
    const had = editOf(p, picture.id) ?? { picture: picture.id, box: picture.box }
    const list = patch ? [...rest, { ...had, ...patch }] : rest
    const next: Page = { ...p, pictures: list }
    if (!list.length) delete next.pictures
    if (scan) delete next.ocr
    return next
  }, fonts, merge)
  if (scan) toast(tr('scanTextGone'))
}

/** The selected picture with its page, or null. */
function selected() {
  const s = get()
  const page = s.picture && activeDoc(s)?.pages.find((p) => p.id === s.picture!.page)
  const text = page && textNow(page)
  const picture = text && findPictures(text).find((p) => p.id === s.picture!.id)
  return picture ? { page, picture } : null
}
export function deletePicture() {
  const s = selected()
  if (!s || editOf(s.page, s.picture.id)?.gone) return
  put(s.page, s.picture, { gone: true })
}
export function restorePicture() {
  const s = selected()
  if (s) put(s.page, s.picture, null)
}
export async function replacePicture() {
  const doc = get().active
  const was = get().picture
  const image = await pickMarkImage()
  const s = selected()
  if (!image || !s || get().active !== doc || get().picture !== was) return
  const { page, picture } = s
  const frame = totalRot(page)
  const box = editOf(page, picture.id)?.box ?? picture.box
  put(page, picture, { asset: image.asset, gone: false, frame, box: fitInto(meet(box, [0, 0, page.width, page.height]), frame % 180 ? image.h / image.w : image.w / image.h) })
}
export function nudgePicture(dx: number, dy: number) {
  const s = selected()
  if (!s) return
  const had = editOf(s.page, s.picture.id)
  if (had?.gone) return
  const [x, y] = apply(invert(rotation(totalRot(s.page), 0, 0)), [dx, dy])
  put(s.page, s.picture, { box: shiftBy(had?.box ?? s.picture.box, [x, y]) }, `picture:${s.picture.id}`)
}

/** Over each page while the picture tool is active. */
export function PictureLayer({ page, px }: { page: Page; px: number }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const doc = useDoc()!
  const text = usePageText(page)
  // A picture that has run over to this page still belongs to the one it comes from.
  const carry = page.flow?.carry
  const giver = (carry && doc.pages.find((p) => p.id === carry.from)) ?? null
  const given = usePageText(giver)
  const fonts = currentFonts()
  const svg = useRef<SVGSVGElement>(null)
  if (!fonts || (page.src && !text)) return null

  const empty = (e: React.PointerEvent) => {
    if (e.button) return
    set({ picture: null })
    const r = svg.current!.getBoundingClientRect()
    const at: Vec = [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
    // Pictures added here are ordinary objects.
    const own = page.objects.findLast((o) => {
      if (o.type !== 'image' || o.read) return false
      const [x, y] = apply(rotation(o.frame, page.width, page.height), apply(invert(rotation(totalRot(page), page.width, page.height)), at))
      return x >= o.x && y >= o.y && x <= o.x + o.w && y <= o.y + o.h
    })
    if (own) {
      pickTool('select')
      selectObject({ page: page.id, id: own.id })
    } else if (!(text && findPictures(text).length) && !(given && findPictures(given).length)) toast(tr('noPictures'))
  }
  return (
    <div data-testid="picture-edit" className="absolute inset-0">
      <svg ref={svg} viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full touch-none" onPointerDown={empty} />
      {text && <Pictures owner={page} text={text} fonts={fonts} part={0} on={page} down={0} px={px} />}
      {carry && giver && given && <Pictures owner={giver} text={given} fonts={fonts} part={carry.part} on={page} down={carry.at - carry.lo} px={px} />}
    </div>
  )
}

function Pictures({ owner, text, fonts, part, on, down, px }: { owner: Page; text: PageText; fonts: EditFonts; part: number; on: Page; down: number; px: number }) {
  const fontRev = useStore((s) => s.fontRev)
  const active = useStore((s) => (s.picture?.page === owner.id ? s.picture.id : null))
  const plan = useMemo(() => planOf(owner, text, fonts), [text, owner.edits, owner.pictures, owner.flow, fonts, fontRev])
  const view = rotation(totalRot(on), on.width, on.height)
  const [w, h] = rotatedSize(totalRot(on), on.width, on.height)
  const list = findPictures(text).flatMap((picture) => {
    const edit = editOf(owner, picture.id)
    const box = edit?.box ?? picture.box
    if (partOf(plan, box) !== part) return []
    const v = shiftAt(plan, box)
    return [{ picture, edit, v, shown: transformBox(view, boxOf(shiftBy(box, [v[0], v[1] + down]))) }]
  })
  // The smaller ones on top, so that a background does not get in the way.
  list.sort((a, b) => b.shown.w * b.shown.h - a.shown.w * a.shown.h)
  return list.map(({ picture, edit, v, shown }) => (
    <Handle
      key={picture.id} shown={shown} gone={!!edit?.gone} changed={!!edit} active={active === picture.id} px={px} size={[w, h]}
      onSelect={() => set({ picture: { page: owner.id, id: picture.id } })}
      onChange={(b) => {
        const flat = boundsOf(transformBox(invert(view), b))
        put(owner, picture, { box: homeOf(plan, shiftBy(flat, [0, -down]), v) })
      }}
    />
  ))
}

interface HandleProps {
  shown: Box
  gone: boolean
  changed: boolean
  active: boolean
  px: number
  size: Vec
  onSelect: () => void
  onChange: (b: Box) => void
}
/** One picture: a frame to click, drag and resize, and the small window that belongs to it. */
function Handle({ shown, gone, changed, active, px, size, onSelect, onChange }: HandleProps) {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ x: number; y: number; corner: Vec | null; box: Box } | null>(null)
  const ghost = useRef<HTMLCanvasElement>(null)
  const box = drag?.box ?? shown
  // What is dragged is seen where it goes; the page itself follows when it is let go.
  const moving = !!drag && drag.box !== shown
  useEffect(() => {
    const page = host.current?.closest('section')?.querySelector('canvas')
    const c = ghost.current
    if (!moving || !page || !c) return
    const k = page.width / size[0]
    c.width = Math.max(1, Math.round(shown.w * k))
    c.height = Math.max(1, Math.round(shown.h * k))
    c.getContext('2d')!.drawImage(page, -shown.x * k, -shown.y * k)
  }, [moving])

  const begin = (e: React.PointerEvent, corner: Vec | null) => {
    if (e.button) return
    e.preventDefault()
    e.stopPropagation()
    onSelect()
    if (gone) return
    host.current!.setPointerCapture(e.pointerId)
    setDrag({ x: e.clientX, y: e.clientY, corner, box: shown })
  }
  const move = (e: React.PointerEvent) => {
    if (!drag) return
    const [dx, dy] = [(e.clientX - drag.x) / px, (e.clientY - drag.y) / px]
    // A click is not a move.
    if (drag.box === shown && Math.hypot(dx, dy) * px < 3) return
    if (!drag.corner) return setDrag({ ...drag, box: { ...shown, x: shown.x + dx, y: shown.y + dy } })
    const [cx, cy] = drag.corner
    const [gx, gy] = [(cx ? 1 : -1) * dx, (cy ? 1 : -1) * dy]
    // Along the diagonal, so that the proportions stay.
    const k = Math.max(MIN / Math.min(shown.w, shown.h), 1 + (gx * shown.w + gy * shown.h) / (shown.w ** 2 + shown.h ** 2))
    const [w, h] = [shown.w * k, shown.h * k]
    setDrag({ ...drag, box: { w, h, x: cx ? shown.x : shown.x + shown.w - w, y: cy ? shown.y : shown.y + shown.h - h } })
  }
  const end = () => {
    if (!drag) return
    setDrag(null)
    if (drag.box === shown) return
    // Some of it always stays within reach.
    const b = drag.box
    const keep = (at: number, len: number, all: number) => Math.min(Math.max(at, MIN - len), all - MIN)
    onChange({ ...b, x: keep(b.x, b.w, size[0]), y: keep(b.y, b.h, size[1]) })
  }
  const action = (key: Key, icon: React.ReactNode, run: () => unknown, off = false, extra = '') => (
    <button type="button" disabled={off} onClick={() => void run()} className={`flex h-7 items-center gap-1 whitespace-nowrap rounded px-2 text-xs hover:bg-accent-soft disabled:opacity-40 ${extra}`}>
      {icon}{t(key)}
    </button>
  )
  // Below the picture where there is room, otherwise inside its lower edge.
  const under = shown.y + shown.h + 44 / px < size[1]
  return (
    <>
      <div
        ref={host}
        data-picture={gone ? 'gone' : changed ? 'changed' : 'original'}
        aria-label={t('picture')}
        className={`picture-box ${active ? 'active' : ''}`}
        style={{ left: box.x * px, top: box.y * px, width: box.w * px, height: box.h * px, cursor: gone ? 'pointer' : 'move' }}
        onPointerDown={(e) => begin(e, null)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={() => setDrag(null)}
      >
        {moving && <canvas ref={ghost} className="pointer-events-none absolute inset-0 size-full opacity-60" />}
        {active && !gone && CORNERS.map(([x, y]) => (
          <span key={`${x}${y}`} data-corner={`${x}${y}`} className="picture-corner" style={{ left: `${x * 100}%`, top: `${y * 100}%`, cursor: x === y ? 'nwse-resize' : 'nesw-resize' }} onPointerDown={(e) => begin(e, [x, y])} />
        ))}
      </div>
      {active && !drag && (
        <div
          role="toolbar"
          aria-label={t('picture')}
          className="absolute z-10 flex gap-0.5 rounded-lg border border-edge bg-panel p-1 text-ink shadow-lg"
          style={{ left: Math.max(4, Math.min((shown.x + shown.w / 2) * px, size[0] * px - 130)), top: under ? (shown.y + shown.h) * px + 8 : Math.min((shown.y + shown.h) * px, size[1] * px) - 44, transform: `translateX(-${Math.min(50, ((shown.x + shown.w / 2) * px) / 2.6)}%)` }}
        >
          {action('replacePicture', <ImageUp size={15} />, replacePicture)}
          {action('deletePicture', <Trash2 size={15} />, deletePicture, gone, 'text-danger')}
          {action('restorePicture', <RotateCcw size={15} />, restorePicture, !changed)}
        </div>
      )}
    </>
  )
}
