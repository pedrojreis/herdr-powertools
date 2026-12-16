import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom, view } from "../../../../docs/tests/mod-view.mjs";

const source = (name) => new URL(name, import.meta.url);
const rows = functionsFrom(source("./agent-row.js"), {}, ["tree", "kidStatus", "RANK"]);
// Task lists (tasks.js) are tested in mark-agents-unread; here a stand-in says what each agent has.
const taskLists = new Map();
const started = [];
class TaskReader { get(address) { return taskLists.get(address) ?? null; } start(_cx, wanted) { started.push(wanted); } observe() { return true; } }
class TaskView {
  rows(_t, a, tasks, { indent }) { return tasks ? [`tasks of ${a.address} at ${indent}`] : []; }
  chip(_t, a, tasks) { return tasks ? `chip of ${a.address}` : null; }
}
const { bySpace, agentOrder, agentSnapshot, UnderSpaces, under } = functionsFrom(source("./agents.js"), { ...rows, TaskReader, TaskView }, ["bySpace", "agentOrder", "agentSnapshot", "UnderSpaces", "under"]);

const agent = (address, space, more = {}) => ({ address, space, status: "idle", pinned: false, ...more });
const live = (address, parent, status) => ({ address, parent, state: "live", status });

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
  const agents = [agent("t1", "a"), agent("t2", "a", { status: "working" }), agent("t3", "b")];
  const unread = { t1: { left: false }, t2: {}, t3: { left: true } };
  const { activity, listed } = agentSnapshot(agents, [], unread);
  assert.equal(activity.get("a").status, "done");
  assert.equal(activity.get("b").status, "done");
  assert.equal(activity.has("c"), false);
  assert.equal(listed.get("t2"), "working");
  assert.equal(agentSnapshot(agents, [], {}).activity.get("a").status, "working");
  agents.push(agent("t4", "a", { status: "blocked" }));
  assert.equal(agentSnapshot(agents, [], unread).activity.get("a").status, "blocked");
});

test("a blocked helper raises the space warning without adding an agent or changing its parent", () => {
  const agents = [agent("t1", "a", { status: "working" }), agent("host/t1", "host/b")];
  const all = [live("t2", "t1", "blocked")];
  const { activity, listed } = agentSnapshot(agents, all, {});
  assert.deepEqual({ ...activity.get("a") }, { count: 1, status: "blocked" });
  assert.equal(activity.get("host/b").status, "idle");
  assert.equal(listed.get("t1"), "working");
  all[0].status = "done";
  assert.equal(agentSnapshot(agents, all, {}).activity.get("a").status, "working");
});

test("a nested helper error outranks unread marks through a folded subfolder, even on the rail", () => {
  const agents = [agent("t1", "a")];
  const all = [live("t3", "t2", "error"), live("t2", "t1", "working")];
  const { activity, listed } = agentSnapshot(agents, all, { t1: {} });
  assert.equal(listed.get("t1"), "done");
  // Capture the warning color on the real folder, rail and badge elements.
  const warnings = [], theme = { blocked: "red" };
  function element() {
    let red = false;
    const el = new Proxy({}, { get: (_, method) => (a, b) => {
      if (method === "when" && a) b(el);
      if ((method === "text_color" || method === "bg") && a === theme.blocked) red = true;
      if (method === "child" && red) warnings.push(a);
      return el;
    } });
    return el;
  }
  const panel = view(source("./main.js"), {
    ...functionsFrom(source("./marks.js"), { svg: element }, ["EMOJI", "folderMark"]),
    model: {}, RANK: rows.RANK, h_flex: element, v_flex: element, div: element, svg: element,
    names: { space: s => s }, shared: () => ({}), lettersOn: () => false, markFill: () => "blue",
  });
  panel.activity = activity;
  panel.shown = new Set(["a"]);
  panel.stackMap = {};
  panel.showAgents = true;
  panel.agentsUnder = new UnderSpaces();
  panel.agentsUnder.groups = bySpace(agents, all);
  panel.agentsUnder.folded.add("a");
  const space = { r: { w: { id: "a", name: "App", status: "idle" } }, kids: [] };
  const child = { f: { id: "sub", folded: true }, subs: [], members: [space] };
  const parent = { f: { id: "root", on: null, folded: true }, subs: [child], members: [] };
  for (const folder of [parent, child, null]) {
    for (const rail of [false, true]) {
      warnings.length = 0;
      panel.section([parent], theme, rail);
      assert.deepEqual(warnings, [folder ? "!" : rail ? "●" : "1"]);
      panel.showAgents = false;
      warnings.length = 0;
      panel.section([parent], theme, rail);
      assert.deepEqual(warnings, [folder || rail ? "●" : "1"]);
      panel.showAgents = true;
    }
    if (folder) folder.f.folded = false;
  }
});

test("a helper must still be live and reachable to warn its parent's space", () => {
  const agents = [agent("t1", "a"), agent("t2", "a")];
  const all = [
    { ...live("t3", "t1", "blocked"), state: "exited" },
    live("t4", "t3", "error"),
    live("t5", "t1", "working"),
    live("t2", "t1", "error"), // A kept helper uses its listed status.
  ];
  assert.deepEqual({ ...agentSnapshot(agents, all, {}).activity.get("a") }, { count: 2, status: "idle" });
});

