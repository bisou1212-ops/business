import type { ReactNode } from 'react'
import { rotatedSize } from '../core/geometry'
import { shownBox } from '../core/trim'
import { type Page, totalRot } from '../core/types'

/** The whole page behind a window of its cropped size, which the parent has. `open`: nothing is cut off, for things that reach over the edge. */
export function Sheet({ page, px, open, children }: { page: Page; px: number; open?: boolean; children: ReactNode }) {
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const { x, y } = shownBox(page)
  return (
    <div className={`absolute inset-0 ${page.trim && !open ? 'overflow-clip' : ''}`}>
      <div className="absolute" style={page.trim ? { left: -x * px, top: -y * px, width: w * px, height: h * px } : { inset: 0 }}>{children}</div>
    </div>
  )
}

/** The edges of the whole page that are not shown, as a CSS clip. */
export function clipOf(page: Page) {
  if (!page.trim) return undefined
  const [w, h] = rotatedSize(totalRot(page), page.width, page.height)
  const b = shownBox(page)
  return `inset(${[b.y / h, 1 - (b.x + b.w) / w, 1 - (b.y + b.h) / h, b.x / w].map((v) => `${Math.max(0, v) * 100}%`).join(' ')})`
}
