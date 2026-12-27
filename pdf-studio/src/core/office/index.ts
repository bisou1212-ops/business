import { strFromU8 } from 'fflate'
import { Fonts, type FontSource } from './fonts'
import { OfficeError, Opc } from './opc'
import { PdfWriter, type Picture } from './pdf'
import { drawSheets, type SheetOptions } from './sheet'
import { drawSlides } from './slides'
import { type Ctx, type Lost, readTheme } from './theme'
import { drawWord } from './word'

export interface OfficeEnv {
  fonts: FontSource
  /** Turns a picture into one a PDF can hold; null when that is not possible. */
  picture: (bytes: Uint8Array, name: string) => Promise<Picture | null>
  step?: (done: number) => Promise<void>
  sheet?: SheetOptions
  now?: Date
}
export interface Converted {
  pdf: Uint8Array
  pages: number
  lost: Lost[]
  /** Fonts others stood in for. */
  replaced: string[]
}

/** Converts a Word, Excel or PowerPoint file. */
export async function officeToPdf(bytes: Uint8Array, name: string, env: OfficeEnv): Promise<Converted> {
  const opc = new Opc(bytes)
  const root = opc.xml(opc.main)
  if (!root) throw new OfficeError('broken')
  const step = env.step ?? (async () => {})
  const theme = readTheme(opc.xml(opc.part(opc.main, 'theme')))
  const fonts = new Fonts(env.fonts)
  await step(0)
  await fonts.load([...named(opc), theme.major.latin, theme.major.asian, theme.minor.latin, theme.minor.asian])
  const pictures = new Map<string, Picture | null>()
  const media = opc.media()
  for (const [i, path] of media.entries()) {
    await step((i / media.length) * 0.2)
    pictures.set(path.toLowerCase(), await env.picture(opc.bytes(path)!, path).catch(() => null))
  }
  const ctx: Ctx = { opc, fonts, theme, lost: new Set(), picture: (path) => pictures.get(path.toLowerCase()) ?? null }
  let pdf = new PdfWriter()
  const draw = (d: number) => step(0.2 + d * 0.5)
  const run = async () => {
    if (root.name === 'document') await drawWord(ctx, pdf, draw, name, env.now)
    else if (root.name === 'workbook') await drawSheets(ctx, pdf, draw, name, env.sheet, env.now)
    else if (root.name === 'presentation') await drawSlides(ctx, pdf, draw)
    else throw new OfficeError('broken', root.name)
  }
  await run()
  if (await fonts.more()) {
    pdf = new PdfWriter()
    ctx.theme = theme
    await run()
  }
  if (fonts.unknown.size) ctx.lost.add('letter')
  if (!pdf.pages.length) throw new OfficeError('empty')
  const out = await pdf.save(fonts.subset, name.replace(/\.[^.]+$/, ''), (d) => step(0.7 + d * 0.3))
  return { pdf: out, pages: pdf.pages.length, lost: [...ctx.lost], replaced: [...fonts.replaced] }
}

/** Names of the fonts a file asks for. */
function named(opc: Opc): Set<string> {
  const out = new Set<string>()
  for (const path of opc.paths(/\.xml$/i)) {
    if (/theme|customxml|docprops|fonttable|sheets\/sheet|webextension/i.test(path)) continue
    const text = strFromU8(opc.bytes(path)!)
    for (const m of text.matchAll(/<(?:a:(?:latin|ea) typeface|(?:x:)?(?:name|rFont) val)="([^"]+)"|w:(?:ascii|hAnsi|eastAsia)="([^"]+)"/g)) {
      const name = m[1] ?? m[2]
      if (!name.startsWith('+') && name.length < 60) out.add(name.replaceAll('&amp;', '&'))
    }
    if (out.size > 200) break
  }
  return out
}
export { OfficeError }
