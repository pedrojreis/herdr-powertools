# Agents Sidebar

See which agents need you and follow their tasks as they work. Group agents by priority or space, pin the ones you want to keep in view and mark idle agents unread to revisit their answers.

![Agents Sidebar with six agents grouped under Needs you, Done, Working and Idle](preview.png)

## What you see

Show the agent count and sort button beside **Agents**. Keep pinned agents first, then group the rest by priority (Needs you, Done, Working, Idle) or by space. Show each agent's tasks and helpers below its row. At the end of an idle row, use the existing status-dot space for a clickable ring. An unread agent takes the Done color. Show Pin or Unpin on hover. Offer Close on hover and in the row's menu for unpinned idle agents with a pane and no unread mark.

## How it behaves

Click a row to focus its agent. Cmd+Alt+1 through 9 select agents in list order. Click a group heading to fold it or an agent's icon to fold its helpers. A helper that needs attention forces its list open. A pin or unpin shows at once for up to four seconds while `hc label <address> herdr.pinned=1|` is written, and reverts if the write fails.

Cmd+Alt+P steps through agents needing attention, longest wait first, then finished and marked unread replies, newest first.

Click the ring or choose **Mark as unread** from an idle agent's menu. In the priority view, an unpinned idle agent moves to Done. Click the dot or choose **Mark as read** to clear the mark. It also clears when the user returns from another pane or the agent starts working again.

Show OMP's todos, Claude Code's tasks or TodoWrite list, and Codex's plan. Expand the list for the focused agent and any agent that needs attention. Tick and strike through completed tasks. Fold lists longer than eight lines into "N earlier" (including the unfinished count) and "N more". For other working agents, show only the current task. Click the count ("2/5", "✓ 3/3") to fold or expand the list. When `shared("powertools.features")?.agent_tasks` is false, read no logs and show no counts or lists.

## Built from

Install `mods/mark-agents-unread/`, merge the package keys, and point the personal layout's existing `agents` block at `mark-agents-unread`. Read `agents()` and `focused()`, keep marks by terminal address in shared `agents.unread`, and publish the drawn order with `setAgentOrder()`. Reopen the mod with `agentMenu` props for its row menu. Keep the row, the menu, the marks and the pins in files the Spaces sidebar ships too (`agent-row.js`, `agent-menu.js`, `unread.js`, `agent-pins.js`), so both draw the same rows. When the layout's `agents` option is `spaces`, the layout gives this block 0 px: draw nothing, set no agent order and read no tasks, but keep settling marks, writing pin requests and taking the toggle command. The palette command `mark-agents-unread.toggle` acts on the focused agent.

## Watch out

Keep unread as a presentation state. Preserve the core's status and notifications. A popup temporarily taking focus does not count as visiting another pane. Allow ten seconds of readable layout on a reconnecting machine before dropping a missing agent's mark. Closing an idle agent ends its terminal.

Poll local session logs every 4 s while the window shows. Batch reads through `sh` using system tools (`tac` or macOS's `tail -r`). Take the newest complete snapshot that parses, searching past matching start markers and errors. Start from the end; later search only complete lines appended to the same log while its cursor is still valid. Page the shell output when needed rather than limiting the search to a fixed number of matches. OMP's lists are its `todo` results and its `user_todo_edit` entries.

Match tasks to a local foreground session, never to the newest log in a project folder. Use Claude Code's `sessions/<pid>.json` record, the bundled `omp-tasks.ts` extension, or the bundled `codex-tasks.mjs` `SessionStart` hook. OMP and Codex write a Power Tools label only for their own terminal; Codex needs a foreground session launched with `--no-daemon` for terminal identity. If Windows reports PowerShell in front, use its unique direct agent child for Claude Code and for checking OMP's label, including the OMP process start time. If nothing identifies the session, show no tasks. Skip agents on other machines.

For Claude Code, prefer its task files under `tasks/<id>/` (one JSON file per task); after they're deleted, replay its transcript's matching TaskCreate results and TaskUpdate calls in order, or take its last TodoWrite. Codex reads its reported transcript or finds `sessions/*/*/*/rollout-*-<id>.jsonl` by ID. OMP reads the exact transcript the extension reports. Honor `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.

## Done when

Mark the agent you are viewing, open another pane, and return. It stays in Done after the first click and returns to Idle on the visit back. The numbered shortcuts follow the order shown after marking or pinning a row. Two agents working in the same folder show their own tasks. Starting a fresh session in the same terminal clears the previous checklist.
