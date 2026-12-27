import { type Bookmark, endOf, insertByPage, placeAt, remove, shownAt, step, within } from '../core/bookmarks'
import { goesOn, type HeadLine, type SplitPart, type Start, startsOf } from '../core/chapters'
import { headingsOf, readBookmarks } from '../services/bookmarks'
import { viewPlace } from '../services/viewPlace'
import { applyMarks, inheritMarks, stamp } from '../core/marks'
import { reflow } from '../core/reflow'
import type { OfficeKind, OfficeResult } from '../core/convert'
import { type Box, frameToView, rotatedSize, transformBox } from '../core/geometry'
import type { Bounds } from '../core/pageText'
import { PDFDocument } from 'pdf-lib'
import type { Ocr, OcrLang } from '../core/ocr'
import { mayHaveKept, takeOff } from '../core/keep'
import { mayHaveHidden, readHidden } from '../core/ocrWrite'
import { decrypt, encrypt, isOwnerPassword, setQpdfWasm } from '../core/qpdf'
import { impose, type PrintLayout } from '../core/paper'
import { moveItems } from '../core/ranges'
import type { ShrinkLevel, ShrinkResult } from '../core/shrink'
import { findInItems, type TextItem } from '../core/search'
import { type Asset, type FieldValue, isRedact, type Obj, type Page, type Rot, totalRot, uid } from '../core/types'
import { buildPdf } from '../core/writer'
import { cropFile } from '../core/pageTree'
import { shownBox, shownSize, trimPage, type Margins } from '../core/trim'
import { measurePages } from '../services/measure'
import qpdfUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'
import { currentFonts, loadFonts } from '../services/fonts'
import { applyWatermark, type Watermark } from '../core/watermark'
import { compareFiles, type Compared } from '../services/compare'
import { report } from '../services/compareReport'
import { convert } from '../services/convert'
import { OfficeError } from '../core/office'
import { isOffice, officeFileToPdf, type OfficeSettings } from '../services/office'
import { recognizePages } from '../services/ocr'
import { hasForm, pageFields, readForm } from '../services/forms'
import { importImage } from '../services/images'
import { forgetSource, pageView, textNow } from '../services/pageDoc'
import * as pdfjs from '../services/pdfjs'
import { redactFile, searchPages } from '../services/redact'
import { shrink } from '../services/shrink'
import { printPages } from '../services/print'
import { drawPictures } from '../services/pagePictures'
import { pictureNames, type PictureSettings } from '../core/pagePictures'
import type { Backup, Blob_ } from '../services/backupStore'
import { isDesktop, openOutput, type Picked, pickFiles, pickFolder, pickTarget, readPath, writeTarget } from '../services/platform'
import { type Key, tr } from './i18n'
import { activeDoc, ask, assets, type Doc, edit, editBookmarks, get, goTo, isDirty, keepRecent, patchDoc, set, sources, toast } from './store'

setQpdfWasm(qpdfUrl)

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 160)
const stem = (name: string) => name.replace(/\.pdf$/i, '')

async function busy<T>(key: Key, work: () => Promise<T>): Promise<T> {
  set({ busy: tr(key) })
  try {
    return await work()
  } finally {
    set({ busy: null, cancel: null })
  }
}

// ---------------------------------------------------------------- loading

interface Loaded {
  pages: Page[]
  bookmarks: Bookmark[]
  password: string | null
  locked: boolean
  canCopy: boolean
  canPrint: boolean
  signed: boolean
  form: 'fields' | 'xfa' | null
}

/** What to do with things that were added here before the file was saved: see `takeOff`. */
type Added = 'all' | 'objects' | 'leave'

/** Opens one PDF as a source, asking for its password if needed. null = the user cancelled. */
async function loadSource(file: Picked, added: Added = 'objects'): Promise<Loaded | null> {
  let password: string | undefined
  for (;;) {
    try {
      return await busy('loading', () => openSource(file, password, added))
    } catch (e) {
      if (!pdfjs.isPasswordError(e)) throw e
      const answer = await ask<string>({ kind: 'password', file: file.name, wrong: password !== undefined })
      if (answer === null) return null
      password = answer
    }
  }
}

/** Opens one PDF as a source; fails with PDF.js's password error when that is missing or wrong. */
export async function openSource(file: Picked, password?: string, added: Added = 'leave'): Promise<Loaded> {
  let pdf = await pdfjs.openPdf(file.bytes, password)
  try {
    const info = await pdfjs.describe(pdf)
    // Printing and copying count too: a saved copy would no longer carry those restrictions.
    const locked = info.encrypted && !(info.canEdit && info.canPrint && info.canCopy) && !(password && (await isOwnerPassword(file.bytes, password)))
    let bytes = info.encrypted && !locked ? await decrypt(file.bytes, password) : file.bytes
    const id = uid()
    // A signature stands for the file as it is.
    const own = locked || info.signed || added === 'leave' || !mayHaveKept(bytes) ? null : await takeOff(bytes, added, keepAsset).catch((e) => (console.warn(e), null))
    if (own) {
      const next = await pdfjs.openPdf(own.bytes)
      // Headers and watermarks are measured with the fonts they are drawn in.
      if ([...own.pages.values()].some((p) => p.marks || p.watermark || p.objects.some((o) => o.type === 'text'))) await loadFonts()
      void pdf.loadingTask.destroy()
      ;[pdf, bytes] = [next, own.bytes]
    }
    let pages = await pdfjs.readPages(pdf, id)
    const read = locked ? new Map<number, Ocr>() : await recognizedBefore(bytes)
    if (own) pages = pages.map((p) => ({ ...p, ...own.pages.get(p.index) }))
    pages = pages.map((p) => (read.has(p.index) ? { ...p, ocr: read.get(p.index) } : p))
    const form = await readForm(pdf).catch((e) => (console.warn(e), undefined))
    const bookmarks = await readBookmarks(pdf, pages, id).catch((e) => (console.warn(e), []))
    sources.set(id, { bytes, pdf, hidden: new Set(read.keys()), form, bookmarks, secret: info.encrypted })
    return { pages, bookmarks, password: password ?? null, locked, canCopy: info.canCopy || !locked, canPrint: info.canPrint || !locked, signed: info.signed, form: form ? 'fields' : info.xfa ? 'xfa' : null }
  } catch (e) {
    void pdf.loadingTask.destroy()
    throw e
  }
}

/** Text recognised here and saved with the file can be corrected further. By page, from 0. */
async function recognizedBefore(bytes: Uint8Array): Promise<Map<number, Ocr>> {
  const out = new Map<number, Ocr>()
  if (!mayHaveHidden(bytes)) return out
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    doc.getPages().forEach((p, i) => {
      const ocr = readHidden(p.node)
      if (ocr) out.set(i, ocr)
    })
  } catch (e) {
    // It then stays what it is to any other program: text on the page.
    console.warn(e)
  }
  return out
}

export const isPdf = (f: Picked) => /\.pdf$/i.test(f.name) || String.fromCharCode(...f.bytes.subarray(0, 5)) === '%PDF-'

async function addAsset(file: Picked) {
  const asset = await importImage(file.bytes)
  return { id: keepAsset(asset), asset }
}
function keepAsset({ bytes, mime, width, height }: Asset, id = uid()): string {
  const asset = { bytes, mime, width, height }
  assets.set(id, { ...asset, url: URL.createObjectURL(new Blob([asset.bytes as Uint8Array<ArrayBuffer>], { type: asset.mime })) })
  return id
}

// ---------------------------------------------------------------- Office files

/** Fonts already said to be missing. */
const missed = new Set<string>()
export let officeSettings: OfficeSettings = { fitWidth: true, installed: true }

