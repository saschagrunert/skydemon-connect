// Tells when the pinned ESLint recommends a rule that eslint.config.mjs,
// which lists them by hand, doesn't have, e.g. after Dependabot's bump of
// it: then it is added there, or below with its reason. make lint-js and
// verify-js run it, where ESLint is installed, outside the checkout, which
// require finds by NODE_PATH and import doesn't.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import config from "../../eslint.config.mjs";

// Left out on purpose, as eslint.config.mjs says.
const leftOut = ["preserve-caught-error"];

test("eslint.config.mjs has ESLint's recommended rules", () => {
  const require = createRequire(import.meta.url);
  // As eslint:recommended is made of them; the package of that list,
  // @eslint/js, doesn't come with ESLint.
  const { builtinRules } = require("eslint/use-at-your-own-risk");
  const recommended = [...builtinRules]
    .filter(([, rule]) => rule.meta.docs?.recommended)
    .map(([name]) => name);

  assert.ok(recommended.length > 50, `only ${recommended.length} recommended`);

  for (const { files, rules } of config.filter((entry) => entry.files)) {
    assert.deepEqual(
      recommended.filter((name) => !rules[name]),
      leftOut,
      `of ${files}`,
    );
  }
});
