// The list itself: questions as a tree, and every change an agent can make to it. No Orca and no
// I/O here. Each change returns a new list or throws a ListError, so a refused call saves nothing.

/** What is stored. "Blocked" is not: it follows from the parent, so it can never be out of date. */
export type Status = 'open' | 'answered' | 'dropped'
/** What a reader sees. */
export type State = Status | 'blocked'

/** An answer (or a drop) that a later one replaced. */
export type Earlier = { status: Status; answer?: string; reason?: string; at: number }

export type Question = {
  /** Q1, Q2 and so on. Never reused within a list. */
  id: string
  title: string
  body: string
  /** The answer the agent recommends. */
  recommended?: string
  /** The question whose answer this one waits for. */
  parent?: string
  status: Status
  /** The user's answer, when answered. */
  answer?: string
  /** Why it was dropped. */
  reason?: string
  earlier?: Earlier[]
  createdAt: number
  updatedAt: number
}

export type List = {
  version: 1
  /** The workspace's name and folder when the list was last written. */
  workspace: string
  path: string
  /** The number the next question gets. */
  next: number
  questions: Question[]
}

export type NewQuestion = { title: string; body?: string; recommended?: string; parent?: string; ref?: string }
export type NewAnswer = { id: string; answer: string }

export const MAX_TITLE = 300
export const MAX_TEXT = 8_000
export const MAX_BATCH = 50

/** A call the list refuses. Its message goes to the agent, so it says what to do instead. */
export class ListError extends Error {}

export const emptyList = (workspace: string, path: string): List => ({ version: 1, workspace, path, next: 1, questions: [] })

const byId = (list: List): Map<string, Question> => new Map(list.questions.map((q) => [q.id, q]))

/** Blocked while the parent is open, whether the parent can be asked yet or not. A dropped parent
 *  no longer holds anything back: hiding its children would lose them. */
export function stateOf(question: Question, questions: Map<string, Question>): State {
  if (question.status !== 'open' || !question.parent) return question.status
  return questions.get(question.parent)?.status === 'open' ? 'blocked' : 'open'
}

export type Counts = { open: number; blocked: number; answered: number; dropped: number }

export function countsOf(list: List): Counts {
  const questions = byId(list)
  const counts: Counts = { open: 0, blocked: 0, answered: 0, dropped: 0 }
  for (const question of list.questions) counts[stateOf(question, questions)] += 1
  return counts
}

/** The questions that can be asked now: open, with a settled parent or none. */
export function frontier(list: List): Question[] {
  const questions = byId(list)
  return list.questions.filter((q) => stateOf(q, questions) === 'open')
}

export function blocked(list: List): Question[] {
  const questions = byId(list)
  return list.questions.filter((q) => stateOf(q, questions) === 'blocked')
}

export type Node = { question: Question; state: State; children: Node[] }

/** The tree, with every branch that still holds an open question before the settled ones. */
export function treeOf(list: List): Node[] {
  const questions = byId(list)
  const children = new Map<string | undefined, Question[]>()
  for (const question of list.questions) {
    const parent = question.parent && questions.has(question.parent) ? question.parent : undefined
    children.set(parent, [...(children.get(parent) ?? []), question])
  }
  const rank = (node: Node): number => {
    if (node.state === 'open') return 0
    const below = Math.min(3, ...node.children.map(rank))
    return node.state === 'blocked' ? Math.min(1, below) : below
  }
  const build = (parent: string | undefined): Node[] =>
    (children.get(parent) ?? [])
      .map((question) => ({ question, state: stateOf(question, questions), children: build(question.id) }))
      .sort((a, b) => rank(a) - rank(b))
  return build(undefined)
}

/** "q7", "#Q7" and "7" all mean Q7. */
function idOf(given: string): string {
  const number = /^#?q?(\d+)$/i.exec(given.trim())?.[1]
  return number ? `Q${Number(number)}` : given.trim()
}

