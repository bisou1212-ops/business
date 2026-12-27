import { strFromU8, unzipSync } from 'fflate'
import { type El, kids, parseXml } from './xml'

const MAX_SIZE = 600e6

export class OfficeError extends Error {
  constructor(readonly reason: 'legacy' | 'password' | 'broken' | 'empty' | 'unavailable', message: string = reason) {
    super(message)
  }
}
export interface Rel {
  target: string
  type: string
  external: boolean
}
const resolve = (from: string, target: string) => {
  if (target.startsWith('/')) return target.slice(1)
  const parts = from.split('/').slice(0, -1)
  for (const p of target.split('/')) {
    if (p === '..') parts.pop()
    else if (p !== '.') parts.push(p)
  }
  return parts.join('/')
}

/** The parts of a docx, xlsx or pptx file. */
export class Opc {
  private files: Record<string, Uint8Array>
  private names = new Map<string, string>()
  private parsed = new Map<string, El | null>()
  private links = new Map<string, Map<string, Rel>>()

  constructor(bytes: Uint8Array) {
    // The container of old formats, and of newer files with a password.
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new OfficeError('legacy')
    let total = 0
    try {
      this.files = unzipSync(bytes, { filter: (f) => (total += f.originalSize) < MAX_SIZE })
    } catch (e) {
      throw new OfficeError('broken', (e as Error).message)
    }
    if (total >= MAX_SIZE) throw new OfficeError('broken', 'too large')
    for (const k of Object.keys(this.files)) this.names.set(k.toLowerCase().replaceAll('\\', '/'), k)
  }
  bytes(path: string): Uint8Array | null {
    const name = this.names.get(path.toLowerCase())
    return name === undefined ? null : this.files[name]
  }
  /** Root element of a part, null when it is missing. */
  xml(path: string | undefined): El | null {
    if (!path) return null
    let el = this.parsed.get(path)
    if (el === undefined) {
      const b = this.bytes(path)
      const text = !b ? '' : b[0] === 0xff && b[1] === 0xfe ? new TextDecoder('utf-16le').decode(b) : strFromU8(b)
      el = b ? (kids(parseXml(text))[0] ?? null) : null
      this.parsed.set(path, el)
    }
    return el
  }
  rels(path: string): Map<string, Rel> {
    let map = this.links.get(path)
    if (!map) {
      const i = path.lastIndexOf('/') + 1
      map = new Map(kids(this.xml(`${path.slice(0, i)}_rels/${path.slice(i)}.rels`), 'Relationship').map((r) => {
        const external = r.attrs.TargetMode === 'External'
        return [r.attrs.Id, { target: external ? r.attrs.Target : resolve(path, r.attrs.Target ?? ''), type: (r.attrs.Type ?? '').split('/').pop()!, external }]
      }))
      this.links.set(path, map)
    }
    return map
  }
  /** Path of the first part of a kind that `path` refers to. */
  part(path: string, type: string): string | undefined {
    for (const r of this.rels(path).values()) if (r.type === type && !r.external) return r.target
  }
  get main(): string {
    const p = this.part('', 'officeDocument')
    if (!p) throw new OfficeError('broken', 'no document')
    return p
  }
  paths(re: RegExp): string[] {
    return [...this.names.values()].filter((k) => re.test(k))
  }
  media(): string[] {
    return [...this.names.values()].filter((k) => /\.(png|jpe?g|jfif|gif|bmp|webp|svg|tiff?|emf|wmf)$/i.test(k))
  }
}
