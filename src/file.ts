// Reads .orca/grill-list.md. Agents and people also write it by hand, so this takes whatever it can
// make sense of, and says what it could not: a question that silently goes missing is the one thing
// this plugin is there to prevent. src/edit.ts changes the file.
import { byId, type Question, type Status } from './list'

/** Where the list is, from the workspace's folder. */
export const FILE = '.orca/grill-list.md'

export type Parsed = {
  questions: Question[]
  /** What does not add up, in words for the panel and the agent. The questions are still shown. */
  notices: string[]
  /** Why nothing could be read, when the file holds text but no question. */
  error: string | null
}

export const HEADING = /^#{1,6}\s+(.*?)\s*#*$/
export const QUESTION = /^(?:\*\*|__)?\s*Q\s?(\d+)\b\s*(?:\*\*|__)?\s*[:.)–—-]?\s*(.*)$/i
export const FIELD = /^(?:[-*+]\s+)?(?:\*\*|__)?(state|status|after|parent|depends on|recommended(?: answer)?|recommendation|answer|reason|before)\s*(?:(?:\*\*|__)\s*:|:\s*(?:\*\*|__)?)\s*(.*)$/i
export const FENCE = /^\s*(`{3,}|~{3,})/

type Field = 'state' | 'after' | 'recommended' | 'answer' | 'reason' | 'before'
const fieldOf = (name: string): Field => {
  const lower = name.toLowerCase()
  if (lower === 'status') return 'state'
  if (lower === 'parent' || lower === 'depends on') return 'after'
  if (lower.startsWith('recommend')) return 'recommended'
  return lower as Field
}

const STATES: Record<string, Status> = {
  open: 'open',
  blocked: 'open',
  waiting: 'open',
  answered: 'answered',
  settled: 'answered',
  dropped: 'dropped'
}

/** `at` counts lines from 0: where the heading or the field starts. */
export type Draft = { id: string; title: string; at: number; body: string[]; fields: { name: Field; at: number; lines: string[] }[] }

const unindent = (lines: readonly string[]): string => {
  const depth = Math.min(...lines.slice(1).filter((line) => line.trim()).map((line) => /^\s*/.exec(line)![0].length))
  return [lines[0], ...lines.slice(1).map((line) => line.slice(Math.min(depth, line.length)))].join('\n').trim()
}

export function drafts(text: string): { found: Draft[]; notices: string[]; stray: boolean } {
  const found: Draft[] = []
  const notices: string[] = []
  let stray = false
  let current: Draft | null = null
  let field: string[] | null = null
  let fence: string | null = null
  /** A heading without a number: fine as a divider, but not when it has text of its own. */
  let section: string | null = null
  for (const [index, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const mark: string | undefined = FENCE.exec(line)?.[1]
    const inFence: boolean = fence !== null
    if (mark && fence === null) fence = mark
    else if (mark && fence !== null && mark.startsWith(fence)) fence = null

    if (!inFence && !mark) {
      const heading = HEADING.exec(line)?.[1]
      const question = heading === undefined ? null : QUESTION.exec(heading)
      if (question) {
        current = { id: `Q${Number(question[1])}`, title: question[2].replace(/(?:\*\*|__)$/, '').trim(), at: index, body: [], fields: [] }
        found.push(current)
        section = null
        field = null
        continue
      }
      // Another section at the questions' own level is not part of the one above it.
      if (heading !== undefined && /^##?\s/.test(line)) {
        const notice = `Line ${index + 1}: "${heading}" has no number such as Q7, so it is not shown as a question.`
        const title = found.length === 0 && line.startsWith('# ')
        section = title ? null : notice
        if (heading.endsWith('?')) {
          notices.push(notice)
          section = null
        }
        current = null
        field = null
        continue
      }
      const given = current ? FIELD.exec(line) : null
      if (current && given) {
        field = [given[2]]
        current.fields.push({ name: fieldOf(given[1]), at: index, lines: field })
        continue
      }
    }
    if (!current) {
      if (line.trim() === '') continue
      stray = true
      if (section) notices.push(section)
      section = null
      continue
    }
    // A field runs on while its lines are indented, or follow it without a blank line.
    if (field && (/^\s+\S/.test(line) || line.trim() === '' || inFence || field.at(-1)?.trim())) field.push(line)
    else {
      field = null
      current.body.push(line)
    }
  }
  return { found, notices, stray }
}

export function parse(text: string): Parsed {
  const { found, notices, stray } = drafts(text)
  if (found.length === 0) {
    const error = stray || notices.length ? 'It has text but no question. A question starts with a heading such as "## Q1: Which color?".' : null
    return { questions: [], notices: [], error }
  }

  const taken = new Set<string>()
  const questions = found.map((draft): Question => {
    let id = draft.id
    if (taken.has(id)) {
      notices.push(`${draft.id} is in the file twice (again on line ${draft.at + 1}).`)
      for (let n = 2; taken.has(id); n += 1) id = `${draft.id} (${n})`
    }
    taken.add(id)
    const values = (name: Field): string[] => draft.fields.filter((f) => f.name === name).map((f) => unindent(f.lines)).filter(Boolean)
    const [state] = values('state')
    const [recommended] = values('recommended')
    const [reason] = values('reason')
    const answers = values('answer')
    const answer = answers.at(-1)
    const word = /[a-z]+/i.exec(state ?? '')?.[0].toLowerCase() ?? ''
    const status = Object.hasOwn(STATES, word) ? STATES[word] : 'open'
    if (!state) notices.push(`${id} has no state, so it counts as open.`)
    else if (!Object.hasOwn(STATES, word)) notices.push(`${id} has the state "${state}", which means nothing here, so it counts as open.`)
    else if (status === 'open' && answer) notices.push(`${id} has an answer but its state is ${word}, so it counts as open.`)
    else if (status === 'answered' && !answer) notices.push(`${id} is answered, but the file does not say what the answer is.`)

    const waits = values('after').join(' ')
    const after = [...new Set([...waits.matchAll(/\bQ\s?(\d+)\b/gi)].map((match) => `Q${Number(match[1])}`))]
    if (waits && after.length === 0 && !/^\W*(none|nothing)?\W*$/i.test(waits)) notices.push(`${id} comes after "${waits}", which is not a question number.`)
    return {
      id,
      title: draft.title || '(no title)',
      body: draft.body.join('\n').trim(),
      status,
      after,
      ...(recommended ? { recommended } : {}),
      ...(answer ? { answer } : {}),
      ...(reason ? { reason } : {}),
      before: [...values('before'), ...answers.slice(0, -1)]
    }
  })

  const known = byId(questions)
  for (const question of questions) {
    for (const id of question.after.filter((given) => !known.has(given))) notices.push(`${question.id} comes after ${id}, which is not in the file.`)
    question.after = question.after.filter((id) => known.has(id))
  }
  // Questions that wait for each other could never be asked, and would be in no tree.
  for (const question of questions) {
    const reaches = (id: string, seen: Set<string>): boolean =>
      id === question.id || (!seen.has(id) && known.get(id)!.after.some((next) => reaches(next, seen.add(id))))
    const looped = question.after.filter((id) => reaches(id, new Set()))
    if (looped.length === 0) continue
    notices.push(`${question.id} and ${looped.join(', ')} wait for each other, so ${question.id} counts as not waiting.`)
    question.after = question.after.filter((id) => !looped.includes(id))
  }
  return { questions, notices, error: null }
}
