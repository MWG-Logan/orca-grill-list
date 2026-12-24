// The worker on a mock Orca host, with real files in a temporary folder, reached the way an agent
// reaches it: over HTTP.
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { FILE } from './file'
import { CONTEXT, KITES, workspaceAt, workspaceFolder, writeList } from './fixtures/kites'
import { PORT, VERSION } from './mcp'
import { MAX_BYTES } from './store'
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

async function rig(folder: string, results: Record<string, unknown> = {}, given?: number) {
  const port = given ?? (await freePort())
  const other = workspaceFolder('## Q1: Sail color?\n- State: open')
  const workspaces = [workspaceAt(folder), { ...workspaceAt(other), id: 'w-sails' }, { ...workspaceAt(folder), id: 'w-far', hostId: 'ssh:far' }]
  const host = mockHost({
    results: { 'workspace.readContext': CONTEXT, 'workspace.list': { workspaces, truncated: false }, 'statusBar.update': { ok: true }, ...results }
  })
  const worker = await mountWorker({ default: createActivate({ pollMs: 20, port, retryMs: 20 }), deactivate }, { host })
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
    const { result } = await rpc('tools/call', { name, arguments: { folder, ...args } })
    return { text: result.content[0].text as string, isError: result.isError === true }
  }
  const listening = () => until(() => worker.logs.some((line) => line.includes('Agents reach')))
  if (given === undefined) await listening()
  return { port, host, worker, until, status, send, rpc, call, listening, view: () => worker.request('grill.view') }
}

test('shows the focused workspace in the panel, the status bar and the command', async () => {
  const r = await rig(workspaceFolder(KITES))
  const view = await r.view()
  assert.deepEqual([view.workspace, view.questions?.length, view.notices, view.error], ['wind-alerts', 8, [], null])
  assert.ok(Math.abs(Date.now() - (view.changedAt ?? 0)) < 60_000)
  assert.match(String(await r.worker.command('grillList.summary')), /^wind-alerts: Q4 .*; Q5 .*; Q6 .*; and 2 waiting$/)
  await r.worker.emit('workspace.changed', { context: CONTEXT })
  await r.until(() => r.status()?.text === '5 open')
  assert.deepEqual([r.status()?.visible, r.status()?.tone], [true, 'accent'])
  assert.deepEqual(r.worker.refusals, [])
})

test('follows the file as an agent creates, changes and deletes it', async () => {
  const folder = workspaceFolder()
  const r = await rig(folder)
  await r.worker.emit('workspace.changed', { context: CONTEXT })
  await r.until(() => r.status()?.visible === false)
  assert.deepEqual([(await r.view()).questions, (await r.view()).error], [null, null])
  writeList(folder, '## Q1: Color?\n- State: open')
  await r.until(() => r.status()?.text === '1 open')
  writeList(folder, '## Q1: Color?\n- State: answered\n- Answer: Red')
  await r.until(() => r.status()?.visible === false)
  writeList(folder, KITES)
  await r.until(() => r.status()?.text === '5 open')
  rmSync(join(folder, FILE))
  await r.until(() => r.status()?.visible === false)
  assert.ok(r.worker.posts.length >= 4)
})

test('watches the workspace you move to, and no longer the one you left', async () => {
  const folder = workspaceFolder(KITES)
  const r = await rig(folder)
  await r.view()
  r.host.respond('workspace.readContext', { ...CONTEXT, workspaceId: 'w-sails', displayName: 'sails' })
  await r.worker.emit('workspace.changed', { context: { ...CONTEXT, workspaceId: 'w-sails' } })
  await r.until(() => r.status()?.text === '1 open')
  await new Promise((resolve) => setTimeout(resolve, 60))
  const posts = r.worker.posts.length
  writeList(folder, '')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(r.worker.posts.length, posts)
})

test('never passes off a file it could not read as an empty list', async () => {
  const folder = workspaceFolder('Which color? Which size?')
  const r = await rig(folder)
  assert.match((await r.view()).error ?? '', /grill-list\.md could not be read\. It has text but no question/)
  await r.worker.emit('workspace.changed', { context: CONTEXT })
  await r.until(() => r.status()?.text === 'Questions: unread')
  assert.equal(r.status()?.visible, true)
  writeList(folder, 'x'.repeat(MAX_BYTES + 1))
  assert.match((await r.view()).error ?? '', /larger than 512 KiB/)
  await deactivate()
  const directory = workspaceFolder()
  writeList(join(directory, FILE), KITES)
  assert.match((await (await rig(directory)).view()).error ?? '', /could not be read/)
})

test('does not claim there are no questions where it cannot look', async () => {
  const { workspaceId: _id, ...unnamed } = CONTEXT
  for (const [context, error] of [[unnamed, /did not say which folder/], [{ ...CONTEXT, workspaceId: 'w-far' }, /only covers workspaces on this computer/]] as const) {
    const r = await rig(workspaceFolder(KITES), { 'workspace.readContext': context })
    assert.match((await r.view()).error ?? '', error)
    await deactivate()
  }
})

const listed = (folder: string): string => readFileSync(join(folder, FILE), 'utf8')

test('the manifest names the port and version the server uses', () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  assert.equal(manifest.contributes.mcpServers[0].url, `http://127.0.0.1:${PORT}/mcp`)
  assert.equal(manifest.version, VERSION)
})

