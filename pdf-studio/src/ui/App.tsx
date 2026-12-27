import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FolderOpen, Lock, Minus, PanelLeft, PanelRight, Plus, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fromFileList, guardClose, readPath, setTitle, startupFiles } from '../services/platform'
import * as act from '../state/actions'
import { deletePicture, nudgePicture } from './PictureLayer'
import { settled, startBackups } from '../state/backup'
import { useT } from '../state/i18n'
import { RecentList } from './RecentList'
import {
  activeDoc, dismissToast, type Doc, get, goTo, isDirty, pickTool, redo, removeObject, selectObject, set, undo, updateObject, useDoc, useStore,
} from '../state/store'
import { Dialogs } from './Dialogs'
import { Inspector } from './Inspector'
import { Ribbon } from './Ribbon'
import { Bookmarks } from './Bookmarks'
import { Thumbs } from './Thumbs'
import { liveScale, setZoom, Viewer } from './Viewer'

let started = false
function start() {
  if (started) return
  started = true
  void guardClose(() => get().docs.some(isDirty), async () => {
    const done = await act.closeAll()
    await settled()
    return done
  })
  void startupFiles()
    .then((paths) => Promise.all(paths.map(readPath)))
    .then(act.openFiles)
    .catch(console.warn)
    .then(startBackups)
}

function onKey(e: KeyboardEvent) {
  const s = get()
  if (s.dialog) return
  const typing = (e.target as Element).closest?.('input, textarea, select')
  const key = e.key.toLowerCase()
  const d = activeDoc(s)
  const run = (fn: () => unknown) => {
    e.preventDefault()
    void fn()
  }
  if (e.ctrlKey || e.metaKey) {
    if (key === 'o') return run(act.openDialog)
    if (key === 's') return run(() => act.save(e.shiftKey))
    if (key === 'p') return run(act.print)
    if (key === 'f') return run(() => d && set({ search: { ...s.search, open: true } }))
    if (key === '0') return run(() => set({ zoom: { mode: 'width', scale: 1 } }))
    if (key === '=' || key === '+') return run(() => setZoom(liveScale * 1.2))
    if (key === '-') return run(() => setZoom(liveScale / 1.2))
    if (typing) return
    if (key === 'b' && d && !d.locked) return run(act.addBookmark)
    if (key === 'z') return run(e.shiftKey ? redo : undo)
    if (key === 'y') return run(redo)
    return
  }
  if (typing || e.altKey || !d) return
  if (key === 'escape' && !s.picture) return run(() => (s.search.open ? act.closeSearch() : pickTool('select')))
  if (s.picture && s.tool === 'editImage') {
    if (key === 'escape') return run(() => set({ picture: null }))
    if (key === 'delete' || key === 'backspace') return run(deletePicture)
    const by = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]
    if (by) return run(() => nudgePicture(by[0] * (e.shiftKey ? 10 : 1), by[1] * (e.shiftKey ? 10 : 1)))
  }
  const o = d.object && d.pages.find((p) => p.id === d.object!.page)?.objects.find((x) => x.id === d.object!.id)
  if (o && !d.locked) {
    if (key === 'delete' || key === 'backspace') return run(() => removeObject(d.object!.page, o.id))
    if (key === 'enter' && o.type === 'text') return run(() => set({ editing: o.id }))
    const by = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]
    if (by && !('rects' in o)) {
      const k = e.shiftKey ? 10 : 1
      return run(() => updateObject(d.object!.page, o.id, { x: o.x + by[0] * k, y: o.y + by[1] * k }, `nudge:${o.id}`))
    }
  }
  if (key === 'v') run(() => pickTool('select'))
  else if (key === 'h') run(() => pickTool('hand'))
  else if (key === 'e' && !d.locked) run(() => pickTool('editText'))
  else if (key === 'i' && !d.locked) run(() => pickTool('editImage'))
  else if (key === 'f' && !d.locked) run(() => pickTool('fillIn'))
  else if (key === 't' && !d.locked) run(() => pickTool('text'))
}

