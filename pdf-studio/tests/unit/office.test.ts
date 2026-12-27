import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { OfficeError, officeToPdf, type OfficeEnv } from '../../src/core/office'
import { formatValue } from '../../src/core/office/numfmt'
import { fonts as loadFonts, openPdf } from './helpers'

const fonts = await loadFonts()
const env = (more: Partial<OfficeEnv> = {}): OfficeEnv => ({
  fonts: { subset: fonts.subset, bundled: (serif, bold) => fonts.chain(serif ? 'serif' : 'sans', bold), installed: async () => null },
  picture: async () => null,
  now: new Date(2027, 0, 5, 9, 30),
  ...more,
})
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (list: [string, string, string, string?][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
const pack = (main: string, files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries({ '[Content_Types].xml': '<Types/>', '_rels/.rels': rels([['r1', 'officeDocument', main]]), ...files }).map(([k, v]) => [k, strToU8(v)])))
const convert = async (bytes: Uint8Array, name: string, e = env()) => {
  const r = await officeToPdf(bytes, name, e)
  return { ...r, ...(await openPdf(r.pdf)) }
}
type Doc = Awaited<ReturnType<typeof convert>>
const squeezed = (d: Doc, i: number) => d.pages[i].text.replace(/\s+/g, '')
const find = (d: Doc, page: number, text: string) => {
  const it = d.pages[page].items.find((t) => t.str.includes(text))
  if (!it) throw new Error(`${text} is not on page ${page + 1}: ${d.pages[page].text}`)
  return { x: it.transform[4], y: it.transform[5], w: (it as unknown as { width: number }).width, size: Math.hypot(it.transform[2], it.transform[3]) }
}

// ---------------------------------------------------------------- Word

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="' + R + '"'
const SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/></w:sectPr>'
const p = (text: string, pPr = '', rPr = '') => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const word = (body: string, more: Record<string, string> = {}, sect = SECT) =>
  pack('word/document.xml', { 'word/document.xml': `<w:document ${W}><w:body>${body}${sect}</w:body></w:document>`, ...more })
const cell = (text: string, pr = '') => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/>${pr}</w:tcPr>${p(text)}</w:tc>`
const field = (code: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`

describe('Word to PDF', () => {
  it('sets text at its place, size and alignment', async () => {
    const d = await convert(word(p('견적서', '<w:jc w:val="center"/>', '<w:b/><w:sz w:val="40"/>') + p('왼쪽') + p('오른쪽', '<w:jc w:val="right"/>')), 'a.docx')
    expect(d.pages.length).toBe(1)
    const [a, b, c] = ['견적서', '왼쪽', '오른쪽'].map((t) => find(d, 0, t))
    expect(a.size).toBeCloseTo(20, 0)
    expect(a.x + a.w / 2).toBeCloseTo(595.3 / 2, 0)
    expect(b.x).toBeCloseTo(72, 0)
    expect(c.x + c.w).toBeCloseTo(595.3 - 72, 0)
    expect(a.y).toBeGreaterThan(b.y)
  })
  it('numbers lists and pages, also with the number of pages', async () => {
    const list = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
    const d = await convert(
      word(p('첫째', list) + p('둘째', list) + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + p('셋째', list), {
        'word/_rels/document.xml.rels': rels([['n', 'numbering', 'numbering.xml'], ['f', 'footer', 'footer1.xml']]),
        'word/numbering.xml': `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="ganada"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
        'word/footer1.xml': `<w:ftr ${W}><w:p>${field('PAGE')}<w:r><w:t>/</w:t></w:r>${field('NUMPAGES')}</w:p></w:ftr>`,
      }, SECT.replace('<w:sectPr>', '<w:sectPr><w:footerReference w:type="default" r:id="f"/>')), 'a.docx')
    expect(d.pages.length).toBe(2)
    expect(squeezed(d, 0)).toMatch(/가\.첫째나\.둘째/)
    expect(squeezed(d, 0)).toContain('1/2')
    expect(squeezed(d, 1)).toContain('다.셋째')
    expect(squeezed(d, 1)).toContain('2/2')
  })
  it('splits a long table between pages and repeats its head', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => `<w:tr>${cell(`품목${i}`)}${cell(`${i * 10}`)}</w:tr>`).join('')
    const d = await convert(word(`<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell('품명')}${cell('금액')}</w:tr>${rows}</w:tbl>` + p('끝')), 'a.docx')
    expect(d.pages.length).toBeGreaterThan(1)
    for (const q of d.pages) expect(q.text).toContain('품명')
    const all = d.pages.map((q) => q.text).join(' ')
    for (let i = 0; i < 80; i++) expect(all.match(new RegExp(`품목${i}(?!\\d)`, 'g'))).toHaveLength(1)
  })
  it('leaves out deleted text, keeps inserted text and draws form boxes', async () => {
    const box = '<w:p><w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="0"/></w:checkBox></w:ffData></w:fldChar></w:r><w:r><w:instrText> FORMCHECKBOX </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>동의</w:t></w:r></w:p>'
    const d = await convert(word(`<w:p><w:del><w:r><w:delText>옛말</w:delText></w:r></w:del><w:ins><w:r><w:t>새말</w:t></w:r></w:ins></w:p>${box}`), 'a.docx')
    expect(squeezed(d, 0)).not.toContain('옛말')
    expect(squeezed(d, 0)).toContain('새말')
    expect(squeezed(d, 0)).toMatch(/[☐□]동의/)
    expect(d.lost).toEqual([])
  })
  it('puts paragraphs with the same frame below each other', async () => {
    const fr = '<w:framePr w:w="3000" w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="1000" w:y="9000"/>'
    const d = await convert(word(p('주소', fr) + p('전화', fr) + p('본문')), 'a.docx')
    const [a, b, c] = ['주소', '전화', '본문'].map((t) => find(d, 0, t))
    expect(a.y - b.y).toBeGreaterThan(8)
    expect(841.9 - a.y).toBeGreaterThan(450)
    expect(c.y).toBeGreaterThan(740)
  })
  it('keeps links and names the fonts it had to replace', async () => {
    const d = await convert(word(`<w:p><w:hyperlink r:id="l"><w:r><w:rPr><w:rFonts w:ascii="Nowhere Sans" w:hAnsi="Nowhere Sans"/></w:rPr><w:t>site</w:t></w:r></w:hyperlink></w:p>`, { 'word/_rels/document.xml.rels': rels([['l', 'hyperlink', 'https://example.com/a', 'External']]) }), 'a.docx')
    const links = await (await d.pdf.getPage(1)).getAnnotations()
    expect(links[0].url).toBe('https://example.com/a')
    expect(d.replaced).toContain('Nowhere Sans')
  })
})

// ---------------------------------------------------------------- Excel

const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + R + '"'
const STYLES = `<styleSheet ${X}><numFmts><numFmt numFmtId="170" formatCode="#,##0&quot;원&quot;;[Red]-#,##0"/></numFmts><fonts><font><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills><fill><patternFill patternType="none"/></fill></fills><borders><border/></borders><cellStyleXfs><xf/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="14"/></cellXfs></styleSheet>`
const excel = (sheets: [string, string, string?][], names = '') =>
  pack('xl/workbook.xml', {
    'xl/workbook.xml': `<workbook ${X}><sheets>${sheets.map(([name, , attrs], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i}" ${attrs ?? ''}/>`).join('')}</sheets>${names}</workbook>`,
    'xl/_rels/workbook.xml.rels': rels([...sheets.map((_, i): [string, string, string] => [`s${i}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['st', 'styles', 'styles.xml']]),
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(sheets.map(([, xml], i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet ${X}>${xml}</worksheet>`])),
  })
const c = (ref: string, v: string | number, s = 0) => (typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${v}</t></is></c>`)
const row = (r: number, ...cells: string[]) => `<row r="${r}">${cells.join('')}</row>`

describe('Excel to PDF', () => {
  it('formats values, joins cells and skips hidden sheets, rows and columns', async () => {
    const d = await convert(excel([
      ['견적', `<cols><col min="4" max="4" width="9" hidden="1"/></cols><sheetData>${row(1, c('A1', '합친 제목'))}${row(2, c('A2', 1234567, 1), c('B2', 45658, 2), c('D2', '숨은칸'))}<row r="3" hidden="1">${c('A3', '숨은줄')}</row></sheetData><mergeCells><mergeCell ref="A1:C1"/></mergeCells>`],
      ['비밀', `<sheetData>${row(1, c('A1', '숨은시트'))}</sheetData>`, 'state="hidden"'],
    ]), 'a.xlsx')
    expect(d.pages.length).toBe(1)
    expect(squeezed(d, 0)).toContain('1,234,567원')
    expect(squeezed(d, 0)).toMatch(/2025-0?1-0?1/)
    expect(squeezed(d, 0)).not.toContain('숨은')
  })
  it('makes wide sheets fit the page when asked, and cuts them otherwise', async () => {
    const letters = [...'ABCDEFGHIJKLMNOP']
    const xml = `<cols><col min="1" max="16" width="11"/></cols><sheetData>${row(1, ...letters.map((l, i) => c(`${l}1`, `열${i}`)))}</sheetData>`
    expect((await convert(excel([['넓음', xml]]), 'a.xlsx')).pages.length).toBeGreaterThan(1)
    const one = await convert(excel([['넓음', xml]]), 'a.xlsx', env({ sheet: { fitWidth: true } }))
    expect(one.pages.length).toBe(1)
    const last = find(one, 0, '열15')
    expect(last.x + last.w).toBeLessThan(595.3 - 50)
  })
  it('prints only the print area, with its titles and page numbers', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => row(i + 1, c(`A${i + 1}`, i ? `줄${i}` : '머리'), c(`C${i + 1}`, '밖'))).join('')
    const names = '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">\'표 1\'!$A$1:$B$120</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">\'표 1\'!$1:$1</definedName></definedNames>'
    const d = await convert(excel([['표 1', `<sheetData>${rows}</sheetData><headerFooter><oddFooter>&amp;C&amp;P / &amp;N&amp;R&amp;A</oddFooter></headerFooter>`]], names), 'a.xlsx')
    expect(d.pages.length).toBeGreaterThan(1)
    d.pages.forEach((q, i) => {
      expect(q.text).toContain('머리')
      expect(q.text).not.toContain('밖')
      expect(squeezed(d, i)).toContain(`${i + 1}/${d.pages.length}`)
      expect(q.text).toContain('표 1')
    })
  })
  it('says when a formula has no stored value', async () => {
    const d = await convert(excel([['a', `<sheetData><row r="1">${c('A1', 5)}<c r="B1"><f>A1*2</f></c></row></sheetData>`]]), 'a.xlsx')
    expect(d.lost).toEqual(['formula'])
  })
  it('understands number formats', () => {
    expect(formatValue(1234.5, '#,##0.00', false).text).toBe('1,234.50')
    expect(formatValue(0.256, '0.0%', false).text).toBe('25.6%')
    expect(formatValue(-5, '0;(0)', false).text).toBe('(5)')
    expect(formatValue(45658.5, 'yyyy"년" m"월" d"일" hh:mm', false).text).toBe('2025년 1월 1일 12:00')
  })
})

// ---------------------------------------------------------------- PowerPoint

const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' + R + '"'
const shape = (text: string, ph: string, xfrm = '', pPr = '') =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="a"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p>${pPr}<a:r><a:rPr lang="ko-KR"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`
const at = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x * 12700}" y="${y * 12700}"/><a:ext cx="${w * 12700}" cy="${h * 12700}"/></a:xfrm>`
const tree = (inner: string) => `<p:cSld><p:spTree>${inner}</p:spTree></p:cSld>`
const slides = (list: [string, string?][]) =>
  pack('ppt/presentation.xml', {
    'ppt/presentation.xml': `<p:presentation ${P}><p:sldIdLst>${list.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i}"/>`).join('')}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:defaultTextStyle><a:lvl1pPr algn="r"/></p:defaultTextStyle></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(list.map((_, i) => [`s${i}`, 'slide', `slides/slide${i}.xml`])),
    'ppt/slideLayouts/l.xml': `<p:sldLayout ${P}>${tree(shape('견본', '<p:ph type="title"/>', at(100, 50, 500, 60)))}</p:sldLayout>`,
    'ppt/slideLayouts/_rels/l.xml.rels': rels([['m', 'slideMaster', '../slideMasters/m.xml']]),
    'ppt/slideMasters/m.xml': `<p:sldMaster ${P}>${tree('')}<p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="3000"/></a:lvl1pPr></p:titleStyle></p:txStyles></p:sldMaster>`,
    ...Object.fromEntries(list.flatMap(([inner, attrs], i) => [[`ppt/slides/slide${i}.xml`, `<p:sld ${P} ${attrs ?? ''}>${tree(inner)}</p:sld>`], [`ppt/slides/_rels/slide${i}.xml.rels`, rels([['l', 'slideLayout', '../slideLayouts/l.xml']])]])),
  })

describe('PowerPoint to PDF', () => {
  it('takes place, size and alignment from the layout and the master', async () => {
    const d = await convert(slides([[shape('분기 보고', '<p:ph type="title"/>') + shape('글상자', '', at(100, 200, 300, 40))], [shape('숨김', '<p:ph type="title"/>'), 'show="0"'], [shape('끝', '<p:ph type="title"/>')]]), 'a.pptx')
    expect(d.pages.length).toBe(2)
    expect(d.pages[0].view).toEqual([0, 0, 720, 405])
    const t = find(d, 0, '분기')
    expect(t.size).toBeCloseTo(30, 0)
    expect(squeezed(d, 0)).not.toContain('견본')
    const b = find(d, 0, '글상자')
    expect(b.x + b.w).toBeCloseTo(400 - 7.2, 0)
    expect(d.pages.map((q) => q.text).join('')).not.toContain('숨김')
  })
})

describe('files that cannot be converted', () => {
  const why = (b: Uint8Array) => officeToPdf(b, 'a.docx', env()).then(() => null, (e) => (e instanceof OfficeError ? e.reason : String(e)))
  it('tells why', async () => {
    expect(await why(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe('legacy')
    expect(await why(strToU8('no zip'))).toBe('broken')
    expect(await why(slides([]))).toBe('empty')
  })
  it('stops when asked to', async () => {
    const stop = new Error('stop')
    await expect(officeToPdf(word(p('글')), 'a.docx', env({ step: async () => { throw stop } }))).rejects.toBe(stop)
  })
})
