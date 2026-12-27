import type { Bookmark } from '../core/bookmarks'
import type { Asset, Page } from '../core/types'

/** Unsaved work, kept in the program's own storage on this computer. */
export interface Backup {
  id: string
  /** The running program it belongs to. */
  session: string
  time: number
  name: string
  path: string | null
  /** The file it was last saved to (desktop only). */
  target: { kind: 'path'; path: string; name: string } | null
  pages: Page[]
  bookmarks: Bookmark[]
  current: number
  signed: boolean
  sources: string[]
  assets: string[]
}
/** Files and pictures the pages are made of. They never change, so each is written once. */
export type Blob_ = { id: string; bytes: Uint8Array; hidden?: Set<number>; bookmarks?: Bookmark[] } | ({ id: string } & Asset)

let opened: Promise<IDBDatabase> | null = null
const db = () =>
  (opened ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('pdf-studio', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('docs', { keyPath: 'id' })
      r.result.createObjectStore('blobs', { keyPath: 'id' })
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  }))

const result = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((r.onsuccess = () => resolve(r.result)), (r.onerror = () => reject(r.error))))
const finished = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => ((t.oncomplete = () => resolve()), (t.onabort = t.onerror = () => reject(t.error ?? new Error('storage failed')))))

export const listBackups = async (): Promise<Backup[]> => result((await db()).transaction('docs').objectStore('docs').getAll())
export const readBlob = async (id: string): Promise<Blob_ | undefined> => result((await db()).transaction('blobs').objectStore('blobs').get(id))

/** All of it or nothing: a stop part-way leaves the earlier backup as it was. */
export async function putBackup(b: Backup, blob: (id: string) => Blob_) {
  const t = (await db()).transaction(['docs', 'blobs'], 'readwrite')
  const done = finished(t)
  const blobs = t.objectStore('blobs')
  const have = new Set(await result(blobs.getAllKeys()))
  try {
    for (const id of [...b.sources, ...b.assets]) if (!have.has(id)) blobs.put(blob(id))
    t.objectStore('docs').put(b)
  } catch (e) {
    t.abort()
    await done.catch(() => {})
    throw e
  }
  await done
  await sweep()
}
export async function dropBackups(ids: string[]) {
  const t = (await db()).transaction('docs', 'readwrite')
  const done = finished(t)
  for (const id of ids) t.objectStore('docs').delete(id)
  await done
  await sweep()
}
/** Removes what no backup needs any more. */
async function sweep() {
  const t = (await db()).transaction(['docs', 'blobs'], 'readwrite')
  const done = finished(t)
  const docs = (await result(t.objectStore('docs').getAll())) as Backup[]
  const used = new Set(docs.flatMap((d) => [...d.sources, ...d.assets]))
  const blobs = t.objectStore('blobs')
  for (const id of (await result(blobs.getAllKeys())) as string[]) if (!used.has(id)) blobs.delete(id)
  await done
}

/** Marks this program as running for as long as it is, so that others leave its backups alone. */
export function holdSession(session: string) {
  void navigator.locks?.request(`pdf-studio:${session}`, () => new Promise(() => {})).catch(() => {})
}
export async function runningSessions(): Promise<Set<string>> {
  const { held = [] } = (await navigator.locks?.query()) ?? {}
  return new Set(held.flatMap((l) => (l.name?.startsWith('pdf-studio:') ? [l.name.slice(11)] : [])))
}
