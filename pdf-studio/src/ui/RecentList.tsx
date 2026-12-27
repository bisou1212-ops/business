import { FileText, X } from 'lucide-react'
import { useT } from '../state/i18n'
import { keepRecent, useStore } from '../state/store'

/** Files used lately, newest first. */
export function RecentList({ onPick }: { onPick: (path: string) => void }) {
  const t = useT()
  const recent = useStore((s) => s.recent)
  if (!recent.length) return <p className="text-dim">{t('recentNone')}</p>
  return (
    <>
      <ul className="max-h-80 overflow-y-auto rounded border border-edge">
        {recent.map((path) => {
          const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
          return (
            <li key={path} className="flex items-center border-b border-edge last:border-b-0 hover:bg-hover">
              <button className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left" title={path} onClick={() => onPick(path)}>
                <FileText size={16} className="shrink-0 text-dim" />
                <span className="min-w-0">
                  <span className="block truncate">{path.slice(at + 1)}</span>
                  <span className="block truncate text-xs text-dim">{path.slice(0, at)}</span>
                </span>
              </button>
              <button className="icon-btn mr-1" aria-label={`${t('recentRemove')} ${path.slice(at + 1)}`} title={t('recentRemove')} onClick={() => keepRecent(recent.filter((p) => p !== path))}><X size={14} /></button>
            </li>
          )
        })}
      </ul>
      <button className="mt-2 text-dim underline hover:text-ink" onClick={() => keepRecent([])}>{t('recentClear')}</button>
    </>
  )
}
