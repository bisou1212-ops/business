import { strToU8, zipSync } from 'fflate'

/** Text for XML, without the characters it does not allow. */
export const esc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export interface Image {
  bytes: Uint8Array
  ext: 'png' | 'jpg'
}

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** The parts of an Office file and how they refer to each other. */
export class Package {
  private files: Record<string, Uint8Array> = {}
  private types: string[] = []
  private rels = new Map<string, string[]>()
  private images = 0

  part(path: string, type: string, xml: string) {
    this.files[path] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`)
    this.types.push(`<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-${type}+xml"/>`)
  }
  /** `target` is relative to the folder of `from`; '' stands for the package. */
  link(from: string, kind: string, target: string) {
    const list = this.rels.get(from) ?? []
    this.rels.set(from, list)
    const known = list.findIndex((r) => r.includes(`Target="${target}"`))
    if (known >= 0) return `rId${known + 1}`
    list.push(`<Relationship Id="rId${list.length + 1}" Type="${kind.startsWith('http') ? kind : `${R}/${kind}`}" Target="${target}"/>`)
    return `rId${list.length}`
  }
  /** Path of the picture inside `folder`. */
  image(folder: string, { bytes, ext }: Image) {
    const name = `media/image${++this.images}.${ext}`
    this.files[`${folder}/${name}`] = bytes
    return name
  }
  zip(): Uint8Array {
    this.files['docProps/core.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>PDF Studio</dc:creator></cp:coreProperties>`)
    this.link('', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')
    this.types.push('<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>')
    const all: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${this.types.join('')}</Types>`),
    }
    for (const [from, list] of this.rels) {
      const at = from.lastIndexOf('/') + 1
      all[from ? `${from.slice(0, at)}_rels/${from.slice(at)}.rels` : '_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`)
    }
    return zipSync({ ...all, ...this.files }, { level: 6, mtime: new Date(2000, 0, 1) })
  }
}

const KNOWN: [RegExp, string][] = [
  [/^(malgungothic|맑은고딕)/, '맑은 고딕'], [/^(batangche|바탕체)/, '바탕체'], [/^(batang|바탕)/, '바탕'], [/^(gulimche|굴림체)/, '굴림체'], [/^(gulim|굴림)/, '굴림'],
  [/^(dotumche|돋움체)/, '돋움체'], [/^(dotum|돋움)/, '돋움'], [/^(gungsuh|궁서)/, '궁서'], [/^(hcrbatang|함초롬바탕)/, '함초롬바탕'], [/^(hcrdotum|함초롬돋움)/, '함초롬돋움'],
  [/^(nanumgothiccoding|나눔고딕코딩)/, '나눔고딕코딩'], [/^(nanumbarungothic|나눔바른고딕)/, '나눔바른고딕'], [/^(nanumgothic|나눔고딕)/, '나눔고딕'], [/^(nanummyeongjo|나눔명조)/, '나눔명조'],
  [/^(hy.*(myeongjo|mjo|sinmun)|신명조|휴먼명조)/, '바탕'], [/^(hy.*(gothic|goth|graphic)|중고딕|견고딕|신그래픽)/, '돋움'],
  [/^timesnewroman|^times|^nimbusrom|^tinos|^termes/, 'Times New Roman'], [/^arialnarrow/, 'Arial Narrow'], [/^arial|^helvetica|^nimbussan|^liberationsans|^arimo/, 'Arial'], [/^couriernew|^courier|^liberationmono/, 'Courier New'],
  [/^liberationserif/, 'Times New Roman'], [/^segoeui/, 'Segoe UI'], [/^notosans(cjk)?kr/, 'Noto Sans KR'], [/^notoserif(cjk)?kr/, 'Noto Serif KR'],
]
const KOREAN = /[가-힣]|noto(sans|serif)(cjk)?kr|pretendard|gothic|myeongjo/i
/** What Office calls a font of a PDF, for Latin letters and for Korean ones. */
export function officeFont(name: string, serif: boolean): { latin: string; asian: string } {
  const plain = serif ? '바탕' : '맑은 고딕'
  const key = name.toLowerCase().replace(/[\s\-_,]/g, '')
  const hit = KNOWN.find(([re]) => re.test(key))?.[1]
  // Names that say nothing.
  if (!hit && (key.length < 4 || /^(cidfont|f\d|t\d|tt\d|font|ttf|unnamed|g_d|cm[a-z]{1,4}\d)/.test(key))) return { latin: serif ? 'Times New Roman' : plain, asian: plain }
  const own = hit ?? name.replace(/[-,_](regular|bold|italic|oblique|light|medium|semi-?bold|demi|roman|book|black|heavy|thin|extra.*|it|bd|mt|ps.*)+.*$/i, '').replace(/(PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return { latin: own, asian: KOREAN.test(own) ? own : plain }
}
/** RRGGBB for a colour written #rrggbb. */
export const rgb = (c: string) => c.slice(1).toUpperCase()
export const isPale = (c: string) => [1, 3, 5].every((i) => parseInt(c.slice(i, i + 2), 16) > 235)