/** Turns a Word, Excel or PowerPoint file into a PDF; null when that failed or was stopped. */
async function fromOffice(file: Picked): Promise<Picked | null> {
  const abort = new AbortController()
  try {
    const r = await busy('fromOfficeBusy', () => {
      set({ cancel: () => abort.abort() })
      const title = `${file.name} ${tr('fromOfficeBusy')}`
      return officeFileToPdf(file, officeSettings, abort.signal, (n) => !abort.signal.aborted && set({ busy: n === null ? title : `${title} ${n}%` }))
    })
    if (!r) return null
    if (r.lost.length) toast(tr('officeLost', file.name, r.lost.map((l) => tr(`lost_${l}`)).join(', ')))
    const fresh = r.replaced.filter((f) => !missed.has(f))
    fresh.forEach((f) => missed.add(f))
    if (fresh.length) toast(tr('officeFonts', fresh.slice(0, 3).join(', ') + (fresh.length > 3 ? '…' : '')))
    return { name: `${file.name.replace(/\.[^.]+$/, '')}.pdf`, path: null, bytes: r.pdf }
  } catch (e) {
    console.warn(e)
    const why = e instanceof OfficeError ? e.reason : null
    toast(why === 'legacy' ? tr('officeLegacy', file.name) : why === 'password' ? tr('officePassword', file.name) : why === 'empty' ? tr('officeEmpty', file.name) : tr('officeFailed', file.name), 'error')
    return null
  }
}
/** Asks how, then for the files; each becomes a new document. */
export async function officeDialog() {
  if (get().busy || get().dialog) return
  const answer = await ask<OfficeSettings>({ kind: 'fromOffice', settings: officeSettings })
  if (!answer) return
  officeSettings = answer
  await openFiles(await pickFiles(['office'], true))
}

const blankPage = (width = 595.28, height = 841.89): Page => ({
  id: uid(), src: null, index: 0, width, height, baseRotate: 0, rotate: 0, objects: [],
})

/** A picture as a page of its own: A4-sized on the long side, or smaller if the picture is. */
export async function imagePage(file: Picked): Promise<Page> {
  const { id, asset } = await addAsset(file)
  const k = Math.min(0.75, 841.89 / Math.max(asset.width, asset.height))
  const [w, h] = [asset.width * k, asset.height * k]
  return { ...blankPage(w, h), objects: [{ id: uid(), type: 'image', asset: id, frame: 0, x: 0, y: 0, w, h, opacity: 1 }] }
}

/** Brings back a document from its backup. */
export async function restoreDoc(b: Backup, read: (id: string) => Promise<Blob_ | undefined>) {
  const opened: string[] = []
  try {
    for (const id of b.sources) {
      if (sources.has(id)) continue
      const s = await read(id)
      if (!s) throw new Error('part of the backup is missing')
      const pdf = await pdfjs.openPdf(s.bytes)
      const { hidden, bookmarks } = s as { hidden?: Set<number>; bookmarks?: Bookmark[] }
      sources.set(id, { bytes: s.bytes, pdf, hidden, bookmarks, form: await readForm(pdf).catch(() => undefined) })
      opened.push(id)
    }
    for (const id of b.assets) {
      if (assets.has(id)) continue
      const a = await read(id)
      if (!a || !('mime' in a)) throw new Error('part of the backup is missing')
      keepAsset(a, id)
    }
    if (b.pages.some((p) => p.marks || p.watermark || p.objects.some((o) => o.type === 'text'))) await loadFonts()
  } catch (e) {
    for (const id of opened) {
      void sources.get(id)!.pdf.loadingTask.destroy()
      sources.delete(id)
    }
    throw e
  }
  addDoc(b.name, b.pages, { saved: null, bookmarks: b.bookmarks, path: b.path, target: b.target, signed: b.signed, current: Math.min(b.current, b.pages.length - 1) })
}

/** The list of recently used files, newest first. */
const RECENT = 12
function noteRecent(path: string | null | undefined) {
  if (!path || !isDesktop) return
  keepRecent([path, ...get().recent.filter((p) => p.toLowerCase() !== path.toLowerCase())].slice(0, RECENT))
}
export async function openRecent(path: string) {
  let file: Picked
  try {
    file = await readPath(path)
  } catch (e) {
    console.warn(e)
    keepRecent(get().recent.filter((p) => p !== path))
    return toast(tr('recentGone', path), 'error')
  }
  await openFiles([file])
}
export async function showRecent() {
  const path = await ask<string>({ kind: 'recent' })
  if (path) await openRecent(path)
}

function addDoc(name: string, pages: Page[], extra: Partial<Omit<Doc, 'saved'>> & { saved?: null } = {}) {
  const bookmarks = extra.bookmarks ?? []
  const doc: Doc = {
    id: uid(), name, path: null, target: null, pages, bookmarks, past: [], future: [], saved: { pages, bookmarks }, password: null, savedPassword: null,
    locked: false, canCopy: true, canPrint: true, signed: false, selection: [], current: 0, object: null, bookmark: null, folded: {}, ...extra,
  }
  set((s) => ({ docs: [...s.docs, doc], active: doc.id, tool: 'select', placing: null, editing: null, textEdit: null, picture: null, search: { ...s.search, hits: [], at: 0 } }))
}

export async function openFiles(files: Picked[]) {
  for (const f of files) {
    try {
      if (isOffice(f)) {
        const made = await fromOffice(f)
        const r = made && (await loadSource(made))
        if (r) addDoc(made.name, r.pages, { saved: null, bookmarks: r.bookmarks })
        continue
      }
      if (!isPdf(f)) {
        addDoc(`${f.name.replace(/\.[^.]+$/, '')}.pdf`, [await imagePage(f)], { saved: null })
        continue
      }
      const r = await loadSource(f, 'all')
      if (!r) continue
      const { pages, password, form, ...flags } = r
      addDoc(f.name, pages, { ...flags, path: f.path, password, savedPassword: password })
      noteRecent(f.path)
      if (r.locked) toast(tr('lockedOpen'))
      else if (form) toast(tr(form === 'xfa' ? 'xfaForm' : 'formFound'))
    } catch (e) {
      console.warn(e)
      toast(tr('openFailed', f.name), 'error')
    }
  }
}
export const openDialog = async () => openFiles(await pickFiles(['pdf', 'image', 'office'], true))
export const newDocument = () => addDoc(`${tr('untitled')}.pdf`, [blankPage()], { saved: null })

/**
 * Fills in a field. It has the same value wherever the file repeats it; a page duplicated here is
 * a form of its own.
 */
export function setField(pageId: string, name: string, value: FieldValue, typing = false) {
  edit((pages) => {
    const page = pages.find((p) => p.id === pageId)
    if (!page) return pages
    const carried = page.flow?.carry?.page.src
    const src = page.src && (sources.get(page.src)?.form?.fields.has(name) || !carried) ? page.src : carried
    const at = src ? sources.get(src)?.form?.fields.get(name) : undefined
    const first = new Set<string>()
    const copies = new Set<string>()
    for (const p of pages) {
      const key = `${p.src}/${p.index}`
      if (first.has(key)) copies.add(p.id)
      first.add(key)
    }
    const fill = (p: Page): Page => ({ ...p, form: { ...p.form, [name]: value } })
    const giver = src === page.src ? page.id : page.flow!.carry!.from
    const own = copies.has(giver)
    const wanted = (id: string, p: Page) => p.src === src && (own ? id === giver : !copies.has(id)) && (id === giver || !at?.length || at.includes(p.index))
    return pages.map((p) => {
      const next = wanted(p.id, p) ? fill(p) : p
      const carry = p.flow?.carry
      return carry && wanted(carry.from, carry.page) ? { ...next, flow: { ...p.flow, carry: { ...carry, page: fill(carry.page) } } } : next
    })
  }, typing ? `field:${pageId}:${name}` : undefined)
}

