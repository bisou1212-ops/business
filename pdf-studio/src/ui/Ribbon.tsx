import {
  ChevronsUpDown, DatabaseBackup, History, ClipboardPen, Eraser, RectangleEllipsis, SquareCheck, ImageUpscale, ArrowDown, ArrowUp, ArrowUpRight, Circle, Copy, Crop, FileInput, FilePlus, FileOutput, FolderOpen, Hand, Highlighter, Image, Images, Info, Languages, Lock, LockOpen,
  type LucideIcon, Minimize2, Minus, Moon, MousePointer2, PenLine, Printer, Redo2, RotateCcw, RotateCw, Save, SaveAll, Search, Signature, Split, Square, SquarePlus, StickyNote,
  FileText, Files, GitCompareArrows, Presentation, Sheet, ScanText, Hash, PanelTop, Stamp, TextCursorInput, Strikethrough, Sun, Trash2, Type, Underline, Undo2, BookmarkPlus, ListTree,
} from 'lucide-react'
import { useState } from 'react'
import type { MarkupObj } from '../core/types'
import * as act from '../state/actions'
import { isDesktop } from '../services/platform'
import { type Key, tr, useT } from '../state/i18n'
import { ask, isDirty, pickTool, redo, remember, set, type Tool, toast, undo, useDoc, useStore } from '../state/store'
import { markSelection } from './markup'

const TABS = ['home', 'insert', 'annotate', 'pagesTab', 'convertTab', 'tools'] as const

interface Item {
  key: Key
  icon: LucideIcon
  run: () => unknown
  off?: boolean
  on?: boolean
  keys?: string
}