function find(list: List, given: string): Question {
  const question = list.questions.find((q) => q.id === idOf(given))
  if (!question) throw new ListError(`There is no question ${given} in this list. Call list_open for the ids.`)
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
 * Adds questions in the order given. A parent is an id already in the list, or the `ref` of an
 * earlier question in the same call. One that is already open under the same parent with the same
 * title is not added twice: a repeated call, or an agent that lost its memory, gets the first one.
 */
export function add(list: List, given: readonly NewQuestion[], now: number): { list: List; added: Question[]; existing: Question[] } {
  const questions = [...list.questions]
  const refs = new Map<string, string>()
  const added: Question[] = []
  const existing: Question[] = []
  let next = list.next
  for (const item of given) {
    const title = required(item.title, 'A title', MAX_TITLE).replace(/\s+/g, ' ')
    const parent = item.parent?.trim() ? (refs.get(item.parent.trim()) ?? find({ ...list, questions }, item.parent).id) : undefined
    const ref = item.ref?.trim()
    if (ref && refs.has(ref)) throw new ListError(`Two questions in this call have the ref "${ref}".`)
    const same = questions.find(
      (q) => q.status === 'open' && q.parent === parent && q.title.toLowerCase() === title.toLowerCase()
    )
    if (same) {
      existing.push(same)
      if (ref) refs.set(ref, same.id)
      continue
    }
    const recommended = text(item.recommended, `The recommended answer of "${title}"`, MAX_TEXT)
    const question: Question = {
      id: `Q${next}`,
      title,
      body: text(item.body, `The body of "${title}"`, MAX_TEXT),
      ...(recommended ? { recommended } : {}),
      ...(parent ? { parent } : {}),
      status: 'open',
      createdAt: now,
      updatedAt: now
    }
    next += 1
    questions.push(question)
    added.push(question)
    if (ref) refs.set(ref, question.id)
  }
  return { list: { ...list, next, questions }, added, existing }
}

/** What the question held before, kept when a settled one is settled again. */
function history(question: Question): { earlier?: Earlier[] } {
  if (question.status === 'open') return question.earlier ? { earlier: question.earlier } : {}
  const { status, answer, reason, updatedAt } = question
  return {
    earlier: [
      ...(question.earlier ?? []),
      { status, ...(answer === undefined ? {} : { answer }), ...(reason === undefined ? {} : { reason }), at: updatedAt }
    ]
  }
}

function settled(question: Question, now: number, as: { status: Status; answer?: string; reason?: string }): Question {
  const { answer: _answer, reason: _reason, earlier: _earlier, ...rest } = question
  return { ...rest, ...history(question), ...as, updatedAt: now }
}

const withChanged = (list: List, changed: readonly Question[]): List => {
  const replacements = new Map(changed.map((q) => [q.id, q]))
  return { ...list, questions: list.questions.map((q) => replacements.get(q.id) ?? q) }
}

/** Records answers. A question that is already settled needs `replace`, and keeps what it said. */
export function answer(list: List, given: readonly NewAnswer[], replace: boolean, now: number): { list: List; changed: Question[] } {
  const changed: Question[] = []
  for (const item of given) {
    const question = find(list, item.id)
    if (changed.some((q) => q.id === question.id)) throw new ListError(`${question.id} is in this call twice.`)
    if (question.status !== 'open' && !replace) {
      throw new ListError(
        `${question.id} is already ${question.status}. If the user changed their mind, call record_answer again with replace: true; the earlier answer is kept.`
      )
    }
    changed.push(settled(question, now, { status: 'answered', answer: required(item.answer, `The answer to ${question.id}`, MAX_TEXT) }))
  }
  return { list: withChanged(list, changed), changed }
}

/** Drops open questions, and with `children` every open question under them. */
export function drop(list: List, ids: readonly string[], reason: string | undefined, children: boolean, now: number): { list: List; changed: Question[] } {
  const why = text(reason, 'The reason', MAX_TEXT)
  const wanted = new Set<string>()
  for (const id of ids) {
    const question = find(list, id)
    if (question.status !== 'open') throw new ListError(`${question.id} is already ${question.status}, so it cannot be dropped.`)
    wanted.add(question.id)
  }
  if (children) {
    // A parent always comes before its children, so one pass reaches every level.
    const under = new Set(wanted)
    for (const question of list.questions) {
      if (!question.parent || !under.has(question.parent)) continue
      under.add(question.id)
      if (question.status === 'open') wanted.add(question.id)
    }
  }
  const changed = list.questions
    .filter((q) => wanted.has(q.id))
    .map((q) => settled(q, now, { status: 'dropped', ...(why ? { reason: why } : {}) }))
  return { list: withChanged(list, changed), changed }
}
