// Serves the questions in .orca/grill-list.md to agents over MCP, and shows the focused workspace's
// in the panel and the status bar.
import { unwatchFile, watchFile } from 'node:fs'
import type { Server } from 'node:http'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { ListError } from './edit'
import { FILE, parse } from './file'
import { innermost, isLocal } from './folders'
import { byId, countsOf, stateOf } from './list'
import { HOST, mcpServer, PORT } from './mcp'
import type { View } from './protocol'
import { changeList, readList } from './store'
import { runTool, type Files } from './tools'

type Workspace = { path: string; hostId: string | null }
type Read = Omit<View, 'workspace' | 'problem'>

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const unread = (error: string): Read => ({ questions: null, notices: [], error, changedAt: null })

async function readView(path: string): Promise<Read> {
  try {
    const file = await readList(path)
    // No agent has asked anything here.
    if (!file) return { questions: null, notices: [], error: null, changedAt: null }
    const { questions, notices, error } = parse(file.text)
    if (error) return unread(`${FILE} could not be read. ${error}`)
    return { questions, notices, error: null, changedAt: file.changedAt }
  } catch (error) {
    return unread(error instanceof ListError ? error.message : `${FILE} could not be read. ${errorText(error)}`)
  }
}

/** What the palette command and a click on the status bar item answer. */
function summary({ workspace, questions, error, problem }: View): string {
  if (problem) return problem
  if (!workspace) return 'No workspace is focused.'
  if (error) return error
  const known = byId(questions ?? [])
  const now = [...known.values()].filter((question) => stateOf(question, known) === 'open')
  if (now.length === 0) return `No open questions in ${workspace}.`
  const { blocked } = countsOf(questions ?? [])
  return `${workspace}: ${now.map((q) => `${q.id} ${q.title}`).join('; ')}${blocked ? `; and ${blocked} waiting` : ''}`
}

let stop: () => Promise<void> = async () => {}

export function createActivate(deps: { pollMs: number; port: number; retryMs: number }) {
  return function activate(orca: OrcaWorkerApi): void {
    /** Why agents cannot reach the list. */
    let problem: string | null = null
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
      if (!context) return { workspace: null, problem, questions: null, notices: [], error: null, changedAt: null }
      const workspace = await focused(context.workspaceId)
      // Saying "no questions" would be a guess in the first two cases.
      const read = !workspace
        ? unread('Orca did not say which folder this workspace is in, so its questions cannot be shown.')
        : !isLocal(workspace)
          ? unread('Grill List only covers workspaces on this computer.')
          : await readView(follow(workspace.path))
      return { workspace: context.displayName, problem, ...read }
    }

    // Asks for the file's date on a timer. A real watch would need the .orca folder to exist, and on
    // Windows would hold on to it while you delete the workspace.
    let watched: string | null = null
    function follow(workspace: string): string {
      const path = join(workspace, FILE)
      if (path === watched) return workspace
      if (watched) unwatchFile(watched, changed)
      watched = path
      watchFile(path, { interval: deps.pollMs, persistent: false }, changed)
      return workspace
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
        text: problem ? 'Grill List: off' : now.error ? 'Questions: unread' : `${open} open`,
        tone: problem || now.error ? 'warning' : counts.open ? 'accent' : 'neutral',
        tooltip: (problem ?? now.error ?? `Grill List: ${counts.open} to answer, ${counts.blocked} waiting on another answer`).slice(0, 256),
        visible: problem !== null || now.error !== null || open > 0
      })
    }

    function changed(): void {
      orca.panels.post('grill.changed', {})
      draw().catch((error) => orca.log(`Status bar: ${errorText(error)}`))
    }

    const files: Files = {
      async at(folder) {
        const { workspaces, truncated } = await orca.host.call('workspace.list')
        const workspace = innermost(workspaces.filter(isLocal), folder)
        if (!workspace) {
          throw new ListError(
            truncated
              ? `Orca has too many workspaces to list them all, and "${folder}" is in none of those it gave. Keep the list in ${FILE} by hand.`
              : `No Orca workspace on this computer holds "${folder}". Pass the absolute path of your working directory.`
          )
        }
        return workspace.path
      },
      read: async (workspace) => (await readList(workspace))?.text ?? '',
      async change(workspace, change) {
        const result = await changeList(workspace, change)
        changed()
        return result
      }
    }

    let server: Server | null = null
    let retry: NodeJS.Timeout | undefined
    function listen(): void {
      const next = mcpServer((name, args) => runTool(files, name, args))
      server = next
      next.once('error', (error) => {
        // Another program has the port, or this plugin's last worker is still letting go of it.
        if (!problem) {
          problem = `Agents cannot reach Grill List: port ${deps.port} on this computer is not free.`
          orca.log(`${problem} ${errorText(error)}`)
          changed()
        }
        retry = setTimeout(listen, deps.retryMs)
        retry.unref()
      })
      next.listen(deps.port, HOST, () => {
        orca.log(`Agents reach Grill List at http://${HOST}:${deps.port}/mcp`)
        if (!problem) return
        problem = null
        changed()
      })
    }
    listen()

    stop = async () => {
      if (watched) unwatchFile(watched, changed)
      watched = null
      clearTimeout(retry)
      const closing = server
      if (!closing?.listening) return
      await new Promise<void>((resolve) => {
        closing.close(() => resolve())
        // Agents keep their connections open, and close() waits for them.
        closing.closeAllConnections()
      })
    }

    orca.panels.handle('grill.view', view)
    orca.commands.register('grillList.summary', async () => summary(await view()))
    // Orca sends the current workspace as soon as this subscribes, which draws the first time.
    orca.events.on('workspace.changed', changed)
  }
}

export default createActivate({ pollMs: 1_000, port: PORT, retryMs: 5_000 })

export const deactivate = (): Promise<void> => stop()
