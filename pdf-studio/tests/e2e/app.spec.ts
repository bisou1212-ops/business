import { readFileSync } from 'node:fs'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { encrypt } from '../../src/core/qpdf'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { degrees, PDFDocument, PDFName, PDFString, rgb } from 'pdf-lib'
import { readPageText } from '../../src/core/pageText'
import { buildPdf } from '../../src/core/writer'
import { findPictures } from '../../src/core/pictures'
import { fonts, formPdf, makePdf, openPdf, page as docPage, textObj } from '../unit/helpers'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGOQWyD3/9kWhv8MJ+Tk/svJnWgAAEl7B/wvbw9sAAAAAElFTkSuQmCC', 'base64')
type File = { name: string; bytes: Uint8Array }

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  ;(page as Page & { errors?: string[] }).errors = errors
  // The system save dialog cannot be driven from a test; without it the app downloads the file.
  await page.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker)
  await page.goto('/')
})
test.afterEach(({ page }) => expect((page as Page & { errors?: string[] }).errors).toEqual([]))

const payload = (f: File) => ({ name: f.name, mimeType: f.name.endsWith('.png') ? 'image/png' : 'application/pdf', buffer: Buffer.from(f.bytes) })
async function choose(page: Page, trigger: Locator, ...files: File[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), trigger.click()])
  await chooser.setFiles(files.map(payload))
}
const open = async (page: Page, ...files: File[]) => {
  await tab(page, '홈')
  await choose(page, page.getByRole('button', { name: '열기', exact: true }), ...files)
  const last = files[files.length - 1].name
  await expect(page.getByRole('button', { name: `닫기 ${last}` }).or(page.getByRole('dialog'))).toBeVisible()
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name }).click()
const cmd = (page: Page, name: string) => page.getByRole('tabpanel').getByRole('button', { name, exact: true }).click()
const pageBox = (page: Page, n: number) => page.getByRole('region', { name: `페이지 ${n}`, exact: true })
const thumb = (page: Page, n: number) => page.getByRole('option', { name: `페이지 ${n}`, exact: true })

async function download(page: Page, act: () => Promise<unknown>) {
  const [d] = await Promise.all([page.waitForEvent('download'), act()])
  return { name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync(await d.path())) }
}
const save = (page: Page) => download(page, () => page.keyboard.press('Control+s'))
const texts = async (b: Uint8Array, pw?: string) => (await openPdf(b, pw)).pages.map((p) => p.text)

async function drag(page: Page, box: Locator, from: [number, number], to: [number, number]) {
  const b = (await box.boundingBox())!
  await page.mouse.move(b.x + from[0], b.y + from[1])
  await page.mouse.down()
  await page.mouse.move(b.x + (from[0] + to[0]) / 2, b.y + (from[1] + to[1]) / 2)
  await page.mouse.move(b.x + to[0], b.y + to[1])
  await page.mouse.up()
}

test('페이지 회전, 삭제, 복제, 이동 후 저장하고 실행 취소한다', async ({ page }) => {
  await open(page, { name: '보고서.pdf', bytes: await makePdf('A', 5) })
  await expect(page.getByRole('option')).toHaveCount(5)
  await tab(page, '페이지')
  await thumb(page, 2).click()
  await cmd(page, '삭제')
  await thumb(page, 1).click()
  await cmd(page, '오른쪽 회전')
  await cmd(page, '뒤로')
  await thumb(page, 4).click()
  await cmd(page, '복제')
  const out = await save(page)
  expect(out.name).toBe('보고서_편집.pdf')
  const { pages } = await openPdf(out.bytes)
  expect(pages.map((p) => p.text)).toEqual(['A-3', 'A-1', 'A-4', 'A-5', 'A-5'])
  expect(pages.map((p) => p.rotate)).toEqual([0, 90, 0, 0, 0])
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z')
  await expect(page.getByRole('option')).toHaveCount(5)
  await page.keyboard.press('Control+y')
  await expect(page.getByRole('option')).toHaveCount(4)
})

test('썸네일을 끌어 순서를 바꾸고 여러 개를 추출한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 4) })
  await thumb(page, 1).dragTo(thumb(page, 3), { targetPosition: { x: 60, y: 170 } })
  await expect(thumb(page, 3)).toHaveAttribute('aria-selected', 'true')
  await thumb(page, 1).click()
  await thumb(page, 3).click({ modifiers: ['Control'] })
  await expect(page.getByText('2개 선택')).toBeVisible()
  await tab(page, '페이지')
  const out = await download(page, () => cmd(page, '추출'))
  expect(await texts(out.bytes)).toEqual(['A-2', 'A-1'])
  expect(await texts((await save(page)).bytes)).toEqual(['A-2', 'A-3', 'A-1', 'A-4'])
})

test('파일을 병합하고 이미지와 빈 페이지를 넣는다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 2) })
  await tab(page, '페이지')
  await choose(page, page.getByRole('button', { name: '파일 삽입' }), { name: 'b.pdf', bytes: await makePdf('B', 2) }, { name: 'p.png', bytes: PNG })
  await expect(page.getByRole('option')).toHaveCount(5)
  await cmd(page, '빈 페이지')
  expect(await texts((await save(page)).bytes)).toEqual(['A-1', 'B-1', 'B-2', '', '', 'A-2'])
})

test('문서를 분할해 ZIP으로 받는다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 5) })
  await tab(page, '페이지')
  await cmd(page, '분할')
  await page.getByLabel('파일당 페이지 수').fill('9')
  await expect(page.getByText('1부터 5 사이')).toBeVisible()
  await page.getByLabel('범위 지정').check()
  await page.getByLabel('범위 (쉼표마다 파일 하나)').fill('1-2, 5')
  const zip = await download(page, () => page.getByRole('dialog').getByRole('button', { name: '분할' }).click())
  const { unzipSync } = await import('fflate')
  const files = unzipSync(zip.bytes)
  expect(Object.keys(files)).toEqual(['a_1.pdf', 'a_2.pdf'])
  expect(await texts(files['a_1.pdf'])).toEqual(['A-1', 'A-2'])
  expect(await texts(files['a_2.pdf'])).toEqual(['A-5'])
})

test('텍스트를 선택해 형광펜과 밑줄을 긋는다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('Hello', 1) })
  await page.getByRole('button', { name: '페이지 맞춤' }).click()
  const word = page.locator('.textLayer span', { hasText: 'Hello-1' })
  await tab(page, '주석')
  for (const name of ['형광펜', '밑줄']) {
    await cmd(page, name)
    const b = (await word.boundingBox())!
    await page.mouse.move(b.x + 1, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 5 })
    await page.mouse.up()
  }
  const [p] = (await openPdf((await save(page)).bytes)).pages
  expect(p.annotations.map((a) => a.subtype)).toEqual(['Highlight', 'Underline'])
  const [x1, y1, x2, y2] = p.annotations[0].rect
  // The word is drawn at (50, 100) in 20 pt Helvetica.
  expect(x1).toBeGreaterThan(44)
  expect(x2).toBeGreaterThan(100)
  expect(x2).toBeLessThan(130)
  expect(y1).toBeLessThan(100)
  expect(y2).toBeGreaterThan(112)
  expect(y2).toBeLessThan(128)
})

test('한글 텍스트를 입력하고 옮기고 속성을 바꾼다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 1) })
  await page.keyboard.press('t')
  await pageBox(page, 1).click({ position: { x: 100, y: 100 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('계약서 검토 완료 ①㎡')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-object=text]')).toContainText('계약서')
  await page.getByLabel('크기', { exact: true }).getByRole('spinbutton').fill('24')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '굵게' }).click()
  await page.getByRole('combobox', { name: '글꼴' }).selectOption('serif')
  const before = (await page.locator('[data-object=text]').boundingBox())!
  await drag(page, page.locator('[data-object=text]'), [10, 10], [110, 60])
  const after = (await page.locator('[data-object=text]').boundingBox())!
  expect(after.x - before.x).toBeCloseTo(100, 0)
  expect(after.y - before.y).toBeCloseTo(50, 0)
  const [p] = (await openPdf((await save(page)).bytes)).pages
  expect(p.text).toContain('계약서')
  expect(p.text).toContain('①㎡')
  expect(p.items.find((i) => i.str.includes('계약서'))!.transform[0]).toBeCloseTo(24)
  // Emptying a text box removes it.
  await page.locator('[data-object=text]').dblclick()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-object=text]')).toHaveCount(0)
})

/** Runs the print command and returns what the browser would send to the printer. */
async function printed(page: Page, fill?: () => Promise<unknown>) {
  await page.evaluate(() => {
    const w = window as { printCalls?: number }
    w.printCalls = 0
    window.print = () => void w.printCalls!++
  })
  await page.keyboard.press('Control+p')
  await fill?.()
  await page.getByRole('button', { name: '계속' }).click()
  await page.waitForFunction(() => (window as { printCalls?: number }).printCalls === 1)
  return new Uint8Array(await page.pdf({ preferCSSPageSize: true, printBackground: true }))
}
const sizes = async (b: Uint8Array) => (await openPdf(b)).pages.map((p) => p.view.slice(2).map((n) => Math.round(n / 5) * 5))

test('편집한 내용을 화면과 같게 인쇄한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 1, { size: [595.28, 841.89] }) })
  await tab(page, '주석')
  await cmd(page, '타원')
  await drag(page, pageBox(page, 1), [80, 80], [320, 260])
  await page.keyboard.press('t')
  await pageBox(page, 1).click({ position: { x: 120, y: 340 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('인쇄 확인 漢字')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  // Once it no longer changes: on a busy computer the letters may come late.
  let before: number[] = []
  await expect.poll(async () => {
    const last = before.join()
    before = await fingerprint(page, pageBox(page, 1))
    return before.join() === last
  }, { intervals: [500] }).toBe(true)
  const out = await printed(page)
  expect(await sizes(out)).toEqual([[595, 840]])
  await expect(page.locator('#print')).toHaveCount(0)
  await open(page, { name: 'printed.pdf', bytes: out })
  await expect(page).toHaveTitle(/^printed/)
  await expect(pageBox(page, 1).locator('canvas')).toHaveCount(1)
  expect(before.filter((v) => v < 230).length).toBeGreaterThan(50)
  // Drawing may take a while on a busy computer.
  await expect.poll(async () => {
    const after = await fingerprint(page, pageBox(page, 1))
    const diff = before.map((v, i) => Math.abs(v - after[i]))
    return diff.reduce((a, b) => a + b) / diff.length < 0.4 && Math.max(...diff) < 60
  }).toBe(true)
})

test('범위와 용지를 골라 인쇄하고 가로 페이지는 용지를 돌린다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 4, { size: [842, 1191] }) })
  await tab(page, '페이지')
  await thumb(page, 2).click()
  await cmd(page, '오른쪽 회전')
  const pick = (range: string, paper?: string) => async () => {
    await page.getByRole('textbox', { name: '인쇄할 페이지' }).fill('9')
    await expect(page.getByRole('button', { name: '계속' })).toBeDisabled()
    await page.getByRole('textbox', { name: '인쇄할 페이지' }).fill(range)
    if (paper) await page.getByRole('combobox').selectOption(paper)
  }
  expect(await sizes(await printed(page, pick('1-3')))).toEqual([[595, 840], [840, 595], [595, 840]])
  expect(await sizes(await printed(page, pick('2, 4', 'original')))).toEqual([[1190, 840], [840, 1190]])
})

test('모아찍기와 소책자로 인쇄한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 6, { size: [595, 842] }) })
  const many = await printed(page, async () => {
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: '모아찍기' }).check()
    await dialog.getByLabel('한 면에').selectOption('4')
    await dialog.getByLabel('쪽마다 테두리').check()
    await expect(dialog.getByRole('status')).toHaveText('6쪽을 2면에 인쇄합니다.')
    await expect(dialog.getByTestId('print-preview').locator('text')).toHaveText(['1', '2', '3', '4'])
    await dialog.getByLabel('순서').selectOption('down')
    await dialog.getByRole('button', { name: '다음 면' }).click()
    await expect(dialog.getByTestId('print-preview').locator('text')).toHaveText(['5', '6'])
  })
  expect(await sizes(many)).toEqual([[595, 840], [595, 840]])
  const booklet = await printed(page, async () => {
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: '소책자' }).check()
    await dialog.getByLabel('쪽마다 테두리').check()
    await expect(dialog.getByTestId('print-preview').locator('text')).toHaveText(['1'])
    await expect(dialog.getByRole('status')).toHaveText('6쪽을 4면에 인쇄합니다.')
  })
  expect(await sizes(booklet)).toEqual([[840, 595], [840, 595], [840, 595], [840, 595]])
  // Page 1 is on the right half of the first side; the left one stays empty.
  await open(page, { name: 'booklet.pdf', bytes: booklet })
  await expect(page).toHaveTitle(/^booklet/)
  const canvas = pageBox(page, 1).locator('canvas')
  await expect(canvas).toHaveCount(1)
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => {
    const half = c.width >> 1
    return [0, half].map((x) => c.getContext('2d')!.getImageData(x, 0, half, c.height).data.some((v, i) => i % 4 === 0 && v < 100))
  })).toEqual([false, true])
})
test('인쇄 준비를 취소할 수 있다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 120) })
  await page.evaluate(() => (window.print = () => { throw new Error('should not print') }))
  await page.keyboard.press('Control+p')
  await page.getByRole('button', { name: '계속' }).click()
  await page.getByRole('status').getByRole('button', { name: '취소' }).click()
  await expect(page.getByText('인쇄 준비 중')).toHaveCount(0)
  await expect(page.locator('#print')).toHaveCount(0)
})

const textLine = (page: Page, s: string) => page.locator(`[data-line*="${s}"]`).first()
/** A document made elsewhere: a subset Korean font, coloured text. */
const invoice = async () =>
  buildPdf({
    pages: [
      docPage(null, 0, { objects: [textObj('견적 금액 1,250원', { size: 20, color: '#1a4e8a', w: 300 }), textObj('납기 8주', { y: 200 })] }),
      docPage(null, 0, { objects: [textObj('둘째 쪽')] }),
    ],
    source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts,
  })

test('기존 텍스트를 같은 글꼴, 크기, 색으로 고치고 저장한다', async ({ page }) => {
  await open(page, { name: '견적.pdf', bytes: await invoice() })
  await cmd(page, '텍스트 편집')
  await textLine(page, '견적').click()
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  await expect(popup).toBeVisible()
  await expect(popup.getByLabel('글꼴')).toHaveValue('f0')
  await expect(popup.getByLabel('글꼴').locator('option:checked')).toHaveText('NotoSansKR-Regular')
  await expect(popup.getByLabel('크기')).toHaveValue('20')
  await expect(popup.getByLabel('색')).toHaveValue('#1a4e8a')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('0')
  await expect(popup.getByText('비슷한 글꼴')).toHaveCount(0)
  // Selection only: blue stays, one word becomes red and larger.
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(popup.getByText('선택한 글자에 적용')).toBeVisible()
  await popup.getByLabel('색').fill('#d92d20')
  await popup.getByLabel('크기').fill('24')
  await page.keyboard.press('Enter')
  await popup.getByRole('button', { name: '완료' }).click()
  await expect(popup).toHaveCount(0)
  const { bytes } = await save(page)
  expect(await texts(bytes)).toEqual(['견적 금액 1,2500원납기 8주', '둘째 쪽'])
  const doc = await PDFDocument.load(bytes)
  const line = readPageText(doc.context, doc.getPages()[0].node).lines[0]
  expect(line.styles.map((s) => [s.font.name, Math.round(s.size), s.color])).toEqual([['NotoSansKR-Regular', 24, '#d92d20'], ['NotoSansKR-Regular', 20, '#1a4e8a']])
})

