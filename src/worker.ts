// Reads the focused workspace's question file and tells the panel and the status bar what is open.
// It writes nothing.
import { unwatchFile, watchFile } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { FILE, parse } from './file'
import { byId, countsOf, stateOf } from './list'
import type { View } from './protocol'

/** Far more than any list, and little enough to send to the panel. */
export const MAX_BYTES = 512 * 1024

type Workspace = { path: string; hostId: string | null }
type Read = Omit<View, 'workspace'>

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const unread = (error: string): Read => ({ questions: null, notices: [], error, changedAt: null })

async function readList(path: string): Promise<Read> {
  try {
    const file = await open(path, 'r')
    try {
      const { size, mtimeMs } = await file.stat()
      if (size > MAX_BYTES) return unread(`${FILE} is larger than ${MAX_BYTES / 1024} KiB, so it was not read.`)
      const { questions, notices, error } = parse(await file.readFile('utf8'))
      if (error) return unread(`${FILE} could not be read. ${error}`)
      return { questions, notices, error: null, changedAt: mtimeMs }
    } finally {
      await file.close()
    }
  } catch (error) {
    // No file, or no .orca folder: no agent has asked anything here.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { questions: null, notices: [], error: null, changedAt: null }
    return unread(`${FILE} could not be read. ${errorText(error)}`)
  }
}

/** What the palette command and a click on the status bar item answer. */
function summary({ workspace, questions, error }: View): string {
  if (!workspace) return 'No workspace is focused.'
  if (error) return error
  const known = byId(questions ?? [])
  const now = [...known.values()].filter((question) => stateOf(question, known) === 'open')
  if (now.length === 0) return `No open questions in ${workspace}.`
  const { blocked } = countsOf(questions ?? [])
  return `${workspace}: ${now.map((q) => `${q.id} ${q.title}`).join('; ')}${blocked ? `; and ${blocked} waiting` : ''}`
}

let stop: () => void = () => {}

export function createActivate(deps: { pollMs: number }) {
  return function activate(orca: OrcaWorkerApi): void {
    /** Workspaces by id, so that a focus change seldom needs Orca's whole list. */
    const known = new Map<string, Workspace>()

    async function focused(id: string | undefined): Promise<Workspace | undefined> {
      if (id && !known.has(id)) {
        const { workspaces } = await orca.host.call('workspace.list')
        known.clear()
        for (const workspace of workspaces) known.set(workspace.id, workspace)
      }
      return id ? known.get(id) : undefined
    }

    async function view(): Promise<View> {
      const context = await orca.host.call('workspace.readContext')
      if (!context) return { workspace: null, questions: null, notices: [], error: null, changedAt: null }
      const workspace = await focused(context.workspaceId)
      // Saying "no questions" would be a guess in the first two cases.
      const read = !workspace
        ? unread('Orca did not say which folder this workspace is in, so its questions cannot be shown.')
        : workspace.hostId !== null && workspace.hostId !== 'local'
          ? unread('Grill List only reads workspaces on this computer.')
          : await readList(follow(join(workspace.path, FILE)))
      return { workspace: context.displayName, ...read }
    }

    // Asks for the file's date on a timer. A real watch would need the .orca folder to exist, and on
    // Windows would hold on to it while you delete the workspace.
    let watched: string | null = null
    function follow(path: string): string {
      if (path === watched) return path
      if (watched) unwatchFile(watched, changed)
      watched = path
      watchFile(path, { interval: deps.pollMs, persistent: false }, changed)
      return path
    }

    let draws = 0
    async function draw(): Promise<void> {
      const mine = (draws += 1)
      const now = await view()
      // Focus moved or the file changed while this one was read: the newer draw is the right one.
      if (mine !== draws) return
      const counts = countsOf(now.questions ?? [])
      const open = counts.open + counts.blocked
      await orca.host.call('statusBar.update', {
        id: 'open',
        text: now.error ? 'Questions: unread' : `${open} open`,
        tone: now.error ? 'warning' : counts.open ? 'accent' : 'neutral',
        tooltip: (now.error ?? `Grill List: ${counts.open} to answer, ${counts.blocked} waiting on another answer`).slice(0, 256),
        visible: now.error !== null || open > 0
      })
    }

    function changed(): void {
      orca.panels.post('grill.changed', {})
      draw().catch((error) => orca.log(`Status bar: ${errorText(error)}`))
    }

    stop = () => {
      if (watched) unwatchFile(watched, changed)
      watched = null
    }

    orca.panels.handle('grill.view', view)
    orca.commands.register('grillList.summary', async () => summary(await view()))
    // Orca sends the current workspace as soon as this subscribes, which draws the first time.
    orca.events.on('workspace.changed', changed)
  }
}

export default createActivate({ pollMs: 1_000 })

export const deactivate = (): void => stop()
