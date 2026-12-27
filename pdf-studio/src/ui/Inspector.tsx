import { shownSize } from '../core/trim'
import { AlignCenter, AlignLeft, AlignRight, Trash2 } from 'lucide-react'
import type { FieldObj, FontFamily, Obj, TextObj } from '../core/types'
import { isRead } from '../core/types'
import { type Key, useT } from '../state/i18n'
import { type Doc, pickTool, removeObject, selectObject, set, sources, type Style, updateObject, useStore } from '../state/store'
import { RedactPanel } from './RedactPanel'
import { fitText, measure } from './Shape'

const PALETTE = ['#111827', '#d92d20', '#e8590c', '#ffd400', '#2f9e44', '#1971c2', '#7a5195', '#ffffff']

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[76px_1fr] items-center gap-2">
      <span className="text-dim">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function ColorPick({ value, onChange, none }: { value: string | null; onChange: (c: string | null) => void; none?: string }) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-1">
      {none && (
        <button onClick={() => onChange(null)} aria-pressed={!value} className={`rounded border px-1.5 text-xs ${value ? 'border-edge' : 'border-accent text-accent'}`}>
          {none}
        </button>
      )}
      {PALETTE.map((c) => (
        <button key={c} aria-label={c} aria-pressed={value === c} onClick={() => onChange(c)} className={`size-5 rounded-full border border-edge ${value === c ? 'outline-2 outline-offset-1 outline-accent' : ''}`} style={{ background: c }} />
      ))}
      <input type="color" aria-label={t('color')} value={value ?? '#ffffff'} onChange={(e) => onChange(e.target.value)} className="h-5 w-7 cursor-pointer rounded border border-edge bg-transparent p-0" />
    </div>
  )
}

function Range({ label, min, max, step, value, unit, onChange }: { label: string; min: number; max: number; step: number; value: number; unit: string; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center gap-2">
      <input type="range" aria-label={label} {...{ min, max, step, value }} onChange={(e) => onChange(+e.target.value)} className="min-w-0 flex-1 accent-accent" />
      <span className="w-10 text-right tabular-nums">{value}{unit}</span>
    </div>
  )
}

function TextControls({ v, onChange }: { v: Pick<TextObj, 'font' | 'size' | 'bold'>; onChange: (p: Partial<Pick<TextObj, 'font' | 'size' | 'bold'>>) => void }) {
  const t = useT()
  return (
    <>
      <Row label={t('font')}>
        <div className="flex gap-1">
          <select aria-label={t('font')} className="field" value={v.font} onChange={(e) => onChange({ font: e.target.value as FontFamily })}>
            <option value="sans">{t('sans')}</option>
            <option value="serif">{t('serif')}</option>
          </select>
          <button aria-pressed={v.bold} aria-label={t('bold')} title={t('bold')} onClick={() => onChange({ bold: !v.bold })} className={`icon-btn border border-edge font-bold ${v.bold ? 'bg-accent-soft text-accent' : ''}`}>
            B
          </button>
        </div>
      </Row>
      <Row label={t('size')}>
        <NumberField label={t('size')} value={v.size} min={4} max={300} onChange={(size) => onChange({ size })} />
      </Row>
    </>
  )
}

export function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const commit = (el: HTMLInputElement) => {
    const n = Number(el.value)
    if (el.value === '' || !Number.isFinite(n)) return void (el.value = String(+value.toFixed(1)))
    const v = Math.min(max, Math.max(min, n))
    el.value = String(+v.toFixed(1))
    if (Math.abs(v - value) > 0.05) onChange(v)
  }
  return (
    <input
      key={value}
      type="number"
      aria-label={label}
      className="field tabular-nums"
      defaultValue={+value.toFixed(1)}
      min={min}
      max={max}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget)}
    />
  )
}