test('텍스트 편집을 실행 취소하고, 되돌리면 수정 표시가 사라지고, 검색에 반영된다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await invoice() })
  await page.keyboard.press('e')
  await textLine(page, '납기').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' 확정')
  await expect(page.getByText('비슷한 글꼴로 넣은 글자: 확 정')).toBeVisible()
  // The note makes the window taller, which must not cover the line being typed.
  const [line, note] = [(await page.getByTestId('text-line').boundingBox())!, (await page.getByRole('toolbar', { name: '글자 속성' }).boundingBox())!]
  expect(note.y + note.height <= line.y || note.y >= line.y + line.height).toBe(true)
  await expect(page).toHaveTitle(/^●/)
  await page.keyboard.press('Control+z')
  await expect(page.getByLabel('편집할 줄')).toHaveValue('납기 8주')
  await expect(page).not.toHaveTitle(/^●/)
  await page.keyboard.press('Control+y')
  await expect(page.getByLabel('편집할 줄')).toHaveValue('납기 8주 확정')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+f')
  await page.getByPlaceholder('문서에서 찾기').fill('8주 확정')
  await expect(page.getByText('1 / 1')).toBeVisible()
  await page.getByPlaceholder('문서에서 찾기').press('Escape')
  await textLine(page, '납기').click()
  await page.getByRole('button', { name: '원래대로' }).click()
  await expect(page.getByLabel('편집할 줄')).toHaveValue('납기 8주')
  await expect(page.getByRole('button', { name: '원래대로' })).toBeDisabled()
})

test('회전한 페이지에서도 클릭한 줄을 고치고 화면과 저장 결과가 같다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await invoice() })
  await tab(page, '페이지')
  await cmd(page, '오른쪽 회전')
  await page.keyboard.press('e')
  await textLine(page, '납기').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('주 8')
  await page.keyboard.press('Escape')
  await page.keyboard.press('v')
  await page.waitForTimeout(700)
  const before = await fingerprint(page, pageBox(page, 1))
  const { bytes } = await save(page)
  await open(page, { name: 'b.pdf', bytes })
  await expect(page).toHaveTitle(/^b/)
  await expect(pageBox(page, 1).locator('canvas')).toHaveCount(1)
  await page.waitForTimeout(400)
  const after = await fingerprint(page, pageBox(page, 1))
  expect(before.filter((v) => v < 250).length).toBeGreaterThan(5)
  expect(Math.max(...before.map((v, i) => Math.abs(v - after[i])))).toBeLessThan(20)
  expect((await texts(bytes))[0]).toBe('견적 금액 1,250원주 8')
})

test('마우스로 글자를 선택하고 화면이 입력을 따라간다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await invoice() })
  await page.keyboard.press('e')
  await textLine(page, '견적').click()
  const box = page.getByTestId('text-line')
  const b = (await box.boundingBox())!
  await drag(page, box, [2, b.height / 2], [b.width - 2, b.height / 2])
  await expect(page.getByTestId('text-selection')).toBeVisible()
  const field = page.getByLabel('편집할 줄')
  expect(await field.evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, 12])
  await page.keyboard.press('Control+b')
  await expect(page.getByRole('button', { name: '굵게' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '줄 삭제' }).click()
  await expect(page.locator('[data-line=""]')).toHaveCount(1)
  expect((await texts((await save(page)).bytes))[0]).toBe('납기 8주')
})

const CONTRACT = '본 계약은 공급자와 구매자 사이에 체결되며 납기는 발주일로부터 여덟 주 이내로 한다 다만 상황에 따라 협의하여 조정할 수 있다'
const contract = async () =>
  buildPdf({
    pages: [docPage(null, 0, { objects: [textObj('계약 안내', { size: 20, y: 40 }), textObj(CONTRACT, { w: 260, h: 80, y: 100 }), textObj('끝', { y: 170 })] })],
    source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts,
  })
const rowsOn = async (bytes: Uint8Array) => {
  const doc = await PDFDocument.load(bytes)
  return readPageText(doc.context, doc.getPages()[0].node).lines.map((l) => l.chars.map((c) => c.ch).join(''))
}

test('문단을 고치면 줄이 다시 나뉘고 저장된다', async ({ page }) => {
  const bytes = await contract()
  const before = await rowsOn(bytes)
  await open(page, { name: '계약.pdf', bytes })
  await page.keyboard.press('e')
  const para = textLine(page, '본 계약은')
  await expect(para).toHaveAttribute('data-rows', String(before.length - 2))
  await para.click()
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  const field = page.getByLabel('편집할 줄')
  const caret = () => field.evaluate((e: HTMLTextAreaElement) => e.selectionEnd)
  // The keys follow the lines on the page.
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('End')
  const first = before[1].length
  expect(await caret()).toBe(before[1].trimEnd().length)
  await page.keyboard.press('ArrowDown')
  expect(await caret()).toBeGreaterThan(first + 5)
  await page.keyboard.press('Home')
  expect(await caret()).toBe(first)
  await page.keyboard.press('ArrowUp')
  expect(await caret()).toBe(0)
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await expect(page.getByTestId('text-selection')).toHaveCount(2)
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('다음 내용에 따라 ')
  await expect(popup.getByText('문단 전체에 적용')).toBeVisible()
  await expect(popup.getByRole('button', { name: '문단', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  const saved = await rowsOn((await save(page)).bytes)
  expect(saved.filter((l) => l !== '계약 안내' && l !== '끝').join('')).toBe(`다음 내용에 따라 ${CONTRACT}`)
  expect(saved.find((l) => l.startsWith('다음'))).toContain('본 계약은')
})

test('문단의 폭, 정렬, 줄 간격을 바꾸고 겹치면 알린다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await contract() })
  await page.keyboard.press('e')
  await textLine(page, '본 계약은').click()
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  await expect(popup.getByRole('alert')).toHaveCount(0)
  await popup.getByRole('button', { name: '길이가 바뀌면 아래 내용 옮기기' }).click()
  const grip = page.getByTestId('text-width').locator('rect').last()
  const b = (await grip.boundingBox())!
  const box = page.getByTestId('text-line')
  const tall = (await box.boundingBox())!.height
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x - 120, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(tall * 1.4)
  await expect(popup.getByRole('alert')).toContainText('겹치거나')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await box.boundingBox())!.height).toBeCloseTo(tall, 0)
  await popup.getByRole('button', { name: '오른쪽 정렬' }).click()
  await expect(popup.getByRole('button', { name: '오른쪽 정렬' })).toHaveAttribute('aria-pressed', 'true')
  await popup.getByLabel('줄 간격(%)').fill('110')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await box.boundingBox())!.height).toBeLessThan(tall)
  // Everything in the popup stays inside it.
  const outer = (await popup.boundingBox())!
  for (const el of await popup.locator('button, input, select').all()) {
    const r = (await el.boundingBox())!
    expect(r.x + r.width).toBeLessThanOrEqual(outer.x + outer.width)
  }
})

test('문단을 한 줄씩 고치다가 다시 문단으로 묶고, 긴 제목을 줄바꿈한다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await contract() })
  await page.keyboard.press('e')
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  const wrap = popup.getByRole('button', { name: '문단', exact: true })
  const field = page.getByLabel('편집할 줄')
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+Home')
  await wrap.click()
  await expect(popup.getByText('줄 전체에 적용')).toBeVisible()
  await page.keyboard.press('Home')
  await page.keyboard.type('제1조 ')
  await expect(field).toHaveValue(/^제1조 본 계약은/)
  await wrap.click()
  await expect(field).toHaveValue(`제1조 ${CONTRACT}`)
  await page.keyboard.press('Escape')
  await textLine(page, '계약 안내').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' 다만 상황에 따라 협의하여 조정할 수 있다 납기는 발주일로부터 여덟 주 이내로 한다')
  const box = page.getByTestId('text-line')
  const flat = (await box.boundingBox())!.height
  await wrap.click()
  await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(flat * 1.6)
  await page.keyboard.press('Escape')
  const rows = await rowsOn((await save(page)).bytes)
  expect(rows.join('')).toContain(`제1조 ${CONTRACT}`)
})

test('문단이 길어지면 아래 내용이 내려가고, 끄면 겹침을 알린다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await contract() })
  await page.keyboard.press('e')
  const last = textLine(page, '끝')
  const y = (await last.boundingBox())!.y
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' 다만 상황에 따라 협의하여 조정할 수 있다 납기는 발주일로부터 여덟 주 이내로 한다')
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  await expect.poll(async () => (await last.boundingBox())!.y).toBeGreaterThan(y + 20)
  await expect(popup.getByRole('alert')).toHaveCount(0)
  const push = popup.getByRole('button', { name: '길이가 바뀌면 아래 내용 옮기기' })
  await expect(push).toHaveAttribute('aria-pressed', 'true')
  await push.click()
  await expect.poll(async () => (await last.boundingBox())!.y).toBeCloseTo(y, 0)
  await expect(popup.getByRole('alert')).toContainText('겹치거나')
  await push.click()
  await page.keyboard.press('Escape')
  // Text that has moved can be edited where it is now.
  await last.click()
  await expect(page.getByLabel('편집할 줄')).toHaveValue('끝')
  await page.keyboard.press('End')
  await page.keyboard.type('맺음')
  await page.keyboard.press('Escape')
  await page.keyboard.press('v')
  await page.waitForTimeout(700)
  const before = await fingerprint(page, pageBox(page, 1))
  const { bytes } = await save(page)
  await open(page, { name: 'b.pdf', bytes })
  await expect(page).toHaveTitle(/^b/)
  // The notice about saving covers part of the page for a while.
  await expect(page.getByText('저장했습니다')).toHaveCount(0, { timeout: 10000 })
  await page.waitForTimeout(700)
  const after = await fingerprint(page, pageBox(page, 1))
  expect(Math.max(...before.map((v, i) => Math.abs(v - after[i])))).toBeLessThan(20)
  expect((await rowsOn(bytes)).at(-1)).toBe('끝맺음')
})

/** Two pages of the same kind, the first of them full. */
const report = async () => {
  const lines = (name: string, n: number, y: number) => Array.from({ length: n }, (_, i) => textObj(`${name} ${i + 1}번 항목`, { y: y + i * 28 }))
  const ends = (n: number) => [textObj('공급 계약서', { y: 20, size: 10 }), textObj(`- ${n} -`, { y: 800, size: 10 })]
  return buildPdf({
    pages: [
      docPage(null, 0, { objects: [...ends(1), textObj(CONTRACT, { w: 260, h: 80, y: 60 }), ...lines('가', 22, 150)] }),
      docPage(null, 0, { objects: [...ends(2), ...lines('나', 6, 60)] }),
    ],
    source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts,
  })
}
const allRows = async (bytes: Uint8Array) => {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map((p) => readPageText(doc.context, p.node).lines.sort((a, b) => a.y - b.y).map((l) => l.chars.map((c) => c.ch).join('').trim()))
}

test('넘친 내용이 다음 쪽 머리말 아래로 가고, 줄이면 돌아온다', async ({ page }) => {
  const bytes = await report()
  const was = await allRows(bytes)
  await open(page, { name: '계약.pdf', bytes })
  await page.keyboard.press('e')
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' 다만 상황에 따라 협의하여 조정할 수 있다 납기는 발주일로부터 여덟 주 이내로 한다')
  const popup = page.getByRole('toolbar', { name: '글자 속성' })
  await expect(popup.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // The moved line is found, and can be edited, on the next page.
  const second = page.locator('[data-page]').nth(1)
  const moved = second.locator('[data-line^="가 22번"]')
  await expect(moved).toHaveCount(1)
  await moved.scrollIntoViewIfNeeded()
  await moved.click()
  await expect(page.getByLabel('편집할 줄')).toHaveValue('가 22번 항목')
  await page.keyboard.press('End')
  await page.keyboard.type(' 수정')
  await page.keyboard.press('Escape')
  await expect(second.locator('[data-line="가 22번 항목 수정"]')).toHaveCount(1)
  await page.keyboard.press('v')
  const { bytes: out } = await save(page)
  const [a, b] = await allRows(out)
  expect(a.at(-1)).toBe('- 1 -')
  expect(b[0]).toBe('공급 계약서')
  expect(b.filter((x) => x.startsWith('가')).at(-1)).toBe('가 22번 항목 수정')
  expect(b.filter((x) => x.startsWith('나'))).toHaveLength(6)
  expect(b.at(-1)).toBe('- 2 -')
  // One step back each, and everything is where it was.
  for (let i = 0; i < 12; i++) await page.keyboard.press('Control+z')
  expect(await allRows((await save(page)).bytes)).toEqual(was)
})

test('쪽 끝에서 입력하면 새 쪽으로 이어지고 커서가 따라간다', async ({ page }) => {
  const bytes = await buildPdf({
    pages: [docPage(null, 0, { objects: [textObj(CONTRACT, { w: 260, h: 80, y: 700 })] })],
    source: () => { throw new Error() }, asset: () => { throw new Error() }, fonts,
  })
  await open(page, { name: '계약.pdf', bytes })
  await page.keyboard.press('e')
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+End')
  for (let i = 0; i < 4; i++) await page.keyboard.type(' 납기는 발주일로부터 여덟 주 이내로 한다')
  await expect(page.locator('[data-page]')).toHaveCount(2)
  const next = (await page.locator('[data-page]').nth(1).boundingBox())!
  const caret = (await page.locator('.text-caret').boundingBox())!
  expect(caret.y).toBeGreaterThan(next.y)
  expect(caret.y).toBeLessThan(next.y + next.height / 4)
  await expect(page.getByTestId('text-line')).toHaveCount(2)
  // A click in the part on the new page puts the caret there.
  const box = (await page.getByTestId('text-line').nth(1).boundingBox())!
  await page.mouse.click(box.x + 3, box.y + 6)
  const field = page.getByLabel('편집할 줄')
  const spot = await field.evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.value.length])
  expect(spot[0]).toBeGreaterThan(spot[1] / 3)
  await page.keyboard.type('확인')
  await page.keyboard.press('Escape')
  await page.keyboard.press('v')
  const rows = await allRows((await save(page)).bytes)
  expect(rows).toHaveLength(2)
  expect(rows[1][0]).toMatch(/^확인/)
})

test('글이 짧아지면 아래 내용이 올라온다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await contract() })
  await page.keyboard.press('e')
  const last = textLine(page, '끝')
  const y = (await last.boundingBox())!.y
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('짧은 글')
  await expect.poll(async () => (await last.boundingBox())!.y).toBeLessThan(y - 20)
  await page.getByRole('button', { name: '길이가 바뀌면 아래 내용 옮기기' }).click()
  await expect.poll(async () => (await last.boundingBox())!.y).toBeCloseTo(y, 0)
})

