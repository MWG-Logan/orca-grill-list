// The worker on a mock Orca host, reached the way an agent reaches it: over HTTP.
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { afterEach, assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { CONTEXT, FOLDER, kites, WORKSPACE } from './fixtures/kites'
import { keyOf } from './folders'
import { PORT, VERSION } from './mcp'
import { INSTRUCTIONS, TOOLS } from './tools'
import { createActivate, deactivate } from './worker'

// A test that fails must still let go of its port, or the run never ends.
afterEach(() => deactivate())

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })

async function rig(options: { storage?: Record<string, unknown>; results?: Record<string, unknown>; port?: number } = {}) {
  const port = options.port ?? (await freePort())
  const host = mockHost({
    storage: options.storage as never,
    results: {
      'workspace.readContext': CONTEXT,
      'workspace.list': { workspaces: [WORKSPACE, { ...WORKSPACE, id: 'w-far', name: 'far', path: 'C:/far', hostId: 'ssh:far' }], truncated: false },
      'statusBar.update': { ok: true },
      ...options.results
    }
  })
  const worker = await mountWorker({ default: createActivate({ port, retryMs: 20, now: () => 1_000 }), deactivate }, { host })
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(done(), 'timed out')
  }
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
  const status = () => host.callsOf('statusBar.update').at(-1) as Record<string, unknown> | undefined
  return { port, host, worker, until, send, rpc, call, status, listening: () => until(() => worker.logs.some((line) => line.includes('Agents reach'))) }
}

test('the manifest names the port and version the server uses', () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  assert.equal(manifest.contributes.mcpServers[0].url, `http://127.0.0.1:${PORT}/mcp`)
  assert.equal(manifest.version, VERSION)
})

