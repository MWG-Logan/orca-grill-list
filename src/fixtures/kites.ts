// A made-up grilling at a made-up kite shop in 2030. Nothing here is real.
import { add, answer, drop, emptyList, type List } from '../list'
import type { View } from '../protocol'
import { keyOf } from '../store'

export const FOLDER = 'C:/work/kites'
const HOUR = 3_600_000

export const WORKSPACE = { id: 'w-kites', kind: 'worktree' as const, name: 'wind-alerts', path: FOLDER, branch: 'feat/wind-alerts', hostId: 'local' }
export const CONTEXT = { workspaceId: WORKSPACE.id, branch: WORKSPACE.branch, displayName: WORKSPACE.name, terminals: [] }
export const KEY = keyOf(WORKSPACE.id)

/** Two rounds in: three questions to answer, two waiting, two answered, one dropped. The last round is
 *  three hours after `start`. */
export function kites(start = Date.UTC(2030, 5, 3, 9)): List {
  let { list } = add(
    emptyList(WORKSPACE.name),
    [
      { ref: 'who', title: 'Who gets a wind alert?', body: 'Every customer, or only those who own a kite rated for strong wind?', recommended: 'Only owners of a strong-wind kite.' },
      { ref: 'how', title: 'How does an alert reach the customer?', body: '- **Email**: works today\n- **Text message**: faster, and needs a new supplier', recommended: 'Email first.' },
      { title: 'Do we also send alerts by fax?', recommended: 'No.' },
      { after: ['who'], title: 'What counts as strong wind?', body: 'The gust speed that sets off an alert. The beach club flies its red flag at 45 km/h.', recommended: 'Gusts of 45 km/h, to match the red flag.' },
      { after: ['how'], title: 'How many alerts may one customer get in a day?', body: 'Wind comes and goes, so one windy day could send ten emails.', recommended: 'One a day.' },
      { after: ['how'], title: 'Who writes the text of the email?', recommended: 'The shop, once, as a template.' }
    ],
    start
  )
  ;({ list } = answer(list, [{ id: 'Q1', answer: 'Only owners of a strong-wind kite.' }, { id: 'Q2', answer: 'Email first. Look at text messages after the summer.' }], false, start + 2 * HOUR))
  ;({ list } = drop(list, ['Q3'], 'The shop has no fax machine.', start + 2 * HOUR))
  ;({ list } = add(
    list,
    [
      { after: ['Q4'], title: 'Which weather service do we read gusts from?', body: 'It must report gusts at least as often as the limit needs.', recommended: 'The one the beach club uses.' },
      { after: ['Q4', 'Q5'], title: 'What if the wind gets much stronger after the alert?', recommended: 'Send a second one above 70 km/h.' }
    ],
    start + 3 * HOUR
  ))
  return list
}

export const kitesView = (): View => ({ workspace: WORKSPACE.name, key: KEY, list: kites(), error: null, problem: null })
