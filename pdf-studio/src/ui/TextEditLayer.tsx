import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { apply, invert, type Matrix, mul, rotatedSize, rotation } from '../core/geometry'
import type { PageText, TextLine } from '../core/pageText'
import { charRange, type EditFonts, editText, isUnchanged, layoutEdit, type LineLayout, restyle, retype, startEdit, type TextEdit } from '../core/textEdit'
import { type Page, totalRot } from '../core/types'
import { currentFonts, findInstalled, loadFonts } from '../services/fonts'
import { fontsChanged, originalText } from '../services/pageDoc'
import { isDesktop } from '../services/platform'
import { tr } from '../state/i18n'
import { patchDoc, redo, set, toast, undo, updatePage, useDoc, useStore } from '../state/store'
import { TextProps } from './TextProps'

/** Height of a line's box around its baseline, in em. */
const ASCENT = 0.92
const DESCENT = 0.26

/** Line coordinates (x along the baseline, y down from it) → page as displayed. */
const lineToView = (l: TextLine, page: Page): Matrix => mul(rotation(totalRot(page), page.width, page.height), [l.dir[0], l.dir[1], -l.up[0], -l.up[1], l.x, l.y])

const xAt = (e: TextEdit, layout: LineLayout, offset: number) => {
  let at = 0
  for (const [i, p] of layout.placed.entries()) {
    const len = e.chars[i].c.length
    if (offset < at + len) return p.x + (p.adv * (offset - at)) / len
    at += len
  }
  const last = layout.placed[layout.placed.length - 1]
  return last ? last.x + last.adv : layout.start
}
const offsetAt = (e: TextEdit, layout: LineLayout, x: number) => {
  let at = 0
  for (const [i, p] of layout.placed.entries()) {
    if (x < p.x + p.adv / 2) return at
    at += e.chars[i].c.length
  }
  return at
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

/** Over each page while the text tool is active: shows what can be edited and hosts the editor. */
export function TextEditLayer({ page, px }: { page: Page; px: number }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const svg = useRef<SVGSVGElement>(null)
  const [text, setText] = useState<PageText | null>(null)
  const [caret, setCaret] = useState<number>(0)
  const doc = useDoc()!
  const open = useStore((s) => (s.textEdit?.page === page.id ? s.textEdit.line : null))
  const { src, index } = page

  useEffect(() => {
    let gone = false
    Promise.all([originalText(page), loadFonts()]).then(
      ([t]) => !gone && setText(t),
      (e) => {
        console.warn(e)
        if (!gone) setText({ lines: [], fonts: [], crop: { x: 0, y: 0, w, h }, root: null as never })
      },
    )
    return () => void (gone = true)
    // The original text depends on the source page alone.
  }, [src, index])

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
  }
  const fonts = currentFonts()
  const line = text?.lines.find((l) => l.id === open)

  const pick = async (l: TextLine, e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!l.editable) return toast(tr('textNotEditable'))
    const x = apply(invert(lineToView(l, page)), at(e))[0]
    // The desktop app can use the full original font for letters the file does not contain.
    if (isDesktop) await lookUpFonts(l.styles.map((s) => s.font.name))
    const edit = page.edits?.find((k) => k.line === l.id) ?? startEdit(l)
    setCaret(offsetAt(edit, layoutEdit(text!, l, edit, currentFonts()!), x))
    set({ textEdit: { page: page.id, line: l.id } })
    patchDoc(doc.id, { current: doc.pages.findIndex((p) => p.id === page.id), selection: [], object: null })
  }

  if (!text || !fonts) return null
  return (
    <div data-testid="text-edit" className="absolute inset-0" style={{ cursor: 'default' }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${w} ${h}`}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={(e) => {
          if (e.button) return
          if (!text.lines.length) toast(tr('noTextHere'))
          if (open) set({ textEdit: null })
        }}
      >
        {text.lines.map((l) => {
          if (l.id === open) return null
          const edit = page.edits?.find((k) => k.line === l.id)
          const { start, width } = edit ? layoutEdit(text, l, edit, fonts) : { start: 0, width: l.width }
          const gone = edit && !editText(edit).trim()
          return (
            <rect
              key={l.id}
              data-line={edit ? editText(edit) : l.chars.map((c) => c.ch).join('')}
              data-editable={l.editable}
              transform={`matrix(${lineToView(l, page).join(' ')})`}
              x={gone ? 0 : start}
              y={-l.size * ASCENT}
              width={Math.max(gone ? l.width : width, l.size * 0.3)}
              height={l.size * (ASCENT + DESCENT)}
              className={`edit-line ${edit ? 'edited' : ''}`}
              strokeWidth={1 / px}
              strokeDasharray={gone ? `${4 / px} ${3 / px}` : undefined}
              style={{ cursor: l.editable ? 'text' : 'not-allowed' }}
              onPointerDown={(e) => !e.button && void pick(l, e)}
            />
          )
        })}
      </svg>
      {line && <LineEditor key={line.id} page={page} px={px} text={text} line={line} fonts={fonts} caret={caret} at={at} size={[w, h]} />}
    </div>
  )
}

interface EditorProps {
  page: Page
  px: number
  text: PageText
  line: TextLine
  fonts: EditFonts
  caret: number
  at: (e: { clientX: number; clientY: number }) => [number, number]
  size: [number, number]
}

/**
 * The page itself shows the text, drawn from the edited file, so what is seen is what gets saved.
 * An invisible text field takes the keyboard and input methods; caret and selection are drawn here.
 */
function LineEditor({ page, px, text, line, fonts, caret, at, size }: EditorProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useStore((s) => s.fontRev)
  const edit = page.edits?.find((e) => e.line === line.id) ?? startEdit(line)
  const latest = useRef(edit)
  latest.current = edit
  const layout = layoutEdit(text, line, edit, fonts)
  const value = editText(edit)
  const [range, setRange] = useState<[number, number]>([caret, caret])
  const [from, to] = [Math.min(range[0], value.length), Math.min(range[1], value.length)]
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
  useEffect(() => select(caret, caret), [])

  const commit = (next: TextEdit, merge: string) => {
    if (next === latest.current) return
    latest.current = next
    updatePage(page.id, (p) => {
      const edits = (p.edits ?? []).filter((e) => e.line !== line.id)
      if (!isUnchanged(line, next)) edits.push(next)
      return { ...p, edits: edits.length ? edits : undefined }
    }, `${merge}:${page.id}:${line.id}`)
  }
  const chars = (): [number, number] => (from === to ? [0, edit.chars.length] : charRange(edit, from, to))
  const style = edit.styles[edit.chars[Math.min(chars()[0], edit.chars.length - 1)]?.s ?? 0]
  const original = line.styles[style.from]
  const own = text.fonts.find((f) => f.id === style.font)
  const patch = (p: Parameters<typeof restyle>[2]) => commit(restyle(latest.current, chars(), p), `style-${Object.keys(p)[0]}`)
  const close = () => set({ textEdit: null })

  const m = lineToView(line, page)
  const inv = invert(m)
  const point = (e: { clientX: number; clientY: number }) => offsetAt(latest.current, layoutEdit(text, line, latest.current, fonts), apply(inv, at(e))[0])
  const top = -line.size * ASCENT
  const height = line.size * (ASCENT + DESCENT)
  const left = layout.start
  const width = Math.max(layout.width, line.size * 0.3)
  const corners = ([[left, top], [left + width, top], [left, top + height], [left + width, top + height]] as [number, number][]).map((c) => apply(m, c))
  const box = { x1: Math.min(...corners.map((c) => c[0])) * px, x2: Math.max(...corners.map((c) => c[0])) * px, y1: Math.min(...corners.map((c) => c[1])) * px, y2: Math.max(...corners.map((c) => c[1])) * px }
  const caretAt = apply(m, [xAt(edit, layout, to), 0])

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
      top: fits ? above : box.y2 + 10,
    })
  }, [px, line.id, totalRot(page)])

  return (
    <>
      <svg viewBox={`0 0 ${size[0]} ${size[1]}`} className="pointer-events-none absolute inset-0 size-full overflow-visible">
        <g transform={`matrix(${m.join(' ')})`}>
          {from !== to && <rect data-testid="text-selection" x={xAt(edit, layout, from)} y={top} width={xAt(edit, layout, to) - xAt(edit, layout, from)} height={height} fill="rgb(0 110 200 / 0.28)" />}
          <rect
            data-testid="text-line"
            x={left - 2 / px}
            y={top}
            width={width + 4 / px}
            height={height}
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
          {from === to && <line className="text-caret" x1={xAt(edit, layout, to)} x2={xAt(edit, layout, to)} y1={top + height * 0.08} y2={top + height * 0.94} stroke="#0b5d5e" strokeWidth={1.5 / px} />}
        </g>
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
          if (key === 'enter' || key === 'escape' || key === 'tab') take(close)
          else if (ctrl && key === 'z') take(e.shiftKey ? redo : undo)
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
