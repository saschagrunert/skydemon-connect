/**
 * What is said of the lines the tests in a browser ran, see coverage.js.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execPath } from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("coverage.js", import.meta.url));

test("what two test files ran adds up, and fails below the least share", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "coverage-"));
  t.after(() => rm(folder, { recursive: true }));
  const lcov = path.join(folder, "lcov.info");
  /** @type {Record<string, [line: number, times: number][]>[]} */
  const left = [
    {
      "app.js": [
        [1, 1],
        [2, 0],
      ],
      "page/air.js": [
        [3, 0],
        [7, 0],
        [8, 0],
        [9, 0],
      ],
    },
    {
      "app.js": [
        [1, 0],
        [2, 4],
      ],
      "draw/sky.js": [
        [5, 1],
        [6, 0],
      ],
    },
  ];
  for (const [i, kept] of left.entries()) {
    await writeFile(path.join(folder, `${i}.json`), JSON.stringify(kept));
  }
  const run = (/** @type {string[]} */ ...least) =>
    spawnSync(execPath, [SCRIPT, folder, lcov, ...least], {
      encoding: "utf8",
      env: {},
    });

  const { status, stdout } = run();
  assert.equal(status, 0);
  assert.equal(
    stdout,
    `| Scripts | Lines run | Lines | |
| --- | ---: | ---: | ---: |
| web | 2 | 2 | 100.0 % |
| web/draw | 1 | 2 | 50.0 % |
| web/page | 0 | 4 | 0.0 % |
| all | 3 | 8 | 37.5 % |

| Most lines not run | | Which |
| --- | ---: | --- |
| web/page/air.js | 4 | 3, 7-9 |
| web/draw/sky.js | 1 | 6 |
`,
  );
  assert.match(
    await readFile(lcov, "utf8"),
    /^SF:web\/app\.js\nDA:1,1\nDA:2,4\n/,
  );
  assert.equal(run("37.5").status, 0);

  const short = run("37.6");
  assert.equal(short.status, 1);
  assert.match(short.stderr, /run 37\.50 % of the lines, less than 37\.6 %/);
  assert.equal(run("much").status, 1);
});
