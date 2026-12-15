# Mark Agents Unread

Marks an idle agent as unread: it goes back under Done, with the done dot, as a reminder to look at it later.

![The Agents list grouped by Needs you, Done, Working and Idle, before and after an idle agent is marked unread](images/unread-agents.webp)

*The Agents list before and after: the idle agent marked unread goes under Done. The names in the pictures are made up.*

- **Mark as unread:** click the empty ring at the end of an idle agent's row, or right-click the row.
- **Mark as read:** click the same spot again, or right-click the row. It also happens by itself: when you open the agent again after having been somewhere else, and when the agent starts working.

- Hover over a row or right-click it to pin or unpin an agent. The row moves at once; if the pin can't be saved, it goes back. Close is available in both places for unpinned idle agents with no unread mark. Closing the pane ends its terminal.

Marking the agent you are looking at keeps it marked until you leave and come back. Herdr itself still sees the agent as idle, and so do the tab bar and the sounds. The [Spaces sidebar](spaces-sidebar.md) counts it as done, on its space's number and on a folded folder.

One command can be bound in `keys.json`: `mark-agents-unread.toggle` marks the agent you are looking at, or clears its mark. It is also in the command palette.

**Jump to an agent:** Cmd+Alt+1 to Cmd+Alt+9 go to the first to ninth agent, in the order the list draws them.

**Agents under their spaces:** in the Power Tools layout, **Settings → Look → Agents → Under their spaces** lists each space's agents in the [Spaces sidebar](spaces-sidebar.md#agents-under-their-spaces), under the space, in place of this list. The rows, the marks, pins, Close, the menu and the command work the same there, and the keys follow the order the sidebar draws.

## Agent tasks

The task list an agent keeps while it works shows under its row: OMP's todos (also when you edit them with `/todo`), Claude Code's tasks (TaskCreate, or the older TodoWrite list; a finished list stays, though Claude Code deletes its task files then, as it is rebuilt from the session's transcript) and Codex's plan.

- **The agent you are looking at, and one that needs you,** show the whole list: done tasks ticked and struck through, the one in progress with a spinner, the rest still to do. Past 8 lines the earliest tasks fold into "N earlier", which says how many of them aren't done (hover it to read them, click it for the whole list), and the end into "N more".
- **Any other agent** shows one line under its row while it works, the task it is on, and only its count on its row ("2/5", "✓ 3/3") once it is done.
- **The count on the row** shows or folds the list by hand.
- **A task the agent stopped in the middle of** shows a ✕: a log keeps it "in progress" after the agent was interrupted, so the spinner shows only while the agent works.

The sidebar reads local agents' own task lists every four seconds while Herdr's window is visible. If Power Tools cannot match an agent to a session, it shows no list rather than guessing by project folder.

### Set up task lists

- **Claude Code:** No setup. Start Claude Code in Herdr. The sidebar matches the foreground process to Claude's own session record. If you use `CLAUDE_CONFIG_DIR`, set it in the environment that starts both Herdr and Claude Code.
- **OMP:** Start OMP in Herdr with the bundled extension. It follows `/new`, `/resume`, and `/fork` without restarting OMP:

  ```sh
  omp --extension "$HOME/.config/herdr-app/mods/mark-agents-unread/omp-tasks.ts"
  ```

  With a custom Herdr home, use the installed extension's path instead. You can add the same arguments to your usual OMP launch command.
- **Codex:** Add the bundled hook below, then start `codex --no-daemon` in Herdr. The embedded server lets the hook verify which terminal owns the session. A shared daemon does not reliably have that terminal identity. If you use `CODEX_HOME`, set it in the environment that starts both Herdr and Codex: when Codex reports no transcript path, the sidebar looks for the session under that folder.

Add a `SessionStart` entry to `$CODEX_HOME/hooks.json` (`~/.codex/hooks.json` by default). Keep any existing hooks and add this handler to the array. Use the actual absolute path to the installed `codex-tasks.mjs`; forward slashes work on Windows too. `node` and `hc` must be on the hook's PATH.

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"/path/to/herdr-app/mods/mark-agents-unread/codex-tasks.mjs\""
          }
        ]
      }
    ]
  }
}
```

In Codex, open `/hooks` to review and trust the new hook, then restart with `codex --no-daemon`. Leave the hook synchronous so session changes are recorded in order. Codex may not report the session until you send the first prompt. If a launcher hides the foreground process, launch the native `codex` or `codex.exe` directly.

If both attempts to report a new session fail, the hook tries to clear the old checklist only when it can identify the new session and verify that the terminal label belongs to an earlier session of the same Codex process. If process lookup fails or Herdr's core cannot read or clear the label, the old checklist can remain until the next successful report.

On native Windows, Claude Code and OMP also work when Herdr reports PowerShell instead of the agent, as long as that shell has one identifiable agent child. If there are multiple direct agent children or an extra launcher hides the agent, launch the native agent directly. Restart an OMP session that was already running before the extension was installed or updated. Reading the lists requires Git for Windows.

Agents on other machines and Copilot CLI show no tasks. Claude Code loads task tools only when needed, and some models need `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in its environment (under `env` in Claude's `settings.json`). A helper agent with a pane of its own can show its tasks too. While names are hidden, tasks read "Task 1", "Task 2", and so on.

---

[Back to the README](../README.md)
