import type { BodyEnv } from './body'
import { type DrawEnv, drawTree, EMU, fillPath, PAGE } from './drawing'
import { type PdfWriter, rectPath, type Sheet } from './pdf'
import { color, type ColorMap, colorMap, type Ctx, paint, readTheme } from './theme'
import { at, type El, kid, kids, n } from './xml'

interface Layer {
  el: El
  part: string
}
const holder = (sp: El) => {
  for (const k of kids(sp)) if (/^nv.*Pr$/.test(k.name)) return at(k, 'nvPr/ph')
  return null
}
const TITLE = /^(title|ctrTitle)$/
const kind = (ph: El) => ph.attrs.type ?? 'obj'
/** Placeholders of a layout and a master mean the same thing under different names. */
const family = (t: string) => (TITLE.test(t) ? 'title' : /^(dt|ftr|sldNum|hdr)$/.test(t) ? t : 'body')

/** Pages a presentation. Hidden slides are left out, as when printing. */
export async function drawSlides(ctx: Ctx, pdf: PdfWriter, step: (done: number) => Promise<void>) {
  const { opc } = ctx
  const main = opc.main
  const pres = opc.xml(main)!
  const size = kid(pres, 'sldSz')
  const [w, h] = [n(size, 'cx', 9144000) / EMU, n(size, 'cy', 6858000) / EMU]
  const first = n(pres, 'firstSlideNum', 1)
  const list = kids(kid(pres, 'sldIdLst'), 'sldId')
  const rels = opc.rels(main)
  let i = 0
  for (const id of list) {
    await step(i / list.length)
    const part = rels.get(id.attrs['r:id'] ?? '')?.target
    const slide = opc.xml(part)
    const number = first + i++
    if (!slide || !part || /^(0|false)$/.test(slide.attrs.show ?? '')) continue
    const up = (l: Layer, type: string): Layer | null => {
      const p = opc.part(l.part, type)
      const el = opc.xml(p)
      return el && p ? { el, part: p } : null
    }
    const top: Layer = { el: slide, part }
    const layout = up(top, 'slideLayout')
    const master = layout && up(layout, 'slideMaster')
    if (master) ctx.theme = readTheme(opc.xml(opc.part(master.part, 'theme')))
    const override = (l: Layer | null) => at(l?.el, 'clrMapOvr/overrideClrMapping')
    const map = colorMap(override(top) ?? override(layout) ?? kid(master?.el, 'clrMap'))
    const s = pdf.page(w, h)
    backdrop(s, ctx, map, [top, layout, master], w, h)
    const shows = (l: Layer | null) => l && !/^(0|false)$/.test(l.el.attrs.showMasterSp ?? '')
    const styles = kid(master?.el, 'txStyles')
    const find = (l: Layer | null, ph: El): El | null => {
      const all = kids(at(l?.el, 'cSld/spTree')).filter((sp) => holder(sp))
      const by = (f: (p: El) => boolean) => all.find((sp) => f(holder(sp)!)) ?? null
      const idx = ph.attrs.idx
      return (l === layout && idx !== undefined ? by((p) => p.attrs.idx === idx) : null) ?? by((p) => kind(p) === kind(ph)) ?? (l === master || idx === undefined ? by((p) => family(kind(p)) === family(kind(ph))) : null)
    }
    const inherit = (sp: El): El[] => {
      const ph = holder(sp)
      if (!ph) return []
      const l = find(layout, ph)
      const m = find(master, l ? (holder(l) ?? ph) : ph)
      return [m, l].filter((e): e is El => !!e)
    }
    const env = (part: string): DrawEnv => ({
      ctx, map, part, inherit,
      body: (sp, own): BodyEnv => {
        const ph = holder(sp)
        const f = ph && family(kind(ph))
        const style = kid(styles, !ph ? 'otherStyle' : f === 'title' ? 'titleStyle' : f === 'body' ? 'bodyStyle' : 'otherStyle')
        return {
          ctx, map, part, lists: [ph ? kid(pres, 'defaultTextStyle') : style, ph ? style : kid(pres, 'defaultTextStyle'), ...inherit(sp).map((e) => at(e, 'txBody/lstStyle'))],
          style: { size: 18, color: own.color ?? ctx.theme.colors[map.tx1] },
          fields: (t) => (t === 'slidenum' ? String(number) : null),
        }
      },
    })
    // The colour a shape's style gives its text wins over the general one.
    const coloured = (e: DrawEnv): DrawEnv => ({
      ...e,
      body: (sp, own) => {
        const b = e.body(sp, own)
        return own.color ? { ...b, lists: [...b.lists.slice(0, 2).map(plain), ...b.lists.slice(2)] } : b
      },
    })
    if (shows(top)) {
      if (shows(layout) && master) drawTree(s, at(master.el, 'cSld/spTree')!, { ...coloured(env(master.part)), skip: (sp) => !!holder(sp) }, PAGE)
      const tree = at(layout?.el, 'cSld/spTree')
      if (tree && layout) drawTree(s, tree, { ...coloured(env(layout.part)), skip: (sp) => !!holder(sp) }, PAGE)
    }
    const tree = at(slide, 'cSld/spTree')
    if (tree) drawTree(s, tree, coloured(env(part)), PAGE)
  }
}
/** A list style without its colours. */
const plains = new WeakMap<El, El>()
function plain(list: El | null | undefined): El | null {
  if (!list) return null
  let out = plains.get(list)
  if (!out) {
    out = { ...list, kids: kids(list).map((p) => ({ ...p, kids: kids(p).map((d) => (d.name === 'defRPr' ? { ...d, kids: kids(d).filter((k) => !/Fill$/.test(k.name)) } : d)) })) }
    plains.set(list, out)
  }
  return out
}

function backdrop(s: Sheet, ctx: Ctx, map: ColorMap, layers: (Layer | null)[], w: number, h: number) {
  for (const l of layers) {
    const bg = l && at(l.el, 'cSld/bg')
    if (!bg) continue
    const ref = kid(bg, 'bgRef')
    const idx = n(ref, 'idx')
    const el = idx > 1000 ? ctx.theme.backs[idx - 1001] : ctx.theme.fills[idx - 1]
    const own = color(ref, ctx.theme, map) ?? undefined
    const p = ref ? (el ? paint({ name: '', attrs: {}, kids: [el] }, ctx.theme, map, own) : own ? { fill: own.hex, alpha: 1 } : null) : paint(kid(bg, 'bgPr'), ctx.theme, map)
    const box = { x: 0, y: 0, w, h }
    const theme = ref && p?.picture ? ctx.opc.part(layers[2]?.part ?? '', 'theme') : null
    if (p) fillPath(s, { ctx, part: theme ?? l.part }, rectPath(0, 0, w, h), box, p)
    return
  }
}
