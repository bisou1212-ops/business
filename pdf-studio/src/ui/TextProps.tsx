import { AlignCenter, ArrowDownToLine, AlignCenterVertical, AlignEndVertical, AlignJustify, AlignLeft, AlignRight, AlignStartVertical, Bold, Check, Italic, RotateCcw, Trash2, WrapText } from 'lucide-react'
import type { LineStyle, PageText } from '../core/pageText'
import type { PdfFont } from '../core/pdfFont'
import { bundledFonts, type EditStyle, type TextEdit } from '../core/textEdit'
import { canAskForFonts } from '../services/platform'
import { type Key, useT } from '../state/i18n'
import { NumberField } from './Inspector'

const NAMES: Record<(typeof bundledFonts)[number], Key> = { sans: 'sans', 'sans-bold': 'sansBold', serif: 'serif', 'serif-bold': 'serifBold' }
const ANCHORS = [['left', AlignStartVertical, 'anchorLeft'], ['center', AlignCenterVertical, 'anchorCenter'], ['right', AlignEndVertical, 'anchorRight']] as const
const ALIGNS = [['left', AlignLeft, 'alignLeft'], ['center', AlignCenter, 'alignCenter'], ['right', AlignRight, 'alignRight'], ['justify', AlignJustify, 'alignJustify']] as const

interface Props {
  text: PageText
  style: EditStyle
  original: LineStyle
  own: PdfFont | undefined
  anchor: TextEdit['anchor']
  partial: boolean
  changed: boolean
  /** Runs into other text of the page. */
  crowded: boolean
  /** Whether what follows moves down, null for a single line. */
  push: boolean | null
  noRoom: boolean
  onPush: () => void
  /** Line spacing in percent of the letter size, null for a single line. */
  leading: number | null
  canToggle: boolean
  onToggle: () => void
  onLeading: (n: number) => void
  substituted: string[]
  missing: string[]
  onPatch: (p: Partial<Omit<EditStyle, 'from'>>) => void
  onAnchor: (a: TextEdit['anchor']) => void
  onReset: () => void
  onDelete: () => void
  onDone: () => void
  onFindFont: () => void
}

/** The small window next to the line being edited. */
export function TextProps({ text, style, original, own, anchor, partial, changed, crowded, push, noRoom, onPush, leading, canToggle, onToggle, onLeading, substituted, missing, onPatch, onAnchor, onReset, onDelete, onDone, onFindFont }: Props) {
  const t = useT()
  // One entry per typeface, even when the file stores it in several pieces.
  const fonts = text.fonts.filter((f, i, all) => f.ok && (f.id === style.font || (f.name !== own?.name && all.findIndex((x) => x.ok && x.name === f.name) === i)))
  const button = (label: string, on: boolean, icon: React.ReactNode, run: () => void, off = false) => (
    <button type="button" aria-label={label} title={label} aria-pressed={on} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run} className={`icon-btn ${on ? 'bg-accent-soft text-accent' : ''}`}>
      {icon}
    </button>
  )
  const plain = (label: string, icon: React.ReactNode, run: () => void, off = false, extra = '') => (
    <button type="button" aria-label={label} title={label} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run} className={`icon-btn ${extra}`}>
      {icon}
    </button>
  )
  return (
    <div role="toolbar" aria-label={t('textProps')} className="grid w-90 grid-cols-[minmax(0,1fr)] gap-1.5 rounded-lg border border-edge bg-panel p-2 text-ink shadow-lg">
      <div className="flex items-center gap-1">
        <select aria-label={t('font')} title={own?.name} className="field min-w-0 flex-1" value={style.font} onChange={(e) => onPatch({ font: e.target.value })}>
          <optgroup label={t('docFonts')}>{fonts.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>
          <optgroup label={t('appFonts')}>{bundledFonts.map((k) => <option key={k} value={k}>{t(NAMES[k])}</option>)}</optgroup>
        </select>
        <div className="w-15"><NumberField label={t('size')} value={style.size} min={1} max={500} onChange={(size) => onPatch({ size })} /></div>
        <input type="color" aria-label={t('color')} title={t('color')} value={style.color ?? original.color ?? '#000000'} onChange={(e) => onPatch({ color: e.target.value })} className="size-7 shrink-0 cursor-pointer rounded border border-edge bg-transparent p-0.5" />
      </div>
      <div className="flex items-center gap-0.5">
        {button(own?.bold ? t('alreadyBold') : t('bold'), style.bold || !!own?.bold, <Bold size={15} />, () => onPatch({ bold: !style.bold }), own?.bold)}
        {button(own?.italic ? t('alreadyItalic') : t('italic'), style.italic || !!own?.italic, <Italic size={15} />, () => onPatch({ italic: !style.italic }), own?.italic)}
        <div className="mx-1 w-15 shrink-0" title={t('tracking')}><NumberField label={t('tracking')} value={style.tracking * 100} min={-50} max={300} onChange={(n) => onPatch({ tracking: n / 100 })} /></div>
        {(leading === null ? ANCHORS : ALIGNS).map(([a, Icon, label]) => <span key={a}>{button(t(label), anchor === a, <Icon size={15} />, () => onAnchor(a))}</span>)}
        <span className="min-w-0 flex-1" />
        {plain(t('resetLine'), <RotateCcw size={15} />, onReset, !changed)}
        {plain(t(leading === null ? 'deleteLine' : 'deleteParagraph'), <Trash2 size={15} />, onDelete, false, 'text-danger')}
        {plain(t('done'), <Check size={17} />, onDone, false, 'text-accent')}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-pressed={leading !== null} title={t(canToggle ? 'paragraphTip' : 'paragraphLocked')} disabled={!canToggle} onMouseDown={(e) => e.preventDefault()} onClick={onToggle} className={`flex h-7 items-center gap-1 rounded px-1.5 text-xs disabled:opacity-50 ${leading === null ? 'hover:bg-accent-soft' : 'bg-accent-soft text-accent'}`}>
          <WrapText size={15} />{t('paragraph')}
        </button>
        {leading !== null && <label className="flex items-center gap-1 text-xs text-dim">{t('leading')}<span className="w-16"><NumberField label={t('leading')} value={Math.round(leading)} min={50} max={500} onChange={onLeading} /></span></label>}
        {push !== null && button(t('push'), push, <ArrowDownToLine size={15} />, onPush)}
        <span className="min-w-0 flex-1 truncate text-right text-xs text-dim">{t(partial ? 'onSelection' : leading === null ? 'wholeLine' : 'wholeParagraph')}</span>
      </div>
      {noRoom && push && <p role="alert" className="text-xs text-danger">{t('noRoom')}</p>}
      {crowded && !(noRoom && push) && <p role="alert" className="text-xs text-danger">{t('crowded')}</p>}
      {substituted.length > 0 && (
        <p role="status" className="text-xs break-words">
          {t('substituted', substituted.join(' '))}
          {canAskForFonts && <button type="button" className="ml-1 text-accent underline" onMouseDown={(e) => e.preventDefault()} onClick={onFindFont}>{t('findFont')}</button>}
        </p>
      )}
      {missing.length > 0 && <p role="alert" className="text-xs text-danger">{t('missingChars', missing.join(' '))}</p>}
    </div>
  )
}
