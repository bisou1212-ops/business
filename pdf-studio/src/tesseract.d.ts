declare module 'tesseract.js-core/tesseract-core-simd-lstm.js' {
  import type { TesseractModule } from './core/ocr'
  export default function createCore(options: { wasmBinary?: Uint8Array; print?: () => void; printErr?: () => void }): Promise<TesseractModule>
}