function sidebarForRows(letters = false) {
  function element() {
    const el = new Proxy({ children: [], props: {} }, { get: (target, key) => {
      if (key in target) return target[key];
      return (a, b) => {
        if (key === "when" && a) b(el);
        else if (key === "child") target.children.push(a);
        else target.props[key] = a;
        return el;
      };
    } });
    return el;
  }
  const elements = { h_flex: element, v_flex: element, div: element, svg: element };
  return view(source("./main.js"), {
    ...elements, ...functionsFrom(source("./marks.js"), elements, ["EMOJI", "folderMark", "spaceTile", "letterMark"]),
    model: {}, RANK: rows.RANK, names: { space: s => s }, shared: () => ({}),
    lettersOn: () => letters, markFill: () => "#336699",
  });
}

test("folders, dots, letters and custom icons share a center and label column at each depth", () => {
  for (const letters of [false, true]) {
    const panel = sidebarForRows(letters);
    panel.activity = new Map();
    panel.stackMap = {};
    for (const depth of [0, 1, 2]) {
      const folder = panel.folderRow({ id: "f", name: "Group" }, [], {}, false, depth);
      const slot = folder.children[0];
      assert.equal(slot.props.size, 18);
      assert.ok("justify_center" in slot.props);
      for (const icon of [null, "layers"]) {
        panel.spaceIcons = { s: icon };
        const space = panel.row({ w: { id: "s", name: "App", status: "idle" } }, {}, { depth });
        const content = space.children.at(-1), mark = content.children[0];
        assert.equal(space.props.pl, folder.props.pl);
        assert.equal(mark.props.size, slot.props.size);
        assert.ok("justify_center" in mark.props);
        assert.equal(mark.props.ml ?? 0, 0);
        assert.equal(mark.props.mr ?? 0, 0);
        assert.equal(content.props.gap, folder.props.gap);
      }
    }
  }
});

test("container buttons reserve the fold arrow's width even without agents, only in unified mode", () => {
  const panel = sidebarForRows();
  const w = { id: "s", name: "App", status: "idle" };
  panel.activity = new Map();
  panel.stackMap = { s: [{ dev: false }] };
  panel.stackButton = () => "container";
  panel.agentsUnder = new UnderSpaces();
  panel.agentsUnder.groups = new Map();
  const row = () => panel.row({ w }, {}, {}).children.at(-1).children;
  panel.showAgents = true;
  const empty = row();
  assert.equal(empty.at(-2), "container");
  assert.deepEqual(empty.at(-1).children, []);
  assert.equal(empty.at(-1).props.on_click, undefined);
  panel.agentsUnder.groups.set("s", [agent("t1", "s")]);
  const active = row();
  assert.equal(active.at(-2), "container");
  assert.equal(active.at(-1).props.id, "agents-fold-s");
  for (const key of ["size", "mr"]) assert.equal(empty.at(-1).props[key], active.at(-1).props[key]);
  panel.showAgents = false;
  assert.equal(row().at(-1), "container");
});

test("a worktree badge stays inside the mark and does not move the label", () => {
  const panel = sidebarForRows();
  panel.stackMap = {};
  const w = { id: "s", name: "App", status: "idle" };
  for (const icon of [null, "star"]) {
    panel.spaceIcons = { s: icon };
    for (const count of [0, 1, 12]) {
      panel.activity = new Map([["s", { count, status: "idle" }]]);
      const content = panel.row({ w, tree: "└─" }, {}, {}).children.at(-1);
      const [slot, label] = content.children;
      assert.equal(content.props.pl + slot.props.size + content.props.gap, 44);
      assert.equal(label.children[0], w.name);
      assert.equal(slot.children.length, count ? 2 : 1);
      if (count) assert.ok("absolute" in slot.children[1].props);
    }
  }
});

test("each agent's tasks go between its row and its helpers, a kept helper's under the helper", () => {
  const host = {
    ...rows, TaskReader, TaskView,
    helpersOf: () => ({ folded: false, forced: false }),
    subRow: (_t, s, o) => `helper ${s.t.address}${o.chip ? ` with ${o.chip}` : ""}`,
  };
  const { UnderSpaces } = functionsFrom(source("./agents.js"), host, ["UnderSpaces"]);
  const u = new UnderSpaces();
  u.row = (_t, a, _pl, _subs, _helpers) => `row ${a.address}`;
  const list = [agent("t1", "a"), agent("t2", "a")];
  u.all = [live("t2", "t1", "working"), live("t3", "t1", "working")];
  u.groups = bySpace(list, u.all);
  u.byAddress = new Map(list.map((a) => [a.address, a]));
  u.listed = new Map();
  u.width = 268;
  taskLists.clear();
  taskLists.set("t1", [{ text: "Build", status: "active" }]);
  taskLists.set("t2", [{ text: "Check", status: "pending" }]);
  assert.deepEqual([...u.rows({}, "a", 30)], [
    "row t1",
    "tasks of t1 at 30",
    "helper t2 with chip of t2",
    "tasks of t2 at 47",
    "helper t3",
  ]);
  taskLists.clear();
  assert.deepEqual([...u.rows({}, "a", 30)], ["row t1", "helper t2", "helper t3"]);
});

test("the sidebar reads tasks only while the agents are under their spaces", () => {
  started.length = 0;
  new UnderSpaces().start({});
  assert.deepEqual(started, [under]);
});