export async function unlock() {
  const d = activeDoc()
  const src = d?.locked ? sources.get(d.pages[0].src!) : null
  if (!d || !src) return
  for (let wrong = false; ; wrong = true) {
    const pw = await ask<string>({ kind: 'password', file: d.name, wrong, owner: true })
    if (pw === null) return
    if (!(await isOwnerPassword(src.bytes, pw))) continue
    src.bytes = await decrypt(src.bytes, pw)
    // A file that opened without a password stays that way; otherwise keep protecting it.
    const read = await recognizedBefore(src.bytes)
    src.hidden = new Set(read.keys())
    const id = d.pages[0].src
    patchDoc(d.id, (now) => {
      const pages = read.size ? now.pages.map((p) => (p.src === id && read.has(p.index) ? { ...p, ocr: read.get(p.index) } : p)) : now.pages
      return { locked: false, canCopy: true, canPrint: true, pages, saved: now.saved?.pages === now.pages ? { ...now.saved, pages } : now.saved }
    })
    toast(tr('unlocked'))
    return
  }
}

/** Frees files and pictures no open document (or its undo history) uses any more. */
/** Files and pictures that pages are made of. */
export function usedBy(all: { pages: Page[] }[]) {
  const src = new Set<string>()
  const pic = new Set<string>()
  for (const { pages } of all)
      for (const p of pages) {
        if (p.src) src.add(p.src)
        if (p.flow?.carry?.page.src) src.add(p.flow.carry.page.src)
        for (const o of p.objects) if (o.type === 'image') pic.add(o.asset)
        for (const e of [...(p.pictures ?? []), ...(p.flow?.carry?.page.pictures ?? [])]) if (e.asset) pic.add(e.asset)
        if (p.watermark?.image) pic.add(p.watermark.image.asset)
      }
  return { src, pic }
}
export function releaseUnused() {
  const { src, pic } = usedBy(get().docs.flatMap((d) => [d, ...d.past, ...d.future]))
  for (const [id, s] of sources) {
    if (src.has(id)) continue
    void s.pdf.loadingTask.destroy()
    sources.delete(id)
    forgetSource(id)
  }
  for (const [id, a] of assets) {
    if (pic.has(id)) continue
    URL.revokeObjectURL(a.url)
    assets.delete(id)
  }
}

export async function closeDoc(id: string) {
  const d = get().docs.find((x) => x.id === id)
  if (!d) return true
  if (isDirty(d)) {
    set({ active: id })
    const answer = await ask<'ok' | 'alt'>({ kind: 'confirm', title: tr('unsavedTitle'), body: tr('unsavedBody', d.name), ok: tr('save'), alt: tr('discard') })
    if (answer === null || (answer === 'ok' && !(await save()))) return false
  }
  set((s) => {
    const i = s.docs.findIndex((x) => x.id === id)
    const docs = s.docs.filter((x) => x.id !== id)
    return { docs, active: s.active === id ? (docs[Math.min(i, docs.length - 1)]?.id ?? null) : s.active, placing: null, editing: null, textEdit: null, search: { ...s.search, hits: [], at: 0 } }
  })
  releaseUnused()
  return true
}
export async function closeAll() {
  for (const d of [...get().docs]) if (!(await closeDoc(d.id))) return false
  return true
}

// ---------------------------------------------------------------- saving

export const build = (pages: Page[], mode: 'document' | 'extract' = 'document', bookmarks?: Bookmark[], whole = false, editable = false) =>
  buildPdf({ whole, editable, pages, mode, bookmarks, source: (id) => sources.get(id)!.bytes, asset: (id) => assets.get(id)!, fonts: loadFonts })

/** The bookmarks as they are to be written; undefined when the file keeps its own just as they are. */
function outlineOf(d: Doc): Bookmark[] | undefined {
  const base = d.pages.find((p) => p.src)?.src
  if (base && sources.get(base)?.bookmarks === d.bookmarks) return undefined
  return d.bookmarks.map((b) => (d.folded[b.id] === undefined ? b : { ...b, closed: d.folded[b.id] }))
}
const outlineFor = (d: Doc, pages: Page[]) => {
  const ids = new Set(pages.map((p) => p.id))
  return within(d.bookmarks, (id) => ids.has(id))
}

/** Pages as they are written, with their headers, footers and numbers as the whole document has them. */
async function written(d: Doc): Promise<Page[]> {
  if (!d.pages.some((p) => p.marks)) return d.pages
  return stamp(d.pages, (await loadFonts()).chain)
}

/** Builds, protects and re-reads the file. Nothing is written until this succeeds. */
async function produce(pages: Page[], password: string | null, mode: 'document' | 'extract', bookmarks?: Bookmark[]) {
  let bytes = await build(pages, mode, bookmarks, false, true)
  if (password) bytes = await encrypt(bytes, password)
  set({ busy: tr('verifying') })
  try {
    await pdfjs.verify(bytes, pages, password ?? undefined)
  } catch (e) {
    throw new VerifyError(message(e))
  }
  return bytes
}
class VerifyError extends Error {}

const reportSaveError = (e: unknown) => {
  console.warn(e)
  toast(tr(e instanceof VerifyError ? 'verifyFailed' : 'saveFailed', message(e)), 'error')
}

const confirmSigned = async (d: Doc) =>
  !d.signed || (await ask({ kind: 'confirm', title: tr('signedTitle'), body: tr('signedBody'), ok: tr('continueSave') })) !== null

/** Saves to the file chosen earlier in this session, or asks. The opened original is never the default. */
export async function save(as = false): Promise<boolean> {
  const d = activeDoc()
  if (!d || d.locked || get().busy) return false
  if (!as && !isDirty(d) && d.target) return true
  if (!(await confirmSigned(d))) return false
  let target = as ? null : d.target
  if (!target) {
    const suggested = d.target?.name ?? (d.saved ? `${stem(d.name)}${tr('editedSuffix')}.pdf` : d.name)
    try {
      target = await pickTarget(suggested, d.target?.kind === 'path' ? d.target.path : d.path)
    } catch (e) {
      reportSaveError(e)
      return false
    }
    if (!target) return false
    if (target.kind === 'path' && target.path === d.path) {
      const yes = await ask({ kind: 'confirm', title: tr('overwriteTitle'), body: tr('overwriteBody', target.name), ok: tr('overwrite'), danger: true })
      if (yes === null) return false
    }
  }
  const to = target
  try {
    await busy('saving', async () => writeTarget(to, await produce(await written(d), d.password, 'document', outlineOf(d))))
  } catch (e) {
    reportSaveError(e)
    return false
  }
  // Compared by identity, so edits made meanwhile still count as unsaved.
  patchDoc(d.id, { target: to, name: to.name, saved: { pages: d.pages, bookmarks: d.bookmarks }, savedPassword: d.password })
  if (to.kind === 'path') noteRecent(to.path)
  toast(tr('saved', to.name))
  const waiting = d.pages.reduce((n, p) => n + p.objects.filter(isRedact).length, 0)
  if (waiting) toast(tr('redactPending', waiting))
  return true
}

export async function protect() {
  const d = activeDoc()
  if (!d || d.locked) return
  const answer = await ask<{ password: string | null }>({ kind: 'protect', current: !!d.password })
  if (!answer) return
  patchDoc(d.id, { password: answer.password })
  toast(tr(answer.password ? 'passwordSet' : 'passwordRemoved'))
}

export async function extract() {
  const d = activeDoc()
  if (!d || d.locked) return
  const ids = new Set(selectedPages(d).map((p) => p.id))
  try {
    const target = await pickTarget(`${stem(d.name)}${tr('extractSuffix')}.pdf`, d.path)
    if (!target) return
    if (target.kind === 'path' && target.path === d.path) {
      const yes = await ask({ kind: 'confirm', title: tr('overwriteTitle'), body: tr('overwriteBody', target.name), ok: tr('overwrite'), danger: true })
      if (yes === null) return
    }
    await busy('saving', async () => {
      const pages = (await written(d)).filter((p) => ids.has(p.id))
      await writeTarget(target, await produce(pages, d.password, 'extract', outlineFor(d, pages)))
    })
    toast(tr('saved', target.name))
  } catch (e) {
    reportSaveError(e)
  }
}

