/**
 * Ends the process of a test file that something its tests left behind
 * keeps running, e.g. a timer, a server or a browser, also of a test that
 * --test-timeout ended, which ends the test alone: node --test would wait
 * for it for ever. The file fails for it, and says what it was. The
 * Makefile's RUN_JS_TESTS loads this before each test file. Not node's own
 * --test-force-exit: that exits at once, and what the file still had to
 * write is lost, e.g. its last tests' results.
 */
"use strict";

const { writeSync } = require("node:fs");
const { after } = require("node:test");

/** How long the file's own after hooks and its output may take, in ms. */
const GRACE_MS = 10_000;

// Not a stand-in a test puts in its place.
const { setTimeout } = globalThis;

// In the test files' processes alone, not in that of node --test, which
// starts them.
if (process.env.NODE_TEST_CONTEXT) {
  after(() => {
    setTimeout(() => {
      // Its stdin and its output are pipes, always there.
      const left = process
        .getActiveResourcesInfo()
        .filter((what) => what !== "PipeWrap");
      writeSync(
        2,
        `still running ${GRACE_MS / 1000} s after its last test, ` +
          `by what its tests left behind: ${left.join(", ")}\n`,
      );
      process.exit(1);
    }, GRACE_MS).unref();
  });
}
