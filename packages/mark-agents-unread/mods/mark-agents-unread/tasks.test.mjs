import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, kindOf, locate, windowed, current, readOutput, nextState, drawnStatus, earlier } from "./task-data.js";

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

test("readOutput: same, none, and a stamp with its line (tabs inside the line kept)", () => {
  const out = readOutput("t1\tsame\nt2\tnone\nt3\t120|C:/x.jsonl\t{\"a\":\"b\tc\"}\n");
  assert.equal(out.get("t1"), "same");
  assert.equal(out.get("t2"), "none");
  assert.deepEqual(out.get("t3"), { stamp: "120|C:/x.jsonl", line: "{\"a\":\"b\tc\"}" });
});

test("nextState: what one read keeps and drops", () => {
  const line = omp;
  // Unchanged: nothing moves.
  assert.deepEqual(nextState("omp", "10|s1|/a", "same"), { stamp: "10|s1|/a", tasks: null, drop: false });
  // No log any more: forget it all.
  assert.deepEqual(nextState("omp", "10|s1|/a", "none"), { stamp: null, tasks: null, drop: true });
  // A list read: kept, with the new stamp.
  const read = nextState("omp", undefined, { stamp: "10|s1|/a", line });
  assert.equal(read.stamp, "10|s1|/a");
  assert.equal(read.tasks.length, 3);
  // Appended lines without a list: the list stays, the stamp moves on.
  assert.deepEqual(nextState("omp", "10|s1|/a", { stamp: "+20|s2|/a", line: "" }), { stamp: "20|s2|/a", tasks: null, drop: false });
  // Read whole without a list: it goes.
  assert.equal(nextState("omp", "10|s1|/a", { stamp: "20|s2|/a", line: "" }).drop, true);
  // A line it can't read in the same log (an error result): the list stays.
  assert.equal(nextState("omp", "10|s1|/a", { stamp: "20|s2|/a", line: "{\"x\":1}" }).drop, false);
  // ... in another log (a new session): the old list goes.
  assert.equal(nextState("omp", "10|s1|/a", { stamp: "20|s2|/b", line: "{\"x\":1}" }).drop, true);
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
