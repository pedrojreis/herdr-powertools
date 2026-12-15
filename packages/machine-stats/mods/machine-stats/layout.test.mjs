// node --test packages/machine-stats/mods/machine-stats/layout.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layout = JSON.parse(readFileSync(new URL("../../../../layouts/herdr-powertools.json", import.meta.url), "utf8"));

test("the Power Tools layout loads without this package", () => {
  // Herdr asks for the mod of every block unless the block is hidden in the file or the `set`
  // of some option hides it or a node above it (Spotify Mini's notes, issue #19).
  const hideable = new Set(Object.values(layout.options ?? {}).flatMap(option => Object.values(option.set ?? {}))
    .flatMap(patches => Object.entries(patches)).filter(([, patch]) => patch.hidden === true).map(([id]) => id));
  const required = [], blocks = [];
  const visit = (node, optional) => {
    optional ||= node.hidden === true || hideable.has(node.id);
    if (node.content?.mod === "machine-stats") { blocks.push(node.id); if (!optional) required.push(node.id); }
    for (const child of node.children ?? []) visit(child, optional);
  };
  visit(layout, false);
  assert.deepEqual(blocks, ["machine-stats"]);
  assert.deepEqual(required, []);
  // The mod is named nowhere but in that block.
  assert.equal(JSON.stringify(layout).split('"mod":"machine-stats"').length - 1, blocks.length);
  assert.equal(layout.options.machine_stats, undefined);
});

test("the collector block takes no room and draws nothing", () => {
  const find = (node) => node.id === "machine-stats" ? node : (node.children ?? []).map(find).find(Boolean);
  const block = find(layout);
  assert.deepEqual(block.size, { px: 0 });
  assert.equal(block.content.props.headless, true);
});

test("only appearance and UI options remain under Look", () => {
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps", "sidebar_button", "space_marks", "agents", "helpers"]);
  assert.ok(layout.options.pane_gaps.set, "Herdr checks optional dependencies only with an option set");
});
