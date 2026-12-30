/**
 * Which lines of the page's scripts the tests in a browser run, see
 * browsers.js: Chromium counts them while WEB_COVERAGE names a folder, each
 * test file leaves its counts there, and
 *
 *   node web/test/coverage.js <folder> <lcov file>
 *
 * adds them up, writes them as lcov and says how much of each folder of web
 * was run. The page is published without its comments, on the lines of web,
 * see internal/barejs, so a line of it is one of code, and of the same
 * number there.
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { argv, env, pid } from "node:process";
import { fileURLToPath } from "node:url";

/** How often each line was run, by the script's path in web. */
const counts = /** @type {Map<string, Map<number, number>>} */ (new Map());

/**
 * The script's path in web, null for one that isn't of web: Go's own.
 *
 * @param {string} url of the script as the page loads it
 * @param {string} page the page's address
 */
function inWeb(url, page) {
  if (!url.startsWith(page)) {
    return null;
  }
  const name = url.slice(page.length).replace(/^app-[0-9a-f]+\//, "");
  return name.endsWith(".js") && name !== "wasm_exec.js" ? name : null;
}

/**
 * Adds what Chromium counted in one page, Playwright's stopJSCoverage.
 *
 * @param {{ url: string, source?: string, functions: { ranges: { startOffset: number, endOffset: number, count: number }[] }[] }[]} entries
 * @param {string} page the page's address
 */
export function count(entries, page) {
  for (const { url, source, functions } of entries) {
    const name = inWeb(url, page);
    if (name === null || source === undefined) {
      continue;
    }
    const lines = counts.get(name) ?? new Map();
    counts.set(name, lines);
    // Of a function its own range comes first, then the blocks in it, and a
    // function in another after that one: the last that holds a line is the
    // smallest.
    const ranges = functions.flatMap((one) => one.ranges);
    let start = 0;
    for (const [at, text] of source.split("\n").entries()) {
      const from = start + text.length - text.trimStart().length;
      const to = start + text.trimEnd().length;
      start += text.length + 1;
      if (to <= from) {
        continue;
      }
      let ran = 0;
      for (const { startOffset, endOffset, count: times } of ranges) {
        if (startOffset <= from && endOffset >= to) {
          ran = times;
        }
      }
      lines.set(at + 1, (lines.get(at + 1) ?? 0) + ran);
    }
  }
}

/**
 * Leaves what was counted in the folder WEB_COVERAGE, for one test file,
 * under a name no other has: of the parts CI runs beside each other, see
 * browsers.js, each has its own processes, numbered alike, and their files
 * come into one folder.
 */
export async function keep() {
  if (!env.WEB_COVERAGE || counts.size === 0) {
    return;
  }
  await mkdir(env.WEB_COVERAGE, { recursive: true });
  const kept = Object.fromEntries(
    [...counts].map(([name, lines]) => [name, [...lines]]),
  );
  const part = (env.WEB_PART ?? "").replace("/", "of");
  const file = `${path.basename(argv[1] ?? "tests", ".js")}-${part}-${pid}.json`;
  await writeFile(path.join(env.WEB_COVERAGE, file), JSON.stringify(kept));
}

/**
 * Adds up what the test files left in folder, writes it as lcov, and
 * returns a table of it, by the folders of web.
 *
 * @param {string} folder
 * @param {string} lcov
 */
export async function sum(folder, lcov) {
  const all = /** @type {Map<string, Map<number, number>>} */ (new Map());
  for (const file of (await readdir(folder)).filter((one) =>
    one.endsWith(".json"),
  )) {
    const kept = JSON.parse(await readFile(path.join(folder, file), "utf8"));
    for (const [name, lines] of Object.entries(kept)) {
      const into = all.get(name) ?? new Map();
      all.set(name, into);
      for (const [line, times] of /** @type {[number, number][]} */ (lines)) {
        into.set(line, (into.get(line) ?? 0) + times);
      }
    }
  }
  const names = [...all.keys()].sort();
  const records = names.map((name) => {
    const lines = [...(all.get(name) ?? [])].sort(([a], [b]) => a - b);
    return [
      `SF:web/${name}`,
      ...lines.map(([line, times]) => `DA:${line},${times}`),
      `LF:${lines.length}`,
      `LH:${lines.filter(([, times]) => times > 0).length}`,
      "end_of_record",
    ].join("\n");
  });
  await mkdir(path.dirname(lcov), { recursive: true });
  await writeFile(lcov, records.join("\n") + "\n");

  const parts = /** @type {Map<string, [run: number, of: number]>} */ (
    new Map()
  );
  for (const name of names) {
    const part = name.includes("/") ? `web/${path.dirname(name)}` : "web";
    const lines = [...(all.get(name)?.values() ?? [])];
    for (const key of [part, "all"]) {
      const [run, of] = parts.get(key) ?? [0, 0];
      parts.set(key, [
        run + lines.filter((times) => times > 0).length,
        of + lines.length,
      ]);
    }
  }
  return [
    "| Scripts | Lines run | Lines | |",
    "| --- | ---: | ---: | ---: |",
    ...[...parts]
      .sort(([a], [b]) => Number(a === "all") - Number(b === "all"))
      .map(
        ([part, [run, of]]) =>
          `| ${part} | ${run} | ${of} | ${((100 * run) / (of || 1)).toFixed(1)} % |`,
      ),
  ].join("\n");
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, lcov] = argv.slice(2);
  if (!folder || !lcov) {
    throw new Error("usage: node web/test/coverage.js <folder> <lcov file>");
  }
  const table = await sum(folder, lcov);
  console.log(table);
  // A job of GitHub's shows it on the run's page.
  if (env.GITHUB_STEP_SUMMARY) {
    await writeFile(
      env.GITHUB_STEP_SUMMARY,
      `### Lines of the planner's page run by its tests in Chromium\n\n${table}\n`,
      { flag: "a" },
    );
  }
}