/** Looks for personal data and words, and marks where they are. */
export async function findToRedact() {
  const d = activeDoc()
  if (!d || d.locked || get().busy) return
  const { kinds, words } = get().redact
  const list = words.split(/[,\n]/).map((w) => w.trim()).filter(Boolean)
  if (!kinds.length && !list.length) return
  const abort = new AbortController()
  const note = (text: string) => set((s) => ({ redact: { ...s.redact, note: text } }))
  note('')
  try {
    const r = await busy('redactSearching', async () => {
      set({ cancel: () => abort.abort() })
      return searchPages(await build(await written(d), 'document', undefined, true), kinds, list, abort.signal, (n) => !abort.signal.aborted && set({ busy: `${tr('redactSearching')} ${n}%` }))
    })
    if (!r) return
    let fresh = 0
    const pages = d.pages.map((p, i) => {
      const had = p.objects.filter(isRedact).map((o) => transformBox(frameToView(o.frame, 0, p.width, p.height), o))
      const add = r.found.filter((f) => f.page === i).flatMap((f) => f.boxes.flatMap(([x1, y1, x2, y2]): Obj[] => {
        if (had.some((b) => x1 > b.x - 1.5 && y1 > b.y - 1.5 && x2 < b.x + b.w + 1.5 && y2 < b.y + b.h + 1.5)) return []
        return [{ id: uid(), type: 'redact', frame: 0, opacity: 1, x: x1, y: y1, w: x2 - x1, h: y2 - y1, text: f.text }]
      }))
      fresh += add.length
      return add.length ? { ...p, objects: [...p.objects, ...add] } : p
    })
    // Not onto a document that has changed since.
    if (activeDoc()?.pages !== d.pages) return
    if (fresh) edit(() => pages)
    note([fresh ? tr('redactFound', fresh) : tr('redactNone'), r.scans ? tr('redactScans', r.scans) : ''].filter(Boolean).join(' '))
  } catch (e) {
    console.warn(e)
    toast(tr('failed', message(e)), 'error')
  }
}

/** Makes a copy without anything that was under the marks. The open document stays as it is. */
export async function redact() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  const marks = d.pages.flatMap((p, page) => {
    const boxes = p.objects.filter(isRedact).map((o): Bounds => {
      const b = transformBox(frameToView(o.frame, 0, p.width, p.height), o)
      return [Math.max(0, b.x), Math.max(0, b.y), Math.min(p.width, b.x + b.w), Math.min(p.height, b.y + b.h)]
    }).filter((b) => b[2] > b[0] && b[3] > b[1])
    return boxes.length ? [{ page, boxes }] : []
  })
  if (!marks.length || !(await confirmSigned(d))) return
  const words = [...new Set(d.pages.flatMap((p) => p.objects.flatMap((o) => (isRedact(o) && o.text ? [o.text] : []))))]
  const abort = new AbortController()
  try {
    const made = await busy('redacting', async () => {
      set({ cancel: () => abort.abort() })
      const r = await redactFile(await build(await written(d), 'document', outlineOf(d), true), { marks, words, color: get().redact.color }, abort.signal, (n) => !abort.signal.aborted && set({ busy: `${tr('redacting')} ${n}%` }))
      if (!r) return null
      r.result.bytes = await cropFile(r.result.bytes, d.pages.map((p) => p.trim))
      await pdfjs.verify(r.result.bytes, d.pages)
      return abort.signal.aborted ? null : r
    })
    if (!made) return
    if (!(await ask({ kind: 'redacted', result: made.result, pages: marks.map((m) => m.page), left: made.left }))) return
    const { bytes } = made.result
    await saveCopy(d, tr('redactSuffix'), async () => (d.password ? encrypt(bytes, d.password) : bytes))
  } catch (e) {
    console.warn(e)
    toast(tr('redactFailed', message(e)), 'error')
  }
}

/** Never over the opened file without asking. */
async function saveCopy(d: Doc, suffix: string, bytes: () => Promise<Uint8Array>) {
  try {
    const target = await pickTarget(`${stem(d.name)}${suffix}.pdf`, d.path)
    if (!target) return
    if (target.kind === 'path' && (target.path === d.path || (d.target?.kind === 'path' && target.path === d.target.path))) {
      const yes = await ask({ kind: 'confirm', title: tr('overwriteTitle'), body: tr('overwriteBody', target.name), ok: tr('overwrite'), danger: true })
      if (yes === null) return
    }
    await busy('saving', async () => writeTarget(target, await bytes()))
    toast(tr('saved', target.name))
  } catch (e) {
    reportSaveError(e)
  }
}

/** The document as it stands, readable without a password. Only for looking at: a locked one must not be saved this way. */
const plainBytes = async (d: Pick<Doc, 'locked' | 'pages' | 'password'>) =>
  d.locked ? decrypt(sources.get(d.pages[0].src!)!.bytes, d.password ?? undefined) : build(d.pages.some((p) => p.marks) ? await stamp(d.pages, (await loadFonts()).chain) : d.pages)

export async function compareWith() {
  const d = activeDoc()
  if (!d || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  const others = get().docs.filter((x) => x.id !== d.id).map(({ id, name }) => ({ id, name }))
  const answer = await ask<{ other: string | null; newer: boolean }>({ kind: 'compareWith', name: d.name, others })
  if (!answer) return
  let result: Compared | null = null
  try {
    let other: Pick<Doc, 'name' | 'locked' | 'pages' | 'password'> | undefined = get().docs.find((x) => x.id === answer.other)
    if (!other) {
      let [file] = await pickFiles(['pdf', 'image', 'office'], false)
      if (!file) return
      const { name } = file
      if (isOffice(file)) {
        const made = await fromOffice(file)
        if (!made) return
        file = made
      }
      if (isPdf(file)) {
        const r = await loadSource(file)
        if (!r) return
        other = { name, locked: r.locked, pages: r.pages, password: r.password }
      } else other = { name, locked: false, pages: [await imagePage(file)], password: null }
    }
    const pair = answer.newer ? [other, d] as const : [d, other] as const
    const abort = new AbortController()
    result = await busy('comparing', async () => {
      set({ cancel: () => abort.abort() })
      const files: [Uint8Array, Uint8Array] = [await plainBytes(pair[0]), await plainBytes(pair[1])]
      if (abort.signal.aborted) return null
      return compareFiles(files, abort.signal, (n) => set({ busy: `${tr('comparing')} ${n}%` }))
    })
    if (!result) return
    const names: [string, string] = [pair[0].name, pair[1].name]
    // Saving a comparison would make a copy without the protection.
    const canSave = !pair[0].locked && !pair[1].locked
    while ((await ask<'save'>({ kind: 'compared', result, names, canSave })) === 'save') {
      try {
        const target = await pickTarget(`${stem(names[1])}${tr('compareSuffix')}.pdf`, d.path)
        if (!target) continue
        if (target.kind === 'path' && get().docs.some((x) => x.path === target.path)) {
          toast(tr('compareTaken'), 'error')
          continue
        }
        const done = result
        const password = pair[1].password ?? pair[0].password
        await busy('saving', async () => {
          const bytes = await report(done, names, tr)
          await writeTarget(target, password ? await encrypt(bytes, password) : bytes)
        })
        toast(tr('saved', target.name))
      } catch (e) {
        reportSaveError(e)
      }
    }
  } catch (e) {
    console.warn(e)
    toast(tr('compareFailed', message(e)), 'error')
  } finally {
    result?.close()
    releaseUnused()
  }
}
export async function shrinkCopy() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  if (!(await confirmSigned(d))) return
  let before: Uint8Array | null = null
  for (let level: ShrinkLevel = 'normal'; ; ) {
    const answer: ShrinkLevel | null = await ask<ShrinkLevel>({ kind: 'shrink', level })
    if (!answer) return
    level = answer
    const abort = new AbortController()
    let result: ShrinkResult | null
    try {
      result = await busy('shrinking', async () => {
        set({ cancel: () => abort.abort() })
        before ??= await build(await written(d), 'document', outlineOf(d))
        if (abort.signal.aborted) return null
        const r = await shrink(before, level, abort.signal, (n) => set({ busy: `${tr('shrinking')} ${n}%` }))
        if (r) {
          set({ cancel: null, busy: tr('verifying') })
          await pdfjs.verify(r.bytes, d.pages).catch((e) => { throw new VerifyError(message(e)) })
        }
        return r
      })
    } catch (e) {
      console.warn(e)
      toast(tr(e instanceof VerifyError ? 'verifyFailed' : 'shrinkFailed', message(e)), 'error')
      return
    }
    if (!result) return
    const next = await ask<'save' | 'again'>({ kind: 'shrunk', before: before!, result, page: d.current, pages: d.pages.length })
    if (!next) return
    if (next === 'again') continue
    const { bytes } = result
    await saveCopy(d, tr('shrinkSuffix'), async () => (d.password ? encrypt(bytes, d.password) : bytes))
    return
  }
}

