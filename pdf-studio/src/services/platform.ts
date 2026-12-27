import { zipSync } from 'fflate'

/** A file the user picked. `path` is only known in the desktop app. */
export interface Picked {
  name: string
  path: string | null
  bytes: Uint8Array
}
/** Where a document is saved. */
export type Target =
  | { kind: 'path'; path: string; name: string }
  | { kind: 'handle'; handle: FileSystemFileHandle; name: string }
  | { kind: 'download'; name: string }

export const isDesktop = '__TAURI_INTERNALS__' in window
const core = () => import('@tauri-apps/api/core')
const dialog = () => import('@tauri-apps/plugin-dialog')
const baseName = (p: string) => p.split(/[\\/]/).pop()!

const TYPES = {
  pdf: { label: 'PDF', ext: ['pdf'], mime: 'application/pdf' },
  office: { label: 'Word, Excel, PowerPoint', ext: ['docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm', 'dotx', 'xltx', 'potx', 'ppsx', 'doc', 'xls', 'ppt', 'pps'], mime: '' },
  image: { label: 'Image', ext: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'], mime: 'image/*' },
}

/** Files that can be written, by their ending. */
const OUTPUT = {
  pdf: { label: 'PDF', mime: 'application/pdf' },
  docx: { label: 'Word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  png: { label: 'PNG', mime: 'image/png' },
  jpg: { label: 'JPG', mime: 'image/jpeg' },
  pptx: { label: 'PowerPoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
}
const outputOf = (name: string) => {
  const ext = (/\.(docx|xlsx|pptx|png|jpg)$/i.exec(name)?.[1].toLowerCase() ?? 'pdf') as keyof typeof OUTPUT
  return { ext, ...OUTPUT[ext] }
}

export async function readPath(path: string): Promise<Picked> {
  const { invoke } = await core()
  return { name: baseName(path), path, bytes: new Uint8Array(await invoke<ArrayBuffer>('read_file', { path })) }
}

/** Has Microsoft Office or LibreOffice make a PDF; null when neither is there or could. */
export async function officeProgram(file: Picked, fit: boolean): Promise<{ pdf: Uint8Array; by: 'microsoft' | 'libreoffice' } | null> {
  try {
    const ext = file.name.split('.').pop()!.toLowerCase()
    const out = new Uint8Array(await (await core()).invoke<ArrayBuffer>('office_to_pdf', file.bytes, { headers: { ext, fit: fit ? '1' : '0' } }))
    return out.length > 1 ? { pdf: out.slice(1), by: out[0] === 1 ? 'microsoft' : 'libreoffice' } : null
  } catch (e) {
    console.warn(e)
    return null
  }
}
/** Asks to be allowed to use the fonts of this computer. Must follow a click. */
export async function askForFonts(): Promise<boolean> {
  const list = await (window as FontWindow).queryLocalFonts?.().catch(() => [])
  return !!list?.length
}

/** Compares font names the way src-tauri/src/fonts.rs does. */
const fontKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace('psmt', '').replace('regular', '').replace(/(mt)+$/, '')

interface LocalFont {
  postscriptName: string
  fullName: string
  blob(): Promise<Blob>
}
type FontWindow = { queryLocalFonts?: () => Promise<LocalFont[]> }
/** In a browser the user has to allow it, so it is only done on request. */
export const canAskForFonts = !isDesktop && 'queryLocalFonts' in window

/** The font of that name installed on this computer, if there is one. */
export async function findInstalledFont(name: string): Promise<{ bytes: Uint8Array; index: number } | null> {
  if (isDesktop) {
    const all = new Uint8Array(await (await core()).invoke<ArrayBuffer>('find_font', { name }))
    return all.length > 4 ? { bytes: all.slice(4), index: new DataView(all.buffer).getUint32(0, true) } : null
  }
  const list = await (window as FontWindow).queryLocalFonts?.()
  const hit = list?.find((f) => [f.postscriptName, f.fullName].some((n) => fontKey(n) === fontKey(name)))
  return hit ? { bytes: new Uint8Array(await (await hit.blob()).arrayBuffer()), index: 0 } : null
}

export const startupFiles = async () => (isDesktop ? (await core()).invoke<string[]>('startup_files') : [])

export const fromFileList = (files: Iterable<File>): Promise<Picked[]> =>
  Promise.all([...files].map(async (f) => ({ name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) })))

/** A chosen file that is read only when its turn comes. */
export interface Waiting {
  name: string
  path: string | null
  read(): Promise<Picked>
}
const waiting = (f: File): Waiting => ({ name: f.name, path: null, read: async () => (await fromFileList([f]))[0] })
export const waitingFrom = (files: Iterable<File>) => [...files].map(waiting)
/** Like `pickFiles`, for many files. */
export async function pickWaiting(kinds: (keyof typeof TYPES)[]): Promise<Waiting[]> {
  if (!isDesktop) return waitingFrom(await browse(kinds, true))
  return (await pickPaths(kinds, true)).map((path) => ({ name: baseName(path), path, read: () => readPath(path) }))
}
async function pickPaths(kinds: (keyof typeof TYPES)[], multiple: boolean): Promise<string[]> {
  const extensions = kinds.flatMap((k) => TYPES[k].ext)
  const picked = await (await dialog()).open({ multiple, filters: [{ name: kinds.map((k) => TYPES[k].label).join(', '), extensions }] })
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked]
}
const browse = (kinds: (keyof typeof TYPES)[], multiple: boolean) =>
  new Promise<File[]>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = multiple
    input.accept = kinds.flatMap((k) => TYPES[k].ext.map((e) => `.${e}`)).join(',')
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve([])
    input.click()
  })

