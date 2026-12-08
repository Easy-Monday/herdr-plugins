// Story #74: a setting for done sub-issues (`showDoneSub`, epic #73 prototype variant 1 at c406df5),
// separate from the one for done top-level items (`showDone`), in mods/project-board/src/board.js.
// Done sub-issue: Status Done, or closed and off the board (no Status). Trees are built by hand.
import { test } from "node:test";
import assert from "node:assert/strict";

// Imported per test, so each T-line reports its own result.
const board = () => import("../../mods/project-board/src/board.js");

const DONE = { name: "Done", color: "PURPLE" };
const MOVING = { name: "In Progress", color: "YELLOW" };
const node = (key, status, children = [], { state = status === DONE ? "CLOSED" : "OPEN", summary } = {}) => ({
  key,
  type: "Issue",
  number: Number(key.replace(/\D/g, "")) || null,
  title: `Item ${key}`,
  state,
  stateReason: state === "CLOSED" ? "COMPLETED" : null,
  isDraft: false,
  status,
  summary: summary ?? (children.length ? { total: children.length, completed: 0, percentCompleted: 0 } : null),
  subIssues: [],
  children,
});
// A sub-issue that is not on the board: no Status, only GitHub's open/closed state.
const offBoard = (key, state) => node(key, null, [], { state });
// The key of each item row, in order. Rows that are not an item's own row (such as the design's
// "All N sub-issues are done" line) are left out: these trees never hide every sub-issue of a parent.
const keys = (rows) => rows.filter((r) => !r.allDone && !r.done).map((r) => (r.node ?? r).key);

test("#74 T-1: should leave out a Done child of an expanded parent and keep its open sibling when visibleRows is called with done sub-issues hidden, with top-level done both shown and hidden", async () => {
  const { visibleRows } = await board();
  const tree = [node("I_1", MOVING, [node("I_11", DONE), node("I_12", MOVING)]), node("I_2", DONE)];
  const expanded = new Set(["I_1"]);

  assert.deepEqual(keys(visibleRows(tree, { showDone: false, showDoneSub: false, expanded })), ["I_1", "I_12"]);
  assert.deepEqual(keys(visibleRows(tree, { showDone: true, showDoneSub: false, expanded })), ["I_1", "I_12", "I_2"]);
});

test("#74 T-2: should leave out a closed off-board child (status: null, state: CLOSED) with done sub-issues hidden and keep it with them shown", async () => {
  const { visibleRows } = await board();
  const tree = [node("I_1", MOVING, [offBoard("I_11", "CLOSED"), offBoard("I_12", "OPEN")])];
  const expanded = new Set(["I_1"]);

  assert.deepEqual(keys(visibleRows(tree, { showDone: false, showDoneSub: false, expanded })), ["I_1", "I_12"]);
  assert.deepEqual(keys(visibleRows(tree, { showDone: false, showDoneSub: true, expanded })), ["I_1", "I_11", "I_12"]);
});

test("#74 T-3: should apply the rule at depth 2, and leave out a done child together with its open children, with done sub-issues hidden", async () => {
  const { visibleRows } = await board();
  // I_1 > I_2 (open) > [I_21 Done, I_22 open]; I_1 > I_3 (Done) > [I_31 open]; I_1 > I_4 (open).
  const tree = [
    node("I_1", MOVING, [
      node("I_2", MOVING, [node("I_21", DONE), node("I_22", MOVING)]),
      node("I_3", DONE, [node("I_31", MOVING)]),
      node("I_4", MOVING),
    ]),
  ];
  const expanded = new Set(["I_1", "I_2", "I_3"]);

  assert.deepEqual(keys(visibleRows(tree, { showDone: false, showDoneSub: false, expanded })), ["I_1", "I_2", "I_22", "I_4"]);
  assert.deepEqual(keys(visibleRows(tree, { showDone: false, showDoneSub: true, expanded })), ["I_1", "I_2", "I_21", "I_22", "I_3", "I_31", "I_4"]);
});

test("#74 T-4: should filter Done top-level items by the top-level setting only, whatever the sub-issue setting is", async () => {
  const { visibleRows } = await board();
  // I_9 is a Done top-level item; I_1's Done sub-issue I_11 follows only the sub-issue setting.
  const tree = [node("I_1", MOVING, [node("I_11", DONE), node("I_12", MOVING)]), node("I_9", DONE)];
  const expanded = new Set(["I_1"]);
  const rows = (showDone, showDoneSub) => keys(visibleRows(tree, { showDone, showDoneSub, expanded }));

  assert.deepEqual(rows(false, false), ["I_1", "I_12"]);
  assert.deepEqual(rows(false, true), ["I_1", "I_11", "I_12"]);
  assert.deepEqual(rows(true, false), ["I_1", "I_12", "I_9"]);
  assert.deepEqual(rows(true, true), ["I_1", "I_11", "I_12", "I_9"]);
});

test("#74 T-6: should give the same progress(summary) for the parent whatever the sub-issue setting is", async () => {
  const { visibleRows, progress } = await board();
  // GitHub's summary: 1 of 2 sub-issues closed. The bar reads it, not the rows on screen.
  const summary = { total: 2, completed: 1, percentCompleted: 50 };
  const tree = [node("I_1", MOVING, [node("I_11", DONE), node("I_12", MOVING)], { summary })];
  const expanded = new Set(["I_1"]);
  const parent = (showDoneSub) => {
    const rows = visibleRows(tree, { showDone: false, showDoneSub, expanded });
    const row = rows.find((r) => (r.node ?? r).key === "I_1");
    return { keys: keys(rows), percent: progress((row.node ?? row).summary) };
  };

  const hidden = parent(false);
  const shown = parent(true);
  assert.deepEqual(hidden.keys, ["I_1", "I_12"], "the Done sub-issue is hidden");
  assert.deepEqual(shown.keys, ["I_1", "I_11", "I_12"], "the Done sub-issue shows");
  assert.equal(hidden.percent, 50);
  assert.equal(shown.percent, 50);
});
