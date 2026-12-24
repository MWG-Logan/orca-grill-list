// A workspace's list: questions as a tree, and every change to it. No Orca and no I/O here. Each
// change returns a new list or throws a ListError, so a refused call saves nothing.

/** What is stored. "Blocked" is not: it follows from the questions one waits for, so it can never
 *  be out of date. */
export type Status = 'open' | 'answered' | 'dropped'
/** What a reader sees. */
export type State = Status | 'blocked'

/** An answer (or a drop) that was replaced or taken back. */
export type Earlier = { status: Status; answer?: string; reason?: string; at: number }

export type Question = {
  /** Q1, Q2 and so on. Never used twice in a workspace. */
  id: string
  title: string
  body: string
  /** The answer the agent recommends. */
  recommended?: string
  /** The questions this one waits for. It hangs off the first. */
  after: string[]
  status: Status
  /** The user's answer, when answered. */
  answer?: string
  /** Why it was dropped. */
  reason?: string
  /** On an open question, the last of these is what the user took back in the panel. */
  earlier?: Earlier[]
  createdAt: number
  updatedAt: number
}

export type List = {
  version: 1
  /** The workspace's name when the list was last written. */
  workspace: string
  /** The number the next question gets. */
  next: number
  questions: Question[]
  /** When Orca first no longer listed the workspace. */
  missingSince?: number
}

export type NewQuestion = { title: string; body?: string; recommended?: string; after?: readonly string[]; ref?: string }
export type NewAnswer = { id: string; answer: string }

export const MAX_TITLE = 300
export const MAX_TEXT = 8_000

/** A call the list refuses. Its message goes to the agent, so it says what to do instead. */
export class ListError extends Error {}

export const emptyList = (workspace: string): List => ({ version: 1, workspace, next: 1, questions: [] })

export const byId = (questions: readonly Question[]): Map<string, Question> => new Map(questions.map((q) => [q.id, q]))

/** A dropped question holds nothing back: hiding what waits for it would lose questions. */
export function stateOf(question: Question, known: Map<string, Question>): State {
  if (question.status !== 'open') return question.status
  return question.after.some((id) => known.get(id)?.status === 'open') ? 'blocked' : 'open'
}

export type Counts = Record<State, number>

export function countsOf(questions: readonly Question[]): Counts {
  const known = byId(questions)
  const counts: Counts = { open: 0, blocked: 0, answered: 0, dropped: 0 }
  for (const question of questions) counts[stateOf(question, known)] += 1
  return counts
}

export type Node = { question: Question; state: State; children: Node[] }

/** The tree, with every branch that still holds something to answer before the settled ones. */
export function treeOf(questions: readonly Question[]): Node[] {
  const known = byId(questions)
  const children = new Map<string | undefined, Question[]>()
  for (const question of questions) {
    const parent = question.after[0]
    children.set(parent, [...(children.get(parent) ?? []), question])
  }
  const rank = (node: Node): number => {
    if (node.state === 'open') return 0
    const below = Math.min(3, ...node.children.map(rank))
    return node.state === 'blocked' ? Math.min(1, below) : below
  }
  const build = (parent: string | undefined): Node[] =>
    (children.get(parent) ?? [])
      .map((question) => ({ question, state: stateOf(question, known), children: build(question.id) }))
      .sort((a, b) => rank(a) - rank(b))
  return build(undefined)
}

/** "q7", "#Q7" and "7" all mean Q7. */
function idOf(given: string): string {
  const number = /^#?q?\s?(\d+)$/i.exec(given.trim())?.[1]
  return number ? `Q${Number(number)}` : given.trim()
}

export function find(questions: readonly Question[], given: string): Question {
  const question = questions.find((q) => q.id === idOf(given))
  if (!question) throw new ListError(`There is no question ${given} in the list. Call list_open for the ids.`)
  return question
}

function text(value: string | undefined, what: string, max: number): string {
  const trimmed = (value ?? '').trim()
  if (trimmed.length > max) throw new ListError(`${what} is ${trimmed.length} characters; the most is ${max}.`)
  return trimmed
}

function required(value: string | undefined, what: string, max: number): string {
  const trimmed = text(value, what, max)
  if (!trimmed) throw new ListError(`${what} is empty.`)
  return trimmed
}

