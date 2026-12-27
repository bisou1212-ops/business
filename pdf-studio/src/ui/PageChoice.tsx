import { type ReactNode, useState } from 'react'
import { parseRanges } from '../core/ranges'
import { useT } from '../state/i18n'

interface Pages {
  pages: number
  current: number
  selected: number[]
}
/** Lets the user choose pages: all, the current one, the selected ones or ranges. `chosen` is null while a range is not valid. */
export function usePageChoice(spec: Pages, legend: string): { chosen: number[] | null; field: ReactNode } {
  const t = useT()
  const many = spec.selected.length > 1
  const [mode, setMode] = useState<'all' | 'current' | 'selected' | 'ranges'>(many ? 'selected' : 'all')
  const [ranges, setRanges] = useState(`1-${spec.pages}`)
  const chosen = { all: () => Array.from({ length: spec.pages }, (_, i) => i), current: () => [spec.current], selected: () => spec.selected, ranges: () => parseRanges(ranges, spec.pages)?.flat() ?? null }[mode]()
  const option = (m: typeof mode, label: string) => (
    <label className="flex items-center gap-1.5">
      <input type="radio" name="pages" checked={mode === m} onChange={() => setMode(m)} className="accent-accent" />
      {label}
    </label>
  )
  const field = (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 text-dim">{legend}</legend>
      {option('all', t('printAll'))}
      {option('current', t('printCurrent', spec.current + 1))}
      {many && option('selected', t('printSelected', spec.selected.length))}
      <div className="flex items-center gap-2">
        {option('ranges', t('splitRanges'))}
        <input aria-label={legend} className="field !w-44" value={ranges} onFocus={() => setMode('ranges')} onChange={(e) => setRanges(e.target.value)} />
      </div>
    </fieldset>
  )
  return { chosen, field }
}
