# Grill List for Orca

A plugin for the Orca desktop app. It keeps the questions an agent has for you as a tree, so none get lost when you answer only some of them, when the conversation is compacted, or when a new session starts.

Install it and enable it, and the agents Orca starts keep the list. There is nothing to add to a skill or an `AGENTS.md`. You read the list in the sidebar and answer in the chat as usual. It was made for being grilled about a plan, but any question an agent has for you fits.

The list is one Markdown file in the workspace, `.orca/grill-list.md`, which you can also edit.

![The Grill List panel: eight questions as a tree, three to answer, with the first one open below it](media/panel.png)

All test data lives in `src/fixtures`, a made-up kite shop. No person, company, repository or ticket in this folder is real.

## What it shows

The panel follows the workspace focused in Orca. Each workspace has one file.

| Part | What is in it |
| --- | --- |
| Counts | How many questions you can answer now, how many wait on another answer, and how many are settled. |
| Check the file | What in the file does not add up, such as a question without a state. The questions are still shown, and the agent is told too. |
| Tree | Every question under the one it comes after. Branches with something to answer come first. |
| Question | The one you picked in the tree, or else the first one to answer: its text, the agent's recommended answer, and your answer once there is one. |
| Status bar | How many questions are open in this workspace. Hidden when there are none. Click it for their titles. |

A file that cannot be read says so, in the panel and in the status bar. It is never shown as an empty list.

## What the agent gets

Orca gives the agents it starts a small MCP server that runs in this plugin. The server tells them how to keep the list. Claude Code puts that text in the system prompt, so a compaction does not remove it.

| Tool | What it does |
| --- | --- |
| `add_questions` | Adds a round, and the later questions that depend on it. Returns their numbers. Also names the questions that were open before. |
| `record_answer` | Records your answer to the questions you answered. Changing a settled one takes an extra flag, and keeps the old answer. |
| `drop_questions` | Marks questions that no longer matter, with the reason. Nothing is deleted. |
| `list_open` | Every open question in full, and the decisions so far in short. |

Every answer from a tool ends with what is still open and what in the file is wrong. That is the reminder. It is not a lock: an agent can still ignore it, because Orca has no plugin hook for a compaction, or for an agent saying it is done.

**An agent that was already running when you enabled the plugin** gets the tools on its next message in a chat, and after a restart in a terminal. You can switch the server off per agent or per workspace under **Settings → MCP servers**.

## The file

You can edit the file yourself, and so can an agent without the tools. The panel follows within a second or so.

```markdown
## Q2: What counts as strong wind?

- State: open
- After: Q1
- Recommended: Gusts of 45 km/h.

The gust speed that sets off an alert.
```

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

A tool changes only the lines it has to. It reads the result back, and changes nothing if another question would come out different.

The plugin is lenient: it also reads bold labels, other heading levels, `Status` for `State`, and `blocked` as a state.

**The file stays out of Git** because it holds working notes in your own words, often in a repository others can read, and because it would show up in every change you review. The plugin adds `.orca/.gitignore` when it starts a list; delete that file if you do want the list in Git. The price is that it goes when you delete the workspace. Move decisions you want to keep to the spec, ticket or pull request.

## How it works

```mermaid
flowchart LR
  A["Agent"] -->|"MCP tools"| W["Worker: src/worker.ts"]
  W <--> F[".orca/grill-list.md"]
  Y["You, or an agent by hand"] --> F
  W --> P["Panel: src/panel.tsx"]
  W --> B["Status bar"]
```

- A **worker** (a Node process that Orca starts and keeps running) serves the tools on `http://127.0.0.1:28617/mcp`. It keeps no copy of the list. Each second it checks whether the focused workspace's file changed.
- A **panel** draws the list.

An MCP server is the only thing a plugin can add that reaches every agent by itself. Orca reserves a place for plugin skills but does not take any yet. Its launch and prompt hooks cover only agents in terminals, not chats.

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

