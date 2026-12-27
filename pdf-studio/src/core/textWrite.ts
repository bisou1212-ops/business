import { type PDFContext, PDFDict, type PDFObject, type PDFPageLeaf, PDFRef } from 'pdf-lib'
import { glyphHex } from './fontEmbed'
import { apply, invert, type Matrix, mul } from './geometry'
import { escapeName, type Bounds, readPageText, type Show, type Unit } from './pageText'
import { PdfFont } from './pdfFont'
import { isParagraph, originalOf } from './paragraph'
import { type PictureEdit, placesOf, type Shift, withPictures, writePictures } from './pictures'
import { type FlowIn, planPush } from './push'
import { pushAnnotations, pushContent } from './pushWrite'
import { hideOldText, rewrite, streamsOf } from './streamWrite'
import { type EditFonts, layoutEdit, type Placed, type RowLayout, type TextEdit } from './textEdit'
import type { Ttf } from './ttf'

const f = (n: number) => String(+n.toFixed(5))
const hexToRgb = (hex: string) => [1, 3, 5].map((i) => f(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ')
const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** Slant of made-up italics, and line width of made-up bold in em. */
const SLANT = 0.21
const BOLD = 0.03

/**
 * Rewrites the edited lines inside the page's own content. The old characters are taken out of the
 * file, new ones are written at the same point of the stream, and every other byte stays as it was.
 * A page that runs over is written one `part` at a time: 0 is the page itself. Returns the
 * annotations that belong to other parts.
 */
export function applyTextEdits(ctx: PDFContext, leaf: PDFPageLeaf, edits: TextEdit[], fonts: EditFonts, useFont: (font: Ttf, glyphs: number[], text: string) => PDFRef, flow?: FlowIn, part = 0, pictures: PictureEdit[] = [], asset: (id: string) => PDFRef = () => { throw new Error('No asset') }, dropped?: Set<PDFRef>): Map<number, PDFObject[]> {
  const text = readPageText(ctx, leaf)
  const base: Matrix = [1, 0, 0, -1, -text.crop.x, text.crop.y + text.crop.h]
  const { touched, touch, addResource, finish } = streamsOf(ctx, leaf, text)

  // Before any line is rewritten: that takes precedence over what is done here to the same operator.
  const plan = planPush(withPictures(text, pictures), edits, fonts, flow)
  const shifts = new Map<Unit, Shift | null>()
  const split = plan.breaks.length > 0
  const pushed = plan.empty ? null : pushContent(text, plan, base, {
    wrap: (scope, from, to, before, after) => void touch(scope).wraps.push({ from, to, before, after }),
    replace: (scope, index, s) => void touch(scope).splices.set(index, s),
    bbox: (scope, box) => void (touch(scope).bbox = box),
    remove: (show) => void touch(show.scope).removed.set(show, new Set(show.items.filter((x) => typeof x !== 'number'))),
    picture: (unit, shift) => void shifts.set(unit, shift),
  }, part, new Set(edits.flatMap((e) => e.flow?.lines ?? [e.line])), placesOf(text, pictures))
  // A part of a page is used on its own and has to be a single stream.
  if (part) touch(text.root)
  const away = pushed ? pushAnnotations(ctx, leaf, plan, base, part) : new Map<number, PDFObject[]>()

  /**
   * New text may stand where the file paints a background later on, as word processors do for
   * every line. It then has to come after that. `box` is where it goes, `home` where it came from.
   */
  const hostFor = (show: Show, box: Bounds, home: Bounds): Show => {
    const hides = [...text.paths.flatMap((p) => (p.cover && p.scope === show.scope ? [{ at: p.ops[p.ops.length - 1], box: p.cover }] : [])),
      ...text.units.flatMap((u) => (u.scope === show.scope && !u.inner ? [{ at: u.to, box: u.box }] : []))]
      .filter((h) => h.at > show.index && !meets(h.box, home))
      .filter((h) => {
        const [dx, dy] = pushed ? plan.point([(h.box[0] + h.box[2]) / 2, (h.box[1] + h.box[3]) / 2], h.box) : [0, 0]
        return meets([h.box[0] + dx, h.box[1] + dy, h.box[2] + dx, h.box[3] + dy], box)
      })
    if (!hides.length) return show
    const after = Math.max(...hides.map((h) => h.at))
    const fits = (s: Show) => s.scope === show.scope && s.index > after && s.state.gs === show.state.gs && !s.lost && s.state.ctm.every((n, i) => Math.abs(n - show.state.ctm[i]) < 1e-6)
      && s.state.clip.every((n, i) => (i < 2 ? n <= box[i] + 1 : n >= box[i] - 1))
    return text.shows.find(fits) ?? show
  }

  for (const edit of edits) {
    const line = originalOf(text, edit.line, edit.flow?.lines)
    if (!line?.editable) throw new Error(`Text line ${edit.line} not found`)
    const layout = layoutEdit(text, line, edit, fonts)
    const here = (r: RowLayout) => !split || (line.y >= plan.foot ? !part : plan.strip(line.y - line.up[1] * r.y + plan.line(line.id)[1] - 1) === part)
    // Lines of a paragraph that stay the same are not touched at all.
    const kept = layout.rows.flatMap((r) => (r.kept !== undefined && here(r) && isParagraph(line) ? [line.rows[r.kept]] : []))
    const old = line.chars.filter((_, i) => !kept.some((r) => i >= r.from && i < r.to))
    const extra = isParagraph(line) ? line.flow.lines.filter((id) => !kept.some((r) => r.id === id)).flatMap((id) => text.lines.find((l) => l.id === id)!.extra) : line.extra
    for (const g of [...old.flatMap((c) => c.glyph ?? []), ...extra]) {
      const { removed } = touch(g.show.scope)
      if (!removed.has(g.show)) removed.set(g.show, new Set())
      removed.get(g.show)!.add(g)
    }
    if (split && !here(layout.rows[0])) {
      // What the line shows outside of the page is no text of its own, and stays with its beginning.
      const still = new Set(kept.flatMap((r) => line.chars.slice(r.from, r.to).map((c) => c.glyph)))
      for (const show of new Set(line.chars.flatMap((c) => c.glyph?.show ?? []))) {
        const set = touch(show.scope).removed
        set.set(show, new Set([...(set.get(show) ?? []), ...show.items.filter((x) => typeof x !== 'number' && !still.has(x))] as never))
      }
    }
    const placed = layout.placed.filter((p) => !layout.rows.some((r) => (r.kept !== undefined || !here(r)) && p.i >= r.from && p.i < r.to))
    const lastShow = new Map<number, Show>()
    /** Once a piece has been put off, what follows it comes after it as well. */
    let floor: Show | null = null
    for (const run of runs(placed)) {
      const style = edit.styles[run[0].style]
      const from = line.styles[style.from]
      // Where its own characters stood, so that the reading order of the file stays the same.
      const own = run.flatMap((p) => line.chars[edit.chars[p.i].g ?? -1] ?? []).find((c) => c.glyph && c.style === style.from)
      const show = own?.glyph?.show ?? lastShow.get(style.from) ?? from.show
      lastShow.set(style.from, show)
      const { state, tm, scope } = show
      const name = run[0].font instanceof PdfFont
        ? run[0].font === from.font && state.fontName ? state.fontName : addResource(scope, 'Font', run[0].font.raw)
        : addResource(scope, 'Font', useFont(run[0].font as Ttf, run.map((p) => p.gid), run.map((p) => p.ch).join('')))
      const size = (state.size * style.size) / from.size
      const lift = from.rise
      const [sx, sy] = pushed?.(show, edit.line) ?? [0, 0]
      const at: [number, number] = [sx + line.x + line.dir[0] * run[0].x + line.up[0] * (lift - run[0].y), sy + line.y + line.dir[1] * run[0].x + line.up[1] * (lift - run[0].y)]
      const [e, g] = apply(invert(mul(base, state.ctm)), at)
      let m: Matrix = [tm[0], tm[1], tm[2], tm[3], 0, 0]
      if (style.italic) m = mul(m, [1, 0, SLANT / (state.th || 1), 1, 0, 0])
      const wide = run[run.length - 1].x - run[0].x + style.size * 0.5
      const boxAt = ([x, y]: [number, number], w: number): Bounds => {
        const [x2, y2] = [x + line.dir[0] * w + line.up[0] * style.size * 0.6, y + line.dir[1] * w + line.up[1] * style.size * 0.6]
        return [Math.min(x, x2), Math.min(y, y2), Math.max(x, x2), Math.max(y, y2)]
      }
      const first = show.items.find((x) => typeof x !== 'number')
      let host = first ? hostFor(show, boxAt(at, wide), boxAt([first.x, first.y], style.size * 0.5)) : show
      if (floor && floor.scope === scope && host.index < floor.index && floor.state.ctm.every((n, i) => n === state.ctm[i]) && floor.state.gs === state.gs) host = floor
      if (host !== show) floor = host
      const out = [`/${escapeName(name)} ${f(size)} Tf 0 Tc 0 Tw 0 Ts`, `${[...m.slice(0, 4), e, g].map(f).join(' ')} Tm`]
      if (host !== show) {
        const { space, paint, op } = state.fill
        out.push(`${f((state.th || 1) * 100)} Tz ${state.mode} Tr`, `${space ? `${space} cs ` : ''}${op ? `${paint} ${op}` : ''}`)
      }
      if (style.color) out.push(`${hexToRgb(style.color)} rg`)
      if (style.bold) {
        const { space, paint, op } = state.fill
        const stroke = style.color ? `${hexToRgb(style.color)} RG` : `${space ? `${space} CS ` : ''}${op ? `${paint} ${op.toUpperCase()}` : ''}`
        const scale = Math.sqrt(Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2])) || 1
        out.push(`${stroke} ${f((style.size * BOLD) / scale)} w 1 j [] 0 d 2 Tr`)
      }
      // Advances are given in thousandths of the font size, before horizontal scaling.
      const em = style.size * from.hscale
      const parts = run.map((p, i) => {
        const shown = p.code ? hexOf(p.code.bytes) : glyphHex([p.gid]).slice(1, -1)
        const own = p.code ? p.code.w : (p.font as Ttf).advance(p.gid) / 1000
        const wanted = run[i + 1] ? (run[i + 1].x - p.x) / em : own
        return [shown, Math.round((own - wanted) * 1e5) / 100] as const
      })
      let body = '<'
      for (const [shown, k] of parts) body += Math.abs(k) < 0.02 ? shown : `${shown}> ${k} <`
      out.push(`[${body}>] TJ`)
      const { added } = touch(scope)
      if (!added.has(host)) added.set(host, [])
      if (from.shift) {
        const [e2, g2] = apply(invert(mul(base, state.ctm)), [at[0] + from.shift[0], at[1] + from.shift[1]])
        out.push(`${[...m.slice(0, 4), e2, g2].map(f).join(' ')} Tm`, out[out.length - 1])
      }
      added.get(host)!.push(out.join(' '))
    }
  }

  for (const [scope, t] of touched) {
    for (const show of new Set([...t.removed.keys(), ...t.added.keys()])) {
      t.splices.set(show.index, rewrite(show, t.removed.get(show) ?? new Set(), t.added.get(show) ?? [], t.wraps.find((w) => w.from === show.index)))
      t.wraps = t.wraps.filter((w) => w.from !== show.index)
      for (const i of show.marked) hideOldText(scope, i, t)
    }
  }
  if (pictures.length) writePictures(ctx, text, pictures, (u) => (pushed ? (shifts.get(u) ?? null) : { v: [0, 0], carrier: null }), {
    current: (scope, i) => touched.get(scope)?.splices.get(i),
    replace: (scope, i, s) => void touch(scope).splices.set(i, s),
    after: (scope, i, s) => void touch(scope).wraps.push({ from: i, to: i, before: '', after: s }),
    resource: addResource,
    asset,
    resources: (scope, names) => {
      const from = touched.get(scope)?.resources ?? scope.resources
      const out = ctx.obj({}) as PDFDict
      for (const [kind, raw] of from?.entries() ?? []) {
        const d = ctx.lookup(raw)
        if (!(d instanceof PDFDict)) out.set(kind, raw)
        else {
          const few = ctx.obj({}) as PDFDict
          for (const [k, v] of d.entries()) if (names.has(k.toString().slice(1))) few.set(k, v)
          out.set(kind, few)
        }
      }
      return out
    },
  })
  finish(dropped)
  return away
}

/** Neighbouring characters that can be written with one operator. */
function runs(placed: Placed[]) {
  const out: Placed[][] = []
  let open = false
  for (const p of placed) {
    if (!p.font) {
      open = false
      continue
    }
    const last = out[out.length - 1]
    if (open && last[0].style === p.style && last[0].font === p.font && last[0].y === p.y) last.push(p)
    else out.push([p])
    open = true
  }
  return out
}

const meets = (a: Bounds, b: Bounds) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1
