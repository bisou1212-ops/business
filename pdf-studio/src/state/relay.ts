import { reflow } from '../core/reflow'
import type { EditFonts } from '../core/textEdit'
import type { Page } from '../core/types'
import { originalText, textNow } from '../services/pageDoc'
import { activeDoc, amend, edit, get } from './store'

/** Changes the content of a page and moves what follows, on later pages too. */
export function changeContent(id: string, change: (p: Page) => Page, fonts: EditFonts, merge?: string) {
  let missing: Page | undefined
  let before: Page[] = []
  const lay = (pages: Page[]) => {
    const r = reflow(before, pages.map((p) => (p.id === id ? change(p) : p)), id, textNow, fonts)
    missing = r.missing
    return r.pages
  }
  edit((pages) => lay((before = pages)), merge)
  // Pages further on are read when they are needed for the first time.
  const resume = async () => {
    while (missing) {
      const now = activeDoc()!.pages
      await originalText(missing)
      if (get().docs.every((d) => d.pages !== now)) return
      amend(now, (pages) => {
        const r = reflow(before, pages, id, textNow, fonts)
        missing = r.missing
        return r.pages
      })
    }
  }
  resume().catch((e) => console.warn(e))
}
