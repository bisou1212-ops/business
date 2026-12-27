import { useMemo, useState } from 'react'
import { rotatedSize } from '../core/geometry'
import { listed, parseRanges } from '../core/ranges'
import { layoutText } from '../core/textLayout'
import { totalRot } from '../core/types'
import { applyWatermark, hasWatermark, PLACES, type Place, type Watermark } from '../core/watermark'
import { currentFonts } from '../services/fonts'
import { pickMarkImage } from '../state/actions'
import { useT } from '../state/i18n'
import { useDoc, useStore } from '../state/store'
import { MarkLayer } from './MarkLayer'
import { PageCanvas } from './PageCanvas'
import { shownSize } from '../core/trim'
import { Sheet } from './Sheet'
import { StaticObjects } from './Shape'
import { WatermarkLayer } from './WatermarkLayer'

const PREVIEW = { w: 230, h: 300 }
type Which = 'all' | 'rest' | 'ranges'

/** Settings of the watermark. Answers with it and the pages it goes on, or 'remove'. */
export const defaultWatermark = (lang: 'ko' | 'en'): Watermark => ({
  kind: 'text', text: WORDS[lang][0], font: 'sans', bold: true, color: '#c00000', image: null, opacity: 0.2, angle: 45, scale: 0.7, place: 'center', under: false, all: true,
})
const WORDS = { ko: ['대외비', '사본', '초안', '견본', '무단 복제 금지'], en: ['CONFIDENTIAL', 'COPY', 'DRAFT', 'SAMPLE', 'DO NOT COPY'] }

export function WatermarkForm({ done }: { done: (v: unknown) => void }) {
  const t = useT()
  const doc = useDoc()!
  const lang = useStore((s) => s.lang)
  const { pages } = doc
  const now = pages.find((p) => p.watermark)?.watermark

  const [w, setW] = useState<Watermark>(() => now ?? defaultWatermark(lang))
  const patch = (p: Partial<Watermark>) => setW((old) => ({ ...old, ...p }))
  const [which, setWhich] = useState<Which>(() => {
    const on = pages.map((p) => !!p.watermark)
    return !now || on.every(Boolean) ? 'all' : !on[0] && on.slice(1).every(Boolean) ? 'rest' : 'ranges'
  })
  const [ranges, setRanges] = useState(() => (now ? listed(pages.map((p) => !!p.watermark)) : listed(pages.map(() => true))))
  const picked = useMemo(() => (which === 'ranges' ? (parseRanges(ranges, pages.length)?.flat() ?? null) : pages.map((_, i) => i).slice(which === 'rest' ? 1 : 0)), [which, ranges, pages])

  const view = useMemo(() => {
    const on = new Set(picked)
    return applyWatermark(pages, { ...w, all: which !== 'ranges' }, (i) => on.has(i))
  }, [pages, w, picked, which])
  const [shown, setShown] = useState(doc.current)
  const page = view[shown]
  const [pw, ph] = shownSize(page)
  const whole = rotatedSize(totalRot(page), page.width, page.height)
  const s = Math.min(PREVIEW.w / pw, PREVIEW.h / ph)
  const ready = !!picked?.length && hasWatermark(w)

  const radio = (name: string, label: string, on: boolean, change: () => void) => (
    <label key={label} className="flex items-center gap-1.5">
      <input type="radio" name={name} className="accent-accent" checked={on} onChange={change} />
      {label}
    </label>
  )

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready) done({ mark: { ...w, all: which !== 'ranges' }, on: picked }) }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('watermark')}</h2>
      <div className="flex gap-5">
        <div className="grid min-w-0 flex-1 content-start gap-3">
          <WatermarkFields w={w} patch={patch} />
          <fieldset>
            <legend className="mb-1 text-dim">{t('marksPages')}</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {(['all', 'rest', 'ranges'] as const).filter((x) => x !== 'rest' || pages.length > 1).map((x) =>
                radio('which', t(({ all: 'printAll', rest: 'notFirst', ranges: 'splitRanges' } as const)[x]), which === x, () => setWhich(x)))}
              <input aria-label={t('marksPages')} className="field !w-28" value={ranges} onFocus={() => setWhich('ranges')} onChange={(e) => setRanges(e.target.value)} />
            </div>
          </fieldset>
        </div>
        <div className="grid shrink-0 content-start justify-items-center gap-2" style={{ width: PREVIEW.w }}>
          <div data-testid="watermark-preview" className="relative isolate bg-white shadow-sm outline outline-edge" style={{ width: pw * s, height: ph * s }}>
            <Sheet page={page} px={s}>
            {w.under && <WatermarkLayer page={page} />}
            <PageCanvas page={page} pxPerPt={s} />
            <StaticObjects page={page} w={whole[0]} h={whole[1]} />
            <MarkLayer page={page} pages={view} />
            {!w.under && <WatermarkLayer page={page} />}
            </Sheet>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!shown} onClick={() => setShown(shown - 1)}>‹</button>
            <span>{shown + 1} / {pages.length}</span>
            <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={shown >= pages.length - 1} onClick={() => setShown(shown + 1)}>›</button>
          </div>
        </div>
      </div>
      {!picked?.length && <p role="alert" className="mt-2 text-danger">{t('badRange', pages.length)}</p>}
      <div className="mt-5 flex justify-end gap-2">
        {now && <button type="button" className="btn mr-auto" onClick={() => done('remove')}>{t('watermarkRemove')}</button>}
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!ready}>{t('apply')}</button>
      </div>
    </form>
  )
}

