// The states `orca plugin check` draws, and `orca plugin shot --scenario` captures. The check runs
// the worker too, so these seed what it reads.
import { defineCheck } from 'orca/testing'
import { CONTEXT, FOLDER, kites, WORKSPACE } from './fixtures/kites'
import { keyOf } from './folders'
import { drop } from './list'

const results = {
  'workspace.readContext': CONTEXT,
  'workspace.list': { workspaces: [WORKSPACE], truncated: false },
  'statusBar.update': { ok: true }
}
const start = Date.now() - 5 * 3_600_000
const settled = drop(kites(start), ['Q4', 'Q5', 'Q6'], 'The shop closes for the summer.', true, Date.now()).list

export default defineCheck({
  questions: { results, storage: { [keyOf(FOLDER)]: kites(start) as never } },
  settled: { results, storage: { [keyOf(FOLDER)]: settled as never } },
  empty: { results },
  noWorkspace: { results: { ...results, 'workspace.readContext': null } }
})
