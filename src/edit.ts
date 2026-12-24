// Changes the text of .orca/grill-list.md for an agent. A person may have edited the file, so this
// touches only the lines it must, and refuses a change that would alter anything else.
import { drafts, FENCE, FIELD, HEADING, parse, QUESTION, type Draft } from './file'
import type { Question, Status } from './list'

/** A call the list refuses. Its message goes to the agent, so it says what to do instead. */
export class ListError extends Error {}

export type NewQuestion = { title: string; body?: string; recommended?: string; after?: readonly string[]; ref?: string }
export type NewAnswer = { id: string; answer: string }
type Settled = { id: string; status: Exclude<Status, 'open'>; field: 'Answer' | 'Reason'; text: string }

/** "q7", "#Q7" and "7" all mean Q7. */
function idOf(given: string): string {
  const number = /^#?q?\s?(\d+)$/i.exec(given.trim())?.[1]
  return number ? `Q${Number(number)}` : given.trim()
}

const required = (value: string, what: string): string => {
  if (!value.trim()) throw new ListError(`${what} is empty.`)
  return value.trim()
}
const squash = (text = ''): string => text.replace(/\s+/g, ' ').trim()

/** A field, its later lines indented so that they stay part of it. */
function field(name: string, value: string): string[] {
  const [first, ...rest] = value.trim().split(/\r?\n/)
  const later = (line: string): string => (line.trim() ? `  ${line}` : '')
  return FENCE.test(first) ? [`- ${name}:`, later(first), ...rest.map(later)] : [`- ${name}: ${first}`, ...rest.map(later)]
}

