import { useEffect, useMemo, useRef, useState } from 'react'
import { addLine, confirmLine, doubtful, lineIn, lineText, type Ocr, type OcrLine, ocrText, rewriteLine, withLine } from '../core/ocr'
import { parseRanges } from '../core/ranges'
import type { Box } from '../core/geometry'
import type { Page, Point, Rot } from '../core/types'
import { lacksText, scanPicture } from '../services/ocr'
import { useT } from '../state/i18n'
import { type DialogKind, updatePage, useDoc } from '../state/store'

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

const rowsToCheck = (o: Ocr) => o.lines.flatMap((l, i) => (l.words.some(doubtful) ? [i] : []))

/** What was read, line by line under the picture it was read from: to check, correct and copy. */
export function OcrResult({ spec, done }: Props<'ocrText'>) {
  const t = useT()
  const doc = useDoc()!
  const { pages, locked } = doc
  const read = useMemo(() => pages.flatMap((p, i) => (p.ocr ? [{ i, page: p, ocr: p.ocr }] : [])), [pages])
  const [at, setAt] = useState(() => Math.max(0, read.findIndex((r) => r.i === spec.page)))
  const [only, setOnly] = useState(false)
  const [copied, setCopied] = useState(false)
  /** Line to type in, and one that stays in the short list although nothing in it is doubtful any more. */
  const [focus, setFocus] = useState<number | null>(spec.line ?? null)
  const now = read[at]
  const toCheck = useMemo(() => read.map((r) => rowsToCheck(r.ocr)), [read])
  /** Files saved by the first version do not say how sure it was. */
  const known = read.some((r) => r.ocr.lines.some((l) => l.words.some((w) => w.conf !== undefined)))
  const total = toCheck.reduce((n, l) => n + l.length, 0)
  const poor = read.filter((r) => r.ocr.lines.length && r.ocr.conf < 75).map((r) => r.i + 1)
  const scan = useScan(now.page, now.ocr.frame)
  const list = useRef<HTMLDivElement>(null)

  /** Adding a line that was missed: first its place, then its text. */
  const [adding, setAdding] = useState<'place' | OcrLine | null>(null)
  const add = (text: string) => {
    if (!adding || adding === 'place' || !text.trim()) return
    const { ocr, at: n } = addLine(now.ocr, rewriteLine(adding, text))
    updatePage(now.page.id, (p) => ({ ...p, ocr }))
    setAdding(null)
    setFocus(n)
  }

  const go = (to: number, line: number | null = null) => {
    setAdding(null)
    setAt(to)
    setFocus(line)
    if (line === null) list.current?.scrollTo(0, 0)
  }
  const change = (i: number, line: OcrLine, merge?: string) => updatePage(now.page.id, (p) => (p.ocr ? { ...p, ocr: withLine(p.ocr, i, line) } : p), merge)
  const confirm = (i: number) => {
    const line = now.ocr.lines[i]
    if (!locked && line.words.some(doubtful)) change(i, confirmLine(line))
    // Onwards from here, then through the other pages.
    const here = toCheck[at].filter((n) => n !== i)
    const next = here.find((n) => n > i)
    if (next !== undefined) return setFocus(next)
    for (let k = 1; k < read.length; k++) {
      const p = (at + k) % read.length
      if (toCheck[p].length) return go(p, toCheck[p][0])
    }
    if (here.length) return setFocus(here[0])
    const after = now.ocr.lines.findIndex((l, n) => n > i && l.words.length)
    if (after >= 0) setFocus(after)
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Without access to the clipboard, the old way still works for what is selected.
      const el = document.createElement('textarea')
      list.current!.append(el)
      el.value = text
      el.select()
      document.execCommand('copy')
      el.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  const rows = now.ocr.lines.flatMap((l, i) => (i === focus || (l.words.length && (!only || l.words.some(doubtful))) ? [{ l, i }] : []))
  return (
    <>
      <h2 id="dialog-title" className="mb-2 text-base font-semibold">{t('ocrCheck')}</h2>
      {spec.note && <p className="mb-2">{spec.note}</p>}
      {poor.length > 0 && <p role="note" className="mb-2 text-danger">{t('ocrPoor', poor.slice(0, 12).join(', ') + (poor.length > 12 ? ' …' : ''))}</p>}
      {!locked && <p className="mb-3 text-dim">{t('ocrHow')}</p>}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('prevPage')} disabled={!at} onClick={() => go(at - 1)}>‹</button>
        <span>{t('ocrPage', now.i + 1)}</span>
        <button type="button" className="btn !px-2 !py-0.5" aria-label={t('nextPage')} disabled={at >= read.length - 1} onClick={() => go(at + 1)}>›</button>
        <label className="ml-3 flex items-center gap-1.5">
          <input type="checkbox" className="accent-accent" checked={only} onChange={(e) => { setOnly(e.target.checked); setFocus(null) }} />
          {t('ocrDoubtful', toCheck[at].length)}
        </label>
        <span role="status" className="ml-auto text-dim">{total ? t('ocrLeft', toCheck[at].length, total) : t(known ? 'ocrAllSure' : 'ocrUnknown')}</span>
      </div>
      {adding === 'place' && scan && scan !== 'failed' && <Place scan={scan} ocr={now.ocr} onBox={(b) => setAdding(lineIn(now.ocr, b))} />}
      {adding && adding !== 'place' && <NewLine line={adding} scan={scan} onAdd={add} onBack={() => setAdding('place')} />}
      <div ref={list} hidden={!!adding} data-testid="ocr-lines" className="h-[min(52vh,520px)] overflow-y-auto rounded border border-edge">
        {rows.map(({ l, i }) => (
          <Row key={`${now.page.id} ${now.ocr.lines.length} ${i}`} line={l} n={i} scan={scan} focused={focus === i} readOnly={locked}
            onFocus={() => setFocus(i)} onChange={(line) => change(i, line, `ocr ${now.page.id} ${i}`)} onEnter={() => confirm(i)} />
        ))}
        {!rows.length && <p className="p-4 text-dim">{now.ocr.lines.some((l) => l.words.length) ? t('ocrAllSure') : t('ocrEmpty')}</p>}
      </div>
      <p className="mt-2 text-xs text-dim">{scan === 'failed' ? `${t('ocrNoPicture')} ` : ''}{t('ocrHint')}</p>
      <div className="mt-4 flex items-center justify-end gap-2">
        <span role="status" className="mr-auto text-dim">{copied ? t('copied') : ''}</span>
        {!locked && (
          <button type="button" className="btn" disabled={!scan || scan === 'failed'} onClick={() => setAdding(adding ? null : 'place')}>{t(adding ? 'ocrAddStop' : 'ocrAdd')}</button>
        )}
        <button type="button" className="btn" onClick={() => void copy(ocrText(now.ocr))}>{t('copyPage')}</button>
        {read.length > 1 && <button type="button" className="btn" onClick={() => void copy(read.map((r) => ocrText(r.ocr)).join('\n\n'))}>{t('copyAll')}</button>}
        <button autoFocus={spec.line === undefined} className="btn-main" onClick={() => done(null)}>{t('close')}</button>
      </div>
    </>
  )
}

