import { assert, mockHost, mount, test } from 'orca/testing'
import { KEY, kites, kitesView } from './fixtures/kites'
import { answer } from './list'
import * as panel from './panel'
import type { View } from './protocol'

const showing = async (first: View) => {
  let view = first
  const host = mockHost({ requests: { 'grill.view': () => view, 'grill.change': () => null }, results: { 'files.saveAs': { status: 'saved' } } })
  const drawn = await mount(panel, { host })
  return {
    host,
    drawn,
    text: () => JSON.stringify(drawn.tree()),
    changes: () => host.callsOf('plugin.request').filter((call) => JSON.stringify(call).includes('grill.change')).map((call) => JSON.stringify(call)),
    async now(next: View) {
      view = next
      await drawn.post('grill.changed', {})
    }
  }
}
const nothing: View = { workspace: 'sails', key: 'list:sails', list: null, error: null, problem: null }

test('shows the counts, the tree, and the first question to answer', async () => {
  const { drawn, text } = await showing(kitesView())
  for (const count of ['3 to answer', '2 waiting', '3 settled']) assert.ok(drawn.find({ text: count }), count)
  assert.equal(drawn.valueOf({ label: 'Questions' }) as unknown as string, 'Q4')
  assert.match(text(), /Gusts of 45 km\/h/)
  assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
  await drawn.unmount()
})

test('picking a question shows its answer, the one before it, or what it waits for', async () => {
  const list = answer(kites(), [{ id: 'Q2', answer: 'By post.' }], true, 1).list
  const { drawn, text } = await showing({ ...kitesView(), list })
  await drawn.selectItem({ label: 'Questions' }, 'Q2')
  assert.match(text(), /Your answer.*By post.*Answered before.*Look at text messages after the summer/)
  await drawn.selectItem({ label: 'Questions' }, 'Q8')
  assert.match(text(), /Q4, Q5/)
  await drawn.unmount()
})

test('follows an answer the agent records, and another workspace', async () => {
  const { drawn, text, now } = await showing(kitesView())
  await now({ ...kitesView(), list: answer(kites(), [{ id: 'Q4', answer: 'Yes' }], false, 1).list })
  assert.ok(drawn.find({ text: '1 waiting' }))
  await now(nothing)
  assert.match(text(), /No agent has questions for you/)
  await drawn.unmount()
})

test('drops a question, has one asked again, and deletes the list only when you confirm', async () => {
  const { drawn, changes } = await showing(kitesView())
  await drawn.press({ text: 'Drop' })
  assert.match(changes()[0], new RegExp(`${KEY}.*drop.*Q4`))
  await drawn.selectItem({ label: 'Questions' }, 'Q1')
  await drawn.press({ text: 'Ask again' })
  assert.match(changes()[1], /reopen.*Q1/)
  await drawn.press({ text: 'Delete list' })
  await drawn.press({ text: 'Keep' })
  assert.equal(changes().length, 2)
  await drawn.press({ text: 'Delete list' })
  await drawn.press({ text: 'Delete' })
  assert.match(changes()[2], /delete/)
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

test('says when agents cannot reach it, and never calls an unread list empty', async () => {
  const { drawn, text, now } = await showing({ ...kitesView(), problem: 'Port 1 is not free.' })
  assert.match(text(), /Agents cannot use the list.*Port 1 is not free.*to answer/)
  await now({ ...nothing, key: null, error: 'It is on another computer.' })
  assert.match(text(), /There may be questions here.*another computer/)
  assert.ok(!text().includes('No questions'))
  await drawn.unmount()
})
