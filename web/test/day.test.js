/**
 * What a screen reader and the fold say of an airfield's hours by the forecast.
 * How the strip looks, runways.browser.js tests.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayBy, dayWords } from "../page/day.js";

const FROM = Date.UTC(2026, 5, 20, 22);

/** An hour with nothing in it. */
const FAIR = { low: 10, rainMm: 0, gustKt: 8, fog: false, thunder: false };

/** So many hours from 22:00Z on, some of them others. */
const day = (count, others = {}, by = ["ICON-D2"]) => ({
  from: FROM,
  by,
  hours: Array.from({ length: count }, (_, i) => ({ ...FAIR, ...others[i] })),
});

test("the hours in words are only what there is to know", () => {
  for (const [what, one, words] of [
    ["fair", day(24), "By ICON-D2, 22:00Z to 22:00Z: gusts up to 8 kt"],
    [
      "some of all",
      day(6, {
        0: { low: 60 },
        1: { low: 100, rainMm: 0.3 },
        2: { rainMm: 2.4, thunder: true, gustKt: 31 },
        3: { fog: true },
        5: { fog: true, low: 59 },
      }),
      "By ICON-D2, 22:00Z to 04:00Z: thunderstorms 00:00Z to 01:00Z; " +
        "fog 01:00Z to 02:00Z and 03:00Z to 04:00Z; low cloud 22:00Z to 00:00Z; " +
        "rain or snow 23:00Z to 01:00Z, up to 2.4 mm an hour; gusts up to 31 kt",
    ],
    [
      "nothing known",
      day(2, {
        0: { low: null, rainMm: null, gustKt: null },
        1: { low: null, rainMm: null, gustKt: null },
      }),
      "By ICON-D2, 22:00Z to 00:00Z: gusts not known",
    ],
    [
      "two models",
      day(3, {}, ["ICON-D2", "ICON-EU"]),
      "By ICON-D2 and ICON-EU, 22:00Z to 01:00Z: gusts up to 8 kt",
    ],
  ]) {
    assert.equal(dayWords(one), words, what);
  }
});

test("the note names each model once, and none without a strip", () => {
  assert.equal(dayBy([{ day: null }, { day: null }]), "");
  assert.equal(
    dayBy([
      { day: day(1) },
      { day: null },
      { day: day(1, {}, ["ICON-D2", "ICON-EU"]) },
    ]),
    "Low cloud, rain and gusts by the hour: ICON-D2 and ICON-EU. " +
      "A model knows no ceiling and misses much of the fog.",
  );
});
