import hbUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url'
import sansBold from '../assets/fonts/NotoSansKR-Bold.ttf?url'
import sansRegular from '../assets/fonts/NotoSansKR-Regular.ttf?url'
import serifBold from '../assets/fonts/NanumMyeongjo-Bold.ttf?url'
import serifRegular from '../assets/fonts/NanumMyeongjo-Regular.ttf?url'
import { createSubsetter } from '../core/fontEmbed'
import { Ttf } from '../core/ttf'
import type { FontSet } from '../core/writer'
import { fetchBytes } from './pdfjs'
import { findInstalledFont } from './platform'

/** Fonts of the edited documents, looked up on this computer. null = not installed or not usable. */
const installed = new Map<string, Ttf | null>()
/** Looks a font up once; true when it can now be used. */
export async function findInstalled(name: string) {
  if (!installed.has(name)) {
    let font: Ttf | null = null
    try {
      const f = await findInstalledFont(name)
      if (f) font = new Ttf(f.bytes, name.replace(/[^\w-]/g, '') || 'Font', f.index)
      if (font && !font.embeddable) font = null
    } catch (e) {
      console.warn(e)
      return false // may be allowed later
    }
    installed.set(name, font)
  }
  return !!installed.get(name)
}

let loading: Promise<FontSet> | null = null
let loaded: FontSet | null = null

/** Loads the fonts once: parsed for layout and embedding, and registered with the page for display. */
export const loadFonts = () =>
  (loading ??= (async () => {
    const load = async (name: string, url: string) => {
      const bytes = await fetchBytes(url)
      const face = new FontFace(name, bytes.buffer as ArrayBuffer)
      document.fonts.add(await face.load())
      return new Ttf(bytes, name)
    }
    const [sr, sb, mr, mb, subset] = await Promise.all([
      load('NotoSansKR-Regular', sansRegular),
      load('NotoSansKR-Bold', sansBold),
      load('NanumMyeongjo-Regular', serifRegular),
      load('NanumMyeongjo-Bold', serifBold),
      fetchBytes(hbUrl).then((b) => createSubsetter(b)),
    ])
    return (loaded = {
      chain: (family, bold) => (family === 'serif' ? (bold ? [mb, sb] : [mr, sr]) : bold ? [sb] : [sr]),
      subset,
      installed: (name) => installed.get(name) ?? null,
    })
  })().catch((e) => {
    loading = null
    throw e
  }))

/** The fonts if they are ready. Text objects only exist once they are. */
export const currentFonts = () => loaded
