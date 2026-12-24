// The whole list as a Markdown document, for you to save.
import { countsOf, treeOf, type List, type Node } from './list'

const STATE = { open: 'open', blocked: 'waiting', answered: 'answered', dropped: 'dropped' } as const
const date = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** Text under a list item, indented so that its own lists and paragraphs stay inside the item. */
const nested = (label: string, value: string, indent: string): string =>
  `${indent}**${label}:** ${value.split('\n').join(`\n${indent}`)}`.replace(/[ \t]+$/gm, '')

function item(node: Node, depth: number): string {
  const { question, state } = node
  const indent = '  '.repeat(depth)
  const inner = `${indent}  `
  const when = question.status === 'open' ? '' : `, ${date(question.updatedAt)}`
  const parts = [`${indent}- **${question.id}: ${question.title}** (${STATE[state]}${when})`]
  if (question.after.length > 1) parts.push(nested('Comes after', question.after.join(', '), inner))
  if (question.body) parts.push(nested('Question', question.body, inner))
  if (question.recommended) parts.push(nested('Recommended', question.recommended, inner))
  if (question.answer) parts.push(nested('Answer', question.answer, inner))
  if (question.reason) parts.push(nested('Dropped because', question.reason, inner))
  for (const earlier of question.earlier ?? []) {
    parts.push(nested(`Before (${STATE[earlier.status]}, ${date(earlier.at)})`, earlier.answer ?? earlier.reason ?? '', inner))
  }
  return [...parts, ...node.children.map((child) => item(child, depth + 1))].join('\n\n')
}

export function toMarkdown(list: List): string {
  const counts = countsOf(list.questions)
  const summary = `${counts.open} to answer, ${counts.blocked} waiting, ${counts.answered} answered, ${counts.dropped} dropped.`
  return `${[`# Questions: ${list.workspace}`, summary, ...treeOf(list.questions).map((node) => item(node, 0))].join('\n\n')}\n`
}
