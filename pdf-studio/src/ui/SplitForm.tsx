import { useMemo, useState } from 'react'
import { chapters, partNames, type SplitPart } from '../core/chapters'
import { chunk, parseRanges } from '../core/ranges'
import { useT } from '../state/i18n'
import type { DialogKind } from '../state/store'

const range = (from: number, to: number) => (from === to ? `${from + 1}` : `${from + 1}-${to + 1}`)

export function SplitForm({ spec, done }: { spec: Extract<DialogKind, { kind: 'split' }>; done: (v: SplitPart[] | null) => void }) {
  const t = useT()
  const { pages, name, starts } = spec
  const deepest = Math.max(0, ...starts.map((s) => s.depth)) + 1
  const [mode, setMode] = useState<'every' | 'ranges' | 'chapters'>(starts.length > 1 ? 'chapters' : 'every')
  const [every, setEvery] = useState('1')
  const [ranges, setRanges] = useState(`1-${Math.ceil(pages / 2)}, ${Math.ceil(pages / 2) + 1}-${pages}`)
  const [levels, setLevels] = useState(() => {
    // A single title above everything says nothing yet.
    for (let n = 1; n < deepest; n++) if (starts.filter((s) => s.depth < n).length > 1) return n
    return deepest
  })
  const [share, setShare] = useState(true)
  const [prefix, setPrefix] = useState(false)
  const [off, setOff] = useState<Set<string>>(new Set())
  const parts = useMemo(() => chapters(starts, pages, levels, share), [starts, pages, levels, share])
  const names = useMemo(() => partNames(parts, t('splitFront'), prefix ? name : ''), [parts, prefix, name, t])
  const key = (i: number) => parts[i].marks[0] ?? 'front'
  const n = Number(every)

  let out: SplitPart[] | null
  if (mode === 'chapters') out = parts.flatMap((p, i) => (off.has(key(i)) ? [] : [{ name: names[i], marks: p.marks, pages: Array.from({ length: p.to - p.from + 1 }, (_, k) => p.from + k) }]))
  else {
    const groups = mode === 'ranges' ? parseRanges(ranges, pages) : Number.isInteger(n) && n >= 1 && n <= pages ? chunk(pages, n) : null
    const width = String(groups?.length ?? 0).length
    out = groups && groups.map((g, i) => ({ pages: g, name: `${name}_${String(i + 1).padStart(width, '0')}` }))
  }
  const flip = (k: string) => setOff((s) => {
    const next = new Set(s)
    if (!next.delete(k)) next.add(k)
    return next
  })
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (out?.length) done(out) }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('splitTitle')}</h2>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
        {(['chapters', 'every', 'ranges'] as const).map((m) => (
          <label key={m} className={`flex items-center gap-1.5 ${m === 'chapters' && !starts.length ? 'text-dim' : ''}`}>
            <input type="radio" name="mode" checked={mode === m} disabled={m === 'chapters' && !starts.length} onChange={() => setMode(m)} className="accent-accent" />
            {t(m === 'chapters' ? 'splitChapters' : m === 'every' ? 'splitEvery' : 'splitRanges')}
          </label>
        ))}
      </div>
      {!starts.length && <p className="mb-3 text-dim">{t('splitNoMarks')}</p>}
      {mode === 'every' && <label className="grid gap-1">{t('pagesPerFile')}<input autoFocus type="number" min={1} max={pages} className="field" value={every} onChange={(e) => setEvery(e.target.value)} /></label>}
      {mode === 'ranges' && <label className="grid gap-1">{t('ranges')}<input autoFocus className="field" value={ranges} onChange={(e) => setRanges(e.target.value)} /></label>}
      {mode === 'chapters' && (
        <div className="grid gap-2">
          {deepest > 1 && (
            <label className="flex items-center gap-2">
              {t('splitLevels')}
              <select className="field !w-auto" value={levels} onChange={(e) => setLevels(Number(e.target.value))}>
                {Array.from({ length: deepest }, (_, i) => <option key={i} value={i + 1}>{t('splitLevel', i + 1)}</option>)}
              </select>
            </label>
          )}
          {starts.some((s) => s.mid) && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 accent-accent" checked={share} onChange={(e) => setShare(e.target.checked)} />
              <span>{t('splitShare')}<span className="block text-dim">{t(share ? 'splitShareOn' : 'splitShareOff')}</span></span>
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-accent" checked={prefix} onChange={(e) => setPrefix(e.target.checked)} />{t('splitPrefix')}
          </label>
          <div className="mt-1 flex items-center justify-between">
            <b>{t('splitFiles')}</b>
            <button type="button" className="btn !px-2 !py-0.5" onClick={() => setOff(off.size ? new Set() : new Set(parts.map((_, i) => key(i))))}>{t(off.size ? 'splitAll' : 'splitNone')}</button>
          </div>
          <ul aria-label={t('splitFiles')} className="max-h-[38vh] min-h-16 overflow-y-auto rounded border border-edge">
            {parts.map((p, i) => (
              <li key={key(i)} className="border-b border-edge last:border-b-0">
                <label className="flex cursor-pointer items-center gap-2 px-2 py-1 hover:bg-hover" title={`${names[i]}.pdf`}>
                  <input type="checkbox" className="accent-accent" checked={!off.has(key(i))} onChange={() => flip(key(i))} />
                  <span className="min-w-0 flex-1 truncate">{names[i]}.pdf</span>
                  <span className="shrink-0 text-dim tabular-nums">{t('splitPages', range(p.from, p.to))}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={`mt-2 ${out ? 'text-dim' : 'text-danger'}`}>{out ? t('splitResult', out.length) : t('badRange', pages)}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!out?.length}>{t('split')}</button>
      </div>
    </form>
  )
}
