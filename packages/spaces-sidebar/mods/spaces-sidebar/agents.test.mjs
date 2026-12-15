import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const source = (name) => new URL(name, import.meta.url);
const rows = functionsFrom(source("./agent-row.js"), {}, ["tree", "RANK"]);
const { bySpace, agentOrder, urgency, drawnStatus } = functionsFrom(source("./agents.js"), rows, ["bySpace", "agentOrder", "urgency", "drawnStatus"]);

const agent = (address, space, more = {}) => ({ address, space, status: "idle", pinned: false, ...more });
const live = (address, parent) => ({ address, parent, state: "live" });

test("agents are grouped by space, pinned ones first, in the list's order", () => {
  const list = [agent("t1", "a"), agent("t2", "b"), agent("t3", "a", { pinned: true }), agent("t4", "a")];
  const groups = bySpace(list, []);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t3", "t1", "t4"]);
  assert.deepEqual([...groups.get("b").map((a) => a.address)], ["t2"]);
});

test("a kept helper is drawn in its parent's tree, not as an agent of its own", () => {
  const list = [agent("t1", "a"), agent("t2", "a")];
  const groups = bySpace(list, [live("t2", "t1"), live("t3", "t2")]);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t1"]);
});

test("a pinned kept helper keeps a row of its own, as in the agents list", () => {
  const list = [agent("t1", "a"), agent("t2", "a", { pinned: true })];
  const groups = bySpace(list, [live("t2", "t1")]);
  assert.deepEqual([...groups.get("a").map((a) => a.address)], ["t2", "t1"]);
});

test("the order follows the sidebar's spaces, then spaces it doesn't list, folded ones included", () => {
  const groups = bySpace([agent("t1", "b"), agent("t2", "a"), agent("t3", "c"), agent("t4", "a", { pinned: true })], []);
  assert.deepEqual([...agentOrder(groups, ["a", "b"])], ["t4", "t2", "t1", "t3"]);
});

test("a space speaks for its most urgent agent, an unread one counting as done", () => {
  const groups = new Map([["a", [agent("t1", "a"), agent("t2", "a", { status: "working" })]], ["b", [agent("t3", "b")]]]);
  const unread = { t1: { left: false }, t3: { left: true } };
  assert.equal(urgency("a", groups, unread), "done");
  assert.equal(urgency("a", groups, {}), "working");
  assert.equal(urgency("b", groups, unread), "done");
  assert.equal(urgency("c", groups, unread), null);
  assert.equal(drawnStatus(agent("t9", "a", { status: "working" }), { t9: {} }), "working");
  const blocked = new Map([["a", [agent("t1", "a"), agent("t2", "a", { status: "blocked" })]]]);
  assert.equal(urgency("a", blocked, unread), "blocked");
});
