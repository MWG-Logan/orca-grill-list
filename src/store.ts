// Reads and writes the one file, .orca/grill-list.md in a workspace's folder.
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ListError } from './edit'
import { FILE } from './file'

/** Far more than any list, and little enough to send to the panel. */
export const MAX_BYTES = 512 * 1024

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code
const missing = (error: unknown): null => {
  if (codeOf(error) === 'ENOENT') return null
  throw error
}

/** The file's text and date, or null when there is none. A cloned repository could hold a link in
 *  its place, which would lead this to a file elsewhere, so a link is refused. */
export async function readList(workspace: string): Promise<{ text: string; changedAt: number } | null> {
  const path = join(workspace, FILE)
  for (const part of [join(workspace, '.orca'), path]) {
    if ((await lstat(part).catch(missing))?.isSymbolicLink()) throw new ListError(`${part} is a link, so Grill List does not use it.`)
  }
  const info = await stat(path).catch(missing)
  if (!info) return null
  if (info.size > MAX_BYTES) throw new ListError(`${FILE} is larger than ${MAX_BYTES / 1024} KiB, so it was not read.`)
  const bytes = await readFile(path)
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), changedAt: info.mtimeMs }
  } catch {
    throw new ListError(`${FILE} is not UTF-8 text, so it was not read. Save it as UTF-8.`)
  }
}

/** Git should not pick up working notes. Only with a new list, so deleting this file sticks. */
const ignore = (workspace: string): Promise<void> =>
  writeFile(join(workspace, '.orca', '.gitignore'), '.gitignore\ngrill-list.md\n', { flag: 'wx' }).catch((error) => {
    if (codeOf(error) !== 'EEXIST') throw error
  })

let last: Promise<unknown> = Promise.resolve()

/** One change at a time, so that calls made together all count. The file is replaced whole, so
 *  nobody reads half of it. */
export function changeList<T extends { text: string }>(workspace: string, change: (text: string) => T): Promise<T> {
  const run = last.then(async () => {
    const path = join(workspace, FILE)
    const next = `${path}.new`
    for (let tries = 0; tries < 5; tries += 1) {
      const before = await readList(workspace)
      const result = change(before?.text ?? '')
      if (result.text === (before?.text ?? '')) return result
      if (Buffer.byteLength(result.text) > MAX_BYTES) throw new ListError(`The list would be larger than ${MAX_BYTES / 1024} KiB, so nothing was changed.`)
      // Not recursive: a workspace that was deleted must not come back as an empty folder.
      await mkdir(join(workspace, '.orca')).catch((error) => {
        if (codeOf(error) !== 'EEXIST') throw error
      })
      if (!before) await ignore(workspace)
      await rm(next, { force: true })
      try {
        await writeFile(next, result.text, { flag: 'wx' })
        // Somebody saved the file meanwhile: start again from what they wrote.
        if ((await readList(workspace))?.text !== before?.text) continue
        await rename(next, path)
        return result
      } finally {
        await rm(next, { force: true })
      }
    }
    throw new ListError(`${FILE} keeps changing, so nothing was changed. Try again.`)
  })
  // The next change waits for this one, whether it worked or not.
  last = run.catch(() => undefined)
  return run
}