/** Where files could start, with whether what comes before ends on the same page. */
async function findStarts(d: Doc, signal: AbortSignal): Promise<Start[]> {
  const order = new Map(d.pages.map((p, i) => [p.id, i]))
  const starts = startsOf(d.bookmarks, (id) => order.get(id) ?? -1, (b) => {
    const p = d.pages[order.get(b.page!)!]
    return Math.max(0, shownAt(b, totalRot(p), p.width, p.height) - shownBox(p).y)
  })
  const read = new Map<number, Promise<HeadLine[]>>()
  const linesOf = (i: number) => {
    let l = read.get(i)
    if (!l) read.set(i, (l = headLines(d.pages[i]).catch((e) => (console.warn(e), []))))
    return l
  }
  for (const s of starts) {
    if (signal.aborted) break
    const at = s.top / shownSize(d.pages[s.page])[1]
    if (at < 0.03) continue
    const near = [-2, -1, 1, 2].map((k) => s.page + k).filter((i) => i >= 0 && i < d.pages.length)
    s.mid = goesOn(at, s.title, await linesOf(s.page), await Promise.all(near.map(linesOf)))
  }
  return starts
}
async function headLines(p: Page): Promise<HeadLine[]> {
  const items = await pageText(p)
  if (!items.length) return []
  const { pdf, index } = await pageView(p)
  const { view } = await pdf.getPage(index + 1)
  const rot = totalRot(p)
  const { y, h } = shownBox(p)
  const rows = new Map<number, HeadLine>()
  for (const i of items) {
    if (!i.str.trim() || !i.transform) continue
    const at = (shownAt({ x: i.transform[4] - view[0], y: view[3] - i.transform[5] }, rot, p.width, p.height) - y) / h
    const key = Math.round(at * 400)
    const row = rows.get(key)
    if (row) row.text += ` ${i.str}`
    else rows.set(key, { at, text: i.str })
  }
  return [...rows.values()]
}

export async function split() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  const abort = new AbortController()
  try {
    let starts: Start[] = []
    if (d.bookmarks.some((b) => b.page !== null)) {
      starts = await busy('splitLooking', () => {
        set({ cancel: () => abort.abort() })
        return findStarts(d, abort.signal)
      })
      if (abort.signal.aborted) return
    }
    const parts = await ask<SplitPart[]>({ kind: 'split', pages: d.pages.length, name: stem(d.name), starts })
    if (!parts) return
    const folder = await pickFolder()
    if (!folder) return
    let made = 0
    await busy('saving', async () => {
      const out = openOutput(folder, `${stem(d.name)}.zip`)
      const pages = await written(d)
      for (const [i, part] of parts.entries()) {
        set({ busy: `${tr('saving')} ${i + 1}/${parts.length}`, cancel: () => abort.abort() })
        const own = part.pages.map((n) => pages[n])
        const marks = part.marks && new Set(part.marks)
        const list = outlineFor({ ...d, bookmarks: marks ? d.bookmarks.filter((b) => (b.page === null ? !b.url : marks.has(b.id))) : d.bookmarks }, own)
        const bytes = await produce(own, d.password, 'extract', list)
        if (abort.signal.aborted) break
        await out.put(`${part.name}.pdf`, bytes)
        made++
        // Lets a click on "Cancel" through.
        await new Promise((r) => setTimeout(r))
        if (abort.signal.aborted) break
      }
      if (!abort.signal.aborted || made === parts.length) out.finish()
    })
    if (made === parts.length) toast(tr('splitDone', made))
    else toast(folder === 'zip' || !made ? tr('splitStopped') : tr('splitStoppedAt', made))
  } catch (e) {
    reportSaveError(e)
  }
}

// ---------------------------------------------------------------- printing