test('쪽 번호를 새로 매기면 원래 번호를 지우고, 넘쳐서 생긴 쪽과 옮긴 쪽에도 맞는 번호가 붙는다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await report() })
  await tab(page, '삽입')
  await cmd(page, '쪽 번호')
  const form = page.getByRole('dialog')
  await expect(form.getByRole('status')).toHaveText('찾은 쪽: 쪽 번호 2쪽, 머리말·꼬리말 2쪽')
  await expect(form.getByLabel('문서에 원래 있던 것')).toHaveValue('numbers')
  const footer = form.getByLabel('꼬리말 가운데')
  await expect(footer).toBeFocused()
  await footer.fill('')
  await form.getByRole('button', { name: '+ 쪽 번호' }).click()
  await page.keyboard.type(' / ')
  await form.getByRole('button', { name: '+ 전체 쪽수' }).click()
  await expect(footer).toHaveValue('{쪽} / {전체}')
  await form.getByLabel('머리말 오른쪽').fill('대외비')
  await expect(form.locator('[data-mark="1 / 2"]')).toHaveCount(1)
  await form.getByRole('button', { name: '적용' }).click()
  await expect(pageBox(page, 1).locator('[data-mark="1 / 2"]')).toHaveCount(1)

  // A page put in for text that runs over.
  await page.keyboard.press('e')
  await textLine(page, '본 계약은').click()
  await page.keyboard.press('Control+End')
  for (let i = 0; i < 40; i++) await page.keyboard.type(' 납기는 발주일로부터 여덟 주 이내로 한다')
  await page.keyboard.press('Escape')
  await page.keyboard.press('v')
  await expect(page.getByRole('option')).toHaveCount(3)
  const { bytes } = await save(page)
  const rows = await allRows(bytes)
  expect(rows.map((r) => r.at(-1))).toEqual(['1 / 3', '2 / 3', '3 / 3'])
  expect(rows.map((r) => r.includes('대외비'))).toEqual([true, true, true])
  expect(rows.flat().filter((x) => /^- \d -$/.test(x))).toEqual([])

  // Moved pages are numbered by their new place; the settings come back on a double click.
  await tab(page, '페이지')
  await thumb(page, 3).click()
  await cmd(page, '앞으로')
  expect((await allRows((await save(page)).bytes)).map((r) => r.at(-1))).toEqual(['1 / 3', '2 / 3', '3 / 3'])
  await pageBox(page, 2).locator('[data-mark="대외비"]').dblclick()
  await expect(form.getByLabel('머리말 오른쪽')).toHaveValue('대외비')
  await form.getByRole('button', { name: '모두 지우기' }).click()
  const back = await allRows((await save(page)).bytes)
  expect(back[0].at(-1)).toBe('- 1 -')
  expect(back.flat()).not.toContain('대외비')
})

test('쪽 번호 범위와 시작 번호, 추출한 쪽의 번호', async ({ page }) => {
  await open(page, { name: '보고서.pdf', bytes: await makePdf('A', 4) })
  await tab(page, '삽입')
  await cmd(page, '쪽 번호')
  const form = page.getByRole('dialog')
  await form.getByLabel('첫 쪽 제외').check()
  await expect(form.getByLabel('시작 번호')).toHaveValue('2')
  await form.getByLabel('시작 번호').fill('')
  await expect(form.getByRole('button', { name: '적용' })).toBeDisabled()
  await form.getByLabel('시작 번호').fill('1')
  await form.getByRole('button', { name: '적용' }).click()
  await tab(page, '페이지')
  await thumb(page, 4).click()
  // A blank page gets the next number.
  await cmd(page, '빈 페이지')
  expect(await texts((await save(page)).bytes)).toEqual(['A-1', 'A-2- 1 -', 'A-3- 2 -', 'A-4- 3 -', '- 4 -'])
  await thumb(page, 3).click()
  expect(await texts((await download(page, () => cmd(page, '추출'))).bytes)).toEqual(['A-3- 2 -'])
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect(await texts((await save(page)).bytes)).toEqual(['A-1', 'A-2', 'A-3', 'A-4'])
})

/** A scan as scanners make it: a picture that fills the page, here lying on its side in the file. */
async function scanned() {
  const doc = await PDFDocument.create()
  const text = doc.addPage([595, 842])
  text.drawText('This page has text of its own and does not need to be read again.', { x: 50, y: 700, size: 12 })
  const jpg = await doc.embedJpg(readFileSync('tests/fixtures/contract.jpg'))
  const p = doc.addPage([595, 300])
  p.drawImage(jpg, { x: 0, y: 0, width: 595, height: 300 })
  p.setRotation(degrees(90))
  return Buffer.from(await doc.save())
}

test('스캔한 쪽의 글자를 인식해 검색하고 저장한다', async ({ page }) => {
  test.setTimeout(120000)
  await open(page, { name: '스캔.pdf', bytes: await scanned() })
  await tab(page, '도구')
  await expect(page.getByRole('button', { name: '인식한 글자' })).toBeDisabled()
  await cmd(page, '글자 인식(OCR)')
  const form = page.getByRole('dialog')
  // Only the scan is offered.
  await expect(form.getByText('글자 정보가 없는 쪽 모두 (1쪽)')).toBeVisible()
  await form.getByRole('button', { name: '인식 시작' }).click()
  const line = (part: string) => form.locator(`input[value*="${part}"]`)
  await expect(line('공급하는 유압 실린더')).toBeVisible({ timeout: 90000 })
  await expect(line('공급 계약을 체결한다')).toHaveCount(1)
  await expect(form.getByText('1쪽을 인식했습니다.')).toBeVisible()
  await form.getByRole('button', { name: '닫기' }).click()

  await page.keyboard.press('Control+f')
  await page.getByPlaceholder('문서에서 찾기').fill('유압 실린더')
  const hit = page.locator('[data-hit=active]').first()
  await expect(hit).toBeVisible()
  await page.keyboard.press('Escape')

  const { bytes } = await save(page)
  expect((await texts(bytes))[1]).toMatch(/유압 실린더/)
  // Once saved, the page counts as one with text; undo takes it off again.
  await page.keyboard.press('Control+z')
  expect((await texts((await save(page)).bytes))[1]).toBe('')

  // Opened again, it can be corrected: from the page, with the text tool.
  await open(page, { name: '다시.pdf', bytes })
  await expect(page).toHaveTitle(/^다시/)
  await thumb(page, 2).click()
  await page.keyboard.press('e')
  await page.locator('[data-ocr-line*="공급하는 유압 실린더"]').click()
  const typed = form.locator('input:focus')
  await expect(typed).toHaveValue(/유압 실린더/)
  await expect(form.locator('[data-row]:focus-within canvas')).toBeVisible()
  // Emptied on the way, as when everything is typed anew.
  const old = await typed.inputValue()
  await typed.fill('')
  await typed.fill(old.replace('실린더', '펌프'))
  await expect(typed).toHaveValue(/유압 펌프/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+f')
  await page.getByPlaceholder('문서에서 찾기').fill('유압 펌프')
  await expect(hit).toBeVisible()
  await page.keyboard.press('Escape')
  const fixed = (await texts((await save(page)).bytes))[1]
  expect(fixed).toMatch(/유압\s*펌프/)
  expect(fixed.length).toBeLessThan(old.length * 12)
  // Undone, the file is as it was opened.
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z')
  expect((await texts((await save(page)).bytes))[1]).toBe((await texts(bytes))[1])

  // A line that is missing can be put in: its place is drawn on the scan.
  await page.locator('[data-ocr-line*="공급하는 유압 실린더"]').click()
  const row = Number(await form.locator('[data-row]:focus-within').getAttribute('data-row'))
  await form.getByRole('button', { name: '빠진 줄 추가' }).click()
  const place = form.getByTestId('ocr-place')
  const read = place.locator('rect')
  const count = await read.count()
  await read.nth(row).scrollIntoViewIfNeeded()
  const where = (await read.nth(row).boundingBox())!
  const whole = (await place.boundingBox())!
  await form.getByRole('button', { name: '추가 그만두기' }).click()
  await form.locator(`[data-row="${row}"] input`).fill('')
  await page.keyboard.press('Tab')
  await form.getByRole('button', { name: '빠진 줄 추가' }).click()
  await expect(read).toHaveCount(count - 1)
  await read.nth(Math.max(0, row - 1)).scrollIntoViewIfNeeded()
  const now = (await place.boundingBox())!
  const [x, y] = [where.x - whole.x + now.x, where.y - whole.y + now.y]
  await page.mouse.move(x - 2, y - 1)
  await page.mouse.down()
  await page.mouse.move(x + where.width + 2, y + where.height + 1, { steps: 4 })
  await page.mouse.up()
  await expect(form.locator('canvas:visible')).toHaveCount(1)
  await expect(form.getByRole('button', { name: '줄 추가', exact: true })).toBeDisabled()
  await form.getByLabel('그림에 보이는 글자').fill('손으로 넣은 줄')
  await page.keyboard.press('Enter')
  await expect(form.locator('input:focus')).toHaveValue('손으로 넣은 줄')
  await page.keyboard.press('Escape')
  const added = (await texts((await save(page)).bytes))[1]
  expect(added).toMatch(/손으로\s*넣은\s*줄/)
  expect(added).not.toMatch(/공급하는 유압/)
})

test('이미지로 연 문서도 인식하고, 도중에 멈출 수 있다', async ({ page }) => {
  test.setTimeout(120000)
  await choose(page, page.getByRole('button', { name: '열기', exact: true }), { name: '사진.jpg', bytes: readFileSync('tests/fixtures/contract.jpg') })
  await expect(page.getByRole('button', { name: '닫기 사진.pdf' })).toBeVisible()
  await tab(page, '도구')
  await cmd(page, '글자 인식(OCR)')
  const form = page.getByRole('dialog')
  await form.getByRole('button', { name: '인식 시작' }).click()
  await page.getByRole('button', { name: '취소' }).click()
  await expect(page.getByText('글자를 인식하는 중')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '인식한 글자' })).toBeDisabled()
  await cmd(page, '글자 인식(OCR)')
  await form.getByRole('button', { name: '인식 시작' }).click()
  await expect(form.locator('input[value*="공급하는 유압 실린더"]')).toBeVisible({ timeout: 90000 })
  // Enter marks lines as checked, one after the other, until none are left.
  const first = form.locator('[data-check=true] input').first()
  if (await first.count()) {
    const n = await form.locator('[data-check=true]').count()
    await first.focus()
    for (let i = 0; i < n; i++) await page.keyboard.press('Enter')
  }
  await expect(form.getByRole('status').filter({ hasText: '확인할 줄이 없습니다.' })).toBeVisible()
  await form.getByRole('button', { name: '닫기' }).click()
  // The picture no longer covers matches, and its text can be selected.
  await page.keyboard.press('Control+f')
  await page.getByPlaceholder('문서에서 찾기').fill('실린더')
  const hit = page.locator('[data-hit=active]').first()
  await expect(hit).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('.textLayer span', { hasText: '실린더' }).first().click({ clickCount: 3 })
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('실린더')
  expect((await texts((await save(page)).bytes))[0]).toMatch(/유압 실린더/)
})

/** Average colour of the page in a coarse grid: enough to notice anything moved, missing or recoloured. */
async function fingerprint(page: Page, box: Locator) {
  // The page is taller than the window: always look at it from the same place.
  await box.evaluate((e) => e.scrollIntoView({ block: 'start' }))
  // Only what is in view: for the rest the browser would be scrolled while the picture is taken.
  const b = (await box.boundingBox())!
  const png = (await page.screenshot({ scale: 'css', clip: { ...b, height: Math.min(b.height, 820 - b.y) } })).toString('base64')
  return page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const c = new OffscreenCanvas(60, 80)
    const g = c.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, 0, 0, 60, 80)
    return [...g.getImageData(0, 0, 60, 80).data]
  }, png)
}

for (const rotate of [0, 90, 180, 270]) {
  test(`원본 회전 ${rotate}° 페이지에서 저장 결과가 화면과 같다`, async ({ page }) => {
    await open(page, { name: 'a.pdf', bytes: await makePdf('A', 1, { rotate }) })
    const box = pageBox(page, 1)
    await tab(page, '주석')
    let y = 60
    for (const name of ['사각형', '타원', '선', '화살표', '펜']) {
      await cmd(page, name)
      await drag(page, box, [60, y], [260, y + 45])
      y += 65
    }
    await cmd(page, '메모')
    await box.click({ position: { x: 330, y: 90 } })
    await page.getByLabel('내용').fill('확인')
    await tab(page, '삽입')
    await cmd(page, '텍스트')
    await box.click({ position: { x: 330, y: 160 } })
    await expect(page.locator('foreignObject textarea')).toBeFocused()
    await page.keyboard.type('화면과 저장한 파일이 같아야 합니다. The quick brown fox 漢字')
    await page.keyboard.press('Escape')
    await choose(page, page.getByRole('button', { name: '이미지' }), { name: 'p.png', bytes: PNG })
    await box.click({ position: { x: 400, y: 330 } })
    // Tiny picture: drag its corner to make it visible.
    const h = (await page.locator('[data-handle="1,1"]').boundingBox())!
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(h.x + 60, h.y + 60, { steps: 3 })
    await page.mouse.up()
    // Turn the page after drawing on it: the objects must turn with it.
    await tab(page, '페이지')
    await cmd(page, '오른쪽 회전')
    await page.keyboard.press('Escape')
    await expect(box.locator('canvas')).toHaveCount(1)
    await page.waitForTimeout(400)
    const before = await fingerprint(page, box)
    const out = await save(page)
    expect((await openPdf(out.bytes)).pages[0].rotate).toBe((rotate + 90) % 360)
    await open(page, { name: 'saved.pdf', bytes: out.bytes })
    await expect(page).toHaveTitle(/^saved/)
    await expect(box.locator('canvas')).toHaveCount(1)
    await expect(page.getByRole('status').filter({ hasText: '저장했습니다' })).toHaveCount(0, { timeout: 8000 })
    const after = await fingerprint(page, box)
    const diff = before.map((v, i) => Math.abs(v - after[i]))
    expect(before.filter((v) => v < 200).length).toBeGreaterThan(50)
    expect(Math.max(...diff)).toBeLessThan(60)
    expect(diff.reduce((a, b) => a + b) / diff.length).toBeLessThan(0.2)
  })
}

test('서명을 그려 넣는다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 1) })
  await tab(page, '삽입')
  await cmd(page, '서명')
  await drag(page, page.getByTestId('signature-pad'), [40, 40], [240, 110])
  await page.getByRole('button', { name: '문서에 넣기' }).click()
  await pageBox(page, 1).click({ position: { x: 300, y: 300 } })
  await expect(page.locator('[data-object=signature]')).toHaveCount(1)
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-object=signature]')).toHaveCount(0)
})

test('검색 결과를 찾아 이동한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('Find', 30) })
  await page.keyboard.press('Control+f')
  await page.getByRole('textbox', { name: '검색' }).fill('find-2')
  await expect(page.getByText('1 / 11')).toBeVisible()
  await expect(page.locator('[data-hit=active]')).toBeInViewport()
  await page.keyboard.press('Shift+Enter')
  await expect(page.getByText('11 / 11')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '페이지' })).toHaveValue('29')
  await expect(page.locator('[data-hit=active]')).toBeInViewport()
  await page.getByRole('textbox', { name: '검색' }).fill('zzz')
  await expect(page.getByText('결과 없음')).toBeVisible()
})

test('암호 문서를 열고 암호를 유지해 저장한다', async ({ page }) => {
  await open(page, { name: 'locked.pdf', bytes: await encrypt(await makePdf('A', 2), '비밀1') })
  await page.getByRole('textbox', { name: '암호' }).fill('wrong')
  await page.keyboard.press('Enter')
  await expect(page.getByText('암호가 맞지 않습니다.')).toBeVisible()
  await page.getByRole('textbox', { name: '암호' }).fill('비밀1')
  await page.keyboard.press('Enter')
  await expect(page.getByText('암호 보호', { exact: true }).first()).toBeVisible()
  await tab(page, '페이지')
  await cmd(page, '삭제')
  const out = await save(page)
  await expect(openPdf(out.bytes)).rejects.toThrow()
  expect(await texts(out.bytes, '비밀1')).toEqual(['A-2'])
  await tab(page, '도구')
  await cmd(page, '암호')
  await page.getByRole('button', { name: '암호 제거' }).click()
  expect(await texts((await save(page)).bytes)).toEqual(['A-2'])
})

