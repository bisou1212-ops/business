import { Component, type ReactNode } from 'react'
import { settled } from '../state/backup'
import { tr } from '../state/i18n'

/** Without it, one mistake while drawing would leave an empty window. */
export class Guard extends Component<{ children: ReactNode }, { broken: string | null }> {
  state = { broken: null }
  static getDerivedStateFromError(e: unknown) {
    return { broken: e instanceof Error ? e.message : String(e) }
  }
  render() {
    if (this.state.broken === null) return this.props.children
    return (
      <div role="alert" className="grid h-full place-items-center p-6 text-center">
        <div className="max-w-lg">
          <h1 className="text-xl font-semibold">{tr('brokenTitle')}</h1>
          <p className="mt-2 text-dim">{tr('brokenBody')}</p>
          <p className="mt-2 text-xs break-all text-dim">{this.state.broken}</p>
          <button className="btn-main mx-auto mt-6" onClick={() => void settled().finally(() => location.reload())}>{tr('restart')}</button>
        </div>
      </div>
    )
  }
}
