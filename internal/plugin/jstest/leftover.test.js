"use strict";

const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

/** Runs a test file of the lines with leftover.js: its exit code and output. */
function run(t, ...lines) {
  const dir = mkdtempSync(path.join(tmpdir(), "leftover-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = path.join(dir, "made.test.js");
  writeFileSync(
    file,
    ['const { after, test } = require("node:test");', ...lines].join("\n"),
  );
  // Without what tells node that it runs a test file.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const leftover = path.join(__dirname, "leftover.js");
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--require", leftover, "--test", file],
      { env, timeout: 60_000 },
      (error, stdout) => resolve([error ? error.code : 0, stdout]),
    );
  });
}

test("a test file that a timer left behind keeps running ends, and fails", async (t) => {
  const [code, out] = await run(
    t,
    'test("passes", () => { setInterval(() => {}, 100); });',
    'after(() => console.log("the hook ran"));',
  );
  assert.equal(code, 1, out);
  assert.match(out, /still running 10 s after its last test.*: Timeout\b/);
  assert.match(out, /the hook ran/);
});

test("a test file that nothing keeps running passes, with all it wrote", async (t) => {
  const [code, out] = await run(
    t,
    'test("passes", () => console.log("x".repeat(300_000) + "end"));',
    "after(() => new Promise((resolve) => setTimeout(resolve, 100)));",
  );
  assert.equal(code, 0, out);
  assert.match(out, /xend/);
  assert.doesNotMatch(out, /still running/);
});
