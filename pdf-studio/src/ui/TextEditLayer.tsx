import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { apply, frameToView, invert, type Matrix, mul, rotatedSize, rotation } from '../core/geometry'
import { lineText } from '../core/ocr'
import type { PageText, TextLine } from '../core/pageText'
import { findParagraphs, isParagraph, mergeEdits, originalOf, paragraphWith } from '../core/paragraph'
import type { PushPlan } from '../core/push'
import { planOf, reflow } from '../core/reflow'
import { charRange, collides, columnOf, cutOff, type EditFonts, editText, isUnchanged, layoutEdit, type LineLayout, restyle, type RowLayout, retype, startEdit, type TextEdit } from '../core/textEdit'
import { type Page, totalRot } from '../core/types'
import { currentFonts, findInstalled, loadFonts } from '../services/fonts'
import { fontsChanged, originalText, textNow } from '../services/pageDoc'
import { isDesktop } from '../services/platform'
import { checkLine } from '../state/actions'
import { tr, useT } from '../state/i18n'
import { amend, edit as change, get, activeDoc, patchDoc, redo, set, toast, undo, useDoc, useStore } from '../state/store'
import { TextProps } from './TextProps'
import { pageOffset } from './Viewer'

/** Height of a line's box around its baseline, in em. */
const ASCENT = 0.92
const DESCENT = 0.26

/** Line coordinates (x along the baseline, y down from it) → page as displayed, `down` further down in it. */
const lineToView = (l: TextLine, page: Page, plan: PushPlan, down = 0): Matrix => {
  const [dx, dy] = plan.line(l.id)
  return mul(rotation(totalRot(page), page.width, page.height), [l.dir[0], l.dir[1], -l.up[0], -l.up[1], l.x + dx, l.y + dy + down])
}
/** Which part of its page a row of a line is in: 0 on the page itself, others run over. */
const partOf = (l: TextLine, plan: PushPlan, y = 0) => (l.y >= plan.foot ? 0 : plan.strip(l.y + plan.line(l.id)[1] - l.up[1] * y - 1))

/** Text offset at which each character starts, and the end. */
const offsets = (e: TextEdit) => {
  const out = [0]
  for (const c of e.chars) out.push(out[out.length - 1] + c.c.length)
  return out
}
/** Where a row's text ends, leaving out the space or break that ends the line. */
const rowEnd = (e: TextEdit, r: RowLayout, last: boolean) => {
  let to = r.to
  if (to > r.from && (e.chars[to - 1].c === '\n' || (!last && e.chars[to - 1].c === ' '))) to--
  return to
}
/** Row and position of a text offset. Between two rows it belongs to the lower one, unless `late`. */
const placeOf = (e: TextEdit, layout: LineLayout, offset: number, late = false) => {
  const at = offsets(e)
  const { rows, placed } = layout
  let row = rows.findLastIndex((r) => at[r.from] <= offset)
  if (late && row > 0 && at[rows[row].from] === offset) row--
  return { row, x: xIn(at, placed, rows[row], offset), y: rows[row].y }
}
const xIn = (at: number[], placed: LineLayout['placed'], r: RowLayout, offset: number) => {
  for (let i = r.from; i < r.to; i++) if (offset < at[i + 1]) return placed[i].x + (placed[i].adv * (offset - at[i])) / (at[i + 1] - at[i])
  const last = placed[r.to - 1]
  return r.to > r.from ? last.x + last.adv : r.x
}
const rowAt = (layout: LineLayout, size: number, y: number) => {
  const i = layout.rows.findIndex((r) => y < r.y + size * DESCENT)
  return i < 0 ? layout.rows.length - 1 : i
}
const offsetIn = (e: TextEdit, layout: LineLayout, row: number, x: number) => {
  const at = offsets(e)
  const r = layout.rows[row]
  const end = rowEnd(e, r, row === layout.rows.length - 1)
  for (let i = r.from; i < end; i++) if (x < layout.placed[i].x + layout.placed[i].adv / 2) return at[i]
  return at[end]
}

export async function lookUpFonts(names: Iterable<string>) {
  let found = false
  for (const name of new Set(names)) if (await findInstalled(name)) found = true
  if (found) {
    fontsChanged()
    set((s) => ({ fontRev: s.fontRev + 1 }))
  }
  return found
}

