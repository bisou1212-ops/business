import { useEffect, useRef, useState } from 'react'
import { type Page, totalRot } from '../core/types'
import { sources } from '../state/store'

const MAX_PIXELS = 24_000_000

/** Renders the original page. Keeps showing the previous picture until a sharper one is ready. */
export function PageCanvas({ page, pxPerPt, onError }: { page: Page; pxPerPt: number; onError?: (failed: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const drawn = useRef('')
  const [ratio, setRatio] = useState(devicePixelRatio)
  const rotation = totalRot(page)
  const { src, index, width, height } = page

  useEffect(() => {
    const m = matchMedia(`(resolution: ${ratio}dppx)`)
    const changed = () => setRatio(devicePixelRatio)
    m.addEventListener('change', changed)
    return () => m.removeEventListener('change', changed)
  }, [ratio])

  useEffect(() => {
    const pdf = src ? sources.get(src)?.pdf : null
    if (!pdf) return
    const what = `${src}/${index}/${rotation}`
    // A different picture must not linger; the same one at another zoom may.
    if (drawn.current !== what) host.current!.replaceChildren()
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let stopped = false
    const start = async () => {
      try {
        const p = await pdf.getPage(index + 1)
        if (stopped) return
        const dense = Math.min(pxPerPt * ratio, Math.sqrt(MAX_PIXELS / (width * height)))
        const viewport = p.getViewport({ scale: dense / p.userUnit, rotation })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        canvas.className = 'absolute inset-0 size-full'
        task = p.render({ canvas, viewport })
        await task.promise
        if (stopped) return
        host.current?.replaceChildren(canvas)
        drawn.current = what
        onError?.(false)
      } catch (e) {
        if (stopped || (e as Error).name === 'RenderingCancelledException') return
        console.warn(e)
        onError?.(true)
      }
    }
    const timer = setTimeout(start, drawn.current === what ? 150 : 0)
    return () => {
      stopped = true
      clearTimeout(timer)
      task?.cancel()
    }
  }, [src, index, rotation, width, height, pxPerPt, ratio, onError])

  return <div ref={host} className="absolute inset-0" />
}
