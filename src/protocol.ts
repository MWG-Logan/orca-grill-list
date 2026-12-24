// What the panel and the worker say to each other.
import type { List } from './list'

/** What the panel draws. */
export type View = {
  /** The focused workspace's name, or null when none is focused. */
  workspace: string | null
  /** Names the list in a `grill.change`; null when there can be none. */
  key: string | null
  /** The workspace's list; null when no agent has written one. */
  list: List | null
  /** Why there may be questions that are not shown. */
  error: string | null
  /** Why agents cannot reach any list. */
  problem: string | null
}

/** What you can do yourself. A new answer goes through the chat. */
export type Change = { key: string; action: 'drop' | 'reopen' | 'delete'; id?: string }

declare module 'orca' {
  interface PluginRequests {
    'grill.view': { output: View }
    'grill.change': { input: Change; output: null }
  }
  interface PluginPanelEvents {
    /** Another workspace is focused, or a list changed: ask again. */
    'grill.changed': Record<string, never>
  }
}
