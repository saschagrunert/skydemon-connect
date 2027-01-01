/**
 * How the tests in a browser are split into the parts CI runs beside each
 * other, see parts.js.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inOrder, median, partsFor, split, sum } from "./parts.js";

const MINUTE = 60_000;

/** Made-up times: 40 files of 1 to 79 tests, of a second to 20 each. */
const times = new Map(
  Array.from({ length: 40 }, (_, file) => [
    `file ${file}`,
    new Map(
      Array.from({ length: 1 + file * 2 }, (__, at) => [
        `test ${at}`,
        1000 * (1 + ((file * 7 + at * 13) % 20)),
      ]),
    ),
  ]),
);

/** The times of the tests in each part, by file. */
function partsOf(given, parts) {
  const of = Array.from({ length: parts }, () => new Map());
  for (const [file, tests] of split(given, parts)) {
    for (const [name, part] of tests) {
      const ms = given.get(file).get(name);
      of[part - 1].set(file, (of[part - 1].get(file) ?? 0) + ms);
    }
  }
  return of;
}

const add = (list) => list.reduce((all, one) => all + one, 0);

test("each part takes as long as the others, with few files", () => {
  const all = add([...times.values()].flatMap((tests) => [...tests.values()]));
  for (const parts of [1, 2, 7, 12]) {
    for (const files of partsOf(times, parts)) {
      // Each of its three pieces is off by a test's time at most.
      const took = add([...files.values()]);
      assert.ok(Math.abs(took - all / parts) <= 3 * 20_000, `${took}`);
      assert.ok(parts < 12 || files.size <= 15, `${files.size} files`);
    }
  }
});

test("every test is in a part, the same one however the times are sorted", () => {
  const parts = split(times, 5);
  const turned = new Map(
    [...times]
      .reverse()
      .map(([file, tests]) => [file, new Map([...tests].reverse())]),
  );
  for (const [file, tests] of split(turned, 5)) {
    assert.equal(tests.size, times.get(file).size);
    for (const [name, part] of tests) {
      assert.ok(part >= 1 && part <= 5);
      assert.equal(parts.get(file).get(name), part);
    }
  }
});

test("there are as many parts as the tests take, within bounds", () => {
  const taking = (ms) => new Map([["a", new Map([["one", ms]])]]);
  assert.equal(partsFor(new Map()), 12);
  assert.equal(partsFor(taking(1)), 1);
  assert.equal(partsFor(taking(15 * MINUTE)), 1);
  assert.equal(partsFor(taking(16 * MINUTE)), 2);
  assert.equal(partsFor(taking(170 * MINUTE)), 12);
  assert.equal(partsFor(taking(1000 * MINUTE)), 12);
});

test("a part starts its longest file first, after those not timed yet", () => {
  const few = new Map([
    ["a", new Map([["one", 10]])],
    ["b", new Map([["one", 30]])],
    ["c", new Map([["one", 20]])],
  ]);
  const files = ["a", "b", "c", "d"].map((one) => `/web/${one}.browser.js`);
  const order = (...part) =>
    inOrder(files, few, ...part).map((one) => one.at("/web/".length));
  assert.deepEqual(order(1, 1), ["d", "b", "c", "a"]);
  // Without any times, as they are given.
  assert.deepEqual(inOrder(files, new Map(), 1, 2), files);
});

test("a test's time is the median of the runs that had it", () => {
  const run = (ms, more = []) =>
    new Map([["a", new Map([["one", ms], ...more])]]);
  const of = median([run(50), run(10, [["new", 7]]), run(20), new Map()]);
  assert.deepEqual(
    [...of.get("a")],
    [
      ["one", 20],
      ["new", 7],
    ],
  );
});

test("a run's times are of all tests, each run in one of its parts", () => {
  const left = (...ran) => ({ file: "a", tests: ["one", "two"], ran });
  const both = sum([left(["one", 5]), left(["two", 6])]);
  assert.deepEqual(
    [...both.get("a")],
    [
      ["one", 5],
      ["two", 6],
    ],
  );
  assert.throws(() => sum([left(["one", 5]), left()]), /two: 0 times, not 1/);
  assert.throws(
    () => sum([left(["one", 5], ["two", 6]), left(["two", 6])]),
    /two: 2 times, not 1/,
  );
  assert.throws(() => sum([]), /ran once/);
});
