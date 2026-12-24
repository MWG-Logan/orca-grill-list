import { assert, test } from 'orca/testing'
import { add, answer, drop, ListError } from './edit'
import { parse } from './file'
import { KITES } from './fixtures/kites'

const refused = (run: () => unknown, message: RegExp) => assert.throws(run, (error: unknown) => error instanceof ListError && message.test(error.message))
/** The lines of `after` that `before` does not have, and the other way around. */
const changes = (before: string, after: string) => {
  const [a, b] = [before.split('\n'), after.split('\n')]
  return { gone: a.filter((line) => !b.includes(line)), come: b.filter((line) => !a.includes(line)) }
}

test('starts a list, and adds to one without touching what is there', () => {
  const first = add('', [{ title: 'Color?', body: 'Pick one.', recommended: 'Red' }])
  assert.equal(first.text, '# Questions\n\n## Q1: Color?\n\n- State: open\n- Recommended: Red\n\nPick one.\n')
  const { text, added } = add(KITES, [{ ref: 'tail', title: 'How long is the tail?' }, { title: 'Which bow?', after: ['tail', 'q4'] }])
  assert.deepEqual(added, ['Q9', 'Q10'])
  assert.ok(text.startsWith(KITES.trimEnd()))
  assert.deepEqual(parse(text).questions[9].after, ['Q9', 'Q4'])
})

test('never reuses a number, and does not add an open question twice', () => {
  assert.deepEqual(add('## Q1: A\n- State: open\n- After: Q7', [{ title: 'B' }]).added, ['Q8'])
  const again = add(KITES, [{ ref: 'x', title: 'what counts as  strong wind?' }, { title: 'New?', after: ['x'] }])
  assert.deepEqual([again.existing, again.added, parse(again.text).questions[8].after], [['Q4'], ['Q9'], ['Q4']])
  refused(() => add(KITES, [{ title: 'New?', after: ['Q40'] }]), /no question in the list/)
  refused(() => add(KITES, [{ title: ' ' }]), /title is empty/)
})

test('reads back whatever an agent writes', () => {
  const body = 'Choices:\n\n## Q2: not a question\n# Nor this\n- State: dropped\nAnswer: none\n\n```md\n## Q3: code\n- State: dropped\n```\n\nEnd.'
  const value = 'Two parts:\n\n- State: red\n\n```js\nconst a = 1\n```\n\nand blue'
  const { text } = add(KITES, [{ title: 'Odd one?', body, recommended: value }, { title: 'Next?', recommended: '```js\nx\n```' }])
  const { questions, notices } = parse(text)
  assert.deepEqual([questions.length, notices], [10, []])
  assert.deepEqual([questions[8].status, questions[8].recommended, questions[9].recommended], ['open', value, '```js\nx\n```'])
  const settled = parse(answer(text, [{ id: 'Q9', answer: value }], false).text)
  assert.deepEqual([settled.questions[8].answer, settled.questions[9].status, settled.notices], [value, 'open', []])
})

test('an answer changes only its own lines', () => {
  const { text, changed } = answer(KITES, [{ id: 'q4', answer: 'Gusts of 40 km/h.' }, { id: '6', answer: 'The shop.\nOnce a year.' }], false)
  assert.deepEqual(changed, ['Q4', 'Q6'])
  assert.deepEqual(changes(KITES, text), { gone: [], come: ['- Answer: Gusts of 40 km/h.', '- Answer: The shop.', '  Once a year.'] })
  assert.deepEqual(parse(text).questions.map((q) => q.status), ['answered', 'answered', 'dropped', 'answered', 'open', 'answered', 'open', 'open'])
})

test('settles questions written by hand in other ways', () => {
  for (const text of [
    '## Q1: A',
    '## Q1: A\nWhy?',
    '## Q1: A\n- Answer:\n- State: open',
    '### **Q1** - A\n\n**State:** Open\n**Recommended answer:** Red\n\nWhy?\n\n## Q2: B\n- State: open',
    '## Q1: A\r\n\r\n- Status: open\r\n\r\nWhy?\r\n',
    '\uFEFF## Q1: A\n- State: open\nand some text\n- After: none'
  ]) {
    const next = answer(text, [{ id: 'Q1', answer: 'Blue' }], false).text
    const [question] = parse(next).questions
    assert.deepEqual([question.status, question.answer, question.body], ['answered', 'Blue', parse(text).questions[0].body], text)
    assert.equal(/\r\n/.test(text), !/[^\r]\n/.test(next) && /\r\n/.test(next), text)
  }
})

test('keeps an answer that is replaced, and only replaces when told to', () => {
  refused(() => answer(KITES, [{ id: 'Q1', answer: 'Everyone' }], false), /already answered[\s\S]*replace: true/)
  const { questions } = parse(answer(KITES, [{ id: 'Q2', answer: 'Post.' }, { id: 'Q3', answer: 'Yes, fax.' }], true).text)
  assert.deepEqual([questions[1].answer, [...questions[1].before].sort()], ['Post.', ['Email first. Look at text messages after the summer.', 'Text message only.']])
  assert.deepEqual([questions[2].status, questions[2].reason, questions[2].before], ['answered', undefined, ['The shop has no fax machine.']])
})

test('drops open questions, with the reason', () => {
  const { text } = drop(KITES, ['Q5', 'Q5'], 'One a day is law.')
  assert.deepEqual(changes(KITES, text), { gone: [], come: ['- Reason: One a day is law.'] })
  refused(() => drop(KITES, ['Q1'], 'x'), /already answered/)
  refused(() => drop(KITES, ['Q99'], 'x'), /no question Q99/)
  refused(() => drop('## Q1: A\n- State: open\n## Q1: B\n- State: open', ['Q1'], 'x'), /2 times/)
})

test('refuses a change that would swallow a question', () => {
  refused(() => answer(KITES, [{ id: 'Q4', answer: 'See:\n```\nnever closed' }], false), /Nothing was changed[\s\S]*code block/)
  refused(() => add(`${KITES}\n\n\`\`\`\nnever closed`, [{ title: 'New?' }]), /Nothing was changed/)
})
