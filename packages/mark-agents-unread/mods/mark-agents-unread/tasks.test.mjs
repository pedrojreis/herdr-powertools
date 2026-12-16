import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, functionsFrom } from "../../../../docs/tests/mod-view.mjs";
import * as data from "./task-data.js";
import * as processes from "./task-processes.mjs";
import { reportCodexSession } from "./codex-tasks.mjs";
import { taskPublisher } from "./task-reporting.mjs";

const { parse, kindOf, windowed, current, readOutput, nextState, drawnStatus, earlier } = data;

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

const codexExec = (input, overrides = {}) => JSON.stringify({
  type: "response_item", payload: { type: "custom_tool_call", name: "exec", status: "completed", input, ...overrides },
});

test("Codex: a literal plan inside exec, including JavaScript keys, quotes and trailing commas", () => {
  const input = `text(await tools.update_plan({
    explanation: "Check progress",
    plan: [
      {step: 'Check "files" (日)', status: 'completed'},
      {status: "in_progress", step: "Read C:\\\\work, } and ( )"},
      {step: 'It\\'s done', status: 'pending',},
    ],
  }));\n`;
  assert.deepEqual(parse("codex", codexExec(input)), [
    { text: 'Check "files" (日)', status: "done" },
    { text: "Read C:\\work, } and ( )", status: "active" },
    { text: "It's done", status: "pending" },
  ]);
});

test("Codex: JavaScript string escapes in an exec plan are decoded, a malformed one drops the plan", () => {
  const input = (step) => `await tools.update_plan({plan: [{step: ${step}, status: "pending"}]});`;
  assert.deepEqual(parse("codex", codexExec(input(String.raw`'Phase\x20one\u0021 \u{1F600}\t\v\0end'`))), [
    { text: "Phase one! \u{1F600}\t\v\0end", status: "pending" },
  ]);
  assert.deepEqual(parse("codex", codexExec(input(String.raw`"say \"hi\" \q"`))), [{ text: 'say "hi" q', status: "pending" }]);
  assert.equal(parse("codex", codexExec(input(String.raw`'bad \x2'`))), null);
  assert.equal(parse("codex", codexExec(input(String.raw`'octal \12'`))), null);
  // A line continuation, LF or CRLF, joins the lines; a raw line break is not JavaScript.
  assert.deepEqual(parse("codex", codexExec(input("'Phase\\\none'"))), [{ text: "Phaseone", status: "pending" }]);
  assert.deepEqual(parse("codex", codexExec(input('"Phase\\\r\none"'))), [{ text: "Phaseone", status: "pending" }]);
  assert.equal(parse("codex", codexExec(input("'Phase\none'"))), null);
  assert.equal(parse("codex", codexExec(input('"Phase\rone"'))), null);
  assert.deepEqual(parse("codex", codexExec(input("'Phase\u2028one'"))), [{ text: "Phase\u2028one", status: "pending" }]);
});

test("Codex: ignore quoted examples, unrelated calls, failed calls and computed plans", () => {
  const call = 'await tools.update_plan({plan:[{step:"Example",status:"pending"}]})';
  for (const line of [
    codexExec(call, { name: "other" }), codexExec(call, { status: "failed" }),
    codexExec(call, { type: "custom_tool_call_output" }), codexExec(`// ${call}`),
    codexExec(`await tools.exec_command({cmd: '${call}'})`), codexExec(`text('${call}')`),
    codexExec("await tools.update_plan({plan: buildPlan()})"), codexExec(call.slice(0, -1)),
    codexExec('await tools.update_plan({plan:[{step: "Wrong" + suffix}]})'),
    codexExec('await tools.update_plan({plan:[{step: `Do ${thing}`}]})'),
  ]) assert.equal(parse("codex", line), null);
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
  // Every task deleted: the list shown goes, even on an append.
  assert.deepEqual(nextState(before, { tasks: [], matched: true, stamp: "+20|s2|/a" }), { stamp: "20|s2|/a", tasks: null, drop: true });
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
  // Deleting the last task leaves an empty list, not "no list".
  assert.deepEqual(parse("claude", [made("1", "One"), upd("1", "deleted")].join("\t")), []);
  // A line that only quotes the words (a file being written) changes nothing.
  assert.equal(parse("claude", JSON.stringify({ message: { content: [{ type: "tool_use", name: "Write", input: { content: '"name":"TaskUpdate"' } }] } })), null);
});