export function Ribbon() {
  const t = useT()
  const [tab, setTab] = useState<(typeof TABS)[number]>('home')
  const doc = useDoc()
  const { tool, theme, lang, placing, panels, side, fieldKind, backup } = useStore()
  const ro = !doc || doc.locked
  const toolItem = (key: Tool & Key, icon: LucideIcon, keys?: string): Item => ({
    key, icon, keys, on: tool === key && !placing, off: key === 'select' || key === 'hand' ? !doc : ro, run: () => pickTool(key),
  })
  // With text already selected, mark it straight away instead of switching tools.
  const markItem = (key: MarkupObj['type'], icon: LucideIcon): Item => ({
    key, icon, off: ro, on: tool === key, run: () => (getSelection()?.toString().trim() && tool === 'select' ? markSelection(key) : pickTool(tool === key ? 'select' : key)),
  })
  const select = toolItem('select', MousePointer2, 'V')
  const hand = toolItem('hand', Hand, 'H')

  const groups: Record<(typeof TABS)[number], [Key, Item[]][]> = {
    home: [
      ['file', [
        { key: 'open', icon: FolderOpen, run: act.openDialog, keys: 'Ctrl+O' },
        ...(isDesktop ? [{ key: 'recent' as const, icon: History, run: act.showRecent }] : []),
        { key: 'new', icon: FilePlus, run: act.newDocument },
        { key: 'save', icon: Save, run: () => act.save(), off: ro || (!isDirty(doc) && !!doc.target), keys: 'Ctrl+S' },
        { key: 'saveAs', icon: SaveAll, run: () => act.save(true), off: ro, keys: 'Ctrl+Shift+S' },
        { key: 'print', icon: Printer, run: act.print, off: !doc?.canPrint, keys: 'Ctrl+P' },
      ]],
      ['history', [
        { key: 'undo', icon: Undo2, run: undo, off: !doc?.past.length, keys: 'Ctrl+Z' },
        { key: 'redo', icon: Redo2, run: redo, off: !doc?.future.length, keys: 'Ctrl+Y' },
      ]],
      ['view', [select, hand, toolItem('editText', TextCursorInput, 'E'), toolItem('editImage', ImageUpscale, 'I'), toolItem('fillIn', ClipboardPen, 'F'), { key: 'search', icon: Search, off: !doc, keys: 'Ctrl+F', run: () => set((s) => ({ search: { ...s.search, open: true } })) }]],
    ],
    insert: [
      ['view', [select]],
      ['insert', [
        toolItem('text', Type, 'T'),
        { key: 'image', icon: Image, off: ro, on: placing?.type === 'image', run: () => act.placeImage() },
        { key: 'signature', icon: Signature, off: ro, on: placing?.type === 'signature', run: act.placeSignature },
      ]],
      ['bookmarkGroup', [
        { key: 'bookmarks', icon: ListTree, off: !doc, on: panels.thumbs && side === 'bookmarks', run: act.showBookmarks },
        { key: 'addBookmark', icon: BookmarkPlus, off: ro, run: act.addBookmark, keys: 'Ctrl+B' },
      ]],
      ['fieldGroup', (['text', 'check', 'list'] as const).map((k) => ({
        key: `field_${k}` as const, icon: { text: RectangleEllipsis, check: SquareCheck, list: ChevronsUpDown }[k], off: ro, on: tool === 'field' && fieldKind === k && !placing, run: () => { pickTool('field'); set({ fieldKind: k }) },
      }))],
      ['marksGroup', [
        { key: 'pageNumber', icon: Hash, off: ro, run: () => act.editMarks('number') },
        { key: 'headerFooter', icon: PanelTop, off: ro, run: () => act.editMarks('text') },
        { key: 'watermark', icon: Stamp, off: ro, on: !!doc?.pages.some((p) => p.watermark), run: act.editWatermark },
      ]],
    ],
    annotate: [
      ['view', [select]],
      ['markup', [markItem('highlight', Highlighter), markItem('underline', Underline), markItem('strikeout', Strikethrough), toolItem('note', StickyNote)]],
      ['draw', [toolItem('rect', Square), toolItem('ellipse', Circle), toolItem('line', Minus), toolItem('arrow', ArrowUpRight), toolItem('ink', PenLine)]],
    ],
    pagesTab: [
      ['arrange', [
        { key: 'rotateLeft', icon: RotateCcw, off: ro, run: () => act.rotate(270) },
        { key: 'rotateRight', icon: RotateCw, off: ro, run: () => act.rotate(90) },
        { key: 'crop', icon: Crop, off: ro, run: act.crop },
        { key: 'moveUp', icon: ArrowUp, off: ro, run: () => act.nudgePages(-1) },
        { key: 'moveDown', icon: ArrowDown, off: ro, run: () => act.nudgePages(1) },
        { key: 'duplicate', icon: Copy, off: ro, run: act.duplicatePages },
        { key: 'delete', icon: Trash2, off: ro || doc.pages.length < 2, run: act.deletePages },
      ]],
      ['addPages', [
        { key: 'insertFile', icon: FileInput, off: ro, run: act.insertDialog },
        { key: 'blank', icon: SquarePlus, off: ro, run: act.insertBlank },
      ]],
      ['output', [
        { key: 'extract', icon: FileOutput, off: ro, run: act.extract },
        { key: 'split', icon: Split, off: ro || doc.pages.length < 2, run: act.split },
      ]],
    ],
    convertTab: [
      ['fromOfficeGroup', [{ key: 'fromOffice', icon: FileInput, run: act.officeDialog }]],
      ['officeGroup', [
        { key: 'toWord', icon: FileText, off: ro, run: () => act.toOffice('docx') },
        { key: 'toExcel', icon: Sheet, off: ro, run: () => act.toOffice('xlsx') },
        { key: 'toPowerPoint', icon: Presentation, off: ro, run: () => act.toOffice('pptx') },
      ]],
      ['pictureGroup', [{ key: 'toPictures', icon: Images, off: !doc?.canCopy, run: act.toPictures }]],
    ],
    tools: [
      ['ocrGroup', [
        { key: 'ocr', icon: ScanText, off: ro, run: act.recognize },
        { key: 'ocrText', icon: FileText, off: !doc?.pages.some((p) => p.ocr), run: act.showRecognized },
      ]],
      ['compareGroup', [{ key: 'compare', icon: GitCompareArrows, off: !doc, run: act.compareWith }]],
      ['batchGroup', [{ key: 'batch', icon: Files, run: act.batch }]],
      ['shrinkGroup', [{ key: 'shrink', icon: Minimize2, off: ro, run: act.shrinkCopy }]],
      ['protection', [
        toolItem('redact', Eraser),
        { key: 'protect', icon: Lock, off: ro, on: !!doc?.password, run: act.protect },
        ...(doc?.locked ? [{ key: 'unlock' as const, icon: LockOpen, run: act.unlock }] : []),
      ]],
      ['app', [
        { key: theme === 'dark' ? 'light' : 'dark', icon: theme === 'dark' ? Sun : Moon, run: () => remember('theme', theme === 'dark' ? 'light' : 'dark') },
        { key: 'backup', icon: DatabaseBackup, on: backup === 'on', run: () => { remember('backup', backup === 'on' ? 'off' : 'on'); toast(tr(backup === 'on' ? 'backupOff' : 'backupOn')) } },
        { key: 'language', icon: Languages, run: () => remember('lang', lang === 'ko' ? 'en' : 'ko') },
        { key: 'about', icon: Info, run: () => ask({ kind: 'about' }) },
      ]],
    ],
  }

  return (
    <header className="shrink-0 border-b border-edge bg-bar">
      <div role="tablist" className="flex px-2 pt-1">
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3.5 py-1.5 ${tab === k ? 'border-accent font-semibold text-accent' : 'border-transparent text-dim hover:text-ink'}`}
          >
            {t(k)}
          </button>
        ))}
      </div>
      <div className="flex items-stretch overflow-x-auto border-t border-edge bg-panel px-2 py-1.5" role="tabpanel">
        {groups[tab].map(([name, items], gi) => (
          <div key={`${tab}-${name}`} role="group" aria-label={t(name)} className={`flex gap-0.5 px-2 ${gi ? 'border-l border-edge' : ''}`}>
            {items.map((it) => (
              <button
                key={it.key}
                disabled={it.off}
                aria-pressed={it.on}
                title={it.keys ? `${t(it.key)} (${it.keys})` : t(it.key)}
                // Keep the text selection, which the markup buttons act on.
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  try {
                    await it.run()
                  } catch (e) {
                    console.warn(e)
                    toast(t('failed', (e as Error).message ?? String(e)), 'error')
                  }
                }}
                className={`flex min-w-15 flex-col items-center gap-1 rounded px-2 pt-1.5 pb-1 whitespace-nowrap disabled:opacity-35 ${it.on ? 'bg-accent-soft text-accent' : 'enabled:hover:bg-hover'}`}
              >
                <it.icon size={20} strokeWidth={1.6} aria-hidden />
                <span className="text-xs">{t(it.key)}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </header>
  )
}
