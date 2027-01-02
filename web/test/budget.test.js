/**
 * How much the page asks Open-Meteo by itself, with a clock of the test's.
 */
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { countOf, isLimited, limit, spend, waitFor } from "../page/budget.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** An address for so many places and values. */
const url = (places, values) => {
  const list = (count) => Array(count).fill("1").join(",");
  return `https://api.open-meteo.com/v1/gfs?latitude=${list(places)}&hourly=${list(values)}`;
};

let start = Date.UTC(2026, 5, 20);
const pass = (ms) => mock.timers.setTime(Date.now() + ms);
beforeEach(() => {
  mock.timers.reset();
  // Later than all of the test before.
  start += 24 * HOUR;
  mock.timers.enable({ apis: ["Date"], now: start });
});

test("a request counts for its places, and more with many values", () => {
  assert.equal(countOf(url(6, 4)), 6);
  assert.equal(countOf(url(10, 47)), 47);
  // Each value counts for each model.
  assert.equal(countOf(`${url(2, 6)}&models=a,b,c,d`), 4.8);
});

test("the page waits for its share of a minute", () => {
  assert.equal(waitFor([url(10, 100)]), 0);
  spend(url(10, 100));
  pass(20_000);
  spend(url(10, 100));
  pass(10_000);
  assert.equal(waitFor([url(10, 100)]), 0);
  spend(url(10, 100));
  // The first of them has to be a minute ago.
  assert.equal(waitFor([url(10, 100)]), 30_000);
  assert.equal(waitFor([url(20, 100)]), 50_000);
  pass(30_000);
  assert.equal(waitFor([url(10, 100)]), 0);
});

test("one larger than the share goes once nothing else went", () => {
  assert.equal(waitFor([url(60, 83)]), 0);
  spend(url(1, 1));
  assert.equal(waitFor([url(60, 83)]), MINUTE);
});

test("the share of an hour ends it until that is over", () => {
  for (let i = 0; i < 5; i++) {
    spend(url(60, 83));
    pass(2 * MINUTE);
  }
  assert.equal(waitFor([url(6, 47)]), Infinity);
  pass(HOUR - 10 * MINUTE);
  assert.equal(waitFor([url(6, 47)]), 0);
});

test("once Open-Meteo takes no more, that is so for an hour", () => {
  assert.equal(isLimited(), false);
  limit();
  pass(HOUR - 1);
  assert.equal(isLimited(), true);
  pass(1);
  assert.equal(isLimited(), false);
});

test("it says itself how long that is so", () => {
  const until = (said) => {
    limit(said);
    const from = Date.now();
    while (isLimited()) {
      pass(MINUTE);
    }
    return (Date.now() - from) / MINUTE;
  };
  const said = (when) =>
    `{"reason":"${when} API request limit exceeded. Please try again later."}`;
  assert.equal(until(said("Minutely")), 1);
  assert.equal(until(said("Hourly")), 60);
  // One for a minute doesn't end a longer one.
  limit(said("Hourly"));
  assert.equal(until(said("Minutely")), 60);
  // That of a day begins anew with the day, by UTC.
  const passed = (Date.now() / MINUTE) % (24 * 60);
  assert.equal(until(said("Daily")), 24 * 60 - passed);
});
