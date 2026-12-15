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
- **Fold:** click the header. A folded folder shows how many spaces it holds, its folders' included, and a dot when one of them needs you or has an agent [marked unread](unread-agents.md).

A space's row also says what runs in it:

- **Color:** each space gets a color of its own. To choose another, right-click the space and open **Color**: six swatches, by pointer or with Left, Right and Enter.
- **Branch:** the repo and branch after the name, when they say something the name doesn't, with how far it is ahead and behind. Hover them for all of it.
- **Agents:** a number on the space's avatar counts its agents, in the color of the most urgent one (a ring when all are idle). An idle agent [marked unread](unread-agents.md) counts as done.
- **Containers.** The DDEV projects and Docker Compose stacks of the space’s project show as buttons at the row’s end, with a site icon for DDEV and a whale for Docker. Green means running. A Compose stack can be green after its required setup services finish successfully. Amber marks a partly running or unhealthy stack. Click a button to start or stop its stacks, or use the space menu for one stack at a time. A Compose-based dev container has its own button. Existing containers start with `start`, a stack that has never been started uses `up -d`, and stopping uses `stop`. Discovery uses `sh`, `find` and Unix-style paths, which limits native Windows support.

Turn off **Docker and DDEV in Spaces** in **[Power Tools Settings](powertools-settings.md) → Features** to stop scanning project folders and checking containers on every machine. The buttons and menu items disappear. Running containers keep running. To also skip Docker when the usage dashboard opens, turn off [Collect devcontainer usage](usage.md#collection) or disable Agent Usage.

Right-click a running local DDEV project for **Open site** and **Open Mailpit**. **Open Adminer** appears when DDEV reports a running Adminer service with a web address. Each link opens in your default browser at the URL DDEV reports for that project, including custom ports. Mailpit uses the project’s DDEV router.

## Agents under their spaces

In the Power Tools layout, **Settings → Look → Agents** chooses where agents are listed. **Separate list**, the default, keeps the [Agents list](unread-agents.md) under the spaces. **Under their spaces** drops that list and shows each space's agents right under it, each followed by its helpers.

An agent's row works as it does in the Agents list. Click it to go to the agent, and click its ring or dot to mark it unread or read. Hover it to pin it or, for an idle agent, close it. Right-click it for the same actions, with the key that marks the agent you're looking at. A pinned agent goes first among its space's agents. Click the agent's icon or the chevron on its row to fold its helpers. The **Helpers** option sets how they start, and your own folds are kept in both modes.

To fold a space's agents, click the chevron at the end of its row: it shows while the pointer is on the row, and stays while the agents are folded. The space's number still counts them, in the color of the most urgent one. The sidebar remembers which spaces are folded. `agent.next`, `agent.prev` and `agent.select:N` follow the order drawn: spaces from top to bottom, folded ones included, and pinned agents first within each space. On the rail, each space keeps its mark and its status glyph, and there are no agent rows.

[Agent tasks](unread-agents.md#agent-tasks) show in the Agents list only, for now.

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
