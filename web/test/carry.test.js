import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { isSameCraft } from "../page/carry.js";

const FILE = "../../internal/webplan/testdata/registrations.json";

test("two aircraft are one where the Go part takes them for one", async () => {
  const all = JSON.parse(await readFile(new URL(FILE, import.meta.url)));
  for (const [a, b, isSame] of all) {
    const [one, other] = [a, b].map((registration) => ({
      ...{ name: "DA40D", registration },
    }));
    assert.equal(isSameCraft(one, other), isSame, `${a} and ${b}`);
    assert.equal(isSameCraft(other, one), isSame, `${b} and ${a}`);
  }
  const none = { name: "", registration: "" };
  assert.equal(isSameCraft(none, none), false);
});