test('편집이 제한된 문서는 보기만 허용하고 권한 암호로 해제한다', async ({ page }) => {
  await open(page, { name: 'ro.pdf', bytes: await restricted(await makePdf('A', 2)) })
  await expect(page.getByText('편집 잠김')).toBeVisible()
  await tab(page, '페이지')
  await expect(page.getByRole('button', { name: '삭제', exact: true })).toBeDisabled()
  await thumb(page, 1).click()
  await page.keyboard.press('Delete')
  await expect(page.getByRole('option')).toHaveCount(2)
  await tab(page, '도구')
  // It can still be compared, but not saved without its protection.
  await cmd(page, '문서 비교')
  const compared = page.getByRole('dialog', { name: '문서 비교' })
  await compared.getByRole('radio', { name: '파일에서 고르기…' }).check()
  await choose(page, compared.getByRole('button', { name: '비교하기' }), { name: 'b.pdf', bytes: await makePdf('B', 2) })
  await expect(compared.getByRole('listitem').first()).toBeVisible()
  await expect(compared.getByRole('button', { name: '결과를 PDF로 저장' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await cmd(page, '편집 잠금 해제')
  await page.getByRole('textbox', { name: '암호' }).fill('owner')
  await page.keyboard.press('Enter')
  await expect(page.getByText('편집 잠김')).toHaveCount(0)
  await thumb(page, 1).click()
  await page.keyboard.press('Delete')
  expect(await texts((await save(page)).bytes)).toEqual(['A-2'])
})

test('손상된 파일은 오류로 안내하고 다른 파일은 연다', async ({ page }) => {
  await open(page, { name: 'bad.pdf', bytes: new TextEncoder().encode('not a pdf') }, { name: 'ok.pdf', bytes: await makePdf('A', 1) })
  await expect(page.getByRole('alert')).toContainText('bad.pdf')
  await expect(page.getByRole('option')).toHaveCount(1)
})

test('저장하지 않은 문서를 닫으면 확인한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 2) })
  await page.getByRole('button', { name: '닫기 a.pdf' }).click()
  await expect(page.getByText('PDF를 여기에 끌어다 놓으세요')).toBeVisible()
  await cmd(page, '새 문서')
  await page.getByRole('button', { name: '닫기 새 문서.pdf' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.getByRole('button', { name: '닫기 새 문서.pdf' }).click()
  await page.getByRole('button', { name: '저장 안 함' }).click()
  await expect(page.getByRole('option')).toHaveCount(0)
})

test('500쪽 문서를 열고 끝으로 이동해 저장한다', async ({ page }) => {
  await open(page, { name: 'big.pdf', bytes: await makePdf('P', 500) })
  await expect(page.getByText('/ 500')).toBeVisible()
  await page.getByRole('textbox', { name: '페이지' }).fill('500')
  await page.keyboard.press('Enter')
  await expect(page.locator('.textLayer', { hasText: 'P-500' })).toBeInViewport()
  expect(await page.locator('canvas').count()).toBeLessThan(25)
  await tab(page, '페이지')
  await cmd(page, '삭제')
  const { pdf } = await openPdf((await save(page)).bytes)
  expect(pdf.numPages).toBe(499)
})

test('확대·축소, 맞춤, 테마와 언어를 바꾼다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 3) })
  await page.getByRole('button', { name: '페이지 맞춤' }).click()
  const b = (await pageBox(page, 1).boundingBox())!
  expect(b.height).toBeLessThan(860)
  await pageBox(page, 1).hover()
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  expect((await pageBox(page, 1).boundingBox())!.height).toBeGreaterThan(b.height)
  await tab(page, '도구')
  const was = await page.locator('html').getAttribute('data-theme')
  await page.getByRole('button', { name: /테마/ }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', was!)
  await cmd(page, 'English')
  await expect(page.getByRole('tab', { name: 'Annotate' })).toBeVisible()
})

test('인쇄 제한을 지킨다', async ({ page }) => {
  await open(page, { name: 'np.pdf', bytes: await restricted(await makePdf('A', 1), '--print=none') })
  await expect(page.getByText('편집 잠김')).toBeVisible()
  await expect(page.getByRole('tabpanel').getByRole('button', { name: '인쇄' })).toBeDisabled()
  await open(page, { name: 'ro.pdf', bytes: await restricted(await makePdf('A', 2)) })
  expect(await sizes(await printed(page))).toHaveLength(2)
})

/** Opens without a password but restricts use; the owner password is "owner". */
async function restricted(pdf: Uint8Array, rule = '--modify=none') {
  const createModule = (await import('@neslinesli93/qpdf-wasm')).default as unknown as (o: object) => Promise<{
    callMain(a: string[]): number
    FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array }
  }>
  const q = await createModule({ noInitialRun: true, locateFile: () => new URL('../../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', import.meta.url).pathname })
  q.FS.writeFile('/i.pdf', pdf)
  q.callMain(['--encrypt', '', 'owner', '256', rule, '--', '/i.pdf', '/o.pdf'])
  return new Uint8Array(q.FS.readFile('/o.pdf'))
}

test('용량을 줄인 사본을 비교해 보고 저장한다', async ({ page }) => {
  const doc = await PDFDocument.create()
  // The browser makes a large photo, with a note saying it should be turned: a PDF ignores that.
  const jpg = Buffer.from(await page.evaluate(async () => {
    const c = new OffscreenCanvas(2400, 1600)
    const g = c.getContext('2d')!
    const wash = g.createLinearGradient(0, 0, 2400, 1600)
    wash.addColorStop(0, '#d03030')
    wash.addColorStop(1, '#3050d0')
    g.fillStyle = wash
    g.fillRect(0, 0, 2400, 1600)
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = `rgba(${(i * 53) % 255},${(i * 97) % 255},${(i * 31) % 255},.25)`
      g.fillRect((i * 733) % 2400, (i * 389) % 1600, 30, 20)
    }
    g.fillStyle = '#00ff00'
    g.fillRect(0, 0, 600, 400)
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer())]
  }))
  const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000000000000000'.slice(0, 72), 'hex')
  const img = await doc.embedJpg(Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]))
  for (let i = 1; i <= 2; i++) {
    const p = doc.addPage([595, 842])
    p.drawImage(img, { x: 50, y: 400, width: 480, height: 320 })
    p.drawText(`Photo ${i}`, { x: 50, y: 300, size: 20 })
  }
  const src = Buffer.from(await doc.save())
  await open(page, { name: '사진첩.pdf', bytes: src })
  await tab(page, '도구')
  await cmd(page, '용량 줄이기')
  const form = page.getByRole('dialog')
  await form.getByLabel('화질 그대로').check()
  await form.getByRole('button', { name: '줄이기' }).click()
  await expect(form.getByText('더 줄지 않습니다')).toBeVisible()
  await expect(form.getByRole('button', { name: '사본 저장' })).toHaveCount(0)
  await form.getByRole('button', { name: '다른 단계로' }).click()
  await form.getByLabel('보통').check()
  await form.getByRole('button', { name: '줄이기' }).click()
  await expect(form.getByText('사진과 그림 1개 중 1개를 줄였습니다.')).toBeVisible()
  // Both versions look the same: the green corner is where it was, neither turned nor recoloured.
  const corner = (id: string) => form.getByTestId(id).locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const at = (x: number, y: number) => [...c.getContext('2d')!.getImageData((x / 595) * c.width, (y / 842) * c.height, 1, 1).data]
    return [at(100, 160), at(500, 420), at(300, 300)].flat()
  })
  await expect.poll(async () => (await corner('shrunkAfter'))[1]).toBeGreaterThan(200)
  await expect.poll(async () => (await corner('shrunkBefore'))[1]).toBeGreaterThan(200)
  const [a, b] = [await corner('shrunkBefore'), await corner('shrunkAfter')]
  expect(Math.max(...a.slice(0, 8).map((v, i) => Math.abs(v - b[i])))).toBeLessThan(45)
  const out = await download(page, () => form.getByRole('button', { name: '사본 저장' }).click())
  expect(out.name).toBe('사진첩_줄임.pdf')
  expect(out.bytes.length).toBeLessThan(src.length / 4)
  expect(await texts(out.bytes)).toEqual(['Photo 1', 'Photo 2'])
  // The open document is as it was.
  await expect(page.getByRole('button', { name: '닫기 사진첩.pdf' })).toBeVisible()
  await expect(page).toHaveTitle(/^사진첩/)
})

/** Name, then what it holds, as PDF.js reads the first pages of a saved file. */
const fieldsIn = async (b: Uint8Array) =>
  (await openPdf(b)).pages.map((p) => Object.fromEntries((p.annotations as unknown as { fieldName: string; fieldValue: unknown }[]).map((a) => [a.fieldName, a.fieldValue])))

test('양식의 칸을 채우고 저장한다', async ({ page }) => {
  await open(page, { name: '신청서.pdf', bytes: await formPdf() })
  await expect(page.getByText('입력할 수 있는 양식입니다', { exact: false })).toBeVisible()
  const one = pageBox(page, 1)
  const name = one.getByRole('textbox', { name: 'person.name' })
  await name.fill('홍길동')
  await name.press('Enter')
  await expect(one.getByRole('textbox', { name: 'memo' })).toBeFocused()
  await page.keyboard.type('첫 줄')
  await page.keyboard.press('Enter')
  await page.keyboard.type('둘째 줄')
  const code = one.getByRole('textbox', { name: 'code' })
  await code.pressSequentially('12345678')
  await expect(code).toHaveValue('123456')
  await one.getByRole('checkbox', { name: 'agree' }).click()
  await one.getByRole('radio', { name: 'pay cash' }).click()
  await expect(one.getByRole('radio', { name: 'pay card' })).toHaveAttribute('aria-checked', 'false')
  await one.getByRole('combobox', { name: 'city' }).selectOption('Busan')
  await one.getByRole('listbox', { name: 'langs' }).selectOption(['ko', 'ja'])
  // The page itself shows the tick, not only the control over it.
  const dark = () => one.locator('canvas').first().evaluate((c: HTMLCanvasElement) => {
    const k = c.width / 595
    const d = c.getContext('2d')!.getImageData(103 * k, (842 - 473) * k, 10 * k, 10 * k).data
    return d.filter((v, i) => i % 4 === 0 && v < 90).length
  })
  await expect.poll(dark).toBeGreaterThan(5)
  // The same field on the other page follows, and a step back undoes one field.
  await thumb(page, 2).click()
  await expect(pageBox(page, 2).getByRole('textbox', { name: 'person.name' })).toHaveValue('홍길동')
  await thumb(page, 1).click()
  await page.keyboard.press('Control+z')
  await expect.poll(() => one.getByRole('listbox', { name: 'langs' }).evaluate((e: HTMLSelectElement) => e.selectedOptions.length)).toBeLessThan(2)
  await page.keyboard.press('Control+y')
  const out = await save(page)
  const [a, b] = await fieldsIn(out.bytes)
  expect(a).toMatchObject({ 'person.name': '홍길동', memo: '첫 줄\n둘째 줄', code: '123456', agree: 'Yes', city: ['Busan'], langs: ['ko', 'ja'] })
  expect(b).toEqual({ 'person.name': '홍길동' })
  // Opened again, it can be changed further.
  await open(page, { name: '다시.pdf', bytes: out.bytes })
  await expect(one.getByRole('textbox', { name: 'person.name' })).toHaveValue('홍길동')
  await one.getByRole('checkbox', { name: 'agree' }).click()
  expect((await fieldsIn((await save(page)).bytes))[0]).toMatchObject({ agree: 'Off', 'person.name': '홍길동' })
})

test('복제한 양식은 따로 채운다', async ({ page }) => {
  await open(page, { name: '신청서.pdf', bytes: await formPdf() })
  await tab(page, '페이지')
  await cmd(page, '복제')
  await expect(page.getByTestId('thumbs').getByRole('option')).toHaveCount(3)
  await pageBox(page, 1).getByRole('textbox', { name: 'person.name' }).fill('가')
  await pageBox(page, 2).getByRole('textbox', { name: 'person.name' }).fill('나')
  await expect(pageBox(page, 1).getByRole('textbox', { name: 'person.name' })).toHaveValue('가')
  const [a, b, c] = await fieldsIn((await save(page)).bytes)
  expect([a['person.name'], b['person.name_2'], c['person.name']]).toEqual(['가', '나', '가'])
})

test('양식 칸이 없는 신청서의 빈칸을 찾아 채운다', async ({ page }) => {
  const doc = await PDFDocument.create()
  const p = doc.addPage([595, 842])
  p.drawRectangle({ x: 50, y: 712, width: 100, height: 30, borderWidth: 1 })
  p.drawRectangle({ x: 150, y: 712, width: 300, height: 30, borderWidth: 1 })
  p.drawText('Name', { x: 60, y: 722, size: 12 })
  p.drawRectangle({ x: 50, y: 650, width: 12, height: 12, borderWidth: 1 })
  await open(page, { name: '표.pdf', bytes: await doc.save() })
  await cmd(page, '빈칸 채우기')
  const box = pageBox(page, 1)
  const at = async (x: number, y: number) => {
    const r = (await box.boundingBox())!
    await page.mouse.move(r.x + (x / 595) * r.width, r.y + (y / 842) * r.height)
    await expect(page.getByTestId('fill').locator('div')).toBeVisible()
    await page.mouse.click(r.x + (x / 595) * r.width, r.y + (y / 842) * r.height)
  }
  await at(400, 104)
  await page.keyboard.type('홍길동')
  await at(56, 186)
  const items = async () => (await openPdf((await save(page)).bytes)).pages[0].items.filter((t) => t.str.trim())
  let list = await items()
  expect(list.map((t) => t.str)).toEqual(['Name', '홍길동', '✓'])
  const name = list[1].transform
  expect(name[4]).toBeGreaterThan(150)
  expect(name[4]).toBeLessThan(156)
  expect(name[5]).toBeGreaterThan(714)
  expect(name[5]).toBeLessThan(730)
  await expect(page.locator('.cursor-progress')).toHaveCount(0)
  // Clicking again takes the tick away, and opens the text that is there instead of adding more.
  await at(56, 186)
  await at(170, 115)
  await page.keyboard.type('!')
  list = await items()
  expect(list.map((t) => t.str)).toEqual(['Name', '홍길동!'])
  // Long text gets smaller instead of running out of its cell (100 to 130 from the top).
  await page.keyboard.type(' 아주 길어서 한 줄에 다 들어가지 않는 글입니다 그래서 더 작게 써야만 이 칸 안에 전부 들어갈 수 있습니다 정말로 그렇습니다')
  for (const t of (await items()).slice(1)) {
    expect(t.transform[5]).toBeGreaterThan(712)
    expect(t.transform[5]).toBeLessThan(738)
    expect(t.transform[0]).toBeLessThan(12)
  }
})

