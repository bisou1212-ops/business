import { type ShrinkLevel, shrinkPdf } from '../core/shrink'
import { readJpeg } from './readJpeg'

export interface ToShrink { file: Uint8Array; level: ShrinkLevel }

self.onmessage = async ({ data }: MessageEvent<ToShrink>) => {
  try {
    let last = 0
    const result = await shrinkPdf(data.file, {
      level: data.level, readJpeg,
      progress: (done, all) => {
        const percent = Math.floor((done / all) * 100)
        if (percent !== last) self.postMessage({ percent: (last = percent) })
      },
    })
    self.postMessage({ result }, { transfer: [result.bytes.buffer as ArrayBuffer] })
  } catch (e) {
    self.postMessage({ error: String((e as Error)?.message ?? e) })
  }
}
