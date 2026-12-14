import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, kindOf, locate, windowed, current, readOutput, nextState, drawnStatus } from "./task-data.js";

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

test("windowed: only done tasks fold into N earlier", () => {
  // Task 9 of 12 started with 1-8 still to do: none of them is folded as done.
  const tasks = list(12, 0).map((t, i) => ({ ...t, status: i === 8 ? "active" : "pending" }));
  const v = windowed(tasks);
  assert.equal(v.earlier, 0);
  assert.ok(v.shown.some((x) => x.status === "active"));
  // Done ones before the current one still fold, but no further than the first unfinished one.
  const mixed = list(12, 8).map((t, i) => (i === 3 ? { ...t, status: "pending" } : t));
  const w = windowed(mixed);
  assert.equal(w.earlier, 3);
  assert.ok(mixed.slice(0, w.earlier).every((x) => x.status === "done"));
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
  assert.deepEqual(nextState("omp", "10|/a", "same"), { stamp: "10|/a", tasks: null, drop: false });
  // No log any more: forget it all.
  assert.deepEqual(nextState("omp", "10|/a", "none"), { stamp: null, tasks: null, drop: true });
  // A list read: kept, with the new stamp.
  const read = nextState("omp", undefined, { stamp: "10|/a", line });
  assert.equal(read.stamp, "10|/a");
  assert.equal(read.tasks.length, 3);
  // Appended lines without a list: the list stays, the stamp moves on.
  assert.deepEqual(nextState("omp", "10|/a", { stamp: "+20|/a", line: "" }), { stamp: "20|/a", tasks: null, drop: false });
  // Read whole without a list: it goes.
  assert.equal(nextState("omp", "10|/a", { stamp: "20|/a", line: "" }).drop, true);
  // A line it can't read in the same log (an error result): the list stays.
  assert.equal(nextState("omp", "10|/a", { stamp: "20|/a", line: "{\"x\":1}" }).drop, false);
  // ... in another log (a new session): the old list goes.
  assert.equal(nextState("omp", "10|/a", { stamp: "20|/b", line: "{\"x\":1}" }).drop, true);
});

test("drawnStatus: in progress only while the agent works", () => {
  assert.equal(drawnStatus("active", "working"), "active");
  assert.equal(drawnStatus("active", "idle"), "stopped");
  assert.equal(drawnStatus("active", "done"), "stopped");
  assert.equal(drawnStatus("active", "blocked"), "blocked");
  assert.equal(drawnStatus("done", "idle"), "done");
  assert.equal(drawnStatus("pending", "idle"), "pending");
});
