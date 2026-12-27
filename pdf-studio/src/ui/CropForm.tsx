import { useEffect, useMemo, useRef, useState } from 'react'
import { rotatedSize } from '../core/geometry'
import { LINE_HEIGHT } from '../core/textLayout'
import { around, common, fitMargins, type Margins, marginsOf, MM, SIDES } from '../core/trim'
import { type Page, totalRot } from '../core/types'
import { measure } from '../state/actions'
import { useT } from '../state/i18n'
import { type DialogKind, useDoc } from '../state/store'
import { PageCanvas } from './PageCanvas'
import { usePageChoice } from './PageChoice'
import { StaticObjects } from './Shape'

const PREVIEW = { w: 300, h: 400 }
type Mode = 'hand' | 'same' | 'each'
const round = (v: number) => Math.round((v / MM) * 10) / 10
const NONE: Margins = { top: 0, right: 0, bottom: 0, left: 0 }

/** Added headers and page numbers stand at the edge of what is left, and need room there. */
function kept(p: Page, ink: Margins, keep: number): Margins {
  const m = p.marks
  const out = around(ink, keep)
  if (!m) return out
  const line = m.size * (LINE_HEIGHT + 0.6)
  if (m.header.some((s) => s.trim())) out.top = Math.min(out.top, ink.top - m.top - line)
  if (m.footer.some((s) => s.trim())) out.bottom = Math.min(out.bottom, ink.bottom - m.bottom - line)
  return out
}

/** Which margins to cut off, by hand or around the content. Answers with the margins of each page; null shows all of it again. */
export function CropForm({ spec, done }: { spec: Extract<DialogKind, { kind: 'crop' }>; done: (v: Map<number, Margins | null> | null) => void }) {
  const t = useT()
  const { pages } = useDoc()!
  const { chosen, field } = usePageChoice(spec, t('cropPages'))
  const [mode, setMode] = useState<Mode>('hand')
  const [hand, setHand] = useState<Margins>(() => marginsOf(pages[spec.current]))
  const [keep, setKeep] = useState(5 * MM)
  const [ink, setInk] = useState<Map<number, Margins | null>>(new Map())
  const [count, setCount] = useState(0)
  const [failed, setFailed] = useState(false)
  const [at, setAt] = useState(spec.current)

  const key = chosen?.join() ?? ''
  const open = useMemo(() => (mode === 'hand' || !chosen ? [] : [...new Set(chosen)].filter((i) => !ink.has(i))), [mode, key, ink])
  useEffect(() => {
    if (!open.length || failed) return
    const abort = new AbortController()
    // Not on every key while a range is typed.
    const timer = setTimeout(() => {
      setCount(0)
      measure(open, abort.signal, (n) => !abort.signal.aborted && setCount(n)).then(
        (list) => !abort.signal.aborted && setInk((old) => new Map([...old, ...list.map((m, k) => [open[k], m] as const)])),
        (e) => {
          console.warn(e)
          if (!abort.signal.aborted) setFailed(true)
        },
      )
    }, 250)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [open, failed])

  const sizes = useMemo(() => pages.map((p) => rotatedSize(totalRot(p), p.width, p.height)), [pages])
  const cuts = useMemo(() => {
    const out = new Map<number, Margins>()
    if (!chosen || open.length) return out
    const own = (i: number) => {
      const m = ink.get(i)
      return m ? [kept(pages[i], m, keep)] : []
    }
    const all = mode === 'hand' ? hand : mode === 'same' ? common(chosen.flatMap(own)) : null
    for (const i of chosen) {
      const m = mode === 'each' ? own(i)[0] : all
      if (m) out.set(i, fitMargins(m, ...sizes[i]))
    }
    return out
  }, [mode, hand, ink, keep, key, open, pages, sizes])

  const page = pages[at]
  const [w, h] = sizes[at]
  const s = Math.min(PREVIEW.w / w, PREVIEW.h / h)
  const now = cuts.get(at)
  const out = now ?? (chosen?.includes(at) ? NONE : marginsOf(page))
  const waiting = open.length > 0 && !failed
  const trimmed = chosen?.some((i) => pages[i].trim)
  const ready = !waiting && cuts.size > 0 && [...cuts].some(([i, m]) => pages[i].trim || SIDES.some((x) => m[x] >= 0.5))
  const adjust = (m: Margins) => {
    setHand(fitMargins(m, w, h))
    setMode('hand')
  }
  const choose = (m: Mode) => {
    setFailed(false)
    setMode(m)
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready) done(cuts) }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('cropTitle')}</h2>
      <div className="flex gap-5">
        <div className="grid min-w-0 flex-1 content-start gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-dim">{t('cropHow')}</legend>
            {(['hand', 'same', 'each'] as const).map((m) => (
              <label key={m} className="flex items-start gap-1.5">
                <input type="radio" name="how" className="mt-1 accent-accent" checked={mode === m} onChange={() => choose(m)} />
                <span>{t(`crop_${m}`)}<span className="block text-xs text-dim">{t(`crop_${m}Note`)}</span></span>
              </label>
            ))}
          </fieldset>
          {mode === 'hand' ? (
            <fieldset>
              <legend className="mb-1 text-dim">{t('cropSides')}</legend>
              <div className="grid grid-cols-4 gap-2">
                {SIDES.map((x) => <Length key={x} label={t(`crop_${x}`)} value={hand[x]} change={(v) => setHand({ ...hand, [x]: v })} />)}
              </div>
            </fieldset>
          ) : (
            <div className="w-32"><Length label={t('cropKeep')} value={keep} change={setKeep} /></div>
          )}
          {field}
          <p role="status" className={`min-h-5 ${chosen && !failed ? 'text-dim' : 'text-danger'}`}>
            {!chosen ? t('badRange', pages.length) : failed ? t('cropFailed') : waiting ? t('cropMeasuring', count, open.length) : mode !== 'hand' && !cuts.size ? t('cropEmpty') : now ? t('cropSize', round(w - out.left - out.right), round(h - out.top - out.bottom)) : ''}
          </p>
          <p className="text-xs text-dim">{t('cropHidden')}</p>
        </div>
        <div className="grid shrink-0 content-start justify-items-center gap-2" style={{ width: PREVIEW.w }}>
          <div data-testid="crop-preview" className="relative isolate bg-white shadow-sm outline outline-edge" style={{ width: w * s, height: h * s }}>
            <PageCanvas page={{ ...page, trim: undefined }} pxPerPt={s} />
            <StaticObjects page={page} w={w} h={h} />
            <Frame w={w} h={h} s={s} m={out} change={chosen?.includes(at) && !waiting ? adjust : undefined} />
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!at} onClick={() => setAt(at - 1)}>‹</button>
            <span>{at + 1} / {pages.length}</span>
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={at >= pages.length - 1} onClick={() => setAt(at + 1)}>›</button>
          </div>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        {trimmed && <button type="button" className="btn mr-auto" onClick={() => done(new Map(chosen!.map((i) => [i, null])))}>{t('cropReset')}</button>}
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!ready}>{t('cropApply')}</button>
      </div>
    </form>
  )
}

