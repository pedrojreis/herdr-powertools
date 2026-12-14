// Agent tasks: the task list each coding agent keeps (OMP's todos, Claude Code's tasks, Codex's
// plan), drawn under the agent's row. `TaskReader` reads them, `TaskView` draws them.
//
// Reading: every 4 s while the window shows, one `sh` run looks at the log of every agent on this
// computer whose log it can find (task-data.js, `locate`). The first read of a log takes its last
// lists, reading the file from its end (`tac`, or `tail -r` on macOS); after that only the
// complete lines appended since are read, while the bytes before them are unchanged. OMP's logs reach tens of MB. Agents on other machines show no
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
import { KINDS, kindOf, locate, nextState, readOutput, windowed, earlier, current, drawnStatus } from "./task-data.js";

const EVERY_MS = 4000;
// The home folder with forward slashes, as the script's globs want it on Windows too.
const homeDir = () => String(home() ?? "").replace(/\\/g, "/");

// Arguments: home, the omp, claude and codex needles (each a newline-separated list of fixed
// strings: a line holding any of them may hold a list), then per agent: key, kind, where
// (task-data.js, `locate`), and the first two fields of its last stamp (or `-`).
// Prints one line per agent: `key \t same`, `key \t none`, or `key \t stamp \t lines`, where
// `lines` are up to 5 matching log lines in log order, tab-separated (JSON lines hold no raw tab):
// the reader takes the newest one that parses, as a tool's start marker or an error result also
// matches. The stamp starts with `+` when only appended lines were read.
// A log's stamp is `<end>|<sig>|<path>`: `end` is where its last complete line ends, found within
// the bytes counted (a line still being written, or one finished after the count, is read next
// time), and `sig` the checksum of the 64 bytes before `end`. A log is read on from `end` only
// while the bytes before it are unchanged: a log rewritten in place, at any size, is read whole.
// A Claude Code session with task files prints them joined into a JSON array, stamped
// `t<checksum>||<folder>`; without them (Claude Code deletes them once all are done), every
// matching line of its transcript from the start, as the list is rebuilt from them all
// (task-data.js, `replayClaude`). Only POSIX tools, and `tac` or `tail -r` (macOS);
// `CLAUDE_CONFIG_DIR` and `CODEX_HOME` as Herdr's environment has them.
// Plain strings, not a template: the shell's ${...} would be read as JavaScript.
const SCRIPT = [
  "home=$1; po=$2; pc=$3; px=$4; shift 4; T=$(printf '\\t')",
  "c=${CLAUDE_CONFIG_DIR:-$home/.claude}; x=${CODEX_HOME:-$home/.codex}",
  "if command -v tac >/dev/null 2>&1; then rev() { tac \"$@\"; }; else rev() { tail -r \"$@\"; }; fi",
  // Bytes [from, to) of $f; the checksum of the 64 before `n`.
  "range() { tail -c +$(($1 + 1)) \"$f\" | head -c $(($2 - $1)); }",
  "sig() { if [ \"$1\" -le 0 ]; then echo 0; else s=$(($1 - 64)); [ $s -lt 0 ] && s=0; range $s $1 | cksum | tr ' ' .; fi; }",
  "out() { printf '%s\\t%s\\t%s\\n' \"$key\" \"$1\" \"$(tr '\\n' \"$T\" | sed \"s/$T\\$//\")\"; }",
  "while [ $# -ge 4 ]; do",
  "  key=$1; kind=$2; f=$3; prev=$4; all=; shift 4",
  "  case $kind in omp) pat=$po ;; claude) pat=$pc ;; *) pat=$px ;; esac",
  "  case $f in",
  "    @claude:*)",
  "      id=${f#@claude:}; d=\"$c/tasks/$id\"",
  "      if ls \"$d\"/*.json >/dev/null 2>&1; then",
  "        s=\"t$(cat \"$d\"/*.json | cksum | tr ' ' .)|\"",
  "        if [ \"$s\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "        line=\"[$(for j in \"$d\"/*.json; do tr -d '\\r\\n\\t' < \"$j\"; printf ','; done)\"",
  "        printf '%s\\t%s|%s\\t%s]\\n' \"$key\" \"$s\" \"$d\" \"${line%,}\"; continue",
  "      fi",
  "      f=$(ls \"$c\"/projects/*/\"$id\".jsonl 2>/dev/null | head -n 1); all=1 ;;",
  "    @codex:*) f=$(ls \"$x\"/sessions/*/*/*/rollout-*-\"${f#@codex:}\".jsonl 2>/dev/null | head -n 1) ;;",
  "  esac",
  "  if [ -z \"$f\" ] || [ ! -f \"$f\" ]; then printf '%s\\tnone\\n' \"$key\"; continue; fi",
  "  size=$(wc -c < \"$f\" | tr -d ' ')",
  "  case $size in ''|*[!0-9]*) printf '%s\\tnone\\n' \"$key\"; continue ;; esac",
  // Read on from the last end only while the bytes before it are as they were.
  "  was=${prev%%|*}; inc=; from=0",
  "  case $was in ''|*[!0-9]*) ;; *) if [ \"$was\" -le \"$size\" ] && [ \"$(sig \"$was\")\" = \"${prev#*|}\" ]; then inc=1; from=$was; fi ;; esac",
  // The end of the last complete line among the bytes counted, not the file as it is now.
  "  end=$size",
  "  if [ \"$size\" -gt 0 ] && [ \"$(range $((size - 1)) \"$size\" | od -An -tx1 | tr -d ' \\n')\" != 0a ]; then",
  "    end=$((size - $(range \"$from\" \"$size\" | tail -n 1 | wc -c | tr -d ' ')))",
  "  fi",
  "  s=\"$end|$(sig \"$end\")\"",
  "  if [ \"$s\" = \"$prev\" ]; then printf '%s\\tsame\\n' \"$key\"; continue; fi",
  "  if [ -n \"$all\" ]; then head -c \"$end\" \"$f\" | grep -F -- \"$pat\" | tail -n 2000 | out \"$s|$f\"",
  "  elif [ -n \"$inc\" ]; then range \"$was\" \"$end\" | grep -F -- \"$pat\" | tail -n 5 | out \"+$s|$f\"",
  "  elif [ \"$end\" = \"$size\" ]; then rev \"$f\" | grep -m 5 -F -- \"$pat\" | rev | out \"$s|$f\"",
  "  else head -c \"$end\" \"$f\" | rev | grep -m 5 -F -- \"$pat\" | rev | out \"$s|$f\"",
  "  fi",
  "done",
].join("\n");