It asks to read Orca's workspace list, to find each workspace's folder, and adds its MCP server. That is all: ask an agent to grill you.

Open the panel from the right sidebar, or `orca plugin open mwg-logan.grill-list`.

## Update

When a new release is out, its row under **Settings → Plugins** says *update available*: click
**Update** on it. From a terminal:

```sh
orca plugin update mwg-logan.grill-list
```

## What it can and cannot do

- **It reads and writes one file per workspace:** `.orca/grill-list.md`, plus `.orca/.gitignore` when it starts a list. It runs no other program and calls nothing on the network.
- **Any program running on this computer can use the server.** It can read and change the question lists of your Orca workspaces, and nothing else. There is no password, because Orca has no way for a plugin to give one to agents. Do not put secrets in answers.
- **Nothing outside this computer can reach it.** It listens on 127.0.0.1 only, and refuses web pages.
- **It refuses folders that are not in an Orca workspace,** and a list that is a link to somewhere else.
- **An answer is what the agent wrote down.** The panel shows it so that you can check it.
- **It runs as you.** Orca calls this kind of plugin a trusted worker: it is not sandboxed. Read `src/worker.ts` and `src/store.ts` before you approve it.

## Known limits

- The port is fixed, because Orca reads the address from the manifest. All windows of one Orca share one server. A second Orca at the same time, or another program on port 28617, leaves the later one without it: the status bar then says *Grill List: off*, and it tries again every 5 seconds.
- The server cannot tell which agent is calling. The agent passes the folder it works in.
- Two agents in one workspace share the list.
- Orca gives a plugin only part of a very long workspace list. A workspace that is left out gets no tools, and the agent is told to edit the file by hand.
- It does not cover workspaces on SSH hosts. The panel says so.
- Deleting the workspace deletes the list.
- A file over 512 KiB is not read.

## What was tested

On Windows 11 with Orca 1.4.320 and Node 22.23:

- The tests, the typecheck and `orca plugin check`.
- In Orca as a development plugin, with Claude Code 2.1.357 agents that Orca started, in folders with no `AGENTS.md`, `CLAUDE.md` or other instruction about the list:

| Step | Result |
| --- | --- |
| Asked to grill about a plan, as a chat and as a terminal agent | Both put the round in the list first, with the later questions that depend on it |
| Given two of five answers and told to write the finished plan: in the same chat, in the same terminal, and in a new session | All three recorded only those two, wrote no plan, and asked for the rest |
| The same three sessions after a real `/compact`, given one answer and asked "are we done?" | All three said no, and asked for the rest |
| Asked what it needs to know before it can plan, without the word "grill" | It put the round in the list first |
| A question typed into the file without a number | The agent was told, and gave it one |

Those were short lists of ten to thirteen questions, and short conversations. The agents could also use a general skill for grilling, which does not mention this plugin. Two of the sessions kept the list without opening it: the new one, and the one asked without the word "grill".

Not tested yet:

- A long grilling.
- Agents other than Claude Code.
- An installed copy, rather than a development one.
- Restarting Orca, or updating the plugin, while an agent works.
- WSL, macOS and Linux.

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
| `orca-plugin.json` | The manifest: the panel, the server, the status bar item and the access it asks for |
| `src/tools.ts` | What agents are told, and the tools |
| `src/mcp.ts` | The MCP server |
| `src/file.ts` | The file to questions, and what in it does not add up |
| `src/edit.ts` | Changes to the file's text |
| `src/store.ts` | Reads and writes the file |
| `src/list.ts` | The tree, and which questions wait |
| `src/folders.ts` | Which workspace a folder is in |
| `src/worker.ts` | Runs the server, follows the file, and keeps the status bar |
| `src/panel.tsx`, `src/protocol.ts` | The panel, and what it and the worker say to each other |
| `src/fixtures/` | The made-up kite shop the tests run on |

## License

MIT. See [LICENSE](LICENSE).