/** A length in millimetres; what is being typed stays as typed. */
function Length({ label, value, change }: { label: string; value: number; change: (v: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <label className="grid gap-1">
      <span className="text-xs text-dim">{label}</span>
      <input
        type="number" min={0} step="any" className="field" value={typed ?? round(value)}
        onBlur={() => setTyped(null)}
        onChange={(e) => {
          setTyped(e.target.value)
          const v = Number(e.target.value)
          if (Number.isFinite(v) && v >= 0) change(v * MM)
        }}
      />
    </label>
  )
}

/** What stays of the page, with grips to drag. */
function Frame({ w, h, s, m, change }: { w: number; h: number; s: number; m: Margins; change?: (m: Margins) => void }) {
  const from = useRef<{ x: number; y: number; m: Margins } | null>(null)
  const [x1, y1, x2, y2] = [m.left, m.top, w - m.right, h - m.bottom]
  const r = 5 / s
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full touch-none overflow-visible">
      <path d={`M0 0H${w}V${h}H0ZM${x1} ${y1}V${y2}H${x2}V${y1}Z`} fill="#000" fillOpacity={0.45} fillRule="evenodd" />
      <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} fill="none" stroke="#0b7a75" strokeWidth={1.5 / s} />
      {change && [0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => {
        if (u === 0.5 && v === 0.5) return null
        const cursor = u === 0.5 ? 'ns-resize' : v === 0.5 ? 'ew-resize' : u === v ? 'nwse-resize' : 'nesw-resize'
        const move = (e: React.PointerEvent) => {
          const f = from.current
          if (!f) return
          const [dx, dy] = [(e.clientX - f.x) / s, (e.clientY - f.y) / s]
          const next = { ...f.m }
          // One side does not push the other.
          if (u === 0) next.left = Math.min(w - next.right - 30, f.m.left + dx)
          if (u === 1) next.right = Math.min(w - next.left - 30, f.m.right - dx)
          if (v === 0) next.top = Math.min(h - next.bottom - 30, f.m.top + dy)
          if (v === 1) next.bottom = Math.min(h - next.top - 30, f.m.bottom - dy)
          change(next)
        }
        const [cx, cy] = [x1 + (x2 - x1) * u, y1 + (y2 - y1) * v]
        return (
          <g
            key={`${u}${v}`} data-grip={`${u}${v}`} style={{ cursor }}
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, y: e.clientY, m } }}
            onPointerMove={move}
            onPointerUp={() => (from.current = null)}
            onPointerCancel={() => (from.current = null)}
          >
            <rect x={cx - r * 2} y={cy - r * 2} width={r * 4} height={r * 4} fill="transparent" />
            <rect x={cx - r} y={cy - r} width={r * 2} height={r * 2} fill="#fff" stroke="#0b7a75" strokeWidth={1.5 / s} />
          </g>
        )
      }))}
    </svg>
  )
}
