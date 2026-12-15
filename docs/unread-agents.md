# Mark Agents Unread

Marks an idle agent as unread: it goes back under Done, with the done dot, as a reminder to look at it later.

![The Agents list grouped by Needs you, Done, Working and Idle, before and after an idle agent is marked unread](images/unread-agents.webp)

*The Agents list before and after: the idle agent marked unread goes under Done. The names in the pictures are made up.*

- **Mark as unread:** click the empty ring at the end of an idle agent's row, or right-click the row.
- **Mark as read:** click the same spot again, or right-click the row. It also happens by itself: when you open the agent again after having been somewhere else, and when the agent starts working.

- Hover over a row or right-click it to pin or unpin an agent. The row moves at once; if the pin can't be saved, it goes back. Close is available in both places for unpinned idle agents with no unread mark. Closing the pane ends its terminal.

Marking the agent you are looking at keeps it marked until you leave and come back. The mark lives in the list only: the tab bar and the spaces sidebar still show the agent as idle.

One command can be bound in `keys.json`: `mark-agents-unread.toggle` marks the agent you are looking at, or clears its mark. It is also in the command palette.

**Jump to an agent:** Cmd+Alt+1 to Cmd+Alt+9 go to the first to ninth agent, in the order the list draws them.

## Agent tasks

The task list an agent keeps while it works shows under its row: OMP's todos (also when you edit them with `/todo`), Claude Code's tasks (TaskCreate, or the older TodoWrite list; a finished list stays, though Claude Code deletes its task files then, as it is rebuilt from the session's transcript) and Codex's plan.

- **The agent you are looking at, and one that needs you,** show the whole list: done tasks ticked and struck through, the one in progress with a spinner, the rest still to do. Past 8 lines the earliest tasks fold into "N earlier", which says how many of them aren't done (hover it to read them, click it for the whole list), and the end into "N more".
- **Any other agent** shows one line under its row while it works, the task it is on, and only its count on its row ("2/5", "✓ 3/3") once it is done.
- **The count on the row** shows or folds the list by hand.
- **A task the agent stopped in the middle of** shows a ✕: a log keeps it "in progress" after the agent was interrupted, so the spinner shows only while the agent works.

The lists are read from the agents' own session logs on this computer, every 4 seconds while Herdr's window shows. The Revive mod (from the Herdr gallery) leaves labels on the terminal that locate its log. Tasks don't show without those labels or when the labels still name a different harness than the one the agent currently reports.

Claude Code's and Codex's folders are found where Herdr's environment says (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), else in your home folder. Agents on other machines, and Copilot CLI (which keeps its list in a database), show no tasks. Claude Code offers its task tools to some models only with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in its environment (in its `settings.json`, `"env"`), and loads them only when it decides a job needs them, so many Claude sessions keep no list. A helper agent with a pane of its own shows its tasks under its row too. On Windows reading the logs takes Git for Windows. While names are hidden a task reads "Task 1", "Task 2".

---

[Back to the README](../README.md)
