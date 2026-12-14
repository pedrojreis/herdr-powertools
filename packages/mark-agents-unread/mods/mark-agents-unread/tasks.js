// Agent tasks: the task list each coding agent keeps (OMP's todos, Claude Code's tasks, Codex's
// plan), drawn under the agent's row. `TaskReader` reads them, `TaskView` draws them.
//
// Reading: every 4 s while the window shows, one `sh` run looks at the log of every agent on this
// computer whose log it can find (task-data.js, `locate`). The first read of a log takes its last
// list, reading the file from its end (`tac`, or `tail -r` on macOS); after that only the complete
// lines appended since are read. OMP's logs reach tens of MB. Agents on other machines show no
// tasks.
//
// Drawing: the agent you are looking at, and one that needs you, show their whole list (folded past
// 8 lines: task-data.js, `windowed`); another agent shows one line, the task it is on, while it
// works, and only its count, on its row, once it is done. The count on the row folds and unfolds
// the list by hand; that choice lasts until the mod reloads.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, home, window, checking } from "herdr";
import { sh } from "./sh.js";
import { KINDS, kindOf, locate, nextState, readOutput, windowed, current, drawnStatus } from "./task-data.js";

const EVERY_MS = 4000;
// The home folder with forward slashes, as the script's globs want it on Windows too.
const homeDir = () => String(home() ?? "").replace(/\\/g, "/");

// Arguments: home, then per agent: key, needle, where (task-data.js, `locate`), last stamp.
// Prints one line per agent: `key \t same`, `key \t none`, or `key \t stamp \t line`, the stamp
// starting with `+` when only appended lines were read (an empty line then means nothing new).
// A log's stamp is `<end>|<path>`, where `end` is where its last complete line ends: a line still
// being written is read next time. A Claude Code session with task files prints them joined into a
// JSON array as its line, with their checksum as its stamp. Only POSIX tools, and `tac` or
// `tail -r` (macOS); `CLAUDE_CONFIG_DIR` and `CODEX_HOME` as Herdr's environment has them.
// Plain strings, not a template: the shell's ${...} would be read as JavaScript.
const SCRIPT = [
  "home=$1; shift",
  "c=${CLAUDE_CONFIG_DIR:-$home/.claude}; x=${CODEX_HOME:-$home/.codex}",
  "if command -v tac >/dev/null 2>&1; then rev() { tac -- \"$1\"; }; else rev() { tail -r -- \"$1\"; }; fi",
  "while [ $# -ge 4 ]; do",
  "  key=$1; pat=$2; f=$3; prev=$4; shift 4",
  "  case $f in",
  "    @claude:*)",
  "      id=${f#@claude:}; d=\"$c/tasks/$id\"",
  "      if ls \"$d\"/*.json >/dev/null 2>&1; then",
  "        stamp=\"t$(cat \"$d\"/*.json | cksum | tr ' ' .)|$d\"",
  "        if [ \"$stamp\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "        line=\"[$(for j in \"$d\"/*.json; do tr -d '\\r\\n' < \"$j\"; printf ','; done)\"",
  "        printf '%s\\t%s\\t%s]\\n' \"$key\" \"$stamp\" \"${line%,}\"; continue",
  "      fi",
  "      f=$(ls \"$c\"/projects/*/\"$id\".jsonl 2>/dev/null | head -n 1) ;;",
  "    @codex:*) f=$(ls \"$x\"/sessions/*/*/*/rollout-*-\"${f#@codex:}\".jsonl 2>/dev/null | head -n 1) ;;",
  "  esac",
  "  if [ -z \"$f\" ] || [ ! -f \"$f\" ]; then printf '%s\\tnone\\n' \"$key\"; continue; fi",
  "  size=$(wc -c < \"$f\" | tr -d ' ')",
  "  case $size in ''|*[!0-9]*) printf '%s\\tnone\\n' \"$key\"; continue ;; esac",
  "  end=$size; part=",
  "  if [ \"$size\" -gt 0 ] && [ \"$(tail -c 1 \"$f\" | od -An -tx1 | tr -d ' \\n')\" != 0a ]; then",
  "    end=$((size - $(tail -n 1 \"$f\" | wc -c | tr -d ' '))); part=1",
  "  fi",
  "  stamp=\"$end|$f\"",
  "  if [ \"$stamp\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "  was=${prev%%|*}",
  "  if [ \"${prev#*|}\" = \"$f\" ] && [ \"$was\" -le \"$end\" ] 2>/dev/null; then",
  "    line=$(tail -c +$((was + 1)) \"$f\" | head -c $((end - was)) | grep -F -- \"$pat\" | tail -n 1)",
  "    printf '%s\\t+%s\\t%s\\n' \"$key\" \"$stamp\" \"$line\"",
  "  elif [ -n \"$part\" ]; then",
  "    line=$(rev \"$f\" | tail -n +2 | grep -m 1 -F -- \"$pat\")",
  "    printf '%s\\t%s\\t%s\\n' \"$key\" \"$stamp\" \"$line\"",
  "  else",
  "    line=$(rev \"$f\" | grep -m 1 -F -- \"$pat\")",
  "    printf '%s\\t%s\\t%s\\n' \"$key\" \"$stamp\" \"$line\"",
  "  fi",
  "done",
].join("\n");

