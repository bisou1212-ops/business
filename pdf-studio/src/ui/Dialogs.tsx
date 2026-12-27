import { RedactedView } from './RedactPanel'
import { useEffect, useRef, useState } from 'react'
import { mayReadFonts } from '../services/office'
import { askForFonts, canAskForFonts, isDesktop } from '../services/platform'
import type { Paper } from '../core/paper'
import { chunk, parseRanges } from '../core/ranges'
import type { Point } from '../core/types'
import { useT } from '../state/i18n'
import { type DialogKind, useStore } from '../state/store'
import { OcrForm, OcrResult } from './OcrForms'
import { BatchView } from './BatchView'
import { CompareForm, CompareView } from './CompareForms'
import { PicturesForm } from './PicturesForm'
import { MarksForm } from './MarksForm'
import { WatermarkForm } from './WatermarkForm'
import { usePageChoice } from './PageChoice'
import { ShrinkForm, ShrinkResultView } from './ShrinkForms'

type Props<K extends DialogKind['kind']> = { spec: Extract<DialogKind, { kind: K }>; done: (v: unknown) => void }

export function Dialogs() {
  const dialog = useStore((s) => s.dialog)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog) return
    ref.current?.showModal()
    const first = ref.current?.querySelector<HTMLElement>('[data-focus=true]')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'center' })
  }, [dialog])
  if (!dialog) return null
  const { spec, resolve } = dialog
  const working = () => !!ref.current?.querySelector('[data-working=true]')
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!working()) resolve(null)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        // Work in progress ends with its own button only.
        if (e.key === 'Escape' && working()) e.preventDefault()
        // The browser's own print would print the window itself.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') e.preventDefault()
      }}
      className={`m-auto ${spec.kind === 'compared' ? 'h-[94vh] max-h-none w-[97vw] max-w-none' : spec.kind === 'marks' || spec.kind === 'watermark' ? 'w-[min(94vw,760px)]' : spec.kind === 'batch' ? 'w-[min(94vw,900px)]' : spec.kind === 'ocrText' || spec.kind === 'redacted' || spec.kind === 'shrunk' ? 'w-[min(94vw,860px)]' : 'w-[min(92vw,440px)]'} rounded-lg border border-edge bg-panel p-5 text-ink shadow-xl backdrop:bg-black/40`}
    >
      {spec.kind === 'confirm' && <Confirm spec={spec} done={resolve} />}
      {spec.kind === 'password' && <Password spec={spec} done={resolve} />}
      {spec.kind === 'protect' && <Protect spec={spec} done={resolve} />}
      {spec.kind === 'split' && <SplitForm spec={spec} done={resolve} />}
      {spec.kind === 'signature' && <SignaturePad spec={spec} done={resolve} />}
      {spec.kind === 'print' && <PrintForm spec={spec} done={resolve} />}
      {spec.kind === 'convert' && <ConvertForm spec={spec} done={resolve} />}
      {spec.kind === 'fromOffice' && <OfficeForm spec={spec} done={resolve} />}
      {spec.kind === 'watermark' && <WatermarkForm done={resolve} />}
      {spec.kind === 'marks' && <MarksForm spec={spec} done={resolve} />}
      {spec.kind === 'ocr' && <OcrForm spec={spec} done={resolve} />}
      {spec.kind === 'ocrText' && <OcrResult spec={spec} done={resolve} />}
      {spec.kind === 'shrink' && <ShrinkForm spec={spec} done={resolve} />}
      {spec.kind === 'redacted' && <RedactedView spec={spec} done={resolve} />}
      {spec.kind === 'shrunk' && <ShrinkResultView spec={spec} done={resolve} />}
      {spec.kind === 'compareWith' && <CompareForm spec={spec} done={resolve} />}
      {spec.kind === 'compared' && <CompareView spec={spec} done={resolve} />}
      {spec.kind === 'pictures' && <PicturesForm spec={spec} done={resolve} />}
      {spec.kind === 'batch' && <BatchView done={resolve} />}
      {spec.kind === 'about' && <About spec={spec} done={resolve} />}
    </dialog>
  )
}

const Title = ({ children }: { children: React.ReactNode }) => (
  <h2 id="dialog-title" className="mb-2 text-base font-semibold">
    {children}
  </h2>
)
const Actions = ({ children }: { children: React.ReactNode }) => <div className="mt-5 flex justify-end gap-2">{children}</div>

function Confirm({ spec, done }: Props<'confirm'>) {
  const t = useT()
  return (
    <>
      <Title>{spec.title}</Title>
      <p className="break-words">{spec.body}</p>
      <Actions>
        <button className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        {spec.alt && <button className="btn" onClick={() => done('alt')}>{spec.alt}</button>}
        <button autoFocus className={spec.danger ? 'btn border-danger text-danger' : 'btn-main'} onClick={() => done('ok')}>{spec.ok}</button>
      </Actions>
    </>
  )
}