test('Word, Excel, PowerPoint 파일로 변환한다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (let n = 1; n <= 3; n++) {
    const p = doc.addPage([595, 842])
    p.drawText(`Report ${n}`, { x: 60, y: 760, size: 20 })
    for (let i = 0; i < 4; i++) p.drawLine({ start: { x: 60, y: 700 - i * 25 }, end: { x: 360, y: 700 - i * 25 } })
    for (const x of [60, 210, 360]) p.drawLine({ start: { x, y: 700 }, end: { x, y: 625 } })
    for (let i = 0; i < 3; i++) {
      p.drawText(`Item ${n}${i}`, { x: 66, y: 683 - i * 25, size: 11 })
      p.drawText(`${n},${i}00`, { x: 300, y: 683 - i * 25, size: 11 })
    }
    p.drawCircle({ x: 200, y: 400, size: 60, color: rgb(0.1, 0.4, 0.8) })
  }
  const src = Buffer.from(await doc.save())
  await tab(page, '변환')
  await expect(page.getByRole('tabpanel').getByRole('button', { name: 'Word', exact: true })).toBeDisabled()
  await open(page, { name: '보고서.pdf', bytes: src })
  // What was added here goes along although it is not saved yet.
  await tab(page, '삽입')
  await cmd(page, '텍스트')
  await pageBox(page, 1).click({ position: { x: 90, y: 420 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('새로 넣은 글')
  await page.keyboard.press('Escape')
  await tab(page, '변환')
  const form = page.getByRole('dialog')
  const convert = async () => {
    const out = await download(page, () => form.getByRole('button', { name: '변환', exact: true }).click())
    return { name: out.name, parts: unzipSync(out.bytes) }
  }
  await cmd(page, 'Word')
  await expect(form.getByText('3쪽을 변환합니다.')).toBeVisible()
  const word = await convert()
  expect(word.name).toBe('보고서.docx')
  const xml = strFromU8(word.parts['word/document.xml'])
  expect(xml).toContain('새로 넣은 글')
  expect(xml.match(/<w:tbl>/g)).toHaveLength(3)
  const pictures = Object.keys(word.parts).filter((n) => n.startsWith('word/media/'))
  expect(pictures.length).toBeGreaterThan(0)
  // The picture holds the blue circle, in its middle.
  const middle = await page.evaluate(async (bytes) => {
    const b = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
    const g = new OffscreenCanvas(b.width, b.height).getContext('2d')!
    g.drawImage(b, 0, 0)
    return { at: [...g.getImageData(b.width >> 1, b.height >> 1, 1, 1).data], w: b.width }
  }, [...word.parts[pictures[0]]])
  expect(middle.at.map((v) => Math.round(v / 10))).toEqual([3, 10, 20, 26])
  expect(middle.w).toBeGreaterThan(300)

  await cmd(page, 'Excel')
  await form.getByLabel('변환할 페이지').fill('2-3')
  await form.getByLabel('모든 쪽을 한 시트에 모으기').check()
  const excel = await convert()
  expect(excel.name).toBe('보고서.xlsx')
  const sheet = strFromU8(excel.parts['xl/worksheets/sheet1.xml'])
  expect(excel.parts['xl/worksheets/sheet2.xml']).toBeUndefined()
  expect(sheet).toContain('<v>2100</v>')
  expect(sheet).toContain('<v>3200</v>')
  expect(sheet).not.toContain('<v>1100</v>')

  await cmd(page, 'PowerPoint')
  await form.getByLabel(/현재 페이지/).check()
  const slides = await convert()
  expect(slides.name).toBe('보고서.pptx')
  expect(Object.keys(slides.parts).filter((n) => /^ppt\/slides\/slide/.test(n))).toHaveLength(1)
  expect(strFromU8(slides.parts['ppt/slides/slide1.xml'])).toContain('Report 1')
  // The document is as it was.
  await tab(page, '홈')
  await expect(page.getByRole('tabpanel').getByRole('button', { name: '실행 취소' })).toBeEnabled()
})

const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const docx = (text: string) => {
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const cell = (t: string) => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`
  const edge = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4"/>`).join('')
  const files = {
    '_rels/.rels': `<Relationships><Relationship Id="r1" Type="${OFFICE_REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<w:document ${w}><w:body><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="40"/></w:rPr><w:t>${text}</w:t></w:r></w:p><w:tbl><w:tblPr><w:tblBorders>${edge}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${cell('품명')}${cell('실린더')}</w:tr></w:tbl><w:p/></w:body></w:document>`,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
}

test('Office 파일을 PDF로 바꿔 새 탭에 열고 편집해 저장한다', async ({ page }) => {
  await tab(page, '변환')
  await cmd(page, 'Office → PDF')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: /쪽 너비에 맞추기/ })).toBeChecked()
  await choose(page, dialog.getByRole('button', { name: '파일 고르기' }), { name: '견적.docx', bytes: docx('견적서') }, { name: '옛문서.doc', bytes: Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0) })
  await expect(page.getByRole('button', { name: '닫기 견적.pdf' })).toBeVisible()
  await expect(page.getByText(/옛문서\.doc: 옛 형식/)).toBeVisible()
  await expect(pageBox(page, 1).getByText('견적서')).toBeVisible()
  const { name, bytes } = await save(page)
  expect(name).toBe('견적.pdf')
  expect((await texts(bytes))[0].replace(/\s+/g, '')).toContain('견적서품명실린더')
})

test('Office 파일을 열기, 끼워 넣기, 끌어놓기로도 쓴다', async ({ page }) => {
  await open(page, { name: 'base.pdf', bytes: await makePdf('B', 1) })
  await tab(page, '페이지')
  await choose(page, page.getByRole('button', { name: '파일 삽입', exact: true }).or(page.getByRole('tabpanel').getByRole('button', { name: /파일/ })).first(), { name: '첨부.docx', bytes: docx('첨부문서') })
  await expect(thumb(page, 2)).toBeVisible()
  const { bytes } = await save(page)
  const all = await texts(bytes)
  expect(all.join(' ').replace(/\s+/g, '')).toMatch(/B-1.*첨부문서/)
  const data = Buffer.from(docx('끌어온문서')).toString('base64')
  const transfer = await page.evaluateHandle((b) => {
    const t = new DataTransfer()
    t.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], '끌기.docx'))
    return t
  }, data)
  await page.getByRole('main').dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.getByRole('button', { name: '닫기 끌기.pdf' })).toBeVisible()
})

test('워터마크를 넣고, 새 쪽에도 붙고, 바꾸고 지운다', async ({ page }) => {
  await open(page, { name: '견적.pdf', bytes: await makePdf('A', 2) })
  await tab(page, '삽입')
  await cmd(page, '워터마크')
  const form = page.getByRole('dialog')
  await form.getByLabel('워터마크 글').fill('사내용')
  await form.getByRole('radio', { name: '내용 뒤에' }).check()
  await expect(form.locator('[data-watermark="사내용"]')).toHaveCount(1)
  await form.getByRole('button', { name: '적용' }).click()
  await expect(pageBox(page, 1).locator('[data-watermark="사내용"]')).toHaveCount(1)
  // It stands behind the page picture, which therefore has to be clear.
  await expect.poll(() => pageBox(page, 1).locator('canvas').first().evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(3, 3, 1, 1).data[3])).toBe(0)
  await tab(page, '페이지')
  await cmd(page, '빈 페이지')
  let all = await texts((await save(page)).bytes)
  expect(all.map((x) => x.includes('사내용'))).toEqual([true, true, true])
  expect(all[0]).toContain('A-1')

  // A picture, repeated, on some pages only.
  await tab(page, '삽입')
  await cmd(page, '워터마크')
  await expect(form.getByLabel('워터마크 글')).toHaveValue('사내용')
  await form.getByRole('radio', { name: '그림' }).check()
  await expect(form.getByRole('button', { name: '적용' })).toBeDisabled()
  await choose(page, form.getByRole('button', { name: '그림 고르기' }), { name: 'logo.png', bytes: PNG })
  await form.getByLabel('위치').selectOption('tile')
  await form.getByLabel('넣을 페이지', { exact: true }).last().fill('2-3')
  await form.getByRole('button', { name: '적용' }).click()
  await expect(pageBox(page, 1).locator('[data-watermark]')).toHaveCount(0)
  expect(await pageBox(page, 2).locator('[data-watermark="image"] use').count()).toBeGreaterThan(5)
  all = await texts((await save(page)).bytes)
  expect(all.join()).not.toContain('사내용')

  // The conversion says that it leaves it out.
  await tab(page, '변환')
  await cmd(page, 'Word')
  await expect(form.getByText('워터마크는 넣지 않습니다.')).toBeVisible()
  await form.getByRole('button', { name: '취소' }).click()

  await tab(page, '삽입')
  await cmd(page, '워터마크')
  await expect(form.getByRole('radio', { name: '첫 쪽 제외' })).toBeChecked()
  await form.getByRole('button', { name: '워터마크 지우기' }).click()
  await expect(page.locator('[data-watermark]')).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(pageBox(page, 2).locator('[data-watermark="image"]')).toHaveCount(1)
})

test('문서에 있던 그림을 옮기고, 키우고, 바꾸고, 지우고, 되돌린다', async ({ page }) => {
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(PNG)
  const p = doc.addPage([595, 842])
  p.drawImage(image, { x: 100, y: 642, width: 100, height: 100 })
  p.drawText('Below', { x: 100, y: 500, size: 14 })
  await open(page, { name: '그림.pdf', bytes: await doc.save() }, { name: '글.pdf', bytes: await makePdf('A', 1) })
  const saved = async () => {
    const out = await PDFDocument.load((await save(page)).bytes)
    const text = readPageText(out.context, out.getPages()[0].node)
    return { boxes: findPictures(text).map((x) => x.box.map(Math.round)), lines: text.lines.map((l) => [Math.round(l.x), Math.round(l.y)]) }
  }
  // A page without pictures says so.
  await cmd(page, '그림 편집')
  await pageBox(page, 1).getByTestId('picture-edit').click({ position: { x: 60, y: 60 } })
  await expect(page.getByText('고칠 수 있는 그림이 없습니다')).toBeVisible()

  await page.getByRole('button', { name: '그림.pdf', exact: true }).click()
  await page.keyboard.press('i')
  const picture = pageBox(page, 1).locator('[data-picture]')
  await expect(picture).toHaveAttribute('data-picture', 'original')
  const k = (await pageBox(page, 1).boundingBox())!.width / 595
  const drag = async (at: Locator, dx: number, dy: number) => {
    const b = (await at.boundingBox())!
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx * k * 0.5, y + dy * k * 0.5)
    await page.mouse.move(x + dx * k, y + dy * k)
    await page.mouse.up()
  }
  await drag(picture, 120, 60)
  await expect(picture).toHaveAttribute('data-picture', 'changed')
  await drag(picture.locator('[data-corner="11"]'), 50, 50)
  const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(1))
  let now = await saved()
  near(now.boxes[0], [220, 160, 370, 310])
  expect(now.lines).toEqual([[100, 342]])
  await page.keyboard.press('Shift+ArrowLeft')
  near((await saved()).boxes[0], [210, 160, 360, 310])

  const bar = page.getByRole('toolbar', { name: '그림' })
  await choose(page, bar.getByRole('button', { name: '바꾸기' }), { name: 'logo.png', bytes: PNG })
  await expect(page).toHaveTitle(/^●/)
  near((await saved()).boxes[0], [210, 160, 360, 310])
  await bar.getByRole('button', { name: '원래대로' }).click()
  near((await saved()).boxes[0], [100, 100, 200, 200])

  await page.keyboard.press('Delete')
  await expect(picture).toHaveAttribute('data-picture', 'gone')
  now = await saved()
  expect(now).toEqual({ boxes: [], lines: [[100, 342]] })
  await page.keyboard.press('Control+z')
  await expect(picture).toHaveAttribute('data-picture', 'original')

  // Without the tool, the keys do nothing to it.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(picture).toHaveCount(0)
})

test('두 문서를 비교하고 달라진 곳을 차례로 본 뒤 결과를 저장한다', async ({ page }) => {
  const make = async (pages: string[][]) => {
    const base = await PDFDocument.create()
    pages.forEach((_, i) => i < 9 && base.addPage([595, 842]))
    const src = await base.save()
    return buildPdf({
      pages: pages.map((l, i) => docPage('a', i, { objects: l.map((t, k) => ({ ...textObj(t), x: 60, y: 80 + k * 24, w: 450, h: 20 }) as never) })),
      mode: 'document', source: () => src, asset: () => { throw new Error() }, fonts,
    })
  }
  const before = await make([['납품 계약서', '대금은 1,200,000원으로 한다.', '기간은 6개월로 한다.'], ['끝맺는 말입니다. 서명은 따로 한다.']])
  const after = await make([['납품 계약서', '대금은 1,500,000원으로 한다.', '기간은 6개월로 한다.'], ['새로 끼운 부속 합의서입니다.'], ['끝맺는 말입니다. 서명은 따로 한다.']])
  await open(page, { name: '계약 전.pdf', bytes: before })
  await open(page, { name: '계약 후.pdf', bytes: after })
  await tab(page, '도구')
  await cmd(page, '문서 비교')
  const dialog = page.getByRole('dialog', { name: '문서 비교' })
  await expect(dialog.getByRole('radio', { name: '계약 전.pdf' })).toBeChecked()
  await dialog.getByRole('button', { name: '비교하기' }).click()
  await expect(dialog.getByRole('status')).toHaveText('달라진 곳 2곳')
  const items = dialog.getByRole('listitem')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('바뀜')
  await expect(items.nth(0)).toContainText('1,200,000원으로')
  await expect(items.nth(0)).toContainText('1,500,000원으로')
  await expect(items.nth(1)).toContainText('추가됨')
  await expect(dialog.getByText('이 문서에는 없는 쪽')).toHaveCount(1)

  // The next one is brought into view.
  await dialog.getByRole('button', { name: '다음 차이' }).click()
  await dialog.getByRole('button', { name: '다음 차이' }).click()
  await expect(dialog.getByTestId('compare-at')).toHaveText('2 / 2')
  await expect(dialog.locator('[data-sheet="1/1"] [data-mark=box]')).toBeInViewport()

  const out = await download(page, () => dialog.getByRole('button', { name: '결과를 PDF로 저장' }).click())
  expect(out.name).toBe('계약 후 - 비교 결과.pdf')
  const said = (await texts(out.bytes)).map((t) => t.replace(/\s/g, ''))
  expect(said).toHaveLength(4)
  expect(said[0]).toContain('“1,200,000원으로”→“1,500,000원으로”')
  expect(said[1]).toContain('1,200,000원으로')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '닫기' }).click()

  // With a file that is not open, and the other way round; then with itself.
  await cmd(page, '문서 비교')
  await dialog.getByRole('radio', { name: '파일에서 고르기…' }).check()
  await dialog.getByRole('radio', { name: '고치기 전의 이전 문서' }).check()
  await choose(page, dialog.getByRole('button', { name: '비교하기' }), { name: '초안.pdf', bytes: await encrypt(before, 'pw') })
  await page.getByLabel('암호', { exact: true }).fill('pw')
  await page.getByRole('button', { name: '확인' }).click()
  await expect(items.nth(1)).toContainText('빠짐')
  await page.keyboard.press('Escape')
  await cmd(page, '문서 비교')
  await dialog.getByRole('radio', { name: '파일에서 고르기…' }).check()
  await choose(page, dialog.getByRole('button', { name: '비교하기' }), { name: '사본.pdf', bytes: after })
  await expect(dialog.getByRole('status')).toHaveText('달라진 곳을 찾지 못했습니다.')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /^닫기 / })).toHaveCount(2)
  await expect(page).toHaveTitle('계약 후.pdf - PDF Studio')
})

const batchDialog = (page: Page) => page.getByRole('dialog', { name: '여러 파일 일괄 처리' })
const rowsOf = (page: Page) => batchDialog(page).locator('[data-state]')
const unzip = (b: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(b)).map(([k, v]) => [k.normalize('NFC'), v]))

