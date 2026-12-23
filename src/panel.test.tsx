import { assert, mockHost, mount, test } from 'orca/testing'
import { kites } from './fixtures/kites'
import { answer } from './list'
import * as panel from './panel'
import type { View } from './protocol'

const showing = async (first: View) => {
  let view = first
  const host = mockHost({ requests: { 'grill.view': () => view }, results: { 'files.saveAs': { status: 'saved' } } })
  const drawn = await mount(panel, { host })
  return {
    host,
    drawn,
    async now(next: View) {
      view = next
      await drawn.post('grill.changed', {})
    }
  }
}
const kitesView = (): View => ({ workspace: 'wind-alerts', list: kites(), problem: null })

test('shows the counts, the tree, and the first question to answer', async () => {
  const { drawn } = await showing(kitesView())
  for (const text of ['3 to answer', '2 waiting', '3 settled']) assert.ok(drawn.find({ text }), text)
  assert.deepEqual([...drawn.expandedOf({ label: 'Questions' })].sort().slice(0, 2), ['Q1', 'Q2'])
  assert.equal(drawn.valueOf({ label: 'Questions' }) as unknown as string, 'Q4')
  assert.match(JSON.stringify(drawn.tree()), /Gusts of 45 km\/h/)
  assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
  await drawn.unmount()
})

test('picking a settled question shows its answer', async () => {
  const { drawn } = await showing(kitesView())
  await drawn.selectItem({ label: 'Questions' }, 'Q2')
  assert.match(JSON.stringify(drawn.tree()), /Your answer.*Look at text messages after the summer/)
  await drawn.unmount()
})

test('follows an answer the agent records, and another workspace', async () => {
  const { drawn, now } = await showing(kitesView())
  await now({ ...kitesView(), list: answer(kites(), [{ id: 'Q4', answer: 'Yes' }], false, 1).list })
  assert.ok(drawn.find({ text: '1 waiting' }))
  await now({ workspace: 'sails', list: null, problem: null })
  assert.match(JSON.stringify(drawn.tree()), /No agent has questions for you in sails/)
  await drawn.unmount()
})

test('exports the whole list as Markdown', async () => {
  const { drawn, host } = await showing(kitesView())
  await drawn.press({ text: 'Export' })
  const [saved] = host.callsOf('files.saveAs') as { suggestedName: string; data: string }[]
  assert.equal(saved.suggestedName, 'questions-wind-alerts.md')
  assert.match(saved.data, /Q8: /)
  await drawn.unmount()
})

test('says when agents cannot reach it', async () => {
  const { drawn } = await showing({ workspace: 'sails', list: null, problem: 'Port 1 is not free.' })
  assert.match(JSON.stringify(drawn.tree()), /Port 1 is not free/)
  await drawn.unmount()
})
