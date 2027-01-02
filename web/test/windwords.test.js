/**
 * What the page says of the forecast, without a browser: when it says
 * it, wind.browser.js tests.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agoWords,
  aheadWords,
  asideWords,
  buttonWords,
  aheadBrief,
  creditWords,
  daysOf,
  departureNotes,
  farWords,
  failureWords,
  hereWords,
  modelRows,
  ownWords,
  sameHour,
  sentWords,
  shortAge,
  skyParts,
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

const STATES = ["still", "asking", "counted", "old", "failed", "ahead"];

test("the button says its state", () => {
  const said = STATES.map((one) => buttonWords(one, "7 h old"));
  assert.deepEqual(words(said), [
    "Add forecast",
    "Getting it",
    "Forecast",
    "7 h old",
    "No forecast",
    "No forecast",
  ]);
  // What is heard has the words seen in it, and what a tap does besides.
  for (const { words: seen, label } of said) {
    assert.ok(
      seen
        .toLowerCase()
        .split(" ")
        .every((word) => label.toLowerCase().includes(word)),
      `${seen}: ${label}`,
    );
    assert.ok(label.length > seen.length, label);
  }
});

const skyOf = (flown, ...fields) => {
  const parts = skyParts({ flown, fields });
  const say = (one) => plain(parts.map(one).join(", "));
  return [
    say(({ before = "", words, behind = "" }) => before + words + behind),
    say(({ words }) => words),
  ];
};
const at = (role, id, more = {}) => ({
  ...{ role, airfield: { id }, tempC: null, qnh: null, hint: "", ...more },
});

test("what a forecast has is said in a line, and shorter in a narrow one", () => {
  const from = at("from", "EDKB", { tempC: 15, qnh: 1018 });
  const wind = (tail) => ({ tooStrong: false, wind: { tail } });
  assert.deepEqual(skyOf(wind(19.6), from, at("to", "EDFE")), [
    "20 kt tailwind, takeoff at 15 °C, QNH 1018",
    "20 kt tail, 15 °C, QNH 1018",
  ]);
  const cold = { ...from, tempC: -4, hint: "Snow" };
  assert.deepEqual(
    skyOf(wind(-7.2), cold, at("to", "EDFE", { hint: "Snow" })),
    [
      "7 kt headwind, takeoff at \u22124 °C, QNH 1018, snow at EDKB and EDFE",
      "7 kt head, \u22124 °C, QNH 1018, snow",
    ],
  );
  // Only what is known.
  assert.deepEqual(skyOf({ tooStrong: false, wind: null }, from), [
    "takeoff at 15 °C, QNH 1018",
    "15 °C, QNH 1018",
  ]);
  assert.deepEqual(skyOf(wind(0.2)), ["no headwind", "no headwind"]);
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

test("no forecast is told with its reason, and whether to ask again", () => {
  const said = (code, detail = "") => {
    const { text, again } = failureWords({ code, detail });
    return [plain(text), again];
  };
  assert.deepEqual(said("offline"), ["No connection.", true]);
  assert.deepEqual(said("late"), ["Open-Meteo doesn't answer.", true]);
  assert.match(said("unreachable")[0], /^Open-Meteo can't be reached/);
  assert.match(said("wind-limit")[0], /no more requests .* Try again later\.$/);
  assert.match(
    said("wind-limit", "Minutely API request limit exceeded.")[0],
    / Try again in a minute\.$/,
  );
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

test("the reason is said in a line, too", () => {
  const said = (code) =>
    failureWords({ code, detail: "Bad hour" }).brief.join("");
  assert.equal(said("offline"), "No connection");
  assert.equal(said("late"), "Open-Meteo doesn't answer");
  assert.equal(said("unreachable"), "Open-Meteo can't be reached");
  assert.equal(said("wind-limit"), "Open-Meteo's limit is reached");
  assert.equal(said("often"), "Many asked for just now");
  assert.equal(said("wind-refused"), "Open-Meteo refused");
  assert.equal(said("wind-answer"), "The answer can't be read");
  assert.equal(said("far"), "The flight is too long for it");
  assert.equal(said("internal"), "It couldn't be counted");
  assert.equal(plain(aheadBrief(NOW + 9 * DAY)), "yet for Mon 29 Jun");
});

test("it is said what the figures are in after none came", () => {
  assert.equal(staysWords(null), "The figures stay in still air.");
  assert.equal(
    staysWords({ id: "1", got: NOW, places: 3 }),
    "The forecast got at 13:05Z stays.",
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
    sentWords(8),
    /^your airfields and alternates, .* so it can tell which they are, and 8 places near your routes, .*altitudes.*hours\. Not your file\.$/,
  );
  assert.match(sentWords(1), / and 1 place near /);
});

test("each airfield says whose forecast it has", () => {
  const D2 = { model: "ICON-D2", by: "the DWD", km: 2, near: true };
  const EU = { model: "ICON-EU", by: "the DWD", km: 6.5, near: true };
  const GFS = { model: "GFS", by: "NOAA", km: 13, near: true };
  const FAR = { ...GFS, near: false };
  const fields = (...airs) =>
    airs.map((air, i) => ({
      air,
      airfield: { id: ["EDKB", "EDFE"][i], coded: true, name: "", near: "" },
    }));
  const rows = (...airs) =>
    modelRows(fields(...airs)).map(({ where, model, about }) =>
      plain(`${where}: ${model}${about}`),
    );
  const way = "On the way: GFS, 25 km";
  assert.deepEqual(rows(D2, D2), [
    way,
    "At the airfields: ICON-D2, 2 km, by the DWD",
  ]);
  assert.deepEqual(rows(D2, EU), [
    way,
    "At EDKB: ICON-D2, 2 km, by the DWD",
    "At EDFE: ICON-EU, 6.5 km, by the DWD",
  ]);
  assert.deepEqual(rows(FAR, FAR), [
    way,
    "At the airfields: GFS, up to 20 NM off",
  ]);
  assert.deepEqual(rows(null, null), [way]);
  assert.deepEqual(rows(D2, null), [way, "At EDKB: ICON-D2, 2 km, by the DWD"]);

  const credit = (...airs) => creditWords(fields(...airs));
  assert.equal(credit(D2, D2), ": GFS on the way, ICON-D2 at the airfields");
  assert.equal(
    credit(D2, EU),
    ": GFS on the way, ICON-D2 at EDKB, ICON-EU at EDFE",
  );
  assert.equal(credit(D2, null), ": GFS on the way, ICON-D2 at EDKB");
  assert.equal(credit(FAR, FAR), ": GFS");
  assert.equal(credit(FAR, GFS), ": GFS");
  assert.equal(credit(null, null), ": GFS");

  assert.equal(farWords(fields(D2, GFS)), "");
  assert.equal(
    plain(farWords(fields(D2, FAR))),
    "The wind of GFS is for a place up to 20 NM off.",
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