export function Inspector({ doc }: { doc: Doc }) {
  const t = useT()
  const page = doc.pages.find((p) => p.id === doc.object?.page)
  const o = page?.objects.find((x) => x.id === doc.object?.id)
  return (
    <aside aria-label={t('inspector')} className="flex h-full w-66 shrink-0 flex-col gap-3 overflow-y-auto border-l border-edge bg-panel p-3">
      {page && o ? <ObjectPanel key={o.id} o={o} page={page.id} /> : <ToolPanel doc={doc} />}
    </aside>
  )
}

function ObjectPanel({ o, page }: { o: Obj; page: string }) {
  const t = useT()
  const patch = (p: Partial<Obj>, merge?: string) => updateObject(page, o.id, p, merge && `${merge}:${o.id}`)
  const patchText = (p: Partial<TextObj>) => {
    const next = fitText({ ...(o as TextObj), ...p })
    patch({ ...p, h: next.h, y: next.y, size: next.size, cell: next.cell } as Partial<Obj>)
    if ('font' in p || 'size' in p || 'bold' in p) set((s) => ({ style: { ...s.style, font: next.font, size: 'size' in p ? next.size : s.style.size, sized: s.style.sized || 'size' in p, bold: next.bold } }))
  }
  const missing = o.type === 'text' ? measure(o).missing : []
  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t(o.type)}</h2>
        <button className="icon-btn text-danger" aria-label={t('delete')} title={`${t('delete')} (Delete)`} onClick={() => removeObject(page, o.id)}>
          <Trash2 size={16} />
        </button>
      </div>
      {o.type === 'redact' && <><p className="text-dim">{t('redactMark')}</p>{o.text && <p className="break-all">{o.text}</p>}<button className="btn" onClick={() => pickTool('redact')}>{t('redactBack')}</button></>}
      {o.type === 'field' && <FieldControls o={o} patch={patch} />}
      {o.type === 'note' && (
        <textarea
          autoFocus
          aria-label={t('content')}
          className="field min-h-28 resize-y"
          placeholder={t('notePlaceholder')}
          value={o.text}
          onChange={(e) => patch({ text: e.target.value }, 'note')}
          onKeyDown={(e) => e.key === 'Escape' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
        />
      )}
      {o.type === 'text' && (
        <>
          {missing.length > 0 && <p className="rounded bg-hover p-2 text-danger">{t('missingChars', missing.join(' '))}</p>}
          <TextControls v={o} onChange={patchText} />
          <Row label={t('align')}>
            <div className="flex gap-1">
              {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([a, Icon]) => (
                <button key={a} className={`icon-btn ${o.align === a ? 'bg-accent-soft text-accent' : ''}`} aria-pressed={o.align === a} aria-label={t(a)} title={t(a)} onClick={() => patch({ align: a })}>
                  <Icon size={16} />
                </button>
              ))}
            </div>
          </Row>
        </>
      )}
      {'color' in o && (
        <Row label={t('color')}>
          <ColorPick value={o.color} onChange={(c) => patch({ color: c! }, 'color')} />
        </Row>
      )}
      {'fill' in o && (
        <Row label={t('fill')}>
          <ColorPick value={o.fill} none={t('none')} onChange={(fill) => patch({ fill }, 'fill')} />
        </Row>
      )}
      {'stroke' in o && (
        <Row label={t('thickness')}>
          <Range label={t('thickness')} min={0.5} max={12} step={0.5} unit="" value={o.stroke} onChange={(stroke) => patch({ stroke }, 'stroke')} />
        </Row>
      )}
      {o.type !== 'field' && <Row label={t('opacity')}>
        <Range label={t('opacity')} min={10} max={100} step={5} unit="%" value={Math.round(o.opacity * 100)} onChange={(n) => patch({ opacity: n / 100 }, 'opacity')} />
      </Row>}
      {!('rects' in o) && o.type !== 'note' && (
        <>
          <h3 className="border-t border-edge pt-3 text-dim">{t('position')}</h3>
          <div className="grid grid-cols-2 gap-2">
            {(['x', 'y', 'w', 'h'] as const).map((k) => (
              <label key={k} className="flex items-center gap-1.5">
                <span className="w-3 text-dim uppercase">{k}</span>
                {k === 'h' && o.type === 'text' ? (
                  <span className="px-2 tabular-nums">{o.h.toFixed(1)}</span>
                ) : (
                  <NumberField label={k.toUpperCase()} value={o[k]} min={k === 'w' || k === 'h' ? (o.type === 'line' || o.type === 'arrow' ? 0 : 6) : -5000} max={10000} onChange={(n) => (o.type === 'text' ? patchText({ [k]: n }) : patch({ [k]: n }))} />
                )}
              </label>
            ))}
          </div>
        </>
      )}
    </>
  )
}

