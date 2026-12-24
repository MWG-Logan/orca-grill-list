// The states `orca plugin check` draws, and `orca plugin shot --scenario` captures. The check runs
// the worker too, so these seed what it reads.
import { defineCheck } from 'orca/testing'
import { CONTEXT, KEY, kites, WORKSPACE } from './fixtures/kites'
import { drop } from './list'

const results = {
  'workspace.readContext': CONTEXT,
  'workspace.list': { workspaces: [WORKSPACE], truncated: false },
  'statusBar.update': { ok: true }
}
const start = Date.now() - 5 * 3_600_000
const settled = drop(kites(start), ['Q4', 'Q5', 'Q6', 'Q7', 'Q8'], 'The shop closes for the summer.', Date.now()).list

export default defineCheck({
  questions: { results, storage: { [KEY]: kites(start) as never } },
  settled: { results, storage: { [KEY]: settled as never } },
  empty: { results },
  elsewhere: { results: { ...results, 'workspace.list': { workspaces: [{ ...WORKSPACE, hostId: 'ssh:far' }], truncated: false } } },
  noWorkspace: { results: { ...results, 'workspace.readContext': null } }
})
