import type { Kind } from '../core/findPrivate'
import type { RedactResult } from '../core/redact'
import type { OfficeKind } from '../core/convert'
import type { OfficeSettings } from '../services/office'
import { type Bookmark, prune } from '../core/bookmarks'
import type { Start } from '../core/chapters'
import { create } from 'zustand'
import type { Compared } from '../services/compare'
import type { ShrinkLevel, ShrinkResult } from '../core/shrink'
import type { Asset, FieldObj, FontFamily, Obj, ObjType, Page } from '../core/types'
import type { FormInfo } from '../services/forms'
import type { PDFDocumentProxy } from '../services/pdfjs'
import type { Target } from '../services/platform'

export interface Source {
  /** Unencrypted unless the document is locked. */
  bytes: Uint8Array
  pdf: PDFDocumentProxy
  /** Pages (from 0) that came with text recognised by this program. */
  hidden?: Set<number>
  /** Fields that can be filled in. */
  form?: FormInfo
  /** Its bookmarks as they were read. */
  bookmarks?: Bookmark[]
  /** The file it came from was protected. */
  secret?: boolean
}
// Large binary data lives outside the store; pages refer to it by id.
export const sources = new Map<string, Source>()
export const assets = new Map<string, Asset & { url: string }>()

/** Everything that can be undone. */
export interface Snapshot {
  pages: Page[]
  bookmarks: Bookmark[]
}

export interface Doc extends Snapshot {
  id: string
  name: string
  /** The file it was opened from (desktop only). */
  path: string | null
  /** Set by the first save; later saves go there without asking. */
  target: Target | null
  past: Snapshot[]
  future: Snapshot[]
  /** What is on disk, for the unsaved-changes mark. */
  saved: Snapshot | null
  password: string | null
  savedPassword: string | null
  /** Opened without the permission to change it: view and search only. */
  locked: boolean
  canCopy: boolean
  canPrint: boolean
  signed: boolean
  /** Thumbnail selection (page ids). */
  selection: string[]
  current: number
  object: { page: string; id: string } | null
  /** The bookmark that is selected, and those folded or unfolded by hand: that is no change to the file. */
  bookmark: string | null
  folded: Record<string, boolean>
}

export type Tool = 'select' | 'hand' | 'editText' | 'editImage' | 'fillIn' | Exclude<ObjType, 'image' | 'signature'>
export type Placing = { type: 'image'; asset: string } | { type: 'signature'; paths: [number, number][][]; ratio: number }
export type Lang = 'ko' | 'en'
export type Theme = 'light' | 'dark'

export interface Style {
  highlight: string
  line: string
  stroke: number
  fill: string | null
  text: string
  font: FontFamily
  size: number
  /** The size was chosen by hand. */
  sized?: boolean
  bold: boolean
}

export type DialogKind =
  | { kind: 'confirm'; title: string; body: string; ok: string; alt?: string; danger?: boolean }
  | { kind: 'password'; file: string; wrong: boolean; owner?: boolean }
  | { kind: 'protect'; current: boolean }
  | { kind: 'split'; pages: number; name: string; starts: Start[] }
  | { kind: 'signature' }
  | { kind: 'print'; pages: number; current: number; selected: number[] }
  | { kind: 'convert'; type: OfficeKind; pages: number; current: number; selected: number[]; watermark: boolean }
  | { kind: 'fromOffice'; settings: OfficeSettings }
  | { kind: 'watermark' }
  | { kind: 'crop'; pages: number; current: number; selected: number[] }
  | { kind: 'marks'; mode: 'number' | 'text' }
  | { kind: 'ocr'; current: number; selected: number[] }
  | { kind: 'ocrText'; page: number; line?: number; note?: string }
  | { kind: 'shrink'; level: ShrinkLevel }
  | { kind: 'shrunk'; before: Uint8Array; result: ShrinkResult; page: number; pages: number }
  | { kind: 'compareWith'; name: string; others: { id: string; name: string }[] }
  | { kind: 'compared'; result: Compared; names: [string, string]; canSave: boolean }
  | { kind: 'batch' }
  | { kind: 'pictures'; pages: number; current: number; selected: number[] }
  | { kind: 'redacted'; result: RedactResult; pages: number[]; left: number[] }
  | { kind: 'recent' }
  | { kind: 'about' }

