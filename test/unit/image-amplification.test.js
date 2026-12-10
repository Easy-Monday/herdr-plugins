// Bug #78 (release scan F1, CWE-405): `imageLinks` (mods/project-board/src/images.js) copied a reference
// definition's URL into the output once per image that uses it, so one body under GitHub's 65,536-character
// limit grew to ~800M characters. The output must stay within 8× the body. Assertions report lengths
// only, never the output itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageLinks } from "../../mods/project-board/src/images.js";

const LIMIT = 65_536;
const BUDGET = 8;

// The definition, then `use` repeated while the body stays under the limit.
const body = (def, use) => def + use.repeat(Math.floor((LIMIT - 1 - def.length) / use.length));

function assertWithinBudget(md) {
  let out;
  try {
    out = imageLinks(md);
  } catch (e) {
    assert.fail(`imageLinks threw ${e.name} (${e.message}) on a ${md.length}-character body`);
  }
  assert.ok(
    out.length <= BUDGET * md.length,
    `${out.length} characters out for a ${md.length}-character body (budget ${BUDGET * md.length})`,
  );
}

test("#78 T-1: should return at most 8× the body's length from `imageLinks` for a body of one `<...>` definition of ~32,000 spaces and `![a]` repeated to the limit", () => {
  const md = body(`[a]: <${" ".repeat(32_000)}>\n`, "![a]");
  assert.ok(md.length < LIMIT);
  assertWithinBudget(md);
});

test("#78 T-2: should stay within the same 8× budget when a long definition URL without `<...>` is reused by the full form with an empty alt, the collapsed form and a linked image", async (t) => {
  // 4,000 characters keeps today's output in the tens of millions (far past the budget) without
  // allocating hundreds of megabytes in the test run.
  const def = `[a]: https://example.com/img/${"x".repeat(4_000)}.png\n`;
  for (const use of ["![][a]", "![a][]", "[![a]][a]"]) {
    await t.test(`\`${use}\` repeated`, () => {
      const md = body(def, use);
      assert.ok(md.length < LIMIT);
      assertWithinBudget(md);
    });
  }
});

test("#78 T-3: should still turn each of 50 uses of `![a]` with an ordinary definition into `[Open image: a](https://example.com/img/a.png)`", () => {
  const link = "[Open image: a](https://example.com/img/a.png)";
  const out = imageLinks(`[a]: https://example.com/img/a.png\n\n${Array(50).fill("![a]").join(" ")}\n`);
  assert.equal(out.split(link).length - 1, 50);
  assert.ok(!out.includes("![a]"), "an `![a]` was left as written");
});
