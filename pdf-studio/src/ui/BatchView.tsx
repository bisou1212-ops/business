import { ArrowDown, ArrowUp, Check, CircleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type BatchMark, type BatchOutput, type BatchSettings, effective, fileName, isPicture, TOTAL_PAGES } from '../core/batch'
import type { ShrinkLevel } from '../core/shrink'
import type { Page } from '../core/types'
import { hasWatermark } from '../core/watermark'
import { isOffice } from '../services/office'
import { isDesktop, pickFolder, pickWaiting, type Waiting, waitingFrom } from '../services/platform'
import { type BatchRow, runBatch } from '../state/batch'
import { tr, useT } from '../state/i18n'
import { assets, useStore } from '../state/store'
import { DpiField } from './PicturesForm'
import { defaultWatermark, WatermarkFields } from './WatermarkForm'
import { WatermarkLayer } from './WatermarkLayer'

/** Kept until the program is closed, passwords excepted. */
let remembered: BatchSettings | null = null

const OUTPUTS: BatchOutput[] = ['pdf', 'merge', 'docx', 'xlsx', 'pptx', 'png', 'jpg']
const LEVELS: ShrinkLevel[] = ['lossless', 'print', 'normal', 'small']
const SAMPLE: Page = { id: 'sample', src: null, index: 0, width: 595, height: 842, baseRotate: 0, rotate: 0, objects: [] }
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const byName = new Intl.Collator(undefined, { numeric: true })

