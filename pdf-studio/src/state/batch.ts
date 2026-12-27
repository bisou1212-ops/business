import { type BatchSettings, effective, isPicture, marksOf, stemOf } from '../core/batch'
import { type Bookmark, tidy } from '../core/bookmarks'
import { pictureNames } from '../core/pagePictures'
import { applyMarks, stamp } from '../core/marks'
import { OfficeError } from '../core/office'
import { encrypt } from '../core/qpdf'
import { type Page, totalRot, uid } from '../core/types'
import { applyWatermark } from '../core/watermark'
import { convert } from '../services/convert'
import { loadFonts } from '../services/fonts'
import { lacksText, recognizePages } from '../services/ocr'
import { isOffice, officeFileToPdf } from '../services/office'
import { scanMarks } from '../services/oldMarks'
import { drawPictures } from '../services/pagePictures'
import { forgetSource } from '../services/pageDoc'
import * as pdfjs from '../services/pdfjs'
import { openOutput, type Waiting } from '../services/platform'
import { shrink } from '../services/shrink'
import { build, imagePage, isPdf, message, officeSettings, openSource } from './actions'
import { tr } from './i18n'
import { assets, sources } from './store'

export interface BatchRow {
  state: 'waiting' | 'working' | 'done' | 'failed' | 'stopped'
  /** What is being done, why it failed, or what to look at. */
  note: string
  /** Name of the file that was made, or how many there are. */
  made?: string
  before?: number
  after?: number
}

class Stopped extends Error {}
/** A reason in words for the user. */
class Refused extends Error {}

/**
 * Works through the files one after the other. A file that fails does not hold up the others; only
 * merging needs all of them. Answers with the number of files made.
 */
