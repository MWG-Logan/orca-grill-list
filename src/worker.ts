// Keeps the lists in the plugin's storage, serves them to agents over MCP, and tells the panel and
// the status bar what the focused workspace still has open.
import type { Server } from 'node:http'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { innermost, isLocal, keyOf, type Workspace } from './folders'
import { countsOf, frontier, ListError, type List } from './list'
import { HOST, mcpServer, PORT } from './mcp'
import type { View } from './protocol'
import { runTool, type Lists } from './tools'

export type Deps = { port: number; retryMs: number; now: () => number }

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The lists in Orca's storage, one key per workspace folder. */
function storedLists(orca: OrcaWorkerApi, changed: () => void): Lists {
  let last: Promise<unknown> = Promise.resolve()
  const read = async (path: string) => (await orca.storage.get(keyOf(path))) as List | null
  return {
    async at(folder) {
      const { workspaces } = await orca.host.call('workspace.list')
      const workspace = innermost(workspaces.filter(isLocal), folder)
      if (workspace) return { name: workspace.name, path: workspace.path }
      // A workspace that was removed takes its folder off Orca's list, but not what was decided there.
      const keys = (await orca.storage.keys()).filter((key) => key.startsWith('list:'))
      const lists = (await Promise.all(keys.map((key) => orca.storage.get(key)))) as (List | null)[]
      const list = innermost(lists.filter((stored) => stored !== null), folder)
      if (list) return { name: list.workspace, path: list.path }
      throw new ListError(`No Orca workspace on this computer holds "${folder}". Pass the absolute path of your working directory.`)
    },
    read,
    change(path, change) {
      const run = last.then(async () => {
        const result = change(await read(path))
        await orca.storage.set(keyOf(path), result.list as unknown as JsonValue)
        changed()
        return result
      })
      // The next change waits for this one, whether it worked or not.
      last = run.catch(() => undefined)
      return run
    }
  }
}

/** What the palette command and a click on the status bar item answer. */
function summary({ workspace, list, problem }: View): string {
  if (problem) return problem
  if (!workspace) return 'No workspace is focused.'
  const now = list ? frontier(list) : []
  if (!list || now.length === 0) return `No open questions in ${workspace}.`
  const { blocked } = countsOf(list)
  return `${workspace}: ${now.map((q) => `${q.id} ${q.title}`).join('; ')}${blocked ? `; and ${blocked} waiting` : ''}`
}

let stop: () => Promise<void> = async () => {}

export function createActivate(deps: Deps) {
  return function activate(orca: OrcaWorkerApi): void {
    let problem: string | null = null
    /** Folders by workspace id, so that a focus change seldom needs Orca's whole workspace list. */
    const known = new Map<string, Workspace>()

    async function view(): Promise<View> {
      const context = await orca.host.call('workspace.readContext')
      if (!context) return { workspace: null, list: null, problem }
      const id = context.workspaceId ?? ''
      if (!known.has(id)) {
        const { workspaces } = await orca.host.call('workspace.list')
        known.clear()
        for (const workspace of workspaces) known.set(workspace.id, workspace)
      }
      const workspace = known.get(id)
      // An empty list would say there are no questions, which nobody can know in these two cases.
      if (!workspace || !isLocal(workspace)) {
        const unread = workspace ? 'Grill List only covers workspaces on this computer.' : 'Orca did not say which folder this workspace is in, so its questions cannot be shown.'
        return { workspace: context.displayName, list: null, problem: problem ?? unread }
      }
      return { workspace: context.displayName, list: await lists.read(workspace.path), problem }
    }

    let draws = 0
    async function draw(): Promise<void> {
      const mine = (draws += 1)
      const now = await view()
      // Focus moved or the list changed while this one was read: the newer draw is the right one.
      if (mine !== draws) return
      const counts = now.list ? countsOf(now.list) : null
      const open = counts ? counts.open + counts.blocked : 0
      await orca.host.call('statusBar.update', {
        id: 'open',
        text: problem ? 'Grill List: off' : `${open} open`,
        tone: problem ? 'warning' : counts?.open ? 'accent' : 'neutral',
        tooltip: problem ?? `Grill List: ${counts?.open ?? 0} to answer, ${counts?.blocked ?? 0} waiting on another answer`,
        visible: problem !== null || open > 0
      })
    }

    function changed(): void {
      orca.panels.post('grill.changed', {})
      draw().catch((error) => orca.log(`Status bar: ${errorText(error)}`))
    }

    const lists = storedLists(orca, changed)
    orca.panels.handle('grill.view', view)
    orca.commands.register('grillList.summary', async () => summary(await view()))
    orca.events.on('workspace.changed', changed)

    let server: Server | null = null
    let retry: NodeJS.Timeout | undefined
    function listen(): void {
      const next = mcpServer((name, args) => runTool(lists, name, args, deps.now))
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
      clearTimeout(retry)
      const closing = server
      if (!closing?.listening) return
      await new Promise<void>((resolve) => {
        closing.close(() => resolve())
        // Agents keep their connections open, and close() waits for them.
        closing.closeAllConnections()
      })
    }
  }
}

export default createActivate({ port: PORT, retryMs: 5_000, now: Date.now })

export const deactivate = (): Promise<void> => stop()