function FieldControls({ o, patch }: { o: FieldObj; patch: (p: Partial<FieldObj>, merge?: string) => void }) {
  const t = useT()
  const box = (k: 'multiline' | 'required' | 'border', label: string) => (
    <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={o[k]} onChange={(e) => patch({ [k]: e.target.checked })} />{label}</label>
  )
  return (
    <>
      <p className="text-dim">{t(`field_${o.kind}`)}</p>
      <label className="grid gap-1"><span className="text-dim">{t('fieldName')}</span>
        <input className="field" value={o.name} onChange={(e) => patch({ name: e.target.value }, 'name')} /></label>
      {o.kind === 'list' && (
        <label className="grid gap-1"><span className="text-dim">{t('fieldOptions')}</span>
          <textarea className="field min-h-24 resize-y" value={o.options.join('\n')} onChange={(e) => patch({ options: e.target.value.split('\n') }, 'options')} /></label>
      )}
      {o.kind === 'check' ? (
        <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent" checked={!!o.value} onChange={(e) => patch({ value: e.target.checked ? 'Yes' : '' })} />{t('fieldChecked')}</label>
      ) : (
        <label className="grid gap-1"><span className="text-dim">{t('fieldValue')}</span>
          {o.kind === 'list' ? (
            <select className="field" value={o.options.includes(o.value) ? o.value : ''} onChange={(e) => patch({ value: e.target.value })}>
              <option value="">{t('none')}</option>
              {[...new Set(o.options.filter((x) => x.trim()))].map((x) => <option key={x}>{x}</option>)}
            </select>
          ) : o.multiline ? (
            <textarea className="field min-h-16 resize-y" value={o.value} onChange={(e) => patch({ value: e.target.value }, 'value')} />
          ) : (
            <input className="field" value={o.value} onChange={(e) => patch({ value: e.target.value }, 'value')} />
          )}
        </label>
      )}
      {o.kind !== 'check' && <Row label={t('size')}><div className="flex items-center gap-2">
        <label className="flex shrink-0 items-center gap-1"><input type="checkbox" className="accent-accent" checked={!o.size} onChange={(e) => patch({ size: e.target.checked ? 0 : 11 })} />{t('fieldAuto')}</label>
        {o.size > 0 && <NumberField label={t('size')} value={o.size} min={4} max={100} onChange={(size) => patch({ size })} />}
      </div></Row>}
      {o.kind === 'text' && box('multiline', t('fieldMultiline'))}
      {box('required', t('requiredField'))}
      {box('border', t('fieldBorder'))}
      <button className="btn" onClick={() => { pickTool('field'); set({ fieldKind: o.kind }) }}>{t('fieldMore')}</button>
    </>
  )
}

/** What there is to fill in, and what the form would do by itself elsewhere. */
function FormFacts({ doc }: { doc: Doc }) {
  const t = useT()
  const forms = [...new Set(doc.pages.map((p) => p.src))].flatMap((id) => (id && sources.get(id)?.form) || [])
  if (!forms.length) return null
  return (
    <>
      <p className="border-t border-edge pt-3 text-dim">{t('formFacts', forms.reduce((n, f) => n + f.fields.size, 0))}</p>
      {forms.some((f) => f.calculates) && <p className="rounded bg-hover p-2">{t('formCalculates')}</p>}
    </>
  )
}

