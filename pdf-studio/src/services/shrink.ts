import type { ShrinkLevel, ShrinkResult } from '../core/shrink'
import type { ToShrink } from './shrink.worker'
import ShrinkWorker from './shrink.worker?worker&inline'

/** Runs in a thread of its own. null = stopped. */
export function shrink(file: Uint8Array, level: ShrinkLevel, signal: AbortSignal, progress: (percent: number) => void): Promise<ShrinkResult | null> {
  const worker = new ShrinkWorker()
  return new Promise<ShrinkResult | null>((resolve, reject) => {
    signal.addEventListener('abort', () => resolve(null), { once: true })
    worker.onmessage = ({ data }) => {
      if (data.error !== undefined) reject(new Error(data.error))
      else if (data.result) resolve(data.result)
      else if (!signal.aborted) progress(data.percent)
    }
    worker.onerror = (e) => reject(new Error(e.message || 'worker'))
    worker.postMessage({ file, level } satisfies ToShrink)
  }).finally(() => worker.terminate())
}