export async function runBatch(files: Waiting[], settings: BatchSettings, folder: string, signal: AbortSignal, report: (i: number, row: Partial<BatchRow>) => void): Promise<number> {
  const s = effective(settings)
  const merge = s.output === 'merge'
  const zip = `${tr('batchZip')}.zip`
  const out = openOutput(folder, zip)
  const put = (name: string, bytes: Uint8Array) => out.put(name, bytes).catch((e) => { throw new Refused(tr('saveFailed', message(e))) })
  const fonts = await loadFonts()
  let made = 0
  let number = 1
  const all: Page[] = []
  const marks: Bookmark[] = []
  /** Merged from a protected file, the result stays protected. */
  let protectedBy: string | null = null

  const check = () => {
    if (signal.aborted) throw new Stopped()
  }
  /** Only what this run brought in is cleared away again. */
  const [ownSources, ownAssets] = [new Set(sources.keys()), new Set(assets.keys())]
  const clear = () => {
    for (const [id, x] of sources) {
      if (ownSources.has(id)) continue
      void x.pdf.loadingTask.destroy()
      sources.delete(id)
      forgetSource(id)
    }
    for (const [id, a] of assets) {
      if (ownAssets.has(id)) continue
      URL.revokeObjectURL(a.url)
      assets.delete(id)
    }
  }

  const steps = (i: number, notes: string[]) => {
    const say = (what: string, percent?: number) => void (!signal.aborted && report(i, { note: percent === undefined ? what : `${what} ${percent}%` }))

    async function load(file: Waiting): Promise<{ pages: Page[]; bookmarks: Bookmark[]; password: string | null; before: number }> {
      say(tr('batchReading'))
      let f = await file.read()
      const before = f.bytes.length
      if (isOffice(f)) {
        const r = await officeFileToPdf(f, officeSettings, signal, (n) => say(tr('batchToPdf'), n ?? undefined)).catch((e) => {
          const why = e instanceof OfficeError ? e.reason : null
          throw why ? new Refused(tr(why === 'unavailable' ? 'batch_broken' : `batch_${why}`)) : e
        })
        if (!r) throw new Stopped()
        if (r.lost.length) notes.push(tr('batchLost', r.lost.map((l) => tr(`lost_${l}`)).join(', ')))
        f = { name: `${stemOf(f.name)}.pdf`, path: null, bytes: r.pdf }
      }
      if (!isPdf(f)) return { pages: [await imagePage(f)], bookmarks: [], password: null, before }
      const open = (pw?: string) => openSource(f, pw)
      let r
      try {
        r = await open()
      } catch (e) {
        if (!pdfjs.isPasswordError(e)) throw e
        if (!s.open) throw new Refused(tr('batchNeedsPassword'))
        r = await open(s.open).catch((x) => { throw pdfjs.isPasswordError(x) ? new Refused(tr('batchWrongPassword')) : x })
      }
      // With the password for permissions a restricted file may be changed.
      if (r.locked && s.open) r = await open(s.open).catch(() => r!)
      if (r.locked) throw new Refused(tr('batchLocked'))
      if (r.signed && !s.signed && (s.output === 'pdf' || merge)) throw new Refused(tr('batchSigned'))
      return { pages: r.pages, bookmarks: r.bookmarks, password: r.password, before }
    }

    async function read(pages: Page[]): Promise<Page[]> {
      if (!s.ocr) return pages
      const lacking: Page[] = []
      for (const p of pages) {
        check()
        if (await lacksText(p).catch(() => false)) lacking.push(p)
      }
      if (!lacking.length) return pages
      const show = (n: number) => say(`${tr('ocrBusy')} ${n}/${lacking.length}`)
      show(0)
      const run = await recognizePages(lacking, s.ocr, signal, show)
      check()
      if (run.failed.length) notes.push(tr('ocrFailed', run.failed.map((id) => pages.findIndex((p) => p.id === id) + 1).join(', ')))
      return pages.map((p) => (run.done.has(p.id) ? { ...p, ocr: run.done.get(p.id)!, objects: p.objects.map((o) => (o.type === 'image' ? { ...o, read: true } : o)) } : p))
    }

    async function dress(pages: Page[], name: string): Promise<Page[]> {
      let next = pages
      if (s.mark) {
        say(tr('batchMarking'))
        const old = s.mark.replace ? (await scanMarks(pages, () => {}, signal)).old : []
        check()
        next = applyMarks(next, marksOf(s.mark, name, number), () => true, (k) => old[k]?.numbers ?? [])
        if (s.mark.running) number += pages.length
      }
      return s.watermark ? applyWatermark(next, s.watermark, () => true) : next
    }

    /** The finished file, checked by opening it again. */
    async function finish(pages: Page[], password: string | null, bookmarks?: Bookmark[]): Promise<Uint8Array> {
      say(tr('batchWriting'))
      let bytes = await build(stamp(pages, fonts.chain), 'document', bookmarks, false, true)
      check()
      if (s.shrink) {
        const r = await shrink(bytes, s.shrink, signal, (n) => say(tr('shrinking'), n))
        if (!r) throw new Stopped()
        if (r.bytes.length < bytes.length) bytes = r.bytes
      }
      if (password) bytes = await encrypt(bytes, password)
      say(tr('verifying'))
      await pdfjs.verify(bytes, pages, password ?? undefined).catch((e) => { console.warn(e); throw new Refused(tr('batchUnsound')) })
      check()
      return bytes
    }
    return { say, load, read, dress, finish }
  }

  /** Runs one file's work and reports how it went; false when it failed or was stopped. */
  async function guarded(i: number, work: (notes: string[]) => Promise<Partial<BatchRow>>): Promise<boolean> {
    const notes: string[] = []
    try {
      check()
      report(i, { state: 'working', note: '' })
      const row = await work(notes)
      report(i, { state: 'done', note: notes.join(' '), ...row })
      return true
    } catch (e) {
      if (e instanceof Stopped || signal.aborted) report(i, { state: 'stopped', note: '' })
      else {
        console.warn(e)
        report(i, { state: 'failed', note: e instanceof Refused ? e.message : tr('batchFailed') })
      }
      return false
    }
  }

  let whole = true
  try {
    for (const [i, file] of files.entries()) {
      const ok = await guarded(i, async (notes) => {
        const { say, load, read, dress, finish } = steps(i, notes)
        const { pages: raw, bookmarks, password, before } = await load(file)
        check()
        const pages = await read(raw)
        if (merge) {
          if (password) protectedBy ??= password
          all.push(...pages)
          // One bookmark for each file, with its own below it.
          marks.push({ id: uid(), title: stemOf(file.name), depth: 0, page: pages[0].id, x: null, y: null }, ...bookmarks.map((b) => ({ ...b, depth: b.depth + 1 })))
          return { before }
        }
        const stem = stemOf(file.name)
        const done = await dress(pages, stem)
        if (s.output === 'pdf') {
          const bytes = await finish(done, s.password ?? password)
          const name = await put(`${stem}${s.suffix}.pdf`, bytes)
          made++
          return { made: name, before, after: bytes.length }
        }
        if (isPicture(s.output)) {
          const kind = s.output
          const pdf = await pdfjs.openPdf(await build(stamp(done, fonts.chain), 'extract'))
          try {
            const names = done.length === 1 ? [`${stem}${s.suffix}.${kind}`] : pictureNames(`${stem}${s.suffix}`, done.map((_, k) => k + 1), kind)
            const written: string[] = []
            let after = 0
            const low = await drawPictures(
              done.map((p, index) => ({ pdf, index, rotation: totalRot(p) })), { kind, dpi: s.dpi, quality: 0.95, joined: false }, signal,
              (n) => say(`${tr('drawingPictures')} ${n + 1}/${done.length}`),
              async (bytes, _g, _n, [k]) => {
                written.push(await put(names[k], bytes))
                made++
                after += bytes.length
              },
            )
            if (!low) throw new Stopped()
            if (low.length) notes.push(tr('picturesLowered', low.map((n) => n + 1).slice(0, 8).join(', ') + (low.length > 8 ? '…' : '')))
            return { made: written.length === 1 ? written[0] : tr('batchPictures', written.length), before, after }
          } finally {
            void pdf.loadingTask.destroy()
          }
        }
        const kind = s.output as Exclude<typeof s.output, 'pdf' | 'merge' | 'png' | 'jpg'>
        const r = await convert(await build(stamp(done, fonts.chain), 'extract'), { kind, joined: false }, (n) => tr('sheetName', n + 1), signal, (n) => say(tr('converting'), n))
        if (!r) throw new Stopped()
        if (r.scans.length) notes.push(tr(kind === 'xlsx' ? 'batchScansSkipped' : 'batchScans', r.scans.map((n) => n + 1).slice(0, 8).join(', ') + (r.scans.length > 8 ? '…' : '')))
        else if (kind === 'xlsx' && !r.tables) notes.push(tr('convertNoTables'))
        const name = await put(`${stem}${s.suffix}.${kind}`, r.bytes)
        made++
        return { made: name, before, after: r.bytes.length }
      })
      whole &&= ok
      if (!merge) clear()
      if (signal.aborted) {
        for (let k = i + 1; k < files.length; k++) report(k, { state: 'stopped', note: '' })
        break
      }
    }
    // A merged file that silently lacks a part would be worse than none.
    if (merge && whole && all.length) {
      await guarded(files.length, async (notes) => {
        const { dress, finish } = steps(files.length, notes)
        const bytes = await finish(await dress(all, s.merged), s.password ?? protectedBy, s.outline ? tidy(marks) : [])
        const name = await put(`${s.merged}.pdf`, bytes)
        made++
        return { made: name, after: bytes.length }
      })
    }
    if (made) out.finish(files.length === 1 || merge)
    return made
  } finally {
    clear()
  }
}
