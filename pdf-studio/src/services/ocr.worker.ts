import createCore from 'tesseract.js-core/tesseract-core-simd-lstm.js'
import { Engine, type Gray, type OcrLang } from '../core/ocr'

export type ToWorker = { wasm: Uint8Array; data: Partial<Record<OcrLang, Uint8Array>> } | { page: Gray }

let engine: Engine
self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    if ('page' in data) return self.postMessage({ lines: engine.recognize(data.page) })
    const quiet = () => {}
    engine = new Engine(await createCore({ wasmBinary: data.wasm, print: quiet, printErr: quiet }), data.data)
    self.postMessage({ ready: true })
  } catch (e) {
    self.postMessage({ error: String((e as Error)?.message ?? e) })
  }
}
