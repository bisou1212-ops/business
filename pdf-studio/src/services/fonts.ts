import hbUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url'
import sansBold from '../assets/fonts/NotoSansKR-Bold.ttf?url'
import sansRegular from '../assets/fonts/NotoSansKR-Regular.ttf?url'
import serifBold from '../assets/fonts/NanumMyeongjo-Bold.ttf?url'
import serifRegular from '../assets/fonts/NanumMyeongjo-Regular.ttf?url'
import { createSubsetter } from '../core/fontEmbed'
import { Ttf } from '../core/ttf'
import type { FontSet } from '../core/writer'
import { fetchBytes } from './pdfjs'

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
    })
  })().catch((e) => {
    loading = null
    throw e
  }))

/** The fonts if they are ready. Text objects only exist once they are. */
export const currentFonts = () => loaded
