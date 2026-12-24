// The lists in the plugin's own storage, one key per workspace. Nothing is written in a workspace.
import { createHash } from 'node:crypto'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { ListError, type List } from './list'

/** The most Orca keeps under one key. */
const MAX_BYTES = 256 * 1024
/** How long a list outlives a workspace that Orca no longer lists. */
const KEEP_MS = 30 * 24 * 3_600_000

/** From Orca's id for the workspace, not its folder: a worktree and its parent checkout differ, a
 *  moved folder keeps its list, and a new workspace in an old one's place starts empty. A hash,
 *  because a key holds 256 characters. */
export const keyOf = (workspaceId: string): string => `list:${createHash('sha256').update(workspaceId).digest('hex').slice(0, 32)}`

export type Store = ReturnType<typeof storeOf>

export function storeOf({ storage }: Pick<OrcaWorkerApi, 'storage'>) {
  let last: Promise<unknown> = Promise.resolve()
  /** One change at a time, so that calls made together all count. */
  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const run = last.then(work)
    last = run.catch(() => undefined)
    return run
  }
  const read = async (key: string): Promise<List | null> => (await storage.get(key)) as List | null
  const write = async (key: string, list: List): Promise<void> => {
    if (Buffer.byteLength(JSON.stringify(list)) > MAX_BYTES) {
      throw new ListError('The list is full, so nothing was changed. Ask the user to export it and then delete it in the Grill List panel.')
    }
    await storage.set(key, list as unknown as JsonValue)
  }
  return {
    read,
    /** Saves the list that `change` returns. A list in use is not missing, whatever a sweep thought. */
    change: <T extends { list: List }>(key: string, change: (stored: List | null) => T): Promise<T> =>
      queued(async () => {
        const result = change(await read(key))
        const { missingSince: _missing, ...list } = result.list
        await write(key, list)
        return result
      }),
    remove: (key: string): Promise<void> => queued(() => storage.delete(key)),
    /** Deletes the lists of workspaces that are long gone. Orca does not announce every removal, and
     *  may miss a workspace for a while, so the first time one is missing only the date is kept. */
    sweep: (listed: ReadonlySet<string>, now: number): Promise<void> =>
      queued(async () => {
        for (const key of (await storage.keys()).filter((name) => name.startsWith('list:'))) {
          const list = await read(key)
          if (!list) continue
          const { missingSince, ...rest } = list
          if (listed.has(key)) {
            if (missingSince !== undefined) await write(key, rest)
          } else if (missingSince === undefined) await write(key, { ...rest, missingSince: now })
          else if (now - missingSince > KEEP_MS) await storage.delete(key)
        }
      })
  }
}