/** The whole scan, with what was read marked, to draw a box around what was not. */
function Place({ scan, ocr, onBox }: { scan: Exclude<Scan, 'failed' | null>; ocr: Ocr; onBox: (b: Box) => void }) {
  const t = useT()
  const [w, h] = [scan.canvas.width / scan.scale, scan.canvas.height / scan.scale]
  const canvas = useRef<HTMLCanvasElement>(null)
  const [from, setFrom] = useState<Point | null>(null)
  const [to, setTo] = useState<Point | null>(null)
  useEffect(() => {
    const el = canvas.current!
    el.width = scan.canvas.width
    el.height = scan.canvas.height
    el.getContext('2d')!.drawImage(scan.canvas, 0, 0)
  }, [scan])
  const at = (e: React.PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    const fit = (v: number, max: number) => Math.min(max, Math.max(0, v))
    return [fit(((e.clientX - r.left) / r.width) * w, w), fit(((e.clientY - r.top) / r.height) * h, h)]
  }
  const box: Box | null = from && to ? { x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w: Math.abs(from[0] - to[0]), h: Math.abs(from[1] - to[1]) } : null
  return (
    <>
      <p role="note" className="mb-2">{t('ocrAddHow')}</p>
      <div className="h-[min(52vh,520px)] overflow-y-auto rounded border border-edge">
        <div data-testid="ocr-place" className="relative cursor-crosshair touch-none" style={{ aspectRatio: `${w} / ${h}` }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFrom(at(e)); setTo(null) }}
          onPointerMove={(e) => from && setTo(at(e))}
          onPointerCancel={() => { setFrom(null); setTo(null) }}
          onPointerUp={() => {
            // Anything smaller is a click, not a line of text.
            if (box && Math.min(box.w, box.h) >= 4 && Math.max(box.w, box.h) >= 8) onBox(box)
            setFrom(null)
            setTo(null)
          }}>
          <canvas ref={canvas} className="absolute inset-0 size-full" />
          <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full">
            {ocr.lines.map((l, i) => {
              const last = l.words.at(-1)
              return last && <rect key={i} x={0} y={-l.size} width={last.x + last.w} height={l.size * 1.3} fill="#0b5d5e" fillOpacity={0.16} transform={`translate(${l.x} ${l.y}) rotate(${(l.angle * 180) / Math.PI})`} />
            })}
            {box && <rect {...{ x: box.x, y: box.y, width: box.w, height: box.h }} fill="#e0a800" fillOpacity={0.2} stroke="#a87c00" strokeWidth={1} />}
          </svg>
        </div>
      </div>
    </>
  )
}