// Windows starts no program whose command line passes 32,767 characters: the agents are read in
// as many runs as keep each well under it.
const MAX_ARGS = 20000;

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

  // The agents whose log can be found: on this computer, of a harness that keeps tasks, and running
  // the harness Revive's labels are about (a label left by an agent that quit names another one's
  // session).
  wanted() {
    const terms = new Map(terminals().map((t) => [t.address, t]));
    const out = [];
    for (const a of agents()) {
      if (a.address.includes("/")) continue;
      const labels = terms.get(a.address)?.labels ?? {};
      const kind = kindOf(a.app || a.program?.key);
      if (!kind || kindOf(labels["revive.agent"]) !== kind) continue;
      const where = locate(kind, labels);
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
    const head = [homeDir(), KINDS.omp.needle, KINDS.claude.needle, KINDS.codex.needle];
    const runs = [];
    let run = null, size = 0;
    for (const w of want) {
      const prev = (this.stamps.get(w.address) ?? "-").split("|").slice(0, 2).join("|");
      const args = [w.address, w.kind, w.where, prev];
      const len = args.reduce((n, s) => n + s.length + 4, 0);
      if (!run || size + len > MAX_ARGS) { run = []; runs.push(run); size = 0; }
      run.push(...args);
      size += len;
    }
    cx.spawn(async (cx) => {
      let changed = dropped;
      for (const args of runs) {
        try {
          const r = await sh(["-c", SCRIPT, "sh", ...head, ...args], { timeout: 20000 });
          const out = readOutput(r.stdout ?? "");
          for (const w of want) {
            if (!out.has(w.address)) continue;
            const next = nextState(w.kind, this.stamps.get(w.address), out.get(w.address));
            if (next.stamp) this.stamps.set(w.address, next.stamp);
            else this.stamps.delete(w.address);
            if (next.tasks) { this.lists.set(w.address, next.tasks); changed = true; }
            else if (next.drop && this.lists.delete(w.address)) changed = true;
          }
        } catch { /* no shell, or it timed out: try again next time */ }
      }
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
    const folded = earlier(tasks.slice(0, view.earlier));
    return [v_flex()
      .id(`tasks-${a.address}`)
      .ml(indent + 7)
      .mb(4)
      .pl(8)
      .flex_none()
      .border_l(1)
      .border_color(t.border)
      .when(view.earlier > 0, (el) => el.child(more("earlier", folded.text, hidden ? null : folded.tip)))
      .children(view.shown.map(line))
      .when(view.more > 0, (el) => el.child(more("more", `${view.more} more…`)))
      .when(Boolean(this.all[a.address]) && tasks.length > 8, (el) => el.child(more("less", "Show less")))];
  }
}
