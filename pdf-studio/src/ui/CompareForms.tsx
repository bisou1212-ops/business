import { ChevronDown, ChevronUp, Minus, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Change, ChangeKind } from '../core/compare'
import { changeLabel, type ChangeSort, looksLabel, sortOf } from '../services/compareReport'
import type { PDFDocumentProxy } from '../services/pdfjs'
import { useT } from '../state/i18n'
import type { DialogKind } from '../state/store'

type Props<K extends DialogKind['kind']> = { spec: Extract<DialogKind, { kind: K }>; done: (v: unknown) => void }

/** With which document, and which of the two came first. */
export function CompareForm({ spec, done }: Props<'compareWith'>) {
  const t = useT()
  const [other, setOther] = useState<string | null>(spec.others[0]?.id ?? null)
  const [newer, setNewer] = useState(true)
  return (
    <form onSubmit={(e) => { e.preventDefault(); done({ other, newer }) }}>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('compareTitle')}</h2>
      <p className="mb-3 break-words">{t('compareBody', spec.name)}</p>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-dim">{t('compareOther')}</legend>
        {[...spec.others, { id: null, name: t('compareFile') }].map((o) => (
          <label key={o.id ?? ''} className="flex items-start gap-2">
            <input type="radio" name="other" checked={other === o.id} onChange={() => setOther(o.id)} className="mt-0.5 accent-accent" />
            <span className="min-w-0 break-words">{o.name}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="mt-4 grid gap-1.5">
        <legend className="mb-1.5 text-dim">{t('compareOrder')}</legend>
        {[true, false].map((v) => (
          <label key={String(v)} className="flex items-center gap-2">
            <input type="radio" name="order" checked={newer === v} onChange={() => setNewer(v)} className="accent-accent" />
            {t(v ? 'compareNewer' : 'compareOlder')}
          </label>
        ))}
      </fieldset>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main">{t('compareStart')}</button>
      </div>
    </form>
  )
}

const KINDS: ChangeKind[] = ['text', 'moved', 'style', 'picture']
const TONE: Record<ChangeSort, string> = { changed: '#b45309', added: '#15803d', removed: '#c02626', moved: '#1d4ed8', style: '#7c3aed' }

/** Both documents side by side, with everything that differs marked and listed. */
export function CompareView({ spec, done }: Props<'compared'>) {
  const t = useT()
  const { result, names } = spec
  const { changes, rows, sides } = result
  const [hidden, setHidden] = useState<ChangeKind[]>([])
  const [at, setAt] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  const area = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = area.current!
    const seen = new ResizeObserver(() => setWidth(el.clientWidth))
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  const kinds = KINDS.filter((k) => changes.some((c) => c.kind === k))
  const shown = useMemo(() => changes.filter((c) => !hidden.includes(c.kind)), [changes, hidden])
  /** On each page of each side. */
  const marks = useMemo(() => {
    const out = [new Map<number, Mark[]>(), new Map<number, Mark[]>()]
    const put = (s: number, page: number, m: Mark) => out[s].set(page, [...(out[s].get(page) ?? []), m])
    for (const c of shown) for (const s of [0, 1]) {
      const places = s ? c.b : c.a
      for (const p of places) put(s, p.page, { change: c, box: p.box, spot: false })
      const spot = c.at[s]
      if (!places.length && spot) put(s, spot.page, { change: c, box: spot.box, spot: true })
    }
    return out
  }, [shown])
  const widest = Math.max(1, ...sides.flatMap((s) => s.pages.map((p) => p.w)))
  const scale = width ? Math.max(0.05, ((width - 44) / 2 / widest) * zoom) : 0
  const index = shown.findIndex((c) => c.id === at)

  const go = (c: Change, side?: 0 | 1) => {
    setAt(c.id)
    const s = side ?? (c.b.length || !c.a.length ? 1 : 0)
    const place = (s ? c.b : c.a)[0]
    if (!place) return
    // Once the marks of the choice are drawn.
    requestAnimationFrame(() => {
      const sheet = area.current?.querySelector<HTMLElement>(`[data-sheet="${s}/${place.page}"]`)
      if (!sheet || !area.current) return
      const [r, a] = [sheet.getBoundingClientRect(), area.current.getBoundingClientRect()]
      area.current.scrollBy({
        top: r.top - a.top + place.box.y * scale - a.height / 3,
        left: zoom > 1 ? r.left - a.left + (place.box.x + place.box.w / 2) * scale - a.width / 2 : 0,
      })
      list.current?.querySelector(`[data-change="${c.id}"]`)?.scrollIntoView({ block: 'nearest' })
    })
  }
  const step = (by: number) => {
    if (shown.length) go(shown[index < 0 ? (by > 0 ? 0 : shown.length - 1) : (index + by + shown.length) % shown.length])
  }
  const pages = (l: number[]) => t('comparePages', l.slice(0, 12).map((i) => i + 1).join(', ') + (l.length > 12 ? '…' : ''))
  const blind = [0, 1].flatMap((s) => (result.blind[s].length ? [`${t(s ? 'compareNew' : 'compareOld')} ${pages(result.blind[s])}`] : [])).join(', ')

  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h2 id="dialog-title" className="text-base font-semibold">{t('compareTitle')}</h2>
        <p role="status">{changes.length ? t('compareCount', changes.length) : t('compareSame')}</p>
        {kinds.length > 1 && kinds.map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-accent" checked={!hidden.includes(k)} onChange={() => setHidden(hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k])} />
            {t(`compare_${k}`)} <span className="text-dim tabular-nums">{changes.filter((c) => c.kind === k).length}</span>
          </label>
        ))}
        <span className="flex-1" />
        <span className="flex items-center" role="group" aria-label={t('compareZoom')}>
          <button type="button" className="icon-btn" aria-label={t('zoomOut')} disabled={zoom <= 0.5} onClick={() => setZoom(Math.max(0.5, zoom / 1.25))}><Minus size={16} /></button>
          <span className="w-11 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" className="icon-btn" aria-label={t('zoomIn')} disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom * 1.25))}><Plus size={16} /></button>
        </span>
        <button type="button" className="icon-btn" aria-label={t('comparePrev')} title={t('comparePrev')} disabled={!shown.length} onClick={() => step(-1)}><ChevronUp size={16} /></button>
        <span className="min-w-12 text-center tabular-nums" data-testid="compare-at">{shown.length ? t('compareSelected', index + 1, shown.length) : ''}</span>
        <button type="button" autoFocus className="icon-btn" aria-label={t('compareNext')} title={t('compareNext')} disabled={!shown.length} onClick={() => step(1)}><ChevronDown size={16} /></button>
        {spec.canSave && changes.length > 0 && <button type="button" className="btn !py-1" onClick={() => done('save')}>{t('compareSave')}</button>}
        <button type="button" className="icon-btn" aria-label={t('close')} title={t('close')} onClick={() => done(null)}><X size={16} /></button>
      </div>
      {(blind || result.unseen.length > 0 || result.restyled) && (
        <div className="mb-2 grid gap-0.5 text-xs text-dim">
          {blind && <p>{t('compareBlind', blind)}</p>}
          {result.unseen.length > 0 && <p>{t('compareUnseen', `${t('compareNew')} ${pages(result.unseen)}`)}</p>}
          {result.restyled && <p>{t('compareRestyled')}</p>}
        </div>
      )}
      <div className="flex min-h-0 flex-1 gap-3">
        {changes.length > 0 && (
          <div ref={list} role="list" aria-label={t('compareList')} className="w-72 shrink-0 overflow-y-auto rounded border border-edge">
            {!shown.length && <p className="p-3 text-dim">{t('compareNone')}</p>}
            {shown.map((c) => <Entry key={c.id} change={c} active={c.id === at} go={go} />)}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col rounded border border-edge bg-desk">
          <div className="grid grid-cols-2 border-b border-edge bg-bar">
            {names.map((n, i) => <p key={i} className="truncate px-3 py-1" title={n}><b>{t(i ? 'compareNew' : 'compareOld')}</b> <span className="text-dim">{n}</span></p>)}
          </div>
          <div ref={area} tabIndex={0} data-testid="compare-pages" className="relative min-h-0 flex-1 overflow-auto">
            {scale > 0 && rows.map((r, i) => (
              <div key={i} className="grid w-max gap-3 p-2" style={{ gridTemplateColumns: `repeat(2, ${Math.max((width - 44) / 2, widest * scale)}px)` }}>
                {([0, 1] as const).map((s) => {
                  const page = r[s]
                  const other = sides[1 - s].pages[r[1 - s] ?? 0]
                  if (page === null) return <div key={s} className="mx-auto grid place-items-center rounded border-2 border-dashed border-edge text-dim" style={{ width: other.w * scale, height: other.h * scale }}>{t('compareNoPage')}</div>
                  const { w, h } = sides[s].pages[page]
                  return (
                    <div key={s} className="mx-auto">
                      <div data-sheet={`${s}/${page}`} className="relative bg-white shadow" style={{ width: w * scale, height: h * scale }}>
                        <Sheet pdf={result.pdfs[s]} index={page} scale={scale} />
                        {(marks[s].get(page) ?? []).map((m, k) => <MarkBox key={k} mark={m} scale={scale} active={m.change.id === at} pick={() => go(m.change, m.spot ? undefined : s)} />)}
                      </div>
                      <p className="mt-0.5 text-center text-xs text-dim">{t('comparePages', page + 1)}</p>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Entry({ change: c, active, go }: { change: Change; active: boolean; go: (c: Change, side?: 0 | 1) => void }) {
  const t = useT()
  const sort = sortOf(c)
  const [a, b] = [c.a[0]?.page, c.b[0]?.page]
  const quote = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s)
  return (
    <div role="listitem" data-change={c.id} className={`border-b border-edge ${active ? 'bg-accent-soft' : 'hover:bg-hover'}`} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 56px' }}>
      <button type="button" className="block w-full px-3 py-2 text-left break-words" aria-current={active} onClick={() => go(c)}>
        <span className="mb-0.5 flex items-center gap-1.5 text-xs">
          <span className="size-2 shrink-0 rounded-full" style={{ background: TONE[sort] }} />
          <b>{changeLabel(c, t)}</b>
          <span className="text-dim">{a !== undefined && b !== undefined && a !== b ? `${t('comparePages', a + 1)} → ${t('comparePages', b + 1)}` : t('comparePages', (b ?? a ?? 0) + 1)}</span>
        </span>
        {c.kind === 'text' && c.before && <span className="block text-dim line-through decoration-1">{quote(c.before)}</span>}
        {c.kind !== 'picture' && c.after && <span className="block">{quote(c.after)}</span>}
        {c.looks && <span className="block text-xs text-dim">{looksLabel(c, t)}</span>}
      </button>
    </div>
  )
}

interface Mark {
  change: Change
  box: { x: number; y: number; w: number; h: number }
  /** Only the place where something is missing. */
  spot: boolean
}
function MarkBox({ mark: { change, box, spot }, scale, active, pick }: { mark: Mark; scale: number; active: boolean; pick: () => void }) {
  const color = TONE[sortOf(change)]
  const pad = spot ? 0 : 1
  return (
    <div
      data-mark={spot ? 'spot' : 'box'}
      onClick={pick}
      className="absolute cursor-pointer"
      style={{
        left: (box.x - pad) * scale, top: (box.y - pad) * scale, width: spot ? 3 : (box.w + pad * 2) * scale, height: (box.h + pad * 2) * scale,
        background: spot ? color : `${color}${change.kind === 'picture' ? '1c' : '38'}`,
        outline: active ? `2.5px solid ${color}` : change.kind === 'picture' ? `1.5px dashed ${color}` : undefined,
        borderBottom: !spot && change.kind !== 'picture' ? `1.5px solid ${color}` : undefined,
      }}
    />
  )
}

/** Draws a page once it comes near the view, and lets go of it again. */
function Sheet({ pdf, index, scale }: { pdf: PDFDocumentProxy; index: number; scale: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current!
    const seen = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: el.closest('[data-testid=compare-pages]'), rootMargin: '800px' })
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  useEffect(() => {
    const canvas = ref.current
    if (!near || !canvas) return
    let task: { cancel: () => void } | null = null
    let stop = false
    void (async () => {
      const p = await pdf.getPage(index + 1)
      const base = p.getViewport({ scale: 1 / p.userUnit })
      const k = Math.min(scale * (window.devicePixelRatio || 1), Math.sqrt(16e6 / (base.width * base.height)))
      const viewport = p.getViewport({ scale: k / p.userUnit })
      if (stop) return
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const run = p.render({ canvas, viewport, annotationMode: 0 })
      task = run
      await run.promise
    })().catch((e) => !stop && console.warn(e))
    return () => {
      stop = true
      task?.cancel()
      canvas.width = canvas.height = 1
    }
  }, [pdf, index, scale, near])
  return <canvas ref={ref} className="absolute inset-0 size-full" />
}
