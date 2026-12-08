// Story #75: epic #73 acceptance. Drives the merged panel end to end through the harness, with the
// controls the owner chose in the prototype (variant 1 at c406df5, built in story #74): two header
// toggles, "Done items" (done top-level items) and "Done sub-issues" (done sub-issues under expanded rows).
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

// The panel's world: one terminal in a folder whose origin is github.com/<repo>, and one linked
// board whose items are an open epic (2 of 3 sub-issues closed: 67%) with a Done sub-issue on the
// board, a closed one off the board and an open one, plus a Done top-level item. Titles carry a
// fresh suffix, so each test asserts only on its own data.
function epicWithDone() {
  const s = id();
  const t = {
    epic: `Epic ${s}`,
    doneSub: `Finished story ${s}`,
    closedSub: `Closed task ${s}`,
    openSub: `Open story ${s}`,
    doneTop: `Shipped ${s}`,
  };
  const nodes = [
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
  ];
  const folder = `/w/${s}`;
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
    if (verb === "remote" && rest[0] === "get-url") return ok(`git@github.com:own-${s}/web-${s}.git\n`);
    if (verb === "symbolic-ref") return ok("main\n");
    if (verb === "config") return ok("origin\n");
    return fail(1, `unexpected git ${args.join(" ")}`);
  };
  herdrStub.spaces = [{ id: `s-${s}`, folder: "/home/test", machine: null, active: true, tabs: [{ id: "t1", active: true }] }];
  herdrStub.panes = [{ pane: `p-${s}`, terminal: `term-${s}`, tab: "t1", cwd: folder, focused: true }];
  return t;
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

// Every node with the chain of its ancestors, outermost first.
function* withAncestors(node, above = []) {
  if (node == null || typeof node !== "object") return;
  yield [node, above];
  for (const kid of node.kids ?? []) yield* withAncestors(kid, [...above, node]);
}

// The innermost ancestor of `node` that shows text: the row it sits on.
const lineOf = (above) => [...above].reverse().find((a) => text(a).trim());

// Clicks the sub-issues chevron on the row titled `title`.
async function expand(tree, title) {
  for (const [node, above] of withAncestors(tree)) {
    if (!/^(Expand|Collapse) sub-issues$/.test(node.props.accessibility_label ?? "")) continue;
    if (text(lineOf(above) ?? "").includes(title)) {
      await node.handlers.on_click({}, cx);
      await settle();
      return;
    }
  }
  assert.fail(`no sub-issues chevron on the row "${title}"`);
}

// The progress bar labels ("N% of sub-issues closed") on the row titled `title`: bars whose
// innermost ancestor naming `title` names no other row (rows are siblings in the list).
function progressOn(tree, title) {
  const labels = [];
  for (const [node, above] of withAncestors(tree)) {
    const label = node.props.accessibility_label ?? "";
    const row = [...above].reverse().find((a) => text(a).includes(title));
    if (/% of sub-issues closed$/.test(label) && row && !/#\d+.*#\d+/s.test(text(row))) labels.push(label);
  }
  return labels;
}

const shows = (render, title) => text(render()).includes(title);

test("T-1 (#75, AC-1): should hide a done sub-issue (on the board with Status Done, and one closed off the board) under an expanded parent while done sub-issues are hidden, and keep its open sibling", async () => {
  freshStorage();
  const t = epicWithDone();
  const render = await open();
  await expand(render(), t.epic);

  // Done sub-issues hidden (the default), with Done items off and then on: whatever the top-level setting says.
  for (const items of ["off", "on"]) {
    if (items === "on") await press(render(), "Done items");
    const screen = text(render());
    assert.ok(screen.includes(t.epic), `Done items ${items}: the expanded epic is missing: ${screen}`);
    assert.ok(screen.includes(t.openSub), `Done items ${items}: the open sub-issue is missing: ${screen}`);
    assert.ok(!screen.includes(t.doneSub), `Done items ${items}: the Done sub-issue on the board shows: ${screen}`);
    assert.ok(!screen.includes(t.closedSub), `Done items ${items}: the closed sub-issue off the board shows: ${screen}`);
  }
});

test("T-2 (#75, AC-2): should show those done sub-issues again after the sub-issue setting is switched to shown", async () => {
  freshStorage();
  const t = epicWithDone();
  const render = await open();
  await expand(render(), t.epic);
  assert.ok(!shows(render, t.doneSub) && !shows(render, t.closedSub), "done sub-issues show before the switch");

  await press(render(), "Done sub-issues");
  const screen = text(render());
  for (const title of [t.doneSub, t.closedSub, t.openSub]) {
    assert.ok(screen.includes(title), `"${title}" is missing under the epic with done sub-issues shown: ${screen}`);
  }
});

test("T-3 (#75, AC-3): should keep a Done top-level item hidden while done sub-issues are shown, and show it while done sub-issues are hidden and done top-level items are shown", async () => {
  freshStorage();
  const t = epicWithDone();
  const render = await open();
  await expand(render(), t.epic);

  // Done sub-issues shown, Done items hidden.
  await press(render(), "Done sub-issues");
  let screen = text(render());
  assert.ok(screen.includes(t.doneSub), `done sub-issues shown, but the Done sub-issue is missing: ${screen}`);
  assert.ok(!screen.includes(t.doneTop), `done sub-issues shown made the Done top-level item show: ${screen}`);

  // The other way round: Done sub-issues hidden, Done items shown.
  await press(render(), "Done sub-issues");
  await press(render(), "Done items");
  screen = text(render());
  assert.ok(screen.includes(t.doneTop), `Done items shown, but the Done top-level item is missing: ${screen}`);
  assert.ok(!screen.includes(t.doneSub), `Done items shown made the Done sub-issue show: ${screen}`);
});

test("T-4 (#75, AC-4): should keep both settings after the mod reloads", async () => {
  freshStorage();
  const t = epicWithDone();

  // Both switched from their defaults (off) to on, then the mod reloads.
  let render = await open();
  await press(render(), "Done items");
  await press(render(), "Done sub-issues");
  render = await open();
  await expand(render(), t.epic); // expanded rows are not part of these settings
  assert.ok(shows(render, t.doneTop), "after reload Done items is no longer on");
  assert.ok(shows(render, t.doneSub) && shows(render, t.closedSub), "after reload Done sub-issues is no longer on");

  // Done items switched back off, Done sub-issues left on, then the mod reloads again.
  await press(render(), "Done items");
  render = await open();
  await expand(render(), t.epic);
  assert.ok(!shows(render, t.doneTop), "after the second reload Done items is on again");
  assert.ok(shows(render, t.doneSub) && shows(render, t.closedSub), "after the second reload Done sub-issues is no longer on");
  assert.ok(shows(render, t.openSub), "the open sub-issue is missing");
});

test("T-5 (#75, AC-5): should keep the parent's progress percentage unchanged when its done sub-issues are hidden", async () => {
  freshStorage();
  const t = epicWithDone();
  const render = await open();
  const collapsed = progressOn(render(), t.epic);
  assert.deepEqual(collapsed, ["67% of sub-issues closed"], `the epic's progress before expanding: ${collapsed}`);

  await expand(render(), t.epic);
  assert.ok(!shows(render, t.doneSub), "the done sub-issues are not hidden");
  assert.deepEqual(progressOn(render(), t.epic), collapsed, "hiding done sub-issues changed the epic's progress");

  await press(render(), "Done sub-issues");
  assert.ok(shows(render, t.doneSub), "the done sub-issues are not shown");
  assert.deepEqual(progressOn(render(), t.epic), collapsed, "showing done sub-issues changed the epic's progress");
});
