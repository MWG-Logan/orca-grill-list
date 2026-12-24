import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { FILE, parse } from './file'
import { KITES } from './fixtures/kites'

const one = (text: string) => parse(text).questions[0]

test('reads the fixture whole, with nothing to complain about', () => {
  const { questions, notices, error } = parse(KITES)
  assert.deepEqual([questions.length, notices, error], [8, [], null])
  assert.deepEqual(questions[1], {
    id: 'Q2',
    title: 'How does an alert reach the customer?',
    body: '- **Email**: works today\n- **Text message**: faster, and needs a new supplier',
    status: 'answered',
    after: [],
    recommended: 'Email first.',
    answer: 'Email first. Look at text messages after the summer.',
    before: ['Text message only.']
  })
  assert.deepEqual(questions[7].after, ['Q4', 'Q5'])
})

test('reads Windows line ends the same', () => {
  assert.deepEqual(parse(`\uFEFF${KITES.replaceAll('\n', '\r\n')}`), parse(KITES))
})

test('reads other ways to write the same thing', () => {
  const expected = { id: 'Q3', title: 'Color?', body: 'Pick one.', status: 'answered', after: ['Q1'], recommended: 'Red', answer: 'Blue', before: [] }
  const first = '## Q1: First\n- State: open\n\n'
  for (const text of [
    '### **Q3** - Color?\n\n**State:** Answered\n**Parent:** Q1\n**Recommended answer:** Red\n**Answer:** Blue\n\nPick one.',
    '## Q3. Color?\n\nPick one.\n\n* Status: answered (today)\n* Depends on: q1\n* Recommendation: Red\n* Answer: Blue',
    '# Q 3 Color? #\nState: settled\nAfter: Q1 (First)\nRecommended: Red\nAnswer: Blue\n\nPick one.'
  ]) {
    assert.deepEqual(parse(first + text).questions[1], expected)
    assert.deepEqual(parse(first + text).notices, [])
  }
})

test('keeps answers of several lines and headings inside code', () => {
  assert.equal(one('## Q1: A\n- State: answered\n- Answer: Two parts:\n  - red\n  - blue\n\n  And no green.\n\nBody').answer, 'Two parts:\n- red\n- blue\n\nAnd no green.')
  const code = one('## Q1: A\n- State: open\n\n```md\n## Q2: not one\n- State: dropped\n```\n\n### More\n\nend')
  assert.match(code.body, /^```md\n## Q2: not one[\s\S]*### More\n\nend$/)
  assert.equal(code.status, 'open')
})

test('says what does not add up, and still shows the question as open', () => {
  const cases: [string, RegExp][] = [
    ['## Q1: A', /Q1 has no state/],
    ['## Q1: A\n- State: maybe', /state "maybe"/],
    ['## Q1: A\n- State: open\n- Answer: red', /has an answer but its state is open/],
    ['## Q1: A\n- State: open\n- After: Q9', /comes after Q9, which is not in the file/],
    ['## Q1: A\n- State: open\n- After: the color', /not a question number/],
    ['## Q1: A\n- State: open\n## What about size?', /"What about size\?" has no number/],
    ['## Q1: A\n- State: open\n## Later\nAsk about size.', /"Later" has no number/]
  ]
  for (const [text, notice] of cases) {
    const { questions, notices, error } = parse(text)
    assert.deepEqual([questions.length, questions[0].status, questions[0].after, notices.length, error], [1, 'open', [], 1, null], text)
    assert.match(notices[0], notice)
  }
  assert.match(parse('## Q1: A\n- State: answered').notices[0], /does not say what the answer is/)
})

test('takes a heading that only divides the list', () => {
  const { questions, notices } = parse('# Questions\n\nIntro.\n\n## Round 1\n\n### Q1: A\n- State: open\n\n## Round 2\n\n### Q2: B\n- State: open\n- After: none')
  assert.deepEqual([questions.map((q) => q.body), notices], [['', ''], []])
})

test('loses no question to a number used twice, or to questions that wait for each other', () => {
  const twice = parse('## Q1: A\n- State: open\n## Q1: B\n- State: open')
  assert.deepEqual(twice.questions.map((q) => q.id), ['Q1', 'Q1 (2)'])
  assert.match(twice.notices[0], /twice \(again on line 3\)/)
  const loop = parse('## Q1: A\n- State: open\n- After: Q3\n## Q2: B\n- State: open\n- After: Q1\n## Q3: C\n- State: open\n- After: Q2\n## Q4: D\n- State: open\n- After: Q4')
  assert.deepEqual(loop.questions.map((q) => q.after), [[], ['Q1'], ['Q2'], []])
  assert.equal(loop.notices.length, 2)
})

test('tells an empty file from one it cannot read', () => {
  for (const text of ['', '\n', '# Questions\n']) assert.deepEqual(parse(text), { questions: [], notices: [], error: null })
  for (const text of ['Which color?', '# Questions\n\n- Which color?', '## Which color?']) assert.match(parse(text).error ?? '', /no question/)
})

test('the README tells agents the same path, and an example this reads', () => {
  const readme = readFileSync('README.md', 'utf8')
  const block = /<!-- block -->\s*````markdown\n([\s\S]*?)\n````/.exec(readme)?.[1] ?? ''
  assert.ok(block.includes(FILE))
  const example = /```markdown\n([\s\S]*?)\n```/.exec(block)?.[1] ?? ''
  const { questions, notices } = parse(example)
  assert.deepEqual([questions.map((q) => q.status), notices], [['answered', 'open'], []])
})