/** Files, what to do with them, and how it goes, all in one window. */
export function BatchView({ done }: { done: (v: unknown) => void }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const [files, setFiles] = useState<Waiting[]>([])
  const [s, setS] = useState<BatchSettings>(() => {
    const w = remembered?.watermark
    return remembered
      ? { ...remembered, watermark: w?.image && !assets.has(w.image.asset) ? { ...w, image: null } : w ?? null }
      : { ocr: null, mark: null, watermark: null, shrink: null, password: null, output: 'pdf', dpi: 150, suffix: tr('batchSuffixValue'), merged: tr('batchMergedValue'), outline: true, open: '', signed: false }
  })
  const patch = (p: Partial<BatchSettings>) => setS((old) => ({ ...old, ...p }))
  const [again, setAgain] = useState('')
  const [run, setRun] = useState<{ rows: BatchRow[]; made: number | null } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const [stopping, setStopping] = useState(false)
  useEffect(() => () => abort.current?.abort(), [])

  const add = (more: Waiting[]) => setFiles((old) => [...old, ...more.filter((f) => !f.path || !old.some((o) => o.path === f.path))])
  const use = effective(s)
  const toOffice = s.output !== 'pdf' && s.output !== 'merge' && !isPicture(s.output)
  const plain = toOffice || isPicture(s.output)
  const token = lang === 'ko' ? { number: '{쪽}', total: '{전체}', file: '{파일}' } : { number: '{page}', total: '{pages}', file: '{file}' }

  const idle = s.output === 'pdf' && !use.ocr && !use.mark && !use.watermark && use.shrink === null && use.password === null && !files.some((f) => isOffice(f) || !/\.pdf$/i.test(f.name))
  const badName = s.output === 'merge' ? fileName(s.merged) === null : s.suffix !== '' && fileName(`a${s.suffix}`) !== `a${s.suffix.trimEnd()}`
  const noTotal = !!use.mark?.running && s.output !== 'merge' && TOTAL_PAGES.test(use.mark.text)
  const problem = !files.length ? '' : idle ? t('batchNothing') : badName ? t('batchBadName') : noTotal ? t('batchNoTotal') : use.password !== null && use.password !== again && again ? t('passwordMismatch') : ''
  const ready = files.length > 0 && !problem && (!use.mark || !!use.mark.text.trim()) && (!use.watermark || hasWatermark(use.watermark)) && (use.password === null || (use.password !== '' && use.password === again))

  const start = async () => {
    const folder = await pickFolder()
    if (!folder) return
    remembered = { ...s, password: null, open: '' }
    const settings = { ...s, suffix: s.suffix.trimEnd(), merged: fileName(s.merged) ?? '', mark: s.mark && { ...s.mark, running: s.mark.running && s.output !== 'merge' } }
    const rows: BatchRow[] = [...files, ...(s.output === 'merge' ? [null] : [])].map(() => ({ state: 'waiting', note: '' }))
    setStopping(false)
    setRun({ rows, made: null })
    abort.current = new AbortController()
    let made = 0
    try {
      made = await runBatch(files, settings, folder, abort.current.signal, (i, row) => {
        rows[i] = { ...rows[i], ...row }
        setRun({ rows: [...rows], made: null })
      })
    } catch (e) {
      console.warn(e)
      rows.forEach((r, i) => r.state === 'working' && (rows[i] = { state: 'failed', note: tr('batchFailed') }))
    }
    setRun({ rows: [...rows], made })
  }

  if (run) return <Progress {...{ files, run, stopping, merge: s.output === 'merge', merged: s.merged, stop: () => { setStopping(true); abort.current?.abort() }, back: () => setRun(null), done }} />

  const check = (label: string, on: boolean, change: (on: boolean) => void, off = false) => (
    <label className={`flex items-start gap-2 ${off ? 'opacity-50' : ''}`}>
      <input type="checkbox" className="mt-0.5 accent-accent" checked={on && !off} disabled={off} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  )
  const inner = 'mt-2 mb-1 ml-6 grid gap-2.5'
  const mark = (p: Partial<BatchMark>) => patch({ mark: { ...s.mark!, ...p } })
  const today = new Date()
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, '0')).join('-')

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (ready) void start() }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation() } }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        add(waitingFrom(e.dataTransfer.files).filter((f) => isOffice(f) || /\.(pdf|png|jpe?g|webp|bmp|gif)$/i.test(f.name)))
      }}
    >
      <h2 id="dialog-title" className="mb-1 text-base font-semibold">{t('batchTitle')}</h2>
      <p className="mb-3 text-dim">{t('batchIs')}</p>
      <div className="flex h-[min(62vh,520px)] gap-5">
        <section className="flex min-w-0 flex-1 flex-col" aria-label={t('batchFiles', files.length)}>
          <div className="mb-2 flex items-center gap-1.5">
            <b className="flex-1">{t('batchFiles', files.length)}</b>
            {files.length > 1 && <button type="button" className="btn !px-2 !py-1" onClick={() => setFiles([...files].sort((a, b) => byName.compare(a.name, b.name)))}>{t('batchSort')}</button>}
            {files.length > 0 && <button type="button" className="btn !px-2 !py-1" onClick={() => setFiles([])}>{t('batchClear')}</button>}
            <button type="button" autoFocus className={`${files.length ? 'btn' : 'btn-main'} !px-2 !py-1`} onClick={() => void pickWaiting(['pdf', 'office', 'image']).then(add)}>{t('batchAdd')}</button>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto rounded border border-edge">
            {!files.length && <li className="p-4 text-dim">{t('batchDrop')}</li>}
            {files.map((f, i) => (
              <li key={i} className="flex items-center gap-1 border-b border-edge py-0.5 pr-1 pl-3">
                <span className="min-w-0 flex-1 truncate" title={f.path ?? f.name}>{f.name}</span>
                {s.output === 'merge' && <>
                  <button type="button" className="icon-btn" aria-label={t('batchUp', f.name)} disabled={!i} onClick={() => setFiles(swap(files, i - 1))}><ArrowUp size={14} /></button>
                  <button type="button" className="icon-btn" aria-label={t('batchDown', f.name)} disabled={i === files.length - 1} onClick={() => setFiles(swap(files, i))}><ArrowDown size={14} /></button>
                </>}
                <button type="button" className="icon-btn" aria-label={t('batchTakeOut', f.name)} onClick={() => setFiles(files.filter((_, k) => k !== i))}><X size={14} /></button>
              </li>
            ))}
          </ul>
        </section>
        <div className="grid w-[25rem] shrink-0 content-start gap-3 overflow-y-auto pr-2">
          <label className="grid gap-1">
            <span className="font-semibold">{t('batchOutput')}</span>
            <select className="field" value={s.output} onChange={(e) => patch({ output: e.target.value as BatchOutput })}>
              {OUTPUTS.map((o) => <option key={o} value={o}>{t(`batchOut_${o}`)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-dim">{t(s.output === 'merge' ? 'batchMerged' : 'batchSuffix')}</span>
            {s.output === 'merge'
              ? <input className="field" maxLength={120} value={s.merged} onChange={(e) => patch({ merged: e.target.value })} />
              : <input className="field" maxLength={60} value={s.suffix} onChange={(e) => patch({ suffix: e.target.value })} />}
          </label>
          {s.output === 'merge' && check(t('batchOutline'), s.outline, (outline) => patch({ outline }))}
          {isPicture(s.output) && <DpiField value={s.dpi} change={(dpi) => patch({ dpi })} />}
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 font-semibold">{t('batchDo')}</legend>
            <div>
              {check(t('batchOcr'), !!s.ocr, (on) => patch({ ocr: on ? 'kor' : null }))}
              {s.ocr && (
                <div className={inner}>
                  <select aria-label={t('ocrLang')} className="field" value={s.ocr} onChange={(e) => patch({ ocr: e.target.value as 'kor' })}>
                    <option value="kor">{t('ocrKor')}</option>
                    <option value="eng">{t('ocrEng')}</option>
                  </select>
                </div>
              )}
            </div>
            <div>
              {check(t('batchMark'), !!s.mark, (on) => patch({ mark: on ? { text: `- ${token.number} -`, row: 'footer', at: 1, running: false, replace: true } : null }))}
              {s.mark && (
                <div className={inner}>
                  <input aria-label={t('batchMarkText')} className="field" maxLength={200} value={s.mark.text} onChange={(e) => mark({ text: e.target.value })} />
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('insert')}>
                    {([['pageNumber', token.number], ['totalPages', token.total], ['fileName', token.file], ['date', date]] as const).map(([key, what]) => (
                      <button key={key} type="button" className="btn !px-2 !py-1 text-xs" onClick={() => mark({ text: s.mark!.text + what })}>+ {t(key)}</button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select aria-label={t('batchMark')} className="field" value={s.mark.row} onChange={(e) => mark({ row: e.target.value as 'header' })}>
                      <option value="header">{t('header')}</option>
                      <option value="footer">{t('footer')}</option>
                    </select>
                    <select aria-label={t('align')} className="field" value={s.mark.at} onChange={(e) => mark({ at: Number(e.target.value) as 0 })}>
                      {(['left', 'center', 'right'] as const).map((k, i) => <option key={k} value={i}>{t(k)}</option>)}
                    </select>
                  </div>
                  {check(t('batchReplace'), s.mark.replace, (replace) => mark({ replace }))}
                  {s.output !== 'merge' && check(t('batchRunning'), s.mark.running, (running) => mark({ running }))}
                </div>
              )}
            </div>
            <div>
              {check(t('watermark'), !!s.watermark, (on) => patch({ watermark: on ? defaultWatermark(lang) : null }), toOffice)}
              {s.watermark && !toOffice && (
                <div className={inner}>
                  <WatermarkFields w={s.watermark} patch={(p) => setS((old) => ({ ...old, watermark: { ...old.watermark!, ...p } }))} autoFocus={false} />
                  <div className="relative isolate mx-auto h-[156px] w-[110px] bg-white outline outline-edge"><WatermarkLayer page={{ ...SAMPLE, watermark: s.watermark }} /></div>
                </div>
              )}
            </div>
            <div>
              {check(t('shrink'), s.shrink !== null, (on) => patch({ shrink: on ? 'normal' : null }), plain)}
              {s.shrink !== null && !plain && (
                <div className={inner}>
                  <select aria-label={t('shrinkLevel')} className="field" value={s.shrink} onChange={(e) => patch({ shrink: e.target.value as ShrinkLevel })}>
                    {LEVELS.map((l) => <option key={l} value={l}>{t(`shrink_${l}`)}</option>)}
                  </select>
                  <span className="text-xs text-dim">{t(`shrinkIs_${s.shrink}`)}</span>
                </div>
              )}
            </div>
            <div>
              {check(t('batchPassword'), s.password !== null, (on) => { patch({ password: on ? '' : null }); setAgain('') }, plain)}
              {s.password !== null && !plain && (
                <div className={`${inner} grid-cols-2`}>
                  <label className="grid gap-1">{t('password')}<input type="password" autoComplete="new-password" className="field" value={s.password} onChange={(e) => patch({ password: e.target.value })} /></label>
                  <label className="grid gap-1">{t('passwordAgain')}<input type="password" autoComplete="new-password" className="field" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
                </div>
              )}
            </div>
            {plain && <p className="text-xs text-dim">{t(toOffice ? 'batchOnlyPdf' : 'batchOnlyPicture')}</p>}
          </fieldset>
          <label className="grid gap-1">
            <span className="text-dim">{t('batchOpen')}</span>
            <input type="password" autoComplete="off" className="field" value={s.open} onChange={(e) => patch({ open: e.target.value })} />
          </label>
          {!plain && check(t('batchSignedToo'), s.signed, (signed) => patch({ signed }))}
        </div>
      </div>
      <p className="mt-3 text-xs text-dim">{t(isDesktop ? 'batchWhere' : 'batchWhereZip')}</p>
      <div className="mt-3 flex items-center justify-end gap-2">
        {problem && <p role="alert" className="mr-auto text-danger">{problem}</p>}
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!ready}>{t('batchStart')}</button>
      </div>
    </form>
  )
}

/** Trades places with the next one. */
const swap = (list: Waiting[], i: number) => list.map((f, k) => (k === i ? list[i + 1] : k === i + 1 ? list[i] : f))

interface ProgressProps {
  files: Waiting[]
  run: { rows: BatchRow[]; made: number | null }
  stopping: boolean
  merge: boolean
  merged: string
  stop: () => void
  back: () => void
  done: (v: unknown) => void
}
function Progress({ files, run: { rows, made }, stopping, merge, merged, stop, back, done }: ProgressProps) {
  const t = useT()
  const list = useRef<HTMLUListElement>(null)
  const working = made === null
  const own = rows.slice(0, files.length)
  const count = (state: BatchRow['state']) => own.filter((r) => r.state === state).length
  const current = rows.findIndex((r) => r.state === 'working')
  useEffect(() => {
    if (current >= 0) list.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current])
  const finished = own.filter((r) => r.state !== 'waiting' && r.state !== 'working').length
  const whole = rows[files.length]
  const summary = working
    ? t('batchProgress', Math.min(files.length, finished + 1), files.length)
    : [
        merge ? (whole?.made ? t('batchMergeDone', whole.made) : count('failed') ? t('batchMergeNot') : '') : t('batchDone', count('done'), files.length),
        count('failed') ? t('batchFailedCount', count('failed')) : '',
        count('stopped') || whole?.state === 'stopped' ? t('batchStopped') : '',
      ].filter(Boolean).join(' ')
  return (
    <div data-working={working}>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('batchTitle')}</h2>
      <p role="status" className="mb-2">{summary}</p>
      <div role="progressbar" aria-label={t('batchTitle')} aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={finished} className="mb-3 h-1.5 overflow-hidden rounded bg-edge">
        <div className="h-full bg-accent transition-[width]" style={{ width: `${(finished / files.length) * 100}%` }} />
      </div>
      <ul ref={list} className="h-[min(56vh,460px)] overflow-y-auto rounded border border-edge">
        {rows.map((r, i) => (
          <li key={i} data-state={r.state} className="flex items-start gap-2 border-b border-edge px-3 py-1.5">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
              {r.state === 'done' ? <Check size={15} className="text-accent" /> : r.state === 'failed' ? <CircleAlert size={15} className="text-danger" /> : r.state === 'working' ? <span className="size-3.5 animate-spin rounded-full border-2 border-edge border-t-accent" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block break-words">{files[i]?.name ?? `${t('batchMerging')}: ${merged}`}{r.made && r.made !== files[i]?.name && <span className="text-dim"> → {r.made}</span>}</span>
              {r.note && <span className={`block text-xs ${r.state === 'failed' ? 'text-danger' : 'text-dim'}`}>{r.note}</span>}
            </span>
            <span className="shrink-0 text-xs text-dim tabular-nums">
              {r.state === 'done' && r.after !== undefined ? (r.before !== undefined ? `${size(r.before)} → ${size(r.after)}` : size(r.after)) : t(`batchState_${r.state}`)}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-end gap-2">
        {working
          ? <button key="stop" type="button" autoFocus className="btn" disabled={stopping} onClick={stop}>{t(stopping ? 'batchStopping' : 'batchStop')}</button>
          : <>
              <button type="button" className="btn" onClick={back}>{t('batchBack')}</button>
              <button key="close" type="button" autoFocus className="btn-main" onClick={() => done(null)}>{t('close')}</button>
            </>}
      </div>
    </div>
  )
}
