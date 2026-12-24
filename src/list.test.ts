import { assert, test } from 'orca/testing'
import { kites } from './fixtures/kites'
import { add, answer, byId, cleared, countsOf, drop, emptyList, ListError, MAX_TITLE, reopen, stateOf, treeOf, type List, type Node } from './list'
import { toMarkdown } from './markdown'

const chain = (): List => add(emptyList('demo'), [{ ref: 'a', title: 'A' }, { ref: 'b', title: 'B', after: ['a'] }, { title: 'C', after: ['a', 'b'] }], 1).list
const states = ({ questions }: List) => questions.map((q) => stateOf(q, byId(questions)))
const shape = (nodes: Node[]): unknown[] => nodes.map((n) => (n.children.length ? [n.question.id, shape(n.children)] : n.question.id))

test('a question waits while any it comes after is open', () => {
  assert.deepEqual(states(chain()), ['open', 'blocked', 'blocked'])
  const { list } = answer(chain(), [{ id: 'Q1', answer: 'yes' }], false, 2)
  assert.deepEqual(states(list), ['answered', 'open', 'blocked'])
  assert.deepEqual(states(drop(list, ['Q2', 'Q2'], 'moot', 3).list), ['answered', 'dropped', 'open'])
  assert.deepEqual(countsOf(kites().questions), { open: 3, blocked: 2, answered: 2, dropped: 1 })
})

test('ids are never used twice, and an open question is not added again', () => {
  const first = add(emptyList('demo'), [{ title: 'Color?' }], 1).list
  const again = add(first, [{ ref: 'c', title: ' color? ' }, { title: 'Shade?', after: ['c'] }], 2)
  assert.deepEqual([again.added, again.existing, again.list.questions[1].after], [['Q2'], ['Q1'], ['Q1']])
  const { list } = answer(again.list, [{ id: 'Q1', answer: 'red' }], false, 3)
  // Settled, so asking it again is a new question.
  assert.deepEqual(add(list, [{ title: 'Color?' }], 4).added, ['Q3'])
  assert.deepEqual(add(cleared(list), [{ title: 'Color?' }], 5).added, ['Q3'])
})

test('a settled answer changes only with replace, and every earlier one is kept', () => {
  let { list } = answer(chain(), [{ id: 'q1', answer: 'red' }], false, 5)
  assert.throws(() => answer(list, [{ id: '1', answer: 'blue' }], false, 6), /already answered.*replace: true/)
  ;({ list } = answer(list, [{ id: 'Q1', answer: 'blue' }], true, 6))
  ;({ list } = reopen(list, 'Q1', 7))
  assert.deepEqual([list.questions[0].status, list.questions[0].answer], ['open', undefined])
  ;({ list } = answer(list, [{ id: 'Q1', answer: 'green' }], false, 8))
  assert.equal(list.questions[0].answer, 'green')
  assert.deepEqual(list.questions[0].earlier, [{ status: 'answered', answer: 'red', at: 5 }, { status: 'answered', answer: 'blue', at: 6 }])
})

test('refuses what it cannot place, and changes nothing', () => {
  const list = chain()
  const before = JSON.stringify(list)
  const refused = [
    () => add(list, [{ title: 'Fine' }, { title: 'Lost', after: ['Q9'] }], 2),
    () => add(list, [{ title: '  ' }], 2),
    () => add(list, [{ title: 'x'.repeat(MAX_TITLE + 1) }], 2),
    () => add(list, [{ ref: 'r', title: 'One' }, { ref: 'r', title: 'Two' }], 2),
    () => answer(list, [{ id: 'Q9', answer: 'x' }], false, 2),
    () => answer(list, [{ id: 'Q1', answer: ' ' }], false, 2),
    () => answer(list, [{ id: 'Q1', answer: 'x' }, { id: 'q1', answer: 'y' }], false, 2),
    () => drop(list, ['Q1'], ' ', 2),
    () => drop(drop(list, ['Q1'], 'x', 2).list, ['Q1'], 'x', 3)
  ]
  for (const call of refused) assert.throws(call, (error) => error instanceof ListError)
  assert.equal(JSON.stringify(list), before)
})

test('the tree puts branches with something to answer first', () => {
  assert.deepEqual(shape(treeOf(kites().questions)), [['Q1', [['Q4', ['Q7', 'Q8']]]], ['Q2', ['Q5', 'Q6']], 'Q3'])
  const two = add(emptyList('demo'), [{ title: 'A' }, { title: 'B' }], 1).list
  assert.deepEqual(shape(treeOf(answer(two, [{ id: 'Q1', answer: 'x' }], false, 2).list.questions)), ['Q2', 'Q1'])
})

test('the Markdown export holds every question, nested under the one it comes after', () => {
  const text = toMarkdown(answer(kites(), [{ id: 'Q1', answer: 'Everyone.' }], true, Date.UTC(2030, 5, 4)).list)
  assert.match(text, /^# Questions: wind-alerts\n\n3 to answer, 2 waiting, 2 answered, 1 dropped\.\n/)
  assert.match(text, /\n- \*\*Q1: Who gets a wind alert\?\*\* \(answered, 2030-06-04\)/)
  assert.match(text, /\*\*Before \(answered, 2030-06-03\):\*\* Only owners/)
  assert.match(text, /\n {4}- \*\*Q8: [\s\S]*Comes after:\*\* Q4, Q5/)
  assert.match(text, /\n {2}\*\*Question:\*\* - \*\*Email\*\*: works today\n {2}- \*\*Text message/)
  assert.match(text, /\*\*Dropped because:\*\* The shop has no fax machine\./)
})
