import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { KINDS } from '../core/findPrivate'
import { isRedact } from '../core/types'
import { openPdf, type PDFDocumentProxy } from '../services/pdfjs'
import * as act from '../state/actions'
import { useT } from '../state/i18n'
import { type DialogKind, type Doc, edit, goTo, removeObject, set, useStore } from '../state/store'
import { PagePicture } from './ShrinkForms'

/** Beside the page while places to delete are being marked. */
export function RedactPanel({ doc }: { doc: Doc }) {
  const t = useT()
  const { redact, busy } = useStore()
  const put = (p: Partial<typeof redact>) => set((s) => ({ redact: { ...s.redact, ...p } }))
  const marks = doc.pages.flatMap((p, index) => p.objects.filter(isRedact).map((o) => ({ o, page: p.id, index })))
  return (
    <>
      <h2 className="text-sm font-semibold">{t('redact')}</h2>
      <p className="text-dim">{t('redactHint')}</p>
      <form className="grid gap-1.5 border-t border-edge pt-3" onSubmit={(e) => { e.preventDefault(); void act.findToRedact() }}>
        <h3 className="font-semibold">{t('redactFind')}</h3>
        {KINDS.map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" className="accent-accent" checked={redact.kinds.includes(k)} onChange={(e) => put({ kinds: e.target.checked ? [...redact.kinds, k] : redact.kinds.filter((x) => x !== k) })} />
            {t(`kind_${k}`)}
          </label>
        ))}
        <label className="mt-1 grid gap-1">
          <span className="text-dim">{t('redactWords')}</span>
          <input className="field" value={redact.words} onChange={(e) => put({ words: e.target.value })} />
        </label>
        <button className="btn mt-1" disabled={!!busy || (!redact.kinds.length && !redact.words.trim())}>{t('redactSearch')}</button>
        {redact.note && <p role="status">{redact.note}</p>}
      </form>
      {marks.length > 0 && (
        <div className="grid gap-2 border-t border-edge pt-3">
          <h3 className="font-semibold">{t('redactMarks', marks.length)}</h3>
          <ul aria-label={t('redactMarks', marks.length)} className="-mx-1 max-h-60 overflow-y-auto">
            {marks.slice(0, 500).map(({ o, page, index }) => (
              <li key={o.id} className="flex items-center">
                <button className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left hover:bg-hover" onClick={() => goTo(index)}>
                  <span className="mr-2 text-dim tabular-nums">{t('ocrPage', index + 1)}</span>
                  {o.text ?? t('redactArea')}
                </button>
                <button className="icon-btn shrink-0" aria-label={`${t('delete')} ${o.text ?? t('redactArea')}`} onClick={() => removeObject(page, o.id)}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <button className="btn" onClick={() => edit((pages) => pages.map((p) => (p.objects.some(isRedact) ? { ...p, objects: p.objects.filter((o) => !isRedact(o)) } : p)))}>{t('redactClear')}</button>
          <fieldset className="flex items-center gap-3">
            <legend className="float-left mr-3 text-dim">{t('redactColor')}</legend>
            {(['black', 'white'] as const).map((c) => (
              <label key={c} className="flex items-center gap-1.5">
                <input type="radio" name="redact-color" className="accent-accent" checked={redact.color === c} onChange={() => put({ color: c })} />
                {t(c)}
              </label>
            ))}
          </fieldset>
          <button className="btn-main" disabled={!!busy} onClick={() => act.redact()}>{t('redactApply')}</button>
          <p className="text-xs text-dim">{t('redactApplyNote')}</p>
        </div>
      )}
    </>
  )
}

/** The copy as it will be saved, with what has to be known about it. */
export function RedactedView({ spec, done }: { spec: Extract<DialogKind, { kind: 'redacted' }>; done: (v: unknown) => void }) {
  const t = useT()
  const { result, pages, left } = spec
  const [at, setAt] = useState(0)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  useEffect(() => {
    let stop = false
    const opening = openPdf(result.bytes)
    opening.then((f) => !stop && setPdf(f), (e) => console.warn(e))
    return () => {
      stop = true
      void opening.then((f) => f.loadingTask.destroy(), () => {})
    }
  }, [result])
  const list = (p: number[]) => p.slice(0, 12).map((n) => n + 1).join(', ') + (p.length > 12 ? '…' : '')
  return (
    <>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('redactedTitle')}</h2>
      <p role="status">{t('redactedBody', result.letters, result.pictures, result.extras)}</p>
      <p className="mt-1 text-dim">{t('redactedHidden')}</p>
      {result.flattened.length > 0 && <p className="mt-1">{t('redactedFlat', list(result.flattened))}</p>}
      {left.length > 0 && <p className="mt-1 font-semibold text-danger">{t('redactedLeft', list(left))}</p>}
      <div className="mt-3 mb-2 flex items-center gap-2">
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!at} onClick={() => setAt(at - 1)}>‹</button>
        <span>{t('ocrPage', pages[at] + 1)}</span>
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={at >= pages.length - 1} onClick={() => setAt(at + 1)}>›</button>
      </div>
      <div data-testid="redacted" className="h-[min(52vh,520px)] overflow-auto rounded border border-edge bg-white">
        {pdf && <PagePicture pdf={pdf} index={pages[at]} />}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('close')}</button>
        <button type="button" className="btn-main" onClick={() => done('save')}>{t('shrunkSave')}</button>
      </div>
    </>
  )
}