export function App() {
  const t = useT()
  const doc = useDoc()
  const { theme, lang, panels, busy, cancel, docs } = useStore()
  const [over, setOver] = useState(false)

  useEffect(() => {
    start()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.lang = lang
  }, [theme, lang])
  const title = doc ? `${isDirty(doc) ? '● ' : ''}${doc.name} - PDF Studio` : 'PDF Studio'
  useEffect(() => {
    void setTitle(title)
  }, [title])

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDropCapture={() => setOver(false)}
      onDrop={async (e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        const files = await fromFileList(e.dataTransfer.files)
        const picture = files.length === 1 && /\.(png|jpe?g|webp|bmp|gif)$/i.test(files[0].name)
        if (picture && doc && !doc.locked) await act.placeImage(files[0])
        else await act.openFiles(files)
      }}
    >
      <Ribbon />
      {docs.length > 0 && <Tabs />}
      <main className="relative flex min-h-0 flex-1">
        {doc ? (
          <>
            {panels.thumbs && <SidePanel doc={doc} />}
            <div className="relative min-w-0 flex-1">
              <Viewer doc={doc} />
              <SearchBar />
            </div>
            {panels.inspector && <Inspector doc={doc} />}
          </>
        ) : (
          <Empty />
        )}
        {over && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-panel/80 text-lg font-semibold text-accent">{t('dropHere')}</div>}
      </main>
      {doc && <StatusBar doc={doc} />}
      {busy && (
        <div role="status" className="fixed inset-0 z-30 grid cursor-progress place-items-center bg-black/10">
          <div className="flex items-center gap-3 rounded-lg border border-edge bg-panel px-5 py-3 shadow-lg">
            <span className="size-4 animate-spin rounded-full border-2 border-edge border-t-accent" />
            {busy}
            {cancel && <button className="btn cursor-pointer !py-0.5" onClick={cancel}>{t('cancel')}</button>}
          </div>
        </div>
      )}
      <Toasts />
      <Dialogs />
    </div>
  )
}

/** Thumbnails or bookmarks. */
function SidePanel({ doc }: { doc: Doc }) {
  const t = useT()
  const side = useStore((s) => s.side)
  return (
    <div className="flex h-full shrink-0 flex-col border-r border-edge bg-panel" style={{ width: side === 'pages' ? '11rem' : '17rem' }}>
      <div className="flex shrink-0 border-b border-edge px-1">
        {(['pages', 'bookmarks'] as const).map((k) => (
          <button key={k} aria-pressed={side === k} className={`-mb-px flex-1 border-b-2 py-1.5 ${side === k ? 'border-accent font-semibold text-accent' : 'border-transparent text-dim hover:text-ink'}`} onClick={() => set({ side: k, naming: null })}>
            {t(k === 'pages' ? 'sidePages' : 'bookmarks')}
          </button>
        ))}
      </div>
      {side === 'pages' ? <Thumbs doc={doc} /> : <Bookmarks doc={doc} />}
    </div>
  )
}

