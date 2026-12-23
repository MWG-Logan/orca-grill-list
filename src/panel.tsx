// The sidebar panel: the focused workspace's questions, open ones first. It only shows; you answer
// in the chat, and the agent records it.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  derived,
  EmptyState,
  files,
  Heading,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Skeleton,
  Stack,
  Text,
  Tree,
  update,
  type IconName,
  type PanelContext,
  type Tone,
  type TreeItem
} from 'orca'
import { countsOf, treeOf, type List, type Node, type State } from './list'
import { toMarkdown } from './markdown'
import type { View } from './protocol'

const view = atom<View | null>(null)
const failed = atom<string | null>(null)
/** The question you picked; null shows the first one to answer. */
const picked = atom<string | null>(null)

/** Branches you closed. Everything else is open, so a question an agent adds later is in sight. */
const closed = atom<readonly string[]>([])

const LOOK: Record<State, { label: string; icon: IconName; tone: Tone }> = {
  open: { label: 'To answer', icon: 'flag', tone: 'accent' },
  blocked: { label: 'Waiting', icon: 'pause', tone: 'neutral' },
  answered: { label: 'Answered', icon: 'check', tone: 'success' },
  dropped: { label: 'Dropped', icon: 'close', tone: 'neutral' }
}

let asked = 0
async function load(): Promise<void> {
  const mine = (asked += 1)
  try {
    const next = await plugin.request('grill.view')
    if (mine !== asked) return
    if (next.workspace !== read(view)?.workspace) {
      set(picked, null)
      set(closed, [])
    }
    set(view, next)
    set(failed, null)
  } catch (error) {
    if (mine === asked) set(failed, error instanceof Error ? error.message : String(error))
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('grill.changed', () => void load()))
  void load()
}

const nodes = derived<Node[]>(() => {
  const list = read(view)?.list
  return list ? treeOf(list) : []
})
const flat = (from: readonly Node[]): Node[] => from.flatMap((node) => [node, ...flat(node.children)])

const itemOf = ({ question, state, children }: Node): TreeItem => ({
  key: question.id,
  label: `${question.id}: ${question.title}`,
  icon: LOOK[state].icon,
  ...(children.length ? { children: children.map(itemOf) } : {})
})

async function save(list: List): Promise<void> {
  const name = list.workspace.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '')
  await files.saveAs({ suggestedName: `questions-${name || 'workspace'}.md`, mimeType: 'text/markdown', data: toMarkdown(list) })
}

function Labelled({ label, text }: { label: string; text: string }) {
  return (
    <Stack gap="none">
      <Text muted size="xs">
        {label}
      </Text>
      <Markdown content={text} />
    </Stack>
  )
}

function Detail({ node }: { node: Node }) {
  const { question, state } = node
  const settled = state === 'answered' || state === 'dropped'
  return (
    <Card title={`${question.id}: ${question.title}`}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Badge tone={LOOK[state].tone}>{LOOK[state].label}</Badge>
          {state === 'blocked' && (
            <Text muted size="xs">
              after {question.parent}
            </Text>
          )}
          <Text muted size="xs">
            <RelativeTime at={settled ? question.updatedAt : question.createdAt} />
          </Text>
        </Row>
        {question.answer && <Labelled label="Your answer" text={question.answer} />}
        {question.reason && <Labelled label="Dropped because" text={question.reason} />}
        {question.body && (settled ? <Labelled label="Question" text={question.body} /> : <Markdown content={question.body} />)}
        {question.recommended && <Labelled label="Recommended" text={question.recommended} />}
        {(question.earlier ?? []).map((earlier) => (
          <Labelled label={`Before: ${LOOK[earlier.status].label.toLowerCase()}`} text={earlier.answer ?? earlier.reason ?? 'No reason given.'} />
        ))}
      </Stack>
    </Card>
  )
}

function Questions({ workspace, list }: { workspace: string; list: List }) {
  const counts = countsOf(list)
  const tree = read(nodes)
  const all = flat(tree)
  const current = all.find((node) => node.question.id === read(picked)) ?? all.find((node) => node.state === 'open') ?? all[0]
  const settled = counts.answered + counts.dropped
  return (
    <Stack gap="md">
      <Row justify="between" gap="sm">
        <Heading level={2}>{workspace}</Heading>
        <Button size="xs" variant="ghost" icon="download" tooltip="Save the whole list as a Markdown file" onPress={() => save(list)}>
          Export
        </Button>
      </Row>
      <Row gap="xs" wrap>
        <Badge tone={counts.open ? 'accent' : 'neutral'}>{counts.open} to answer</Badge>
        <Badge>{counts.blocked} waiting</Badge>
        <Badge tone={settled ? 'success' : 'neutral'}>{settled} settled</Badge>
      </Row>
      <Tree
        label="Questions"
        items={tree.map(itemOf)}
        selected={current?.question.id}
        expanded={all.map((node) => node.question.id).filter((id) => !read(closed).includes(id))}
        maxHeight="md"
        onSelect={({ key }) => set(picked, key)}
        onToggle={({ key, expanded }) => update(closed, (ids) => (expanded ? ids.filter((id) => id !== key) : [...ids, key]))}
      />
      {current && <Detail node={current} />}
      {counts.open > 0 && (
        <Text muted size="xs">
          Answer in the chat with the question's number, such as "{all.find((node) => node.state === 'open')?.question.id}: yes".
        </Text>
      )}
    </Stack>
  )
}

export default function Panel() {
  const now = read(view)
  const error = read(failed)
  return (
    <Stack gap="md">
      {error && (
        <Callout tone="danger" title="The list did not load">
          {error}
        </Callout>
      )}
      {now?.problem && <Callout tone="warning">{now.problem}</Callout>}
      {!now ? (
        !error && <Skeleton lines={4} label="Loading the list" />
      ) : now.workspace === null ? (
        <EmptyState icon="flag" title="No workspace" description="Focus a workspace to see its questions." />
      ) : now.list?.questions.length ? (
        <Questions workspace={now.workspace} list={now.list} />
      ) : (
        !now.problem && <EmptyState icon="flag" title="No questions" description={`No agent has questions for you in ${now.workspace}.`} />
      )}
    </Stack>
  )
}
