// Keeps the lists in the plugin's storage, serves them to agents over MCP, and shows the focused
// workspace's in the panel and the status bar.
import type { Server } from 'node:http'
import type { OrcaWorkerApi } from 'orca/worker'
import { innermost, isLocal } from './folders'
import { byId, cleared, countsOf, drop, emptyList, ListError, reopen, stateOf, type List } from './list'
import { HOST, mcpServer, PORT } from './mcp'
import type { View } from './protocol'
import { keyOf, storeOf } from './store'
import { runTool, type Lists } from './tools'

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What the palette command and a click on the status bar item answer. */
function summary({ workspace, list, error, problem }: View): string {
  if (problem) return problem
  if (!workspace) return 'No workspace is focused.'
  if (error) return error
  const questions = list?.questions ?? []
  const known = byId(questions)
  const now = questions.filter((question) => stateOf(question, known) === 'open')
  if (now.length === 0) return `No open questions in ${workspace}.`
  const { blocked } = countsOf(questions)
  return `${workspace}: ${now.map((q) => `${q.id} ${q.title}`).join('; ')}${blocked ? `; and ${blocked} waiting` : ''}`
}

let stop: () => Promise<void> = async () => {}

export function createActivate(deps: { port: number; retryMs: number; sweepMs: number; now: () => number }) {
  return function activate(orca: OrcaWorkerApi): void {
    /** Why agents cannot reach the list. */
    let problem: string | null = null
    const store = storeOf(orca)

    /** By workspace id, so that a focus change seldom needs Orca's whole workspace list. */
    const places = new Map<string, Pick<View, 'key' | 'error'>>()

    async function placeOf(id = ''): Promise<Pick<View, 'key' | 'error'>> {
      const known = places.get(id)
      if (known) return known
      const { workspaces } = await orca.host.call('workspace.list')
      const focused = workspaces.find((workspace) => workspace.id === id)
      // Saying "no questions" would be a guess in these two cases.
      if (!focused) return { key: null, error: 'Orca did not say which workspace this is, so its questions cannot be shown.' }
      const place = isLocal(focused)
        ? // By folder, as for an agent, so that both always mean the same list.
          { key: keyOf(innermost(workspaces.filter(isLocal), focused.path)!.id), error: null }
        : { key: null, error: 'Grill List only covers workspaces on this computer.' }
      places.set(id, place)
      return place
    }

    async function view(): Promise<View> {
      const context = await orca.host.call('workspace.readContext')
      if (!context) return { workspace: null, key: null, list: null, error: null, problem }
      const { key, error } = await placeOf(context.workspaceId)
      return { workspace: context.displayName, key, list: key ? await store.read(key) : null, error, problem }
    }

    let draws = 0
    async function draw(): Promise<void> {
      const mine = (draws += 1)
      const now = await view()
      // Focus moved or the list changed while this one was read: the newer draw is the right one.
      if (mine !== draws) return
      const counts = countsOf(now.list?.questions ?? [])
      const open = counts.open + counts.blocked
      await orca.host.call('statusBar.update', {
        id: 'open',
        text: problem ? 'Grill List: off' : `${open} open`,
        tone: problem ? 'warning' : counts.open ? 'accent' : 'neutral',
        tooltip: problem ?? `Grill List: ${counts.open} to answer, ${counts.blocked} waiting on another answer`,
        visible: problem !== null || open > 0
      })
    }

    function changed(): void {
      orca.panels.post('grill.changed', {})
      draw().catch((error) => orca.log(`Status bar: ${errorText(error)}`))
    }

    const lists: Lists = {
      async at(folder) {
        const { workspaces, truncated } = await orca.host.call('workspace.list')
        const workspace = innermost(workspaces.filter(isLocal), folder)
        if (workspace) return { key: keyOf(workspace.id), name: workspace.name }
        throw new ListError(
          truncated
            ? `Orca has too many workspaces to list them all, and "${folder}" is in none of those it gave. Tell the user; keep the open questions in your answers.`
            : `No Orca workspace on this computer holds "${folder}". Pass the absolute path of your working directory.`
        )
      },
      read: store.read,
      change: (key, change) => changing(store.change(key, change))
    }
    async function changing<T>(work: Promise<T>): Promise<T> {
      const result = await work
      changed()
      return result
    }

    orca.panels.handle('grill.view', view)
    // By key, not "the focused one": focus may have moved since the panel was drawn.
    orca.panels.handle('grill.change', async ({ key, action, id }) => {
      const edit = (list: List): { list: List } => {
        if (action === 'delete') return { list: cleared(list) }
        return action === 'drop' ? drop(list, [id ?? ''], 'The user dropped it in Orca.', deps.now()) : reopen(list, id ?? '', deps.now())
      }
      await changing(store.change(key, (list) => edit(list ?? emptyList(''))))
      return null
    })
    orca.commands.register('grillList.summary', async () => summary(await view()))
    // Orca sends the current workspace as soon as this subscribes, which draws the first time.
    orca.events.on('workspace.changed', changed)
    orca.events.on('workspace.removed', ({ workspaceListId, workspaceId }) => {
      places.clear()
      return changing(store.remove(keyOf(workspaceListId ?? workspaceId)))
    })

    async function sweep(): Promise<void> {
      const { workspaces, truncated } = await orca.host.call('workspace.list')
      // No workspace at all more likely means that Orca is still starting.
      if (!truncated && workspaces.some(isLocal)) await store.sweep(new Set(workspaces.map(({ id }) => keyOf(id))), deps.now())
    }
    const sweeping = (): void => void sweep().catch((error) => orca.log(`Old lists: ${errorText(error)}`))
    sweeping()
    // Again and again, so that one incomplete answer from Orca is soon put right.
    const sweeper = setInterval(sweeping, deps.sweepMs)
    sweeper.unref()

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
      clearInterval(sweeper)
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

export default createActivate({ port: PORT, retryMs: 5_000, sweepMs: 3_600_000, now: Date.now })

export const deactivate = (): Promise<void> => stop()