function Tabs() {
  const t = useT()
  const { docs, active } = useStore()
  return (
    <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-edge bg-bar px-2 pt-1">
      {docs.map((d) => (
        <div
          key={d.id}
          className={`flex max-w-60 min-w-28 items-center rounded-t border border-b-0 pl-3 pr-1 ${d.id === active ? 'border-edge bg-panel' : 'border-transparent text-dim hover:bg-hover'}`}
          onAuxClick={(e) => e.button === 1 && act.closeDoc(d.id)}
        >
          <button
            className="min-w-0 flex-1 truncate py-1.5 text-left"
            aria-current={d.id === active}
            title={d.path ?? d.name}
            onClick={() => {
              if (d.id === active) return
              const { open } = get().search
              act.closeSearch()
              set((s) => ({ active: d.id, placing: null, editing: null, textEdit: null, search: { ...s.search, open } }))
            }}
          >
            {d.name}
          </button>
          {isDirty(d) && <span className="mx-1 size-1.5 shrink-0 rounded-full bg-accent" title={t('edited')} />}
          <button className="icon-btn !size-5" aria-label={`${t('close')} ${d.name}`} onClick={() => act.closeDoc(d.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}

function Empty() {
  const t = useT()
  const recent = useStore((s) => s.recent)
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="max-w-lg text-center">
        <h1 className="text-xl font-semibold text-balance">{t('emptyTitle')}</h1>
        <p className="mt-2 text-dim text-pretty">{t('emptyBody')}</p>
        <div className="mt-6 flex justify-center gap-2">
          <button className="btn-main" onClick={act.openDialog}><FolderOpen size={16} />{t('openPdf')}</button>
          <button className="btn" onClick={act.newDocument}>{t('newBlank')}</button>
        </div>
        {recent.length > 0 && (
          <section className="mt-8 text-left">
            <h2 className="mb-1 font-semibold">{t('recent')}</h2>
            <RecentList onPick={act.openRecent} />
          </section>
        )}
      </div>
    </div>
  )
}

function SearchBar() {
  const t = useT()
  const search = useStore((s) => s.search)
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef(0)
  useEffect(() => {
    if (search.open) input.current?.select()
  }, [search.open])
  if (!search.open) return null
  const { hits, at, query, running } = search
  return (
    <div role="search" className="absolute top-2 right-5 z-10 flex items-center gap-1 rounded-md border border-edge bg-panel p-1 shadow-lg">
      <input
        ref={input}
        autoFocus
        aria-label={t('search')}
        placeholder={t('searchPlaceholder')}
        className="w-52 rounded bg-transparent px-2 py-1"
        defaultValue={query}
        onChange={(e) => {
          clearTimeout(timer.current)
          const q = e.target.value
          timer.current = window.setTimeout(() => act.runSearch(q), 250)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') act.stepSearch(e.shiftKey ? -1 : 1)
          if (e.key === 'Escape') act.closeSearch()
        }}
      />
      <span role="status" className="min-w-14 px-1 text-center text-dim tabular-nums">
        {hits.length ? `${at + 1} / ${hits.length}` : running ? t('searching') : query.trim() ? t('noResults') : ''}
      </span>
      <button className="icon-btn" aria-label={t('prev')} disabled={!hits.length} onClick={() => act.stepSearch(-1)}><ChevronUp size={16} /></button>
      <button className="icon-btn" aria-label={t('next')} disabled={!hits.length} onClick={() => act.stepSearch(1)}><ChevronDown size={16} /></button>
      <button className="icon-btn" aria-label={t('close')} onClick={act.closeSearch}><X size={16} /></button>
    </div>
  )
}

function StatusBar({ doc }: { doc: Doc }) {
  const t = useT()
  const { zoom, panels } = useStore()
  const [percent, setPercent] = useState(100)
  // Fit modes compute the scale while the viewer lays out, just after this renders.
  useEffect(() => {
    const id = setInterval(() => setPercent(Math.round(liveScale * 100)), 200)
    return () => clearInterval(id)
  }, [])
  const jump = (el: HTMLInputElement) => {
    const n = Math.round(Number(el.value))
    if (n >= 1 && n <= doc.pages.length) goTo(n - 1)
    el.value = String(n >= 1 && n <= doc.pages.length ? n : doc.current + 1)
  }
  const toggle = (k: keyof typeof panels) => set({ panels: { ...panels, [k]: !panels[k] } })
  return (
    <footer className="flex h-9 shrink-0 items-center gap-1 border-t border-edge bg-bar px-2 whitespace-nowrap">
      <button className={`icon-btn ${panels.thumbs ? 'text-accent' : ''}`} aria-pressed={panels.thumbs} aria-label={t('thumbs')} title={t('thumbs')} onClick={() => toggle('thumbs')}><PanelLeft size={16} /></button>
      <button className="icon-btn" aria-label={t('prevPage')} disabled={!doc.current} onClick={() => goTo(doc.current - 1)}><ChevronLeft size={16} /></button>
      <input key={doc.current} aria-label={t('page')} className="field !w-12 text-center tabular-nums" defaultValue={doc.current + 1} onKeyDown={(e) => e.key === 'Enter' && jump(e.currentTarget)} onBlur={(e) => (e.currentTarget.value = String(doc.current + 1))} />
      <span className="text-dim tabular-nums">/ {doc.pages.length}</span>
      <button className="icon-btn" aria-label={t('nextPage')} disabled={doc.current >= doc.pages.length - 1} onClick={() => goTo(doc.current + 1)}><ChevronRight size={16} /></button>
      <div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden px-3 text-dim">
        {doc.selection.length > 1 && <span>{t('selected', doc.selection.length)}</span>}
        {doc.locked && <span className="flex items-center gap-1 text-danger"><Lock size={13} />{t('lockedStatus')}</span>}
        {doc.password && !doc.locked && <span className="flex items-center gap-1"><Lock size={13} />{t('protectedStatus')}</span>}
        {doc.signed && <span className="flex items-center gap-1"><ShieldCheck size={13} />{t('signedStatus')}</span>}
      </div>
      {(['width', 'page'] as const).map((mode) => (
        <button key={mode} aria-pressed={zoom.mode === mode} className={`rounded px-2 py-1 hover:bg-hover ${zoom.mode === mode ? 'text-accent' : ''}`} onClick={() => set({ zoom: { ...zoom, mode } })}>
          {t(mode === 'width' ? 'fitWidth' : 'fitPage')}
        </button>
      ))}
      <button className="icon-btn" aria-label={t('zoomOut')} onClick={() => setZoom(liveScale / 1.2)}><Minus size={16} /></button>
      <span className="w-11 text-center tabular-nums" data-testid="zoom">{percent}%</span>
      <button className="icon-btn" aria-label={t('zoomIn')} onClick={() => setZoom(liveScale * 1.2)}><Plus size={16} /></button>
      <button className={`icon-btn ${panels.inspector ? 'text-accent' : ''}`} aria-pressed={panels.inspector} aria-label={t('inspector')} title={t('inspector')} onClick={() => { selectObject(null); toggle('inspector') }}><PanelRight size={16} /></button>
    </footer>
  )
}

function Toasts() {
  const t = useT()
  const toasts = useStore((s) => s.toasts)
  return (
    <div aria-live="polite" className="fixed bottom-12 left-1/2 z-40 grid w-[min(92vw,520px)] -translate-x-1/2 gap-2">
      {toasts.map((x) => (
        <div key={x.id} role={x.tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-md border bg-panel px-3 py-2 shadow-lg ${x.tone === 'error' ? 'border-danger' : 'border-edge'}`}>
          <span className="min-w-0 flex-1 break-words">{x.text}</span>
          <button className="icon-btn !size-5" aria-label={t('close')} onClick={() => dismissToast(x.id)}><X size={13} /></button>
        </div>
      ))}
    </div>
  )
}
