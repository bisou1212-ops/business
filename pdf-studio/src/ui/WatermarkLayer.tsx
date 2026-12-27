import { memo, useId } from 'react'
import { rotatedSize } from '../core/geometry'
import { type Page, totalRot } from '../core/types'
import { bodyOf, spots } from '../core/watermark'
import { currentFonts } from '../services/fonts'
import { assets } from '../state/store'

/** The watermark of a page on the screen. */
export const WatermarkLayer = memo(function WatermarkLayer({ page }: { page: Page }) {
  const id = useId()
  const fonts = currentFonts()
  const w = page.watermark
  const body = w && fonts && bodyOf(w, fonts.chain)
  if (!body) return null
  const [W, H] = rotatedSize(totalRot(page), page.width, page.height)
  return (
    <svg data-watermark={w.kind === 'text' ? w.text : 'image'} viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 size-full overflow-hidden select-none" opacity={w.opacity} aria-hidden>
      <defs>
        {'asset' in body ? (
          <image id={id} href={assets.get(body.asset)?.url} width={body.w} height={body.h} preserveAspectRatio="none" />
        ) : (
          <g id={id} className="added-text" fill={w.color} fontSize={body.size}>
            {body.runs.map((r, i) => <text key={i} x={r.x} y={r.baseline} fontFamily={r.font.name} xmlSpace="preserve">{r.text}</text>)}
          </g>
        )}
      </defs>
      {spots(w, body, page).map((m, i) => <use key={i} href={`#${id}`} transform={`matrix(${m.join(' ')})`} />)}
    </svg>
  )
})
