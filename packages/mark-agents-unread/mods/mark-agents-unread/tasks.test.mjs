import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, functionsFrom } from "../../../../docs/tests/mod-view.mjs";
import * as data from "./task-data.js";

const { parse, kindOf, locate, windowed, current, readOutput, nextState, drawnStatus, earlier } = data;

const omp = JSON.stringify({
  type: "message",
  message: {
    role: "toolResult", toolName: "todo",
    details: { op: "done", phases: [
      { name: "Plan", tasks: [{ content: "Read the code", status: "completed" }] },
      { name: "Build", tasks: [
        { content: "Rebase the branch", status: "in_progress" },
        { content: "Old idea", status: "abandoned" },
        { content: "Run the checks", status: "pending" },
      ] },
    ] },
  },
});

test("OMP: every phase's tasks, in order, without dropped ones", () => {
  assert.deepEqual(parse("omp", omp), [
    { text: "Read the code", status: "done" },
    { text: "Rebase the branch", status: "active" },
    { text: "Run the checks", status: "pending" },
  ]);
});

test("OMP: an error result holds no list", () => {
  const line = JSON.stringify({ message: { toolName: "todo", isError: true, content: [{ type: "text", text: "bad" }] } });
  assert.equal(parse("omp", line), null);
});

test("Claude Code: the last TodoWrite call of the line", () => {
  const line = JSON.stringify({ message: { content: [
    { type: "text", text: "planning" },
    { type: "tool_use", name: "TodoWrite", input: { todos: [{ content: "First", status: "completed", activeForm: "Doing first" }, { content: "Second", status: "in_progress" }] } },
  ] } });
  assert.deepEqual(parse("claude", line), [{ text: "First", status: "done" }, { text: "Second", status: "active" }]);
});

test("Claude Code: its task files, joined, in id order (10 after 9), deleted ones left out", () => {
  // The shape Claude Code 2.1 writes to ~/.claude/tasks/<session>/<n>.json.
  const file = (id, subject, status) => ({ id, subject, description: "", activeForm: subject, status, blocks: [], blockedBy: [] });
  const line = JSON.stringify([file("10", "Last", "pending"), file("1", "Pick food", "completed"), file("2", "Invite", "in_progress"), file("9", "Gone", "deleted")]);
  assert.deepEqual(parse("claude", line), [
    { text: "Pick food", status: "done" },
    { text: "Invite", status: "active" },
    { text: "Last", status: "pending" },
  ]);
});

test("Codex: update_plan's arguments, a JSON string", () => {
  const line = JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "update_plan",
    arguments: JSON.stringify({ plan: [{ step: "Inspect", status: "completed" }, { step: "Patch", status: "pending" }] }) } });
  assert.deepEqual(parse("codex", line), [{ text: "Inspect", status: "done" }, { text: "Patch", status: "pending" }]);
});

test("a line that is not JSON, or empty, holds no list", () => {
  assert.equal(parse("omp", "{not json"), null);
  assert.equal(parse("omp", ""), null);
  assert.equal(parse("nope", omp), null);
});

test("kindOf: the harness from what the agent reports", () => {
  assert.equal(kindOf("omp"), "omp");
  assert.equal(kindOf("claude-code"), "claude");
  assert.equal(kindOf("codex"), "codex");
  assert.equal(kindOf("copilot"), null);
  assert.equal(kindOf(null), null);
});

