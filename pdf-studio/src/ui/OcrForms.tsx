import { useEffect, useMemo, useRef, useState } from 'react'
import { ocrText } from '../core/ocr'
import { parseRanges } from '../core/ranges'
import { lacksText } from '../services/ocr'
import { useT } from '../state/i18n'
import { type DialogKind, useDoc } from '../state/store'

type Props<K extends DialogKind['kind']> = { spec: Extract<DialogKind, { kind: K }>; done: (v: unknown) => void }

/** Which pages to read, and in what language. */
export function OcrForm({ spec, done }: Props<'ocr'>) {
  const t = useT()
  const pages = useDoc()!.pages
  const [scan, setScan] = useState<{ at: number; found: number[] | null }>({ at: 0, found: null })
  const many = spec.selected.length > 1
  const [mode, setMode] = useState<'missing' | 'current' | 'selected' | 'ranges'>(many ? 'selected' : 'missing')
  const [ranges, setRanges] = useState(`1-${pages.length}`)
  const [lang, setLang] = useState<'kor' | 'eng'>('kor')
  useEffect(() => {
    let stop = false
    void (async () => {
      const found: number[] = []
      for (const [i, p] of pages.entries()) {
        if (stop) return
        if (await lacksText(p).catch(() => false)) found.push(i)
        if (i % 10 === 9) setScan({ at: i + 1, found: null })
      }
      if (!stop) setScan({ at: pages.length, found })
    })()
    return () => void (stop = true)
  }, [])
  const chosen = { missing: () => scan.found, current: () => [spec.current], selected: () => spec.selected, ranges: () => parseRanges(ranges, pages.length)?.flat() ?? null }[mode]()
  const list = chosen && [...new Set(chosen)]
  const option = (m: typeof mode, label: string) => (
    <label className="flex items-center gap-1.5">
      <input type="radio" name="pages" checked={mode === m} onChange={() => setMode(m)} className="accent-accent" />
      {label}
    </label>
  )
  const busy = mode === 'missing' && !scan.found
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (list?.length) done({ pages: list, lang }) }}>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('ocrTitle')}</h2>
      <p className="mb-3 text-dim">{t('ocrBody')}</p>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-dim">{t('ocrPages')}</legend>
        {option('missing', scan.found ? t('ocrMissing', scan.found.length) : t('oldSearching', scan.at, pages.length))}
        {option('current', t('printCurrent', spec.current + 1))}
        {many && option('selected', t('printSelected', spec.selected.length))}
        <div className="flex items-center gap-2">
          {option('ranges', t('splitRanges'))}
          <input aria-label={t('ocrPages')} className="field !w-44" value={ranges} onFocus={() => setMode('ranges')} onChange={(e) => setRanges(e.target.value)} />
        </div>
      </fieldset>
      <label className="mt-4 grid gap-1">
        <span className="text-dim">{t('ocrLang')}</span>
        <select className="field" value={lang} onChange={(e) => setLang(e.target.value as 'kor')}>
          <option value="kor">{t('ocrKor')}</option>
          <option value="eng">{t('ocrEng')}</option>
        </select>
      </label>
      <p role="status" className={`mt-3 ${list || busy ? '' : 'text-danger'}`}>
        {busy ? '' : !list ? t('badRange', pages.length) : list.length ? t('ocrCount', list.length) : t('ocrNone')}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button autoFocus className="btn-main" disabled={!list?.length}>{t('ocrStart')}</button>
      </div>
    </form>
  )
}

/** What was read, to check and copy. */
export function OcrResult({ spec, done }: Props<'ocrText'>) {
  const t = useT()
  const pages = useDoc()!.pages
  const read = useMemo(() => pages.flatMap((p, i) => (p.ocr ? [{ i, ocr: p.ocr }] : [])), [pages])
  const [at, setAt] = useState(() => Math.max(0, read.findIndex((r) => r.i === spec.page)))
  const [copied, setCopied] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const now = read[at]
  const poor = read.filter((r) => r.ocr.lines.length && r.ocr.conf < 75).map((r) => r.i + 1)
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Without access to the clipboard, the old way still works for what is selected.
      const el = area.current!
      const old = el.value
      el.value = text
      el.select()
      document.execCommand('copy')
      el.value = old
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('ocrText')}</h2>
      {spec.note && <p className="mb-2">{spec.note}</p>}
      {poor.length > 0 && <p role="note" className="mb-2 text-danger">{t('ocrPoor', poor.slice(0, 12).join(', ') + (poor.length > 12 ? ' …' : ''))}</p>}
      <div className="mb-2 flex items-center gap-2">
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!at} onClick={() => setAt(at - 1)}>‹</button>
        <span>{t('ocrPage', now.i + 1)}</span>
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={at >= read.length - 1} onClick={() => setAt(at + 1)}>›</button>
        <span className="ml-auto text-dim">{now.ocr.lines.length ? t('ocrConf', Math.round(now.ocr.conf)) : ''}</span>
      </div>
      <textarea ref={area} readOnly aria-label={t('ocrText')} className="field h-72 w-full resize-y leading-relaxed" value={ocrText(now.ocr) || t('ocrEmpty')} />
      <p className="mt-2 text-xs text-dim">{t('ocrHint')}</p>
      <div className="mt-4 flex items-center justify-end gap-2">
        <span role="status" className="mr-auto text-dim">{copied ? t('copied') : ''}</span>
        <button type="button" className="btn" onClick={() => void copy(ocrText(now.ocr))}>{t('copyPage')}</button>
        {read.length > 1 && <button type="button" className="btn" onClick={() => void copy(read.map((r) => ocrText(r.ocr)).join('\n\n'))}>{t('copyAll')}</button>}
        <button autoFocus className="btn-main" onClick={() => done(null)}>{t('close')}</button>
      </div>
    </>
  )
}
