// Agents under their space, while the layout's Agents option is "spaces" (`under()`): each space row
// is followed by its agents, and each agent by its live helpers. The rows are the agents list's
// (agent-row.js, the same file as in mark-agents-unread), so they look and act the same: the mark
// toggles unread, a hovered row pins and closes, the icon and the chevron fold the helpers, and a
// right-click opens agent-menu.js as this mod's popup.
//
// The agents list stays in the layout in a 0 px block (the option's `set`): it settles the unread
// marks, writes the pins asked for here (agent-pins.js) and takes `mark-agents-unread.toggle`. This
// file only reads those, sets the agent order (pinned agents first in each space, spaces in sidebar
// order) and keeps which spaces have their agents folded, in localStorage `agents.folded`.

import { agents, terminals, panes, spaces, focused, layoutOptions, machines } from "herdr";
import { tree, labelsOf, nameUnder, helperChoices, helpersOf, agentRow, subRow, RANK } from "./agent-row.js";
import { openAgentMenu } from "./agent-menu.js";
import { marks } from "./unread.js";
import * as pins from "./agent-pins.js";
import * as alias from "./alias.js";
import { hidden as namesHidden } from "./names.js";

const MOD = "spaces-sidebar";
const FOLDED = "agents.folded";

export const under = () => layoutOptions().agents === "spaces";

// An agent as the rows draw it: a pin just asked for shows at once, and an idle agent marked unread
// reads as done. `unread`: marks().
export const drawnStatus = (a, unread) => (a.status === "idle" && unread[a.address] ? "done" : a.status);

// The most urgent of a space's agents, an unread one counting as done; null with none.
// `bySpace`: space id -> its agents (agents()), `unread`: marks().
export function urgency(id, bySpace, unread) {
  let top = null;
  for (const a of bySpace.get(id) ?? []) {
    const s = drawnStatus(a, unread);
    if ((RANK[s] ?? 0) > (RANK[top] ?? 0)) top = s;
  }
  return top;
}

// The agents grouped by space, in the order of `list` with pinned ones first, leaving out kept
// helpers (a helper with a pane is in agents() too): its parent's tree draws it. A pinned one keeps
// its own row too, as in the agents list.
// `all`: terminals(). Exported for the tests.
export function bySpace(list, all) {
  const nested = new Set(list.flatMap((a) => tree(all, a.address).map((s) => s.t.address)));
  const out = new Map();
  for (const a of list) {
    if (!a.pinned && nested.has(a.address)) continue;
    if (!out.has(a.space)) out.set(a.space, []);
    out.get(a.space).push(a);
  }
  for (const [id, own] of out) out.set(id, [...own.filter((a) => a.pinned), ...own.filter((a) => !a.pinned)]);
  return out;
}

// The agent order (setAgentOrder()): every space's agents, the spaces in `order` (the order this
// sidebar draws, which another screen's moves can leave apart from spaces()), then those of spaces
// not listed there. Folded or not.
export function agentOrder(groups, order) {
  const seen = new Set(order);
  return [...order, ...[...groups.keys()].filter((id) => !seen.has(id))].flatMap((id) => (groups.get(id) ?? []).map((a) => a.address));
}

export class UnderSpaces {
  constructor() {
    this.hovered = null;
    try { this.folded = new Set(JSON.parse(localStorage.getItem(FOLDED) ?? "[]")); } catch { this.folded = new Set(); }
  }

  // Once per render, before the rows.
  prepare() {
    const now = Date.now();
    const unread = marks();
    const raw = pins.drawn(agents());
    this.now = now;
    this.list = raw.map((a) => (a.status === "idle" && unread[a.address] ? { ...a, status: "done", unread: true } : a));
    this.listed = new Map(this.list.map((a) => [a.address, a.status]));
    this.all = terminals();
    this.groups = bySpace(this.list, this.all);
    this.labelOf = labelsOf(this.list, panes(), spaces());
    this.choices = helperChoices();
    this.shown = focused()?.agent ?? null;
    this.hidden = namesHidden();
  }

  // Wakes this view once the instant look of a pin still unwritten has ended (agent-pins.js): the
  // agents list's own wake redraws only that list. The request stays, for the list to write.
  wake(cx) {
    const at = pins.nextExpiry();
    if (at === null || at === this.pinWake) return;
    this.pinWake = at;
    cx.spawn(async (cx) => {
      await cx.sleep(Math.max(0, at - Date.now()) + 20);
      cx.notify();
    });
  }

  count(id) {
    return this.groups?.get(id)?.length ?? 0;
  }

  isFolded(id) {
    return this.folded.has(id);
  }

  toggle(id) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem(FOLDED, JSON.stringify([...this.folded]));
  }

  // Folds of spaces that are gone, once every machine's layout is readable (a space may only be
  // unlisted while its layout loads).
  prune(sp) {
    if (!this.folded.size || !machines().every((m) => m.layout === "ready")) return;
    const ids = new Set(sp.map((s) => s.id));
    const kept = [...this.folded].filter((id) => ids.has(id));
    if (kept.length === this.folded.size) return;
    this.folded = new Set(kept);
    localStorage.setItem(FOLDED, JSON.stringify(kept));
  }

  // The rows under space `id`, `pl` in: lined up with the space's name.
  rows(t, id, pl) {
    if (this.folded.has(id)) return [];
    return (this.groups?.get(id) ?? []).flatMap((a) => {
      const subs = tree(this.all, a.address);
      const helpers = helpersOf(a, subs, this.listed, this.choices);
      const r = this.row(t, a, pl, subs, helpers);
      if (helpers.folded) return [r];
      return [r, ...subs.map((s) => subRow(t, s, { listed: this.listed, shown: this.shown, hidden: this.hidden, pl: pl + 4 }))];
    });
  }

  row(t, a, pl, subs, helpers) {
    const { label, more } = this.labelOf(a);
    const name = nameUnder({ label, more }, a);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const hidden = this.hidden;
    const shownMore = hidden && more ? alias.label(more, a.program?.name) : more;
    const shownMachine = hidden && machine ? alias.machine(machine) : machine;
    return agentRow(t, a, {
      name: hidden ? alias.label(name, a.program?.name) : name,
      machine: shownMachine,
      tip: [shownMore, shownMachine].filter(Boolean).join(" · "),
      when: typeof a.since === "number" ? Math.min(a.since, this.now) : 0,
      now: this.now,
      hovered: this.hovered === a.address,
      setHovered: (h) => { this.hovered = h; },
      onMenu: (a) => openAgentMenu(MOD, a),
      subs,
      helpers,
      listed: this.listed,
      pl,
    });
  }
}