function Password({ spec, done }: Props<'password'>) {
  const t = useT()
  const [value, setValue] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); done(value) }}>
      <Title>{t('passwordTitle')}</Title>
      <p className="mb-3 break-words">{t(spec.owner ? 'ownerBody' : 'passwordBody', spec.file)}</p>
      <input autoFocus type="password" aria-label={t('password')} className="field" value={value} onChange={(e) => setValue(e.target.value)} />
      {spec.wrong && <p role="alert" className="mt-2 text-danger">{t('passwordWrong')}</p>}
      <Actions>
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!value}>{t('ok')}</button>
      </Actions>
    </form>
  )
}

function Protect({ spec, done }: Props<'protect'>) {
  const t = useT()
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const differ = b !== '' && a !== b
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (a && a === b) done({ password: a }) }}>
      <Title>{t('protectTitle')}</Title>
      <p className="mb-3">{t('protectBody')}</p>
      <div className="grid gap-3">
        <label className="grid gap-1">{t('password')}<input autoFocus type="password" className="field" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="grid gap-1">{t('passwordAgain')}<input type="password" className="field" value={b} onChange={(e) => setB(e.target.value)} /></label>
      </div>
      {differ && <p role="alert" className="mt-2 text-danger">{t('passwordMismatch')}</p>}
      <Actions>
        {spec.current && <button type="button" className="btn mr-auto" onClick={() => done({ password: null })}>{t('removePassword')}</button>}
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!a || a !== b}>{t('setPassword')}</button>
      </Actions>
    </form>
  )
}

function SplitForm({ spec, done }: Props<'split'>) {
  const t = useT()
  const [mode, setMode] = useState<'every' | 'ranges'>('every')
  const [every, setEvery] = useState('1')
  const [ranges, setRanges] = useState(`1-${Math.ceil(spec.pages / 2)}, ${Math.ceil(spec.pages / 2) + 1}-${spec.pages}`)
  const n = Number(every)
  const groups = mode === 'ranges' ? parseRanges(ranges, spec.pages) : Number.isInteger(n) && n >= 1 && n <= spec.pages ? chunk(spec.pages, n) : null
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (groups) done(groups) }}>
      <Title>{t('splitTitle')}</Title>
      <div className="mb-3 flex gap-4">
        {(['every', 'ranges'] as const).map((m) => (
          <label key={m} className="flex items-center gap-1.5">
            <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} className="accent-accent" />
            {t(m === 'every' ? 'splitEvery' : 'splitRanges')}
          </label>
        ))}
      </div>
      {mode === 'every' ? (
        <label className="grid gap-1">{t('pagesPerFile')}<input autoFocus type="number" min={1} max={spec.pages} className="field" value={every} onChange={(e) => setEvery(e.target.value)} /></label>
      ) : (
        <label className="grid gap-1">{t('ranges')}<input autoFocus className="field" value={ranges} onChange={(e) => setRanges(e.target.value)} /></label>
      )}
      <p className={`mt-2 ${groups ? 'text-dim' : 'text-danger'}`}>{groups ? t('splitResult', groups.length) : t('badRange', spec.pages)}</p>
      <Actions>
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!groups}>{t('split')}</button>
      </Actions>
    </form>
  )
}

function ConvertForm({ spec, done }: Props<'convert'>) {
  const t = useT()
  const { chosen: pages, field } = usePageChoice(spec, t('convertPages'))
  const [joined, setJoined] = useState(false)
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pages) done({ pages, joined }) }}>
      <Title>{t(`convert_${spec.type}`)}</Title>
      <p className="mb-4 max-w-md">{t(`convertIs_${spec.type}`)}</p>
      {field}
      {spec.type === 'xlsx' && (
        <label className="mt-4 flex items-center gap-1.5">
          <input type="checkbox" checked={joined} onChange={(e) => setJoined(e.target.checked)} className="accent-accent" />
          {t('convertJoined')}
        </label>
      )}
      <p className="mt-4 max-w-md text-dim">{t('convertNote')}{spec.watermark && ` ${t('convertWatermark')}`}</p>
      <p className={`mt-2 ${pages ? '' : 'text-danger'}`}>{pages ? t('convertCount', pages.length) : t('badRange', spec.pages)}</p>
      <Actions>
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main" disabled={!pages}>{t('convertStart')}</button>
      </Actions>
    </form>
  )
}

