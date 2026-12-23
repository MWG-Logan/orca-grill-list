// A list as text: what the agent's tools answer, and the Markdown file you can save.
import { blocked, countsOf, frontier, treeOf, type Counts, type List, type Node, type Question } from './list'

const settledOf = (counts: Counts): number => counts.answered + counts.dropped
const questions = (n: number): string => `${n} question${n === 1 ? '' : 's'}`

/** One line on where the list stands. It ends every tool answer, so an agent always sees it. */
export function standing(list: List): string {
  const counts = countsOf(list)
  const open = counts.open + counts.blocked
  if (list.questions.length === 0) return 'This list is empty.'
  if (open === 0) return `Nothing is open: all ${questions(list.questions.length)} settled.`
  const waiting = counts.blocked ? `, ${counts.blocked} waiting on another answer` : ''
  return `Still open: ${questions(open)} (${counts.open} to ask now${waiting}). Settled: ${settledOf(counts)}. You are not done until nothing is open.`
}

function detail(question: Question): string {
  const parts = [`### ${question.id}: ${question.title}`]
  if (question.parent) parts.push(`Hangs off ${question.parent}.`)
  if (question.body) parts.push(question.body)
  if (question.recommended) parts.push(`Recommended answer: ${question.recommended}`)
  return parts.join('\n\n')
}

/** The questions that can be asked now, in full. */
export function frontierText(list: List): string {
  const now = frontier(list)
  return [now.length ? '## Ask now' : 'There is no question to ask now.', ...now.map(detail), standing(list)].join('\n\n')
}

/** Every open question: the ones to ask now, then the ones that wait. */
export function openText(list: List): string {
  const waiting = blocked(list)
  const now = frontier(list)
  return [
    ...(now.length ? ['## Ask now', ...now.map(detail)] : []),
    ...(waiting.length ? ['## Waiting on another answer', ...waiting.map(detail)] : []),
    standing(list)
  ].join('\n\n')
}

const STATE = { open: 'open', blocked: 'waiting', answered: 'answered', dropped: 'dropped' } as const
const date = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** Text under a list item, indented so that its own lists and paragraphs stay inside the item. */
const nested = (label: string, value: string, indent: string): string =>
  `${indent}**${label}:** ${value.split('\n').join(`\n${indent}`)}`.replace(/[ \t]+$/gm, '')

function item(node: Node, depth: number): string {
  const { question, state } = node
  const indent = '  '.repeat(depth)
  const inner = `${indent}  `
  const when = state === 'answered' || state === 'dropped' ? `, ${date(question.updatedAt)}` : ''
  const parts = [`${indent}- **${question.id}: ${question.title}** (${STATE[state]}${when})`]
  if (question.body) parts.push(nested('Question', question.body, inner))
  if (question.recommended) parts.push(nested('Recommended', question.recommended, inner))
  if (question.answer) parts.push(nested('Answer', question.answer, inner))
  if (question.reason) parts.push(nested('Dropped because', question.reason, inner))
  for (const earlier of question.earlier ?? []) {
    parts.push(nested(`Before (${STATE[earlier.status]}, ${date(earlier.at)})`, earlier.answer ?? earlier.reason ?? 'no reason given', inner))
  }
  return [...parts, ...node.children.map((child) => item(child, depth + 1))].join('\n\n')
}

/** The whole list as a Markdown document, settled questions included. */
export function toMarkdown(list: List): string {
  const counts = countsOf(list)
  const summary = `${counts.open} to answer, ${counts.blocked} waiting, ${counts.answered} answered, ${counts.dropped} dropped.`
  return `${[`# Questions: ${list.workspace}`, summary, ...treeOf(list).map((node) => item(node, 0))].join('\n\n')}\n`
}
