import type { Box } from '../geometry'
import type { PageLayout, Para, Run } from './layout'
import { esc, type Image, officeFont, Package, rgb } from './office'

export interface SlidesInput {
  pages: PageLayout[]
  /** The page without the text that is on the slide by itself. */
  picture(page: number, box: Box): Promise<Image>
  progress?(page: number): void
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

export async function writePptx({ pages, picture, progress }: SlidesInput): Promise<Uint8Array> {
  const pkg = new Package()
  const DECK = 'ppt/presentation.xml'
  // All slides have the size of the first; others are fitted into it. PowerPoint takes 1 to 56 inches.
  const base = Math.min(1, 4030 / Math.max(pages[0].w, pages[0].h)) * Math.max(1, 72 / Math.min(pages[0].w, pages[0].h))
  const [W, H] = [pages[0].w * base, pages[0].h * base]
  const ids: string[] = []
  for (const [i, page] of pages.entries()) {
    progress?.(i)
    const path = `ppt/slides/slide${i + 1}.xml`
    const k = Math.min(W / page.w, H / page.h)
    const [ox, oy] = [(W - page.w * k) / 2, (H - page.h * k) / 2]
    const emu = (v: number) => Math.round(v * 12700)
    const frame = (b: Box, turn = 0) => `<a:xfrm${turn ? ` rot="${turn * 60000}"` : ''}><a:off x="${emu(ox + b.x * k)}" y="${emu(oy + b.y * k)}"/><a:ext cx="${emu(Math.max(1, b.w * k))}" cy="${emu(Math.max(1, b.h * k))}"/></a:xfrm>`
    let id = 1
    const rel = pkg.link(path, 'image', `../${pkg.image('ppt', await picture(i, { x: 0, y: 0, w: page.w, h: page.h }))}`)
    let shapes = `<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Page ${i + 1}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame({ x: 0, y: 0, w: page.w, h: page.h })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
    for (const t of page.texts.filter((x) => x.clean)) {
      const { box, turn } = textFrame(t)
      const lead = t.lead || t.size * 1.2
      const para = `<a:p><a:pPr${t.align === 'left' ? '' : ` algn="${{ center: 'ctr', right: 'r', justify: 'just' }[t.align]}"`}${t.rows > 1 && Math.abs(t.first - t.left) > 0.5 && t.align !== 'center' && t.align !== 'right' ? ` marL="${emu(Math.max(0, t.left - box.x) * k)}" indent="${emu((t.first - t.left) * k)}"` : ''}><a:lnSpc><a:spcPts val="${Math.min(158400, Math.max(100, Math.round(lead * k * 100)))}"/></a:lnSpc></a:pPr>${t.parts.flatMap((p) => p.runs).map((r) => run(r, k)).join('')}</a:p>`
      shapes += `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(box, turn)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${t.rows > 1 ? 'square' : 'none'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${para}</p:txBody></p:sp>`
    }
    pkg.part(path, 'officedocument.presentationml.slide', `<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    pkg.link(path, 'slideLayout', '../slideLayouts/slideLayout1.xml')
    ids.push(pkg.link(DECK, 'slide', `slides/slide${i + 1}.xml`))
  }
  const master = pkg.link(DECK, 'slideMaster', 'slideMasters/slideMaster1.xml')
  pkg.part(DECK, 'officedocument.presentationml.presentation.main', `<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${master}"/></p:sldMasterIdLst><p:sldIdLst>${ids.map((r, i) => `<p:sldId id="${256 + i}" r:id="${r}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${Math.round(W * 12700)}" cy="${Math.round(H * 12700)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`)
  const MASTER = 'ppt/slideMasters/slideMaster1.xml'
  const LAYOUT = 'ppt/slideLayouts/slideLayout1.xml'
  const layout = pkg.link(MASTER, 'slideLayout', '../slideLayouts/slideLayout1.xml')
  pkg.link(MASTER, 'theme', '../theme/theme1.xml')
  pkg.link(LAYOUT, 'slideMaster', '../slideMasters/slideMaster1.xml')
  pkg.part(MASTER, 'officedocument.presentationml.slideMaster', `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="${layout}"/></p:sldLayoutIdLst></p:sldMaster>`)
  pkg.part(LAYOUT, 'officedocument.presentationml.slideLayout', `<p:sldLayout ${NS} type="blank"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
  pkg.part('ppt/theme/theme1.xml', 'officedocument.theme', THEME)
  pkg.link('', 'officeDocument', DECK)
  return pkg.zip()
}

/** Where the text goes, as it lies before it is turned. */
function textFrame(t: Para): { box: Box; turn: number } {
  if (t.turn) {
    const flat = t.turn % 180 === 0
    const straight = t.turn % 90 === 0
    const [w, h] = flat ? [t.box.w, t.box.h] : straight ? [t.box.h, t.box.w] : [Math.hypot(t.box.w, t.box.h), t.size * 1.1]
    return { box: { x: t.box.x + (t.box.w - w) / 2, y: t.box.y + (t.box.h - h) / 2, w, h }, turn: t.turn }
  }
  const line = t.lead || t.size * 1.2
  const y = t.box.y + t.size * 0.52 - line / 2
  const h = line * t.rows
  if (t.rows > 1) {
    const x = Math.min(t.left, t.first)
    // A little wider, for fonts that are not quite the same.
    return { box: { x, y, w: (t.right - x) * 1.01 + 1, h }, turn: 0 }
  }
  return { box: { x: t.box.x, y, w: t.box.w, h }, turn: 0 }
}

function run(r: Run, k: number): string {
  const f = officeFont(r.font, r.serif)
  const size = Math.min(400000, Math.max(100, Math.round((r.shift ? r.size * 1.5 : r.size) * k * 100)))
  return `<a:r><a:rPr lang="ko-KR" altLang="en-US" sz="${size}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''}${Math.abs(r.spread) > 0.1 ? ` spc="${Math.round(r.spread * k * 100)}"` : ''}${r.shift ? ` baseline="${r.shift === 'super' ? 30000 : -25000}"` : ''} dirty="0"><a:solidFill><a:srgbClr val="${rgb(r.color)}"/></a:solidFill><a:latin typeface="${esc(f.latin)}"/><a:ea typeface="${esc(f.asian)}"/></a:rPr><a:t>${esc(r.text)}</a:t></a:r>`
}

const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
const line = `<a:ln w="6350">${fill}</a:ln>`
const none = '<a:effectStyle><a:effectLst/></a:effectStyle>'
const color = (tag: string, v: string) => `<a:${tag}><a:srgbClr val="${v}"/></a:${tag}>`
const font = '<a:latin typeface="맑은 고딕"/><a:ea typeface="맑은 고딕"/><a:cs typeface=""/>'
const THEME = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${color('dk1', '000000')}${color('lt1', 'FFFFFF')}${color('dk2', '44546A')}${color('lt2', 'E7E6E6')}${color('accent1', '4472C4')}${color('accent2', 'ED7D31')}${color('accent3', 'A5A5A5')}${color('accent4', 'FFC000')}${color('accent5', '5B9BD5')}${color('accent6', '70AD47')}${color('hlink', '0563C1')}${color('folHlink', '954F72')}</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${none.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
