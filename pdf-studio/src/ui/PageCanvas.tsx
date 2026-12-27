import { useEffect, useRef, useState } from 'react'
import { type Page, totalRot } from '../core/types'
import { pageView } from '../services/pageDoc'
import { useStore } from '../state/store'
import { clipOf } from './Sheet'

const MAX_PIXELS = 24_000_000

interface Job {
  what: string
  size: number
  n: number
  stop(): void
}

/** Renders the page without added objects, on a clear ground when something stands beneath it. Keeps showing the previous picture until a sharper one is ready. */
export function PageCanvas({ page, pxPerPt, onError }: { page: Page; pxPerPt: number; onError?: (failed: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const drawn = useRef('')
  const [ratio, setRatio] = useState(devicePixelRatio)
  const running = useRef<Job | null>(null)
  const shown = useRef(0)
  const fontRev = useStore((s) => (page.edits || page.form || page.flow ? s.fontRev : 0))
  const rotation = totalRot(page)
  const { src, index, width, height } = page
  const clear = !!page.watermark?.under

  useEffect(() => {
    const m = matchMedia(`(resolution: ${ratio}dppx)`)
    const changed = () => setRatio(devicePixelRatio)
    m.addEventListener('change', changed)
    return () => m.removeEventListener('change', changed)
  }, [ratio])

  useEffect(() => () => running.current?.stop(), [])

  useEffect(() => {
    if (!src && !page.flow) return
    const what = `${src ?? page.id}/${index}/${rotation}/${clear}`
    const size = pxPerPt * ratio
    // A different picture must not linger; the same one at another zoom or with edited text may.
    if (drawn.current !== what) host.current!.replaceChildren()
    const prev = running.current
    // While typing, let the previous picture finish: otherwise nothing would show until a pause.
    if (prev && (prev.what !== what || prev.size !== size)) prev.stop()
    const typed = drawn.current === what && prev?.size === size
    let task: { cancel(): void; promise: Promise<void> } | null = null
    let stopped = false
    const job: Job = {
      what, size, n: (prev?.n ?? 0) + 1,
      stop: () => {
        stopped = true
        clearTimeout(timer)
        task?.cancel()
      },
    }
    const start = async () => {
      try {
        const { pdf, index: at } = await pageView(page)
        const p = await pdf.getPage(at + 1)
        if (stopped) return
        const dense = Math.min(size, Math.sqrt(MAX_PIXELS / (width * height)))
        const viewport = p.getViewport({ scale: dense / p.userUnit, rotation })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(viewport.width))
        canvas.height = Math.max(1, Math.round(viewport.height))
        canvas.className = 'absolute inset-0 size-full'
        task = p.render(clear ? { canvas: null, canvasContext: canvas.getContext('2d')!, viewport, background: 'rgba(0,0,0,0)' } : { canvas, viewport })
        await task.promise
        if (stopped || job.n < shown.current) return
        shown.current = job.n
        host.current?.replaceChildren(canvas)
        drawn.current = what
        onError?.(false)
      } catch (e) {
        // A newer version of the page is on its way.
        if (stopped || job.n < running.current!.n || (e as Error).name === 'RenderingCancelledException') return
        console.warn(e)
        onError?.(true)
      }
    }
    const timer = setTimeout(start, drawn.current !== what ? 0 : typed ? 25 : 150)
    running.current = job
    return () => clearTimeout(timer)
  }, [src, index, rotation, clear, width, height, pxPerPt, ratio, onError, page.edits, page.pictures, page.form, page.flow, fontRev])

  return <div ref={host} className="absolute inset-0" style={{ clipPath: clipOf(page) }} />
}
