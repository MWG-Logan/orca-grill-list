// The worker on a mock Orca host, reached the way an agent reaches it: over HTTP.
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { CONTEXT, FOLDER, KEY, kites, WORKSPACE } from './fixtures/kites'
import { MAX_TEXT, type List } from './list'
import { PORT, VERSION } from './mcp'
import { keyOf } from './store'
import { INSTRUCTIONS, TOOLS } from './tools'
import { createActivate, deactivate } from './worker'

// A test that fails must still let go of its port, or the run never ends.
afterEach(() => deactivate())

/** A worktree of the same repository, inside the first one's folder. */
const NESTED = { ...WORKSPACE, id: 'w-sails', name: 'sails', path: `${FOLDER}/.worktrees/sails` }
const FAR = { ...WORKSPACE, id: 'w-far', name: 'far', path: 'C:/far', hostId: 'ssh:far' }
const DAY = 24 * 3_600_000

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })

async function rig(options: { storage?: Record<string, unknown>; results?: Record<string, unknown>; port?: number; now?: number; sweepMs?: number } = {}) {
  const port = options.port ?? (await freePort())
  const host = mockHost({
    storage: options.storage as never,
    results: {
      'workspace.readContext': CONTEXT,
      'workspace.list': { workspaces: [WORKSPACE, NESTED, FAR], truncated: false },
      'statusBar.update': { ok: true },
      ...options.results
    }
  })
  const worker = await mountWorker({ default: createActivate({ port, retryMs: 20, sweepMs: options.sweepMs ?? DAY, now: () => options.now ?? 1_000 }), deactivate }, { host })
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(done(), 'timed out')
  }
  const status = () => host.callsOf('statusBar.update').at(-1) as Record<string, unknown> | undefined
  const send = (body: string, { method = 'POST', path = '/mcp', headers = {} as Record<string, string> } = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
        let text = ''
        res.on('data', (chunk) => (text += chunk)).on('end', () => resolve({ status: res.statusCode ?? 0, body: text }))
      })
      req.on('error', reject).end(body)
    })
  const rpc = async (method: string, params: unknown = {}) => JSON.parse((await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))).body)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { result } = await rpc('tools/call', { name, arguments: { folder: FOLDER, ...args } })
    return { text: result.content[0].text as string, isError: result.isError === true }
  }
  const listening = () => until(() => worker.logs.some((line) => line.includes('Agents reach')))
  if (options.port === undefined) await listening()
  const stored = () => host.data().storage as unknown as Record<string, List>
  return { stored, port, host, worker, until, status, send, rpc, call, listening, view: () => worker.request('grill.view') }
}

test('the manifest names the port and version the server uses', () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  assert.equal(manifest.contributes.mcpServers[0].url, `http://127.0.0.1:${PORT}/mcp`)
  assert.equal(manifest.version, VERSION)
})

test('an agent connects, and is told how to use the list and when to read it again', async () => {
  const r = await rig()
  const { result } = await r.rpc('initialize', { protocolVersion: '2025-06-18' })
  assert.deepEqual([result.protocolVersion, result.instructions], ['2025-06-18', INSTRUCTIONS])
  assert.match(INSTRUCTIONS, /After a compaction[\s\S]*Before you say the questions are done/)
  // Claude Code cuts a server's instructions at 2 KB.
  assert.ok(Buffer.byteLength(INSTRUCTIONS) < 2_048)
  assert.equal((await r.rpc('server/discover')).error.code, -32601)
  assert.deepEqual((await r.rpc('tools/list')).result.tools.map((t: { name: string }) => t.name), TOOLS.map((t) => t.name))
  assert.equal((await r.rpc('tools/call', { name: 'nope' })).error.code, -32602)
  assert.equal((await r.send('{"jsonrpc":"2.0","method":"notifications/initialized"}')).status, 202)
})