test('여러 파일에 쪽 번호, 워터마크, 암호를 한꺼번에 넣고 실패한 파일은 이유를 알려 준다', async ({ page }) => {
  await tab(page, '도구')
  await cmd(page, '일괄 처리')
  const dialog = batchDialog(page)
  const start = dialog.getByRole('button', { name: '처리 시작' })
  await expect(start).toBeDisabled()
  const photo = await page.evaluate(async () => {
    const c = new OffscreenCanvas(800, 600)
    c.getContext('2d')!.fillRect(100, 100, 300, 200)
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
  }).then((b) => new Uint8Array(b))
  const secret = await encrypt(await makePdf('S', 1), 'pw')
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }),
    { name: '견적.pdf', bytes: await makePdf('A', 2) }, { name: '견적.pdf', bytes: await makePdf('B', 1) }, { name: '깨짐.pdf', bytes: strToU8('no pdf') },
    { name: '비밀.pdf', bytes: secret }, { name: '제한.pdf', bytes: await restricted(await makePdf('R', 1)) }, { name: '사진.png', bytes: photo }, { name: '공문.docx', bytes: docx('문서 본문') })
  await dialog.getByRole('checkbox', { name: '쪽 번호나 머리말·꼬리말' }).check()
  await dialog.getByRole('textbox', { name: '넣을 글' }).fill('{파일} {쪽}')
  await dialog.getByRole('checkbox', { name: '다음 파일로 번호 이어 가기' }).check()
  await dialog.getByRole('checkbox', { name: '워터마크' }).check()
  await dialog.getByRole('button', { name: '사본', exact: true }).click()
  await dialog.getByLabel('암호가 걸린 PDF를 열 암호(있으면)').fill('틀림')
  const run = await download(page, () => start.click())
  expect(run.name).toBe('일괄 처리 결과.zip')
  await expect(dialog.getByRole('status')).toContainText('7개 가운데 4개를 처리했습니다. 3개는')
  await expect(rowsOf(page).nth(2)).toContainText('처리하지 못했습니다')
  await expect(rowsOf(page).nth(3)).toContainText('암호로 열리지 않습니다')
  await expect(rowsOf(page).nth(4)).toContainText('편집이 제한된')
  const files = unzip(run.bytes)
  expect(Object.keys(files).sort()).toEqual(['견적_처리 (2).pdf', '견적_처리.pdf', '공문_처리.pdf', '사진_처리.pdf'].sort())
  const said = async (n: string, pw?: string) => (await texts(files[n], pw)).map((t) => t.replace(/\s/g, ''))
  const a = await said('견적_처리.pdf')
  expect(a[0]).toContain('A-1')
  expect(a[1]).toContain('견적2')
  expect(a[1]).toContain('사본')
  expect((await said('견적_처리 (2).pdf'))[0]).toContain('견적3')
  expect((await said('사진_처리.pdf'))[0]).toContain('사진4')
  expect((await said('공문_처리.pdf'))[0]).toContain('문서본문')

  // The same list again with the right password; protected files stay protected, others get none.
  await dialog.getByRole('button', { name: '설정으로 돌아가기' }).click()
  await expect(dialog.getByText('파일 7개')).toBeVisible()
  for (const f of ['깨짐.pdf', '제한.pdf', '사진.png', '공문.docx']) await dialog.getByRole('button', { name: `${f} 빼기` }).click()
  await dialog.getByLabel('암호가 걸린 PDF를 열 암호(있으면)').fill('pw')
  const second = unzip((await download(page, () => start.click())).bytes)
  await expect(openPdf(second['비밀_처리.pdf'])).rejects.toThrow()
  expect((await texts(second['비밀_처리.pdf'], 'pw'))[0]).toContain('S-1')
  await openPdf(second['견적_처리.pdf'])
  await dialog.getByRole('button', { name: '닫기' }).click()
  await expect(page.getByRole('button', { name: /^닫기 / })).toHaveCount(0)

  // What was chosen is offered again, without passwords. A new password goes on everything.
  await cmd(page, '일괄 처리')
  await expect(dialog.getByRole('checkbox', { name: '워터마크' })).toBeChecked()
  await expect(dialog.getByLabel('암호가 걸린 PDF를 열 암호(있으면)')).toHaveValue('')
  await dialog.getByRole('checkbox', { name: '워터마크' }).uncheck()
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }), { name: '하나.pdf', bytes: await makePdf('H', 1) })
  await dialog.getByRole('checkbox', { name: '열기 암호 설정' }).check()
  await dialog.getByLabel('암호', { exact: true }).fill('새암호')
  await expect(start).toBeDisabled()
  await dialog.getByLabel('암호 확인').fill('새암호')
  const one = await download(page, () => start.click())
  expect(one.name).toBe('하나_처리.pdf')
  expect((await texts(one.bytes, '새암호'))[0]).toContain('H-1')
})

test('여러 파일을 순서대로 합치고, 하나라도 못 열면 합치지 않는다', async ({ page }) => {
  await open(page, { name: '열린 문서.pdf', bytes: await makePdf('O', 1) })
  await tab(page, '도구')
  await cmd(page, '일괄 처리')
  const dialog = batchDialog(page)
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }), { name: '10.pdf', bytes: await makePdf('T', 1) }, { name: '2.pdf', bytes: await makePdf('Z', 2) }, { name: '깨짐.pdf', bytes: strToU8('no pdf') })
  await dialog.getByRole('button', { name: '이름순' }).click()
  await dialog.getByLabel('결과').selectOption('merge')
  await dialog.getByLabel('합친 파일 이름').fill('a/b')
  await dialog.getByLabel('합친 파일 이름').fill('묶음')
  await dialog.getByRole('checkbox', { name: '쪽 번호나 머리말·꼬리말' }).check()
  await dialog.getByRole('textbox', { name: '넣을 글' }).fill('{쪽}/{전체}')
  await dialog.getByRole('button', { name: '처리 시작' }).click()
  await expect(dialog.getByRole('status')).toContainText('합친 파일을 만들지 않았습니다')
  await dialog.getByRole('button', { name: '설정으로 돌아가기' }).click()
  await dialog.getByRole('button', { name: '깨짐.pdf 빼기' }).click()
  const out = await download(page, () => dialog.getByRole('button', { name: '처리 시작' }).click())
  expect(out.name).toBe('묶음.pdf')
  const said = (await texts(out.bytes)).map((t) => t.replace(/\s/g, ''))
  expect(said.map((t) => t.replace(/\d\/\d/, ''))).toEqual(['Z-1', 'Z-2', 'T-1'])
  expect(said[2]).toContain('3/3')
  expect(await outline(out.bytes)).toEqual(['2 1', '10 3'])
  await dialog.getByRole('button', { name: '닫기' }).click()
  // The open document is as it was.
  await expect(page).toHaveTitle('열린 문서.pdf - PDF Studio')
  await expect(pageBox(page, 1).locator('canvas')).toBeVisible()
})

test('일괄 처리로 스캔 쪽만 글자를 인식하고 서명된 문서는 고를 때만 처리한다', async ({ page }) => {
  test.setTimeout(120000)
  const signed = await PDFDocument.create()
  signed.addPage([300, 300])
  const { context, catalog } = signed
  const field = context.register(context.obj({ FT: 'Sig', T: PDFString.of('s'), V: context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite' }), Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 0, 0] }))
  signed.getPage(0).node.set(PDFName.of('Annots'), context.obj([field]))
  catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [field], SigFlags: 3 }))
  await tab(page, '도구')
  await cmd(page, '일괄 처리')
  const dialog = batchDialog(page)
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }), { name: '스캔.pdf', bytes: await scanned() }, { name: '서명.pdf', bytes: await signed.save() })
  await dialog.getByRole('checkbox', { name: '스캔한 쪽의 글자 인식(OCR)' }).check()
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 100000 }), dialog.getByRole('button', { name: '처리 시작' }).click()])
  const out = new Uint8Array(readFileSync(await d.path()))
  await expect(rowsOf(page).nth(1)).toContainText('전자서명이 있어')
  const said = await texts(unzip(out)['스캔_처리.pdf'])
  expect(said[0]).toMatch(/^This page has text of its own/)
  expect(said[1]).toMatch(/유압 실린더/)
  await dialog.getByRole('button', { name: '설정으로 돌아가기' }).click()
  await dialog.getByRole('button', { name: '스캔.pdf 빼기' }).click()
  await dialog.getByRole('checkbox', { name: /전자서명된 PDF도/ }).check()
  expect((await download(page, () => dialog.getByRole('button', { name: '처리 시작' }).click())).name).toBe('서명_처리.pdf')
})

test('일괄 변환을 중지하면 끝난 파일은 남고 Esc로는 닫히지 않는다', async ({ page }) => {
  await tab(page, '도구')
  await cmd(page, '일괄 처리')
  const dialog = batchDialog(page)
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }), { name: '가.pdf', bytes: await makePdf('G', 1) }, ...(await Promise.all([1, 2, 3].map(async (n) => ({ name: `긴 문서${n}.pdf`, bytes: await makePdf('L', 400) })))))
  await dialog.getByLabel('결과').selectOption('docx')
  await expect(dialog.getByRole('checkbox', { name: '워터마크' })).toBeDisabled()
  const zip = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '처리 시작' }).click()
  await expect(rowsOf(page).nth(0)).toHaveAttribute('data-state', 'done')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '중지' }).click()
  await expect(dialog.getByRole('status')).toContainText('중지했습니다')
  await expect(rowsOf(page).nth(3)).toHaveAttribute('data-state', 'stopped')
  const files = unzip(new Uint8Array(readFileSync(await (await zip).path())))
  expect(Object.keys(files)).toContain('가_처리.docx')
  expect(strFromU8(unzipSync(files['가_처리.docx'])['word/document.xml'])).toContain('G-1')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

/** Size, resolution and some pixels of a picture. */
const look = (page: Page, bytes: Uint8Array, at: [number, number][] = []) =>
  page.evaluate(async ({ b, at }) => {
    const bytes = new Uint8Array(b)
    const png = bytes[0] === 0x89
    const bmp = await createImageBitmap(new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' }))
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const g = c.getContext('2d')!
    g.drawImage(bmp, 0, 0)
    const dpi = png ? Math.round(new DataView(bytes.buffer).getUint32(41) * 0.0254) : bytes[14] * 256 + bytes[15]
    return { w: bmp.width, h: bmp.height, dpi, at: at.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3).map((v) => (v > 200 ? 1 : v < 60 ? 0 : 0.5))) }
  }, { b: [...bytes], at })

test('쪽을 이미지로 내보낸다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (const [i, color] of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1)].entries()) {
    const p = doc.addPage(i === 1 ? [216, 144] : [144, 288])
    p.drawRectangle({ x: 0, y: 0, width: 72, height: 72, color })
    if (i === 2) p.setRotation(degrees(90))
  }
  await tab(page, '변환')
  await expect(page.getByRole('button', { name: 'PNG·JPG' })).toBeDisabled()
  await open(page, { name: '도면.pdf', bytes: await doc.save() })
  // Unsaved changes are included.
  await tab(page, '주석')
  await cmd(page, '사각형')
  await drag(page, pageBox(page, 1), [60, 20], [110, 70])
  await tab(page, '변환')
  await cmd(page, 'PNG·JPG')
  const form = page.getByRole('dialog', { name: '이미지로 내보내기' })
  const go = () => download(page, () => form.getByRole('button', { name: '내보내기', exact: true }).click())
  await expect(form.getByRole('status')).toHaveText('3쪽을 내보냅니다. 첫 쪽은 300×600픽셀입니다.')
  await form.getByLabel('해상도').selectOption('300')
  const zip = await go()
  expect(zip.name).toBe('도면_이미지.zip')
  const files = unzip(zip.bytes)
  expect(Object.keys(files)).toEqual(['도면_1.png', '도면_2.png', '도면_3.png'])
  expect(await look(page, files['도면_1.png'], [[100, 1100], [500, 1100]])).toEqual({ w: 600, h: 1200, dpi: 300, at: [[1, 0, 0], [1, 1, 1]] })
  expect(await look(page, files['도면_2.png'], [[100, 500]])).toEqual({ w: 900, h: 600, dpi: 300, at: [[0, 1, 0]] })
  // Turned, its lower left corner is at the upper left.
  expect(await look(page, files['도면_3.png'], [[100, 100], [1100, 500]])).toEqual({ w: 1200, h: 600, dpi: 300, at: [[0, 0, 1], [1, 1, 1]] })
  const plain = await page.evaluate(async (b) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]))
    const c = new OffscreenCanvas(600, 1200)
    c.getContext('2d')!.drawImage(bmp, 0, 0)
    const d = c.getContext('2d')!.getImageData(0, 0, 600, 800).data
    return d.every((v) => v === 255)
  }, [...files['도면_1.png']])
  expect(plain).toBe(false)
  await expect(page.getByText('이미지 3개를 만들었습니다.')).toBeVisible()

  // A single page keeps its number; the settings are offered again.
  await cmd(page, 'PNG·JPG')
  await expect(form.getByLabel('해상도')).toHaveValue('300')
  await form.getByLabel('형식').selectOption('jpg')
  await form.getByRole('textbox', { name: '내보낼 페이지' }).fill('2')
  const one = await go()
  expect(one.name).toBe('도면_2.jpg')
  expect(await look(page, one.bytes, [[100, 500]])).toEqual({ w: 900, h: 600, dpi: 300, at: [[0, 1, 0]] })

  await cmd(page, 'PNG·JPG')
  await form.getByRole('checkbox', { name: /세로로 이어/ }).check()
  const long = await go()
  expect(long.name).toBe('도면.jpg')
  // Narrower pages stand in the middle.
  expect(await look(page, long.bytes, [[400, 1100], [100, 1100], [100, 1700], [100, 1900]])).toEqual({ w: 1200, h: 2400, dpi: 300, at: [[1, 0, 0], [1, 1, 1], [1, 1, 1], [0, 0, 1]] })
})

test('편집이 제한돼도 복사가 허용된 문서는 이미지로 내보내고, 복사가 금지되면 막는다', async ({ page }) => {
  await open(page, { name: '제한.pdf', bytes: await restricted(await makePdf('R', 1, { size: [144, 144] })) })
  await tab(page, '변환')
  await cmd(page, 'PNG·JPG')
  const out = await download(page, () => page.getByRole('dialog').getByRole('button', { name: '내보내기', exact: true }).click())
  expect(await look(page, out.bytes)).toMatchObject({ w: 300, h: 300, dpi: 150 })
  await open(page, { name: '금지.pdf', bytes: await restricted(await makePdf('N', 1), '--extract=n') })
  await tab(page, '변환')
  await expect(page.getByRole('button', { name: 'PNG·JPG' })).toBeDisabled()
})

test('여러 파일을 쪽마다 이미지로 한꺼번에 만든다', async ({ page }) => {
  await tab(page, '도구')
  await cmd(page, '일괄 처리')
  const dialog = batchDialog(page)
  await choose(page, dialog.getByRole('button', { name: '파일 추가…' }), { name: 'a.pdf', bytes: await makePdf('A', 2, { size: [144, 144] }) }, { name: 'b.pdf', bytes: await makePdf('B', 1, { size: [144, 144] }) })
  await dialog.getByLabel('결과').selectOption('jpg')
  await dialog.getByLabel('해상도').selectOption('96')
  await dialog.getByRole('checkbox', { name: '워터마크' }).check()
  await expect(dialog.getByRole('checkbox', { name: '용량 줄이기' })).toBeDisabled()
  const files = unzip((await download(page, () => dialog.getByRole('button', { name: '처리 시작' }).click())).bytes)
  expect(Object.keys(files).sort()).toEqual(['a_처리_1.jpg', 'a_처리_2.jpg', 'b_처리.jpg'])
  expect(await look(page, files['b_처리.jpg'])).toMatchObject({ w: 192, h: 192, dpi: 96 })
  await expect(rowsOf(page).nth(0)).toContainText('이미지 2개')
})