/** Writes the pages as a Word, Excel or PowerPoint file. The document itself stays as it is. */
export async function toOffice(type: OfficeKind) {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  const selected = d.pages.flatMap((p, i) => (d.selection.includes(p.id) ? [i] : []))
  const answer = await ask<{ pages: number[]; joined: boolean }>({ kind: 'convert', type, pages: d.pages.length, current: d.current, selected, watermark: d.pages.some((p) => p.watermark) })
  if (!answer) return
  const abort = new AbortController()
  let result: OfficeResult | null
  try {
    result = await busy('converting', async () => {
      set({ cancel: () => abort.abort() })
      // Office programs have watermarks of their own; here it would only get mixed up with the text.
      const all = applyWatermark(await written(d), null, () => false)
      const file = await build(answer.pages.map((i) => all[i]), 'extract')
      return convert(file, { kind: type, joined: answer.joined }, (i) => tr('sheetName', answer.pages[i] + 1), abort.signal, (n) => set({ busy: `${tr('converting')} ${n}%` }))
    })
  } catch (e) {
    console.warn(e)
    toast(tr('convertFailed', message(e)), 'error')
    return
  }
  if (!result) return
  try {
    const target = await pickTarget(`${stem(d.name)}.${type}`, d.path)
    if (!target) return
    const { bytes, scans } = result
    await busy('saving', async () => writeTarget(target, bytes))
    toast(tr('saved', target.name))
    if (scans.length) toast(tr(type === 'xlsx' ? 'convertScansSkipped' : 'convertScans', scans.map((i) => answer.pages[i] + 1).slice(0, 8).join(', ') + (scans.length > 8 ? '…' : '')))
    else if (type === 'xlsx' && !result.tables) toast(tr('convertNoTables'))
  } catch (e) {
    reportSaveError(e)
  }
}
/** Pages as PNG or JPG files. */
export async function toPictures() {
  const d = activeDoc()
  if (!d || !d.canCopy || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  const selected = d.pages.flatMap((p, i) => (d.selection.includes(p.id) ? [i] : []))
  const answer = await ask<{ pages: number[]; settings: PictureSettings }>({ kind: 'pictures', pages: d.pages.length, current: d.current, selected })
  if (!answer) return
  const { settings: s } = answer
  // In the order of the document, each page once.
  const numbers = [...new Set(answer.pages)].sort((a, b) => a - b)
  const abort = new AbortController()
  let built: pdfjs.PDFDocumentProxy | null = null
  let made = 0
  try {
    const single = numbers.length === 1
    // One picture gets a name of the user's choice, several a folder.
    const target = single ? await pickTarget(pictureNames(stem(d.name), [numbers[0] + 1], s.kind)[0], d.path) : null
    const folder = single ? null : await pickFolder()
    if (!target && !folder) return
    const out = folder ? openOutput(folder, `${stem(d.name)}_${tr('pictureFolder')}.zip`) : null
    const lowered = await busy('drawingPictures', async () => {
      set({ cancel: () => abort.abort() })
      const pages = numbers.map((i) => d.pages[i])
      // What saving would produce. A locked document has no changes and cannot be rebuilt.
      if (!d.locked) {
        const all = await written(d)
        built = await pdfjs.openPdf(await build(numbers.map((i) => all[i]), 'extract'))
      }
      const names = pictureNames(stem(d.name), numbers.map((i) => i + 1), s.kind)
      const low = await drawPictures(
        pages.map((p, i) => ({ pdf: built ?? sources.get(p.src!)!.pdf, index: built ? i : p.index, rotation: totalRot(p) })), s, abort.signal,
        (n) => set({ busy: `${tr('drawingPictures')} ${n + 1}/${pages.length}` }),
        async (bytes, g, groups, group) => {
          if (target) await writeTarget(target, bytes)
          else await out!.put(!s.joined ? names[group[0]] : groups === 1 ? `${stem(d.name)}.${s.kind}` : pictureNames(stem(d.name), Array.from({ length: groups }, (_, k) => k + 1), s.kind)[g], bytes)
          made++
        },
      )
      if (made) out?.finish(true)
      return low
    })
    if (!lowered) toast(made ? tr('picturesStopped', made) : tr('batchState_stopped'))
    else {
      toast(target ? tr('saved', target.name) : tr('picturesDone', made))
      if (lowered.length) toast(tr('picturesLowered', lowered.map((i) => numbers[i] + 1).slice(0, 8).join(', ') + (lowered.length > 8 ? '…' : '')))
    }
  } catch (e) {
    reportSaveError(e)
  } finally {
    void (built as pdfjs.PDFDocumentProxy | null)?.loadingTask.destroy()
  }
}
export async function print() {
  const d = activeDoc()
  if (!d || !d.canPrint || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  const selected = d.pages.flatMap((p, i) => (d.selection.includes(p.id) ? [i] : []))
  const answer = await ask<{ pages: number[]; layout: PrintLayout }>({ kind: 'print', pages: d.pages.length, current: d.current, selected })
  if (!answer) return
  const pages = answer.pages.map((i) => d.pages[i])
  const abort = new AbortController()
  let built: pdfjs.PDFDocumentProxy | null = null
  try {
    await busy('preparingPrint', async () => {
      set({ cancel: () => abort.abort() })
      // Print what saving would produce. A locked document has no changes and cannot be rebuilt.
      if (!d.locked) built = await pdfjs.openPdf(await build(await written(d).then((all) => answer.pages.map((i) => all[i])), 'extract'))
      await printPages(
        pages.map((p, i) => ({ pdf: built ?? sources.get(p.src!)!.pdf, index: built ? i : p.index, rotation: totalRot(p) })),
        impose(pages, answer.layout),
        abort.signal,
        (n) => set({ busy: `${tr('preparingPrint')} ${n + 1}/${pages.length}` }),
      )
    })
  } catch (e) {
    console.warn(e)
    toast(tr('printFailed', message(e)), 'error')
  } finally {
    void (built as pdfjs.PDFDocumentProxy | null)?.loadingTask.destroy()
  }
}

// ---------------------------------------------------------------- pages

/** The selected pages, or the current one when nothing is selected. */
export const selectedPages = (d: Doc) => {
  const picked = d.pages.filter((p) => d.selection.includes(p.id))
  return picked.length ? picked : d.pages.slice(d.current, d.current + 1)
}
const withSelected = (fn: (d: Doc, ids: Set<string>) => void) => () => {
  const d = activeDoc()
  if (d && !d.locked) fn(d, new Set(selectedPages(d).map((p) => p.id)))
}

export const rotate = (by: 90 | 270) =>
  withSelected((_, ids) => edit((pages) => pages.map((p) => (ids.has(p.id) ? { ...p, rotate: ((p.rotate + by) % 360) as Rot } : p))))()

export const deletePages = withSelected((d, ids) => {
  if (ids.size >= d.pages.length) return toast(tr('lastPage'), 'error')
  edit((pages) => pages.filter((p) => !ids.has(p.id)))
})

export const duplicatePages = withSelected((d, ids) => {
  const copies = d.pages.filter((p) => ids.has(p.id)).map((p) => ({ ...p, id: uid(), objects: p.objects.map((o) => ({ ...o, id: uid() })) }))
  insertAfter(d, copies)
})

export function movePages(to: number) {
  const d = activeDoc()
  if (!d) return
  const ids = new Set(selectedPages(d).map((p) => p.id))
  const first = d.pages[d.current]?.id
  edit((pages) => moveItems(pages, (p) => ids.has(p.id), to))
  patchDoc(d.id, (x) => ({ current: Math.max(0, x.pages.findIndex((p) => p.id === first)) }))
}
export const nudgePages = (dir: -1 | 1) =>
  withSelected((d, ids) => {
    const at = d.pages.flatMap((p, i) => (ids.has(p.id) ? [i] : []))
    movePages(dir < 0 ? Math.max(0, at[0] - 1) : Math.min(d.pages.length, at[at.length - 1] + 2))
  })()

function insertAfter(d: Doc, fresh: Page[], at = d.pages.findLastIndex((p) => selectedPages(d).includes(p)) + 1, bookmarks: Bookmark[] = []) {
  if (!fresh.length) return
  edit((pages) => [...pages.slice(0, at), ...inheritMarks(pages, fresh), ...pages.slice(at)], undefined, (list, pages) => {
    const order = new Map(pages.map((p, i) => [p.id, i]))
    return insertByPage(list, bookmarks, (id) => order.get(id) ?? 0)
  })
  patchDoc(d.id, { selection: fresh.map((p) => p.id), current: at })
  goTo(at)
}

export function insertBlank() {
  const d = activeDoc()
  if (!d || d.locked) return
  const near = d.pages[d.current]
  insertAfter(d, [blankPage(...(near ? shownSize(near) : []))])
}

/** Merges files into the open document. */
export async function insertFiles(files: Picked[], at?: number) {
  const d = activeDoc()
  if (!d || d.locked) return
  const fresh: Page[] = []
  const marks: Bookmark[] = []
  for (const file of files) {
    let f = file
    try {
      if (isOffice(f)) {
        const made = await fromOffice(f)
        if (!made) continue
        f = made
      }
      if (!isPdf(f)) {
        fresh.push(await imagePage(f))
        continue
      }
      const r = await loadSource(f)
      if (!r) continue
      if (r.locked) toast(tr('lockedInsert', f.name), 'error')
      else {
        fresh.push(...r.pages)
        marks.push(...r.bookmarks)
      }
    } catch (e) {
      console.warn(e)
      toast(tr('openFailed', f.name), 'error')
    }
  }
  // The user may have switched tabs while a password was being asked for.
  set({ active: d.id })
  insertAfter(activeDoc()!, fresh, at, marks)
}
// ---------------------------------------------------------------- bookmarks

/** The selected text with its place, or the top of what is on screen. */
function here(d: Doc): Pick<Bookmark, 'page' | 'x' | 'y' | 'title'> {
  const s = getSelection()
  const range = s && !s.isCollapsed && s.rangeCount ? s.getRangeAt(0) : null
  const el = (range?.startContainer as Node | undefined)?.parentElement?.closest<HTMLElement>('[data-page]')
  const picked = el && d.pages.find((p) => p.id === el.dataset.page)
  const title = picked ? s!.toString().replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  const at = viewPlace()
  const page = title ? picked! : (d.pages[at.index] ?? d.pages[d.current])
  let top = title ? 0 : at.top
  const h = rotatedSize(totalRot(page), page.width, page.height)[1]
  if (title) {
    const box = el!.getBoundingClientRect()
    top = Math.max(0, ((range!.getClientRects()[0] ?? range!.getBoundingClientRect()).top - box.top) / (box.height / h) - 6)
  }
  // The place on the screen counts from where the page was cropped.
  if (!title && top >= 4) top += shownBox(page).y
  const place = top < 4 ? { x: null, y: null } : placeAt(Math.min(top, h), totalRot(page), page.width, page.height)
  return { title, page: page.id, ...place }
}

export const showBookmarks = () => {
  const s = get()
  const on = s.panels.thumbs && s.side === 'bookmarks'
  set({ side: on ? 'pages' : 'bookmarks', panels: { ...s.panels, thumbs: true } })
}

export function addBookmark() {
  const d = activeDoc()
  if (!d || d.locked) return
  const at = here(d)
  const b: Bookmark = { id: uid(), depth: 0, ...at, title: at.title || tr('bookmarkOnPage', d.pages.findIndex((p) => p.id === at.page) + 1) }
  const i = d.bookmarks.findIndex((x) => x.id === d.bookmark)
  const order = new Map(d.pages.map((p, k) => [p.id, k]))
  editBookmarks((list) => {
    if (i < 0) return insertByPage(list, [b], (id) => order.get(id) ?? 0)
    const end = endOf(list, i)
    return [...list.slice(0, end), { ...b, depth: list[i].depth }, ...list.slice(end)]
  })
  patchDoc(d.id, { bookmark: b.id })
  set((s) => ({ side: 'bookmarks', panels: { ...s.panels, thumbs: true }, naming: b.id }))
}

export function openBookmark(b: Bookmark) {
  const d = activeDoc()
  if (!d) return
  patchDoc(d.id, { bookmark: b.id })
  const index = b.page === null ? -1 : d.pages.findIndex((p) => p.id === b.page)
  if (index < 0) return
  const p = d.pages[index]
  goTo(index, Math.max(0, shownAt(b, totalRot(p), p.width, p.height) - shownBox(p).y))
}
export const renameBookmark = (id: string, title: string) => {
  set({ naming: null })
  const now = title.replace(/\s+/g, ' ').trim()
  if (now) editBookmarks((list) => (list.find((b) => b.id === id)?.title === now ? list : list.map((b) => (b.id === id ? { ...b, title: now } : b))))
}
export function removeBookmark(id: string) {
  const d = activeDoc()
  if (!d || d.locked) return
  const i = d.bookmarks.findIndex((b) => b.id === id)
  editBookmarks((list) => remove(list, id))
  const left = activeDoc()!.bookmarks
  patchDoc(d.id, { bookmark: (left[i] ?? left[left.length - 1])?.id ?? null })
}
export function stepBookmark(id: string, way: Parameters<typeof step>[2]) {
  editBookmarks((list) => step(list, id, way))
  const d = activeDoc()
  if (!d || way !== 'in') return
  // Unfolds what it went into, so that it stays in sight.
  const i = d.bookmarks.findIndex((b) => b.id === id)
  const over = d.bookmarks.slice(0, i).findLast((b) => b.depth === d.bookmarks[i].depth - 1)
  if (over) patchDoc(d.id, { folded: { ...d.folded, [over.id]: false } })
}
export function aimBookmark(id: string) {
  const d = activeDoc()
  if (!d) return
  const { page, x, y } = here(d)
  editBookmarks((list) => list.map((b) => {
    if (b.id !== id) return b
    const { view: _view, url: _url, origin: _origin, ...rest } = b
    return { ...rest, page, x, y }
  }))
  toast(tr('bookmarkAimed', d.pages.findIndex((p) => p.id === page) + 1))
}

/** Makes bookmarks from the headings in the text. */
export async function findBookmarks() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  const abort = new AbortController()
  try {
    const found = await busy('headingsBusy', async () => {
      set({ cancel: () => abort.abort() })
      return headingsOf(await build(d.pages), abort.signal, (n) => !abort.signal.aborted && set({ busy: `${tr('headingsBusy')} ${n}%` }))
    })
    if (!found) return
    if (!found.length) return toast(tr('headingsNone'))
    let replace = false
    if (d.bookmarks.length) {
      const answer = await ask<'ok' | 'alt'>({ kind: 'confirm', title: tr('headingsTitle', found.length), body: tr('headingsBody', d.bookmarks.length), ok: tr('headingsAdd'), alt: tr('headingsReplace') })
      if (!answer) return
      replace = answer === 'alt'
    }
    // Not onto a document that has changed since.
    if (activeDoc()?.pages !== d.pages) return
    const fresh = found.map((h): Bookmark => ({ id: uid(), title: h.title, depth: h.depth, page: d.pages[h.page].id, x: null, y: h.y }))
    editBookmarks((list) => (replace ? fresh : [...list, ...fresh]))
    set((s) => ({ side: 'bookmarks', panels: { ...s.panels, thumbs: true } }))
    toast(tr('headingsMade', found.length))
  } catch (e) {
    console.warn(e)
    toast(tr('failed', message(e)), 'error')
  }
}

/** Page numbers, headers and footers. */
export async function editMarks(mode: 'number' | 'text') {
  const d = activeDoc()
  if (!d || d.locked || get().dialog) return
  await busy('working', loadFonts)
  set({ editing: null, textEdit: null })
  const answer = await ask<Page[] | 'remove'>({ kind: 'marks', mode })
  const before = activeDoc()
  if (!answer || before?.id !== d.id || !before) return
  edit((pages) => {
    let next = answer === 'remove' ? applyMarks(pages, null, () => false) : answer
    // Where text runs over, the room between header and footer has changed.
    for (const p of next.filter((x) => x.flow?.spill)) {
      const r = reflow(next, next, p.id, textNow, currentFonts()!)
      if (!r.missing) next = r.pages
    }
    return next
  })
}

/** A word or picture across the pages. */
export async function crop() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  await busy('working', loadFonts)
  set({ editing: null, textEdit: null, picture: null })
  patchDoc(d.id, { object: null })
  const selected = d.pages.flatMap((p, i) => (d.selection.includes(p.id) ? [i] : []))
  const answer = await ask<Map<number, Margins | null>>({ kind: 'crop', pages: d.pages.length, current: d.current, selected })
  if (!answer || activeDoc()?.id !== d.id) return
  const next = d.pages.map((p, i) => (answer.has(i) ? trimPage(p, answer.get(i)!) : p))
  const n = next.filter((p, i) => p !== d.pages[i]).length
  if (!n) return
  edit(() => next)
  toast(tr(next.some((p, i) => p !== d.pages[i] && p.trim && p.marks) ? 'cropDoneMarks' : 'cropDone', n))
}
/** The free space around what these pages show, apart from added headers, page numbers and watermarks. */
export async function measure(numbers: number[], signal: AbortSignal, progress: (n: number) => void) {
  const d = activeDoc()!
  const pages = numbers.map((i): Page => ({ ...d.pages[i], marks: undefined, watermark: undefined }))
  return measurePages(await build(pages, 'extract', undefined, true), signal, progress)
}

