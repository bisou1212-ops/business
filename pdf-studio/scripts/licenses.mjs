// Collects the licences of everything that ships with the app into THIRD_PARTY_NOTICES.txt.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const LICENSE = /^(licen[cs]e|copying|notice)/i
const texts = new Map()
const add = (name, version, license, dirs) => {
  const found = dirs.flatMap((d) => (existsSync(d) ? readdirSync(d).filter((f) => LICENSE.test(f)).map((f) => join(d, f)) : []))
  const body = found.map((f) => { try { return readFileSync(f, 'utf8').trim() } catch { return '' } }).filter(Boolean).join('\n\n') || `(no licence file in the package; declared as ${license})`
  if (!texts.has(body)) texts.set(body, [])
  texts.get(body).push(`${name} ${version} (${license})`)
}

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
for (const [path, p] of Object.entries(lock.packages)) {
  if (!path || p.dev || p.optional || !existsSync(path)) continue
  add(path.split('node_modules/').pop(), p.version, p.license, [path, join(path, 'wasm'), join(path, 'standard_fonts'), join(path, 'cmaps')])
}
add('qpdf (inside qpdf-wasm)', '12.2.0', 'Apache-2.0; https://github.com/qpdf/qpdf', [])
add('Tesseract, Leptonica, trained data for Korean and English, glyphless font (inside tesseract.js-core, @tesseract.js-data)', '', 'Apache-2.0; Leptonica: BSD-2-Clause; https://github.com/tesseract-ocr', [])
add('zlib and libjpeg-turbo (inside qpdf-wasm)', '', 'Zlib; IJG and BSD-3-Clause', [])
for (const [font, file] of [['Noto Sans KR (static instances, layout tables removed)', 'OFL-NotoSansKR.txt'], ['Nanum Myeongjo', 'OFL-NanumMyeongjo.txt']]) {
  texts.set(readFileSync(`src/assets/fonts/${file}`, 'utf8').trim(), [`${font} (OFL-1.1)`])
}

const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'], { cwd: 'src-tauri', maxBuffer: 1 << 28 }))
const byId = new Map(meta.packages.map((p) => [p.id, p]))
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]))
const seen = new Set()
const visit = (id) => {
  if (seen.has(id)) return
  seen.add(id)
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg)
}
visit(meta.resolve.root)
for (const id of seen) {
  const p = byId.get(id)
  if (id !== meta.resolve.root) add(p.name, p.version, p.license ?? 'see file', [dirname(p.manifest_path)])
}

const out = [...texts].map(([body, names]) => `${'='.repeat(78)}\n${names.join('\n')}\n${'-'.repeat(78)}\n${body}\n`)
writeFileSync('THIRD_PARTY_NOTICES.txt', `PDF Studio includes the following third-party software and fonts.\n\n${out.join('\n')}`)
const kinds = new Set([...texts.values()].flat().map((n) => n.match(/\(([^()]*)\)$/)?.[1]))
console.log(`${[...texts.values()].flat().length} components\n${[...kinds].sort().join('\n')}`)
