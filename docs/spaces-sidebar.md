# Spaces Sidebar

See each space’s branch, agents and containers, open local project tools, and group spaces into folders. A folder can hold folders of its own, drawn indented under it before its spaces. Spaces can also stay at the root.

![The Spaces sidebar with three folders, a space's branch, its containers and its agents, and the same folders folded](images/spaces-sidebar.webp)

*The sidebar: folders of spaces, with each space's branch, containers and agents, and the same folders folded to their counts. The names in the pictures are made up.*

Each machine has folders of its own, drawn under its header, and a folder holds only that machine's spaces.

- **Add a folder:** the folder button next to `+` in the Spaces header, or right-click the header or the empty area under the list: the folder goes on the machine of the space shown. Right-click a machine's header for a folder on that machine. For a folder inside another, right-click that folder: **New subfolder…**.
- **Move a space:** drag it onto a folder to put it in, onto a row to place it before or after that row, or under the list to take it out of every folder. Or right-click it: Move to, Out of folder, New folder.
- **Move a folder:** drag its header. Drop it on another folder's header to put it inside, or on that header's top edge to place it before. Or right-click it: **Move to** lists the folders it can go into, and **Top level** takes it out of every folder. A folder never goes into itself or a folder inside it.
- **New space in a folder:** the `+` on a folder's header, shown while the pointer is on it, makes a space in that machine's home folder and files it there. The folder menu’s **New space here** uses the same action. Both file the specific space they create.
- **Rename or remove a folder:** right-click it. Removing a folder hands its spaces and folders to the folder that held it, or leaves them at the root. Nothing is closed.
- **Fold:** click the header. A folded folder shows how many spaces it holds, its folders' included, and a warning when an agent needs you or has [unread work](unread-agents.md).

A space's row also says what runs in it:

- Each space gets a color automatically. [Choose a color or icon](#colors-and-icons) from its right-click menu.
- **Branch:** the repo and branch after the name, when they say something the name doesn't, with how far it is ahead and behind. Hover them for all of it.
- **Agents.** The number on the space's avatar counts its agents. Its color shows the most urgent status, with a ring for idle. An idle agent [marked unread](unread-agents.md) counts as done. When a helper needs you, the warning shows on the space, the rail and any folded folder above it. A helper without a pane leaves the count unchanged.
- **Containers.** The DDEV projects and Docker Compose stacks of the space’s project show as buttons at the row’s end, with a site icon for DDEV and a whale for Docker. Green means running. A Compose stack can be green after its required setup services finish successfully. Amber marks a partly running or unhealthy stack. Click a button to start or stop its stacks, or use the space menu for one stack at a time. A Compose-based dev container has its own button. Existing containers start with `start`, a stack that has never been started uses `up -d`, and stopping uses `stop`. Discovery uses `sh`, `find` and Unix-style paths, which limits native Windows support.

Turn off **Docker and DDEV in Spaces** in **[Power Tools Settings](powertools-settings.md) → Features** to stop scanning project folders and checking containers on every machine. The buttons and menu items disappear. Running containers keep running. To also skip Docker when the usage dashboard opens, turn off [Collect devcontainer usage](usage.md#collection) or disable Agent Usage.

Right-click a running local DDEV project for **Open site** and **Open Mailpit**. **Open Adminer** appears when DDEV reports a running Adminer service with a web address. Each link opens in your default browser at the URL DDEV reports for that project, including custom ports. Mailpit uses the project’s DDEV router.

## Colors and icons

Right-click a space, folder or subfolder. Pick a color or icon directly in the menu to change it immediately. Each row has seven choices, with recent colors and built-in icons first. Use Up and Down to select a row, Left and Right to move across it, and Enter to apply.

For more choices, open **Color & Icon…**. Click a color or icon to apply it immediately. The picker stays open so you can try combinations. **Done** or **Esc** closes it and keeps your changes. Each item keeps its own choices when moved or renamed. Icons and names line up at each folder depth. Folder colors affect only the icon and never pass to children.

![The sidebar and the Color & Icon dialog with a teal layers icon selected](images/space-appearance.webp)

- Pick one of 36 colors, drag the red, green and blue sliders to preview a color and release to apply it, or enter a six-digit color such as `#FF5733`.
- Browse 108 icons under **Symbols**, **Development** and **Tools**. Folder icons use the selected color. Space icons sit on a square filled with that color.
- Paste one emoji or a complete `<svg>…</svg>` into the same field. Line breaks in pasted SVG are preserved. **Choose file…** also accepts local SVG, PNG or JPEG files up to 2 MB. For both, use self-contained SVG without scripts, linked images or external resources. Herdr stores a copy on this computer and removes it when you replace the icon or remove its space or folder, once no other item uses it.
- Emoji and pictures keep their colors. For an SVG, click the tint option to match the folder color or contrast with the space’s tile.
- A chosen icon replaces the space’s dot or letter, including in the collapsed sidebar. **Default icon** restores the usual mark and keeps your color. **Reset to default** also restores automatic space coloring or the standard folder color.

## Agents under their spaces

In the Power Tools layout, **Settings → Look → Agents** chooses where agents are listed. **Separate list**, the default, keeps the [Agents Sidebar](unread-agents.md) below the spaces. **Under their spaces** shows each space's agents directly beneath it, each followed by its helpers.

Waiting agents and helpers show **Needs you**, or `!` when space is tight. A folded folder shows `!` when someone inside needs you. Finished and unread agents have a solid dot and a heavier name. A spinner means working and a ring means idle.

![The rate limits agent shows Needs you. The folded Lab folder shows an exclamation mark for a waiting helper.](images/agents-under-spaces.webp)

An agent's row works as it does in the Agents list. Click it to go to the agent, and click its ring or dot to mark it unread or read. Hover it to pin it or, for an idle agent, close it. Right-click it for the same actions, with the key that marks the agent you're looking at. A pinned agent goes first among its space's agents. Click the agent's icon or the chevron on its row to fold its helpers. The **Helpers** option sets how they start, and your own folds are kept in both modes.

Click the arrow at the end of a space’s row to hide or show its agents. The arrow stays visible whenever the space has agent rows. Docker and DDEV buttons line up whether or not a space has agents. The space's number still counts them, in the color of the most urgent one. The sidebar remembers which spaces are folded. `agent.next`, `agent.prev` and `agent.select:N` follow the order drawn: spaces from top to bottom, folded ones included, and pinned agents first within each space. On the rail, each space keeps its mark and its status glyph, and there are no agent rows.

[Agent tasks](unread-agents.md#agent-tasks) show here as they do in the Agents list: an agent's count on its row, and its list between its row and its helpers. A helper with a pane of its own shows its tasks under it. Turn them off with **Agent tasks** in [Power Tools Settings → Features](powertools-settings.md).

In a layout of your own, add the same `agents` option with its `set`, and keep a block of `mark-agents-unread` in it: in **Under their spaces**, that block is 0 px tall and draws nothing, but it still takes the unread key, settles the marks and writes the pins.

## Placement and order

Placement survives restarts. It is also remembered by project (the repo, else the folder), so the next space opened on a filed project lands in the same folder.

The real order of spaces follows the sidebar, so `space.next`, `space.prev` and `space.select:N` match what is drawn. With Herdr open on two computers, each screen keeps its own sidebar order and moves only the spaces whose place changed in it: on the other screen, the keys can then follow an order it does not draw.

A local space’s menu can open its project folder in an [external app](external-apps.md). It uses the repository’s top folder when the space is in a repository, and the space’s folder otherwise.

Three commands can be bound in `keys.json`: `spaces-sidebar.new-folder`, `spaces-sidebar.fold-all` and `spaces-sidebar.unfold-all`. They are also in the command palette (Cmd+Shift+P).

## Upgrading from Space Folders

Install the `spaces-sidebar` package. The current Power Tools layout already uses its new name. In a custom layout, change the Spaces block’s mod from `space-folders` to `spaces-sidebar`. Update the same prefix in any personal keyboard shortcuts. Your folders, project assignments and space order carry over automatically.

If you want to keep folded machine headers, move `data/space-folders` to `data/spaces-sidebar` in your Herdr home before first opening the new sidebar. Once your layouts and keys use the new name, you can remove the old mod.

---

[Back to the README](../README.md)
