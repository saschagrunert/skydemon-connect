/**
 * What the page says of the forecast wind, without a browser: when it says
 * it, wind.browser.js tests.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SENT,
  agoWords,
  aheadWords,
  asideWords,
  buttonWords,
  daysOf,
  departureNotes,
  failureWords,
  hereWords,
  ownWords,
  sameHour,
  shortAge,
  startOf,
  staysWords,
  timesOf,
} from "../page/windwords.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Saturday. */
const NOW = Date.UTC(2026, 5, 20, 13, 5);
const plain = (text) => text.replaceAll("\u00a0", " ");
const words = (list) => list.map((one) => plain(one.words));

const STATES = ["still", "asking", "counted", "old", "failed"];

test("the button says its state, in fewer words on a phone", () => {
  const said = (big) => STATES.map((one) => buttonWords(one, "7 h old", big));
  assert.deepEqual(words(said(true)), [
    "Add wind",
    "Getting wind",
    "Forecast wind",
    "Forecast wind, 7 h old",
    "No wind came",
  ]);
  assert.deepEqual(words(said(false)), [
    "Add wind",
    "Asking",
    "Forecast",
    "7 h old",
    "No wind",
  ]);
  // What is heard is of the state alone, and has the words seen in it but
  // for those of what goes on, which a tap ends.
  assert.deepEqual(
    said(true).map(({ label }) => label),
    said(false).map(({ label }) => label),
  );
  for (const { words: seen, label } of [...said(true), ...said(false)]) {
    const isHeard = seen
      .toLowerCase()
      .split(" ")
      .every((word) => label.toLowerCase().includes(word));
    assert.ok(
      isHeard || label === "Stop getting the wind",
      `${seen}: ${label}`,
    );
  }
});

test("a forecast is as old as it is, and never from the future", () => {
  const after = (ms) => [
    plain(agoWords(NOW - ms, NOW)),
    plain(shortAge(NOW - ms, NOW)),
  ];
  assert.deepEqual(after(-HOUR), ["just now", "0 h old"]);
  assert.deepEqual(after(20_000), ["just now", "0 h old"]);
  assert.deepEqual(after(20 * MINUTE), ["20 min ago", "0 h old"]);
  assert.deepEqual(after(7 * HOUR + 59 * MINUTE), ["7 h ago", "7 h old"]);
  assert.deepEqual(after(2 * DAY), ["2 days ago", "2 days old"]);
});

