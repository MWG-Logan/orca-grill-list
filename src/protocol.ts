// What the panel and the worker say to each other.
import type { List } from './list'

/** What the panel draws. */
export type View = {
  /** The focused workspace's name, or null when none is focused. */
  workspace: string | null
  /** Its list; null when no agent has written one. */
  list: List | null
  /** Why agents cannot reach the list right now, if they cannot. */
  problem: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'grill.view': { output: View }
  }
  interface PluginPanelEvents {
    /** The focused workspace, its list or the problem changed: ask again. */
    'grill.changed': Record<string, never>
  }
}
