// The states `orca plugin check` draws, and `orca plugin shot --scenario` captures. The check runs
// the worker too, so each has a real folder for it to read.
import { defineCheck } from 'orca/testing'
import { CONTEXT, KITES, workspaceAt, workspaceFolder } from './fixtures/kites'

const reading = (text?: string) => ({
  results: {
    'workspace.readContext': CONTEXT,
    'workspace.list': { workspaces: [workspaceAt(workspaceFolder(text))], truncated: false },
    'statusBar.update': { ok: true }
  }
})

export default defineCheck({
  questions: reading(KITES),
  untidy: reading(KITES.replace('- State: open\n- After: Q1', '- State: maybe\n- After: Q12')),
  unreadable: reading('Ask about the color, and about the size.'),
  noFile: reading(),
  noWorkspace: { results: { 'workspace.readContext': null, 'statusBar.update': { ok: true } } }
})