test('개인정보를 찾아 표시하고 영구 삭제한 사본을 저장한다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (let i = 0; i < 2; i++) {
    const p = doc.addPage([595, 842])
    p.drawText(i ? 'Contact 010-1234-5678 again' : 'ID 900101-1234567', { x: 50, y: 700, size: 16 })
    p.drawText(`Public line ${i + 1}`, { x: 50, y: 600, size: 16 })
    p.drawText('Private words', { x: 50, y: 500, size: 16 })
  }
  doc.setTitle('900101-1234567')
  await open(page, { name: '신청서.pdf', bytes: Buffer.from(await doc.save()) })
  await tab(page, '도구')
  await cmd(page, '영구 삭제')
  const side = page.getByRole('complementary', { name: '속성' })
  await side.getByRole('button', { name: '찾기', exact: true }).click()
  await expect(side.getByText('2곳을 새로 표시했습니다', { exact: false })).toBeVisible()
  // Searching again does not mark the same places twice.
  await side.getByRole('button', { name: '찾기', exact: true }).click()
  await expect(side.getByText('새로 찾은 곳이 없습니다.')).toBeVisible()
  await expect(side.getByRole('listitem')).toHaveCount(2)
  // One more by hand, on the first page.
  const first = page.locator('[data-page]').first()
  const k = (await first.boundingBox())!.width / 595
  await drag(page, first, [40 * k, 325 * k], [200 * k, 350 * k])
  await expect(side.getByRole('listitem')).toHaveCount(3)
  await expect(side.getByText('직접 표시')).toBeVisible()
  // Undone and done again, like any other change.
  await page.keyboard.press('Control+z')
  await expect(side.getByRole('listitem')).toHaveCount(2)
  await page.keyboard.press('Control+y')
  await expect(side.getByRole('listitem')).toHaveCount(3)

  // Saving the ordinary way keeps everything and says so.
  const plain = await save(page)
  expect((await texts(plain.bytes))[0]).toContain('900101-1234567')
  await expect(page.getByText('3곳은 아직 지워지지 않았습니다', { exact: false })).toBeVisible()

  await side.getByRole('button', { name: '영구 삭제한 사본 만들기' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('글자 40자', { exact: false })).toBeVisible()
  const out = await download(page, () => dialog.getByRole('button', { name: '사본 저장' }).click())
  expect(out.name).toMatch(/_삭제본\.pdf$/)
  const [a, b] = await texts(out.bytes)
  expect(a.replace(/\s+/g, ' ')).toContain('Public line 1')
  expect(a).not.toMatch(/900101|Private/)
  expect(b).not.toContain('5678')
  expect(b).toContain('Private words')
  expect((await PDFDocument.load(out.bytes)).getTitle()).toBeUndefined()
  // The open document still has its marks.
  await expect(side.getByRole('listitem')).toHaveCount(3)
})

test('스캔 그림에서 표시한 곳을 지우고 남은 같은 글을 알려 준다', async ({ page }) => {
  const doc = await PDFDocument.create()
  const img = await doc.embedPng(PNG)
  const p = doc.addPage([400, 300])
  p.drawImage(img, { x: 0, y: 0, width: 400, height: 300 })
  p.drawText('Kim', { x: 50, y: 200, size: 16 })
  p.drawText('Kim', { x: 250, y: 200, size: 16 })
  await open(page, { name: '스캔.pdf', bytes: Buffer.from(await doc.save()) })
  await tab(page, '도구')
  await cmd(page, '영구 삭제')
  const side = page.getByRole('complementary', { name: '속성' })
  await side.getByLabel('이름이나 낱말', { exact: false }).fill('kim')
  await page.keyboard.press('Enter')
  await expect(side.getByRole('listitem')).toHaveCount(2)
  await side.getByRole('button', { name: '삭제 Kim' }).first().click()
  await side.getByLabel('흰색').check()
  await side.getByRole('button', { name: '영구 삭제한 사본 만들기' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('그림 1개', { exact: false })).toBeVisible()
  await expect(dialog.getByText('같은 글이 1쪽에 남아 있습니다', { exact: false })).toBeVisible()
  const out = await download(page, () => dialog.getByRole('button', { name: '사본 저장' }).click())
  expect((await texts(out.bytes))[0].match(/Kim/g)).toHaveLength(1)
})

/** Title, level, page and height of each bookmark in a file. */
async function outline(bytes: Uint8Array) {
  const { pdf } = await openPdf(bytes)
  type Item = { title: string; dest: [never, { name: string }, ...number[]]; items: Item[] }
  const out: string[] = []
  const walk = async (items: Item[], depth: number) => {
    for (const it of items) {
      out.push(`${'-'.repeat(depth)}${it.title} ${it.dest ? (await pdf.getPageIndex(it.dest[0])) + 1 : 'x'}`)
      await walk(it.items, depth + 1)
    }
  }
  await walk(((await pdf.getOutline()) ?? []) as never, 0)
  return out
}
/** Three pages with a bookmark each; the second and third belong below the first. */
async function marked(label: string) {
  const pages = [0, 1, 2].map((i) => docPage('a', i))
  const bytes = await makePdf('M', 3)
  return buildPdf({
    pages, source: () => bytes, asset: () => { throw new Error('none') }, fonts,
    bookmarks: pages.map((p, i) => ({ id: `${i}`, title: `${label}${i + 1}장`, depth: i ? 1 : 0, page: p.id, x: null, y: i ? 300 : null })),
  })
}

test('책갈피를 더하고, 이름과 단계, 순서를 바꾸고 저장한다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 3) })
  await tab(page, '삽입')
  await cmd(page, '책갈피 추가')
  const tree = page.getByRole('tree', { name: '책갈피' })
  const row = (name: string) => tree.getByRole('treeitem', { name, exact: true })
  await expect(page.getByLabel('책갈피 이름')).toBeFocused()
  await page.keyboard.type('첫 장')
  await page.keyboard.press('Enter')
  await expect(row('첫 장')).toHaveAttribute('aria-selected', 'true')
  for (const [n, name] of [[3, '셋째 장'], [2, '둘째 장']] as const) {
    await page.getByRole('textbox', { name: '페이지', exact: true }).fill(String(n))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: '페이지', exact: true })).toHaveValue(String(n))
    await page.keyboard.press('Control+b')
    await page.getByLabel('책갈피 이름').fill(name)
    await page.keyboard.press('Enter')
  }
  await expect(tree.getByRole('treeitem')).toHaveText(['첫 장1', '셋째 장3', '둘째 장2'])
  // By button, by key and by dragging.
  await page.getByRole('button', { name: '위로', exact: true }).click()
  await expect(tree.getByRole('treeitem')).toHaveText(['첫 장1', '둘째 장2', '셋째 장3'])
  await tree.focus()
  await page.keyboard.press('Control+ArrowRight')
  await expect(row('둘째 장')).toHaveAttribute('aria-level', '2')
  await row('셋째 장').dragTo(row('둘째 장'), { targetPosition: { x: 80, y: 14 } })
  await expect(row('셋째 장')).toHaveAttribute('aria-level', '3')
  // Folding is no change to undo.
  await page.getByRole('button', { name: '접기 첫 장' }).click()
  await expect(tree.getByRole('treeitem')).toHaveCount(1)
  await page.getByRole('button', { name: '펼치기 첫 장' }).click()
  await page.keyboard.press('Control+z')
  await expect(row('셋째 장')).toHaveAttribute('aria-level', '1')
  await page.keyboard.press('Control+y')
  await row('셋째 장').click()
  await expect(page.getByRole('textbox', { name: '페이지', exact: true })).toHaveValue('3')
  expect(await outline((await save(page)).bytes)).toEqual(['첫 장 1', '-둘째 장 2', '--셋째 장 3'])
})

test('원래 있던 책갈피는 쪽 삭제, 추출, 병합을 따라간다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await marked('가') })
  await tab(page, '삽입')
  await cmd(page, '책갈피')
  const tree = page.getByRole('tree', { name: '책갈피' })
  const items = tree.getByRole('treeitem')
  await expect(items).toHaveText(['가1장1', '가2장2', '가3장3'])
  // It leads to the place on the page, not just to the page.
  await items.nth(1).click()
  const top = async () => (await pageBox(page, 2).boundingBox())!.y
  await expect.poll(top).toBeLessThan(0)
  await page.getByRole('button', { name: '쪽', exact: true }).click()
  await tab(page, '페이지')
  await thumb(page, 1).click()
  const cut = await download(page, () => cmd(page, '추출'))
  expect(await outline(cut.bytes)).toEqual(['가1장 1'])
  await cmd(page, '삭제')
  await page.getByRole('button', { name: '책갈피', exact: true }).click()
  await expect(items).toHaveText(['가1장1', '가2장1', '가3장2'])
  await page.keyboard.press('Control+z')
  await expect(items).toHaveText(['가1장1', '가2장2', '가3장3'])
  await choose(page, page.getByRole('button', { name: '파일 삽입' }), { name: 'b.pdf', bytes: await marked('나') })
  await expect(items).toHaveCount(6)
  expect(await outline((await save(page)).bytes)).toEqual(['가1장 1', '-가2장 5', '-가3장 6', '나1장 2', '-나2장 3', '-나3장 4'])
})

test('글의 제목으로 책갈피를 만들고, 있던 것과 바꾼다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (let i = 1; i <= 2; i++) {
    const p = doc.addPage([595, 842])
    p.drawText(`Chapter ${i}`, { x: 50, y: 760, size: 24 })
    p.drawText(`${i}.1 Section`, { x: 50, y: 500, size: 15 })
    for (let k = 0; k < 10; k++) p.drawText(`Plain words on the page, line ${k}, that go on for a while`, { x: 50, y: 400 - k * 14, size: 10 })
  }
  await open(page, { name: 'h.pdf', bytes: await doc.save() })
  await tab(page, '삽입')
  await cmd(page, '책갈피')
  const items = page.getByRole('tree', { name: '책갈피' }).getByRole('treeitem')
  await page.getByRole('button', { name: '제목으로 만들기' }).click()
  await expect(items).toHaveText(['Chapter 11', '1.1 Section1', 'Chapter 22', '2.1 Section2'])
  await items.first().click()
  await page.keyboard.press('Delete')
  await expect(items).toHaveText(['Chapter 22', '2.1 Section2'])
  await page.getByRole('button', { name: '제목으로 만들기' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '모두 바꾸기' }).click()
  await expect(items).toHaveCount(4)
  expect(await outline((await save(page)).bytes)).toEqual(['Chapter 1 1', '-1.1 Section 1', 'Chapter 2 2', '-2.1 Section 2'])
})

test('편집이 제한된 문서에서는 책갈피를 보기만 한다', async ({ page }) => {
  await open(page, { name: 'ro.pdf', bytes: await restricted(await marked('가')) })
  await tab(page, '삽입')
  await cmd(page, '책갈피')
  await page.getByRole('treeitem', { name: '가3장' }).click()
  await expect(page.getByRole('textbox', { name: '페이지', exact: true })).toHaveValue('3')
  await expect(page.getByRole('button', { name: '제목으로 만들기' })).toHaveCount(0)
  await expect(page.getByRole('tabpanel').getByRole('button', { name: '책갈피 추가' })).toBeDisabled()
})

test('책갈피의 장마다 파일을 나눈다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (let i = 1; i <= 5; i++) {
    const p = doc.addPage([595, 842])
    p.drawText(`Yearly report ${i}`, { x: 50, y: 810, size: 9 })
    p.drawText(`Body of page ${i}`, { x: 50, y: 760, size: 10 })
  }
  const src = await doc.save()
  const pages = [0, 1, 2, 3, 4].map((i) => docPage('a', i))
  const mark = (title: string, i: number, y: number | null, depth = 0) => ({ id: title, title, depth, page: pages[i].id, x: null, y })
  const bytes = await buildPdf({
    pages, source: () => src, asset: () => { throw new Error('none') }, fonts,
    // The first line under the header is at 82 points: the second chapter begins above it, the third below.
    bookmarks: [mark('제1장: 총칙', 1, null), mark('제1절', 1, 300, 1), mark('제2장 납품', 2, 60), mark('제3장 대금', 4, 400)],
  })
  await open(page, { name: '계약.pdf', bytes })
  await tab(page, '페이지')
  await cmd(page, '분할')
  const dialog = page.getByRole('dialog')
  const files = dialog.getByRole('list', { name: '만들 파일' }).getByRole('listitem')
  await expect(files).toHaveText(['01_앞부분.pdf1쪽', '02_제1장 총칙.pdf2쪽', '03_제2장 납품.pdf3-5쪽', '04_제3장 대금.pdf5쪽'])
  await dialog.getByLabel('쪽 중간에서 시작하는 장은').uncheck()
  await expect(files.nth(2)).toHaveText('03_제2장 납품.pdf3-4쪽')
  await dialog.getByLabel('쪽 중간에서 시작하는 장은').check()
  await dialog.getByLabel('나눌 단계').selectOption('2')
  await expect(files.nth(1)).toHaveText('02_제1절.pdf2쪽')
  await dialog.getByLabel('나눌 단계').selectOption('1')
  await files.first().getByRole('checkbox').uncheck()
  await expect(dialog.getByText('파일 3개가 만들어집니다.')).toBeVisible()
  await dialog.getByLabel('파일 이름 앞에 문서 이름 붙이기').check()
  const zip = await download(page, () => dialog.getByRole('button', { name: '분할' }).click())
  expect(zip.name).toBe('계약.zip')
  const made = unzipSync(zip.bytes)
  expect(Object.keys(made)).toEqual(['계약_02_제1장 총칙.pdf', '계약_03_제2장 납품.pdf', '계약_04_제3장 대금.pdf'])
  const second = made['계약_03_제2장 납품.pdf']
  expect((await texts(second)).map((t) => t.at(-1))).toEqual(['3', '4', '5'])
  // Not the bookmark of the chapter that begins on its last page.
  expect(await outline(second)).toEqual(['제2장 납품 1'])
  expect(await outline(made['계약_02_제1장 총칙.pdf'])).toEqual(['제1장: 총칙 1', '-제1절 1'])
  await expect(page.getByText('파일 3개를 저장했습니다.')).toBeVisible()
})

