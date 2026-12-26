import { apply, applyVec, invert, rotation } from './geometry'
import type { PushPlan } from './push'
import type { Obj, Page } from './types'

/** Takes what the user has put on the page along when the text below it moves. */
export function moveObjects(page: Page, before: PushPlan, after: PushPlan): Obj[] {
  if ((before.empty && after.empty) || !page.objects.length) return page.objects
  return page.objects.map((o) => {
    const m = rotation(o.frame, page.width, page.height)
    const at = apply(invert(m), [o.x + o.w / 2, o.y + o.h / 2])
    // Where it stood over the original page.
    let home = at
    for (let i = 0; i < 4; i++) {
      const d = before.point(home)
      home = [at[0] - d[0], at[1] - d[1]]
    }
    const was = before.point(home)
    if (Math.hypot(home[0] + was[0] - at[0], home[1] + was[1] - at[1]) > 0.01) home = at
    const [a, b] = [before.point(home), after.point(home)]
    const [dx, dy] = applyVec(m, [b[0] - a[0], b[1] - a[1]])
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return o
    const moved = { ...o, x: o.x + dx, y: o.y + dy }
    if ('rects' in moved) moved.rects = moved.rects.map(([x, y, w, h]) => [x + dx, y + dy, w, h])
    return moved
  })
}
