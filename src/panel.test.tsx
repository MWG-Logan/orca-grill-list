import { assert, mockHost, mount, test } from 'orca/testing'
import { parse } from './file'
import { KITES, kitesView } from './fixtures/kites'
import * as panel from './panel'
import type { View } from './protocol'

const showing = async (first: View) => {
  let view = first
  const drawn = await mount(panel, { host: mockHost({ requests: { 'grill.view': () => view } }) })
  return {
    drawn,
    text: () => JSON.stringify(drawn.tree()),
    async now(next: View) {
      view = next
      await drawn.post('grill.changed', {})
    }
  }
}
const nothing: View = { workspace: 'sails', questions: null, notices: [], error: null, problem: null, changedAt: null }

test('shows the counts, the tree, and the first question to answer', async () => {
  const { drawn, text } = await showing(kitesView())
  for (const count of ['3 to answer', '2 waiting', '3 settled']) assert.ok(drawn.find({ text: count }), count)
  assert.equal(drawn.valueOf({ label: 'Questions' }) as unknown as string, 'Q4')
  assert.match(text(), /Gusts of 45 km\/h/)
  assert.deepEqual([drawn.errors, drawn.warnings, drawn.refusals], [[], [], []])
  await drawn.unmount()
})

test('picking a question shows its answer, the one before it, or what it waits for', async () => {
  const { drawn, text } = await showing(kitesView())
  await drawn.selectItem({ label: 'Questions' }, 'Q2')
  assert.match(text(), /Your answer.*Look at text messages after the summer.*Answered before.*Text message only/)
  await drawn.selectItem({ label: 'Questions' }, 'Q8')
  assert.match(text(), /Q4, Q5/)
  await drawn.unmount()
})

test('follows the file, and another workspace', async () => {
  const { drawn, text, now } = await showing(kitesView())
  await now({ ...kitesView(), ...parse(KITES.replace('- State: open\n- After: Q1', '- State: answered\n- After: Q1\n- Answer: Yes')) })
  assert.ok(drawn.find({ text: '1 waiting' }))
  await now(nothing)
  assert.match(text(), /There is no \.orca\/grill-list\.md here/)
  await drawn.unmount()
})

test('says what is wrong with a file, and never calls an unread one empty', async () => {
  const { drawn, text, now } = await showing({ ...kitesView(), notices: ['Q4 has no state, so it counts as open.'] })
  assert.match(text(), /Check the file.*Q4 has no state.*to answer/)
  await now({ ...nothing, error: 'It could not be read.' })
  assert.match(text(), /There may be questions here.*It could not be read/)
  assert.ok(!text().includes('No questions'))
  await now({ ...kitesView(), problem: 'Port 1 is not free.' })
  assert.match(text(), /Agents cannot use the list.*Port 1 is not free.*to answer/)
  await drawn.unmount()
})