function taskHost(t) {
  const dir = mkdtempSync(join(tmpdir(), "agent tasks ")).replace(/\\/g, "/");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = `${dir}/claude`, codex = `${dir}/codex`;
  const home = () => dir;
  const window = () => ({ platform: process.platform === "win32" ? "windows" : process.platform, visible: true });
  const { sh } = functionsFrom(new URL("./sh.js", import.meta.url), {
    settings: () => ({}), window,
    exec: async (cmd, args) => {
      const { status, stdout, stderr, error } = spawnSync(cmd, args, {
        encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex },
      });
      if (error) throw error;
      return { code: status, stdout, stderr };
    },
  }, ["sh"]);
  const agents = [], terminals = [];
  let runs = 0, intercept, processRows, processReads = 0, features;
  const { TaskReader } = functionsFrom(new URL("./tasks.js", import.meta.url), {
    ...data, ...processes, home, window, agents: () => agents, terminals: () => terminals,
    checking: () => false, shared: (key) => (key === "powertools.features" ? features : undefined),
    needsGit: () => processRows !== undefined,
    async exec() {
      processReads++;
      return { code: 0, stdout: JSON.stringify(processRows) };
    },
    async sh(...args) {
      runs++;
      const finish = intercept;
      intercept = undefined;
      const result = await sh(...args);
      return finish ? finish(result) : result;
    },
  }, ["TaskReader"]);
  const reader = new TaskReader(), { cx, settle } = events();
  return {
    dir, claude, codex, reader, cx, settle,
    get runs() { return runs; },
    get processReads() { return processReads; },
    processRows(rows) { processRows = rows; },
    features(value) { features = value; },
    add(address, app, pid, labels = {}) {
      agents.push({ address, app });
      const terminal = { address, foreground: pid ? { pid } : null, labels };
      terminals.push(terminal);
      return terminal;
    },
    intercept(fn) { intercept = fn; },
    async poll(address = "t1") { reader.poll(cx); await settle(); return reader.get(address); },
  };
}

function taskReader(t, app, session, transcript) {
  const host = taskHost(t), { dir, claude } = host;
  const path = app === "claude" ? `${claude}/projects/test/${session}.jsonl` : `${dir}/omp.jsonl`;
  const files = `${claude}/tasks/${session}`, pid = 101;
  if (app === "claude") {
    mkdirSync(`${claude}/projects/test`, { recursive: true });
    mkdirSync(`${claude}/sessions`, { recursive: true });
    mkdirSync(files, { recursive: true });
    writeFileSync(`${claude}/sessions/${pid}.json`, JSON.stringify({ sessionId: session }));
    writeFileSync(`${files}/1.json`, '{"id":"1","subject":"Live task","status":"in_progress"}');
  }
  writeFileSync(path, transcript);
  host.add("t1", app, pid, app === "omp" ? { "powertools.tasks": native(app, pid, { transcript: path }) } : {});
  return {
    poll: host.poll,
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
  // An emptied list is no list: nothing is drawn for it.
  r.append('{"customType":"user_todo_edit","data":{"phases":[]}}\n');
  assert.equal(await r.poll(), null);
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
  assert.equal(await r.poll(), tasks);
});

const listWith = (text) => [{ text, status: "pending" }];
const native = (kind, pid, options) => JSON.stringify({ kind, pid, ...options });
const edited = (text) => `${JSON.stringify({ customType: "user_todo_edit", data: { phases: [{ tasks: [{ content: text }] }] } })}\n`;
const planned = (step) => `${JSON.stringify({ payload: { name: "update_plan", arguments: JSON.stringify({ plan: [{ step }] }) } })}\n`;
const claudeLog = (subject) => `${JSON.stringify({ toolUseResult: { task: { id: "1", subject } } })}\n`;

function claudeProject(host) {
  const { claude } = host;
  mkdirSync(`${claude}/sessions`, { recursive: true });
  mkdirSync(`${claude}/projects/shared`, { recursive: true });
  return {
    session(pid, sessionId) {
      writeFileSync(`${claude}/sessions/${pid}.json`, JSON.stringify({ cwd: "same folder 日", sessionId }, null, 2));
    },
    log(id, text) { writeFileSync(`${claude}/projects/shared/${id}.jsonl`, claudeLog(text)); },
  };
}

