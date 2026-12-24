// The worker on a mock Orca host, reading real files in a temporary folder.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { FILE } from './file'
import { CONTEXT, KITES, workspaceAt, workspaceFolder, writeList } from './fixtures/kites'
import { createActivate, deactivate, MAX_BYTES } from './worker'

afterEach(() => deactivate())

async function rig(folder: string, results: Record<string, unknown> = {}) {
  const other = workspaceFolder('## Q1: Sail color?\n- State: open')
  const workspaces = [workspaceAt(folder), { ...workspaceAt(other), id: 'w-sails' }, { ...workspaceAt(folder), id: 'w-far', hostId: 'ssh:far' }]
  const host = mockHost({
    results: { 'workspace.readContext': CONTEXT, 'workspace.list': { workspaces, truncated: false }, 'statusBar.update': { ok: true }, ...results }
  })
  const worker = await mountWorker({ default: createActivate({ pollMs: 20 }), deactivate }, { host })
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(done(), 'timed out')
  }
  const status = () => host.callsOf('statusBar.update').at(-1) as Record<string, unknown> | undefined
  return { host, worker, until, status, view: () => worker.request('grill.view') }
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
  const directory = workspaceFolder()
  writeList(join(directory, FILE), KITES)
  assert.match((await (await rig(directory)).view()).error ?? '', /could not be read/)
})

test('does not claim there are no questions where it cannot look', async () => {
  const { workspaceId: _id, ...unnamed } = CONTEXT
  for (const [context, error] of [[unnamed, /did not say which folder/], [{ ...CONTEXT, workspaceId: 'w-far' }, /only reads workspaces on this computer/]] as const) {
    const r = await rig(workspaceFolder(KITES), { 'workspace.readContext': context })
    assert.match((await r.view()).error ?? '', error)
  }
})
