// Which workspace a folder belongs to. An agent can only say which folder it works in: Orca does
// not tell a plugin's MCP server who is calling.
import { createHash } from 'node:crypto'
import { posix } from 'node:path'

export type Workspace = { id: string; name: string; path: string; hostId: string | null }

/** One spelling for a folder: forward slashes, no slash at the end, and on a Windows drive lower
 *  case, with Git Bash's /c/ read as c:/. */
export function normalize(folder: string, windows = process.platform === 'win32'): string {
  let path = folder.trim()
  if (windows) path = path.replaceAll('\\', '/').replace(/^\/([a-z])(?=\/|$)/i, '$1:')
  path = posix.normalize(path)
  if (path.length > 1) path = path.replace(/\/+$/, '')
  return windows ? path.toLowerCase() : path
}

/** The part of the storage key that names a folder. A hash, because a key holds 256 characters. */
export const keyOf = (folder: string): string => `list:${createHash('sha256').update(normalize(folder)).digest('hex').slice(0, 32)}`

const holds = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`)

/** The innermost of `places` that is `folder` or holds it. */
export function innermost<T extends { path: string }>(places: readonly T[], folder: string): T | undefined {
  const inner = normalize(folder)
  return places
    .filter((place) => place.path && holds(normalize(place.path), inner))
    .sort((a, b) => normalize(b.path).length - normalize(a.path).length)[0]
}

/** On this computer: another host's folder can have the same path. */
export const isLocal = (workspace: Workspace): boolean => workspace.hostId === null || workspace.hostId === 'local'
