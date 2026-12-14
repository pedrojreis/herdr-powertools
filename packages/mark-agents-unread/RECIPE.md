# Mark Agents Unread

Mark an idle agent unread when you want to return to its answer later. It moves to Done in the agents list, where it stays until you revisit it or it starts working again.

![An idle agent marked unread in the sidebar](preview.png)

## What you see

Keep the familiar Agents sidebar and its priority groups for agents that need attention, are done, are working or are idle. At the end of an idle row, use the existing status-dot space for a clickable ring. An unread agent takes the Done color. Show Pin or Unpin on hover. Offer Close on hover and in the row's menu for unpinned idle agents with a pane and no unread mark.

## How it behaves

Click the ring or right-click a row to mark it unread or read. Marking the currently focused agent leaves it marked until the user visits another pane and returns. New work clears the mark. Cmd+Alt+1 through 9 select the corresponding visible agents in list order. Keep Herdr's space grouping, priority sorting, pinning and sub-agent navigation. A pin or unpin shows at once for up to four seconds while `hc label <address> herdr.pinned=1|` is written, and reverts if the write fails.

Under an agent's row, its task list (OMP's todos, Claude Code's tasks or TodoWrite list, Codex's plan): whole for the focused agent and a blocked one, done tasks ticked and struck through, folded past 8 lines into "N earlier" (saying how many of those aren't done) and "N more"; one line with the current task for another working agent; a count chip ("2/5", "✓ 3/3") on the row that folds and unfolds it.

## Built from

Install `mods/mark-agents-unread/`, merge the package keys, and point the personal layout's existing `agents` block at `mark-agents-unread`. Read `agents()` and `focused()`, keep marks by terminal address in shared `agents.unread`, and publish the drawn order with `setAgentOrder()`. Reopen the mod with menu props for its row menu. The palette command `mark-agents-unread.toggle` acts on the focused agent.

## Watch out

Keep unread as a presentation state. Preserve the core's status and notifications. A popup temporarily taking focus does not count as visiting another pane. Allow ten seconds of readable layout on a reconnecting machine before dropping a missing agent's mark. Closing an idle agent ends its terminal.

Read the task lists from the agents' session logs with one `sh` run every 4 s while the window shows, with POSIX tools (`tac` or macOS's `tail -r`): the first read of a log takes its last matching complete lines from the end, since logs reach tens of MB; later reads only the complete lines appended, while the bytes before them are unchanged (OMP rewrites a log in place). Take the newest matching line that parses: OMP's tool start marker matches too. OMP's lists are its `todo` results and its `user_todo_edit` entries. Read an agent only while the harness it reports is the one Revive's label names. Find the session by the Revive mod's terminal labels: Claude Code's `revive.session` (its task files `~/.claude/tasks/<id>/*.json`, one per task: `id`, `subject`, `status`, joined; Claude Code deletes them once all are done, so else replay its transcript's TaskCreate results and TaskUpdate calls, or take its last TodoWrite), Codex's `revive.session` (`~/.codex/sessions/*/*/*/rollout-*-<id>.jsonl`), OMP's `revive.transcript`; honour `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. Without the labels show nothing. Skip agents on other machines.

## Done when

Mark the agent you are viewing, open another pane, and return. It stays in Done after the first click and returns to Idle on the visit back. The numbered shortcuts follow the order shown after marking or pinning a row.
