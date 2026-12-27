import { type Converted, OfficeError, officeToPdf } from '../core/office'
import type { Asset } from '../core/types'
import { findInstalled, loadFonts } from './fonts'
import { importImage } from './images'
import { canAskForFonts, isDesktop, officeProgram, type Picked } from './platform'

/** How files are turned into PDF; kept until the program is closed. */
export interface OfficeSettings {
  /** Makes sheets no wider than a page. */
  fitWidth: boolean
  /** Lets Microsoft Office or LibreOffice do it where one is installed. */
  installed: boolean
}
export interface OfficePdf extends Pick<Converted, 'pdf' | 'lost' | 'replaced'> {
  by: 'app' | 'microsoft' | 'libreoffice'
}

const NEW = /\.(doc[xm]|dot[xm]|xls[xm]|xlt[xm]|ppt[xm]|pot[xm]|pps[xm])$/i
const OLD = /\.(doc|dot|xls|xlt|ppt|pps|pot)$/i
export const isOffice = (f: Pick<Picked, 'name'>) => NEW.test(f.name) || OLD.test(f.name)

/** A file with a password is a container of the old kind around one that cannot be read. */
function isEncrypted(b: Uint8Array): boolean {
  if (b[0] !== 0xd0 || b[1] !== 0xcf) return false
  const mark = [...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0])
  outer: for (let i = b.indexOf(mark[0]); i >= 0; i = b.indexOf(mark[0], i + 1)) {
    for (let k = 1; k < mark.length; k++) if (b[i + k] !== mark[k]) continue outer
    return true
  }
  return false
}

/** Whether the browser may already look at the fonts of this computer. */
export async function mayReadFonts() {
  if (isDesktop) return true
  if (!canAskForFonts) return false
  try {
    return (await navigator.permissions.query({ name: 'local-fonts' as PermissionName })).state === 'granted'
  } catch {
    return false
  }
}

/** null when aborted. */
export async function officeFileToPdf(file: Picked, settings: OfficeSettings, signal: AbortSignal, progress: (percent: number | null) => void): Promise<OfficePdf | null> {
  if (isEncrypted(file.bytes)) throw new OfficeError('password')
  if (isDesktop && settings.installed) {
    progress(null)
    const stop = new Promise<'stopped'>((r) => signal.addEventListener('abort', () => r('stopped')))
    const out = await Promise.race([officeProgram(file, settings.fitWidth), stop])
    if (out === 'stopped' || signal.aborted) return null
    if (out) return { ...out, lost: [], replaced: [] }
  }
  const fonts = await loadFonts()
  const look = await mayReadFonts()
  const stopped = new Error('stopped')
  let last = 0
  try {
    const r = await officeToPdf(file.bytes, file.name, {
      sheet: { fitWidth: settings.fitWidth },
      fonts: {
        subset: fonts.subset,
        bundled: (serif, bold) => fonts.chain(serif ? 'serif' : 'sans', bold),
        installed: async (name) => (look && (await findInstalled(name)) ? (fonts.installed?.(name) ?? null) : null),
      },
      async picture(bytes, name) {
        if (/\.svg$/i.test(name)) return null
        const a: Asset = await importImage(bytes)
        return { bytes: a.bytes, mime: a.mime, width: a.width, height: a.height }
      },
      async step(done) {
        if (signal.aborted) throw stopped
        if (performance.now() - last < 40) return
        progress(Math.round(done * 100))
        await new Promise((r) => setTimeout(r))
        last = performance.now()
      },
    })
    return { ...r, by: 'app' }
  } catch (e) {
    if (e === stopped) return null
    throw e
  }
}
