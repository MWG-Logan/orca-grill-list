// The sidebar panel: the focused workspace's questions, open ones first. You answer in the
// chat, and the agent records it; here you can only drop a question or have it asked again.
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
import type { Change, View } from './protocol'

const view = atom<View | null>(null)
const failed = atom<string | null>(null)
/** The question you picked; null shows the first one to answer. */
const picked = atom<string | null>(null)

/** Branches you closed. Everything else is open, so a question an agent adds later is in sight. */
const closed = atom<readonly string[]>([])

/** "Delete list" was pressed once. */
const deleting = atom(false)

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
    if (next.key !== read(view)?.key) {
      set(picked, null)
      set(closed, [])
      set(deleting, false)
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

const nodes = derived<Node[]>(() => treeOf(read(view)?.list?.questions ?? []))
const flat = (from: readonly Node[]): Node[] => from.flatMap((node) => [node, ...flat(node.children)])

const itemOf = ({ question, state, children }: Node): TreeItem => ({
  key: question.id,
  label: `${question.id}: ${question.title}`,
  icon: LOOK[state].icon,
  ...(children.length ? { children: children.map(itemOf) } : {})
})

async function change(action: Change['action'], id?: string): Promise<void> {
  const key = read(view)?.key
  if (!key) return
  try {
    await plugin.request('grill.change', { key, action, ...(id ? { id } : {}) })
  } catch (error) {
    set(failed, error instanceof Error ? error.message : String(error))
  }
}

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
              after {question.after.join(', ')}
            </Text>
          )}
          <Text muted size="xs">
            <RelativeTime at={question.updatedAt} />
          </Text>
          {settled ? (
            <Button size="xs" variant="ghost" tooltip="Open this question again, when what was recorded is not right" onPress={() => change('reopen', question.id)}>
              Ask again
            </Button>
          ) : (
            <Button size="xs" variant="ghost" tooltip="This question no longer needs an answer" onPress={() => change('drop', question.id)}>
              Drop
            </Button>
          )}
        </Row>
        {question.answer && <Labelled label="Your answer" text={question.answer} />}
        {question.reason && <Labelled label="Dropped because" text={question.reason} />}
        {question.body && (settled ? <Labelled label="Question" text={question.body} /> : <Markdown content={question.body} />)}
        {question.recommended && <Labelled label="Recommended" text={question.recommended} />}
        {(question.earlier ?? []).map((earlier) => (
          <Labelled label={`${LOOK[earlier.status].label} before`} text={earlier.answer ?? earlier.reason ?? ''} />
        ))}
      </Stack>
    </Card>
  )
}

function Questions({ list }: { list: List }) {
  const counts = countsOf(list.questions)
  const tree = read(nodes)
  const all = flat(tree)
  const first = all.find((node) => node.state === 'open')
  const current = all.find((node) => node.question.id === read(picked)) ?? first ?? all[0]
  const settled = counts.answered + counts.dropped
  return (
    <Stack gap="md">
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
      {first && (
        <Text muted size="xs">
          Answer in the chat with the question's number, such as "{first.question.id}: yes".
        </Text>
      )}
      {read(deleting) ? (
        <Row gap="xs" wrap>
          <Text size="xs">Delete every question and answer in this list?</Text>
          <Button size="xs" tone="danger" onPress={() => (set(deleting, false), change('delete'))}>
            Delete
          </Button>
          <Button size="xs" variant="ghost" onPress={() => set(deleting, false)}>
            Keep
          </Button>
        </Row>
      ) : (
        <Row gap="xs">
          <Button size="xs" variant="ghost" icon="download" tooltip="Save the whole list as a Markdown file" onPress={() => save(list)}>
            Export
          </Button>
          <Button size="xs" variant="ghost" onPress={() => set(deleting, true)}>
            Delete list
          </Button>
        </Row>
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
        <Callout tone="danger" title="That did not work">
          {error}
        </Callout>
      )}
      {now?.problem && (
        <Callout tone="danger" title="Agents cannot use the list">
          {now.problem}
        </Callout>
      )}
      {now?.workspace && <Heading level={2}>{now.workspace}</Heading>}
      {now?.error && (
        <Callout tone="danger" title="There may be questions here">
          {now.error}
        </Callout>
      )}
      {!now ? (
        !error && <Skeleton lines={4} label="Loading the list" />
      ) : now.workspace === null ? (
        <EmptyState icon="flag" title="No workspace" description="Focus a workspace to see its questions." />
      ) : now.list?.questions.length ? (
        <Questions list={now.list} />
      ) : (
        !now.error && <EmptyState icon="flag" title="No questions" description="No agent has questions for you in this workspace." />
      )}
    </Stack>
  )
}
