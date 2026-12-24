// The questions as a tree, and what can be asked now. No Orca and no I/O here.

export type Status = 'open' | 'answered' | 'dropped'
/** What a reader sees. "Blocked" follows from the questions it waits for, so the file does not have
 *  to be kept right about it. */
export type State = Status | 'blocked'

export type Question = {
  /** Q1, Q2 and so on, as the file has it. */
  id: string
  title: string
  body: string
  status: Status
  /** The questions this one waits for. It hangs off the first. */
  after: string[]
  recommended?: string
  answer?: string
  /** Why it was dropped. */
  reason?: string
  /** Answers that a later one replaced. */
  before: string[]
}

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