test("locate: from the labels Revive writes; nothing without them", () => {
  // OMP: Revive records its log.
  assert.equal(locate("omp", { "revive.agent": "omp", "revive.session": "01a2", "revive.transcript": "C:\\s\\x.jsonl" }), "C:\\s\\x.jsonl");
  // Claude Code: its id, even with a transcript label (its task files are found by it).
  assert.equal(locate("claude", { "revive.agent": "claude", "revive.session": "abc-1" }), "@claude:abc-1");
  assert.equal(locate("claude", { "revive.session": "abc-1", "revive.transcript": "/t.jsonl" }), "@claude:abc-1");
  // Codex: Revive records only its id, no transcript.
  assert.equal(locate("codex", { "revive.agent": "codex", "revive.session": "019a-77", "revive.transcript": "" }), "@codex:019a-77");
  // No labels, or an id that isn't one: no guess.
  assert.equal(locate("omp", {}), null);
  assert.equal(locate("codex", {}), null);
  assert.equal(locate("claude", { "revive.session": "../x y" }), null);
});

const list = (n, active) => Array.from({ length: n }, (_, i) => ({ text: `t${i}`, status: i < active ? "done" : i === active ? "active" : "pending" }));

test("windowed: a short list shows whole, done tasks included", () => {
  const v = windowed(list(5, 2));
  assert.equal(v.shown.length, 5);
  assert.equal(v.earlier, 0);
  assert.equal(v.more, 0);
});

test("windowed: a long list early on shows its first lines, then N more, in 8 lines", () => {
  const v = windowed(list(12, 1));
  assert.deepEqual([v.earlier, v.shown.length, v.more], [0, 7, 5]);
});

test("windowed: far into a long list, the oldest done fold, the last two done stay", () => {
  const v = windowed(list(12, 8));
  assert.equal(v.shown.find((x) => x.status === "active").text, "t8");
  assert.ok(v.shown.filter((x) => x.status === "done").length >= 2);
  assert.deepEqual([v.earlier, v.shown[0].text, v.more], [5, "t5", 1]);
  assert.equal(1 + v.shown.length + 1, 8);
});

test("windowed: all done, the last ones show under N earlier", () => {
  const v = windowed(list(12, 12));
  assert.deepEqual([v.earlier, v.shown.length, v.more], [5, 7, 0]);
});

test("windowed: unfinished tasks before the current one fold too, within 8 lines, and say so", () => {
  // Task 9 of 12 started with 1-8 still to do.
  const tasks = list(12, 0).map((t, i) => ({ ...t, status: i === 8 ? "active" : "pending" }));
  const v = windowed(tasks);
  assert.ok(v.shown.some((x) => x.status === "active"));
  assert.equal((v.earlier ? 1 : 0) + v.shown.length + (v.more ? 1 : 0), 8);
  const e = earlier(tasks.slice(0, v.earlier));
  assert.equal(e.text, "5 earlier, 5 not done");
  assert.ok(e.tip.split("\n").every((l) => l.startsWith("○ ")));
  // All done: the plain count, each ticked.
  const done = earlier(list(3, 3));
  assert.equal(done.text, "3 earlier");
  assert.equal(done.tip, "✓ t0\n✓ t1\n✓ t2");
});

test("windowed: the whole list when asked", () => {
  assert.equal(windowed(list(12, 8), true).shown.length, 12);
});

test("current: in progress or blocked, else the next to do", () => {
  assert.equal(current(list(3, 1)).text, "t1");
  assert.equal(current([{ text: "a", status: "done" }, { text: "b", status: "pending" }]).text, "b");
  assert.equal(current([{ text: "a", status: "done" }]), null);
});

test("readOutput: a page preserves tabs and the offset of its continuation", () => {
  const out = readOutput("t1\tsame\nt2\tnone\nt3\t120|sig|C:/x.jsonl\t128\t{}\t{\n");
  assert.equal(out.get("t1"), "same");
  assert.equal(out.get("t2"), "none");
  assert.deepEqual(out.get("t3"), { stamp: "120|sig|C:/x.jsonl", next: "128", line: "{}\t{" });
});