const HINTS: Record<string, Key> = {
  highlight: 'hintMarkup', underline: 'hintMarkup', strikeout: 'hintMarkup', text: 'hintText', editText: 'hintEditText', editImage: 'hintEditImage', fillIn: 'hintFill', note: 'hintNote',
  rect: 'hintDraw', ellipse: 'hintDraw', line: 'hintDraw', arrow: 'hintDraw', ink: 'hintDraw', field: 'hintField',
}

/** Defaults for the active tool, or facts about the document when just selecting. */
function ToolPanel({ doc }: { doc: Doc }) {
  const t = useT()
  const { tool, style, placing } = useStore()
  const put = (p: Partial<Style>) => set((s) => ({ style: { ...s.style, ...p } }))
  if (tool === 'redact' && !placing) return <RedactPanel doc={doc} />
  const hint = placing ? 'hintPlace' : HINTS[tool]
  if (hint) {
    const name = placing ? placing.type : (tool as Key)
    return (
      <>
        <h2 className="text-sm font-semibold">{t(name)}</h2>
        <p className="text-dim">{t(hint)}</p>
        {tool === 'fillIn' && <FormFacts doc={doc} />}
        {!placing && (tool === 'text' || tool === 'fillIn') && (
          <>
            <TextControls v={style} onChange={(p) => put('size' in p ? { ...p, sized: true } : p)} />
            <Row label={t('color')}><ColorPick value={style.text} onChange={(c) => put({ text: c! })} /></Row>
          </>
        )}
        {!placing && (tool === 'highlight' || tool === 'note') && <Row label={t('color')}><ColorPick value={style.highlight} onChange={(c) => put({ highlight: c! })} /></Row>}
        {!placing && ['underline', 'strikeout', 'rect', 'ellipse', 'line', 'arrow', 'ink'].includes(tool) && (
          <Row label={t('color')}><ColorPick value={style.line} onChange={(c) => put({ line: c! })} /></Row>
        )}
        {!placing && ['rect', 'ellipse', 'line', 'arrow', 'ink'].includes(tool) && (
          <Row label={t('thickness')}><Range label={t('thickness')} min={0.5} max={12} step={0.5} unit="" value={style.stroke} onChange={(stroke) => put({ stroke })} /></Row>
        )}
        {!placing && (tool === 'rect' || tool === 'ellipse') && <Row label={t('fill')}><ColorPick value={style.fill} none={t('none')} onChange={(fill) => put({ fill })} /></Row>}
      </>
    )
  }
  const page = doc.pages[doc.current]
  const mm = (n: number) => Math.round((n * 25.4) / 72)
  const [w, h] = page ? shownSize(page) : [0, 0]
  return (
    <>
      <h2 className="text-sm font-semibold">{t('document')}</h2>
      <p className="break-all">{doc.name}</p>
      <Row label={t('pageCount')}>{doc.pages.length}</Row>
      <Row label={t('pageSize')}>{`${mm(w)} × ${mm(h)} mm`}</Row>
      <Row label={t('fileSecurity')}>{t(doc.password ? 'on' : 'off')}</Row>
      {!doc.locked && <FormFacts doc={doc} />}
      {!doc.locked && page && (
        <>
          <h3 className="border-t border-edge pt-3 font-semibold">{t('objectsOnPage')}</h3>
          {page.objects.some((o) => !isRead(o)) ? (
            <ul className="-mx-1">
              {page.objects.filter((o) => !isRead(o)).map((o) => (
                <li key={o.id}>
                  <button className="w-full truncate rounded px-1 py-1 text-left hover:bg-hover" onClick={() => selectObject({ page: page.id, id: o.id })}>
                    {t(o.type)}
                    {'text' in o && o.text && <span className="text-dim"> {o.text}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-dim">{t('nothingAdded')} {t('hintSelect')}</p>
          )}
        </>
      )}
    </>
  )
}