function NewLine({ line, scan, onAdd, onBack }: { line: OcrLine; scan: Scan; onAdd: (text: string) => void; onBack: () => void }) {
  const t = useT()
  const [text, setText] = useState('')
  return (
    <div className="rounded border border-edge p-3">
      {scan !== 'failed' && <Strip line={line} scan={scan} />}
      <input autoFocus aria-label={t('ocrNewLine')} placeholder={t('ocrNewLine')} className="field w-full" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onAdd(text) } }} />
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" className="btn" onClick={onBack}>{t('ocrAgain')}</button>
        <button type="button" className="btn-main" disabled={!text.trim()} onClick={() => onAdd(text)}>{t('ocrPut')}</button>
      </div>
    </div>
  )
}

type Scan = { canvas: HTMLCanvasElement; scale: number } | 'failed' | null
function useScan(page: Page, frame: Rot): Scan {
  const [scan, setScan] = useState<{ id: string; is: Scan }>({ id: '', is: null })
  useEffect(() => {
    let stop = false
    scanPicture(page, frame).then((is) => !stop && setScan({ id: page.id, is }), (e) => {
      console.warn(e)
      if (!stop) setScan({ id: page.id, is: 'failed' })
    })
    return () => void (stop = true)
    // The picture does not change with the text.
  }, [page.id, frame])
  return scan.id === page.id ? scan.is : null
}

interface RowProps {
  line: OcrLine
  n: number
  scan: Scan
  focused: boolean
  readOnly: boolean
  onFocus: () => void
  onChange: (l: OcrLine) => void
  onEnter: () => void
}
function Row({ line, n, scan, focused, readOnly, onFocus, onChange, onEnter }: RowProps) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  /** What is typed is always compared with the line as it was before, so that nothing is lost on the way. */
  const [typing, setTyping] = useState<{ from: OcrLine; text: string } | null>(null)
  useEffect(() => {
    if (!focused || document.activeElement === input.current) return
    input.current?.focus({ preventScroll: true })
    input.current?.closest('[data-row]')?.scrollIntoView({ block: 'center' })
  }, [focused])
  const check = line.words.some(doubtful)
  return (
    <div data-row={n} data-check={check} className={`border-b border-edge border-l-4 px-3 py-2 ${check ? 'border-l-[#e0a800]' : 'border-l-transparent'}`}>
      {scan !== 'failed' && <Strip line={line} scan={scan} />}
      <input
        ref={input}
        data-focus={focused}
        aria-label={t('ocrLine', n + 1)}
        className="field w-full"
        spellCheck={false}
        readOnly={readOnly}
        value={typing?.text ?? lineText(line)}
        onFocus={() => {
          setTyping({ from: line, text: lineText(line) })
          onFocus()
        }}
        onBlur={() => setTyping(null)}
        onChange={(e) => {
          const from = typing?.from ?? line
          setTyping({ from, text: e.target.value })
          onChange(rewriteLine(from, e.target.value))
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          onEnter()
        }}
      />
    </div>
  )
}

/** The part of the scan a line was read from, set straight. */
function Strip({ line, scan }: { line: OcrLine; scan: Exclude<Scan, 'failed'> }) {
  const ref = useRef<HTMLCanvasElement>(null)
  // As it was when the row appeared: typing must not make the picture jump.
  const [first] = useState(line)
  const last = first.words.at(-1)
  const width = last ? last.x + last.w : 0
  const pad = first.size * 0.5
  const [w, h] = [width + 2 * pad, first.size * 1.75]
  useEffect(() => {
    const el = ref.current
    if (!el || !scan) return
    const k = (el.clientWidth / w) * (window.devicePixelRatio || 1)
    el.width = Math.ceil(w * k)
    el.height = Math.ceil(h * k)
    const g = el.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, el.width, el.height)
    g.scale(k, k)
    g.translate(pad, first.size * 1.2)
    g.save()
    g.rotate(-first.angle)
    g.translate(-first.x, -first.y)
    g.scale(1 / scan.scale, 1 / scan.scale)
    g.imageSmoothingQuality = 'high'
    g.drawImage(scan.canvas, 0, 0)
    g.restore()
    g.globalCompositeOperation = 'multiply'
    g.fillStyle = '#ffe27a'
    for (const word of line.words) if (doubtful(word)) g.fillRect(word.x - 1, -first.size * 1.05, word.w + 2, first.size * 1.4)
  }, [scan, first, line])
  return width ? <canvas ref={ref} aria-hidden className="mb-1.5 block max-w-full rounded-xs" style={{ width: (w * 24) / first.size, aspectRatio: `${w} / ${h}` }} /> : null
}