const boxOf = async (bytes: Uint8Array, n = 0) => {
  const { x, y, width, height } = (await PDFDocument.load(bytes)).getPages()[n].getCropBox()
  return [x, y, width, height].map(Math.round)
}
test('여백을 자르고, 자른 쪽에 넣은 것과 고친 글이 제자리에 저장된다', async ({ page }) => {
  const doc = await PDFDocument.create()
  for (const [i, y] of [700, 600].entries()) {
    const p = doc.addPage([600, 800])
    p.drawText(`Title of page ${i + 1}`, { x: 100, y, size: 14 })
    p.drawRectangle({ x: 100, y: 200, width: 350 + i * 50, height: 2 })
  }
  doc.getPage(0).drawText('Hidden header', { x: 100, y: 785, size: 8 })
  await open(page, { name: '여백.pdf', bytes: await doc.save() })
  await tab(page, '페이지')

  // By hand, with numbers and by dragging.
  await cmd(page, '여백 자르기')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('위', { exact: true }).fill('10.5')
  await expect(dialog.getByRole('status')).toHaveText('자른 뒤 크기: 211.7 × 271.7 mm')
  const grip = (await dialog.locator('[data-grip="00.5"]').boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 + 25, grip.y + 30)
  await page.mouse.up()
  await expect(dialog.getByLabel('왼쪽', { exact: true })).toHaveValue('17.6')
  await dialog.getByRole('button', { name: '자르기', exact: true }).click()
  await expect(page.getByText('2쪽의 여백을 바꿨습니다.')).toBeVisible()
  let made = (await save(page)).bytes
  expect(await boxOf(made)).toEqual([50, 0, 550, 770])

  // What was cut off is neither shown nor found.
  await page.keyboard.press('Control+f')
  await page.getByRole('searchbox').or(page.getByPlaceholder('찾기')).first().fill('Hidden')
  await expect(page.locator('[data-hit]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Around the content: the same for both pages, then page by page.
  await cmd(page, '여백 자르기')
  await dialog.getByLabel('내용에 맞추기 (모두 같은 여백)').check()
  await dialog.getByLabel('남길 여백 (mm)').fill('0')
  await dialog.getByLabel('전체').first().check()
  await expect(dialog.getByRole('button', { name: '자르기', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '자르기', exact: true }).click()
  made = (await save(page)).bytes
  for (const n of [0, 1]) {
    const [x, y, w, h] = await boxOf(made, n)
    // The header of the first page is content as well.
    expect(Math.abs(x - 98) + Math.abs(y - 198)).toBeLessThan(6)
    expect(Math.abs(x + w - 501)).toBeLessThan(4)
    expect(Math.abs(y + h - 792)).toBeLessThan(5)
  }
  await cmd(page, '여백 자르기')
  await dialog.getByLabel('내용에 맞추기 (쪽마다)').check()
  await dialog.getByLabel('남길 여백 (mm)').fill('10')
  await expect(dialog.getByRole('button', { name: '자르기', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '자르기', exact: true }).click()
  made = (await save(page)).bytes
  const [x, y, w, h] = await boxOf(made, 1)
  expect(Math.abs(x - 70) + Math.abs(y - 170)).toBeLessThan(6)
  expect(Math.abs(y + h - 640)).toBeLessThan(6)

  // On the cropped second page: a new text and a changed one.
  await thumb(page, 2).click()
  await tab(page, '삽입')
  await cmd(page, '텍스트')
  const sheet = (await pageBox(page, 2).boundingBox())!
  const k = sheet.width / 600
  await page.mouse.click(sheet.x + 200 * k, sheet.y + 400 * k)
  await page.keyboard.type('NEW')
  await page.keyboard.press('Escape')
  await tab(page, '홈')
  await cmd(page, '텍스트 편집')
  await page.mouse.click(sheet.x + 185 * k, sheet.y + 197 * k)
  await page.keyboard.press('End')
  await page.keyboard.type(' ok')
  await page.keyboard.press('Escape')
  made = (await save(page)).bytes
  const { items } = (await openPdf(made)).pages[1]
  const place = (t: string) => items.find((i) => i.str.includes(t))!.transform.slice(4).map(Math.round)
  expect((await texts(made))[1]).toContain('Title of page 2 ok')
  expect(place('Title')).toEqual([100, 600])
  expect(Math.abs(place('NEW')[0] - 200)).toBeLessThan(6)
  expect(Math.abs(place('NEW')[1] - 392)).toBeLessThan(14)
  expect(await boxOf(made, 1)).toEqual([x, y, w, h])

  await tab(page, '페이지')
  await cmd(page, '여백 자르기')
  await dialog.getByRole('button', { name: '원래대로' }).click()
  expect(await boxOf((await save(page)).bytes)).toEqual([0, 0, 600, 800])
})

test('자른 쪽에서 찾아 표시한 곳을 영구 삭제하고 자른 크기를 지킨다', async ({ page }) => {
  const doc = await PDFDocument.create()
  const p = doc.addPage([600, 800])
  p.drawText('Call 010-1234-5678 now', { x: 100, y: 500, size: 14 })
  await open(page, { name: '자름.pdf', bytes: await doc.save() })
  await tab(page, '페이지')
  await cmd(page, '여백 자르기')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('위', { exact: true }).fill('50')
  await dialog.getByRole('button', { name: '자르기', exact: true }).click()
  await tab(page, '도구')
  await cmd(page, '영구 삭제')
  await page.getByRole('button', { name: '찾기', exact: true }).click()
  await page.getByRole('button', { name: '영구 삭제한 사본 만들기' }).click()
  await expect(dialog.getByRole('button', { name: '사본 저장' })).toBeVisible()
  const made = await download(page, () => dialog.getByRole('button', { name: '사본 저장' }).click())
  expect(await texts(made.bytes)).toEqual(['Call now'])
  expect(await boxOf(made.bytes)).toEqual([0, 0, 600, 658])
})

test('저장한 파일을 다시 열어 넣은 글, 도형, 쪽 번호, 워터마크를 고친다', async ({ page }) => {
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 2, { size: [595, 842] }) })
  await page.keyboard.press('t')
  await pageBox(page, 1).click({ position: { x: 120, y: 340 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('처음 글')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await tab(page, '주석')
  await cmd(page, '사각형')
  await drag(page, pageBox(page, 1), [80, 80], [320, 260])
  await tab(page, '삽입')
  await cmd(page, '쪽 번호')
  await page.getByRole('dialog').getByRole('button', { name: /^(적용|넣기|확인)$/ }).click()
  await cmd(page, '워터마크')
  await page.getByRole('dialog').getByRole('button', { name: /^(적용|넣기|확인)$/ }).click()
  const first = (await save(page)).bytes

  await open(page, { name: '다시.pdf', bytes: first })
  await expect(page).toHaveTitle(/^다시/)
  await expect(page.locator('[data-object=text]')).toHaveCount(1)
  await expect(page.locator('[data-object=rect]')).toHaveCount(1)
  await page.locator('[data-object=text]').dblclick()
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('고친 글')
  await expect(page.locator('foreignObject textarea')).toHaveValue('고친 글')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const edge = (await page.locator('[data-object=rect]').boundingBox())!
  await page.mouse.click(edge.x + 4, edge.y + edge.height / 2)
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-object=rect]')).toHaveCount(0)
  await tab(page, '삽입')
  await cmd(page, '워터마크')
  await page.getByRole('dialog').getByRole('button', { name: /지우기/ }).click()
  const { bytes } = await save(page)
  const out = await openPdf(bytes)
  expect(out.pages[0].text).toContain('고친 글')
  expect(out.pages[0].text).not.toContain('처음 글')
  expect(out.pages[0].annotations).toHaveLength(0)
  // Numbers are still there, once on each page.
  const was = await openPdf(first)
  expect(was.pages[1].text.length).toBeGreaterThan(out.pages[1].text.length)
  expect(out.pages.map((p) => p.text.replace('고친 글', '').replace(/A-\d/, '').match(/\d+/g)?.[0])).toEqual(['1', '2'])
})
test('입력 칸을 만들어 저장하고, 다시 열어 채우고, 채운 값을 검색한다', async ({ page }) => {
  await open(page, { name: '신청.pdf', bytes: await makePdf('A', 2, { size: [595, 842] }) })
  const one = pageBox(page, 1)
  await tab(page, '삽입')
  await cmd(page, '글자 칸')
  await drag(page, one, [80, 120], [300, 150])
  await expect(page.locator('[data-object=field]')).toHaveCount(1)
  const side = page.getByRole('complementary', { name: '속성' })
  await side.getByLabel('이름').fill('신청인')
  await side.getByRole('checkbox', { name: '필수' }).check()
  await cmd(page, '확인란')
  await one.click({ position: { x: 90, y: 200 } })
  await side.getByLabel('이름').fill('동의')
  await cmd(page, '목록 칸')
  await one.click({ position: { x: 90, y: 240 } })
  await side.getByLabel('이름').fill('지역')
  await side.getByLabel('고를 항목').fill('서울\n부산\n대전')
  await expect(page.locator('[data-object=field]')).toHaveCount(3)
  const { bytes } = await save(page)

  await open(page, { name: '받은 양식.pdf', bytes })
  await expect(page).toHaveTitle(/^받은 양식/)
  await one.getByRole('textbox', { name: '신청인' }).fill('홍길동')
  await one.getByRole('checkbox', { name: '동의' }).click()
  await one.getByRole('combobox', { name: '지역' }).selectOption('부산')
  // Added text counts too, on top of the page's own.
  await page.keyboard.press('Escape')
  await tab(page, '삽입')
  await cmd(page, '텍스트')
  await one.click({ position: { x: 120, y: 400 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('담당 홍길동')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+f')
  await page.getByRole('textbox', { name: '검색' }).fill('홍길동')
  await expect(page.getByText('1 / 2', { exact: true })).toBeVisible()
  await expect(page.locator('[data-hit]')).toHaveCount(2)
  await page.getByRole('textbox', { name: '검색' }).fill('부산')
  await expect(page.getByText('1 / 1', { exact: true })).toBeVisible()
  const [a] = await fieldsIn((await save(page)).bytes)
  expect(a).toMatchObject({ 신청인: '홍길동', 동의: 'Yes', 지역: ['부산'] })
})

const restart = async (page: Page) => {
  const next = await page.context().newPage()
  await next.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker)
  await next.goto('/')
  return next
}
/** How many documents and files the backup holds. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('pdf-studio', 1); r.onsuccess = () => ok(r.result); r.onerror = no })
    const n = (s: string) => new Promise<number>((ok) => { const r = db.transaction(s).objectStore(s).count(); r.onsuccess = () => ok(r.result) })
    const all = [await n('docs'), await n('blobs')]
    db.close()
    return all
  })

test('저장하지 않고 꺼진 문서를 되살린다', async ({ page }) => {
  await open(page, { name: '계약.pdf', bytes: await makePdf('A', 3) }, { name: '안 고친 문서.pdf', bytes: await makePdf('B', 1) })
  await page.getByRole('button', { name: '계약.pdf', exact: true }).click()
  await page.keyboard.press('t')
  await pageBox(page, 1).click({ position: { x: 100, y: 300 } })
  await expect(page.locator('foreignObject textarea')).toBeFocused()
  await page.keyboard.type('꺼지기 전에 쓴 글')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await tab(page, '삽입')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), cmd(page, '이미지')])
  await chooser.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
  await pageBox(page, 1).click({ position: { x: 200, y: 150 } })
  await expect(page.locator('[data-object=image]')).toHaveCount(1)
  // The file and the picture, but not the document that was only looked at.
  await expect.poll(() => kept(page), { timeout: 15_000 }).toEqual([1, 2])

  // Another window leaves the work of this one alone.
  const other = await restart(page)
  await expect(other.getByRole('button', { name: '파일 열기' })).toBeVisible()
  await other.waitForTimeout(500)
  await expect(other.getByRole('dialog')).toHaveCount(0)
  await other.close()

  await page.close()
  const next = await restart(page)
  const dialog = next.getByRole('dialog')
  await expect(dialog).toContainText('저장하지 않은 문서 1개')
  await expect(dialog).toContainText('계약.pdf')
  await dialog.getByRole('button', { name: '되살리기' }).click()
  await expect(next).toHaveTitle(/● 계약/)
  await expect(next.locator('[data-object=image]')).toHaveCount(1)
  await expect(next.getByText('되살렸습니다', { exact: false })).toBeVisible()
  expect(await kept(next)).toEqual([1, 2])
  const all = await texts((await save(next)).bytes)
  expect(all).toHaveLength(3)
  expect(all[0]).toContain('꺼지기 전에 쓴 글')
  // Once saved there is nothing left to bring back.
  await expect.poll(() => kept(next)).toEqual([0, 0])
  await next.close()
  const last = await restart(page)
  await last.waitForTimeout(800)
  await expect(last.getByRole('dialog')).toHaveCount(0)
})

test('백업을 지우거나 끌 수 있고, 암호가 있는 문서는 백업하지 않는다', async ({ page }) => {
  test.slow()
  const change = async (p: Page) => {
    await tab(p, '페이지')
    await cmd(p, '오른쪽 회전')
  }
  await open(page, { name: '비밀.pdf', bytes: await encrypt(await makePdf('A', 1), 'pw') })
  await page.getByRole('dialog').getByRole('textbox').fill('pw')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await change(page)
  await page.waitForTimeout(4000)
  expect(await kept(page)).toEqual([0, 0])
  await open(page, { name: '보통.pdf', bytes: await makePdf('B', 1) })
  await change(page)
  await expect.poll(() => kept(page), { timeout: 15_000 }).toEqual([1, 1])
  await tab(page, '도구')
  await cmd(page, '자동 백업')
  await expect.poll(() => kept(page)).toEqual([0, 0])
  await cmd(page, '자동 백업')
  await expect.poll(() => kept(page), { timeout: 15_000 }).toEqual([1, 1])
  await page.close()
  const next = await restart(page)
  await next.getByRole('dialog').getByRole('button', { name: '백업 지우기' }).click()
  await expect.poll(() => kept(next)).toEqual([0, 0])
})

test('설치 버전은 최근 파일을 기억한다', async ({ page }) => {
  const file = [...(await makePdf('A', 2))]
  // What the desktop shell answers, as far as this needs it.
  await page.addInitScript((bytes) => {
    let gone = false
    ;(window as any).__gone = () => (gone = true)
    ;(window as any).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      transformCallback: () => 1,
      invoke: async (cmd: string) => {
        if (cmd === 'startup_files') return []
        if (cmd === 'plugin:dialog|open') return ['C:\\일\\견적서.pdf']
        if (cmd === 'find_font') return new ArrayBuffer(0)
        if (cmd === 'read_file') {
          if (gone) throw new Error('not found')
          return Uint8Array.from(bytes).buffer
        }
        return null
      },
    }
  }, file)
  await page.reload()
  await page.getByRole('button', { name: '파일 열기' }).click()
  await expect(page).toHaveTitle(/^견적서/)
  await page.reload()
  await page.getByRole('button', { name: '견적서.pdf C:\\일' }).click()
  await expect(page).toHaveTitle(/^견적서/)
  await page.evaluate(() => (window as any).__gone())
  await cmd(page, '최근 파일')
  await page.getByRole('dialog').getByRole('button', { name: '견적서.pdf C:\\일' }).click()
  await expect(page.getByText('목록에서 뺐습니다', { exact: false })).toBeVisible()
  await cmd(page, '최근 파일')
  await expect(page.getByRole('dialog')).toContainText('최근에 쓴 파일이 없습니다')
})

test('화면이 깨지면 안내하고, 다시 시작해 되살린다', async ({ page }) => {
  page.on('dialog', (d) => void d.accept())
  await open(page, { name: '일하던 것.pdf', bytes: await makePdf('A', 2) })
  await tab(page, '페이지')
  await cmd(page, '오른쪽 회전')
  await expect.poll(() => kept(page), { timeout: 15_000 }).toEqual([1, 1])
  await page.evaluate(() => (document.createElementNS = () => { throw new Error('broken on purpose') }))
  await tab(page, '주석')
  await expect(page.getByRole('alert')).toContainText('문제가 생겼습니다')
  await page.getByRole('button', { name: '다시 시작' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '되살리기' }).click()
  await expect(page).toHaveTitle(/● 일하던 것/)
})

test('백업할 수 없으면 한 번만 알리고 계속 되풀이하지 않는다', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { tries: number }
    w.tries = 0
    IDBObjectStore.prototype.put = () => { w.tries++; throw new DOMException('full', 'QuotaExceededError') }
  })
  await open(page, { name: 'a.pdf', bytes: await makePdf('A', 1) })
  await tab(page, '페이지')
  await cmd(page, '오른쪽 회전')
  await expect(page.getByText('자동 백업을 하지 못했습니다', { exact: false })).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(7000)
  expect(await page.evaluate(() => (window as unknown as { tries: number }).tries)).toBe(1)
  expect((await texts((await save(page)).bytes)).length).toBe(1)
})