interface State {
  docs: Doc[]
  active: string | null
  tool: Tool
  placing: Placing | null
  /** Text or note whose content is being typed. */
  editing: string | null
  /** What the tool for form fields makes. */
  fieldKind: FieldObj['kind']
  /** Line of the original text being edited. */
  /** `lines` when a whole paragraph is open rather than one line. */
  textEdit: { page: string; line: string; lines?: string[] } | null
  /** Picture of the file that is selected, with the page it belongs to. */
  picture: { page: string; id: string } | null
  /** What to look for when deleting for good, and how the places will look. */
  redact: { kinds: Kind[]; words: string; color: 'black' | 'white'; note: string }
  /** Goes up when a newly found font may change how edited text looks. */
  fontRev: number
  style: Style
  zoom: { mode: 'width' | 'page' | 'custom'; scale: number }
  /** Paths of files used lately (desktop only). */
  recent: string[]
  /** Whether unsaved work is kept in case the program stops. */
  backup: 'on' | 'off'
  theme: Theme
  lang: Lang
  panels: { thumbs: boolean; inspector: boolean }
  /** What the panel on the left shows. */
  side: 'pages' | 'bookmarks'
  /** Bookmark whose name is being typed. */
  naming: string | null
  busy: string | null
  /** Stops the running job, when it can be stopped. */
  cancel: (() => void) | null
  toasts: { id: number; text: string; tone: 'info' | 'error' }[]
  dialog: { spec: DialogKind; resolve: (v: unknown) => void } | null
  search: { open: boolean; query: string; hits: { page: string; n: number }[]; at: number; running: boolean }
  /** Asks the viewer to bring a page into view; `seq` makes repeated requests distinct. */
  jump: { index: number; seq: number; /** Distance from its top, in points. */ top?: number }
}

const stored = <T extends string>(key: string, allowed: T[], fallback: T): T => {
  try {
    const v = localStorage.getItem(key) as T
    return allowed.includes(v) ? v : fallback
  } catch {
    return fallback
  }
}

const storedList = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export const useStore = create<State>(() => ({
  docs: [],
  active: null,
  tool: 'select',
  placing: null,
  editing: null,
  fieldKind: 'text',
  textEdit: null,
  picture: null,
  redact: { kinds: ['resident', 'phone', 'email', 'card', 'account', 'license'], words: '', color: 'black', note: '' },
  fontRev: 0,
  style: { highlight: '#ffd400', line: '#d92d20', stroke: 2, fill: null, text: '#111827', font: 'sans', size: 14, bold: false },
  zoom: { mode: 'width', scale: 1 },
  recent: storedList('recent'),
  backup: stored('backup', ['on', 'off'], 'on'),
  theme: stored('theme', ['light', 'dark'], matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  lang: stored('lang', ['ko', 'en'], navigator.language.startsWith('ko') ? 'ko' : 'en'),
  panels: { thumbs: true, inspector: true },
  side: 'pages',
  naming: null,
  busy: null,
  cancel: null,
  toasts: [],
  dialog: null,
  search: { open: false, query: '', hits: [], at: 0, running: false },
  jump: { index: 0, seq: 0 },
}))

export const get = useStore.getState
export const set = useStore.setState

export function keepRecent(recent: string[]) {
  set({ recent })
  try {
    localStorage.setItem('recent', JSON.stringify(recent))
  } catch {
    // As below.
  }
}
export function remember(key: 'theme' | 'lang' | 'backup', value: Theme | Lang | 'on' | 'off') {
  set({ [key]: value } as Partial<State>)
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable; the choice then lasts for this session.
  }
}

export const activeDoc = (s: State = get()) => s.docs.find((d) => d.id === s.active) ?? null
export const useDoc = () => useStore((s) => activeDoc(s))
export const isDirty = (d: Doc) => d.pages !== d.saved?.pages || d.bookmarks !== d.saved.bookmarks || d.password !== d.savedPassword

export const patchDoc = (id: string, patch: Partial<Doc> | ((d: Doc) => Partial<Doc>)) =>
  set((s) => ({ docs: s.docs.map((d) => (d.id === id ? { ...d, ...(typeof patch === 'function' ? patch(d) : patch) } : d)) }))

export function toast(text: string, tone: 'info' | 'error' = 'info') {
  const id = Date.now() + Math.random()
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }))
  setTimeout(() => dismissToast(id), tone === 'error' ? 9000 : 4500)
}
export const dismissToast = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))