test("Claude Code finds each foreground PID's tasks in a shared project", async (t) => {
  const h = taskHost(t), project = claudeProject(h);
  const first = h.add("t1", "claude-code", 101);
  h.add("t2", "claude-code", 102);
  h.add("remote/t3", "claude-code", 101);
  project.session(101, "first");
  project.session(102, "second");
  project.log("first", "Plan first");
  project.log("second", "Plan second");
  assert.deepEqual(await h.poll(), listWith("Plan first"));
  assert.deepEqual(h.reader.get("t2"), listWith("Plan second"));
  assert.equal(h.reader.get("remote/t3"), null);
  const runs = h.runs;
  appendFileSync(`${h.claude}/projects/shared/first.jsonl`, '{"message":{"content":"ordinary append"}}\n');
  assert.deepEqual(await h.poll(), listWith("Plan first"));
  assert.equal(h.runs - runs, 1);
  project.session(101, "second");
  assert.deepEqual(await h.poll(), listWith("Plan second"));
  first.foreground = { pid: 103 };
  h.reader.poll(h.cx);
  assert.equal(h.reader.get("t1"), null);
  await h.settle();
  assert.equal(h.reader.get("t1"), null); // a new PID does not inherit a nearby session
});

test("Claude Code drops cached tasks when its PID record is invalid or missing", async (t) => {
  const h = taskHost(t), project = claudeProject(h);
  h.add("t1", "claude-code", 101);
  project.log("current", "Current tasks");
  const meta = `${h.claude}/sessions/101.json`;
  for (const invalid of ['{"sessionId":"current"} trailing garbage', '{"sessionId":".."}', null]) {
    project.session(101, "current");
    assert.deepEqual(await h.poll(), listWith("Current tasks"));
    if (invalid === null) rmSync(meta);
    else writeFileSync(meta, invalid);
    assert.equal(await h.poll(), null);
  }
});

test("OMP needs a valid transcript for the current foreground process", async (t) => {
  const h = taskHost(t), transcript = `${h.dir}/current.jsonl`;
  writeFileSync(transcript, edited("Current tasks"));
  const { labels } = h.add("t1", "omp", 11);
  for (const invalid of [native("omp", 10, { transcript }), native("codex", 11, { transcript }),
    ...[null, "relative.jsonl", `${transcript}\n`].map(path => native("omp", 11, { transcript: path }))]) {
    labels["powertools.tasks"] = native("omp", 11, { transcript });
    assert.deepEqual(await h.poll(), listWith("Current tasks"));
    labels["powertools.tasks"] = invalid;
    assert.equal(await h.poll(), null);
  }
});

test("PowerShell-wrapped Claude and OMP use their own live child processes", async (t) => {
  const h = taskHost(t), project = claudeProject(h), transcript = `${h.dir}/omp.jsonl`;
  project.session(101, "claude-own");
  project.log("claude-own", "Claude's tasks");
  writeFileSync(transcript, edited("OMP's tasks"));
  const claude = h.add("t1", "claude-code", 40);
  const omp = h.add("t2", "omp", 41, { "powertools.tasks": native("omp", 102, { started: "1", transcript }) });
  claude.foreground.name = omp.foreground.name = "pwsh.exe";
  const c = { pid: 101, parent: 40, name: "claude.EXE", started: "1" };
  const o = { pid: 102, parent: 41, name: "omp.exe", started: "1" };
  h.processRows([c, o, { ...c, pid: 103, parent: c.pid }]);
  assert.deepEqual(await h.poll(), listWith("Claude's tasks"));
  assert.deepEqual(h.reader.get("t2"), listWith("OMP's tasks"));
  assert.equal(h.processReads, 1);
  // Two agents under one shell are ambiguous. A replacement with the same PID
  // must not read the previous OMP process's transcript.
  h.processRows([c, { ...c, pid: 103 }, { ...o, started: "2" }]);
  assert.equal(await h.poll(), null);
  assert.equal(h.reader.get("t2"), null);
  omp.labels["powertools.tasks"] = native("omp", 102, { started: "2", transcript });
  h.processRows([{ ...o, started: "2" }]);
  assert.deepEqual(await h.poll("t2"), listWith("OMP's tasks"));
  h.processRows([]);
  assert.equal(await h.poll("t2"), null);
});