/** What the watermark looks like. */
export function WatermarkFields({ w, patch, autoFocus = true }: { w: Watermark; patch: (p: Partial<Watermark>) => void; autoFocus?: boolean }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const missing = w.kind === 'text' ? layoutText(w.text, 10, 1e9, 'left', currentFonts()!.chain(w.font, w.bold)).missing : []
  const choose = async () => {
    const image = await pickMarkImage()
    if (image) patch({ image, kind: 'image' })
  }
  /** Switching between text and picture brings settings that suit it, unless they were changed. */
  const turn = (kind: Watermark['kind']) => {
    if (kind === w.kind) return
    const [a, b] = [{ angle: 45, scale: 0.7 }, { angle: 0, scale: 0.5 }]
    const [from, to] = kind === 'image' ? [a, b] : [b, a]
    patch({ kind, ...(w.angle === from.angle ? { angle: to.angle } : {}), ...(w.scale === from.scale ? { scale: to.scale } : {}) })
  }
  const place = (p: Place) => patch({ place: p, ...(p === 'tile' && w.scale > 0.4 ? { scale: 0.25 } : p !== 'center' && p !== 'tile' && w.scale > 0.4 ? { scale: 0.25 } : p === 'center' && w.scale < 0.4 ? { scale: w.kind === 'text' ? 0.7 : 0.5 } : {}) })
  const slider = (label: string, value: number, min: number, max: number, step: number, unit: string, change: (v: number) => void) => (
    <label className="grid gap-1">
      <span className="flex justify-between"><span className="text-dim">{label}</span><span>{value}{unit}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} className="w-full accent-accent" onChange={(e) => change(Number(e.target.value))} />
    </label>
  )
  const radio = (name: string, label: string, on: boolean, change: () => void) => (
    <label key={label} className="flex items-center gap-1.5">
      <input type="radio" name={name} className="accent-accent" checked={on} onChange={change} />
      {label}
    </label>
  )

  return (
    <>
      <div className="flex gap-4">
        {radio('kind', t('watermarkText'), w.kind === 'text', () => turn('text'))}
        {radio('kind', t('watermarkImage'), w.kind === 'image', () => turn('image'))}
      </div>
      {w.kind === 'text' ? (
        <>
          <textarea aria-label={t('watermarkWords')} autoFocus={autoFocus} rows={2} maxLength={200} className="field resize-none" value={w.text} onFocus={(e) => e.target.select()} onChange={(e) => patch({ text: e.target.value })} />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('watermarkPreset')}>
            {WORDS[lang].map((x) => <button key={x} type="button" className="btn !px-2 !py-1 text-xs" onClick={() => patch({ text: x })}>{x}</button>)}
          </div>
          <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
            <label className="grid gap-1">
              <span className="text-dim">{t('font')}</span>
              <select className="field" value={w.font} onChange={(e) => patch({ font: e.target.value as Watermark['font'] })}>
                <option value="sans">{t('sans')}</option>
                <option value="serif">{t('serif')}</option>
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-dim">{t('color')}</span>
              <input type="color" className="h-8 w-10 rounded border border-edge bg-transparent p-0.5" value={w.color} onChange={(e) => patch({ color: e.target.value })} />
            </label>
            <label className="flex h-8 items-center gap-1.5">
              <input type="checkbox" className="accent-accent" checked={w.bold} onChange={(e) => patch({ bold: e.target.checked })} />
              {t('bold')}
            </label>
          </div>
          {missing.length > 0 && <p role="alert" className="text-danger">{t('missingChars', missing.join(' '))}</p>}
        </>
      ) : (
        <div><button type="button" className="btn" onClick={() => void choose()}>{t(w.image ? 'watermarkOther' : 'watermarkPick')}</button></div>
      )}
      <label className="grid gap-1">
        <span className="text-dim">{t('watermarkPlace')}</span>
        <select className="field" value={w.place} onChange={(e) => place(e.target.value as Place)}>
          {(['center', 'tile', ...PLACES.filter((p) => p !== 'center')] as Place[]).map((p) => <option key={p} value={p}>{t(`place_${p}`)}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-3 gap-4">
        {slider(t('watermarkSize'), Math.round(w.scale * 100), 5, 100, 5, '%', (v) => patch({ scale: v / 100 }))}
        {slider(t('watermarkOpacity'), Math.round(w.opacity * 100), 5, 100, 5, '%', (v) => patch({ opacity: v / 100 }))}
        {slider(t('watermarkAngle'), w.angle, -90, 90, 5, '°', (v) => patch({ angle: v }))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {radio('layer', t('watermarkOver'), !w.under, () => patch({ under: false }))}
        {radio('layer', t('watermarkUnder'), w.under, () => patch({ under: true }))}
        {w.under && <span className="text-xs text-dim">{t('watermarkUnderNote')}</span>}
      </div>
    </>
  )
}