test('an agent connects, and is told how to use the list and when to read it again', async () => {
  const r = await rig()
  await r.listening()
  const { result } = await r.rpc('initialize', { protocolVersion: '2025-06-18' })
  assert.equal(result.protocolVersion, '2025-06-18')
  assert.equal(result.instructions, INSTRUCTIONS)
  assert.match(INSTRUCTIONS, /After a compaction[\s\S]*Before you say the questions are done/)
  // Claude Code cuts a server's instructions at 2 KB.
  assert.ok(INSTRUCTIONS.length < 2_048)
  assert.equal((await r.rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25')
  assert.equal((await r.rpc('server/discover')).error.code, -32601)
  assert.deepEqual((await r.rpc('tools/list')).result.tools.map((t: { name: string }) => t.name), TOOLS.map((t) => t.name))
  assert.equal((await r.rpc('tools/call', { name: 'nope' })).error.code, -32602)
  assert.equal((await r.send('{"jsonrpc":"2.0","method":"notifications/initialized"}')).status, 202)
})

test('refuses web pages, other names for this computer, and what is not a call', async () => {
  const r = await rig()
  await r.listening()
  const ping = '{"jsonrpc":"2.0","id":1,"method":"ping"}'
  assert.equal((await r.send(ping)).status, 200)
  assert.equal((await r.send(ping, { headers: { origin: 'https://kites.example' } })).status, 403)
  assert.equal((await r.send(ping, { headers: { host: `kites.example:${r.port}` } })).status, 403)
  assert.equal((await r.send(ping, { path: '/.well-known/oauth-protected-resource' })).status, 404)
  assert.equal((await r.send('', { method: 'GET' })).status, 405)
  assert.equal((await r.send('{')).status, 400)
  assert.equal((await r.send('[]')).status, 400)
  assert.equal((await r.send('x'.repeat(1024 * 1024 + 1)).catch(() => ({ status: 413 }))).status, 413)
})

test('a grilling: a round, a partial answer, the next round, and the end', async () => {
  const r = await rig()
  await r.listening()
  const added = await r.call('add_questions', { questions: [{ ref: 'a', title: 'Color?', recommended: 'Red' }, { title: 'Size?' }, { title: 'Shade?', parent: 'a' }] })
  assert.match(added.text, /- Q1: Color\?\n- Q2: Size\?\n- Q3: Shade\? \(hangs off Q1\)[\s\S]*3 questions \(2 to ask now, 1 waiting/)
  const answered = await r.call('record_answer', { answers: [{ id: 'Q1', answer: 'Red.' }] })
  assert.match(answered.text, /Recorded: Q1\.[\s\S]*Still open: 2 questions \(2 to ask now\)/)
  assert.match((await r.call('list_frontier')).text, /Q2: Size\?[\s\S]*Q3: Shade\?/)
  await r.call('drop_questions', { ids: ['Q2', 'Q3'], reason: 'One size.' })
  assert.match((await r.call('list_open')).text, /Nothing is open/)
  assert.match((await r.call('export_markdown')).text, /# Questions: wind-alerts[\s\S]*\*\*Answer:\*\* Red\./)
})

test('calls made at the same time all count', async () => {
  const r = await rig()
  await r.listening()
  await Promise.all(Array.from({ length: 12 }, (_, i) => r.call('add_questions', { questions: [{ title: `Question ${i}` }] })))
  assert.match((await r.call('list_open')).text, /Still open: 12 questions/)
})

test('a list outlives the worker and its workspace', async () => {
  const storage = { [keyOf(FOLDER)]: kites() }
  const r = await rig({ storage, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await r.listening()
  assert.match((await r.call('list_open', { folder: `${FOLDER}/src` })).text, /Still open: 5 questions/)
})

test('says what to do about a folder or a call it cannot use, and saves nothing', async () => {
  const r = await rig()
  await r.listening()
  // C:/far is a workspace on another computer.
  for (const folder of ['C:/elsewhere', 'C:/far', undefined]) assert.equal((await r.call('list_open', { folder })).isError, true)
  assert.match((await r.call('list_open', { folder: 'C:/elsewhere' })).text, /No Orca workspace on this computer holds "C:\/elsewhere"/)
  assert.equal((await r.call('add_questions', { questions: 'Color?' })).isError, true)
  assert.equal((await r.call('record_answer', { answers: [{ id: 'Q1', answer: 'x' }] })).isError, true)
  assert.deepEqual(r.host.data().storage, {})
})

test('a list Orca will not store is an error the agent sees, and later calls still work', async () => {
  let full = true
  const r = await rig({
    results: {
      'storage.set': () => {
        if (full) throw hostError('action_failed', 'value exceeds 262144 bytes')
        return { ok: true }
      }
    }
  })
  await r.listening()
  const refused = await r.call('add_questions', { questions: [{ title: 'Color?' }] })
  assert.equal(refused.isError, true)
  assert.match(refused.text, /changed nothing: value exceeds 262144 bytes/)
  full = false
  assert.equal((await r.call('add_questions', { questions: [{ title: 'Color?' }] })).isError, false)
})

test('the panel, status bar and command show the focused workspace', async () => {
  const r = await rig({ storage: { [keyOf(FOLDER)]: kites() } })
  await r.listening()
  const view = await r.worker.request('grill.view')
  assert.equal(view.workspace, 'wind-alerts')
  assert.equal(view.list?.questions.length, 8)
  assert.match(String(await r.worker.command('grillList.summary')), /^wind-alerts: Q4 .*; Q5 .*; Q6 .*; and 2 waiting$/)
  await r.worker.emit('workspace.changed', { context: CONTEXT })
  await r.until(() => r.status()?.text === '5 open')
  assert.deepEqual([r.status()?.visible, r.status()?.tone], [true, 'accent'])
  await r.call('drop_questions', { ids: ['Q4', 'Q5', 'Q6'], include_children: true })
  await r.until(() => r.status()?.visible === false)
  assert.ok(r.worker.posts.some((post) => post.event === 'grill.changed'))
  assert.deepEqual(r.worker.refusals, [])
})

test('does not claim there are no questions where it cannot look', async () => {
  const { workspaceId: _id, ...unnamed } = CONTEXT
  for (const [context, problem] of [[unnamed, /did not say which folder/], [{ ...CONTEXT, workspaceId: 'w-far' }, /only covers workspaces on this computer/]] as const) {
    const r = await rig({ results: { 'workspace.readContext': context } })
    await r.listening()
    assert.match((await r.worker.request('grill.view')).problem ?? '', problem)
    await deactivate()
  }
})

test('says when the port is taken, and recovers when it is free', async () => {
  const port = await freePort()
  const other = createServer()
  await new Promise<void>((resolve) => other.listen(port, '127.0.0.1', resolve))
  const r = await rig({ port })
  await r.until(() => r.status()?.text === 'Grill List: off')
  assert.match((await r.worker.request('grill.view')).problem ?? '', new RegExp(`port ${port}`))
  await new Promise((resolve) => other.close(resolve))
  await r.listening()
  assert.equal((await r.worker.request('grill.view')).problem, null)
})
