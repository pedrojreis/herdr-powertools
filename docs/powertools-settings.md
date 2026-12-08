# Power Tools Settings

Open **Power Tools Settings…** from the command palette. Choose a section on the left. Escape or the close button dismisses the dialog.

![Power Tools Settings showing the External Apps section](images/powertools-settings.webp)

**External Apps** controls the local **Open in** menus in File Explorer, Project Search, and Spaces Sidebar. Enable a launcher with its switch. The up and down arrows change the order of enabled apps. Use the pencil to edit a custom launcher. The changes appear the next time you open a menu.

**Add launcher…** accepts a menu name, a unique ID, and the file or folder targets. For a command, enter each argument on its own line. You can also configure file extensions, search-match arguments, or a macOS bundle identifier. Editing a launcher here keeps its definitions for other operating systems. **Restore defaults…** asks before replacing the list with the built-in presets. [External app file format](external-apps.md)

**Quick Actions** lets you choose where agents save new scripts and how long a new background job can run. **Reset** restores the default script directory. Enter the timeout in minutes and click **Apply** or press Enter. The initial timeout is 30 minutes. The gear in the Quick Actions picker opens this section directly. [Quick Actions](quick-actions.md)

**Agent Usage** has a switch for each agent it reads, under **Agents**: Claude Code, Codex and GitHub Copilot CLI, each on by default. An agent turned off is not read on any machine, and the widget stops checking its limit; what was kept of it stays on disk for when it is back on. It also lets you turn off Docker discovery with **Collect devcontainer usage**. It is on by default and applies to this computer and all connected machines on the next Agent Usage refresh. Docker warnings in Agent Usage link directly to this section.

Under **Other models** are the models that aren't Anthropic's through Claude Code or OpenAI's through Codex (Copilot's calls on your own key are other models too, and need no choice), as Agent Usage's last collection found them, and the models you made a choice for. Each has **Auto**, **Other** and **Claude** (**Codex** on a model Codex ran), and its line says which agent ran it and what Auto decided. Choose **Other** for another vendor's model served under a Claude or OpenAI name: its tokens then leave that agent's dollars and weekly limit. Choose **Claude** or **Codex** for one of their models that a gateway serves under another name: it then counts under its agent, with the agent's cost and in its limit. **Show all** lists the models counted as Claude's or Codex's too.

**Price…** on a model counted as Other gives it its dollars. Enter the input and output price in USD per million tokens, and the cached input price when the vendor has one: without it, cached input costs the input price. The dollars are estimates, marked ≈ in Agent Usage. A model without a price shows its tokens and "no price". A price on a model counted as Claude's or Codex's is not used.

**Patterns** apply a choice, a price or both to every model whose name matches, with `*` for any characters, as in `qwen*` or `deepseek-*`. Type the pattern, then click **Other**, **Claude or Codex** or **Price…**. A pattern with only a price keeps **Auto** and prices the models Agent Usage finds. Matching ignores case. A model's own choice and price win over a pattern, and a longer pattern wins over a shorter one. Remove a pattern with its ×. An open Agent Usage collects again under new choices and prices. [Agent Usage](usage.md#where-the-figures-come-from)