test("an agent herdr-core resumed after a restart is found under its hc.exe __resume wrapper", async (t) => {
  const h = taskHost(t), transcript = `${h.dir}/omp.jsonl`;
  writeFileSync(transcript, edited("Resumed tasks"));
  const omp = h.add("t1", "omp", 41, { "powertools.tasks": native("omp", 102, { started: "1", transcript }) });
  omp.foreground.name = "pwsh.exe";
  const wrapper = { pid: 50, parent: 41, name: "hc.exe", started: "1", resume: true };
  const o = { pid: 102, parent: 50, name: "omp.exe", started: "1" };
  h.processRows([wrapper, o]);
  assert.deepEqual(await h.poll(), listWith("Resumed tasks"));
  // Only `__resume`: another hc.exe (a `hc run` from the shell) is not looked through.
  h.processRows([{ ...wrapper, resume: false }, o]);
  assert.equal(await h.poll(), null);
  // Two wrappers, or a wrapper beside an agent of the shell's own, are ambiguous.
  h.processRows([wrapper, { ...wrapper, pid: 51 }, o]);
  assert.equal(await h.poll(), null);
  h.processRows([wrapper, o, { ...o, pid: 103, parent: 41 }]);
  assert.equal(await h.poll(), null);
  // Even when the wrapper has not started its agent yet: the direct one is not taken.
  h.processRows([wrapper, { ...o, parent: 41 }]);
  assert.equal(await h.poll(), null);
  h.processRows([wrapper, o]);
  assert.deepEqual(await h.poll(), listWith("Resumed tasks"));
});

