import { memo } from 'react'
import { arrowHead, frameToView, lineEnds } from '../core/geometry'
import { fitCell } from '../core/blanks'
import { layoutText, LINE_HEIGHT } from '../core/textLayout'
import { layerOf, type Obj, type Page, type TextObj, totalRot, zOrder } from '../core/types'
import { markupLine, NOTE_SHAPE } from '../core/writer'
import { currentFonts } from '../services/fonts'
import { assets } from '../state/store'

export const fontNames = (o: Pick<TextObj, 'font' | 'bold'>) => (currentFonts()?.chain(o.font, o.bold) ?? []).map((f) => f.name)
export const measure = (o: TextObj) => layoutText(o.text, o.size, o.w, o.align, currentFonts()!.chain(o.font, o.bold))
/** Height follows the text. */
export const fitText = (o: TextObj): TextObj => {
  if (o.cell && o.cell.y === o.y && o.cell.size === o.size) {
    const main = currentFonts()!.chain(o.font, o.bold)[0]
    const [asc, desc] = [main.ascent / main.unitsPerEm, -main.descent / main.unitsPerEm]
    const cell = fitCell(o.cell, (size) => {
      const { height } = measure({ ...o, size })
      return { height, rows: Math.round(height / (size * LINE_HEIGHT)) }
    }, (LINE_HEIGHT - asc - desc) / 2 + asc)
    o = { ...o, cell, y: cell.y, size: cell.size }
  }
  return { ...o, h: measure(o).height }
}

/** Screen version of `drawing()` in core/writer.ts. Coordinates are in the object's own frame. */
export const Shape = memo(function Shape({ o, hideText }: { o: Obj; hideText?: boolean }) {
  switch (o.type) {
    case 'text':
      if (hideText || !currentFonts()) return null
      return (
        <g className="added-text" fill={o.color} opacity={o.opacity} fontSize={o.size}>
          {measure(o).runs.map((r, i) => (
            <text key={i} x={o.x + r.x} y={o.y + r.baseline} fontFamily={r.font.name} xmlSpace="preserve">
              {r.text}
            </text>
          ))}
        </g>
      )
    case 'image':
      return <image href={assets.get(o.asset)?.url} x={o.x} y={o.y} width={o.w} height={o.h} preserveAspectRatio="none" opacity={o.opacity} />
    case 'field': {
      const label = o.kind === 'check' ? '' : o.value || o.name
      const size = Math.min(o.size || 12, o.h * 0.75, 14)
      return (
        <g data-field={o.name}>
          <title>{o.name}</title>
          <rect x={o.x} y={o.y} width={o.w} height={o.h} fill="#1971c2" fillOpacity={0.13} stroke="#1971c2" strokeWidth={0.75} strokeDasharray={o.border ? undefined : '3 2'} />
          {o.kind === 'check' && o.value && <path d={`M ${o.x + o.w * 0.22} ${o.y + o.h * 0.5} L ${o.x + o.w * 0.42} ${o.y + o.h * 0.72} L ${o.x + o.w * 0.78} ${o.y + o.h * 0.26}`} fill="none" stroke="#111" strokeWidth={Math.min(o.w, o.h) * 0.11} />}
          <svg x={o.x} y={o.y} width={o.w} height={o.h}>
            <text x={3} y={o.multiline ? size : o.h / 2 + size * 0.36} fontSize={size} fill={o.value ? '#111' : '#1864ab'} opacity={o.value ? 1 : 0.8}>{label}</text>
          </svg>
          {o.kind === 'list' && <path d={`M ${o.x + o.w - 11} ${o.y + o.h / 2 - 2} h 7 l -3.5 4 z`} fill="#1864ab" />}
        </g>
      )
    }
    case 'redact':
      return (
        <g className="redact-mark">
          <title>{o.text}</title>
          <rect x={o.x} y={o.y} width={o.w} height={o.h} fill="#d92d20" fillOpacity={0.22} stroke="#d92d20" strokeWidth={1} />
        </g>
      )
    case 'highlight':
      return (
        <g fill={o.color} opacity={o.opacity}>
          {o.rects.map(([x, y, w, h], i) => (
            <rect key={i} x={x} y={y} width={w} height={h} />
          ))}
        </g>
      )
    case 'underline':
    case 'strikeout':
      return (
        <g stroke={o.color} opacity={o.opacity}>
          {o.rects.map(([x, y, w, h], i) => {
            const ly = markupLine(o.type, y, h)
            return <line key={i} x1={x} x2={x + w} y1={ly} y2={ly} strokeWidth={Math.max(0.6, h * 0.06)} />
          })}
        </g>
      )
    case 'note':
      return (
        <g opacity={o.opacity} stroke="#333" strokeWidth={0.8}>
          <title>{o.text}</title>
          <polygon points={NOTE_SHAPE(o.x, o.y).join(' ')} fill={o.color} />
          {[6, 9.5].map((d) => (
            <line key={d} x1={o.x + 4} x2={o.x + 16} y1={o.y + d} y2={o.y + d} />
          ))}
        </g>
      )
    case 'rect':
    case 'ellipse': {
      const paint = { fill: o.fill ?? 'none', stroke: o.stroke || !o.fill ? o.color : 'none', strokeWidth: o.stroke, opacity: o.opacity }
      return o.type === 'rect' ? (
        <rect x={o.x} y={o.y} width={o.w} height={o.h} {...paint} />
      ) : (
        <ellipse cx={o.x + o.w / 2} cy={o.y + o.h / 2} rx={o.w / 2} ry={o.h / 2} {...paint} />
      )
    }
    case 'line':
    case 'arrow': {
      const [a, b] = lineEnds(o)
      const head = o.type === 'arrow' ? arrowHead(a, b, o.stroke) : null
      return (
        <g fill="none" stroke={o.color} strokeWidth={o.stroke} strokeLinecap="round" strokeLinejoin="round" opacity={o.opacity}>
          <polyline points={[a, b].join(' ')} />
          {head && <polyline points={[head[0], b, head[1]].join(' ')} />}
        </g>
      )
    }
    case 'ink':
    case 'signature':
      return (
        <g fill="none" stroke={o.color} strokeWidth={o.stroke} strokeLinecap="round" strokeLinejoin="round" opacity={o.opacity}>
          {o.paths.map((path, i) => {
            const pts = path.map(([x, y]) => `${o.x + x * o.w},${o.y + y * o.h}`)
            return <polyline key={i} points={(pts.length > 1 ? pts : [pts[0], pts[0]]).join(' ')} />
          })}
        </g>
      )
  }
})

export const frameTransform = (o: Obj, p: Page) => `matrix(${frameToView(o.frame, totalRot(p), p.width, p.height).join(' ')})`

/** All added objects of a page, not interactive. Highlights get a layer of their own to blend with the page. */
export function StaticObjects({ page, w, h }: { page: Page; w: number; h: number }) {
  return [0, 1, 2].map((n) => {
    const objs = zOrder(page.objects).filter((o) => layerOf(o) === n)
    return objs.length ? (
      <svg key={n} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 size-full" style={n === 1 ? { mixBlendMode: 'multiply' } : undefined}>
        {objs.map((o) => (
          <g key={o.id} transform={frameTransform(o, page)}>
            <Shape o={o} />
          </g>
        ))}
      </svg>
    ) : null
  })
}
