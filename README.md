# Grill List for Orca

A plugin for the Orca desktop app. It keeps the questions an agent has for you as a tree, so none get lost when you answer only some of them, when the conversation is compacted, or when a new session starts.

The agent keeps the list in one Markdown file in the workspace, `.orca/grill-list.md`. You read it in the sidebar and answer in the chat as usual. It was made for being grilled about a plan, but any question an agent has for you fits.

**Installing the plugin does not make an agent write the list.** The plugin only shows the file. Agents keep it because you [tell them to](#tell-your-agents).

![The Grill List panel: eight questions as a tree, three to answer, with the first one open below it](media/panel.png)

All test data lives in `src/fixtures`, a made-up kite shop. No person, company, repository or ticket in this folder is real.

## What it shows

The panel follows the workspace focused in Orca. Each workspace has one file.

| Part | What is in it |
| --- | --- |
| Counts | How many questions you can answer now, how many wait on another answer, and how many are settled. |
| Check the file | What in the file does not add up, such as a question without a state. The questions are still shown. |
| Tree | Every question under the one it comes after. Branches with something to answer come first. |
| Question | The one you picked in the tree, or else the first one to answer: its text, the agent's recommended answer, and your answer once there is one. |
| Status bar | How many questions are open in this workspace. Hidden when there are none. Click it for their titles. |

A file that cannot be read says so, in the panel and in the status bar. It is never shown as an empty list.

## Tell your agents

Add this block to the skill that asks the questions, or to an `AGENTS.md`:

<!-- block -->
````markdown
## Open questions

Keep every question you have for the user in `.orca/grill-list.md`, at the root of the workspace. The file is your memory of what is still open; the conversation is not. The user sees it in Orca.

```markdown
# Questions

## Q1: Who gets a wind alert?

- State: answered
- Recommended: Only owners of a strong-wind kite.
- Answer: Only owners of a strong-wind kite.

Every customer, or only those who own a kite rated for strong wind?

## Q2: What counts as strong wind?

- State: open
- After: Q1
- Recommended: Gusts of 45 km/h.

The gust speed that sets off an alert.
```

- `State` is `open`, `answered` or `dropped`. `After` names the questions this one depends on. It is blocked while one of those is open: do not ask it yet.
- Before you ask a round, write its questions to the file, and the later ones you already know of. Number on from the highest number in the file, never reuse one, and ask with the same numbers.
- When the user answers, first read the file. For each question they answered, and only those, set `State: answered` and write their decision in full under `Answer`. Record what they said, not what you assume.
- When a question no longer matters, set `State: dropped` and add a `Reason`. Never delete a question. When an answer changes, keep the old one as `Before`.
- After a compaction, and when you continue earlier work, read the file before anything else.
- After every answer, and before you say the questions are done or act on the plan, read the file again. While it has a question with `State: open`, you are not done: say which are open, and ask the ones that are not blocked.
- Keep the file out of Git. If `git check-ignore .orca/grill-list.md` prints nothing, add the lines `.gitignore` and `grill-list.md` to `.orca/.gitignore`.
````

It is an instruction, so an agent can still ignore it. Orca has no plugin hook for a compaction, or for an agent saying it is done, so nothing can enforce it.

## The file

You can edit the file yourself; the panel follows within a second or so. It is plain Markdown, so there is nothing to export.

| Line | Means |
| --- | --- |
| `## Q7: Title` | A question. The number is how you and the agent refer to it. |
| `- State:` | `open`, `answered` or `dropped` |
| `- After:` | The questions it depends on, such as `Q4` or `Q4, Q5`. It hangs off the first. |
| `- Recommended:` | The answer the agent recommends |
| `- Answer:` | What you decided |
| `- Reason:` | Why it was dropped |
| `- Before:` | An answer that a later one replaced |
| Anything else | The text of the question |

**Blocked is worked out, not written down.** A question waits while one it comes after is open. If the file held that as a state, the agent would have to update other questions after each answer, and one it forgot would stay hidden. A dropped question holds nothing back.

The plugin is lenient: it also reads bold labels, other heading levels, `Status` for `State`, and `blocked` as a state.

**The file stays out of Git** because it holds working notes in your own words, often in a repository others can read, and because it would show up in every change you review. The price is that it goes when you delete the workspace. Move decisions you want to keep to the spec, ticket or pull request.

## How it works

```mermaid
flowchart LR
  A["Agent"] -->|"its own file tools"| F[".orca/grill-list.md"]
  F --> W["Worker: src/worker.ts"]
  W --> P["Panel: src/panel.tsx"]
  W --> B["Status bar"]
```

- A **worker** (a Node process that Orca starts and keeps running) reads the focused workspace's file. Each second it checks whether the file changed.
- A **panel** draws the list.

## What you need

| What | Version |
| --- | --- |
| Orca | 1.4.274 or newer (developed on 1.4.320) |

The plugin itself installs no packages.

## Install

**In Orca:** open **Settings → Plugins**, choose **Add plugin → From a Git URL…**, paste
`https://github.com/MWG-Logan/orca-grill-list` into **Repository URL** and click **Install**.
Orca shows what the plugin can access; click **Enable plugin** to turn it on.

**From a terminal:**

```sh
orca plugin install MWG-Logan/orca-grill-list
```

It stops to show what the plugin can access and prints the command to approve it; run that.

It asks for one thing: reading Orca's workspace list, to find the focused workspace's folder. Then [tell your agents](#tell-your-agents) to keep the list.

Open the panel from the right sidebar, or `orca plugin open mwg-logan.grill-list`.

## Update

When a new release is out, its row under **Settings → Plugins** says *update available*: click
**Update** on it. From a terminal:

```sh
orca plugin update mwg-logan.grill-list
```

## What it can and cannot do

- **It only reads, and only one file:** `.orca/grill-list.md` in the focused workspace. It writes nothing, runs no other program and makes no network requests.
- **An answer is what the agent wrote down.** The panel shows it so that you can check it.
- **It runs as you.** Orca calls this kind of plugin a trusted worker: it is not sandboxed, and can read what you can read. Read `src/worker.ts` before you approve it.

## Known limits

- It does not read files of workspaces on SSH hosts. The panel says so.
- Nothing checks what an agent writes, beyond the panel's notices. The agent does not see those.
- Two agents in one workspace share the file, and can give the same number to two questions. The panel shows both and says so.
- Deleting the workspace deletes the list.
- A file over 512 KiB is not read.

## What was tested

On Windows 11 with Orca 1.4.320 and Node 22.23:

- The tests, the typecheck and `orca plugin check`.
- In Orca as a development plugin, pointed at a test folder: the panel on a file an agent wrote, the panel following a change while open, and the status bar count.
- With Claude Code 2.1.357 and the block above in an `AGENTS.md`. Three first sessions each wrote a round of two questions, with a third waiting. Each round was then given one of its two answers in four ways: by a new session told that it lost the conversation, by a new session told to go on and write the plan, in the same session, and again in that session after a real `/compact`. All twelve recorded only that answer, did not call it done, and asked for the rest.

Those were short lists of three to six questions, and short conversations.

Not tested yet:

- A long grilling, where the instruction is far back in the conversation.
- Agents other than Claude Code.
- An installed copy, rather than a development one.
- macOS and Linux.

## Working on it

```sh
orca plugin types .        # writes .orca/types, which the typecheck needs
npm install                # typescript and Node's types, for the typecheck only
npm run typecheck
orca plugin test .
orca plugin check .
```

To run your working copy in Orca, `orca plugin dev load .` (it prints an approval command the first time). There is no build step.

| File | What it does |
| --- | --- |
| `orca-plugin.json` | The manifest: the panel, the status bar item and the access it asks for |
| `src/file.ts` | The file to questions, and what in it does not add up |
| `src/list.ts` | The tree, and which questions wait |
| `src/worker.ts` | Finds, reads and follows the file; the status bar |
| `src/panel.tsx`, `src/protocol.ts` | The panel, and what it and the worker say to each other |
| `src/fixtures/` | The made-up kite shop the tests run on |

## License

MIT. See [LICENSE](LICENSE).
