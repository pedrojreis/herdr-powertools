# Mark Agents Unread

Mark an idle agent unread when you want to return to its answer later. It moves to Done in the agents list, where it stays until you revisit it or it starts working again.

![An idle agent marked unread in the sidebar](preview.png)

## What you see

Keep the familiar Agents sidebar and its priority groups for agents that need attention, are done, are working or are idle. At the end of an idle row, use the existing status-dot space for a clickable ring. An unread agent takes the Done color. Show Pin or Unpin on hover. Offer Close on hover and in the row's menu for unpinned idle agents with a pane and no unread mark.

## How it behaves

Click the ring or right-click a row to mark it unread or read. Marking the currently focused agent leaves it marked until the user visits another pane and returns. New work clears the mark. Cmd+Alt+1 through 9 select the corresponding visible agents in list order. Keep Herdr's space grouping, priority sorting, pinning and sub-agent navigation. A pin or unpin shows at once for up to four seconds while `hc label <address> herdr.pinned=1|` is written, and reverts if the write fails.

Under an agent's row, its task list (OMP's todos, Claude Code's tasks or TodoWrite list, Codex's plan): whole for the focused agent and a blocked one, done tasks ticked and struck through, folded past 8 lines into "N earlier" (saying how many of those aren't done) and "N more"; one line with the current task for another working agent; a count chip ("2/5", "✓ 3/3") on the row that folds and unfolds it.

## Built from

Install `mods/mark-agents-unread/`, merge the package keys, and point the personal layout's existing `agents` block at `mark-agents-unread`. Read `agents()` and `focused()`, keep marks by terminal address in shared `agents.unread`, and publish the drawn order with `setAgentOrder()`. Reopen the mod with `agentMenu` props for its row menu. Keep the row, the menu, the marks and the pins in files the Spaces sidebar ships too (`agent-row.js`, `agent-menu.js`, `unread.js`, `agent-pins.js`), so both draw the same rows. When the layout's `agents` option is `spaces`, the layout gives this block 0 px: draw nothing, set no agent order and read no tasks, but keep settling marks, writing pin requests and taking the toggle command. The palette command `mark-agents-unread.toggle` acts on the focused agent.

## Watch out

Keep unread as a presentation state. Preserve the core's status and notifications. A popup temporarily taking focus does not count as visiting another pane. Allow ten seconds of readable layout on a reconnecting machine before dropping a missing agent's mark. Closing an idle agent ends its terminal.

Poll local session logs every 4 s while the window shows. Batch reads through `sh` using system tools (`tac` or macOS's `tail -r`). Take the newest complete snapshot that parses, searching past matching start markers and errors. Start from the end; later search only complete lines appended to the same log while its cursor is still valid. Page the shell output when needed rather than limiting the search to a fixed number of matches. OMP's lists are its `todo` results and its `user_todo_edit` entries.

Match tasks to a local foreground session, never to the newest log in a project folder. Use Claude Code's `sessions/<pid>.json` record, the bundled `omp-tasks.ts` extension, or the bundled `codex-tasks.mjs` `SessionStart` hook. OMP and Codex write a Power Tools label only for their own terminal; Codex needs a foreground session launched with `--no-daemon` for terminal identity. If Windows reports PowerShell in front, use its unique direct agent child for Claude Code and for checking OMP's label, including the OMP process start time. If nothing identifies the session, show no tasks. Skip agents on other machines.

For Claude Code, prefer its task files under `tasks/<id>/` (one JSON file per task); after they're deleted, replay its transcript's matching TaskCreate results and TaskUpdate calls in order, or take its last TodoWrite. Codex reads its reported transcript or finds `sessions/*/*/*/rollout-*-<id>.jsonl` by ID. OMP reads the exact transcript the extension reports. Honor `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.

## Done when

Mark the agent you are viewing, open another pane, and return. It stays in Done after the first click and returns to Idle on the visit back. The numbered shortcuts follow the order shown after marking or pinning a row. Two agents working in the same folder show their own tasks. Starting a fresh session in the same terminal clears the previous checklist.
