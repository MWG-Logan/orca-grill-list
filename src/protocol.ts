// What the panel and the worker say to each other.
import type { Question } from './list'

/** What the panel draws. */
export type View = {
  /** The focused workspace's name, or null when none is focused. */
  workspace: string | null
  /** The questions in its file; null when there is no file, or it could not be read. */
  questions: Question[] | null
  /** What in the file does not add up. */
  notices: string[]
  /** Why there may be questions that are not shown. */
  error: string | null
  /** Why agents cannot reach the list, whatever the workspace. */
  problem: string | null
  /** When the file last changed. */
  changedAt: number | null
}

declare module 'orca' {
  interface PluginRequests {
    'grill.view': { output: View }
  }
  interface PluginPanelEvents {
    /** Another workspace is focused, or its file changed: ask again. */
    'grill.changed': Record<string, never>
  }
}
