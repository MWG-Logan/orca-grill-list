import { assert, test } from 'orca/testing'
import { kites } from './fixtures/kites'
import { add, answer, blocked, countsOf, drop, emptyList, frontier, ListError, MAX_TITLE, treeOf, type List, type Node } from './list'
import { frontierText, openText, standing, toMarkdown } from './markdown'

const ids = (questions: readonly { id: string }[]) => questions.map((q) => q.id)
const empty = () => emptyList('demo', '/demo')
const chain = (): List => add(empty(), [{ ref: 'a', title: 'A' }, { ref: 'b', title: 'B', parent: 'a' }, { title: 'C', parent: 'b' }], 1).list

test('only questions with a settled parent, or none, are on the frontier', () => {
  let list = chain()
  assert.deepEqual([ids(frontier(list)), ids(blocked(list))], [['Q1'], ['Q2', 'Q3']])
  ;({ list } = answer(list, [{ id: 'Q1', answer: 'yes' }], false, 2))
  assert.deepEqual([ids(frontier(list)), ids(blocked(list))], [['Q2'], ['Q3']])
})

test('counts the fixture', () => {
  assert.deepEqual(countsOf(kites()), { open: 3, blocked: 2, answered: 2, dropped: 1 })
  assert.deepEqual(ids(frontier(kites())), ['Q4', 'Q5', 'Q6'])
})

test('dropping a parent frees its children, and drops them only when asked', () => {
  const kept = drop(chain(), ['Q1'], 'moot', false, 2)
  assert.deepEqual([ids(kept.changed), ids(frontier(kept.list)), ids(blocked(kept.list))], [['Q1'], ['Q2'], ['Q3']])
  const all = drop(chain(), ['Q1'], undefined, true, 2)
  assert.deepEqual(ids(all.changed), ['Q1', 'Q2', 'Q3'])
  assert.equal(all.list.questions[0].reason, undefined)
})

test('dropping with children reaches past an answered one and leaves its answer', () => {
  const list = answer(chain(), [{ id: 'Q2', answer: 'early' }], false, 2).list
  const dropped = drop(list, ['Q1'], '', true, 3)
  assert.deepEqual(ids(dropped.changed), ['Q1', 'Q3'])
  assert.equal(dropped.list.questions[1].answer, 'early')
})

test('ids are never used twice, and a repeated question is not added again', () => {
  let { list } = add(empty(), [{ title: 'Color?' }], 1)
  const again = add(list, [{ ref: 'c', title: ' color? ' }, { title: 'Shade?', parent: 'c' }], 2)
  assert.deepEqual([ids(again.added), ids(again.existing)], [['Q2'], ['Q1']])
  assert.equal(again.added[0].parent, 'Q1')
  ;({ list } = answer(again.list, [{ id: 'Q1', answer: 'red' }], false, 3))
  // Settled, so asking it again is a new question.
  assert.deepEqual(ids(add(list, [{ title: 'Color?' }], 4).added), ['Q3'])
})

test('a settled answer changes only with replace, and keeps the earlier one', () => {
  const { list } = answer(chain(), [{ id: 'q1', answer: 'red' }], false, 5)
  assert.throws(() => answer(list, [{ id: '1', answer: 'blue' }], false, 6), /already answered.*replace: true/)
  const [question] = answer(list, [{ id: 'Q1', answer: 'blue' }], true, 6).changed
  assert.equal(question.answer, 'blue')
  assert.deepEqual(question.earlier, [{ status: 'answered', answer: 'red', at: 5 }])
})

test('refuses what it cannot place, and changes nothing', () => {
  const list = chain()
  const before = JSON.stringify(list)
  const refused = [
    () => add(list, [{ title: 'Fine' }, { title: 'Lost', parent: 'Q9' }], 2),
    () => add(list, [{ title: '  ' }], 2),
    () => add(list, [{ title: 'x'.repeat(MAX_TITLE + 1) }], 2),
    () => add(list, [{ ref: 'r', title: 'One' }, { ref: 'r', title: 'Two' }], 2),
    () => answer(list, [{ id: 'Q9', answer: 'x' }], false, 2),
    () => answer(list, [{ id: 'Q1', answer: ' ' }], false, 2),
    () => answer(list, [{ id: 'Q1', answer: 'x' }, { id: 'q1', answer: 'y' }], false, 2),
    () => drop(drop(list, ['Q1'], '', false, 2).list, ['Q1'], '', false, 3)
  ]
  for (const call of refused) assert.throws(call, (error) => error instanceof ListError)
  assert.equal(JSON.stringify(list), before)
})

test('the tree puts branches with something to answer first', () => {
  const shape = (nodes: Node[]): unknown[] => nodes.map((n) => (n.children.length ? [n.question.id, shape(n.children)] : n.question.id))
  assert.deepEqual(shape(treeOf(kites())), [['Q1', [['Q4', ['Q7']]]], ['Q2', [['Q5', ['Q8']], 'Q6']], 'Q3'])
  const { list } = answer(add(empty(), [{ title: 'A' }, { title: 'B' }], 1).list, [{ id: 'Q1', answer: 'x' }], false, 2)
  assert.deepEqual(shape(treeOf(list)), ['Q2', 'Q1'])
})

test('the texts an agent reads say what is open and that it is not done', () => {
  assert.match(openText(kites()), /## Ask now[\s\S]*### Q4[\s\S]*## Waiting on another answer[\s\S]*### Q7[\s\S]*Still open: 5 questions \(3 to ask now, 2 waiting/)
  assert.ok(!frontierText(kites()).includes('Q7'))
  const done = drop(chain(), ['Q1'], '', true, 2).list
  assert.equal(standing(done), 'Nothing is open: all 3 questions settled.')
  assert.equal(standing(empty()), 'This list is empty.')
})

test('the Markdown export holds every question, nested under its parent', () => {
  const text = toMarkdown(kites())
  assert.match(text, /^# Questions: wind-alerts\n\n3 to answer, 2 waiting, 2 answered, 1 dropped\.\n/)
  assert.match(text, /\n- \*\*Q1: Who gets a wind alert\?\*\* \(answered, 2030-06-03\)/)
  assert.match(text, /\n {2}- \*\*Q4: /)
  assert.match(text, /\n {4}- \*\*Q7: /)
  assert.match(text, /\n {2}\*\*Question:\*\* - \*\*Email\*\*: works today\n {2}- \*\*Text message/)
  assert.match(text, /\*\*Dropped because:\*\* The shop has no fax machine\./)
  const changed = answer(kites(), [{ id: 'Q1', answer: 'Everyone.' }], true, Date.UTC(2030, 5, 4)).list
  assert.match(toMarkdown(changed), /\*\*Before \(answered, 2030-06-03\):\*\* Only owners/)
})