export const ask = <T,>(spec: DialogKind): Promise<T | null> =>
  new Promise((resolve) => {
    set({
      dialog: {
        spec,
        resolve: (v) => {
          set({ dialog: null })
          resolve(v as T | null)
        },
      },
    })
  })

const HISTORY = 200
let lastKey: string | null = null
let lastTime = 0

/**
 * The single way document content changes. Edits with the same `merge` key in quick succession
 * (typing, dragging a slider) become one undo step.
 */
export const edit = (change: (pages: Page[]) => Page[], merge?: string, marks?: (list: Bookmark[], pages: Page[]) => Bookmark[]) =>
  apply((d) => {
    const pages = change(d.pages)
    const bookmarks = pages === d.pages ? d.bookmarks : prune(d.bookmarks, holds(pages))
    return { pages, bookmarks: marks ? marks(bookmarks, pages) : bookmarks }
  }, merge)
export const editBookmarks = (change: (list: Bookmark[]) => Bookmark[], merge?: string) =>
  apply((d) => ({ pages: d.pages, bookmarks: change(d.bookmarks) }), merge)

const holds = (pages: Page[]) => {
  const ids = new Set(pages.map((p) => p.id))
  return (id: string) => ids.has(id)
}

function apply(change: (d: Doc) => Snapshot, merge?: string) {
  const d = activeDoc()
  if (!d || d.locked) return
  const { pages, bookmarks } = change(d)
  if (pages === d.pages && bookmarks === d.bookmarks) return
  const now = Date.now()
  const joined = merge !== undefined && merge === lastKey && now - lastTime < 1000 && d.past.length > 0
  lastKey = merge ?? null
  lastTime = now
  const ids = new Set(pages.map((p) => p.id))
  patchDoc(d.id, {
    pages,
    bookmarks,
    past: joined ? d.past : [...d.past.slice(-HISTORY + 1), { pages: d.pages, bookmarks: d.bookmarks }],
    future: [],
    selection: d.selection.filter((id) => ids.has(id)),
    current: Math.max(0, Math.min(d.current, pages.length - 1)),
  })
}

/** Completes the change just made, without a step of its own. Does nothing once something else has happened. */
export function amend(pages: Page[], change: (pages: Page[]) => Page[]) {
  const d = activeDoc()
  if (!d || d.pages !== pages) return
  const next = change(pages)
  patchDoc(d.id, { pages: next, bookmarks: prune(d.bookmarks, holds(next)) })
}

function travel(from: 'past' | 'future', to: 'past' | 'future') {
  const d = activeDoc()
  const back = d?.[from].at(-1)
  if (!d || !back) return
  const { pages, bookmarks } = back
  lastKey = null
  const ids = new Set(pages.map((p) => p.id))
  set({ editing: null, naming: null })
  patchDoc(d.id, {
    pages,
    bookmarks,
    [from]: d[from].slice(0, -1),
    [to]: [...d[to], { pages: d.pages, bookmarks: d.bookmarks }],
    object: d.object && pages.some((p) => p.objects.some((o) => o.id === d.object!.id)) ? d.object : null,
    selection: d.selection.filter((id) => ids.has(id)),
    current: Math.max(0, Math.min(d.current, pages.length - 1)),
  })
}
export const undo = () => travel('past', 'future')
export const redo = () => travel('future', 'past')

export const updatePage = (id: string, fn: (p: Page) => Page, merge?: string) =>
  edit((pages) => pages.map((p) => (p.id === id ? fn(p) : p)), merge)

export function addObject(page: string, o: Obj, select = true) {
  updatePage(page, (p) => ({ ...p, objects: [...p.objects, o] }))
  if (select) selectObject({ page, id: o.id })
}
export const updateObject = (page: string, id: string, patch: Partial<Obj>, merge?: string) =>
  updatePage(page, (p) => ({ ...p, objects: p.objects.map((o) => (o.id === id ? ({ ...o, ...patch } as Obj) : o)) }), merge)

export function removeObject(page: string, id: string) {
  updatePage(page, (p) => ({ ...p, objects: p.objects.filter((o) => o.id !== id) }))
  selectObject(null)
}
export function selectObject(object: Doc['object']) {
  const d = activeDoc()
  if (d) patchDoc(d.id, { object })
}
export const goTo = (index: number, top?: number) => set((s) => ({ jump: { index, top, seq: s.jump.seq + 1 } }))
export const pickTool = (tool: Tool) => {
  set({ tool, placing: null, editing: null, textEdit: null, picture: null })
  selectObject(null)
}
