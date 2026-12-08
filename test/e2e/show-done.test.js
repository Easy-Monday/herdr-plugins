// Story #7: "Show done" in the header, remembered across reloads, and the empty-board notice.
// Story #74 (epic #73, prototype variant 1 at c406df5): "Show done" became "Done items" (done top-level
// items), next to a new "Done sub-issues" toggle (done sub-issues under expanded rows); both remembered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { herdrStub, mount, settle, tick, text, walk, cx } from "../support/harness.js";
import { issue, subIssue, itemsPage } from "../support/items.js";

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const fail = (code, stderr = "") => ({ code, stdout: "", stderr });
const id = () => randomUUID().slice(0, 8);
const DONE = { name: "Done", color: "PURPLE" };
const MOVING = { name: "In Progress", color: "YELLOW" };

// Herdr gives each mod copy its own localStorage; Node has none, so each test gets a fresh one
// in memory. It outlives the views a test mounts, as Herdr's does across a reload.
function freshStorage() {
  const data = new Map();
  const storage = {
    getItem: (k) => (data.has(String(k)) ? data.get(String(k)) : null),
    setItem: (k, v) => void data.set(String(k), String(v)),
    removeItem: (k) => void data.delete(String(k)),
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    get length() { return data.size; },
    flush: async () => {},
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
}

// A folder whose origin is github.com/<repo>, with one linked board holding `nodes` (one page).
function world(s, nodes) {
  const folder = `/w/${s}`;
  const repo = `own-${s}/web-${s}`;
  const project = { id: `PVT_${s}`, number: 11, title: `Board ${s}`, closed: false };
  herdrStub.exec = (command, args, options = {}) => {
    if (command === "gh") {
      const asked = args.join(" ");
      if (args[0] !== "api" || args[1] !== "graphql") return fail(1, `unexpected gh ${asked}`);
      if (/projectsV2/.test(asked))
        return ok(JSON.stringify({ data: { repository: { projectsV2: { nodes: [project], pageInfo: { hasNextPage: false, endCursor: null } } } } }));
      if (args.includes(`id=${project.id}`)) return ok(JSON.stringify(itemsPage(nodes)));
      return fail(1, `unexpected gh ${asked}`);
    }
    if (command !== "git" || options.cwd !== folder) return fail(128, "fatal: not a git repository");
    const [verb, ...rest] = args;
    if (verb === "remote" && rest.length === 0) return ok("origin\n");
    if (verb === "remote" && rest[0] === "get-url") return ok(`git@github.com:${repo}.git\n`);
    if (verb === "symbolic-ref") return ok("main\n");
    if (verb === "config") return ok("origin\n");
    return fail(1, `unexpected git ${args.join(" ")}`);
  };
  herdrStub.spaces = [{ id: `s-${id()}`, folder: "/home/test", machine: null, active: true, tabs: [{ id: "t1", active: true }] }];
  herdrStub.panes = [{ pane: `p-${id()}`, terminal: `term-${id()}`, tab: "t1", cwd: folder, focused: true }];
  return project;
}

// Opens the panel (a new copy of the View, as on a reload) once the board has loaded.
async function open() {
  const { render } = await mount();
  await tick();
  await settle();
  return render;
}

// Clicks the header control whose text or label is `label`.
async function press(tree, label) {
  const found = [];
  walk(tree, (n) => {
    if (n.handlers.on_click && (text(n).trim() === label || n.props.accessibility_label === label)) found.push(n);
  });
  assert.ok(found.length, `no clickable "${label}" in: ${text(tree)}`);
  await found.at(-1).handlers.on_click({}, cx);
  await settle();
}

// Clicks the header's done top-level items toggle: "Show done" until story #74, "Done items" since.
const clickShowDone = (tree) => press(tree, "Done items");

// Every node with the chain of its ancestors, outermost first.
function* withAncestors(node, above = []) {
  if (node == null || typeof node !== "object") return;
  yield [node, above];
  for (const kid of node.kids ?? []) yield* withAncestors(kid, [...above, node]);
}

// Clicks the sub-issues chevron on the row titled `title` (as in sub-issues.test.js).
async function expand(tree, title) {
  for (const [node, above] of withAncestors(tree)) {
    if (!/^(Expand|Collapse) sub-issues$/.test(node.props.accessibility_label ?? "")) continue;
    const line = [...above].reverse().find((a) => text(a).trim());
    if (line && text(line).includes(title)) {
      await node.handlers.on_click({}, cx);
      await settle();
      return;
    }
  }
  assert.fail(`no sub-issues chevron on the row "${title}"`);
}

// An open epic with a Done sub-issue on the board, a closed one off the board and an open one,
// plus a Done top-level item. Titles carry `s`, so each test asserts only on its own data.
function epicWithDone(s) {
  const t = {
    epic: `Epic ${s}`,
    doneSub: `Finished story ${s}`,
    closedSub: `Closed task ${s}`,
    openSub: `Open story ${s}`,
    doneTop: `Shipped ${s}`,
  };
  world(s, [
    issue({
      id: `I_e${s}`, number: 1, title: t.epic, status: MOVING,
      summary: { total: 3, completed: 2, percentCompleted: 67 },
      subIssues: [
        subIssue({ id: `I_d${s}`, number: 2, title: t.doneSub, state: "CLOSED", stateReason: "COMPLETED" }),
        subIssue({ id: `I_c${s}`, number: 3, title: t.closedSub, state: "CLOSED", stateReason: "COMPLETED" }),
        subIssue({ id: `I_o${s}`, number: 4, title: t.openSub }),
      ],
    }),
    issue({ id: `I_d${s}`, number: 2, title: t.doneSub, state: "CLOSED", stateReason: "COMPLETED", status: DONE }),
    issue({ id: `I_o${s}`, number: 4, title: t.openSub, status: MOVING }),
    issue({ id: `I_t${s}`, number: 5, title: t.doneTop, state: "CLOSED", stateReason: "COMPLETED", status: DONE }),
  ]);
  return t;
}

test("T-3: should keep Show done on after the mod reloads", async () => {
  freshStorage();
  const s = id();
  const moving = `Moving ${s}`;
  const finished = `Finished ${s}`;
  world(s, [
    issue({ id: `I_m${s}`, number: 1, title: moving, status: MOVING }),
    issue({ id: `I_f${s}`, number: 2, title: finished, state: "CLOSED", status: DONE }),
  ]);

  let render = await open();
  assert.ok(text(render()).includes(moving), "the moving item shows");
  assert.ok(!text(render()).includes(finished), "a Done item is hidden by default");

  await clickShowDone(render());
  assert.ok(text(render()).includes(finished), "Show done shows the Done item");

  // Reload: a new copy of the View, same mod copy (same localStorage).
  render = await open();
  assert.ok(text(render()).includes(moving), "after reload the moving item shows");
  assert.ok(text(render()).includes(finished), "after reload Show done is still on: the Done item shows");

  // Still on, not just still showing: one more click turns it off.
  await clickShowDone(render());
  assert.ok(!text(render()).includes(finished), "clicking Show done again hides the Done item");
});

test("T-4: should show the empty-board notice for a stubbed board with no items, and a notice (not an empty list) when every item is Done and Show done is off", async () => {
  // A board with no items at all.
  freshStorage();
  world(id(), []);
  let screen = text((await open())());
  assert.ok(screen.includes("This board has no items yet"), `no empty-board notice in: ${screen}`);

  // Every item Done, Show done off (the default): a notice, as in the approved prototype.
  freshStorage();
  const s = id();
  const titles = [`Shipped ${s}`, `Released ${s}`];
  world(s, titles.map((title, i) => issue({ id: `I_${i}${s}`, number: i + 1, title, state: "CLOSED", status: DONE })));
  screen = text((await open())());
  assert.ok(screen.includes("Everything on this board is done"), `no all-done notice in: ${screen}`);
  for (const t of titles) assert.ok(!screen.includes(t), `Done item "${t}" shows with Show done off`);
});

test("#74 T-5: should keep both settings after the mod reloads", async () => {
  freshStorage();
  const t = epicWithDone(id());
  const shows = (render, title) => text(render()).includes(title);

  // Defaults: both off. Expanded rows reset on a reload, so the epic is expanded after each open.
  let render = await open();
  await expand(render(), t.epic);
  assert.ok(shows(render, t.openSub), "the open sub-issue shows");
  assert.ok(!shows(render, t.doneSub), "a Done sub-issue is hidden by default");
  assert.ok(!shows(render, t.doneTop), "a Done top-level item is hidden by default");

  // Done sub-issues on, Done items off.
  await press(render(), "Done sub-issues");
  assert.ok(shows(render, t.doneSub), "Done sub-issues on shows the Done sub-issue");
  render = await open();
  await expand(render(), t.epic);
  assert.ok(shows(render, t.doneSub), "after reload Done sub-issues is still on");
  assert.ok(!shows(render, t.doneTop), "after reload Done items is still off");

  // The other way round: Done items on, Done sub-issues off.
  await press(render(), "Done items");
  await press(render(), "Done sub-issues");
  assert.ok(shows(render, t.doneTop) && !shows(render, t.doneSub), `not Done items on, Done sub-issues off: ${text(render())}`);
  render = await open();
  await expand(render(), t.epic);
  assert.ok(shows(render, t.doneTop), "after reload Done items is still on");
  assert.ok(!shows(render, t.doneSub), "after reload Done sub-issues is still off");
  assert.ok(shows(render, t.openSub), "the open sub-issue shows throughout");
});

test("#74 T-7: should hide a Done sub-issue under the expanded epic while done sub-issues are hidden and show it after the owner switches the setting", async () => {
  freshStorage();
  const t = epicWithDone(id());
  const render = await open();
  await expand(render(), t.epic);

  // Done sub-issues off (the default): the Done one and the closed off-board one are hidden, the open sibling shows.
  let screen = text(render());
  assert.ok(screen.includes(t.openSub), `the open sub-issue is missing: ${screen}`);
  assert.ok(!screen.includes(t.doneSub), `the Done sub-issue shows with Done sub-issues off: ${screen}`);
  assert.ok(!screen.includes(t.closedSub), `the closed off-board sub-issue shows with Done sub-issues off: ${screen}`);

  // Done items on doesn't change that: each setting governs its own level.
  await press(render(), "Done items");
  screen = text(render());
  assert.ok(screen.includes(t.doneTop), `Done items on, the Done top-level item is missing: ${screen}`);
  assert.ok(!screen.includes(t.doneSub), `Done items on showed the Done sub-issue: ${screen}`);

  // The owner switches Done sub-issues on: both done sub-issues show under the epic, which stays expanded.
  await press(render(), "Done sub-issues");
  screen = text(render());
  for (const title of [t.doneSub, t.closedSub, t.openSub]) assert.ok(screen.includes(title), `"${title}" is missing with Done sub-issues on: ${screen}`);

  // And off again: hidden again.
  await press(render(), "Done sub-issues");
  screen = text(render());
  assert.ok(!screen.includes(t.doneSub) && !screen.includes(t.closedSub), `done sub-issues still show after switching off: ${screen}`);
  assert.ok(screen.includes(t.openSub), "the open sub-issue is gone after switching off");
});
