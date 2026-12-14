// Agent tasks: the task list each coding agent keeps (OMP's todos, Claude Code's TodoWrite, Codex's
// plan), drawn under the agent's row. `TaskReader` reads them, `TaskView` draws them.
//
// Reading: every 4 s while the window shows, one `sh` run looks at the log of every agent on this
// computer whose log it can find (task-data.js, `locate`). It reads a log again only when its size
// changed, and then only its last list, reading the file from its end (`tac | grep -m 1`): OMP's
// logs reach tens of MB. Agents on other machines show no tasks.
//
// Drawing: the agent you are looking at, and one that needs you, show their whole list (folded past
// 8 lines: task-data.js, `windowed`); another agent shows one line, the task it is on, while it
// works, and only its count, on its row, once it is done. The count on the row folds and unfolds
// the list by hand; that choice lasts until the mod reloads.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, home, window, checking } from "herdr";
import { sh } from "./sh.js";
import { KINDS, kindOf, locate, parse, readOutput, windowed, current } from "./task-data.js";

const EVERY_MS = 4000;
// The home folder with forward slashes, as the script's globs want it on Windows too.
const homeDir = () => String(home() ?? "").replace(/\\/g, "/");

// Arguments: home, then per agent: key, needle, where (task-data.js, `locate`), last stamp.
// A Claude Code session with task files prints them, joined into a JSON array, as its line.
// Prints one line per agent: `key \t same`, `key \t none` or `key \t size|path \t line`.
// Plain strings, not a template: the shell's ${...} would be read as JavaScript.
const SCRIPT = [
  "home=$1; shift",
  "while [ $# -ge 4 ]; do",
  "  key=$1; pat=$2; f=$3; prev=$4; shift 4",
  "  case $f in",
  "    @claude:*)",
  "      id=${f#@claude:}; d=\"$home/.claude/tasks/$id\"",
  "      if ls \"$d\"/*.json >/dev/null 2>&1; then",
  "        stamp=\"$(cat \"$d\"/*.json | cksum)|$d\"",
  "        if [ \"$stamp\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "        line=\"[$(for j in \"$d\"/*.json; do tr -d '\\r\\n' < \"$j\"; printf ','; done)\"",
  "        printf '%s\\t%s\\t%s]\\n' \"$key\" \"$stamp\" \"${line%,}\"; continue",
  "      fi",
  "      f=$(ls \"$home\"/.claude/projects/*/\"$id\".jsonl 2>/dev/null | head -n 1) ;;",
  "    @latest:*) f=$(ls -t \"${f#@latest:}\"/*.jsonl 2>/dev/null | head -n 1) ;;",
  "  esac",
  "  if [ -z \"$f\" ] || [ ! -f \"$f\" ]; then printf '%s\\tnone\\n' \"$key\"; continue; fi",
  "  stamp=\"$(stat -c %s -- \"$f\")|$f\"",
  "  if [ \"$stamp\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "  line=$(tac -- \"$f\" | grep -m 1 -F -- \"$pat\")",
  "  printf '%s\\t%s\\t%s\\n' \"$key\" \"$stamp\" \"$line\"",
  "done",
].join("\n");

export class TaskReader {
  constructor() {
    this.lists = new Map(); // agent address -> [{ text, status }]
    this.stamps = new Map(); // agent address -> its log's size and path when last read
    this.busy = false;
  }

  // From `init`: reads now, then every 4 s while the window shows. Not in a check.
  start(cx) {
    if (checking()) return;
    this.poll(cx);
    cx.timer.every(EVERY_MS, (cx) => { if (window()?.visible !== false) this.poll(cx); });
  }

  get(address) {
    return this.lists.get(address) ?? null;
  }

  // The agents whose log can be found: on this computer, of a harness that keeps tasks.
  wanted() {
    const terms = new Map(terminals().map((t) => [t.address, t]));
    const root = homeDir();
    const items = [];
    for (const a of agents()) {
      if (a.address.includes("/")) continue;
      const term = terms.get(a.address);
      const labels = term?.labels ?? {};
      const kind = kindOf(labels["revive.agent"] || a.app || a.program?.key);
      if (kind) items.push({ a, kind, labels, cwd: term?.cwd ?? null });
    }
    const perFolder = new Map();
    for (const x of items) if (x.kind === "omp" && x.cwd) perFolder.set(x.cwd, (perFolder.get(x.cwd) ?? 0) + 1);
    return items
      .map((x) => ({ address: x.a.address, kind: x.kind, where: locate(x.kind, x.labels, x.cwd, root, perFolder.get(x.cwd) === 1) }))
      .filter((w) => w.where);
  }

  poll(cx) {
    if (this.busy) return;
    const want = this.wanted();
    const keep = new Set(want.map((w) => w.address));
    let dropped = false;
    for (const k of [...this.lists.keys()]) if (!keep.has(k)) { this.lists.delete(k); this.stamps.delete(k); dropped = true; }
    if (!want.length) { if (dropped) cx.notify(); return; }
    this.busy = true;
    const args = [homeDir(), ...want.flatMap((w) => [w.address, KINDS[w.kind].needle, w.where, this.stamps.get(w.address) ?? "-"])];
    cx.spawn(async (cx) => {
      let changed = dropped;
      try {
        const r = await sh(["-c", SCRIPT, "sh", ...args], { timeout: 20000 });
        const out = readOutput(r.stdout ?? "");
        for (const w of want) {
          const v = out.get(w.address);
          if (v === undefined || v === "same") continue;
          if (v === "none") {
            this.stamps.delete(w.address);
            if (this.lists.delete(w.address)) changed = true;
            continue;
          }
          this.stamps.set(w.address, v.stamp);
          const tasks = parse(w.kind, v.line);
          if (tasks) { this.lists.set(w.address, tasks); changed = true; }
          // A new log with no list yet (a new session in the same terminal): its old list goes.
          else if (!v.line && this.lists.delete(w.address)) changed = true;
        }
      } catch { /* no shell, or it timed out: try again next time */ }
      this.busy = false;
      if (changed) cx.notify();
    });
  }
}

export class TaskView {
  constructor() {
    this.open = {}; // agent address -> shown (true) or folded (false), as clicked
    this.all = {}; // agent address -> the whole list asked for
  }

  isOpen(a, tasks) {
    return Boolean(tasks?.length) && (this.open[a.address] ?? (a.focused || a.status === "blocked"));
  }

  // On the agent's row: "2/5" and the fold chevron, or "✓ 3/3" once all are done.
  chip(t, a, tasks) {
    if (!tasks?.length) return null;
    const open = this.isOpen(a, tasks);
    const done = tasks.filter((x) => x.status === "done").length;
    const all = done === tasks.length;
    return h_flex()
      .id(`tasks-chip-${a.address}`)
      .h(18)
      .px(3)
      .gap(2)
      .rounded(4)
      .flex_none()
      .items_center()
      .text_size(11)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`${done} of ${tasks.length} tasks done. Click to ${open ? "fold" : "show"} them.`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.open[a.address] = !open;
        cx.notify();
      })
      .when(all, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(10).flex_none().text_color(t.ansi2)))
      .child(`${done}/${tasks.length}`)
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(10).flex_none());
  }

  glyph(t, status) {
    const slot = h_flex().w(12).flex_none().items_center().justify_center();
    if (status === "done") return slot.child(svg("mods/workspace-chrome/check.svg").size(11).text_color(t.ansi2));
    if (status === "active") return slot.child(svg("mods/workspace-chrome/spinner.svg").size(10).text_color(t.working).spin(900));
    if (status === "blocked") return slot.child(div().size(7).rounded(2).bg(t.blocked));
    return slot.child(div().size(9).rounded(2).border_1().border_color(t.dim));
  }

  // The rows under the agent's row. `indent`: where the row's icon starts; `hidden`: hide names
  // is on, and a task's words could tell what the work is.
  rows(t, a, tasks, { indent = 8, hidden = false } = {}) {
    if (!tasks?.length) return [];
    const say = (x) => (hidden ? `Task ${tasks.indexOf(x) + 1}` : x.text);
    if (!this.isOpen(a, tasks)) {
      const now = current(tasks);
      if (!now || a.status === "idle" || a.status === "done") return [];
      return [h_flex()
        .id(`tasks-now-${a.address}`)
        .h(20)
        .mt(-3)
        .pl(indent + 22)
        .pr(8)
        .gap(6)
        .flex_none()
        .items_center()
        .text_size(11.5)
        .text_color(t.muted)
        .child(this.glyph(t, now.status))
        .child(div().flex_1().min_w(0).truncate().child(say(now)))];
    }
    const view = windowed(tasks, this.all[a.address]);
    const line = (x) => h_flex()
      .h(22)
      .gap(7)
      .pr(8)
      .flex_none()
      .items_center()
      .text_size(12)
      .child(this.glyph(t, x.status))
      .child(div().flex_1().min_w(0).truncate()
        .text_color(x.status === "done" ? t.dim : x.status === "pending" ? t.muted : t.foreground)
        .when(x.status === "done", (el) => el.line_through())
        .child(say(x)));
    const more = (id, text, tip) => h_flex()
      .id(`tasks-${id}-${a.address}`)
      .h(22)
      .gap(7)
      .pr(8)
      .flex_none()
      .items_center()
      .text_size(12)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.all[a.address] = !this.all[a.address];
        cx.notify();
      })
      .child(div().w(12).flex_none())
      .child(text);
    const earlier = tasks.slice(0, view.earlier);
    return [v_flex()
      .id(`tasks-${a.address}`)
      .ml(indent + 7)
      .mb(4)
      .pl(8)
      .flex_none()
      .border_l(1)
      .border_color(t.border)
      .when(view.earlier > 0, (el) => el.child(more("earlier", `${view.earlier} earlier`, hidden ? null : earlier.map((x) => `✓ ${x.text}`).join("\n"))))
      .children(view.shown.map(line))
      .when(view.more > 0, (el) => el.child(more("more", `${view.more} more…`)))
      .when(Boolean(this.all[a.address]) && tasks.length > 8, (el) => el.child(more("less", "Show less")))];
  }
}
