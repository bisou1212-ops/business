import { beforeEach, expect, test, vi } from 'vitest'

const disk = new Map<string, { bytes: Uint8Array; overwrite: string }>()
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args: unknown, options?: { headers: Record<string, string> }) => {
    if (cmd === 'path_exists') return disk.has((args as { path: string }).path)
    if (cmd !== 'save_file') throw new Error(cmd)
    disk.set(decodeURIComponent(options!.headers.path), { bytes: args as Uint8Array, overwrite: options!.headers.overwrite })
  },
}))
vi.stubGlobal('window', {})
const { openOutput, writeMany } = await import('../../src/services/platform')
beforeEach(() => disk.clear())

test('폴더에 쓸 때 있는 파일을 덮어쓰지 않고 번호를 붙인다', async () => {
  const old = Uint8Array.of(9)
  disk.set('C:\\일\\견적.docx', { bytes: old, overwrite: '' })
  const out = openOutput('C:\\일', 'x.zip')
  expect(await out.put('견적.docx', Uint8Array.of(1))).toBe('견적 (2).docx')
  expect(await out.put('견적.docx', Uint8Array.of(2))).toBe('견적 (3).docx')
  expect(await out.put('v1.2 견적.pdf', Uint8Array.of(3))).toBe('v1.2 견적.pdf')
  expect(disk.get('C:\\일\\견적.docx')!.bytes).toBe(old)
  expect([...disk.values()].slice(1).every((f) => f.overwrite === '0')).toBe(true)
  await writeMany('/home/a/', 'x.zip', [{ name: 'a-1.pdf', bytes: old }])
  expect(disk.has('/home/a/a-1.pdf')).toBe(true)
})