test("Codex reads the current native transcript, then its rollout by exact session ID", async (t) => {
  const h = taskHost(t), exact = `${h.dir}/exact rollout.jsonl`;
  const folder = `${h.codex}/sessions/2026/12/15`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/rollout-2026-12-15-01a.jsonl`, planned("Session plan"));
  writeFileSync(exact, planned("Exact transcript plan"));
  const { labels } = h.add("t1", "codex", 11, {
    "powertools.tasks": native("codex", 11, { transcript: exact, session: "01a" }),
  });
  assert.deepEqual(await h.poll(), listWith("Exact transcript plan"));
  labels["powertools.tasks"] = native("codex", 11, { session: "01a" });
  assert.deepEqual(await h.poll(), listWith("Session plan"));
  labels["powertools.tasks"] = native("codex", 11, { session: "01a\n" });
  assert.equal(await h.poll(), null);
  labels["powertools.tasks"] = native("codex", 10, { transcript: exact, session: "01a" });
  assert.equal(await h.poll(), null);
});

test("Codex reads direct and exec plans in order, including partial appends and clearing", async (t) => {
  const h = taskHost(t), transcript = `${h.dir}/session.jsonl`;
  h.add("t1", "codex", 11, { "powertools.tasks": native("codex", 11, { transcript }) });
  const start = codexExec('await tools.update_plan({"plan":[{"step":"Inspect","status":"in_progress"}]})\n');
  writeFileSync(transcript, planned("Previous") + start + "\n");
  assert.deepEqual(await h.poll(), [{ text: "Inspect", status: "active" }]);
  appendFileSync(transcript, codexExec('await tools.update_plan({plan:[{step:"Inspect",status:"completed"}]})'));
  assert.deepEqual(await h.poll(), [{ text: "Inspect", status: "active" }]);
  appendFileSync(transcript, "\n" + codexExec('text("tools.update_plan({plan:[]})")') + "\n");
  assert.deepEqual(await h.poll(), [{ text: "Inspect", status: "done" }]);
  appendFileSync(transcript, planned("Next"));
  assert.deepEqual(await h.poll(), listWith("Next"));
  appendFileSync(transcript, codexExec("await tools.update_plan({plan:[]})") + "\n");
  assert.equal(await h.poll(), null);
});

test("Codex PostToolUse publishes computed plans only for the bound session and process", async (t) => {
  const h = taskHost(t), transcript = `${h.dir}/exec.jsonl`;
  writeFileSync(transcript, planned("From transcript") + codexExec("await tools.update_plan({plan: steps})") + "\n");
  const labels = { "powertools.tasks": native("codex", 11, { session: "one", transcript }) };
  const terminal = h.add("t1", "codex", 11, labels);
  const reads = [];
  const publisher = taskPublisher({
    HC_TERMINAL_ID: "t1", HC_TERMINAL_SOCKET: process.platform === "win32" ? String.raw`\\.\pipe\tasks-fixture` : "/tmp/tasks.sock",
  }, {
    listening: async () => true, settle: async () => {},
    run: async (_cmd, args) => {
      reads.push(args[0]);
      return { stdout: JSON.stringify({ ...terminal, state: "live", foreground: { pid: 11, name: "codex", argv: ["codex"] } }) };
    },
  });
  const send = (plan, overrides = {}) => reportCodexSession(JSON.stringify({
    hook_event_name: "PostToolUse", tool_name: "update_plan", tool_input: { plan }, session_id: "one", ...overrides,
  }), { home: h.dir, pid: 12, publisher, readProcesses: async () => new Map([
    [12, { pid: 12, parent: 11, name: "node" }], [11, { pid: 11, parent: 1, name: "codex" }],
  ]) });
  const steps = ["Check hook", "Show plan", "Verify the unchanged trailing steps"].map(step => ({ step, status: "pending" }));
  const cache = join(h.dir, ".cache", "herdr-powertools", "codex-plans");
  await send(steps, { session_id: "two" });
  await send(steps, { tool_name: "other" });
  await send([{ step: "Missing status" }]);
  assert.equal(existsSync(cache), false);
  assert.deepEqual(await h.poll(), listWith("From transcript"));
  await send(steps);
  const expected = steps.map(({ step }) => ({ text: step, status: "pending" }));
  assert.deepEqual(await h.poll(), expected);
  steps[0].status = "in_progress";
  await send(steps);
  expected[0].status = "active";
  assert.deepEqual(await h.poll(), expected);
  labels["powertools.tasks"] = native("codex", 11, { session: "two", transcript });
  assert.deepEqual(await h.poll(), listWith("From transcript"));
  terminal.foreground.pid = 14;
  labels["powertools.tasks"] = native("codex", 14, { session: "one", transcript });
  assert.deepEqual(await h.poll(), listWith("From transcript"));
  terminal.foreground.pid = 11;
  labels["powertools.tasks"] = native("codex", 11, { session: "one", transcript });
  await send([]);
  assert.equal(await h.poll(), null);
  rmSync(join(cache, "11-one.json"));
  assert.deepEqual(await h.poll(), listWith("From transcript"));
  const old = join(cache, "99-previous.json");
  writeFileSync(old, "{}");
  utimesSync(old, 1, 1);
  const long = "日".repeat(50000);
  await send([{ step: long, status: "pending" }]);
  assert.equal(existsSync(old), false);
  assert.deepEqual(await h.poll(), listWith(long));
  assert.ok(reads.every(cmd => cmd === "get"));
});

test("an in-flight result cannot restore tasks after a foreground change or a missed read", async (t) => {
  const h = taskHost(t), path = `${h.dir}/omp.jsonl`;
  const terminal = h.add("t1", "omp", 11, { "powertools.tasks": native("omp", 11, { transcript: path }) });
  writeFileSync(path, edited("Old tasks"));
  assert.deepEqual(await h.poll(), listWith("Old tasks"));
  appendFileSync(path, edited("Old asynchronous result"));
  h.intercept((result) => {
    terminal.foreground = { pid: 12 };
    terminal.labels["powertools.tasks"] = native("omp", 12, { transcript: path });
    return result;
  });
  assert.equal(await h.poll(), null); // no intervening timer tick before the stale result arrives
  h.intercept((result) => ({ ...result, stdout: "" }));
  assert.equal(await h.poll(), null);
  writeFileSync(path, edited("New tasks"));
  assert.deepEqual(await h.poll(), listWith("New tasks"));
  h.intercept((result) => {
    terminal.foreground = { pid: 13 };
    h.reader.poll(h.cx);
    assert.equal(h.reader.get("t1"), null);
    terminal.foreground = { pid: 12 };
    h.reader.poll(h.cx);
    return result;
  });
  assert.equal(await h.poll(), null); // even a switch away and back invalidates the old read
  assert.deepEqual(await h.poll(), listWith("New tasks"));
});

test("the Agent tasks switch: off reads nothing and shows nothing, on again reads afresh", async (t) => {
  const h = taskHost(t), path = `${h.dir}/omp.jsonl`;
  h.add("t1", "omp", 11, { "powertools.tasks": native("omp", 11, { transcript: path }) });
  writeFileSync(path, edited("First tasks"));
  assert.deepEqual(await h.poll(), listWith("First tasks"));
  h.features({ agent_tasks: false });
  assert.equal(h.reader.get("t1"), null);
  // A tick while off forgets the lists and runs no shell.
  const timers = [];
  const runs = h.runs;
  h.reader.start({ ...h.cx, timer: { every: (_ms, fn) => timers.push(fn) } });
  assert.equal(h.runs, runs);
  assert.equal(h.reader.bindings.size, 0);
  h.features({ agent_tasks: true, machine_stats: false });
  writeFileSync(path, edited("Later tasks"));
  assert.deepEqual(await h.poll(), listWith("Later tasks"));
  h.features(undefined); // no shared preferences: on
  assert.deepEqual(h.reader.get("t1"), listWith("Later tasks"));
});

test("the switch turned off mid-read drops the read, and a quick off and on reads afresh", async (t) => {
  const h = taskHost(t), path = `${h.dir}/omp.jsonl`;
  h.add("t1", "omp", 11, { "powertools.tasks": native("omp", 11, { transcript: path }) });
  writeFileSync(path, edited("First tasks"));
  assert.deepEqual(await h.poll(), listWith("First tasks"));
  appendFileSync(path, edited("Read while turning off"));
  h.intercept((result) => {
    h.features({ agent_tasks: false });
    assert.equal(h.reader.get("t1"), null); // observed: forgets and invalidates the read in flight
    return result;
  });
  assert.equal(await h.poll(), null);
  assert.equal(h.reader.bindings.size, 0);
  const runs = h.runs;
  h.reader.poll(h.cx); // off: a poll started anyway runs no shell
  await h.settle();
  assert.equal(h.runs, runs);
  // Off and on again between two ticks: observed by a read (a render), the next read starts cold.
  h.features({ agent_tasks: true });
  assert.deepEqual(await h.poll(), listWith("Read while turning off"));
  h.features({ agent_tasks: false });
  h.reader.observe();
  h.features({ agent_tasks: true });
  assert.equal(h.reader.get("t1"), null);
  assert.deepEqual(await h.poll(), listWith("Read while turning off"));
});

test("a read stops between pages when the other mod starts drawing the agents", async (t) => {
  const h = taskHost(t), path = `${h.dir}/omp.jsonl`;
  h.add("t1", "omp", 11, { "powertools.tasks": native("omp", 11, { transcript: path }) });
  // The newest 128 KiB match but hold no list: the list is on a second page.
  const miss = '{"message":{"toolName":"todo","isError":true}}\n';
  writeFileSync(path, edited("Deep tasks") + miss.repeat(Math.ceil(160 * 1024 / miss.length)));
  let wanted = true;
  h.reader.wanted = () => wanted;
  const runs = h.runs;
  assert.deepEqual(await h.poll(), listWith("Deep tasks"));
  assert.equal(h.runs, runs + 2);
  // Again cold, and the mode changes while the first page is read: no second page.
  h.reader.reset();
  h.intercept((result) => { wanted = false; return result; });
  assert.equal(await h.poll(), null);
  assert.equal(h.runs, runs + 3);
  wanted = true;
  assert.deepEqual(await h.poll(), listWith("Deep tasks"));
});

test("a read checks before every command that its mod still draws the agents", async (t) => {
  const h = taskHost(t), path = `${h.dir}/omp.jsonl`;
  h.add("t1", "omp", 11, { "powertools.tasks": native("omp", 11, { transcript: path }) });
  writeFileSync(path, edited("Tasks"));
  let wanted = false;
  h.reader.wanted = () => wanted;
  const runs = h.runs;
  // poll() itself doesn't look at the mode (the tick does): the page loop must stop the read.
  assert.equal(await h.poll(), null);
  assert.equal(h.runs, runs);
  wanted = true;
  assert.deepEqual(await h.poll(), listWith("Tasks"));
});
