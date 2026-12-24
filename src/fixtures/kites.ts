// A made-up grilling at a made-up kite shop. Nothing here is real.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { FILE, parse } from '../file'
import type { View } from '../protocol'

/** Two rounds in: three questions to answer, two waiting, two answered, one dropped. */
export const KITES = readFileSync('src/fixtures/kites/grill-list.md', 'utf8')

export const CONTEXT = { workspaceId: 'w-kites', branch: 'feat/wind-alerts', displayName: 'wind-alerts', terminals: [] }
export const workspaceAt = (path: string) => ({ id: 'w-kites', kind: 'worktree' as const, name: 'wind-alerts', path, branch: 'feat/wind-alerts', hostId: 'local' })
export const kitesView = (): View => ({ workspace: 'wind-alerts', ...parse(KITES), problem: null, changedAt: Date.now() - 5 * 60_000 })

export function writeList(folder: string, text: string): void {
  mkdirSync(dirname(join(folder, FILE)), { recursive: true })
  writeFileSync(join(folder, FILE), text)
}

/** A real folder to read, gone when the process ends. */
export function workspaceFolder(text?: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'grill-list-'))
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }))
  if (text !== undefined) writeList(folder, text)
  return folder
}