test('an agent connects, and is told how to use the list and when to read it again', async () => {
  const r = await rig(workspaceFolder())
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
  const r = await rig(workspaceFolder())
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
  const folder = workspaceFolder()
  const r = await rig(folder)
  assert.match((await r.call('list_open')).text, /The list is empty/)
  assert.equal(existsSync(join(folder, '.orca')), false)
  const added = await r.call('add_questions', { questions: [{ ref: 'a', title: 'Color?', recommended: 'Red' }, { title: 'Size?' }, { title: 'Shade?', after: ['a'] }] })
  assert.match(added.text, /- Q1: Color\?\n- Q2: Size\?\n- Q3: Shade\? \(after Q1\)[\s\S]*3 questions \(2 to ask now, 1 waiting/)
  assert.equal(readFileSync(join(folder, '.orca', '.gitignore'), 'utf8'), '.gitignore\ngrill-list.md\n')
  const answered = await r.call('record_answer', { answers: [{ id: 'Q1', answer: 'Red.' }] })
  assert.match(answered.text, /Recorded: Q1\.\n\nTo ask now:\n- Q2: Size\?\n- Q3: Shade\?[\s\S]*Still open: 2 questions \(2 to ask now\)[\s\S]*not done/)
  const again = await r.call('add_questions', { questions: [{ title: 'Price?' }] })
  assert.match(again.text, /Open from before[\s\S]*Q2: Size\?/)
  await r.call('drop_questions', { ids: ['Q2', 'Q3', 'Q4'], reason: 'One size.' })
  assert.match((await r.call('list_open', { folder: join(folder, 'src') })).text, /Q1: Color\? Answer: Red\.[\s\S]*Dropped: One size\.[\s\S]*Nothing is open/)
  await r.until(() => r.worker.posts.length > 0)
})

test('tells the agent what is wrong with a file somebody edited', async () => {
  const folder = workspaceFolder('## Q1: Color?\n- State: maybe\n\n## What about size?\n')
  const r = await rig(folder)
  assert.match((await r.call('list_open')).text, /is wrong\. Correct the file[\s\S]*"What about size\?" has no number[\s\S]*state "maybe"/)
  writeList(folder, 'Which color?')
  assert.match((await r.call('list_open')).text, /could not be read\. It has text but no question[\s\S]*There may be questions/)
})

test('calls made at the same time all count', async () => {
  const r = await rig(workspaceFolder())
  await Promise.all(Array.from({ length: 12 }, (_, i) => r.call('add_questions', { questions: [{ title: `Question ${i}` }] })))
  assert.match((await r.call('list_open')).text, /Still open: 12 questions/)
})

test('refuses folders outside a workspace here, and calls it cannot use, and changes nothing', async () => {
  const folder = workspaceFolder()
  const r = await rig(folder)
  const elsewhere = workspaceFolder()
  assert.match((await r.call('add_questions', { folder: elsewhere, questions: [{ title: 'Color?' }] })).text, /No Orca workspace on this computer holds/)
  assert.equal((await r.call('list_open', { folder: undefined })).isError, true)
  assert.equal((await r.call('add_questions', { questions: 'Color?' })).isError, true)
  assert.equal((await r.call('record_answer', { answers: [{ id: 'Q1', answer: 'x' }] })).isError, true)
  assert.deepEqual([existsSync(join(elsewhere, '.orca')), existsSync(join(folder, '.orca'))], [false, false])
  // A workspace that was deleted does not come back as an empty folder.
  rmSync(folder, { recursive: true })
  assert.equal((await r.call('add_questions', { questions: [{ title: 'Color?' }] })).isError, true)
  assert.equal(existsSync(folder), false)
})

test('does not follow a link out of the workspace, or rewrite text it cannot read', async () => {
  const [folder, target] = [workspaceFolder(), workspaceFolder(KITES)]
  symlinkSync(join(target, '.orca'), join(folder, '.orca'), 'junction')
  const r = await rig(folder)
  assert.match((await r.call('record_answer', { answers: [{ id: 'Q4', answer: 'x' }] })).text, /is a link/)
  assert.match((await r.view()).error ?? '', /is a link/)
  assert.equal(listed(target), KITES)
  rmSync(join(folder, '.orca'), { recursive: true })
  writeList(folder, Buffer.from([0x23, 0x23, 0x20, 0x51, 0x31, 0x3a, 0x20, 0xe9]) as never)
  assert.match((await r.call('add_questions', { questions: [{ title: 'Color?' }] })).text, /not UTF-8/)
})

test('says when the port is taken, and recovers when it is free', async () => {
  const port = await freePort()
  const other = createServer()
  await new Promise<void>((resolve) => other.listen(port, '127.0.0.1', resolve))
  const r = await rig(workspaceFolder(KITES), {}, port)
  await r.until(() => r.status()?.text === 'Grill List: off')
  const view = await r.view()
  assert.match(view.problem ?? '', new RegExp(`port ${port}`))
  assert.equal(view.questions?.length, 8)
  await new Promise((resolve) => other.close(resolve))
  await r.listening()
  assert.equal((await r.view()).problem, null)
})

test('does not deny a workspace when Orca could not list them all', async () => {
  const r = await rig(workspaceFolder(), { 'workspace.list': { workspaces: [], truncated: true } })
  assert.match((await r.call('list_open')).text, /too many workspaces to list them all[\s\S]*by hand/)
})
