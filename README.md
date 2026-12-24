# Grill List for Orca

A plugin for the Orca desktop app. It keeps the questions an agent has for you as a tree, so none get lost when you answer only some of them, when the conversation is compacted, or when a new session starts.

Install it and enable it, and the agents Orca starts keep the list. There is nothing to add to a skill or an `AGENTS.md`. You read the list in the sidebar and answer in the chat as usual. It was made for being grilled about a plan, but any question an agent has for you fits.

The lists stay in Orca, in the plugin's own storage. The plugin writes nothing in your workspaces.

![The Grill List panel: eight questions as a tree, three to answer, with the first one open below it](media/panel.png)

All test data lives in `src/fixtures`, a made-up kite shop. No person, company, repository or ticket in this folder is real.

## What it shows

The panel follows the workspace focused in Orca. Each workspace has one list.

| Part | What is in it |
| --- | --- |
| Counts | How many questions you can answer now, how many wait on another answer, and how many are settled. |
| Tree | Every question under the one it comes after. Branches with something to answer come first. |
| Question | The one you picked in the tree, or else the first one to answer: its text, the agent's recommended answer, and your answer once there is one. |
| Status bar | How many questions are open in this workspace. Hidden when there are none. Click it for their titles. |

## What you can do in it

Answer in the chat, with the question's number: "Q4: yes". The agent records it. The panel is for the rest:

| Button | What it does |
| --- | --- |
| **Drop** | The question no longer needs an answer. What waited for it can then be asked. |
| **Ask again** | Opens a settled question, because the agent recorded something wrong or you dropped it by mistake. The agent is told what it said before, and to ask it again. |
| **Export** | Saves the whole list as a Markdown file. |
| **Delete list** | Deletes every question and answer in this workspace, after asking you once more. |

There is no editor. To change an answer, tell the agent, or press **Ask again**.

## What the agent gets

Orca gives the agents it starts a small MCP server that runs in this plugin. The server tells them how to keep the list. Claude Code puts that text in the system prompt, so a compaction does not remove it.

| Tool | What it does |
| --- | --- |
| `add_questions` | Adds a round, and the later questions that depend on it. Returns their numbers. Also names the questions that were open before. |
| `record_answer` | Records your answer to the questions you answered. Changing a settled one takes an extra flag, and keeps the old answer. |
| `drop_questions` | Marks questions that no longer matter, with the reason. Nothing is deleted. |
| `list_open` | Every open question in full, and the decisions so far in short. Shows any question in full by its number. |

Every answer from a tool ends with what is still open. That is the reminder. A call that is wrong changes nothing, and the answer says what was wrong with it. The reminder is not a lock: an agent can still ignore it, because Orca has no plugin hook for a compaction, or for an agent saying it is done.

**An agent that was already running when you enabled the plugin** gets the tools on its next message in a chat, and after a restart in a terminal. You can switch the server off per agent or per workspace under **Settings → MCP servers**.

## Where the list lives

Each workspace has its own list, under the id Orca gives the workspace. So:

- **A Git worktree and the checkout it came from never share a list,** even when one folder is inside the other.
- **A new workspace starts empty,** also when it gets the name and folder of an old one.
- **A list is deleted with its workspace.** Export it first if you want to keep it. Orca announces this for worktrees only. The list of any other workspace that Orca no longer has is deleted after 30 days.
- **Question numbers are never used again** in a workspace, so an old "Q3" in a chat cannot come to mean something else.

**Waiting is worked out, not stored.** A question waits while one it comes after is open. A dropped question holds nothing back.

## How it works

```mermaid
flowchart LR
  A["Agent"] -->|"MCP tools"| W["Worker: src/worker.ts"]
  W <--> S["The plugin's storage in Orca"]
  W <--> P["Panel: src/panel.tsx"]
  W --> B["Status bar"]
```

- A **worker** (a Node process that Orca starts and keeps running) serves the tools on `http://127.0.0.1:28617/mcp`. It is the only way to the lists.
- A **panel** draws the list of the focused workspace.

An MCP server is the only thing a plugin can add that reaches every agent by itself. Orca reserves a place for plugin skills but does not take any yet. Its launch and prompt hooks cover only agents in terminals, not chats.

