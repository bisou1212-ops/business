import { useEffect, useRef, useState } from 'react'
import type { ShrinkLevel } from '../core/shrink'
import { openPdf, type PDFDocumentProxy } from '../services/pdfjs'
import { useT } from '../state/i18n'
import type { DialogKind } from '../state/store'

type Props<K extends DialogKind['kind']> = { spec: Extract<DialogKind, { kind: K }>; done: (v: unknown) => void }
const LEVELS: ShrinkLevel[] = ['lossless', 'print', 'normal', 'small']

export function ShrinkForm({ spec, done }: Props<'shrink'>) {
  const t = useT()
  const [level, setLevel] = useState(spec.level)
  return (
    <form onSubmit={(e) => { e.preventDefault(); done(level) }}>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('shrinkTitle')}</h2>
      <p className="mb-3 text-dim">{t('shrinkBody')}</p>
      <fieldset className="grid gap-2.5">
        <legend className="mb-1.5 text-dim">{t('shrinkLevel')}</legend>
        {LEVELS.map((l) => (
          <label key={l} className="flex items-start gap-2">
            <input type="radio" name="level" checked={level === l} onChange={() => setLevel(l)} className="mt-1 accent-accent" />
            <span>
              <span className="font-semibold">{t(`shrink_${l}`)}</span>
              <span className="block text-dim">{t(`shrinkIs_${l}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-3 text-xs text-dim">{t('shrinkNote')}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t('cancel')}</button>
        <button className="btn-main">{t('shrinkStart')}</button>
      </div>
    </form>
  )
}

const size = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1024 / 1024).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`)

/** What became of the file, with both versions of a page side by side. */
export function ShrinkResultView({ spec, done }: Props<'shrunk'>) {
  const t = useT()
  const { before, result, pages } = spec
  const [page, setPage] = useState(spec.page)
  const [files, setFiles] = useState<PDFDocumentProxy[] | null>(null)
  const panes = useRef<(HTMLDivElement | null)[]>([])
  useEffect(() => {
    let stop = false
    const opening = [before, result.bytes].map((b) => openPdf(b))
    Promise.all(opening).then((f) => !stop && setFiles(f), (e) => console.warn(e))
    return () => {
      stop = true
      for (const f of opening) void f.then((pdf) => pdf.loadingTask.destroy(), () => {})
    }
  }, [before, result])
  const [a, b] = [before.length, result.bytes.length]
  const smaller = b < a * 0.99
  const together = (from: number) => () => {
    const [x, y] = [panes.current[from], panes.current[1 - from]]
    if (x && y) Object.assign(y, { scrollLeft: x.scrollLeft, scrollTop: x.scrollTop })
  }
  return (
    <>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('shrunkTitle')}</h2>
      <p role="status" className="text-base">{smaller ? t('shrunkBy', size(a), size(b), Math.min(99, Math.round((1 - b / a) * 100))) : t('shrunkNot', size(a))}</p>
      {result.changed > 0 && <p className="mt-1 text-dim">{t('shrunkPictures', result.pictures, result.changed)}</p>}
      {result.skipped > 0 && <p className="mt-1 text-dim">{t('shrunkSkipped', result.skipped)}</p>}
      <div className="mt-3 mb-2 flex items-center gap-2">
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!page} onClick={() => setPage(page - 1)}>‹</button>
        <span>{t('ocrPage', page + 1)}</span>
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {(['shrunkBefore', 'shrunkAfter'] as const).map((k, i) => (
          <figure key={k} className="min-w-0">
            <figcaption className="mb-1 text-dim">{t(k)}</figcaption>
            <div ref={(el) => void (panes.current[i] = el)} onScroll={together(i)} data-testid={k} className="h-[min(46vh,420px)] overflow-auto rounded border border-edge bg-white">
              {files && <PagePicture pdf={files[i]} index={page} />}
            </div>
          </figure>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn" onClick={() => done(null)}>{t(smaller ? 'cancel' : 'close')}</button>
        <button type="button" className="btn" onClick={() => done('again')}>{t('shrunkAgain')}</button>
        {smaller && <button type="button" className="btn-main" onClick={() => done('save')}>{t('shrunkSave')}</button>}
      </div>
    </>
  )
}

/** A page at about its real size, so that differences show. */
export function PagePicture({ pdf, index }: { pdf: PDFDocumentProxy; index: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let task: { cancel: () => void } | null = null
    let stop = false
    void (async () => {
      const p = await pdf.getPage(index + 1)
      const base = p.getViewport({ scale: 1 / p.userUnit })
      const width = Math.min(base.width * 1.4, 1600)
      const viewport = p.getViewport({ scale: ((width / base.width) * (window.devicePixelRatio || 1)) / p.userUnit })
      const canvas = ref.current
      if (stop || !canvas) return
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      canvas.style.width = `${width}px`
      const run = p.render({ canvas, viewport })
      task = run
      await run.promise
    })().catch((e) => !stop && console.warn(e))
    return () => {
      stop = true
      task?.cancel()
    }
  }, [pdf, index])
  return <canvas ref={ref} className="block max-w-none" />
}
