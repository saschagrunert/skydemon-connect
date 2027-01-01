/**
 * The parts of the tests in a browser, which CI's jobs run beside each
 * other: how many there are, and which test is in which, by the time each
 * took before, a test here being one of one browser. Each run leaves the
 * times of its tests, see browsers.js, and
 *
 *   node web/test/parts.js sum <folder of its parts' times> <times>
 *
 * puts them into one file, and fails unless each test ran exactly once. Of
 * such files of the runs before
 *
 *   node web/test/parts.js plan <their folder> <times>
 *
 * makes one, with the median of each test, and says how many parts to run.
 * Each part, WEB_PART=2/12, is given that file as WEB_SPLIT, and sees by
 * itself which tests are its own: all of them must have the same file.
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { argv, env, pid } from "node:process";
import { fileURLToPath } from "node:url";

/** @typedef {Map<string, Map<string, number>>} Times ms, by file and test */

/** How many test files a part runs at once: node's, on a runner's 4 CPUs. */
const LANES = 3;

/**
 * How long the tests of a part are to take, ms: it takes another minute to
 * start, and much less would bring nothing, as the js job takes six to seven.
 * The runners differ: one takes up to half as long again as another.
 */
const TAKES = 300_000;

/**
 * So many at most, and as long as no run left its times: GitHub runs 20 jobs
 * of an account at once, and the others of a run take eight of them for the
 * first minutes. More parts would wait for those, and end later.
 */
const MOST = 12;

/**
 * How many parts there are to be.
 *
 * @param {Times} times
 */
export function partsFor(times) {
  const all = [...times.values()].flatMap((tests) => [...tests.values()]);
  const took = all.reduce((sum, ms) => sum + ms, 0);
  return all.length === 0
    ? MOST
    : Math.min(Math.max(Math.ceil(took / LANES / TAKES), 1), MOST);
}

/**
 * The part of each test that was timed, from 1 on. All tests, file by file,
 * are cut into three pieces for each part that take as long as each other, and
 * the parts get them in turn. So a part has all its lanes full and few files,
 * each of which starts a process and its browsers, and a file longer than a
 * lane goes to several parts.
 *
 * @param {Times} times
 * @param {number} parts
 * @returns {Times} with the part in the place of the time
 */
export function split(times, parts) {
  const sorted = [...times]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([file, tests]) => ({
      file,
      tests: [...tests].sort(([a], [b]) => (a < b ? -1 : 1)),
    }));
  let all = 0;
  for (const { tests } of sorted) {
    all += tests.reduce((sum, [, ms]) => sum + ms, 0);
  }
  const piece = all / (LANES * parts);
  let before = 0;
  return new Map(
    sorted.map(({ file, tests }) => [
      file,
      new Map(
        tests.map(([name, ms]) => {
          const middle = before + ms / 2;
          before += ms;
          return [name, (Math.floor(middle / piece) % parts) + 1];
        }),
      ),
    ]),
  );
}

/**
 * The files in the order to start them in: the one that takes longest in this
 * part first, so that none is left to run alone at the end, and before it
 * those nothing is known of.
 *
 * @param {string[]} files
 * @param {Times} times
 * @param {number} part
 * @param {number} parts
 */
export function inOrder(files, times, part, parts) {
  const partOf = split(times, parts);
  const takes = (/** @type {string} */ file) => {
    const name = nameOf(file);
    const tests = times.get(name);
    return tests
      ? [...tests]
          .filter(([test]) => partOf.get(name)?.get(test) === part)
          .reduce((sum, [, ms]) => sum + ms, 0)
      : Infinity;
  };
  return files
    .map((file) => ({ file, ms: takes(file) }))
    .sort((a, b) => (a.ms === b.ms ? 0 : b.ms - a.ms))
    .map(({ file }) => file);
}

/**
 * The part to run, and of how many, of WEB_PART.
 *
 * @returns {[part: number, parts: number]}
 */
export function partToRun() {
  const [part, parts] = (env.WEB_PART || "1/1").split("/").map(Number);
  if (!(part >= 1 && part <= parts)) {
    throw new Error(`WEB_PART=${env.WEB_PART} isn't as 2/4`);
  }
  return [part, parts];
}