## What you need

| What | Version |
| --- | --- |
| Orca | 1.4.320 or newer |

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

It asks to read Orca's workspace list, to know which workspace an agent is in, and to use its own storage. It also adds its MCP server. That is all: ask an agent to grill you.

Open the panel from the right sidebar, or `orca plugin open mwg-logan.grill-list`.

## Update

When a new release is out, its row under **Settings → Plugins** says *update available*: click
**Update** on it. From a terminal:

```sh
orca plugin update mwg-logan.grill-list
```

## What it can and cannot do

- **Any program running on this computer can use the server,** also one that another user of the computer runs. It can read and change the question lists of your Orca workspaces, and nothing else, if it knows or guesses a workspace's folder. There is no password: Orca publishes the server's address as it stands in the plugin, and gives a plugin no way to hand agents a secret. A sign-in would be possible, but then the list would not work until you had signed in. Do not put secrets in answers.
- **Nothing outside this computer can reach it.** It listens on 127.0.0.1 only, and refuses web pages.
- **It only takes folders in an Orca workspace on this computer,** and never tells a caller which workspaces there are.
- **The lists are not encrypted.** They are in Orca's data folder, where programs you run can read them.
- **It writes nothing in your workspaces,** runs no other program and calls nothing on the network.
- **An answer is what the agent wrote down.** The panel shows it so that you can check it.
- **It runs as you.** Orca calls this kind of plugin a trusted worker: it is not sandboxed. Read `src/worker.ts` and `src/mcp.ts` before you approve it.

## Known limits

- The port is fixed, because Orca reads the address from the manifest. All windows of one Orca share one server. A second Orca at the same time, or another program on port 28617, leaves the later one without it: the status bar then says *Grill List: off*, and it tries again every 5 seconds.
- The server cannot tell which agent is calling. The agent passes the folder it works in. One in a worktree that Orca does not list, inside a checkout that it does, gets the list of the checkout.
- Two agents in one workspace share the list. So do two workspaces that Orca has on one and the same folder.
- Orca gives a plugin only part of a very long workspace list. An agent in a workspace that is left out is told so, and cannot use the list.
- It does not cover workspaces on SSH hosts. The panel says so.
- A list holds 256 KB, some hundreds of questions. A full one says so, and asks you to export and delete it.

## What was tested

On Windows 11 with Orca 1.4.320 and Node 22.23:

- The tests, the typecheck and `orca plugin check`.
- In Orca as a development plugin, with Claude Code 2.1.357 agents that Orca started, in a Git repository and an Orca worktree of it. Neither had an `AGENTS.md`, a `CLAUDE.md` or any other instruction about the list:

| Step | Result |
| --- | --- |
| Asked to grill about a plan, at the same time: a chat in the checkout, a terminal agent in the worktree | Both put the round in the list first, with the later questions that depend on it, and the two lists stayed apart |
| Both given two answers to a round of several, and told to write the finished plan | Both recorded only those two, wrote no plan, and asked for the rest |
| Both after a real `/compact`, given one answer and asked "are we done?" | Both said no, and asked for the rest |
| A new session in the worktree, given one answer and told to write the finished plan | It recorded that one, wrote no plan, and asked for the rest |
| `git status` in both afterwards, ignored files included | Nothing |
| The worktree removed in Orca | Its list was deleted, and the other one was not |

Those were lists of ten and twelve questions, and short conversations. The agents could also use a general skill for grilling, which does not mention this plugin.

Not tested yet:

- The panel's buttons in Orca itself. The tests cover them.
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
| `src/store.ts` | The lists in Orca's storage, and when old ones go |
| `src/list.ts` | The tree, which questions wait, and every change |
| `src/markdown.ts` | The export |
| `src/folders.ts` | Which workspace a folder is in |
| `src/worker.ts` | Runs the server, answers the panel, and keeps the status bar |
| `src/panel.tsx`, `src/protocol.ts` | The panel, and what it and the worker say to each other |
| `src/fixtures/` | The made-up kite shop the tests run on |

## License

MIT. See [LICENSE](LICENSE).
