// The task lists coding agents keep, read from their session logs. Pure: no Herdr, so the tests
// run it under node. tasks.js reads the files and draws the lists.
//
// What each harness writes, and the line of its log that holds the latest whole list:
// - OMP (oh-my-pi): its `todo` tool's result, `"toolName":"todo"`, whose `details.phases[].tasks[]`
//   is every task with its status, after each change; and a `/todo` edit by hand, a
//   `user_todo_edit` entry whose `data.phases` is the same. The tool's start marker matches too,
//   and holds no list.
// - Claude Code: since its Task tools (TaskCreate, TaskUpdate), a file per task in
//   `~/.claude/tasks/<session id>/<n>.json` with its `subject` and `status`, which the reading script
//   joins into one JSON array. Claude Code deletes the files once every task is done: the list is
//   then rebuilt from the transcript, every TaskCreate result (`"task":{"id"…`, its id and subject)
//   and TaskUpdate call in order (`replayClaude`). Before them (or with
//   CLAUDE_CODE_ENABLE_TASKS=0), a `TodoWrite` call, `"name":"TodoWrite"`, whose `input.todos[]` is
//   the whole list.
// - Codex: an `update_plan` call, `"name":"update_plan"`, whose `arguments` (a JSON string) has
//   `plan[]`, the whole plan.
// A harness that keeps none (Copilot CLI keeps its in an SQLite database) shows none.

export const KINDS = {
  omp: { needle: '"toolName":"todo"\n"customType":"user_todo_edit"', parse: parseOmp },
  claude: { needle: '"name":"TodoWrite"\n"name":"TaskUpdate"\n"task":{"id"', parse: parseClaude, all: replayClaude },
  codex: { needle: '"name":"update_plan"', parse: parseCodex },
};

// Each harness's words for a task's state, in four: done, active, pending, blocked.
// Dropped tasks (abandoned, cancelled, skipped) are left out of the list.
const STATUS = {
  completed: "done", done: "done", complete: "done",
  in_progress: "active", active: "active", "in-progress": "active",
  pending: "pending", todo: "pending", not_started: "pending",
  blocked: "blocked",
};
const task = (text, status) => {
  const s = STATUS[String(status ?? "pending").toLowerCase()];
  return s && typeof text === "string" && text.trim() ? { text: text.trim(), status: s } : null;
};
const clean = (list) => (Array.isArray(list) ? list.filter(Boolean) : null);

export function parseOmp(line) {
  const j = JSON.parse(line);
  const phases = j?.customType === "user_todo_edit" ? j?.data?.phases : j?.message?.details?.phases;
  if (!Array.isArray(phases)) return null;
  return clean(phases.flatMap((p) => (Array.isArray(p?.tasks) ? p.tasks : []).map((t) => task(t?.content, t?.status))));
}

export function parseClaude(line) {
  // The task files, joined: in the order of their ids; a deleted task is left out.
  if (line.startsWith("[")) {
    const files = JSON.parse(line);
    if (!Array.isArray(files)) return null;
    return clean([...files].sort((a, b) => Number(a?.id) - Number(b?.id)).map((t) => task(t?.subject, t?.status)));
  }
  const content = JSON.parse(line)?.message?.content;
  if (!Array.isArray(content)) return null;
  const call = content.filter((c) => c?.type === "tool_use" && c?.name === "TodoWrite").at(-1);
  return clean(call?.input?.todos?.map((t) => task(t?.content, t?.status)));
}