/**
 * Adds questions in the order given. `after` takes ids from the list, or the `ref` of an earlier
 * question in the same call. An open question with the same title is not added twice: a repeated
 * call, or an agent that lost its memory, gets the first one.
 */
export function add(list: List, given: readonly NewQuestion[], now: number): { list: List; added: string[]; existing: string[] } {
  const questions = [...list.questions]
  const refs = new Map<string, string>()
  const added: string[] = []
  const existing: string[] = []
  let { next } = list
  for (const item of given) {
    const title = required(item.title, 'A title', MAX_TITLE).replace(/\s+/g, ' ')
    const after = [...new Set((item.after ?? []).filter((id) => id.trim()).map((id) => {
      const known = refs.get(id.trim()) ?? questions.find((q) => q.id === idOf(id))?.id
      if (!known) throw new ListError(`"${title}" comes after ${id}, which is no question in the list and no ref of an earlier question in this call.`)
      return known
    }))]
    const ref = item.ref?.trim()
    if (ref && refs.has(ref)) throw new ListError(`Two questions in this call have the ref "${ref}".`)
    const same = questions.find((q) => q.status === 'open' && q.title.toLowerCase() === title.toLowerCase())
    const id = same?.id ?? `Q${next}`
    if (ref) refs.set(ref, id)
    if (same) {
      existing.push(id)
      continue
    }
    next += 1
    const recommended = text(item.recommended, `The recommended answer of "${title}"`, MAX_TEXT)
    const body = text(item.body, `The body of "${title}"`, MAX_TEXT)
    questions.push({ id, title, body, ...(recommended ? { recommended } : {}), after, status: 'open', createdAt: now, updatedAt: now })
    added.push(id)
  }
  return { list: { ...list, next, questions }, added, existing }
}

/** The question with a new status. What it said before is kept. */
function moved(question: Question, now: number, as: { status: Status; answer?: string; reason?: string }): Question {
  const { status, answer, reason, earlier = [], updatedAt, ...rest } = question
  const kept = status === 'open' ? earlier : [...earlier, { status, ...(answer ? { answer } : {}), ...(reason ? { reason } : {}), at: updatedAt }]
  return { ...rest, ...(kept.length ? { earlier: kept } : {}), ...as, updatedAt: now }
}

const withChanged = (list: List, changed: readonly Question[]): { list: List; changed: string[] } => {
  const now = byId(changed)
  return { list: { ...list, questions: list.questions.map((q) => now.get(q.id) ?? q) }, changed: changed.map((q) => q.id) }
}

/** Records answers. A question that is already settled needs `replace`. */
export function answer(list: List, given: readonly NewAnswer[], replace: boolean, now: number): { list: List; changed: string[] } {
  const changed: Question[] = []
  for (const item of given) {
    const question = find(list.questions, item.id)
    if (changed.some((q) => q.id === question.id)) throw new ListError(`${question.id} is in this call twice.`)
    if (question.status !== 'open' && !replace) {
      throw new ListError(
        `${question.id} is already ${question.status}. If the user changed their mind, call record_answer again with replace: true; the earlier answer is kept.`
      )
    }
    changed.push(moved(question, now, { status: 'answered', answer: required(item.answer, `The answer to ${question.id}`, MAX_TEXT) }))
  }
  return withChanged(list, changed)
}

/** Drops open questions. What waits for them can then be asked. */
export function drop(list: List, ids: readonly string[], reason: string, now: number): { list: List; changed: string[] } {
  const why = required(reason, 'The reason', MAX_TEXT)
  const wanted = [...new Set(ids.map((id) => find(list.questions, id)))]
  const settled = wanted.find((question) => question.status !== 'open')
  if (settled) throw new ListError(`${settled.id} is already ${settled.status}, so it cannot be dropped.`)
  return withChanged(list, wanted.map((question) => moved(question, now, { status: 'dropped', reason: why })))
}

/** Opens a settled question again, for the user, who sees that what was recorded is wrong. */
export function reopen(list: List, id: string, now: number): { list: List; changed: string[] } {
  const question = find(list.questions, id)
  return withChanged(list, question.status === 'open' ? [] : [moved(question, now, { status: 'open' })])
}

/** No questions, and no number used again: an agent may still remember what Q3 was. */
export const cleared = (list: List): List => ({ ...list, questions: [] })
