import { uid } from '../core/types'
import { type Backup, dropBackups, holdSession, listBackups, putBackup, readBlob, runningSessions } from '../services/backupStore'
import { restoreDoc, usedBy } from './actions'
import { tr } from './i18n'
import { ask, assets, type Doc, get, isDirty, sources, toast, useStore } from './store'

const session = uid()
/** Waits for a pause in the work, but not for ever. */
const [PAUSE, LONGEST] = [3000, 20_000]

/** What was last written, by document. */
const written = new Map<string, { pages: Doc['pages']; bookmarks: Doc['bookmarks'] }>()
let queue: Promise<unknown> = Promise.resolve()
let timer = 0
let since = 0
let failed = false

/** A document that asks for a password is not left lying about without one. */
const isSecret = (d: Doc, ids: string[]) => !!d.password || !!d.savedPassword || ids.some((id) => sources.get(id)?.secret)
const uses = (d: Doc) => {
  const { src, pic } = usedBy([d])
  return { sources: [...src], assets: [...pic] }
}
const wanted = (d: Doc) => get().backup === 'on' && !d.locked && isDirty(d) && !isSecret(d, uses(d).sources)

async function write() {
  for (const d of get().docs) {
    const last = written.get(d.id)
    if (!wanted(d) || (last?.pages === d.pages && last.bookmarks === d.bookmarks)) continue
    const used = uses(d)
    const b: Backup = {
      id: d.id, session, time: Date.now(), name: d.name, path: d.path, target: d.target?.kind === 'path' ? d.target : null,
      pages: d.pages, bookmarks: d.bookmarks, current: d.current, signed: d.signed, ...used,
    }
    await putBackup(b, (id) => {
      const s = sources.get(id)
      if (s) return { id, bytes: s.bytes, hidden: s.hidden, bookmarks: s.bookmarks }
      const { url: _, ...asset } = assets.get(id)!
      return { id, ...asset }
    })
    written.set(d.id, { pages: d.pages, bookmarks: d.bookmarks })
  }
}
const enqueue = (job: () => Promise<unknown>) =>
  (queue = queue.then(job).catch((e) => {
    console.warn(e)
    if (!failed) toast(tr('backupFailed'), 'error')
    failed = true
  }))
/** Resolves when everything asked for so far is on the disk. */
export const settled = () => queue

function check() {
  const { docs } = get()
  // Saved, closed or thrown away: nothing left to bring back.
  const over = [...written.keys()].filter((id) => !docs.some((d) => d.id === id && wanted(d)))
  if (over.length) {
    for (const id of over) written.delete(id)
    void enqueue(() => dropBackups(over))
  }
  const waiting = docs.some((d) => wanted(d) && (written.get(d.id)?.pages !== d.pages || written.get(d.id)?.bookmarks !== d.bookmarks))
  clearTimeout(timer)
  if (!waiting) return void (since = 0)
  since ||= Date.now()
  timer = window.setTimeout(() => {
    since = 0
    void enqueue(write).then(check)
  }, Math.max(0, Math.min(PAUSE, since + LONGEST - Date.now())))
}

/** Offers what an earlier run could not save, then keeps watch over the unsaved work of this one. */
export async function startBackups() {
  holdSession(session)
  useStore.subscribe((s, before) => {
    if (s.docs !== before.docs || s.backup !== before.backup) check()
  })
  check()
  try {
    const running = await runningSessions()
    const left = (await listBackups()).filter((b) => b.session !== session && !running.has(b.session)).sort((a, b) => a.time - b.time)
    if (!left.length) return
    const when = (t: number) => new Date(t).toLocaleString(get().lang === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })
    const answer = await ask<'ok' | 'alt'>({ kind: 'confirm', title: tr('recoverTitle', left.length), body: `${left.map((b) => `${b.name} (${when(b.time)})`).join('\n')}\n\n${tr('recoverBody')}`, ok: tr('recover'), alt: tr('recoverDrop') })
    if (!answer) return
    if (answer === 'alt') return void enqueue(() => dropBackups(left.map((b) => b.id)))
    const lost: string[] = []
    for (const b of left) {
      try {
        await restoreDoc(b, readBlob)
        // The document now stands under a new number; the old backup goes once the new one is there.
        await enqueue(write)
        if (written.has(get().active!)) await enqueue(() => dropBackups([b.id]))
      } catch (e) {
        console.warn(e)
        lost.push(b.name)
      }
    }
    if (lost.length) toast(tr('recoverFailed', lost.join(', ')), 'error')
    else toast(tr('recovered', left.length))
  } catch (e) {
    // Storage can be unavailable, as in a private window.
    console.warn(e)
  }
}