/** The original text of a page, once it has been read. */
export function usePageText(page: Page | null) {
  const [text, setText] = useState<PageText | null>(null)
  const src = page?.src
  const index = page?.index
  useEffect(() => {
    if (!page?.src) return setText(null)
    let gone = false
    Promise.all([originalText(page), loadFonts()]).then(
      ([t]) => !gone && setText(t),
      (e) => {
        console.warn(e)
        if (!gone) setText({ lines: [], fonts: [], crop: { x: 0, y: 0, w: page.width, h: page.height }, root: null as never, shows: [], paths: [], units: [] })
      },
    )
    return () => void (gone = true)
    // The original text depends on the source page alone.
  }, [src, index])
  return text
}

/** Over each page while the text tool is active: shows what can be edited and hosts the editor. */
export function TextEditLayer({ page, px }: { page: Page; px: number }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const svg = useRef<SVGSVGElement>(null)
  const doc = useDoc()!
  const open = useStore((s) => (s.textEdit?.page === page.id ? s.textEdit : null))
  const anyOpen = useStore((s) => !!s.textEdit)
  const text = usePageText(page)
  // Text that has run over to this page still belongs to the one it comes from.
  const carry = page.flow?.carry
  const giver = (carry && doc.pages.find((p) => p.id === carry.from)) ?? null
  const given = usePageText(giver)

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
  }
  const fonts = currentFonts()
  const fontRev = useStore((s) => s.fontRev)
  const plan = useMemo(() => (text && fonts ? planOf(page, text, fonts) : null), [text, page.edits, page.flow, fonts, fontRev])
  const line = text && open && originalOf(text, open.line, open.lines)

  const ready = !page.src || (text && fonts && plan)
  if (!ready || !fonts) return null
  return (
    <div data-testid="text-edit" className="absolute inset-0" style={{ cursor: 'default' }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${w} ${h}`}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={(e) => {
          if (e.button) return
          if (text && !text.lines.length && !carry && !page.ocr) toast(tr('noTextHere'))
          if (anyOpen) set({ textEdit: null })
        }}
      >
        {text && plan && <Units owner={page} text={text} plan={plan} part={0} on={page} down={0} px={px} at={at} />}
        {page.ocr && <Recognized page={page} px={px} />}
        {carry && giver && given && <Carried giver={giver} text={given} fonts={fonts} fontRev={fontRev} on={page} px={px} at={at} />}
      </svg>
      {text && plan && line && open && <LineEditor key={`${line.id} ${open.lines}`} page={page} px={px} text={text} plan={plan} line={line} lines={open.lines} fonts={fonts} at={at} size={[w, h]} />}
    </div>
  )
}

/** Text over a scan: the picture stays as it is, so a click opens the text next to it. */
function Recognized({ page, px }: { page: Page; px: number }) {
  const t = useT()
  const ocr = page.ocr!
  return (
    <g transform={`matrix(${frameToView(ocr.frame, totalRot(page), page.width, page.height).join(' ')})`}>
      {ocr.lines.map((l, i) => {
        const last = l.words.at(-1)
        return last && (
          <rect
            key={i}
            data-ocr-line={lineText(l)}
            transform={`translate(${l.x} ${l.y}) rotate(${(l.angle * 180) / Math.PI})`}
            y={-l.size * ASCENT}
            width={last.x + last.w}
            height={l.size * (ASCENT + DESCENT)}
            className="edit-line"
            strokeWidth={1 / px}
            style={{ cursor: 'pointer' }}
            onPointerDown={(e) => {
              if (e.button) return
              e.preventDefault()
              e.stopPropagation()
              set({ textEdit: null })
              checkLine(page, i)
            }}
          >
            <title>{t('ocrFix')}</title>
          </rect>
        )
      })}
    </g>
  )
}

type At = (e: { clientX: number; clientY: number }) => [number, number]

function Carried({ giver, text, fonts, fontRev, on, px, at }: { giver: Page; text: PageText; fonts: EditFonts; fontRev: number; on: Page; px: number; at: At }) {
  const plan = useMemo(() => planOf(giver, text, fonts), [text, giver.edits, giver.flow, fonts, fontRev])
  const c = on.flow!.carry!
  // Taken from the page as it was; it has been changed or moved since.
  if (!plan.strips[c.part - 1]) return null
  return <Units owner={giver} text={text} plan={plan} part={c.part} on={on} down={c.at - c.lo} px={px} at={at} />
}

/** What a click opens on one page: paragraphs, except where single lines of them have been edited, and all other lines. */
function Units({ owner, text, plan, part, on, down, px, at }: { owner: Page; text: PageText; plan: PushPlan; part: number; on: Page; down: number; px: number; at: At }) {
  const doc = useDoc()!
  const open = useStore((s) => (s.textEdit?.page === owner.id ? s.textEdit : null))
  const fonts = currentFonts()!
  const units = useMemo((): Unit[] => {
    const edits = owner.edits ?? []
    const flows = edits.flatMap((e) => (e.flow ? [e.flow.lines] : []))
    if (open) flows.push(open.lines ?? [open.line])
    const busy = new Set([...flows.flat(), ...edits.map((e) => e.line)])
    const paragraphs = findParagraphs(text).filter((p) => !p.flow.lines.some((id) => busy.has(id)))
    const covered = new Set([...flows.flat(), ...paragraphs.flatMap((p) => p.flow.lines)])
    const edited = edits.flatMap((edit) => {
      const lines = edit.flow?.lines
      const l = originalOf(text, edit.line, lines)
      return l && open?.line !== edit.line ? [{ line: l, lines, edit }] : []
    })
    return [...edited, ...paragraphs.map((p) => ({ line: p, lines: p.flow.lines })), ...text.lines.filter((l) => !covered.has(l.id) && !busy.has(l.id)).map((l) => ({ line: l }))]
  }, [text, owner.edits, open])

  const pick = async ({ line: l, lines, edit: had }: Unit, e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!l.editable) return toast(tr('textNotEditable'))
    const [x, y] = apply(invert(lineToView(l, on, plan, down)), at(e))
    // The desktop app can use the full original font for letters the file does not contain.
    if (isDesktop) await lookUpFonts(l.styles.map((s) => s.font.name))
    const edit = had ?? startEdit(l)
    const layout = layoutEdit(text, l, edit, currentFonts()!)
    startCaret = offsetIn(edit, layout, rowAt(layout, l.size, y), x)
    set({ textEdit: { page: owner.id, line: l.id, lines } })
    patchDoc(doc.id, { current: doc.pages.findIndex((p) => p.id === on.id), selection: [], object: null })
  }

  return units.map((u) => {
    const { line: l, edit } = u
    const all = edit || isParagraph(l) ? layoutEdit(text, l, edit ?? startEdit(l), fonts) : { start: 0, width: l.width, rows: [{ y: 0 }] }
    const rows = plan.breaks.length ? all.rows.filter((r) => partOf(l, plan, r.y) === part) : all.rows
    if (!rows.length) return null
    const { start, width } = all
    const gone = edit && !editText(edit).trim()
    return (
      <rect
        key={l.id}
        data-line={edit ? editText(edit) : l.chars.map((c) => c.ch).join('')}
        data-rows={rows.length}
        data-editable={l.editable}
        transform={`matrix(${lineToView(l, on, plan, down).join(' ')})`}
        x={gone ? 0 : start}
        y={rows[0].y - l.size * ASCENT}
        width={Math.max(gone ? l.width : width, l.size * 0.3)}
        height={rows[rows.length - 1].y - rows[0].y + l.size * (ASCENT + DESCENT)}
        className={`edit-line ${edit ? 'edited' : ''}`}
        strokeWidth={1 / px}
        strokeDasharray={gone ? `${4 / px} ${3 / px}` : undefined}
        style={{ cursor: l.editable ? 'text' : 'not-allowed' }}
        onPointerDown={(e) => !e.button && void pick(u, e)}
      />
    )
  })
}

/** Where the caret goes when an editor opens. */
let startCaret = 0

interface Unit {
  line: TextLine
  lines?: string[]
  edit?: TextEdit
}

interface EditorProps {
  page: Page
  px: number
  text: PageText
  plan: PushPlan
  line: TextLine
  /** Set for a paragraph: the lines it is made of. */
  lines?: string[]
  fonts: EditFonts
  at: At
  size: [number, number]
}

/**
 * The page itself shows the text, drawn from the edited file, so what is seen is what gets saved.
 * An invisible text field takes the keyboard and input methods; caret and selection are drawn here.
 */
function LineEditor({ page, px, text, plan, line, lines, fonts, at, size }: EditorProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useStore((s) => s.fontRev)
  const doc = useDoc()!
  const para = isParagraph(line) ? line : null
  const ids = lines ?? [line.id]
  const covers = (e: TextEdit) => ids.includes(e.line) || !!e.flow?.lines.some((id) => ids.includes(id))
  const edit = page.edits?.find((e) => e.line === line.id && !e.flow === !para) ?? startEdit(line)
  const latest = useRef(edit)
  latest.current = edit
  const layout = layoutEdit(text, line, edit, fonts)
  const value = editText(edit)
  const [range, setRange] = useState<[number, number]>([startCaret, startCaret])
  const [from, to] = [Math.min(range[0], value.length), Math.min(range[1], value.length)]
  /** The caret stands at the end of a row rather than at the start of the next. */
  const [late, setLate] = useState(false)
  /** Where the caret wants to be while moving up and down. */
  const goal = useRef<number | null>(null)
  const [place, setPlace] = useState({ left: 0, top: 0 })

  const read = () => {
    const el = field.current
    if (el) setRange((r) => (r[0] === el.selectionStart && r[1] === el.selectionEnd ? r : [el.selectionStart, el.selectionEnd]))
  }
  const select = (a: number, b: number, back = false) => {
    field.current!.focus({ preventScroll: true })
    field.current!.setSelectionRange(Math.min(a, b), Math.max(a, b), back ? 'backward' : 'forward')
    read()
  }
  useEffect(() => select(startCaret, startCaret), [])

  /** Puts the edits on the page and moves what follows, on later pages too. */
  const store = (edits: (old: TextEdit[]) => TextEdit[], merge?: string) => {
    let missing: Page | undefined
    let before: Page[] = []
    const lay = (pages: Page[]) => {
      const next = pages.map((p) => {
        if (p.id !== page.id) return p
        const list = edits(p.edits ?? [])
        return { ...p, edits: list.length ? list : undefined }
      })
      const r = reflow(before, next, page.id, textNow, fonts)
      missing = r.missing
      return r.pages
    }
    change((pages) => lay((before = pages)), merge)
    // Pages further on are read when they are needed for the first time.
    const resume = async () => {
      while (missing) {
        const now = activeDoc()!.pages
        await originalText(missing)
        if (get().docs.every((d) => d.pages !== now)) return
        amend(now, (pages) => {
          const r = reflow(before, pages, page.id, textNow, fonts)
          missing = r.missing
          return r.pages
        })
      }
    }
    resume().catch((e) => console.warn(e))
  }
  // Ready before they are needed.
  const here = doc.pages.findIndex((p) => p.id === page.id)
  useEffect(() => {
    for (const p of doc.pages.slice(Math.max(0, here - 1), here + 3)) if (p.src) originalText(p).catch(() => {})
  }, [here, doc.pages.length])

  const commit = (next: TextEdit, merge: string) => {
    if (next === latest.current) return
    latest.current = next
    // Turning off "push" before typing has to last until the text is typed.
    store((old) => [...old.filter((e) => !covers(e)), ...(!isUnchanged(line, next) || next.flow?.push === false ? [next] : [])], `${merge}:${page.id}:${line.id}`)
  }
  const chars = (): [number, number] => (from === to ? [0, edit.chars.length] : charRange(edit, from, to))
  const style = edit.styles[edit.chars[Math.min(chars()[0], edit.chars.length - 1)]?.s ?? 0]
  const original = line.styles[style.from]
  const own = text.fonts.find((f) => f.id === style.font)
  const patch = (p: Parameters<typeof restyle>[2]) => commit(restyle(latest.current, chars(), p), `style-${Object.keys(p)[0]}`)
  const close = () => set({ textEdit: null })

  // Rows can stand on several pages; each part has its own place, as seen from this page.
  const seats = [...new Set(layout.rows.map((r) => partOf(line, plan, r.y)))].map((part) => {
    const rows = layout.rows.filter((r) => partOf(line, plan, r.y) === part)
    const to = part ? doc.pages.findIndex((p) => p.flow?.carry?.from === page.id && p.flow.carry.part === part) : here
    const c = part ? doc.pages[to]?.flow!.carry! : null
    const m = to < 0 ? lineToView(line, page, plan) : mul([1, 0, 0, 1, ...pageOffset(doc.pages, here, to, px)], lineToView(line, doc.pages[to], plan, c ? c.at - c.lo : 0))
    return { part, rows, m, inv: invert(m), top: rows[0].y - line.size * ASCENT, height: rows[rows.length - 1].y - rows[0].y + line.size * (ASCENT + DESCENT) }
  })
  const seatOf = (row: number) => seats.find((s) => s.rows.includes(layout.rows[row])) ?? seats[0]
  const { m, inv } = seats[0]
  const point = (e: { clientX: number; clientY: number }) => {
    const p = at(e)
    // The part under the pointer, or the nearest.
    const off = (s: (typeof seats)[number]) => {
      const [, y] = apply(s.inv, p)
      return Math.max(s.top - y, y - s.top - s.height, 0)
    }
    const seat = seats.reduce((a, b) => (off(b) < off(a) ? b : a))
    const [x, y] = apply(seat.inv, p)
    const l = layoutEdit(text, line, latest.current, fonts)
    const row = rowAt(l, line.size, Math.max(seat.top + 0.1, Math.min(seat.top + seat.height - line.size * DESCENT - 0.1, y)))
    const o = offsetIn(latest.current, l, row, x)
    setLate(row < l.rows.length - 1 && o === offsets(latest.current)[l.rows[row].to])
    goal.current = null
    return o
  }
  const top = -line.size * ASCENT
  const tall = line.size * (ASCENT + DESCENT)
  const left = layout.start
  const width = Math.max(layout.width, line.size * 0.3)
  const spot = placeOf(edit, layout, to, late && from === to)
  const seat = seatOf(spot.row)
  const corners = ([[left, seat.top], [left + width, seat.top], [left, seat.top + seat.height], [left + width, seat.top + seat.height]] as [number, number][]).map((c) => apply(seat.m, c))
  const box = { x1: Math.min(...corners.map((c) => c[0])) * px, x2: Math.max(...corners.map((c) => c[0])) * px, y1: Math.min(...corners.map((c) => c[1])) * px, y2: Math.max(...corners.map((c) => c[1])) * px }
  const caretAt = apply(seat.m, [spot.x, spot.y])
  const starts = offsets(edit)
  const marked = from === to ? [] : layout.rows.flatMap((r, i) => {
    const [a, b] = [Math.max(from, starts[r.from]), Math.min(to, starts[r.to])]
    if (a >= b) return []
    const x = xIn(starts, layout.placed, r, a)
    return [{ i, x, y: r.y, w: Math.max(xIn(starts, layout.placed, r, b) - x, line.size * 0.15) }]
  })
  const [colLeft, colRight] = para ? columnOf(para, edit) : [0, 0]
  const grip = edit.anchor === 'right' ? colLeft : colRight
  const crowded = !!para && !isUnchanged(line, edit) && (collides(text, line, edit, layout, ids, plan.line, (y, id) => (id && text.lines.find((l) => l.id === id)!.y >= plan.foot ? 0 : plan.strip(y - 1))) || (!edit.flow!.push && cutOff(line, layout)))

  /** Up, down, Home and End follow the lines on the page, which the text field knows nothing about. */
  const move = (key: string, extend: boolean) => {
    const el = field.current!
    const back = el.selectionDirection === 'backward'
    const now = back ? el.selectionStart : el.selectionEnd
    const fixed = back ? el.selectionEnd : el.selectionStart
    const here = placeOf(edit, layout, now, late && from === to)
    let target: number
    let end = false
    if (key === 'home') target = starts[layout.rows[here.row].from]
    else {
      let row = here.row
      if (key === 'end') target = starts[rowEnd(edit, layout.rows[row], row === layout.rows.length - 1)]
      else {
        goal.current ??= here.x
        row += key === 'arrowup' ? -1 : 1
        target = row < 0 ? 0 : row >= layout.rows.length ? value.length : offsetIn(edit, layout, row, goal.current)
      }
      end = row >= 0 && row < layout.rows.length - 1 && target === starts[layout.rows[row].to]
    }
    if (extend) select(fixed, target, target < fixed)
    else select(target, target)
    setLate(end)
  }

  const toggle = () => {
    if (!para) {
      const p = paragraphWith(text, line.id)
      if (!p) return
      const old = page.edits?.filter((e) => p.flow.lines.includes(e.line)) ?? []
      const next = mergeEdits(p, startEdit(p), old)
      if (old.length) store((q) => [...q.filter((e) => !old.includes(e)), ...(isUnchanged(p, next) ? [] : [next])])
      startCaret = Math.max(0, editText(next).indexOf(value.trim())) + to
      set({ textEdit: { page: page.id, line: p.id, lines: p.flow.lines } })
    } else if (para.rows.length === 1) {
      const { flow: _, ...rest } = edit
      const next: TextEdit = { ...rest, anchor: edit.anchor === 'justify' ? 'left' : edit.anchor, chars: edit.chars.map((c) => (c.c === '\n' ? { ...c, c: ' ' } : c)) }
      const single = originalOf(text, line.id)!
      if (page.edits?.some(covers)) store((q) => [...q.filter((e) => !covers(e)), ...(isUnchanged(single, next) ? [] : [next])])
      startCaret = to
      set({ textEdit: { page: page.id, line: line.id } })
    } else {
      if (page.edits?.some(covers)) store((q) => q.filter((e) => !covers(e)))
      const row = para.rows[spot.row]
      startCaret = to - starts[row.from]
      set({ textEdit: { page: page.id, line: row.id } })
    }
  }

  // Follow the caret to another page.
  const caretPart = useRef(seat.part)
  useLayoutEffect(() => {
    if (caretPart.current === seat.part) return
    caretPart.current = seat.part
    const view = popup.current!.closest('[data-testid=viewer]')!
    const r = view.getBoundingClientRect()
    const y = popup.current!.parentElement!.getBoundingClientRect().top + caretAt[1] * px - r.top
    if (y < 60 || y > r.height - 60) view.scrollTop += y - r.height / 2
  }, [seat.part])

  // Next to the line, inside the visible part of the page area. It stays put while typing.
  useLayoutEffect(() => {
    const el = popup.current!
    const view = el.closest('[data-testid=viewer]')!.getBoundingClientRect()
    const host = el.parentElement!.getBoundingClientRect()
    const { offsetWidth: pw, offsetHeight: ph } = el
    const above = box.y1 - ph - 10
    const fits = above >= view.top - host.top + 4
    setPlace({
      left: Math.max(view.left - host.left + 8, Math.min(box.x1, view.right - host.left - pw - 24)),
      top: fits ? above : Math.max(view.top - host.top + 4, Math.min(box.y2 + 10, view.bottom - host.top - ph - 8)),
    })
  }, [px, line.id, totalRot(page), layout.rows.length, seat.part])

  return (
    <>
      <svg viewBox={`0 0 ${size[0]} ${size[1]}`} className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {seats.map((s) => (
        <g key={s.part} transform={`matrix(${s.m.join(' ')})`}>
          {marked.filter((k) => s.rows.includes(layout.rows[k.i])).map((k) => <rect key={k.i} data-testid="text-selection" x={k.x} y={k.y + top} width={k.w} height={tall} fill="rgb(0 110 200 / 0.28)" />)}
          <rect
            data-testid="text-line"
            x={left - 2 / px}
            y={s.top}
            width={width + 4 / px}
            height={s.height}
            fill="transparent"
            stroke="#0b7a75"
            strokeWidth={1.25 / px}
            style={{ pointerEvents: 'all', cursor: 'text', touchAction: 'none' }}
            onPointerDown={(e) => {
              if (e.button) return
              e.preventDefault()
              e.stopPropagation()
              const a = e.shiftKey ? from : point(e)
              if (e.detail > 1 || e.shiftKey) return select(a, point(e))
              select(a, a)
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
              const el = field.current!
              const fixed = el.selectionDirection === 'backward' ? el.selectionEnd : el.selectionStart
              const now = point(e)
              select(fixed, now, now < fixed)
            }}
            onDoubleClick={(e) => {
              const o = point(e)
              const a = value.slice(0, o).search(/\S+$/)
              const b = value.slice(o).search(/\s|$/)
              select(a < 0 ? o : a, o + b)
            }}
          />
          {from === to && s === seat && <line className="text-caret" x1={spot.x} x2={spot.x} y1={spot.y + top + tall * 0.08} y2={spot.y + top + tall * 0.94} stroke="#0b5d5e" strokeWidth={1.5 / px} />}
          {para && s === seats[0] && (
            <g
              data-testid="text-width"
              style={{ pointerEvents: 'all', cursor: Math.abs(m[0]) > Math.abs(m[1]) ? 'ew-resize' : 'ns-resize', touchAction: 'none' }}
              onPointerDown={(e) => {
                if (e.button) return
                e.preventDefault()
                e.stopPropagation()
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                const [x] = apply(inv, at(e))
                const width = edit.anchor === 'right' ? colRight - x : edit.anchor === 'center' ? Math.abs(x - (colLeft + colRight) / 2) * 2 : x - colLeft
                commit({ ...latest.current, flow: { ...latest.current.flow!, width: Math.max(line.size * 2, width) } }, 'width')
              }}
            >
              <title>{tr('textWidth')}</title>
              <line x1={grip} x2={grip} y1={s.top} y2={s.top + s.height} stroke="#0b7a75" strokeWidth={1 / px} strokeDasharray={`${3 / px} ${3 / px}`} />
              <rect x={grip - 6 / px} y={s.top} width={12 / px} height={s.height} fill="transparent" />
              <rect x={grip - 4 / px} y={s.top + s.height / 2 - 9 / px} width={8 / px} height={18 / px} rx={3 / px} fill="#fff" stroke="#0b7a75" strokeWidth={1.25 / px} />
            </g>
          )}
        </g>
        ))}
      </svg>
      <textarea
        ref={field}
        aria-label={tr('originalText')}
        value={value}
        spellCheck={false}
        autoComplete="off"
        wrap="off"
        rows={1}
        onChange={(e) => {
          commit(retype(latest.current, e.target.value), 'type')
          setLate(false)
          goal.current = null
          read()
        }}
        onSelect={read}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          const key = e.key.toLowerCase()
          const ctrl = e.ctrlKey || e.metaKey
          const take = (fn: () => void) => {
            e.preventDefault()
            e.stopPropagation()
            fn()
          }
          if (key === 'escape' || key === 'tab' || (key === 'enter' && (!para || ctrl))) take(close)
          else if (para && !ctrl && ['arrowup', 'arrowdown', 'home', 'end'].includes(key)) take(() => {
            const vertical = key.startsWith('arrow')
            if (!vertical) goal.current = null
            move(key, e.shiftKey)
          })
          else if (key.startsWith('arrow') || key === 'home' || key === 'end') {
            goal.current = null
            setLate(false)
          } else if (ctrl && key === 'z') take(e.shiftKey ? redo : undo)
          else if (ctrl && key === 'y') take(redo)
          else if (ctrl && key === 'b') take(() => !own?.bold && patch({ bold: !style.bold }))
          else if (ctrl && key === 'i') take(() => !own?.italic && patch({ italic: !style.italic }))
        }}
        // Kept at the caret, where input methods show their candidates.
        className="pointer-events-none absolute m-0 resize-none overflow-hidden border-0 p-0 whitespace-pre opacity-0 outline-none"
        style={{ left: caretAt[0] * px, top: caretAt[1] * px - line.size * px, width: 2, height: line.size * px * 1.2, fontSize: line.size * px }}
      />
      <div ref={popup} className="absolute z-10" style={place} onPointerDown={(e) => e.stopPropagation()}>
        <TextProps
          text={text}
          style={style}
          original={original}
          own={own}
          anchor={edit.anchor}
          partial={from !== to}
          substituted={layout.substituted}
          missing={layout.missing}
          changed={!isUnchanged(line, edit)}
          crowded={crowded}
          push={para && edit.flow!.push}
          noRoom={plan.blocked.has(line.id)}
          onPush={() => commit({ ...latest.current, flow: { ...latest.current.flow!, push: !latest.current.flow!.push } }, 'push')}
          leading={para && (edit.flow!.leading / line.size) * 100}
          canToggle={!para || para.rows.length === 1 || isUnchanged(line, edit)}
          onToggle={toggle}
          onLeading={(n) => commit({ ...latest.current, flow: { ...latest.current.flow!, leading: (n / 100) * line.size } }, 'leading')}
          onPatch={(p) => {
            patch(p)
            if (!('size' in p) && !('tracking' in p) && !('color' in p)) field.current?.focus({ preventScroll: true })
          }}
          onAnchor={(anchor) => commit({ ...latest.current, anchor }, 'anchor')}
          onReset={() => { commit(startEdit(line), 'reset'); select(0, 0) }}
          onDelete={() => { commit({ ...latest.current, chars: [] }, 'delete'); close() }}
          onDone={close}
          onFindFont={async () => {
            const names = line.styles.map((s) => s.font.name)
            if (!(await lookUpFonts(names))) toast(tr('fontNotFound', [...new Set(names)].join(', ')))
            field.current?.focus({ preventScroll: true })
          }}
        />
      </div>
    </>
  )
}
