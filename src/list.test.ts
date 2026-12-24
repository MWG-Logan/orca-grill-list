import { assert, test } from 'orca/testing'
import { parse } from './file'
import { kitesView } from './fixtures/kites'
import { countsOf, treeOf, type Node } from './list'

const shape = (nodes: Node[]): unknown[] => nodes.map((n) => (n.children.length ? [n.question.id, shape(n.children)] : n.question.id))
const states = (nodes: Node[]): Record<string, string> => Object.assign({}, ...nodes.map((n) => ({ [n.question.id]: n.state, ...states(n.children) })))

test('counts the fixture', () => {
  assert.deepEqual(countsOf(kitesView().questions!), { open: 3, blocked: 2, answered: 2, dropped: 1 })
})

test('the tree puts branches with something to answer first', () => {
  assert.deepEqual(shape(treeOf(kitesView().questions!)), [['Q1', [['Q4', ['Q7', 'Q8']]]], ['Q2', ['Q5', 'Q6']], 'Q3'])
  assert.deepEqual(shape(treeOf(parse('## Q1: A\n- State: answered\n- Answer: x\n## Q2: B\n- State: open').questions)), ['Q2', 'Q1'])
})

test('a question waits while any it comes after is open, whatever its own state says', () => {
  const file = (one: string, two: string) => `## Q1: A\n- State: ${one}\n- Answer: x\n## Q2: B\n- State: ${two}\n- Reason: x\n## Q3: C\n- State: blocked\n- After: Q1, Q2`
  assert.equal(states(treeOf(parse(file('answered', 'open')).questions)).Q3, 'blocked')
  assert.equal(states(treeOf(parse(file('answered', 'dropped')).questions)).Q3, 'open')
})
