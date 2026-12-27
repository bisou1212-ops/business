import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { applyMarks, coversText, hasMarks, type Marks, numberOf, type OldMarks, type Taken } from '../core/marks'
import { rotatedSize } from '../core/geometry'
import { listed, parseRanges } from '../core/ranges'
import { totalRot } from '../core/types'
import { scanMarks } from '../services/oldMarks'
import { currentFonts } from '../services/fonts'
import { useT } from '../state/i18n'
import { type DialogKind, useDoc, useStore } from '../state/store'
import { MarkLayer } from './MarkLayer'
import { PageCanvas } from './PageCanvas'
import { shownSize } from '../core/trim'
import { Sheet } from './Sheet'
import { StaticObjects } from './Shape'
import { WatermarkLayer } from './WatermarkLayer'

const MM = 72 / 25.4
const PREVIEW = { w: 230, h: 300 }
type Cell = ['header' | 'footer', 0 | 1 | 2]
type Which = 'all' | 'rest' | 'ranges'

/** Settings for headers, footers and page numbers. Answers with the pages as they are to be, or 'remove'. */
export function MarksForm({ spec, done }: { spec: Extract<DialogKind, { kind: 'marks' }>; done: (v: unknown) => void }) {
  const t = useT()
  const doc = useDoc()!
  const lang = useStore((s) => s.lang)
  const pages = doc.pages
  const now = pages.find((p) => p.marks)?.marks
  const token = lang === 'ko' ? { number: '{쪽}', total: '{전체}' } : { number: '{page}', total: '{pages}' }

  const [m, setM] = useState<Marks>(() => now ?? {
    header: ['', '', ''], footer: ['', spec.mode === 'number' ? `- ${token.number} -` : '', ''],
    font: 'sans', bold: false, size: 10, color: '#333333', top: 10 * MM, bottom: 10 * MM, side: 20 * MM, start: 1, all: true,
  })
  const patch = (p: Partial<Marks>) => setM((old) => ({ ...old, ...p }))
  const [which, setWhich] = useState<Which>(() => {
    if (!now) return 'all'
    const on = pages.map((p) => !!p.marks)
    return on.every(Boolean) ? 'all' : !on[0] && on.slice(1).every(Boolean) ? 'rest' : 'ranges'
  })
  const [ranges, setRanges] = useState(() => (now ? listed(pages.map((p) => !!p.marks)) : `1-${pages.length}`))
  const picked = useMemo(() => (which === 'ranges' ? (parseRanges(ranges, pages.length)?.flat() ?? null) : pages.map((_, i) => i).slice(which === 'rest' ? 1 : 0)), [which, ranges, pages])
  // The number a page has in the file, unless another one is asked for.
  const [start, setStart] = useState<string | null>(() => (now ? String(now.start) : null))
  const first = picked?.length ? Math.min(...picked) : 0
  const from = Number(start ?? first + 1)
  const startOk = Number.isInteger(from) && from >= 0 && from < 1e6 && start !== ''

  // What the file already has is looked for while the settings are being made.
  const [old, setOld] = useState<{ list: OldMarks[] | null; taken: Taken[]; at: number }>({ list: null, taken: [], at: 0 })
  useEffect(() => {
    const stop = new AbortController()
    scanMarks(pages, (at) => setOld((o) => ({ ...o, at })), stop.signal).then(
      (r) => !stop.signal.aborted && setOld({ list: r.old, taken: r.taken, at: pages.length }),
      (e) => {
        console.warn(e)
        if (!stop.signal.aborted) setOld({ list: [], taken: [], at: 0 })
      },
    )
    return () => stop.abort()
  }, [])
  const found = (k: keyof OldMarks) => old.list?.filter((o, i) => picked?.includes(i) && o[k].length).length ?? 0
  const [numbers, others] = [found('numbers'), old.list?.filter((o, i) => picked?.includes(i) && o.all.length > o.numbers.length).length ?? 0]
  const had = pages.some((p) => p.edits?.some((e) => e.marks && !e.chars.length))
  const [choice, setChoice] = useState<'keep' | keyof OldMarks | null>(null)
  // Two numbers on a page are never wanted; everything else is left for the user to decide.
  const usesNumber = [...m.header, ...m.footer].some((s) => /\{(쪽|page)\}/i.test(s))
  const remove = choice ?? (now && !had ? 'keep' : numbers && usesNumber ? 'numbers' : 'keep')

  const result = useMemo(() => {
    if (!picked?.length || !startOk) return null
    const on = new Set(picked)
    const marks = { ...m, start: from, all: which !== 'ranges' }
    return applyMarks(pages, marks, (i) => on.has(i), remove === 'keep' || !old.list ? undefined : (i) => old.list![i]?.[remove] ?? [])
  }, [pages, m, picked, from, startOk, which, remove, old.list])

  const [shown, setShown] = useState(doc.current)
  const view = result ?? pages
  const page = view[shown]
  const [w, h] = shownSize(page)
  const whole = rotatedSize(totalRot(page), page.width, page.height)
  const s = Math.min(PREVIEW.w / w, PREVIEW.h / h)

  const covered = useMemo(() => (result && hasMarks(m) ? result.filter((_, i) => old.taken[i]?.length && coversText(result, i, old.taken[i], currentFonts()!.chain)).length : 0), [result, old.taken])

  const begin: Cell = [spec.mode === 'number' ? 'footer' : 'header', 1]
  const cell = useRef<Cell>(begin)
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  // Once the dialog is open; before that nothing in it can take the focus.
  useEffect(() => {
    const id = requestAnimationFrame(() => inputs.current[begin.join()]?.focus())
    return () => cancelAnimationFrame(id)
  }, [])
  const setCell = ([row, k]: Cell, value: string) => {
    const next = [...m[row]] as Marks['header']
    next[k] = value
    patch({ [row]: next })
  }
  const insert = (what: string) => {
    const el = inputs.current[cell.current.join()]!
    const [a, b] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length]
    // At once, so that whatever is typed next goes in the right place.
    flushSync(() => setCell(cell.current, el.value.slice(0, a) + what + el.value.slice(b)))
    el.focus()
    el.setSelectionRange(a + what.length, a + what.length)
  }
  const today = new Date()
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
  const mm = (key: 'top' | 'bottom' | 'side', label: string) => (
    <label className="grid gap-1">
      <span className="text-dim">{label}</span>
      <input type="number" min={0} max={100} step={1} className="field" defaultValue={Math.round((m[key] / MM) * 10) / 10} onChange={(e) => e.target.value !== '' && Number(e.target.value) >= 0 && patch({ [key]: Math.min(100, Number(e.target.value)) * MM })} />
    </label>
  )
  const waiting = remove !== 'keep' && !old.list
  const ready = result && hasMarks(m) && !waiting

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready) done(result) }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('marks')}</h2>
      <div className="flex gap-5">
        <div className="grid min-w-0 flex-1 content-start gap-3">
          {(['header', 'footer'] as const).map((row) => (
            <fieldset key={row}>
              <legend className="mb-1 text-dim">{t(row)}</legend>
              <div className="grid grid-cols-3 gap-1.5">
                {([0, 1, 2] as const).map((k) => {
                  const label = t((['left', 'center', 'right'] as const)[k])
                  return (
                    <input
                      key={k}
                      ref={(el) => void (inputs.current[[row, k].join()] = el)}
                      aria-label={`${t(row)} ${label}`}
                      placeholder={label}
                      className={`field min-w-0 ${['', 'text-center', 'text-right'][k]}`}
                      value={m[row][k]}
                      onFocus={() => (cell.current = [row, k])}
                      onChange={(e) => setCell([row, k], e.target.value)}
                    />
                  )
                })}
              </div>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insert')}>
            {([['pageNumber', token.number], ['totalPages', token.total], ['date', date], ['fileName', doc.name.replace(/\.pdf$/i, '')]] as const).map(([key, what]) => (
              <button key={key} type="button" className="btn !px-2 !py-1 text-xs" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(what)}>+ {t(key)}</button>
            ))}
          </div>
          <div className="grid grid-cols-[1fr_4.5rem_auto_auto] items-end gap-2">
            <label className="grid gap-1">
              <span className="text-dim">{t('font')}</span>
              <select className="field" value={m.font} onChange={(e) => patch({ font: e.target.value as Marks['font'] })}>
                <option value="sans">{t('sans')}</option>
                <option value="serif">{t('serif')}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-dim">{t('size')}</span>
              <input type="number" min={4} max={72} step={0.5} className="field" defaultValue={m.size} onChange={(e) => Number(e.target.value) >= 4 && Number(e.target.value) <= 72 && patch({ size: Number(e.target.value) })} />
            </label>
            <label className="grid gap-1">
              <span className="text-dim">{t('color')}</span>
              <input type="color" className="h-8 w-10 rounded border border-edge bg-transparent p-0.5" value={m.color} onChange={(e) => patch({ color: e.target.value })} />
            </label>
            <label className="flex h-8 items-center gap-1.5">
              <input type="checkbox" className="accent-accent" checked={m.bold} onChange={(e) => patch({ bold: e.target.checked })} />
              {t('bold')}
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {mm('top', t('marginTop'))}
            {mm('bottom', t('marginBottom'))}
            {mm('side', t('marginSide'))}
          </div>
          <fieldset>
            <legend className="mb-1 text-dim">{t('marksPages')}</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {(['all', 'rest', 'ranges'] as const).filter((x) => x !== 'rest' || pages.length > 1).map((x) => (
                <label key={x} className="flex items-center gap-1.5">
                  <input type="radio" name="which" className="accent-accent" checked={which === x} onChange={() => setWhich(x)} />
                  {t(({ all: 'printAll', rest: 'notFirst', ranges: 'splitRanges' } as const)[x])}
                </label>
              ))}
              <input aria-label={t('marksPages')} className="field !w-28" value={ranges} onFocus={() => setWhich('ranges')} onChange={(e) => setRanges(e.target.value)} />
            </div>
            <label className="mt-2 flex items-center gap-2">
              {t('startNumber')}
              <input type="number" min={0} step={1} className="field !w-20" value={start ?? first + 1} onChange={(e) => setStart(e.target.value)} />
            </label>
          </fieldset>
          <label className="grid gap-1">
            <span className="text-dim">{t('oldMarks')}</span>
            <select className="field" value={remove} onChange={(e) => setChoice(e.target.value as 'keep')}>
              <option value="keep">{t('oldKeep')}</option>
              <option value="numbers">{t('oldNumbers')}</option>
              <option value="all">{t('oldAll')}</option>
            </select>
            <span className="text-xs text-dim" role="status">{old.list ? t('oldFound', numbers, others) : t('oldSearching', old.at, pages.length)}</span>
          </label>
        </div>
        <div className="grid shrink-0 content-start justify-items-center gap-2" style={{ width: PREVIEW.w }}>
          <div data-testid="marks-preview" className="relative isolate bg-white shadow-sm outline outline-edge" style={{ width: w * s, height: h * s }}>
            <Sheet page={page} px={s}>
            {page.watermark?.under && <WatermarkLayer page={page} />}
            <PageCanvas page={page} pxPerPt={s} />
            <StaticObjects page={page} w={whole[0]} h={whole[1]} />
            {hasMarks(m) && <MarkLayer page={page} pages={view} />}
            {page.watermark && !page.watermark.under && <WatermarkLayer page={page} />}
            </Sheet>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!shown} onClick={() => setShown(shown - 1)}>‹</button>
            <span>{shown + 1} / {pages.length}</span>
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={shown >= pages.length - 1} onClick={() => setShown(shown + 1)}>›</button>
          </div>
          {covered > 0 && <p role="note" className="text-xs text-danger">{t('marksCover', covered)}</p>}
          <p className="text-xs text-dim">{page.marks && usesNumber ? t('numberHere', numberOf(view, shown).n) : ''}</p>
        </div>
      </div>
      {(!picked?.length || !startOk) && <p role="alert" className="mt-2 text-danger">{!picked?.length ? t('badRange', pages.length) : t('badStart')}</p>}
      <div className="mt-5 flex justify-end gap-2">
        {now && <button type="button" className="btn mr-auto" onClick={() => done('remove')}>{t('marksRemove')}</button>}
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!ready}>{t('apply')}</button>
      </div>
    </form>
  )
}