test("no wind is told with its reason, and whether to ask again", () => {
  const said = (code, detail = "") => {
    const { text, again } = failureWords({ code, detail });
    return [plain(text), again];
  };
  assert.deepEqual(said("offline"), ["No connection.", true]);
  assert.deepEqual(said("late"), ["Open-Meteo doesn't answer.", true]);
  assert.match(said("unreachable")[0], /^Open-Meteo can't be reached/);
  assert.match(said("wind-limit")[0], /no more requests .* Try again later\.$/);
  assert.deepEqual(said("wind-refused", "Bad hour"), [
    "Open-Meteo refused: Bad hour",
    true,
  ]);
  assert.deepEqual(said("wind-refused"), ["Open-Meteo refused.", true]);
  // It is somebody else's text, of any length.
  assert.ok(said("wind-refused", "x".repeat(5000))[0].length < 250);
  assert.deepEqual(said("wind-answer"), said("too-large"));
  // Nothing that is tried again would help one.
  assert.deepEqual(said("far"), [
    "This flight is too long for it: about 1,000 NM is the most.",
    false,
  ]);
  // One nobody thought of has its code for whoever helps.
  assert.match(said("wind-gone")[0], /\(wind-gone\)$/);
  assert.match(said("internal", "a reason")[0], /\(a reason\)$/);
});

test("it is said what the figures are in after none came", () => {
  assert.equal(staysWords(null), "The figures stay in still air.");
  assert.equal(
    staysWords({ id: "1", got: NOW, places: 3 }),
    "The wind got at 13:05Z stays.",
  );
  // A week ahead: from the day on that has it within its reach.
  assert.equal(
    plain(aheadWords(NOW + 9 * DAY, 7 * DAY)),
    "No forecast reaches Mon 29 Jun yet: look again from Tue 23 Jun on, " +
      "or take another day.",
  );
});

test("what Open-Meteo gets is said in one sentence, and what not", () => {
  assert.match(
    SENT,
    /^near your routes and their alternates, .*altitudes.*hours\. Not your file\.$/,
  );
});

test("the days a flight can leave on", () => {
  const from = NOW + 15 * MINUTE;
  const to = NOW + 7 * DAY;
  const days = daysOf(from, to, NOW, NOW);
  assert.deepEqual(words(days).slice(0, 4), [
    "Today",
    "Tomorrow",
    "Mon 22 Jun",
    "Tue 23 Jun",
  ]);
  assert.equal(days.length, 8);
  // The one shown is there in any case: one past, one far ahead.
  assert.equal(words(daysOf(from, to, NOW - 3 * DAY, NOW))[0], "Wed 17 Jun");
  assert.equal(
    words(daysOf(from, to, NOW + 20 * DAY, NOW)).at(-1),
    "Fri 10 Jul",
  );
});

test("a day has its date where the device's clock has another one", () => {
  const { TZ } = process.env;
  // What the page says there at a time of the example's Sunday, 14:00Z.
  const said = (zone, now) => {
    process.env.TZ = zone;
    const soon = Date.UTC(2026, 5, 21, 14);
    return [
      ...words(daysOf(now, now + 2 * DAY, now, now)),
      plain(ownWords(soon, soon + DAY, now)),
      plain(hereWords(soon, now)),
    ];
  };
  try {
    // Saturday evening there, Sunday by UTC: whose day would "Today" be?
    const evening = Date.UTC(2026, 5, 21, 0, 30);
    assert.deepEqual(said("America/Los_Angeles", evening), [
      "Sun 21 Jun",
      "Mon 22 Jun",
      "Tue 23 Jun",
      "Sun 21 Jun, 14:00Z",
      "Sun 07:00",
    ]);
    const night = Date.UTC(2026, 5, 21, 8);
    assert.deepEqual(said("America/Los_Angeles", night), [
      "Today",
      "Tomorrow",
      "Tue 23 Jun",
      "today 14:00Z",
      "07:00",
    ]);
  } finally {
    if (TZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = TZ;
    }
  }
});

test("a departure picked that doesn't count is told with the one that does", () => {
  const said = (leaves, picked) =>
    plain(asideWords({ flight: { title: "A-B" }, leaves, picked }, NOW));
  assert.equal(
    said(NOW + HOUR, NOW + 2 * HOUR),
    "A-B leaves at 14:05Z, not at 15:05Z as picked.",
  );
  assert.equal(
    said(NOW + DAY, NOW + 2 * HOUR),
    "A-B leaves Sun 13:05Z, not at 15:05Z as picked.",
  );
});

test("the times a flight can leave at", () => {
  const from = Date.UTC(2026, 5, 20, 13, 20);
  const to = from + 7 * DAY;
  const planned = Date.UTC(2026, 5, 20, 17, 40);
  const today = startOf(NOW);
  const times = (day, shown = from, own = planned) =>
    words(timesOf(day, { from, to, shown, planned: own }));
  assert.deepEqual(times(today), [
    "Now, 13:20Z",
    "14:00Z",
    "15:00Z",
    "16:00Z",
    "17:00Z",
    "17:40Z, planned",
    "18:00Z",
    "19:00Z",
    "20:00Z",
    "21:00Z",
    "22:00Z",
    "23:00Z",
  ]);
  // Another day has all its hours, and the last one those that are left.
  assert.equal(times(today + DAY).length, 24);
  assert.equal(times(today + 7 * DAY).at(-1), "13:00Z");
  // The one shown stays in the list where it is past, another doesn't.
  assert.equal(times(today, NOW - 5 * HOUR)[0], "08:05Z");
  assert.ok(
    !times(today, from, NOW - HOUR)
      .join()
      .includes("planned"),
  );
  assert.equal(times(today, NOW - HOUR, NOW - HOUR)[0], "12:05Z, planned");
});

test("another day keeps the hour, or takes the next one to it", () => {
  const today = startOf(NOW);
  const at = (...hours) => hours.map((hour) => ({ time: today + hour * HOUR }));
  assert.equal(
    sameHour(today + DAY + 9 * HOUR, today, at(8, 9, 10)),
    today + 9 * HOUR,
  );
  assert.equal(
    sameHour(today + DAY + 9 * HOUR, today, at(14, 15)),
    today + 14 * HOUR,
  );
});

test("what to know of a departure", () => {
  const notes = (ahead, route) =>
    departureNotes(NOW + ahead, NOW, {
      planned: "14:00Z",
      isPast: false,
      isKept: false,
      ...route,
    });
  assert.deepEqual(notes(HOUR), []);
  assert.deepEqual(notes(HOUR, { isPast: true, isKept: true }), [
    "The route's own departure, 14:00Z, is past.",
  ]);
  assert.deepEqual(notes(HOUR, { isKept: true }), [
    "SkyDemon's file keeps its own departure, 14:00Z.",
  ]);
  assert.deepEqual(notes(4 * DAY, { planned: "", isKept: true }), [
    "More than 3 days ahead: the forecast will still change.",
  ]);
});