export async function editWatermark() {
  const d = activeDoc()
  if (!d || d.locked || get().dialog) return
  await busy('working', loadFonts)
  set({ editing: null, textEdit: null })
  const answer = await ask<{ mark: Watermark; on: number[] } | 'remove'>({ kind: 'watermark' })
  if (!answer || activeDoc()?.id !== d.id) return
  const on = new Set(answer === 'remove' ? [] : answer.on)
  edit((pages) => applyWatermark(pages, answer === 'remove' ? null : answer.mark, (i) => on.has(i)))
}
/** Picture for a watermark. */
export async function pickMarkImage(): Promise<Watermark['image']> {
  const f = (await pickFiles(['image'], false))[0]
  if (!f) return null
  try {
    const { id, asset } = await addAsset(f)
    return { asset: id, w: asset.width, h: asset.height }
  } catch {
    toast(tr('imageFailed', f.name), 'error')
    return null
  }
}

export async function batch() {
  if (get().busy || get().dialog) return
  await busy('working', loadFonts)
  set({ editing: null, textEdit: null })
  await ask({ kind: 'batch' })
  releaseUnused()
}
export const insertDialog = async () => insertFiles(await pickFiles(['pdf', 'image', 'office'], true))

// ---------------------------------------------------------------- text recognition