test("nextState: what one read keeps and drops", () => {
  const before = "10|s1|/a";
  const empty = { tasks: null, matched: false };
  assert.deepEqual(nextState(before, "same"), { stamp: before, tasks: null, drop: false });
  assert.deepEqual(nextState(before, "none"), { stamp: null, tasks: null, drop: true });
  assert.deepEqual(nextState(before, { ...empty, stamp: "+20|s2|/a" }), { stamp: "20|s2|/a", tasks: null, drop: false });
  assert.equal(nextState(before, { ...empty, stamp: "20|s2|/a" }).drop, true);
  assert.equal(nextState(before, { ...empty, matched: true, stamp: "20|s2|/a" }).drop, false);
  assert.equal(nextState(before, { ...empty, matched: true, stamp: "20|s2|/b" }).drop, true);
});

test("drawnStatus: in progress only while the agent works", () => {
  assert.equal(drawnStatus("active", "working"), "active");
  assert.equal(drawnStatus("active", "idle"), "stopped");
  assert.equal(drawnStatus("active", "done"), "stopped");
  assert.equal(drawnStatus("active", "blocked"), "blocked");
  assert.equal(drawnStatus("done", "idle"), "done");
  assert.equal(drawnStatus("pending", "idle"), "pending");
});

test("OMP: a /todo edit by hand is a list too", () => {
  const line = JSON.stringify({ type: "custom", customType: "user_todo_edit", data: { phases: [{ name: "P", tasks: [{ content: "Kept", status: "completed" }, { content: "Next", status: "pending" }] }] } });
  assert.deepEqual(parse("omp", line), [{ text: "Kept", status: "done" }, { text: "Next", status: "pending" }]);
});

test("parse: the newest line that holds a list, past a start marker or an error after it", () => {
  const start = JSON.stringify({ type: "custom", customType: "tool_execution_start", data: { toolName: "todo" } });
  const error = JSON.stringify({ message: { toolName: "todo", isError: true } });
  const edit = JSON.stringify({ type: "custom", customType: "user_todo_edit", data: { phases: [{ tasks: [{ content: "Edited", status: "pending" }] }] } });
  assert.equal(parse("omp", [edit, omp, start, error].join("\t")).length, 3);
  assert.deepEqual(parse("omp", [omp, edit, start].join("\t")), [{ text: "Edited", status: "pending" }]);
  assert.equal(parse("omp", [start, error].join("\t")), null);
});

test("Claude Code: the list rebuilt from the transcript once its task files are gone", () => {
  const made = (id, subject) => JSON.stringify({ toolUseResult: { task: { id, subject } } });
  const upd = (taskId, status) => JSON.stringify({ message: { content: [{ type: "tool_use", name: "TaskUpdate", input: { taskId, status } }] } });
  const run = [made("1", "One"), made("2", "Two"), made("3", "Three"), upd("1", "completed"), upd("2", "in_progress"), upd("3", "deleted")];
  assert.deepEqual(parse("claude", run.join("\t")), [{ text: "One", status: "done" }, { text: "Two", status: "active" }]);
  // All done, then repeated after compacting: unchanged.
  const done = [...run, upd("2", "completed")];
  const twice = [...done, ...done].join("\t");
  assert.deepEqual(parse("claude", twice), [{ text: "One", status: "done" }, { text: "Two", status: "done" }]);
  // A task made once all are done starts a new list.
  assert.deepEqual(parse("claude", [...done, made("4", "Next")].join("\t")), [{ text: "Next", status: "pending" }]);
  // A line that only quotes the words (a file being written) changes nothing.
  assert.equal(parse("claude", JSON.stringify({ message: { content: [{ type: "tool_use", name: "Write", input: { content: '"name":"TaskUpdate"' } }] } })), null);
});