test('refuses web pages, other names for this computer, and what is not a call', async () => {
  const r = await rig()
  const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}'
  assert.equal((await r.send(ping)).status, 200)
  assert.equal((await r.send(ping, { headers: { origin: 'https://kites.example' } })).status, 403)
  assert.equal((await r.send(ping, { headers: { host: `kites.example:${r.port}` } })).status, 403)
  assert.equal((await r.send(ping, { path: '/.well-known/oauth-protected-resource' })).status, 404)
  assert.equal((await r.send('', { method: 'GET' })).status, 405)
  assert.equal((await r.send('{')).status, 400)
  assert.equal((await r.send('x'.repeat(1024 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413)
})

test('a grilling: a round, a partial answer, a drop, and the end', async () => {
  const r = await rig()
  assert.match((await r.call('list_open')).text, /The list is empty/)
  const added = await r.call('add_questions', { questions: [{ ref: 'a', title: 'Color?', recommended: 'Red' }, { title: 'Size?' }, { title: 'Shade?', after: ['a'] }] })
  assert.match(added.text, /- Q1: Color\?\n- Q2: Size\?\n- Q3: Shade\? \(after Q1\)[\s\S]*3 questions \(2 to ask now, 1 waiting/)
  const answered = await r.call('record_answer', { answers: [{ id: 'Q1', answer: 'Red.' }] })
  assert.match(answered.text, /Recorded: Q1\.\n\nTo ask now:\n- Q2: Size\?\n- Q3: Shade\?[\s\S]*Still open: 2 questions \(2 to ask now\)[\s\S]*not done/)
  assert.match((await r.call('add_questions', { questions: [{ title: 'Price?' }] })).text, /Open from before[\s\S]*Q2: Size\?/)
  await r.call('drop_questions', { ids: ['Q2', 'Q3', 'Q4'], reason: 'One size.' })
  assert.match((await r.call('list_open', { folder: `${FOLDER}/src` })).text, /Q1: Color\? Answer: Red\.[\s\S]*Dropped: One size\.[\s\S]*Nothing is open/)
  assert.deepEqual(Object.keys(r.stored()), [KEY])
})

test('a long answer is cut short in the list, and whole when asked for', async () => {
  const r = await rig({ storage: { [KEY]: kites() } })
  const answer = 'long '.repeat(200).trim()
  await r.call('record_answer', { answers: [{ id: 'Q4', answer }] })
  assert.match((await r.call('list_open')).text, /cut short: call list_open with its id/)
  const { text } = await r.call('list_open', { ids: ['Q4'] })
  assert.ok(text.includes(answer) && !text.includes('Q5:'))
})

test('tells the agent what is wrong with a call, and changes nothing', async () => {
  const r = await rig()
  const bad: [string, Record<string, unknown>, RegExp][] = [
    ['add_questions', { questions: 'Color?' }, /questions must be a list/],
    ['add_questions', { questions: [{ title: 'A' }, { title: 'B', parent: 'Q1' }] }, /has no "parent"\. It takes: title, body, recommended, after, ref/],
    ['add_questions', { questions: [{ title: 'A' }, { title: 'B', after: ['Q9'] }] }, /comes after Q9/],
    ['add_questions', { questions: [{ title: 'A', body: 'x'.repeat(MAX_TEXT + 1) }] }, /the most is 8000/],
    ['record_answer', { answers: [{ id: 'Q1', answer: 'x' }] }, /no question Q1/],
    ['drop_questions', { ids: ['Q1'] }, /reason must be text/],
    ['list_open', { folder: undefined }, /folder must be text/],
    ['list_open', { folder: 'C:/elsewhere' }, /No Orca workspace on this computer holds "C:\/elsewhere"/],
    // A workspace on another computer.
    ['list_open', { folder: 'C:/far' }, /No Orca workspace on this computer/]
  ]
  for (const [tool, args, message] of bad) {
    const { text, isError } = await r.call(tool, args)
    assert.equal(isError, true, tool)
    assert.match(text, message)
  }
  assert.deepEqual(r.stored(), {})
})

test('a full list says so, and keeps what it has', async () => {
  const r = await rig()
  const questions = Array.from({ length: 30 }, (_, i) => ({ title: `Question ${i}`, body: 'x'.repeat(MAX_TEXT) }))
  assert.equal((await r.call('add_questions', { questions })).isError, false)
  const refused = await r.call('add_questions', { questions: questions.map((q) => ({ ...q, title: `${q.title}, again` })) })
  assert.match(refused.text, /list is full, so nothing was changed\. Ask the user/)
  assert.equal(r.stored()[KEY].questions.length, 30)
})

test('calls made at the same time all count', async () => {
  const r = await rig()
  await Promise.all(Array.from({ length: 12 }, (_, i) => r.call('add_questions', { questions: [{ title: `Question ${i}` }] })))
  assert.match((await r.call('list_open')).text, /Still open: 12 questions/)
})

test('a worktree and the checkout around it keep separate lists', async () => {
  const r = await rig({ storage: { [KEY]: kites() } })
  assert.match((await r.call('list_open', { folder: `${NESTED.path}/src` })).text, /The list is empty/)
  await r.call('add_questions', { folder: NESTED.path, questions: [{ title: 'Sail color?' }] })
  assert.match((await r.call('list_open')).text, /Still open: 5 questions/)
  r.host.respond('workspace.readContext', { ...CONTEXT, workspaceId: NESTED.id, displayName: 'sails' })
  assert.deepEqual((await r.view()).list?.questions.map((q) => q.title), ['Sail color?'])
})

test('a list goes with its workspace, and not with another', async () => {
  const r = await rig({ storage: { [KEY]: kites(), [keyOf(NESTED.id)]: kites() } })
  await r.worker.emit('workspace.removed', { workspaceId: 'raw', workspaceListId: NESTED.id, kind: 'worktree', path: NESTED.path })
  await r.until(() => Object.keys(r.stored()).length === 1)
  assert.deepEqual(Object.keys(r.stored()), [KEY])
})

test('a list whose workspace Orca no longer has stays 30 days, and one that comes back stays', async () => {
  const gone = keyOf('w-gone')
  const storage = { [KEY]: { ...kites(), missingSince: DAY }, [gone]: kites() }
  let r = await rig({ storage, now: 2 * DAY })
  await r.until(() => r.stored()[gone].missingSince === 2 * DAY && r.stored()[KEY].missingSince === undefined)
  await deactivate()
  r = await rig({ storage: r.stored(), now: 31 * DAY })
  await r.call('list_open')
  assert.ok(gone in r.stored())
  await deactivate()
  // Orca could not list them all, so a missing one says nothing.
  r = await rig({ storage: r.stored(), now: 40 * DAY, results: { 'workspace.list': { workspaces: [], truncated: true } } })
  assert.match((await r.call('list_open')).text, /too many workspaces to list them all/)
  assert.ok(gone in r.stored())
  await deactivate()
  r = await rig({ storage: r.stored(), now: 40 * DAY })
  await r.until(() => !(gone in r.stored()))
  assert.ok(KEY in r.stored())
})

test('the panel, status bar and command show the focused workspace, and follow the agent', async () => {
  const r = await rig({ storage: { [KEY]: kites() } })
  const view = await r.view()
  assert.deepEqual([view.workspace, view.key, view.list?.questions.length, view.error, view.problem], ['wind-alerts', KEY, 8, null, null])
  assert.match(String(await r.worker.command('grillList.summary')), /^wind-alerts: Q4 .*; Q5 .*; Q6 .*; and 2 waiting$/)
  await r.worker.emit('workspace.changed', { context: CONTEXT })
  await r.until(() => r.status()?.text === '5 open')
  assert.deepEqual([r.status()?.visible, r.status()?.tone], [true, 'accent'])
  await r.call('drop_questions', { ids: ['Q4', 'Q5', 'Q6', 'Q7', 'Q8'], reason: 'Closed.' })
  await r.until(() => r.status()?.visible === false)
  assert.ok(r.worker.posts.some((post) => post.event === 'grill.changed'))
  assert.deepEqual(r.worker.refusals, [])
})

test('you drop a question, have one asked again, or delete the list, and the agent sees it', async () => {
  const r = await rig({ storage: { [KEY]: kites() } })
  const change = (action: 'drop' | 'reopen' | 'delete', id?: string) => r.worker.request('grill.change', { key: KEY, action, id })
  await change('drop', 'Q5')
  await change('reopen', 'Q2')
  const { text } = await r.call('list_open')
  assert.match(text, /### Q2[\s\S]*opened this again in Orca, so ask it again\. It was answered before: "Email first\./)
  assert.match(text, /Q5: .* Dropped: The user dropped it in Orca\./)
  await change('delete')
  assert.match((await r.call('list_open')).text, /The list is empty/)
  assert.match((await r.call('add_questions', { questions: [{ title: 'New?' }] })).text, /- Q9: New\?/)
})

test('does not claim there are no questions where it cannot look', async () => {
  const { workspaceId: _id, ...unnamed } = CONTEXT
  for (const [context, error] of [[unnamed, /did not say which workspace/], [{ ...CONTEXT, workspaceId: 'w-far' }, /only covers workspaces on this computer/]] as const) {
    const r = await rig({ results: { 'workspace.readContext': context } })
    assert.match((await r.view()).error ?? '', error)
    await deactivate()
  }
})

test('says when the port is taken, and recovers when it is free', async () => {
  const port = await freePort()
  const other = createServer()
  await new Promise<void>((resolve) => other.listen(port, '127.0.0.1', resolve))
  const r = await rig({ port, storage: { [KEY]: kites() } })
  await r.until(() => r.status()?.text === 'Grill List: off')
  const view = await r.view()
  assert.match(view.problem ?? '', new RegExp(`port ${port}`))
  assert.equal(view.list?.questions.length, 8)
  await new Promise((resolve) => other.close(resolve))
  await r.listening()
  assert.equal((await r.view()).problem, null)
})

test('a workspace that Orca missed once does not lose its list', async () => {
  const missed = { 'workspace.list': { workspaces: [NESTED], truncated: false } }
  let r = await rig({ storage: { [KEY]: kites() }, results: missed, sweepMs: 20 })
  await r.until(() => r.stored()[KEY].missingSince !== undefined)
  r.host.respond('workspace.list', { workspaces: [WORKSPACE, NESTED], truncated: false })
  await r.until(() => r.stored()[KEY].missingSince === undefined)
  await deactivate()
  // Used since, so no longer missing, without waiting for the next look.
  r = await rig({ storage: { [KEY]: kites(), [keyOf(NESTED.id)]: { ...kites(), missingSince: 1 } }, results: { 'workspace.list': { workspaces: [FAR], truncated: false } }, now: 40 * DAY })
  assert.equal((await r.call('list_open')).isError, true)
  assert.equal(Object.keys(r.stored()).length, 2)
  await r.worker.request('grill.change', { key: keyOf(NESTED.id), action: 'drop', id: 'Q4' })
  assert.equal(r.stored()[keyOf(NESTED.id)].missingSince, undefined)
})