/** The times to split the tests by, those of WEB_SPLIT, if it is given. */
export const timesToSplitBy = async () =>
  env.WEB_SPLIT ? read(env.WEB_SPLIT) : /** @type {Times} */ (new Map());

/**
 * What a test file is called among the times.
 *
 * @param {string} file
 */
export const nameOf = (file) => path.basename(file, ".browser.js");

/**
 * Leaves in the folder WEB_TIMES, for one test file, which tests it has and
 * how long those took that ran in this part, in ms.
 *
 * @param {string} file
 * @param {string[]} tests
 * @param {[test: string, ms: number][]} ran
 */
export async function leave(file, tests, ran) {
  if (!env.WEB_TIMES) {
    return;
  }
  const part = (env.WEB_PART ?? "").replace("/", "of");
  await mkdir(env.WEB_TIMES, { recursive: true });
  await writeFile(
    path.join(env.WEB_TIMES, `${nameOf(file)}-${part}-${pid}.json`),
    JSON.stringify({ file: nameOf(file), tests, ran }),
  );
}

/**
 * The times of a run, of what its parts left: it throws unless each test of
 * each file ran once, in one of them.
 *
 * @param {{ file: string, tests: string[], ran: [string, number][] }[]} left
 * @returns {Times}
 */
export function sum(left) {
  const times = /** @type {Times} */ (new Map());
  const wrong = [];
  for (const file of new Set(left.map((one) => one.file))) {
    const parts = left.filter((one) => one.file === file);
    const ran = parts.flatMap((one) => one.ran);
    times.set(file, new Map(ran));
    for (const test of new Set(parts.flatMap((one) => one.tests))) {
      const count = ran.filter(([name]) => name === test).length;
      // A name may stand for more than one test.
      const all = parts[0].tests.filter((name) => name === test).length;
      if (count !== all) {
        wrong.push(`${file}: ${test}: ${count} times, not ${all}`);
      }
    }
  }
  if (times.size === 0 || wrong.length > 0) {
    throw new Error(`not each test ran once:\n${wrong.join("\n")}`);
  }
  return times;
}

/**
 * The median of each test's times, which is of no run with a slow runner.
 *
 * @param {Times[]} runs
 * @returns {Times}
 */
export function median(runs) {
  const files = new Set(runs.flatMap((run) => [...run.keys()]));
  return new Map(
    [...files].map((file) => {
      const of = runs.map((run) => run.get(file) ?? new Map());
      const tests = new Set(of.flatMap((one) => [...one.keys()]));
      return [
        file,
        new Map(
          [...tests].map((test) => {
            const took = of
              .filter((one) => one.has(test))
              .map((one) => one.get(test))
              .sort((a, b) => a - b);
            return [test, took[Math.floor(took.length / 2)]];
          }),
        ),
      ];
    }),
  );
}

/**
 * The times in a file.
 *
 * @param {string} file
 * @returns {Promise<Times>}
 */
async function read(file) {
  const given = JSON.parse(await readFile(file, "utf8"));
  return new Map(
    Object.entries(given).map(([name, tests]) => [
      name,
      new Map(Object.entries(tests).filter(([, ms]) => ms > 0)),
    ]),
  );
}

/**
 * @param {string} file
 * @param {Times} times
 */
async function write(file, times) {
  const given = [...times].map(([name, tests]) => [
    name,
    Object.fromEntries(tests),
  ]);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(Object.fromEntries(given)));
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const [what, folder, to] = argv.slice(2);
  if (!["sum", "plan"].includes(what) || !folder || !to) {
    throw new Error("usage: node web/test/parts.js sum|plan <folder> <times>");
  }
  const files = (await readdir(folder))
    .filter((one) => one.endsWith(".json"))
    .map((one) => path.join(folder, one));
  if (what === "sum") {
    const left = files.map(async (one) =>
      JSON.parse(await readFile(one, "utf8")),
    );
    await write(to, sum(await Promise.all(left)));
  } else {
    const times = median(await Promise.all(files.map(read)));
    await write(to, times);
    console.log(partsFor(times));
  }
}