/** How Word, Excel and PowerPoint files become PDF. */
function OfficeForm({ spec, done }: Props<'fromOffice'>) {
  const t = useT()
  const [fitWidth, setFit] = useState(spec.settings.fitWidth)
  const [installed, setInstalled] = useState(spec.settings.installed)
  const [fonts, setFonts] = useState(false)
  useEffect(() => void mayReadFonts().then(setFonts), [])
  const box = (label: string, note: string, value: boolean, change: (v: boolean) => void) => (
    <label className="mt-3 flex items-start gap-2">
      <input type="checkbox" checked={value} onChange={(e) => change(e.target.checked)} className="mt-1 accent-accent" />
      <span>{label}<span className="block text-dim">{note}</span></span>
    </label>
  )
  return (
    <form onSubmit={(e) => { e.preventDefault(); done({ fitWidth, installed }) }}>
      <Title>{t('fromOfficeTitle')}</Title>
      <p>{t('fromOfficeIs')}</p>
      {box(t('officeFit'), t('officeFitNote'), fitWidth, setFit)}
      {isDesktop && box(t('officeInstalled'), t('officeInstalledNote'), installed, setInstalled)}
      {canAskForFonts && box(t('officeUseFonts'), t('officeUseFontsNote'), fonts, (v) => (v && !fonts ? void askForFonts().then(setFonts) : undefined))}
      <Actions>
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main">{t('officePick')}</button>
      </Actions>
    </form>
  )
}
function PrintForm({ spec, done }: Props<'print'>) {
  const t = useT()
  const { chosen: pages, field } = usePageChoice(spec, t('printPages'))
  const [paper, setPaper] = useState<Paper>('a4')
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (pages) done({ pages, paper }) }}>
      <Title>{t('printTitle')}</Title>
      {field}
      <label className="mt-4 grid gap-1">
        <span className="text-dim">{t('paper')}</span>
        <select className="field" value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
          <option value="a4">A4</option>
          <option value="a3">A3</option>
          <option value="letter">Letter</option>
          <option value="original">{t('paperOriginal')}</option>
        </select>
      </label>
      <p className="mt-2 text-dim">{t('printHint')}</p>
      <p className={`mt-2 ${pages ? '' : 'text-danger'}`}>{pages ? t('printCount', pages.length) : t('badRange', spec.pages)}</p>
      <Actions>
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main" disabled={!pages}>{t('continueNext')}</button>
      </Actions>
    </form>
  )
}

function SignaturePad({ done }: Props<'signature'>) {
  const t = useT()
  const svg = useRef<SVGSVGElement>(null)
  const drawing = useRef(false)
  const [paths, setPaths] = useState<Point[][]>([])
  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const place = () => {
    const xs = paths.flat().map((p) => p[0])
    const ys = paths.flat().map((p) => p[1])
    const [x, y] = [Math.min(...xs), Math.min(...ys)]
    const w = Math.max(4, Math.max(...xs) - x)
    const h = Math.max(4, Math.max(...ys) - y)
    done({ paths: paths.map((p) => p.map(([a, b]) => [(a - x) / w, (b - y) / h])), ratio: h / w })
  }
  return (
    <>
      <Title>{t('signTitle')}</Title>
      <p className="mb-3">{t('signBody')}</p>
      <svg
        ref={svg}
        data-testid="signature-pad"
        className="h-44 w-full cursor-crosshair touch-none rounded border border-edge bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drawing.current = true
          const p = at(e)
          setPaths((s) => [...s, [p]])
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return
          const more = (e.nativeEvent.getCoalescedEvents?.() ?? []).map(at)
          const pts = more.length ? more : [at(e)]
          setPaths((s) => [...s.slice(0, -1), [...s[s.length - 1], ...pts]])
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      >
        {paths.map((p, i) => (
          <polyline key={i} points={(p.length > 1 ? p : [p[0], p[0]]).join(' ')} fill="none" stroke="#101828" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </svg>
      <Actions>
        <button className="btn mr-auto" disabled={!paths.length} onClick={() => setPaths([])}>{t('clear')}</button>
        <button className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main" disabled={!paths.length} onClick={place}>{t('place')}</button>
      </Actions>
    </>
  )
}

function About({ done }: Props<'about'>) {
  const t = useT()
  return (
    <>
      <Title>PDF Studio {__APP_VERSION__}</Title>
      <p>{t('aboutBody')}</p>
      <h3 className="mt-4 mb-1 font-semibold">{t('shortcuts')}</h3>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-dim">
        {t('keysList').split(' / ').map((s) => <li key={s}>{s}</li>)}
      </ul>
      <Actions><button autoFocus className="btn-main" onClick={() => done(null)}>{t('close')}</button></Actions>
    </>
  )
}
