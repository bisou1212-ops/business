import { useMemo, useState } from 'react'
import { impose, type Paper, PER, type PrintLayout } from '../core/paper'
import { useT } from '../state/i18n'
import { type DialogKind, useDoc } from '../state/store'
import { usePageChoice } from './PageChoice'

let last: PrintLayout = { paper: 'a4', kind: 'one', per: 2, order: 'across', border: false }
const BOX = { w: 190, h: 200 }

export function PrintForm({ spec, done }: { spec: Extract<DialogKind, { kind: 'print' }>; done: (v: { pages: number[]; layout: PrintLayout } | null) => void }) {
  const t = useT()
  const doc = useDoc()!
  const { chosen, field } = usePageChoice(spec, t('printPages'))
  // The kind of layout is chosen anew each time: a forgotten setting would waste paper.
  const [l, setL] = useState<PrintLayout>({ ...last, kind: 'one' })
  const patch = (p: Partial<PrintLayout>) => setL((old) => ({ ...old, ...p }))
  const layout: PrintLayout = l.kind !== 'one' && l.paper === 'original' ? { ...l, paper: 'a4' } : l
  const key = chosen?.join() ?? ''
  const sides = useMemo(() => (chosen ? impose(chosen.map((i) => doc.pages[i]), layout) : []), [key, l, doc.pages])
  const [at, setAt] = useState(0)
  const n = Math.min(at, Math.max(0, sides.length - 1))
  const side = sides[n]
  const s = side ? Math.min(BOX.w / side.paper[0], BOX.h / side.paper[1]) : 1
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (chosen) { last = l; done({ pages: chosen, layout }) } }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('printTitle')}</h2>
      <div className="flex gap-5">
        <div className="grid min-w-0 flex-1 content-start gap-4">
          {field}
          <fieldset>
            <legend className="mb-1.5 text-dim">{t('printLayout')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {(['one', 'many', 'booklet'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input type="radio" name="layout" className="accent-accent" checked={l.kind === k} onChange={() => { patch({ kind: k }); setAt(0) }} />{t(`layout_${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1">
              <span className="text-dim">{t('paper')}</span>
              <select className="field" value={layout.paper} onChange={(e) => patch({ paper: e.target.value as Paper })}>
                <option value="a4">A4</option>
                <option value="a3">A3</option>
                <option value="letter">Letter</option>
                {l.kind === 'one' && <option value="original">{t('paperOriginal')}</option>}
              </select>
            </label>
            {l.kind === 'many' && (
              <>
                <label className="grid gap-1">
                  <span className="text-dim">{t('printPer')}</span>
                  <select className="field" value={l.per} onChange={(e) => { patch({ per: Number(e.target.value) }); setAt(0) }}>
                    {PER.map((k) => <option key={k} value={k}>{t('perPages', k)}</option>)}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-dim">{t('printOrder')}</span>
                  <select className="field" value={l.order} onChange={(e) => patch({ order: e.target.value as 'down' })}>
                    {(['across', 'down'] as const).map((k) => <option key={k} value={k}>{t(`order_${k}`)}</option>)}
                  </select>
                </label>
              </>
            )}
          </div>
          {l.kind !== 'one' && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" className="accent-accent" checked={l.border} onChange={(e) => patch({ border: e.target.checked })} />{t('printBorder')}
            </label>
          )}
        </div>
        <div className="grid shrink-0 content-start justify-items-center gap-2" style={{ width: BOX.w }}>
          <div className="grid place-items-center" style={{ height: BOX.h }}>
            {side && (
              <svg data-testid="print-preview" viewBox={`0 0 ${side.paper[0]} ${side.paper[1]}`} width={side.paper[0] * s} height={side.paper[1] * s} className="bg-white shadow-sm outline outline-edge">
                {l.kind === 'booklet' && <line x1={side.paper[0] / 2} x2={side.paper[0] / 2} y2={side.paper[1]} stroke="#888" strokeWidth={1 / s} strokeDasharray={`${4 / s}`} />}
                {side.cells.map((c) => (
                  <g key={c.page}>
                    <rect x={c.x} y={c.y} width={c.w} height={c.h} fill="#e3efee" stroke={side.border ? '#444' : '#9fc4c1'} strokeWidth={1 / s} />
                    <text x={c.x + c.w / 2} y={c.y + c.h / 2} fontSize={Math.min(26 / s, c.h * 0.5, c.w * 0.4)} textAnchor="middle" dominantBaseline="central" fill="#0b5c57">{chosen![c.page] + 1}</text>
                  </g>
                ))}
              </svg>
            )}
          </div>
          {sides.length > 1 && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevSide')} disabled={!n} onClick={() => setAt(n - 1)}>‹</button>
              <span className="tabular-nums">{t('sideOf', n + 1, sides.length)}</span>
              <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextSide')} disabled={n >= sides.length - 1} onClick={() => setAt(n + 1)}>›</button>
            </div>
          )}
        </div>
      </div>
      <p className="mt-3 text-dim">{t(l.kind === 'one' ? 'printHint' : l.kind === 'many' ? 'manyHint' : 'bookletHint')}</p>
      <p role="status" className={`mt-2 ${chosen ? '' : 'text-danger'}`}>{!chosen ? t('badRange', spec.pages) : l.kind === 'one' ? t('printCount', chosen.length) : t('printSides', chosen.length, sides.length)}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main" disabled={!chosen}>{t('continueNext')}</button>
      </div>
    </form>
  )
}