/** Text of a question, with what would read as another question or a field escaped. */
function bodyLines(text: string): string[] {
  let fence: string | null = null
  return text.trim().split(/\r?\n/).map((line) => {
    const mark = FENCE.exec(line)?.[1]
    if (mark && fence === null) fence = mark
    else if (mark && fence !== null && mark.startsWith(fence)) fence = null
    if (mark || fence !== null) return line
    const heading = HEADING.exec(line)?.[1]
    if (heading !== undefined && (/^##?\s/.test(line) || QUESTION.test(heading))) return `\\${line}`
    return FIELD.test(line) ? line.replace(':', '\\:') : line
  })
}

/** What must be the same before and after a change, whatever the spacing. */
const shape = (q: Question): string =>
  JSON.stringify([q.id, squash(q.title), squash(q.body), q.status, q.after, squash(q.recommended), squash(q.answer), squash(q.reason), q.before.map(squash)])

/** Reads the changed text back: every question must be exactly as `expected`. */
function checked(text: string, expected: readonly Question[]): string {
  const found = parse(text).questions
  const wrong = expected.find((question, index) => !found[index] || shape(found[index]) !== shape(question))
  if (wrong || found.length !== expected.length) {
    throw new ListError(
      `Nothing was changed, because ${wrong?.id ?? 'another question'} would not read back right. Look for a code block that is never closed, in your text or in the file, and close it.`
    )
  }
  return text
}

/**
 * Adds questions at the end. `after` takes ids from the file, or the `ref` of an earlier question in
 * the same call. An open question with the same title is not added twice.
 */
export function add(text: string, given: readonly NewQuestion[]): { text: string; added: string[]; existing: string[] } {
  const before = parse(text).questions
  const questions = [...before]
  const refs = new Map<string, string>()
  const added: string[] = []
  const existing: string[] = []
  // A number that only an "After" still names belonged to a question somebody deleted.
  const used = drafts(text).found.flatMap((draft) => [draft.id, ...draft.fields.filter((f) => f.name === 'after').flatMap((f) => f.lines.join(' ').match(/\d+/g) ?? [])])
  let next = Math.max(0, ...used.map((id) => Number(id.replace(/\D/g, ''))))
  const blocks: string[] = []
  for (const item of given) {
    const title = squash(required(item.title, 'A title')).replace(/\s#+$/, '')
    const after = [...new Set((item.after ?? []).filter((id) => id.trim()).map((id) => {
      const known = refs.get(id.trim()) ?? questions.find((q) => q.id === idOf(id))?.id
      if (!known) throw new ListError(`"${title}" comes after ${id}, which is no question in the list and no ref of an earlier question in this call.`)
      return known
    }))]
    const ref = item.ref?.trim()
    if (ref && refs.has(ref)) throw new ListError(`Two questions in this call have the ref "${ref}".`)
    const same = questions.find((q) => q.status === 'open' && q.title.toLowerCase() === title.toLowerCase())
    if (same) {
      existing.push(same.id)
      if (ref) refs.set(ref, same.id)
      continue
    }
    next += 1
    const id = `Q${next}`
    const body = item.body?.trim() ? bodyLines(item.body) : []
    const recommended = item.recommended?.trim()
    blocks.push(
      [
        `## ${id}: ${title}`,
        '',
        '- State: open',
        ...(after.length ? [`- After: ${after.join(', ')}`] : []),
        ...(recommended ? field('Recommended', recommended) : []),
        ...(body.length ? ['', ...body] : [])
      ].join('\n')
    )
    questions.push({ id, title, body: body.join('\n'), status: 'open', after, ...(recommended ? { recommended } : {}), before: [] })
    added.push(id)
    if (ref) refs.set(ref, id)
  }
  if (blocks.length === 0) return { text, added, existing }
  const start = text.trim() ? text.trimEnd() : '# Questions'
  const more = `\n\n${blocks.join('\n\n')}\n`
  return { text: checked(start + (text.includes('\r\n') ? more.replaceAll('\n', '\r\n') : more), questions), added, existing }
}

/** The one question with this id. */
function only(found: readonly Draft[], given: string): Draft {
  const id = idOf(given)
  const same = found.filter((draft) => draft.id === id)
  if (same.length === 0) throw new ListError(`There is no question ${given} in the list. Call list_open for the ids.`)
  if (same.length > 1) throw new ListError(`${id} is in the file ${same.length} times. Give each its own number in the file first.`)
  return same[0]
}

/** Settles one question. What it said before is kept under "Before". */
function settle(text: string, { id, status, field: name, text: value }: Settled): string {
  const lines = text.split('\n')
  const cr = text.includes('\r\n') ? '\r' : ''
  const draft = only(drafts(text).found, id)
  const extra = value ? field(name, value) : []
  const state = draft.fields.find((f) => f.name === 'state')
  if (state) lines[state.at] = `- State: ${status}${cr}`
  // From the bottom up, so that the line numbers above stay right.
  const last = draft.fields.at(-1)
  if (last) {
    let end = last.at + last.lines.length
    while (end > last.at + 1 && !lines[end - 1]?.trim()) end -= 1
    lines.splice(end, 0, ...extra.map((line) => line + cr))
  }
  for (const old of draft.fields.filter((f) => f.name === 'answer' || f.name === 'reason').reverse()) {
    if (old.lines.some((line) => line.trim())) lines[old.at] = lines[old.at].replace(/answer|reason/i, 'Before')
    else lines.splice(old.at, 1)
  }
  if (!state) {
    const at = draft.fields[0]?.at ?? draft.at + 1
    const block = last ? [`- State: ${status}`] : ['', `- State: ${status}`, ...extra, ...(lines[at]?.trim() ? [''] : [])]
    lines.splice(at, 0, ...block.map((line) => line + cr))
  }
  return lines.join('\n')
}

function settleAll(text: string, changes: readonly Settled[]): string {
  const expected = parse(text).questions.map((question): Question => {
    const change = changes.find((c) => c.id === question.id)
    if (!change) return question
    const { answer, reason, before, ...rest } = question
    // In the order the file has them, which only the file knows; compared as a set below.
    return { ...rest, status: change.status, before: [...before, ...[answer, reason].filter((old) => old !== undefined)], ...(change.text ? { [change.field.toLowerCase()]: change.text } : {}) }
  })
  const next = changes.reduce(settle, text)
  const found = new Map(parse(next).questions.map((q) => [q.id, q]))
  const sorted = (list: readonly string[]): string => JSON.stringify(list.map(squash).sort())
  return checked(next, expected.map((q) => {
    const now = found.get(q.id)
    return now && sorted(now.before) === sorted(q.before) ? { ...q, before: now.before } : q
  }))
}

/** Records answers. A question that is already settled needs `replace`. */
export function answer(text: string, given: readonly NewAnswer[], replace: boolean): { text: string; changed: string[] } {
  const { questions } = parse(text)
  const { found } = drafts(text)
  const changes: Settled[] = []
  for (const item of given) {
    const { id } = only(found, item.id)
    if (changes.some((change) => change.id === id)) throw new ListError(`${id} is in this call twice.`)
    const status = questions.find((q) => q.id === id)?.status
    if (status !== 'open' && !replace) {
      throw new ListError(`${id} is already ${status}. If the user changed their mind, call record_answer again with replace: true; the earlier answer is kept.`)
    }
    changes.push({ id, status: 'answered', field: 'Answer', text: required(item.answer, `The answer to ${id}`) })
  }
  return { text: settleAll(text, changes), changed: changes.map((change) => change.id) }
}

/** Drops open questions. What waits for them can then be asked. */
export function drop(text: string, ids: readonly string[], reason: string): { text: string; changed: string[] } {
  const { questions } = parse(text)
  const { found } = drafts(text)
  const wanted = [...new Set(ids.map((given) => only(found, given).id))]
  for (const id of wanted) {
    const status = questions.find((q) => q.id === id)?.status
    if (status !== 'open') throw new ListError(`${id} is already ${status}, so it cannot be dropped.`)
  }
  const why = required(reason, 'The reason')
  return { text: settleAll(text, wanted.map((id) => ({ id, status: 'dropped', field: 'Reason', text: why }))), changed: wanted }
}
