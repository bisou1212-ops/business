/** Page at the top of the window and how far down it that is, in points. The viewer fills this in. */
let read = () => ({ index: 0, top: 0 })
export const viewPlace = () => read()
export const setViewPlace = (fn: typeof read) => {
  read = fn
}