// A Claude Code transcript's task list, from its lines that mention one, in log order: the newest
// of a TodoWrite list and the Task tools' list. A TaskCreate result adds its task, a TaskUpdate call
// changes one (`deleted` removes it). A task created once every known one is done starts a new
// list, as Claude Code does. A line seen twice (a transcript repeats some after compacting)
// changes nothing.
export function replayClaude(lines) {
  if (lines.length === 1 && lines[0].startsWith("[")) return parseClaude(lines[0]);
  const tasks = new Map();
  const seen = new Set(); // ids made so far, deleted ones too (ids never come back)
  let last = null, todo = null;
  for (const line of lines) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const made = j?.toolUseResult?.task;
    if (made?.id != null && typeof made.subject === "string") {
      const id = String(made.id);
      if (!seen.has(id)) {
        seen.add(id);
        if ([...tasks.values()].every((t) => t.status === "completed")) tasks.clear();
        tasks.set(id, { subject: made.subject, status: "pending" });
      }
      last = "tasks";
      continue;
    }
    for (const c of Array.isArray(j?.message?.content) ? j.message.content : []) {
      if (c?.type !== "tool_use") continue;
      if (c.name === "TodoWrite" && Array.isArray(c.input?.todos)) { todo = c.input.todos; last = "todo"; }
      if (c.name === "TaskUpdate" && tasks.has(String(c.input?.taskId))) {
        const id = String(c.input.taskId), t = tasks.get(id);
        if (c.input.status === "deleted") tasks.delete(id);
        else {
          if (typeof c.input.status === "string") t.status = c.input.status;
          if (typeof c.input.subject === "string") t.subject = c.input.subject;
        }
        last = "tasks";
      }
    }
  }
  if (last === "todo") return clean(todo.map((t) => task(t?.content, t?.status)));
  if (last !== "tasks" || !tasks.size) return null;
  return clean([...tasks].sort((a, b) => Number(a[0]) - Number(b[0])).map(([, t]) => task(t.subject, t.status)));
}

export function parseCodex(line) {
  const p = JSON.parse(line)?.payload;
  if (p?.name !== "update_plan") return null;
  let args = p.arguments;
  if (typeof args === "string") args = JSON.parse(args);
  return clean(args?.plan?.map((t) => task(t?.step, t?.status)));
}

// The newest list the log lines hold (tab-separated, in log order), or null when none holds one
// we can read (a tool's start marker, an error result: the list shown stays the last one read).
// A harness whose list is built from many lines (`all`) gets them all.
export function parse(kind, lines) {
  if (!lines || !KINDS[kind]) return null;
  if (KINDS[kind].all) {
    try { return KINDS[kind].all(lines.split("\t")); } catch { return null; }
  }
  for (const line of lines.split("\t").reverse()) {
    try {
      const list = KINDS[kind].parse(line);
      if (list) return list;
    } catch { /* not this one */ }
  }
  return null;
}

// Which harness an agent runs: the label the Revive mod leaves, else what the agent reports.
export function kindOf(app) {
  const a = String(app ?? "").toLowerCase();
  if (a === "omp" || a.includes("oh-my-pi")) return "omp";
  if (a.includes("claude")) return "claude";
  if (a.includes("codex")) return "codex";
  return null;
}

// Where an agent's log is, for the reading script, from the labels the Revive mod leaves on its
// terminal: `revive.session` (its session's id) and, for OMP and other extension agents,
// `revive.transcript` (its log). A Claude Code session is `@claude:<id>` (its task files, else its
// transcript under the Claude folder), a Codex one `@codex:<id>` (its rollout under
// `sessions/YYYY/MM/DD/`), OMP its log's path. Without the labels, null: a guess by folder could
// read another session's list (a new session has no log yet), and shows nothing instead.
export function locate(kind, labels) {
  const session = labels?.["revive.session"];
  const safe = typeof session === "string" && /^[\w.-]+$/.test(session) ? session : null;
  if (kind === "claude" && safe) return `@claude:${safe}`;
  if (kind === "codex" && safe) return `@codex:${safe}`;
  const file = labels?.["revive.transcript"];
  return kind === "omp" && typeof file === "string" && file ? file : null;
}