export class TaskReader {
  constructor() {
    this.lists = new Map(); // agent address -> [{ text, status }]
    this.stamps = new Map(); // agent address -> its log's stamp when last read
    this.busy = false;
  }

  // From `init`: reads now and every 4 s, while the window shows. Not in a check.
  start(cx) {
    if (checking()) return;
    const tick = (cx) => { if (window()?.visible !== false) this.poll(cx); };
    tick(cx);
    cx.timer.every(EVERY_MS, tick);
  }

  get(address) {
    return this.lists.get(address) ?? null;
  }

  // The agents whose log can be found: on this computer, of a harness that keeps tasks.
  wanted() {
    const terms = new Map(terminals().map((t) => [t.address, t]));
    const out = [];
    for (const a of agents()) {
      if (a.address.includes("/")) continue;
      const labels = terms.get(a.address)?.labels ?? {};
      const kind = kindOf(labels["revive.agent"] || a.app || a.program?.key);
      const where = kind && locate(kind, labels);
      if (where) out.push({ address: a.address, kind, where });
    }
    return out;
  }

  poll(cx) {
    if (this.busy) return;
    const want = this.wanted();
    const keep = new Set(want.map((w) => w.address));
    let dropped = false;
    for (const k of [...this.stamps.keys()]) if (!keep.has(k)) this.stamps.delete(k);
    for (const k of [...this.lists.keys()]) if (!keep.has(k)) { this.lists.delete(k); dropped = true; }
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
          const next = nextState(w.kind, this.stamps.get(w.address), v);
          if (next.stamp) this.stamps.set(w.address, next.stamp);
          else this.stamps.delete(w.address);
          if (next.tasks) { this.lists.set(w.address, next.tasks); changed = true; }
          else if (next.drop && this.lists.delete(w.address)) changed = true;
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
    // Begun, and the agent stopped before it finished (drawnStatus).
    if (status === "stopped") return slot.child(svg("mods/workspace-chrome/x.svg").size(11).text_color(t.muted));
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
        .child(this.glyph(t, drawnStatus(now.status, a.status)))
        .child(div().flex_1().min_w(0).truncate().child(say(now)))];
    }
    const view = windowed(tasks, this.all[a.address]);
    const line = (x) => {
      const st = drawnStatus(x.status, a.status);
      return h_flex()
        .h(22)
        .gap(7)
        .pr(8)
        .flex_none()
        .items_center()
        .text_size(12)
        .child(this.glyph(t, st))
        .child(div().flex_1().min_w(0).truncate()
          .text_color(st === "done" ? t.dim : st === "pending" || st === "stopped" ? t.muted : t.foreground)
          .when(st === "done", (el) => el.line_through())
          .child(say(x)));
    };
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
