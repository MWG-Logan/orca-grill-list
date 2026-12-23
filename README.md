# Grill List for Orca

A plugin for the Orca desktop app. It keeps the questions an agent has for you as a tree, so none get lost when you answer only some of them, when the conversation is compacted, or when a new session starts.

The agent writes the list, through tools it gets from this plugin. You read it in the sidebar and answer in the chat as usual. It was made for being grilled about a plan, but any question an agent has for you fits.

![The Grill List panel: eight questions as a tree, three to answer, with the first one open below it](media/panel.png)

All test data lives in `src/fixtures`, a made-up kite shop in 2030. No person, company, repository or ticket in this folder is real.

## What it shows

The panel follows the workspace focused in Orca. Each workspace has one list.

| Part | What is in it |
| --- | --- |
| Counts | How many questions you can answer now, how many wait on another answer, and how many are settled. |
| Tree | Every question under the one it depends on. Branches with something to answer come first. |
| Question | The one you picked in the tree, or else the first one to answer: its text, the agent's recommended answer, and your answer once there is one. |
| Export | Saves the whole list, answers included, as a Markdown file. |
| Status bar | How many questions are open in this workspace. Hidden when there are none. Click it for their titles. |

A question is in one of four states:

| State | Means |
| --- | --- |
| To answer | Open, and nothing it depends on is open |
| Waiting | Open, but the question above it is open too |
| Answered | You answered, and the agent recorded it |
| Dropped | No longer needs an answer. Questions under it can now be asked, unless the agent dropped those too |

Answered and dropped questions stay in the list, as the record of what was decided. When you change an answer, the earlier one is kept with it.

## What the agent gets

Agents that Orca starts get an MCP server called `grill-list` with six tools. Each takes `folder`, the folder the agent works in, which picks the workspace.

| Tool | What it does |
| --- | --- |
| `add_questions` | Adds a round of questions, each with an optional body, recommended answer and parent, and returns their ids (Q1, Q2) |
| `record_answer` | Records your answer to one or more questions. Changing a settled one needs `replace: true` |
| `drop_questions` | Drops questions, with a reason, and on request everything open under them |
| `list_open` | Every open question in full: the ones to ask now, then the ones that wait |
| `list_frontier` | Only the ones to ask now: the next round |
| `export_markdown` | The whole list as Markdown |

## How the agent is kept honest

Orca has no plugin hook for a compaction, or for an agent saying it is done. So the plugin reminds the agent in two places it cannot lose:

- **The server's instructions.** Claude Code puts these in the system prompt, which a compaction does not remove. They tell the agent to call `list_open` after a compaction and before it says the questions are done.
- **Every answer from the list.** Each one except the export ends with what is still open, and says the agent is not done until nothing is.

These are instructions, so an agent can still ignore them. To make the rule stronger, or for an agent that does not show server instructions, add this block to a skill or an `AGENTS.md`:

```markdown
## Open questions

Keep every question you have for the user in Grill List (the `grill-list` MCP tools).

- Before you ask a round, add its questions with `add_questions`. Set `parent` on a question that depends on another answer. Ask with the ids it returns.
- When the user answers, call `record_answer` for the questions they answered, and only those. Ask the skipped ones again.
- After a compaction, and when you continue earlier work, call `list_open` before anything else.
- The questions are done only when `list_open` shows nothing open. Check it before you say so, and before you act on the plan.
```

## How it works

```mermaid
flowchart LR
  A["Agent"] -->|"MCP, on this computer"| W["Worker: src/worker.ts"]
  W <--> S["The plugin's storage in Orca"]
  W --> P["Panel: src/panel.tsx"]
  W --> B["Status bar"]
```

- A **worker** (a Node process that Orca starts and keeps running) stores the lists and serves the tools at `http://127.0.0.1:28617/mcp`.
- A **panel** draws the list. It cannot change it.