// What an open list shows, in at most `max` lines, its "N earlier" and "N more" lines included.
// Every task while they fit. Past that, early on, the first lines and "N more"; further in, the
// current task and the next two, as many tasks above them as fit, and "N earlier" for the rest:
// the earlier ones by position, done or not (`earlier()` says which). `all`: the person asked for
// the whole list.
export function windowed(tasks, all = false, max = 8) {
  const n = tasks.length;
  if (all || n <= max) return { earlier: 0, shown: tasks, more: 0 };
  const at = tasks.findIndex((t) => t.status === "active" || t.status === "blocked");
  const cur = at < 0 ? tasks.findIndex((t) => t.status !== "done") : at;
  const here = cur < 0 ? n : cur;
  if (here + 3 <= max - 1) return { earlier: 0, shown: tasks.slice(0, max - 1), more: n - (max - 1) };
  const to = Math.min(n, here + 3);
  const from = to - (max - 1 - (to < n ? 1 : 0));
  return { earlier: from, shown: tasks.slice(from, to), more: n - to };
}

// The "N earlier" line: its text, and its tooltip, each task with its mark. Unfinished ones are
// counted in the text, so a fold never passes them off as done.
export function earlier(tasks) {
  const open = tasks.filter((t) => t.status !== "done").length;
  const mark = { done: "✓", active: "◐", blocked: "■", pending: "○" };
  return {
    text: open ? `${tasks.length} earlier, ${open} not done` : `${tasks.length} earlier`,
    tip: tasks.map((t) => `${mark[t.status] ?? "○"} ${t.text}`).join("\n"),
  };
}

// What a completed read does to the cached list. `before` is the previous stamp; `v` is
// `same`, `none`, or the collected scan with its parsed tasks. Returns `{ stamp, tasks, drop }`:
// the stamp to keep (null: forget it), the new list (null: none read), and whether the list
// shown so far goes. Nothing new appended keeps it; a log read whole with no list, or a list it
// can't read in another log than before (a new session in the same terminal), drops it.
export function nextState(before, v) {
  if (v === undefined || v === "same") return { stamp: before ?? null, tasks: null, drop: false };
  if (v === "none") return { stamp: null, tasks: null, drop: true };
  const appended = v.stamp.startsWith("+");
  const stamp = appended ? v.stamp.slice(1) : v.stamp;
  const path = (x) => x.split("|").slice(2).join("|");
  const samePath = typeof before === "string" && path(before) === path(stamp);
  return { stamp, tasks: v.tasks, drop: !v.tasks && !appended && (!v.matched || !samePath) };
}

// How a task is drawn, by its own status and its agent's. A log keeps a task "in progress" when
// the agent was stopped in the middle of it: in progress is only drawn so while the agent works;
// while it needs you the task waits on you (blocked), and once it stopped the task is "stopped".
export function drawnStatus(task, agent) {
  if (task !== "active" || agent === "working") return task;
  return agent === "blocked" ? "blocked" : "stopped";
}

// The task the agent is on: the one in progress or blocked, else the next to do.
export function current(tasks) {
  return tasks.find((t) => t.status === "active" || t.status === "blocked") ?? tasks.find((t) => t.status === "pending") ?? null;
}

// The reading script's output, one line per agent: `key \t same`, `key \t none`, or
// `key \t <stamp> \t <next offset or -> \t <record bytes>`.
export function readOutput(stdout) {
  const out = new Map();
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    const a = raw.indexOf("\t");
    if (a < 0) continue;
    const key = raw.slice(0, a);
    const rest = raw.slice(a + 1);
    if (rest === "same" || rest === "none") { out.set(key, rest); continue; }
    const b = rest.indexOf("\t");
    const c = rest.indexOf("\t", b + 1);
    if (b < 0 || c < 0) continue;
    const next = rest.slice(b + 1, c);
    if (next === "-" || /^[1-9]\d*$/.test(next)) out.set(key, { stamp: rest.slice(0, b), next, line: rest.slice(c + 1) });
  }
  return out;
}
