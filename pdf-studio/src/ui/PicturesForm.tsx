import { useState } from 'react'
import { rotatedSize } from '../core/geometry'
import { DPIS, type PictureSettings, pictureSize } from '../core/pagePictures'
import { totalRot } from '../core/types'
import { isDesktop } from '../services/platform'
import { useT } from '../state/i18n'
import { type DialogKind, useDoc } from '../state/store'
import { usePageChoice } from './PageChoice'

let last: PictureSettings = { kind: 'png', dpi: 150, quality: 0.95, joined: false }

/** Which pages become pictures, and what kind. */
export function PicturesForm({ spec, done }: { spec: Extract<DialogKind, { kind: 'pictures' }>; done: (v: unknown) => void }) {
  const t = useT()
  const doc = useDoc()!
  const { chosen: pages, field } = usePageChoice(spec, t('picturePages'))
  const [s, setS] = useState(last)
  const patch = (p: Partial<PictureSettings>) => setS({ ...s, ...p })
  const first = pages && doc.pages[pages[0]]
  const size = first && pictureSize(...rotatedSize(totalRot(first), first.width, first.height), s.dpi)
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pages) { last = s; done({ pages, settings: s }) } }}>
      <h2 id="dialog-title" className="mb-3 text-base font-semibold">{t('picturesTitle')}</h2>
      {field}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <label className="grid gap-1">
          <span className="text-dim">{t('pictureKind')}</span>
          <select className="field" value={s.kind} onChange={(e) => patch({ kind: e.target.value as 'png' })}>
            <option value="png">{t('picture_png')}</option>
            <option value="jpg">{t('picture_jpg')}</option>
          </select>
        </label>
        <DpiField value={s.dpi} change={(dpi) => patch({ dpi })} />
        {s.kind === 'jpg' && (
          <label className="grid gap-1">
            <span className="text-dim">{t('pictureQuality')}</span>
            <select className="field" value={s.quality} onChange={(e) => patch({ quality: Number(e.target.value) })}>
              <option value={0.95}>{t('quality_high')}</option>
              <option value={0.8}>{t('quality_normal')}</option>
            </select>
          </label>
        )}
      </div>
      <label className="mt-4 flex items-start gap-1.5">
        <input type="checkbox" checked={s.joined} onChange={(e) => patch({ joined: e.target.checked })} className="mt-0.5 accent-accent" />
        <span>{t('pictureJoined')}{s.joined && <span className="block text-xs text-dim">{t('pictureJoinedNote')}</span>}</span>
      </label>
      <p role="status" className={`mt-4 ${pages ? '' : 'text-danger'}`}>{pages && size ? t('pictureCount', pages.length, size.w, size.h) : t('badRange', spec.pages)}</p>
      <p className="mt-1 text-xs text-dim">{t(isDesktop ? 'pictureWhere' : 'pictureWhereZip')}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main" disabled={!pages}>{t('pictureStart')}</button>
      </div>
    </form>
  )
}

export function DpiField({ value, change }: { value: number; change: (dpi: number) => void }) {
  const t = useT()
  return (
    <label className="grid gap-1">
      <span className="text-dim">{t('pictureDpi')}</span>
      <select className="field" value={value} onChange={(e) => change(Number(e.target.value))}>
        {DPIS.map((d) => <option key={d} value={d}>{d === 96 ? t('dpiScreen', d) : d === 150 ? t('dpiNormal', d) : d === 300 ? t('dpiPrint', d) : `${d} dpi`}</option>)}
      </select>
    </label>
  )
}
