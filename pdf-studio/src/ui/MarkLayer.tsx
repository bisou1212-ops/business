import { markObjects } from '../core/marks'
import { rotatedSize } from '../core/geometry'
import { type Page, type TextObj, totalRot } from '../core/types'
import { currentFonts } from '../services/fonts'
import { editMarks } from '../state/actions'
import { tr } from '../state/i18n'
import { useStore } from '../state/store'
import { Shape } from './Shape'

const cache = new WeakMap<Page[], Map<string, TextObj[]>>()
/** Marks of all pages, worked out once for each state of the document. */
export function marksIn(pages: Page[], page: Page): TextObj[] {
  const fonts = currentFonts()
  if (!page.marks || !fonts) return []
  let all = cache.get(pages)
  if (!all) cache.set(pages, (all = new Map()))
  let mine = all.get(page.id)
  if (!mine) {
    const i = pages.findIndex((p) => p.id === page.id)
    all.set(page.id, (mine = i < 0 ? [] : markObjects(pages, i, fonts.chain)))
  }
  return mine
}

/** Headers, footers and page numbers on the screen. A double click opens their settings. */
export function MarkLayer({ page, pages, active }: { page: Page; pages: Page[]; active?: boolean }) {
  const on = useStore((s) => !!active && s.tool === 'select' && !s.placing)
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const list = marksIn(pages, page)
  if (!list.length) return null
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 size-full">
      {list.map((o) => (
        <g key={o.id} data-mark={o.text} style={{ pointerEvents: on ? 'all' : 'none', cursor: on ? 'pointer' : undefined }} onDoubleClick={() => void editMarks('text')}>
          {on && <title>{tr('marksTip')}</title>}
          <Shape o={o} />
        </g>
      ))}
    </svg>
  )
}