The address is fixed because a plugin can only give Orca a fixed address or a program that is already installed; it cannot name a file of its own. Orca does not tell the server which workspace is calling either, so the agent passes its folder.

## What you need

| What | Version |
| --- | --- |
| Orca | 1.4.276 or newer (developed on 1.4.320) |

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

It asks for two things: its own storage, and reading Orca's workspace list, to match an agent's folder to a workspace. It also adds the `grill-list` MCP server to your agents. A chat gets the tools on its next turn; an agent already running in a terminal gets them when it restarts. To choose which agents and workspaces have them, open **Settings → MCP servers**.

Open the panel from the right sidebar, or `orca plugin open mwg-logan.grill-list`.

## Update

When a new release is out, its row under **Settings → Plugins** says *update available*: click
**Update** on it. From a terminal:

```sh
orca plugin update mwg-logan.grill-list
```

## What it can and cannot do

- **It never touches your repositories, and makes no network requests.** The lists live in Orca's storage for this plugin.
- **Any program on this computer can read and change the lists.** The server has no password, because Orca lets a plugin add an address but no secret. It only listens on this computer, and refuses web pages. Keep secrets out of questions and answers.
- **An answer is what the agent wrote down.** The panel shows it so that you can check it.
- **It runs as you.** Orca calls this kind of plugin a trusted worker: it is not sandboxed, and can read what you can read. Read `src/worker.ts` before you approve it.

## Known limits

- Agents on SSH hosts are not supported: the lists only cover workspaces on the computer Orca runs on.
- If another program uses port 28617, agents cannot reach the list. The panel and the status bar say so, and the plugin tries again every five seconds.
- A list holds up to 256 KiB, Orca's limit for one stored value, and all lists together up to 5 MiB. Nothing deletes a list yet.
- A list belongs to a folder. Move the workspace's folder and it starts a new one; the old one can still be read by passing the old folder.
- A question has one parent. When it depends on two answers, the agent has to pick one.

## What was tested

On Windows 11 with Orca 1.4.320 and Node 22.23:

- The tests, the typecheck and `orca plugin check`.
- In Orca as a development plugin: the panel drawing the made-up list and an empty workspace, and the MCP server showing up in Orca's list.
- With Claude Code 2.1.357, pointed at the running server by hand and given only the server's own instructions: it added a round with a dependent question and asked with the list's ids. A second session with no memory of the first was given one of the two answers. It recorded that one, said it was not done, and asked the other again.

Not tested yet:

- An agent that Orca itself gave the server to.
- The panel in Orca on a list an agent wrote.
- A real compaction in the middle of a grilling.
- Agents other than Claude Code.
- Pressing Export, and the status bar item with open questions, in Orca itself.
- macOS and Linux.

## Working on it

```sh
orca plugin types .        # writes .orca/types, which the typecheck needs
npm install                # typescript and Node's types, for the typecheck only
npm run typecheck
orca plugin test .
orca plugin check .
```

To run your working copy in Orca, `orca plugin dev load .` (it prints an approval command the first time). There is no build step. It uses the same port as the installed plugin, so disable that one first. While either is running, `orca plugin check` draws the panel with its "port is not free" notice.

| File | What it does |
| --- | --- |
| `orca-plugin.json` | The manifest: the panel, the MCP server's address and the access it asks for |
| `src/list.ts` | The questions, their states, and every change to them |
| `src/markdown.ts` | A list as text, for the agent and for the export |
| `src/tools.ts` | The tools, and the instructions the agent gets with them |
| `src/mcp.ts` | The MCP server |
| `src/folders.ts` | Which workspace a folder is in |
| `src/worker.ts` | Storage, the status bar, and starting the server |
| `src/panel.tsx`, `src/protocol.ts` | The panel, and what it and the worker say to each other |
| `src/fixtures/` | The made-up kite shop the tests run on |

## License

MIT. See [LICENSE](LICENSE).