function taskReader(t, app, session, transcript) {
  const dir = mkdtempSync(join(tmpdir(), "agent tasks "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = join(dir, "claude").replace(/\\/g, "/");
  const home = () => dir;
  const window = () => ({ platform: process.platform === "win32" ? "windows" : process.platform, visible: true });
  const { sh } = functionsFrom(new URL("./sh.js", import.meta.url), {
    settings: () => ({}), window,
    exec: async (cmd, args) => {
      const { status, stdout, stderr, error } = spawnSync(cmd, args, {
        encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, CLAUDE_CONFIG_DIR: claude },
      });
      if (error) throw error;
      return { code: status, stdout, stderr };
    },
  }, ["sh"]);
  const path = app === "claude" ? `${claude}/projects/test/${session}.jsonl` : join(dir, "omp.jsonl").replace(/\\/g, "/");
  const files = `${claude}/tasks/${session}`;
  if (app === "claude") {
    mkdirSync(`${claude}/projects/test`, { recursive: true });
    mkdirSync(files, { recursive: true });
    writeFileSync(`${files}/1.json`, '{"id":"1","subject":"Live task","status":"in_progress"}');
  }
  writeFileSync(path, transcript);
  const { TaskReader } = functionsFrom(new URL("./tasks.js", import.meta.url), {
    ...data, sh, home, window, agents: () => [{ address: "t1", app }],
    terminals: () => [{ address: "t1", labels: { "revive.agent": app, "revive.session": session, "revive.transcript": path } }],
  }, ["TaskReader"]);
  const reader = new TaskReader(), { cx, settle } = events();
  return {
    async poll() { reader.poll(cx); await settle(); return reader.get("t1"); },
    append: (value) => appendFileSync(path, value),
    finish: () => rmSync(`${files}/1.json`),
  };
}

test("OMP finds the newest snapshot past failed calls on cold and appended reads", async (t) => {
  const start = '{"data":{"toolName":"todo"}}';
  const error = '{"message":{"toolName":"todo","isError":true}}';
  const misses = `${start}\n${error}\n`.repeat(10);
  const r = taskReader(t, "omp", "omp-session", `${omp}\n${misses}`);
  assert.deepEqual(await r.poll(), parse("omp", omp));
  const edited = JSON.stringify({ customType: "user_todo_edit", data: { phases: [{ tasks: [{ content: "New task", status: "pending" }] }] } });
  r.append(`${edited}\n${misses}`);
  const expected = [{ text: "New task", status: "pending" }];
  assert.deepEqual(await r.poll(), expected);
  r.append(misses);
  assert.deepEqual(await r.poll(), expected);
  r.append('{"customType":"user_todo_edit","data":{"phases":[]}}\n');
  assert.deepEqual(await r.poll(), []);
});

test("Claude replay keeps all 700 completed tasks past 2,000 records and across UTF-8 pages", async (t) => {
  const make = (id, subject) => JSON.stringify({ toolUseResult: { task: { id, subject } } });
  const update = (taskId, status) => JSON.stringify({ message: { content: [{ type: "tool_use", name: "TaskUpdate", input: { taskId, status } }] } });
  // Align a multi-byte character over the first page boundary inside a creation record.
  const prefixBytes = Buffer.byteLength(make("1", "").split('"subject":"')[0] + '"subject":"');
  const long = "a".repeat(128 * 1024 - prefixBytes - 1) + "日";
  const ids = Array.from({ length: 700 }, (_, i) => String(i + 1));
  const log = [
    ...ids.map((id) => make(id, id === "1" ? long : `Task ${id}`)),
    ...ids.map((id) => update(id, "in_progress")),
    ...ids.map((id) => update(id, "completed")),
  ];
  const r = taskReader(t, "claude", "claude-session", `${log.join("\n")}\n`);
  assert.deepEqual(await r.poll(), [{ text: "Live task", status: "active" }]);
  r.finish();
  const tasks = await r.poll();
  assert.equal(tasks?.length, 700);
  assert.deepEqual(tasks[0], { text: long, status: "done" });
  assert.ok(tasks.every(({ status }) => status === "done"));
  r.append('{"message":{"content":"no checklist change"}}\n');
  assert.deepEqual(await r.poll(), tasks);
});