export async function pickFiles(kinds: (keyof typeof TYPES)[], multiple: boolean): Promise<Picked[]> {
  return isDesktop ? Promise.all((await pickPaths(kinds, multiple)).map(readPath)) : fromFileList(await browse(kinds, multiple))
}

/** Asks where to save a file of the kind the name tells. The system dialog itself confirms replacing an existing file. */
export async function pickTarget(name: string, near?: string | null): Promise<Target | null> {
  const { ext, label, mime } = outputOf(name)
  if (isDesktop) {
    let path = await (await dialog()).save({ defaultPath: near ? near.slice(0, near.length - baseName(near).length) + name : name, filters: [{ name: label, extensions: [ext] }] })
    if (!path) return null
    if (!path.toLowerCase().endsWith(`.${ext}`)) path += `.${ext}`
    return { kind: 'path', path, name: baseName(path) }
  }
  const picker = (window as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker({ suggestedName: name, types: [{ description: label, accept: { [mime]: [`.${ext}`] } }] })
      return { kind: 'handle', handle, name: handle.name }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null
      // Not available here (for example inside a frame): fall back to a download.
    }
  }
  return { kind: 'download', name }
}

async function writePath(path: string, bytes: Uint8Array, overwrite: boolean) {
  const { invoke } = await core()
  await invoke('save_file', bytes, { headers: { path: encodeURIComponent(path), overwrite: overwrite ? '1' : '0' } })
}

export async function writeTarget(target: Target, bytes: Uint8Array) {
  if (target.kind === 'path') return writePath(target.path, bytes, true)
  if (target.kind === 'handle') {
    // The browser writes to a temporary file and swaps it in on close().
    const stream = await target.handle.createWritable()
    await stream.write(bytes as Uint8Array<ArrayBuffer>)
    return stream.close()
  }
  download(target.name, bytes, outputOf(target.name).mime)
}

function download(name: string, bytes: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Desktop: a folder chosen by the user, never replacing files. Browser: one ZIP file. */
export async function pickFolder(): Promise<string | null | 'zip'> {
  return isDesktop ? (await dialog()).open({ directory: true }) : 'zip'
}
/** Takes files one by one. None replaces another; `put` answers with the name a file got. */
export function openOutput(folder: string, zipName: string) {
  const parts = (name: string) => /^(.*?)(\.[^.]*)?$/s.exec(name)!.slice(1).map((x) => x ?? '')
  if (folder === 'zip') {
    const files = new Map<string, { name: string; bytes: Uint8Array }>()
    return {
      async put(name: string, bytes: Uint8Array) {
        const [stem, ext] = parts(name)
        let free = name
        for (let i = 2; files.has(free.toLowerCase()); i++) free = `${stem} (${i})${ext}`
        files.set(free.toLowerCase(), { name: free, bytes })
        return free
      },
      /** One file needs no archive around it. */
      finish(single = false) {
        const all = [...files.values()]
        if (single && all.length === 1) download(all[0].name, all[0].bytes, outputOf(all[0].name).mime)
        else if (all.length) download(zipName, zipSync(Object.fromEntries(all.map((f) => [f.name, f.bytes])), { level: 0 }), 'application/zip')
      },
    }
  }
  const sep = folder.includes('\\') ? '\\' : '/'
  return {
    async put(name: string, bytes: Uint8Array) {
      const { invoke } = await core()
      const [stem, ext] = parts(name)
      const at = (n: string) => `${folder.replace(/[\\/]$/, '')}${sep}${n}`
      let free = name
      for (let i = 2; await invoke<boolean>('path_exists', { path: at(free) }); i++) free = `${stem} (${i})${ext}`
      await writePath(at(free), bytes, false)
      return free
    },
    finish() {},
  }
}
export async function writeMany(folder: string, zipName: string, files: { name: string; bytes: Uint8Array }[]) {
  const out = openOutput(folder, zipName)
  for (const f of files) await out.put(f.name, f.bytes)
  out.finish()
}

export async function setTitle(title: string) {
  document.title = title
  if (isDesktop) await (await import('@tauri-apps/api/window')).getCurrentWindow().setTitle(title)
}

/** Runs `allowed` when the window is about to close; the window stays open if it returns false. */
export async function guardClose(dirty: () => boolean, allowed: () => Promise<boolean>) {
  if (!isDesktop) {
    window.addEventListener('beforeunload', (e) => dirty() && e.preventDefault())
    return
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().onCloseRequested(async (e) => {
    if (dirty() && !(await allowed())) e.preventDefault()
  })
}
