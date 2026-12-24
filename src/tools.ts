// The tools an agent gets, and what the server tells it about them. They only read and change
// .orca/grill-list.md, which stays the one place the list is kept.
import { add, answer, drop, ListError, type NewAnswer, type NewQuestion } from './edit'
import { FILE, parse } from './file'
import { byId, countsOf, stateOf, type Question } from './list'

/** Clients put this in the agent's system prompt, which a compaction does not remove. It is the
 *  guard: no Orca hook fires on a compaction, or when an agent says it is done. */
export const INSTRUCTIONS = `Grill List keeps the questions you have for the user, as a tree, so that none get lost. The user sees it in Orca. The list is ${FILE} in the workspace. Use it whenever you have questions the user must answer, above all when they ask you to grill them about a plan. They do not have to mention the list.

1. Before you ask a round, put its questions in with add_questions, with the later ones you already know of. Say which questions one comes after when it depends on their answers.
2. Ask with the ids the tool returns (Q7), not with numbers of your own, so that "Q7: yes" can only mean one thing.
3. When the user answers, call record_answer for each question they answered, and only those. Record what they said, never what you assume. Questions they skipped stay open: ask them again.
4. After a compaction, or when you start or continue work on a plan, call list_open before anything else.
5. Before you say the questions are done, or act on the plan, call list_open. You are not done while it lists a question.

You and the user may also edit the file. If a tool answer says something in it is wrong, correct the file.`

const MAX_BATCH = 50
const folder = {
  type: 'string',
  description: 'The absolute path of the folder you work in (your working directory). It picks the Orca workspace whose list you use.'
}
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties: { folder, ...properties },
  required: ['folder', ...required],
  additionalProperties: false
})
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

export const TOOLS = [
  {
    name: 'add_questions',
    description: 'Adds questions for the user to the list and returns their ids. Add a whole round in one call.',
    inputSchema: schema(
      {
        questions: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_BATCH,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'The question in one line.' },
              body: { type: 'string', description: 'The full question in Markdown: context and choices.' },
              recommended: { type: 'string', description: 'The answer you recommend.' },
              after: {
                type: 'array',
                items: { type: 'string' },
                description: 'The questions this one depends on: ids (Q3), or refs of earlier questions in this call. It waits while one of them is open.'
              },
              ref: { type: 'string', description: 'A name of your own for this question, so that a later one in this call can come after it.' }
            },
            required: ['title'],
            additionalProperties: false
          }
        }
      },
      ['questions']
    ),
    annotations: writes
  },
  {
    name: 'record_answer',
    description: 'Records what the user answered. Only for answers the user gave: never your own recommendation or assumption, unless they accepted it.',
    inputSchema: schema(
      {
        answers: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_BATCH,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'The id, such as Q3.' },
              answer: { type: 'string', description: 'The decision in full, so that it makes sense without the chat. Write out what a "yes" accepted.' }
            },
            required: ['id', 'answer'],
            additionalProperties: false
          }
        },
        replace: { type: 'boolean', description: 'Set to true to change questions that are already settled. The earlier answer is kept.' }
      },
      ['answers']
    ),
    annotations: writes
  },
  {
    name: 'drop_questions',
    description: 'Drops questions that no longer need an answer. They stay in the list as dropped. Questions that waited for them can then be asked, unless you drop those too.',
    inputSchema: schema(
      {
        ids: { type: 'array', minItems: 1, maxItems: MAX_BATCH, items: { type: 'string' }, description: 'The ids, such as Q3.' },
        reason: { type: 'string', description: 'Why they no longer matter.' }
      },
      ['ids', 'reason']
    ),
    annotations: writes
  },
  {
    name: 'list_open',
    description:
      'Every open question in full: the ones to ask now, then the ones that wait. The decisions so far follow in short. Call it after a compaction, when you start or continue work on a plan, and before you say the questions are done.',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
] as const

export type ToolName = (typeof TOOLS)[number]['name']
export const isTool = (name: unknown): name is ToolName => TOOLS.some((tool) => tool.name === name)

/** Where the tools read and write the file. */
export type Files = {
  /** The folder of the workspace that `folder` is in; throws a ListError when there is none. */
  at(folder: string): Promise<string>
  read(workspace: string): Promise<string>
  change<T extends { text: string }>(workspace: string, change: (text: string) => T): Promise<T>
}

type Args = Record<string, unknown>

const string = (value: unknown, name: string): string => {
  if (typeof value !== 'string') throw new ListError(`${name} must be text.`)
  return value
}
const optional = (value: unknown, name: string): string | undefined => (value === undefined || value === null ? undefined : string(value, name))
const array = (value: unknown, name: string): unknown[] => {
  if (!Array.isArray(value) || value.length === 0) throw new ListError(`${name} must be a list with at least one item.`)
  if (value.length > MAX_BATCH) throw new ListError(`${name} has ${value.length} items; the most in one call is ${MAX_BATCH}.`)
  return value
}
const object = (value: unknown, name: string): Args => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ListError(`${name} must hold objects.`)
  return value as Args
}

