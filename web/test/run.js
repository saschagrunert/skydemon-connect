/**
 * Runs the test files given, as node --test does, but each part's longest
 * first, see parts.js: node --test starts them by name, whatever the order
 * it is given them in. The flags node gets before it go to each file, too:
 *
 *   node --test-timeout=180000 web/test/run.js web/test/*.browser.js
 */
import path from "node:path";
import { argv, stdout } from "node:process";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { inOrder, partToRun, timesToSplitBy } from "./parts.js";

const files = argv.slice(2).map((file) => path.resolve(file));
if (files.length === 0) {
  throw new Error("usage: node web/test/run.js <test file>...");
}

// As node --test does, e.g. of Ctrl+C: what runs is ended, and named.
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => stop.abort());
}

// Passed only once the whole run says so.
process.exitCode = 1;
run({
  signal: stop.signal,
  files: inOrder(files, await timesToSplitBy(), ...partToRun()),
  concurrency: true,
})
  .on("test:summary", ({ file, success }) => {
    if (file === undefined && success) {
      process.exitCode = 0;
    }
  })
  .compose(spec)
  .pipe(stdout);
