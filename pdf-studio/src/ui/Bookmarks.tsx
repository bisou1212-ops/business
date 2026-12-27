import { ArrowDown, ArrowUp, BookmarkPlus, ChevronDown, ChevronRight, IndentDecrease, IndentIncrease, LocateFixed, type LucideIcon, Pencil, Trash2, Wand2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type Bookmark, type Drop, hasChildren, moveTo, parentOf } from '../core/bookmarks'
import * as act from '../state/actions'
import { useT } from '../state/i18n'
import { type Doc, editBookmarks, patchDoc, set, useStore } from '../state/store'

const ROW = 28
const DRAG = 'application/x-pdf-studio-bookmark'

export function Bookmarks({ doc }: { doc: Doc }) {
  const t = useT()
  const naming = useStore((s) => s.naming)
  const box = useRef<HTMLDivElement>(null)
  const dragged = useRef<string | null>(null)
  const [view, setView] = useState({ top: 0, h: 600 })
  const [drop, setDrop] = useState<{ id: string; where: Drop } | null>(null)
  const { bookmarks: list, folded, locked } = doc
  const numbers = useMemo(() => new Map(doc.pages.map((p, i) => [p.id, i + 1])), [doc.pages])
  const isFolded = (b: Bookmark) => folded[b.id] ?? !!b.closed
  const rows = useMemo(() => {
    const out: { b: Bookmark; i: number; more: boolean }[] = []
    let hide = Infinity
    list.forEach((b, i) => {
      if (b.depth > hide) return
      const more = hasChildren(list, i)
      hide = more && (folded[b.id] ?? !!b.closed) ? b.depth : Infinity
      out.push({ b, i, more })
    })
    return out
  }, [list, folded])
  const chosen = list.find((b) => b.id === doc.bookmark) ?? null
  const at = rows.findIndex((r) => r.b.id === doc.bookmark)

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setView({ top: el.scrollTop, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // Whatever hides the selected one is unfolded when it was moved or made there.
  useEffect(() => {
    const i = list.findIndex((b) => b.id === doc.bookmark)
    if (i < 0) return
    const open: Record<string, boolean> = {}
    for (let k = parentOf(list, i); k >= 0; k = parentOf(list, k)) if (isFolded(list[k])) open[list[k].id] = false
    if (Object.keys(open).length) patchDoc(doc.id, { folded: { ...folded, ...open } })
  }, [list, doc.bookmark])
  useEffect(() => {
    const el = box.current!
    if (at < 0) return
    if (at * ROW < el.scrollTop) el.scrollTop = at * ROW
    else if ((at + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (at + 1) * ROW - el.clientHeight
  }, [at, doc.id])

  const fold = (b: Bookmark, shut: boolean) => patchDoc(doc.id, (d) => ({
    folded: { ...d.folded, [b.id]: shut },
    // Not left selected out of sight.
    ...(shut && at >= 0 && isBelow(list, b.id, doc.bookmark!) && { bookmark: b.id }),
  }))

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as Element).tagName === 'INPUT') return
    const row = rows[at]
    const go = (k: number) => rows[k] && act.openBookmark(rows[k].b)
    const move = e.ctrlKey || e.metaKey
    const run: Record<string, () => unknown> = move
      ? row && !locked
        ? { ArrowUp: () => act.stepBookmark(row.b.id, 'up'), ArrowDown: () => act.stepBookmark(row.b.id, 'down'), ArrowLeft: () => act.stepBookmark(row.b.id, 'out'), ArrowRight: () => act.stepBookmark(row.b.id, 'in') }
        : {}
      : {
          ArrowDown: () => go(Math.min(rows.length - 1, at + 1)),
          ArrowUp: () => go(Math.max(0, at - 1)),
          Home: () => go(0),
          End: () => go(rows.length - 1),
          ...(row && {
            Enter: () => act.openBookmark(row.b),
            ArrowRight: () => (row.more && isFolded(row.b) ? fold(row.b, false) : row.more && go(at + 1)),
            ArrowLeft: () => (row.more && !isFolded(row.b) ? fold(row.b, true) : go(rows.findIndex((r) => r.i === parentOf(list, row.i)))),
            Escape: () => patchDoc(doc.id, { bookmark: null }),
            ...(!locked && { F2: () => set({ naming: row.b.id }), Delete: () => act.removeBookmark(row.b.id) }),
          }),
        }
    if (!run[e.key]) return
    run[e.key]()
    e.preventDefault()
    e.stopPropagation()
  }

  const tool = (label: string, Icon: LucideIcon, run: (b: Bookmark) => void) => (
    <button className="icon-btn" aria-label={label} title={label} disabled={!chosen} onClick={() => run(chosen!)}><Icon size={15} /></button>
  )
  const first = Math.max(0, Math.floor(view.top / ROW) - 4)
  const shown = rows.slice(first, Math.ceil((view.top + view.h) / ROW) + 4)

  return (
    <>
      {!locked && (
        <div className="shrink-0 border-b border-edge p-1.5">
          <div className="flex gap-1">
            <button className="btn !px-2 !py-1" title="Ctrl+B" onMouseDown={(e) => e.preventDefault()} onClick={act.addBookmark}><BookmarkPlus size={15} />{t('bookmarkAddShort')}</button>
            <button className="btn !px-2 !py-1" onClick={act.findBookmarks}><Wand2 size={15} />{t('headings')}</button>
          </div>
          <div role="toolbar" aria-label={t('bookmarks')} className="mt-1 flex justify-between">
            {tool(t('bookmarkRename'), Pencil, (b) => set({ naming: b.id }))}
            {tool(t('bookmarkUp'), ArrowUp, (b) => act.stepBookmark(b.id, 'up'))}
            {tool(t('bookmarkDown'), ArrowDown, (b) => act.stepBookmark(b.id, 'down'))}
            {tool(t('bookmarkOut'), IndentDecrease, (b) => act.stepBookmark(b.id, 'out'))}
            {tool(t('bookmarkIn'), IndentIncrease, (b) => act.stepBookmark(b.id, 'in'))}
            {tool(t('bookmarkAim'), LocateFixed, (b) => act.aimBookmark(b.id))}
            {tool(t('bookmarkDelete'), Trash2, (b) => act.removeBookmark(b.id))}
          </div>
        </div>
      )}
      <div
        ref={box}
        role="tree"
        aria-label={t('bookmarks')}
        aria-activedescendant={at >= 0 ? `bm-${doc.bookmark}` : undefined}
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-y-auto outline-offset-[-2px]"
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}
        onKeyDown={onKey}
        onClick={(e) => e.target === e.currentTarget && patchDoc(doc.id, { bookmark: null })}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}
      >
        {!list.length && <p className="p-3 text-dim text-pretty">{t(locked ? 'bookmarksEmptyLocked' : 'bookmarksEmpty')}</p>}
        <div role="presentation" style={{ height: rows.length * ROW }}>
          {shown.map(({ b, more }, k) => {
            const page = b.page === null ? undefined : numbers.get(b.page)
            const on = b.id === doc.bookmark
            const mark = drop?.id === b.id ? drop.where : null
            return (
              <div
                key={b.id}
                id={`bm-${b.id}`}
                role="treeitem"
                aria-level={b.depth + 1}
                aria-selected={on}
                aria-expanded={more ? !isFolded(b) : undefined}
                aria-label={b.title}
                title={page || b.url ? (b.url ?? b.title) : `${b.title} (${t('bookmarkNowhere')})`}
                draggable={!locked && naming !== b.id}
                className={`absolute inset-x-1 flex cursor-pointer items-center gap-0.5 rounded pr-2 ${mark === 'inside' ? 'outline-2 outline-accent' : ''} ${on ? 'bg-accent-soft' : 'hover:bg-hover'}`}
                style={{ top: (first + k) * ROW, height: ROW, paddingLeft: Math.min(b.depth, 8) * 14 }}
                onClick={() => naming !== b.id && act.openBookmark(b)}
                onDoubleClick={() => !locked && set({ naming: b.id })}
                onDragStart={(e) => {
                  dragged.current = b.id
                  e.dataTransfer.setData(DRAG, b.id)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragEnd={() => { dragged.current = null; setDrop(null) }}
                onDragOver={(e) => {
                  if (!dragged.current || !e.dataTransfer.types.includes(DRAG)) return
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  const y = (e.clientY - r.top) / r.height
                  const where: Drop = y < 0.28 ? 'before' : y > 0.72 && !(more && !isFolded(b)) ? 'after' : 'inside'
                  if (moveTo(list, dragged.current, b.id, where) === list) return setDrop(null)
                  e.preventDefault()
                  setDrop({ id: b.id, where })
                }}
                onDrop={(e) => {
                  const id = dragged.current
                  if (!id || !drop) return
                  e.preventDefault()
                  e.stopPropagation()
                  editBookmarks((now) => moveTo(now, id, drop.id, drop.where))
                  patchDoc(doc.id, { bookmark: id })
                  setDrop(null)
                }}
              >
                {more ? (
                  <button tabIndex={-1} className="icon-btn !size-5 shrink-0" aria-label={`${t(isFolded(b) ? 'bookmarkUnfold' : 'bookmarkFold')} ${b.title}`} onClick={(e) => { e.stopPropagation(); fold(b, !isFolded(b)) }}>
                    {isFolded(b) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                ) : <span className="w-5 shrink-0" />}
                {naming === b.id ? <Name b={b} done={() => box.current?.focus()} /> : (
                  <span className={`min-w-0 flex-1 truncate ${b.bold ? 'font-semibold' : ''} ${b.italic ? 'italic' : ''} ${page || b.url || more ? '' : 'text-dim'}`}>{b.title || '-'}</span>
                )}
                {page && <span className="shrink-0 pl-1 text-dim tabular-nums">{page}</span>}
                {(mark === 'before' || mark === 'after') && <span className="pointer-events-none absolute inset-x-0 h-[3px] rounded bg-accent" style={mark === 'before' ? { top: -1 } : { bottom: -1 }} />}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

const isBelow = (list: Bookmark[], top: string, id: string) => {
  for (let k = parentOf(list, list.findIndex((b) => b.id === id)); k >= 0; k = parentOf(list, k)) if (list[k].id === top) return true
  return false
}

function Name({ b, done }: { b: Bookmark; done: () => void }) {
  const t = useT()
  const over = useRef(false)
  const finish = (value: string | null, focus: boolean) => {
    if (over.current) return
    over.current = true
    if (value === null) set({ naming: null })
    else act.renameBookmark(b.id, value)
    if (focus) done()
  }
  return (
    <input
      autoFocus
      aria-label={t('bookmarkName')}
      className="field min-w-0 flex-1 !px-1 !py-0"
      defaultValue={b.title}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value, true)
        if (e.key === 'Escape') finish(null, true)
        // Saving takes the name as it is typed.
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') finish(e.currentTarget.value, true)
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    />
  )
}
