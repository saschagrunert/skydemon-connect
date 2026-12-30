/** Figures, units and times in the page's words, see page/text.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dateOf,
  zuluAfter,
  age,
  counted,
  cut,
  distance,
  fuel,
  listed,
  measure,
  miles,
  shortOf,
  signed,
  tenth,
  unbroken,
  valueText,
  weight,
  zulu,
  zuluOfDay,
} from "../page/text.js";

const NOW = Date.UTC(2026, 5, 20, 13, 5);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

const value = (number, unit, text = "") => ({ number, unit, text });

test("figures have the units and the exactness of the drawing's", () => {
  assert.equal(plain(fuel(57.94, "L")), "57.9 L");
  assert.equal(plain(fuel(1204.5, "USG")), "1,204.5 gal");
  assert.equal(plain(weight(1056.6)), "1,057 kg");
  assert.equal(tenth(8), "8.0");
});

test("distances are whole, but for one below a mile", () => {
  assert.equal(plain(distance(73.6)), "74 NM");
  assert.equal(miles(0.44), "0.4");
  assert.equal(miles(0), "0");
});

test("a figure in the Go part's texts stays on a line with its unit", () => {
  assert.equal(
    unbroken("Takes 1,088 kg and 13.1 L for 1 h 45 min, by 2 pilots"),
    "Takes 1,088\u00a0kg and 13.1\u00a0L for 1\u00a0h 45\u00a0min, by 2 pilots",
  );
});

test("differences have a sign as wide as a figure", () => {
  assert.equal(signed(1), "+1");
  assert.equal(signed(-0.52, tenth), "−0.5");
  assert.equal(signed(0), "±0");
});

test("a time has its day where that isn't today, and its year long ago", () => {
  assert.equal(zulu(NOW), "13:05Z");
  assert.equal(zuluOfDay(NOW + HOUR, NOW), "14:05Z");
  assert.equal(plain(zuluOfDay(NOW + 24 * HOUR, NOW)), "Sun 13:05Z");
  assert.equal(plain(zuluOfDay(NOW + 6 * 24 * HOUR, NOW)), "Fri 13:05Z");
  // A week on the day's name alone would be today's.
  assert.equal(plain(zuluOfDay(NOW + 7 * 24 * HOUR, NOW)), "27 Jun, 13:05Z");
  assert.equal(plain(zuluOfDay(NOW - 24 * HOUR, NOW)), "19 Jun, 13:05Z");
  assert.equal(
    plain(zuluOfDay(Date.UTC(2024, 0, 2, 6, 30), NOW)),
    "2 Jan 2024, 06:30Z",
  );
});

test("a landing has its day where the takeoff's would be taken for it", () => {
  const lands = (from, minutes, now = NOW) => {
    const { words, isNext } = zuluAfter(from + minutes * 60_000, from, now);
    return plain(words) + (isNext ? " next day" : "");
  };
  const late = Date.UTC(2026, 5, 20, 23, 30);
  assert.equal(lands(NOW, 36), "13:41Z");
  assert.equal(lands(NOW + 24 * HOUR, 36), "13:41Z");
  // Tonight's is clear, one behind another day isn't.
  assert.equal(lands(late, 29), "23:59Z");
  assert.equal(lands(late, 30), "00:00Z next day");
  assert.equal(lands(late + 24 * HOUR, 36), "Mon 00:06Z");
  assert.equal(lands(late - 7 * 24 * HOUR, 36), "14 Jun, 00:06Z");
  assert.equal(lands(late - 24 * HOUR, 36), "00:06Z next day");
  assert.equal(lands(NOW, 24 * 60), "Sun 13:05Z");
  assert.equal(plain(dateOf(late)), "20 Jun 2026");
});

test("a plan is as old as it says, and never from the future", () => {
  assert.equal(age(NOW - 20_000, NOW), "1 minute old");
  assert.equal(age(NOW + HOUR, NOW), "1 minute old");
  assert.equal(age(NOW - 12 * MINUTE, NOW), "12 minutes old");
  assert.equal(age(NOW - 47 * HOUR, NOW), "47 hours old");
  assert.equal(age(NOW - 48 * HOUR, NOW), "2 days old");
});

test("things are counted, and listed as in a sentence", () => {
  assert.equal(counted(1, "route"), "1 route");
  assert.equal(counted(3, "route"), "3 routes");
  assert.equal(listed([]), "");
  assert.equal(listed(["A"]), "A");
  assert.equal(listed(["A", "B", "C"]), "A, B and C");
});

test("a value of the Go part's is a figure and its unit", () => {
  assert.deepEqual(measure(value(1089, "NM")), { figure: "1,089", unit: "NM" });
  assert.equal(plain(valueText(value(16400, "ft"))), "16,400 ft");
  assert.equal(plain(valueText(value(6.9, "NM/L"))), "6.9 NM/L");
  const min = (number) => plain(measure(value(number, "min")).figure);
  assert.equal(min(55), "55 min");
  assert.equal(min(105), "1 h 45 min");
  assert.deepEqual(measure(value(null, "", "DA40")), {
    figure: "DA40",
    unit: "",
  });
  // Weights are whole, fuel by weight to a tenth where it isn't.
  assert.equal(plain(valueText(value(825, "kg"))), "825 kg");
  assert.equal(plain(valueText(value(59.6, "kg"))), "59.6 kg");
  assert.equal(plain(valueText(value(16.7, "L/h"))), "16.7 L/h");
});

test("fuel that doesn't last is said as what is short", () => {
  assert.equal(plain(shortOf({ left: -3 }, "L")), "3.0 L short");
});

test("a long name is cut to a button's room, a usual one isn't", () => {
  assert.equal(cut("EDKB-EDFE"), "EDKB-EDFE");
  assert.equal(
    cut("Our trip along the river to the strip"),
    "Our trip along the rive…",
  );
  assert.equal(
    cut("Our trip to the seaside and back"),
    "Our trip to the seaside…",
  );
});