const newQuestion = (value: unknown): NewQuestion => {
  const given = object(value, 'questions')
  const { after } = given
  if (after !== undefined && after !== null && !Array.isArray(after)) throw new ListError('after must be a list of ids, such as ["Q3"].')
  return {
    title: string(given.title, 'title'),
    body: optional(given.body, 'body'),
    recommended: optional(given.recommended, 'recommended'),
    after: (after ?? []).map((id: unknown) => string(id, 'after')),
    ref: optional(given.ref, 'ref')
  }
}
const newAnswer = (value: unknown): NewAnswer => {
  const given = object(value, 'answers')
  return { id: string(given.id, 'id'), answer: string(given.answer, 'answer') }
}

const plural = (n: number): string => `${n} question${n === 1 ? '' : 's'}`
const waits = (question: Question): string => (question.after.length ? ` (after ${question.after.join(', ')})` : '')
const lines = (questions: readonly Question[]): string => questions.map((q) => `- ${q.id}: ${q.title}${waits(q)}`).join('\n')

const openOf = (questions: readonly Question[]) => {
  const known = byId(questions)
  return {
    now: questions.filter((q) => stateOf(q, known) === 'open'),
    waiting: questions.filter((q) => stateOf(q, known) === 'blocked')
  }
}

/** Where the list stands, and what in the file is wrong. It ends every tool answer, so an agent
 *  always sees it. */
function standing(text: string): string {
  const { questions, notices, error } = parse(text)
  const counts = countsOf(questions)
  const open = counts.open + counts.blocked
  const settled = counts.answered + counts.dropped
  const state = error
    ? `${FILE} could not be read. ${error} There may be questions in it: look, and correct the file.`
    : questions.length === 0
      ? 'The list is empty.'
      : open === 0
        ? `Nothing is open: all ${plural(questions.length)} settled.`
        : `Still open: ${plural(open)} (${counts.open} to ask now${counts.blocked ? `, ${counts.blocked} waiting on another answer` : ''}). Settled: ${settled}. You are not done until nothing is open.`
  if (notices.length === 0) return state
  return `Something in ${FILE} is wrong. Correct the file, without deleting a question:\n${notices.map((notice) => `- ${notice}`).join('\n')}\n\n${state}`
}

/** After a change: the titles that are still open, so that none has to be remembered. */
function open(text: string): string[] {
  const { now, waiting } = openOf(parse(text).questions)
  return [...(now.length ? [`To ask now:\n${lines(now)}`] : []), ...(waiting.length ? [`Waiting on another answer:\n${lines(waiting)}`] : [])]
}

function detail(question: Question): string {
  const parts = [`### ${question.id}: ${question.title}`]
  if (question.after.length) parts.push(`Comes after ${question.after.join(', ')}.`)
  if (question.body) parts.push(question.body)
  if (question.recommended) parts.push(`Recommended answer: ${question.recommended}`)
  return parts.join('\n\n')
}

const short = (text: string): string => {
  const line = text.replace(/\s+/g, ' ')
  return line.length > 300 ? `${line.slice(0, 300)}… (the rest is in the file)` : line
}
const decision = (q: Question): string => `- ${q.id}: ${q.title} ${q.status === 'dropped' ? 'Dropped' : 'Answer'}: ${short((q.status === 'dropped' ? q.reason : q.answer) ?? 'not in the file')}`

function whole(text: string): string {
  const { questions } = parse(text)
  const { now, waiting } = openOf(questions)
  const settled = questions.filter((q) => q.status !== 'open')
  return [
    ...(now.length ? ['## Ask now', ...now.map(detail)] : []),
    ...(waiting.length ? ['## Waiting on another answer', ...waiting.map(detail)] : []),
    ...(settled.length ? ['## Settled', settled.map(decision).join('\n')] : []),
    standing(text)
  ].join('\n\n')
}

/** Runs one tool and returns its text. A ListError is the agent's to fix. */
export async function runTool(files: Files, name: ToolName, args: Args): Promise<string> {
  const workspace = await files.at(string(args.folder, 'folder'))
  const answered = (first: string[], text: string): string => [...first, ...open(text), standing(text)].join('\n\n')
  switch (name) {
    case 'add_questions': {
      const given = array(args.questions, 'questions').map(newQuestion)
      const { text, added, existing } = await files.change(workspace, (before) => add(before, given))
      const known = byId(parse(text).questions)
      const named = (ids: string[]): string => lines(ids.flatMap((id) => known.get(id) ?? []))
      const earlier = openOf([...known.values()]).now.filter((q) => !added.includes(q.id) && !existing.includes(q.id))
      return [
        ...(added.length ? [`Added:\n${named(added)}`] : []),
        ...(existing.length ? [`Already open, not added again:\n${named(existing)}`] : []),
        ...(earlier.length ? [`Open from before, to ask as well. If one of yours asks the same, drop yours:\n${lines(earlier)}`] : []),
        standing(text)
      ].join('\n\n')
    }
    case 'record_answer': {
      const given = array(args.answers, 'answers').map(newAnswer)
      const { replace } = args
      if (replace !== undefined && replace !== null && typeof replace !== 'boolean') throw new ListError('replace must be true or false.')
      const { text, changed } = await files.change(workspace, (before) => answer(before, given, replace === true))
      return answered([`Recorded: ${changed.join(', ')}.`], text)
    }
    case 'drop_questions': {
      const ids = array(args.ids, 'ids').map((id) => string(id, 'ids'))
      const reason = string(args.reason, 'reason')
      const { text, changed } = await files.change(workspace, (before) => drop(before, ids, reason))
      return answered([`Dropped: ${changed.join(', ')}.`], text)
    }
    case 'list_open':
      return whole(await files.read(workspace))
  }
}