/** Reads scanned pages and lays the text invisibly over them. */
export async function recognize() {
  const d = activeDoc()
  if (!d || d.locked || get().busy || get().dialog) return
  set({ editing: null, textEdit: null })
  const selected = d.pages.flatMap((p, i) => (d.selection.includes(p.id) ? [i] : []))
  const answer = await ask<{ pages: number[]; lang: OcrLang }>({ kind: 'ocr', current: d.current, selected })
  if (!answer) return
  const pages = answer.pages.map((i) => d.pages[i])
  const abort = new AbortController()
  try {
    const run = await busy('ocrBusy', () => {
      const show = (n: number) => set({ busy: `${tr('ocrBusy')} ${n}/${pages.length}` })
      set({ cancel: () => abort.abort() })
      show(0)
      return recognizePages(pages, answer.lang, abort.signal, (n) => !abort.signal.aborted && show(n))
    })
    if (activeDoc()?.id !== d.id) return
    if (run.failed.length) toast(tr('ocrFailed', run.failed.map((id) => d.pages.findIndex((p) => p.id === id) + 1).join(', ')), 'error')
    if (!run.done.size) return
    patchDoc(d.id, { object: null })
    edit((all) => all.map((p) => (run.done.has(p.id) ? { ...p, ocr: run.done.get(p.id)!, objects: p.objects.map((o) => (o.type === 'image' ? { ...o, read: true } : o)) } : p)))
    const first = d.pages.findIndex((p) => run.done.has(p.id))
    await ask({ kind: 'ocrText', page: first, note: tr(abort.signal.aborted ? 'ocrStopped' : 'ocrDone', run.done.size) })
  } catch (e) {
    console.warn(e)
    toast(tr('ocrError', message(e)), 'error')
  }
}
export const checkLine = (page: Page, line: number) => {
  const d = activeDoc()
  if (d && !get().dialog) void ask({ kind: 'ocrText', page: d.pages.findIndex((p) => p.id === page.id), line })
}
export const showRecognized = () => {
  const d = activeDoc()
  if (d?.pages.some((p) => p.ocr) && !get().dialog) void ask({ kind: 'ocrText', page: d.current })
}

// ---------------------------------------------------------------- objects that are placed with a click

export async function placeImage(file?: Picked) {
  const f = file ?? (await pickFiles(['image'], false))[0]
  if (!f) return
  try {
    set({ placing: { type: 'image', asset: (await addAsset(f)).id }, tool: 'select', editing: null, textEdit: null, picture: null })
  } catch {
    toast(tr('imageFailed', f.name), 'error')
  }
}
export async function placeSignature() {
  const r = await ask<{ paths: [number, number][][]; ratio: number }>({ kind: 'signature' })
  if (r) set({ placing: { type: 'signature', ...r }, tool: 'select', editing: null, textEdit: null, picture: null })
}

// ---------------------------------------------------------------- search

const textCache = new Map<string, Promise<TextItem[]>>()
/** Text of a source page, in the same order as the text layer's elements. */
export async function pageText(p: Page): Promise<TextItem[]> {
  const items = await wholeText(p)
  if (!p.trim || !items.length) return items
  const { pdf, index } = await pageView(p)
  const { view } = await pdf.getPage(index + 1)
  const { x, y, w, h } = p.trim
  // What was cropped is not to be found. The number of elements stays that of the text layer.
  return items.map((i) => {
    if (!i.transform) return i
    const [a, b] = [i.transform[4] - view[0], view[3] - i.transform[5]]
    return a > x - 2 && a < x + w && b > y && b < y + h + 2 ? i : { ...i, str: ' '.repeat(i.str.length) }
  })
}
/** As it is in the file, without regard to cropping. */
function wholeText(p: Page): Promise<TextItem[]> {
  if (!p.src && !p.flow && !p.ocr) return Promise.resolve([])
  const read = async () => {
    const { pdf, index } = await pageView(p)
    return ((await (await pdf.getPage(index + 1)).getTextContent()).items as TextItem[]).filter((i) => i.str !== undefined)
  }
  if (p.edits || p.flow || p.ocr) return read()
  const key = `${p.src}/${p.index}`
  let t = textCache.get(key)
  if (!t) {
    if (textCache.size > 5000) textCache.clear()
    t = read()
    textCache.set(key, t)
  }
  return t
}

let searchRun = 0
/** What was typed into fields and added as text, by where it stands on the page as displayed. It comes after the matches in the page's own text. */
export async function boxesWith(page: Page, query: string): Promise<Box[]> {
  if (!query.trim()) return []
  const has = (str: string) => findInItems([{ str, hasEOL: false }], query).length > 0
  const [rot, w, h] = [totalRot(page), page.width, page.height]
  const found: { box: Box; frame: Rot }[] = []
  if (hasForm(page))
    for (const f of await pageFields(page)) {
      if (f.password || f.kind === 'check' || f.kind === 'radio') continue
      const value = page.form?.[f.name] ?? page.flow?.carry?.page.form?.[f.name] ?? f.value
      const shown = (Array.isArray(value) ? value : [value]).map((v) => f.options.find((o) => o.value === v)?.label ?? v)
      if (shown.some(has)) found.push({ box: { x: f.x, y: f.y, w: f.w, h: f.h }, frame: rot })
    }
  for (const o of page.objects)
    if ((o.type === 'text' && has(o.text)) || (o.type === 'field' && o.kind !== 'check' && has(o.value))) found.push({ box: { x: o.x, y: o.y, w: o.w, h: o.h }, frame: o.frame })
  return found.flatMap(({ box, frame }) => {
    const flat = transformBox(frameToView(frame, 0, w, h), box)
    const [cx, cy, trim] = [flat.x + flat.w / 2, flat.y + flat.h / 2, page.trim]
    if (trim && (cx < trim.x || cy < trim.y || cx > trim.x + trim.w || cy > trim.y + trim.h)) return []
    return [transformBox(frameToView(frame, rot, w, h), box)]
  })
}
export async function runSearch(query: string) {
  const run = ++searchRun
  const d = activeDoc()
  set((s) => ({ search: { ...s.search, query, hits: [], at: 0, running: !!query.trim() } }))
  if (!d || !query.trim()) return
  const hits: { page: string; n: number }[] = []
  const later = () => run !== searchRun
  for (const [i, p] of d.pages.entries()) {
    const items = await pageText(p).catch(() => [])
    if (later()) return
    const found = [...findInItems(items, query), ...(await boxesWith(p, query).catch(() => []))]
    if (later()) return
    if (!found.length) continue
    const firstHit = !hits.length
    found.forEach((_, n) => hits.push({ page: p.id, n }))
    if (firstHit) goTo(i)
    set((s) => ({ search: { ...s.search, hits: [...hits] } }))
  }
  set((s) => ({ search: { ...s.search, running: false } }))
}
export function stepSearch(by: 1 | -1) {
  const { search } = get()
  if (!search.hits.length) return
  const at = (search.at + by + search.hits.length) % search.hits.length
  set({ search: { ...search, at } })
  const i = activeDoc()?.pages.findIndex((p) => p.id === search.hits[at].page) ?? -1
  if (i >= 0) goTo(i)
}
export const closeSearch = () => {
  searchRun++
  set({ search: { open: false, query: '', hits: [], at: 0, running: false } })
}
