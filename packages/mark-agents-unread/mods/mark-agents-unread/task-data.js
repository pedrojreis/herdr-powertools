// The task lists coding agents keep, read from their session logs. Pure: no Herdr, so the tests
// run it under node. tasks.js reads the files and draws the lists.
//
// What each harness writes, and the line of its log that holds the latest whole list:
// - OMP (oh-my-pi): its `todo` tool's result, `"toolName":"todo"`, whose `details.phases[].tasks[]`
//   is every task with its status, after each change.
// - Claude Code: since its Task tools (TaskCreate, TaskUpdate), a file per task in
//   `~/.claude/tasks/<session id>/<n>.json` with its `subject` and `status`, which the reading script
//   joins into one JSON array; before them (or with CLAUDE_CODE_ENABLE_TASKS=0), a `TodoWrite` call,
//   `"name":"TodoWrite"`, whose `input.todos[]` is the whole list.
// - Codex: an `update_plan` call, `"name":"update_plan"`, whose `arguments` (a JSON string) has
//   `plan[]`, the whole plan.
// A harness that keeps none (Copilot CLI keeps its in an SQLite database) shows none.

export const KINDS = {
  omp: { needle: '"toolName":"todo"', parse: parseOmp },
  claude: { needle: '"name":"TodoWrite"', parse: parseClaude },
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
  const phases = JSON.parse(line)?.message?.details?.phases;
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

export function parseCodex(line) {
  const p = JSON.parse(line)?.payload;
  if (p?.name !== "update_plan") return null;
  let args = p.arguments;
  if (typeof args === "string") args = JSON.parse(args);
  return clean(args?.plan?.map((t) => task(t?.step, t?.status)));
}

// The list a log line holds, or null when it holds none we can read (an error result, say: the
// list shown stays the last one read).
export function parse(kind, line) {
  if (!line || !KINDS[kind]) return null;
  try { return KINDS[kind].parse(line); } catch { return null; }
}

// Which harness an agent runs: the label the revive mod leaves, else what the agent reports.
export function kindOf(app) {
  const a = String(app ?? "").toLowerCase();
  if (a === "omp" || a.includes("oh-my-pi")) return "omp";
  if (a.includes("claude")) return "claude";
  if (a.includes("codex")) return "codex";
  return null;
}

// OMP keeps a folder of session logs per working folder: `C:\x\y` is `--C--x-y--`, `/x/y` `--x-y--`.
export const ompFolder = (cwd) => `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;

// Where an agent's log is, for the reading script: a path, `@claude:<session id>` (a Claude Code
// session: its task files, else its transcript under ~/.claude/projects) or `@latest:<folder>` (the
// newest log there). `labels`: its terminal's. The revive mod labels a terminal with its session's
// id (`revive.session`) and log (`revive.transcript`); without them, OMP's newest log for the
// folder, only when `alone` (no other OMP agent works in that folder, which would share it).
export function locate(kind, labels, cwd, home, alone) {
  const session = labels?.["revive.session"];
  if (kind === "claude" && session) return `@claude:${session}`;
  const file = labels?.["revive.transcript"];
  if (file) return file;
  if (kind === "omp" && cwd && alone) return `@latest:${home}/.omp/agent/sessions/${ompFolder(cwd)}`;
  return null;
}

// What an open list shows, in at most `max` lines, its "N earlier" and "N more" lines included.
// Every task while they fit. Past that, early on, the first lines and "N more"; further in, the
// current task and the next two, as many done ones above them as fit, and "N earlier" for the
// rest. `all`: the person asked for the whole list.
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

// The task the agent is on: the one in progress or blocked, else the next to do.
export function current(tasks) {
  return tasks.find((t) => t.status === "active" || t.status === "blocked") ?? tasks.find((t) => t.status === "pending") ?? null;
}

// The reading script's output, one line per agent: `key \t same`, `key \t none`, or
// `key \t <stamp> \t <log line>` (the stamp is the log's size and path: a change means read again).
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
    out.set(key, b < 0 ? { stamp: rest, line: "" } : { stamp: rest.slice(0, b), line: rest.slice(b + 1) });
  }
  return out;
}
