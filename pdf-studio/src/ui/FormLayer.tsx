import { useEffect, useRef, useState } from 'react'
import { rotatedSize } from '../core/geometry'
import { type FieldValue, type Page, totalRot } from '../core/types'
import { type Field, hasForm, pageFields } from '../services/forms'
import { setField } from '../state/actions'
import { useT } from '../state/i18n'
import { useDoc, useStore } from '../state/store'

/** The fields of a form, over the page that shows what is in them. */
export function FormLayer({ page, px }: { page: Page; px: number }) {
  const [fields, setFields] = useState<Field[]>([])
  const tool = useStore((s) => s.tool)
  const placing = useStore((s) => s.placing)
  const locked = useDoc()!.locked
  const form = hasForm(page) && !locked
  const rotation = totalRot(page)
  useEffect(() => {
    if (!form) return setFields([])
    let gone = false
    pageFields(page).then((f) => !gone && setFields(f), (e) => console.warn(e))
    return () => void (gone = true)
    // Filling a field in does not move it.
  }, [form, page.src, page.index, rotation, page.edits, page.flow?.carry?.part, page.flow?.down, page.flow?.carry?.from])
  const [w, h] = rotatedSize(rotation, page.width, page.height)
  if (!form || (tool !== 'select' && tool !== 'fillIn') || placing) return null
  return (
    <div data-testid="form" className="pointer-events-none absolute inset-0">
      {fields.map((f) => (
        <div key={f.id} className="form-field" data-required={f.required || undefined} data-readonly={f.readOnly || undefined} style={{ left: `${(f.x / w) * 100}%`, top: `${(f.y / h) * 100}%`, width: `${(f.w / w) * 100}%`, height: `${(f.h / h) * 100}%` }}>
          <Control f={f} page={page} px={px} value={page.form?.[f.name] ?? page.flow?.carry?.page.form?.[f.name] ?? f.value} />
        </div>
      ))}
    </div>
  )
}

function Control({ f, page, px, value }: { f: Field; page: Page; px: number; value: FieldValue }) {
  const t = useT()
  const text = Array.isArray(value) ? (value[0] ?? '') : value
  const label = f.options.find((o) => o.value === text)?.label ?? text
  const put = (v: FieldValue, typing = false) => setField(page.id, f.name, v, typing)
  const common = { 'aria-label': f.label, title: f.required ? `${f.label} (${t('requiredField')})` : f.label, 'aria-required': f.required || undefined }
  if (f.readOnly) return null
  if (f.kind === 'check' || f.kind === 'radio') {
    const on = text === f.on
    return (
      <button
        type="button"
        role={f.kind === 'check' ? 'checkbox' : 'radio'}
        aria-checked={on}
        {...common}
        aria-label={f.kind === 'radio' ? `${f.label} ${f.on}` : f.label}
        onClick={() => put(on ? '' : f.on)}
      />
    )
  }
  const size = Math.max(9, px * (f.size || (f.multiline || f.kind === 'list' ? 12 : Math.min(f.h / 1.3, 24))))
  const style = { fontSize: size, lineHeight: 1.2, textAlign: f.align, padding: `0 ${Math.max(1, 2 * px)}px` }
  if (f.kind === 'list')
    return (
      <select
        multiple
        {...common}
        style={{ ...style, opacity: 1 }}
        value={Array.isArray(value) ? value : value ? [value] : []}
        onChange={(e) => {
          const all = [...e.target.selectedOptions].map((o) => o.value)
          put(f.several ? all : all.slice(-1))
        }}
      >
        {f.options.map((o, i) => <option key={i} value={o.value}>{o.label}</option>)}
      </select>
    )
  if (f.kind === 'combo' && !f.open)
    return (
      <select {...common} style={style} value={text} onChange={(e) => put(e.target.value)}>
        {!f.options.some((o) => o.value === text) && <option value={text}>{text}</option>}
        {f.options.map((o, i) => <option key={i} value={o.value}>{o.label}</option>)}
      </select>
    )
  if (f.kind === 'combo')
    return (
      <>
        <Typed {...common} style={style} list={`options-${page.id}-${f.id}`} value={label} onText={(v) => put(f.options.find((o) => o.label === v)?.value ?? v, true)} />
        <datalist id={`options-${page.id}-${f.id}`}>{f.options.map((o, i) => <option key={i} value={o.label} />)}</datalist>
      </>
    )
  return <Typed {...common} style={style} multiline={f.multiline} type={f.password ? 'password' : 'text'} max={f.max} value={text} onText={(v) => put(v, true)} />
}

type TypedProps = { value: string; onText: (v: string) => void; multiline?: boolean; max?: number; type?: string; list?: string; style: React.CSSProperties; title: string; 'aria-label': string }

/** Keeps what is being composed (Hangul) to itself until it may be cut to the allowed length. */
function Typed({ value, onText, multiline, max, type, ...rest }: TypedProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const composing = useRef(false)
  const cut = (v: string) => (max ? [...v].slice(0, max).join('') : v)
  const props = {
    ...rest,
    value: draft ?? value,
    spellCheck: false,
    autoComplete: 'off',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const v = composing.current ? e.target.value : cut(e.target.value)
      setDraft(composing.current ? v : null)
      onText(cut(v))
    },
    onCompositionStart: () => void (composing.current = true),
    onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      composing.current = false
      setDraft(null)
      onText(cut(e.currentTarget.value))
    },
    onBlur: () => setDraft(null),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') e.currentTarget.blur()
      else if (e.key === 'Enter' && !multiline) {
        e.preventDefault()
        const all = [...document.querySelectorAll<HTMLElement>('.form-field > :is(input, textarea, select, button)')]
        all[all.indexOf(e.currentTarget) + 1]?.focus()
      }
    },
  }
  return multiline ? <textarea {...props} /> : <input type={type} {...props} />
}
