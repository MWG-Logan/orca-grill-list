// The tools an agent gets, and what the server tells it about them.
import { add, answer, drop, emptyList, ListError, MAX_BATCH, type List, type NewAnswer, type NewQuestion } from './list'
import { frontierText, openText, standing, toMarkdown } from './markdown'

/** Clients put this in the agent's system prompt, which a compaction does not remove. It is the
 *  guard: no Orca hook fires on a compaction, or when an agent says it is done. */
export const INSTRUCTIONS = `Grill List keeps the questions you have for the user, as a tree, so that none get lost. The user sees the list in Orca. Use it whenever you have questions the user must answer, above all when you are grilling them about a plan.

1. Before you ask a round, put its questions in with add_questions. Give a question a parent when it depends on another answer.
2. Ask with the ids the tool returns (Q7), not with numbers of your own, so that "Q7: yes" can only mean one thing.
3. When the user answers, call record_answer for each question they answered, and only those. Record what they said, never what you assume. Questions they skipped stay open: ask them again.
4. After a compaction, or when you continue earlier work, call list_open before anything else.
5. Before you say the questions are done, or act on the plan, call list_open. You are not done while it lists a question.`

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
const reads = { readOnlyHint: true, openWorldHint: false }
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

export const TOOLS = [
  {
    name: 'add_questions',
    description:
      'Adds questions for the user to the list and returns their ids. Add a whole round in one call. A question whose answer depends on another gets that one as its parent, and stays blocked until the parent is settled.',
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
              parent: { type: 'string', description: 'The id (Q3) of the question this one depends on, or the ref of an earlier question in this call.' },
              ref: { type: 'string', description: 'A name of your own for this question, so that a later one in this call can have it as parent.' }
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
    description: 'Drops questions that no longer need an answer. They stay in the list as dropped. Questions under them can then be asked, unless you drop those too.',
    inputSchema: schema(
      {
        ids: { type: 'array', minItems: 1, maxItems: MAX_BATCH, items: { type: 'string' }, description: 'The ids, such as Q3.' },
        reason: { type: 'string', description: 'Why they no longer matter.' },
        include_children: { type: 'boolean', description: 'Also drop every open question under them.' }
      },
      ['ids']
    ),
    annotations: writes
  },
  {
    name: 'list_open',
    description: 'Every open question in full: the ones to ask now, then the ones that wait on another answer. Call it after a compaction, when you continue earlier work, and before you say the questions are done.',
    inputSchema: schema({}),
    annotations: reads
  },
  {
    name: 'list_frontier',
    description: 'The questions you can ask the user now: open, with nothing they depend on still open. This is your next round.',
    inputSchema: schema({}),
    annotations: reads
  },
  {
    name: 'export_markdown',
    description: 'The whole list as a Markdown document, with every settled question and its answer.',
    inputSchema: schema({}),
    annotations: reads
  }
] as const

export type ToolName = (typeof TOOLS)[number]['name']
export const isTool = (name: unknown): name is ToolName => TOOLS.some((tool) => tool.name === name)

/** Where the tools read and write lists. */
export type Lists = {
  /** The workspace `folder` is in; throws a ListError when there is none. */
  at(folder: string): Promise<{ name: string; path: string }>
  read(path: string): Promise<List | null>
  /** One change at a time, so that calls made together all count. Saves what `change` returns. */
  change<T extends { list: List }>(path: string, change: (stored: List | null) => T): Promise<T>
}

type Args = Record<string, unknown>

const string = (value: unknown, name: string): string => {
  if (typeof value !== 'string') throw new ListError(`${name} must be text.`)
  return value
}
const optional = (value: unknown, name: string): string | undefined => (value === undefined || value === null ? undefined : string(value, name))
const flag = (value: unknown, name: string): boolean => {
  if (value !== undefined && value !== null && typeof value !== 'boolean') throw new ListError(`${name} must be true or false.`)
  return value === true
}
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
  return {
    title: string(given.title, 'title'),
    body: optional(given.body, 'body'),
    recommended: optional(given.recommended, 'recommended'),
    parent: optional(given.parent, 'parent'),
    ref: optional(given.ref, 'ref')
  }
}
const newAnswer = (value: unknown): NewAnswer => {
  const given = object(value, 'answers')
  return { id: string(given.id, 'id'), answer: string(given.answer, 'answer') }
}

const names = (questions: readonly { id: string; title: string; parent?: string }[]): string =>
  questions.map((q) => `- ${q.id}: ${q.title}${q.parent ? ` (hangs off ${q.parent})` : ''}`).join('\n')

/** Runs one tool and returns its text. A ListError is the agent's to fix. */
export async function runTool(lists: Lists, name: ToolName, args: Args, now: () => number): Promise<string> {
  const place = await lists.at(string(args.folder, 'folder'))
  const fresh = (stored: List | null): List => (stored ? { ...stored, workspace: place.name, path: place.path } : emptyList(place.name, place.path))
  switch (name) {
    case 'add_questions': {
      const given = array(args.questions, 'questions').map(newQuestion)
      const { list, added, existing } = await lists.change(place.path, (stored) => add(fresh(stored), given, now()))
      return [
        ...(added.length ? [`Added:\n${names(added)}`] : []),
        ...(existing.length ? [`Already open, not added again:\n${names(existing)}`] : []),
        standing(list)
      ].join('\n\n')
    }
    case 'record_answer': {
      const given = array(args.answers, 'answers').map(newAnswer)
      const replace = flag(args.replace, 'replace')
      const { list, changed } = await lists.change(place.path, (stored) => answer(fresh(stored), given, replace, now()))
      return `Recorded: ${changed.map((q) => q.id).join(', ')}.\n\n${standing(list)}`
    }
    case 'drop_questions': {
      const ids = array(args.ids, 'ids').map((id) => string(id, 'ids'))
      const reason = optional(args.reason, 'reason')
      const children = flag(args.include_children, 'include_children')
      const { list, changed } = await lists.change(place.path, (stored) => drop(fresh(stored), ids, reason, children, now()))
      return `Dropped: ${changed.map((q) => q.id).join(', ')}.\n\n${standing(list)}`
    }
    case 'list_open':
      return openText(fresh(await lists.read(place.path)))
    case 'list_frontier':
      return frontierText(fresh(await lists.read(place.path)))
    case 'export_markdown':
      return toMarkdown(fresh(await lists.read(place.path)))
  }
}
