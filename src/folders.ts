// Which workspace a folder belongs to. An agent can only say which folder it works in: Orca does
// not tell a plugin's MCP server who is calling.
import { posix } from 'node:path'

/** One spelling for a folder: forward slashes, no slash at the end, and on a Windows drive lower
 *  case, with Git Bash's /c/ read as c:/. */
export function normalize(folder: string, windows = process.platform === 'win32'): string {
  let path = folder.trim()
  if (windows) path = path.replaceAll('\\', '/').replace(/^\/([a-z])(?=\/|$)/i, '$1:')
  path = posix.normalize(path)
  if (path.length > 1) path = path.replace(/\/+$/, '')
  return windows ? path.toLowerCase() : path
}

const holds = (outer: string, inner: string): boolean => inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`)

/** The innermost of `places` that is `folder` or holds it. Orca can have two workspaces on one
 *  folder, and an agent cannot say which it is in, so those two share the first one's list. */
export function innermost<T extends { id: string; path: string }>(places: readonly T[], folder: string): T | undefined {
  const inner = normalize(folder)
  return places
    .filter((place) => place.path && holds(normalize(place.path), inner))
    .sort((a, b) => normalize(b.path).length - normalize(a.path).length || (a.id < b.id ? -1 : 1))[0]
}

/** On this computer: another host's folder can have the same path. */
export const isLocal = ({ hostId }: { hostId: string | null }): boolean => hostId === null || hostId === 'local'
