import createModule from '@neslinesli93/qpdf-wasm'

interface Qpdf {
  callMain(args: string[]): number
  FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array; unlink(p: string): void }
}

let locate = () => ''
export const setQpdfWasm = (url: string) => (locate = () => url)

/** Exit code 3 means "done, with warnings". */
const ok = (code: number) => code === 0 || code === 3

async function run(input: Uint8Array, args: (i: string, o: string) => string[], wantsOutput: boolean) {
  const log: string[] = []
  // A fresh instance per call: qpdf is a command-line program and keeps state after it exits.
  // This build has no print hook; it binds console.log/error while the factory runs (synchronously),
  // so swap them for exactly that long to capture the output.
  const original = { log: console.log, error: console.error }
  console.log = console.error = (l: unknown) => void log.push(String(l))
  let pending: Promise<Qpdf>
  try {
    pending = (createModule as unknown as (o: object) => Promise<Qpdf>)({ noInitialRun: true, locateFile: () => locate() })
  } finally {
    Object.assign(console, original)
  }
  const q = await pending
  q.FS.writeFile('/in.pdf', input)
  const code = q.callMain(args('/in.pdf', '/out.pdf'))
  if (wantsOutput && !ok(code)) throw new Error(`qpdf: ${log.join('\n') || code}`)
  return { code, log: log.join('\n'), output: wantsOutput ? new Uint8Array(q.FS.readFile('/out.pdf')) : null }
}

/**
 * Unencrypted copy. Only for encrypted files: this wasm build cannot recover from damaged
 * cross-reference tables, whereas pdf-lib ignores them and scans the whole file.
 */
export const decrypt = async (pdf: Uint8Array, password = '') =>
  (await run(pdf, (i, o) => [`--password=${password}`, '--decrypt', i, o], true)).output!

/** AES-256 with the same password for opening and for permissions. */
export const encrypt = async (pdf: Uint8Array, password: string) =>
  (await run(pdf, (i, o) => ['--encrypt', password, password, '256', '--', i, o], true)).output!

export const isOwnerPassword = async (pdf: Uint8Array, password: string) =>
  /supplied password is owner password/i.test((await run(pdf, (i) => [`--password=${password}`, '--show-encryption', i], false)).log)

/** Problems qpdf finds in the file's structure, or null. */
export async function check(pdf: Uint8Array, password = '') {
  const { code, log } = await run(pdf, (i) => [`--password=${password}`, '--check', i], false)
  return code === 0 ? null : log
}
