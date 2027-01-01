/** The last flights: what belongs together, stays, and what it is called. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aboutOf,
  dayBefore,
  daysOf,
  fitting,
  groupsOf,
  idOf,
  isLast,
  linesOf,
  titleOf,
  without,
} from "../page/lastwords.js";

const NOW = new Date(2026, 5, 20, 13, 5).getTime();
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

/** A route of a file, e.g. "a.1", as a flight kept has it. */
const route = (id, more = {}) => ({
  ...{ id, file: id.split(".")[0], nm: 74.2, source: "skydemon" },
  ...{ name: "Diamond DA40D", registration: "D-EXXX", isWhole: true },
  ...more,
});

/** A flight between two airfields, of the routes given. */
const part = (from, to, ...routes) => ({
  ...{ id: "t" + routes[0].id, title: `${from}-${to}`, from, to },
  ...{ simulatorOnly: false, routes },
});

/** What is kept of flights, each file saved yesterday. */
function last(flights, more = {}) {
  const ids = flights.flatMap(({ routes }) => routes.map(({ file }) => file));
  const files = [...new Set(ids)].map((id) => ({
    ...{ id, name: `${id}.flightplan`, saved: NOW - DAY },
    bytes: new Uint8Array(10),
  }));
  return {
    ...{ id: idOf(files.map(({ id }) => id)), used: NOW, files, flights },
    ...{ shown: flights[0].id, did: {}, crafts: {} },
    ...more,
  };
}

const THERE = part("EDKB", "EDFE", route("a.1"));
const BACK = part("EDFE", "EDKB", route("b.1"));

test("files belong together by a flight or a trip", () => {
  const files = [..."xdcba"].map((id) => ({ id }));
  const flight = (id, ...of) => ({
    id,
    routes: of.map((file) => ({ file })),
  });
  // a and c have a flight in common, b one that goes on, and d none. x is
  // an aircraft.
  const flights = [
    flight("1", "a", "c"),
    flight("2", "b"),
    flight("3", "d"),
    flight("4", "c"),
  ];
  assert.deepEqual(groupsOf({ files, flights, trips: [] }), [
    ["d"],
    ["c", "a"],
    ["b"],
  ]);
  const trips = [{ id: "t", flights: ["1", "2", "1"] }];
  assert.deepEqual(groupsOf({ files, flights, trips }), [
    ["d"],
    ["c", "b", "a"],
  ]);
  assert.deepEqual(groupsOf({ files, flights: [], trips: [] }), []);
  assert.equal(idOf(["c", "a"]), idOf(["a", "c"]));
});

test("what stays without a file is a flight of its own", () => {
  const both = part("EDKB", "EDFE", route("a.1"), route("c.1"));
  const did = {
    "ta.1": { question: "route", picks: { route: "a.1", altitude: "6500" } },
    "tb.1": { question: null, picks: { power: "65 %" } },
  };
  const all = last([both, BACK], { did, shown: "ta.1" });
  assert.deepEqual(
    without(all, () => false),
    [all],
  );
  assert.deepEqual(
    without(all, () => true),
    [],
  );

  const [rest] = without(all, (file) => file === "a");
  assert.equal(rest.id, "b c");
  assert.deepEqual(
    rest.files.map(({ id }) => id),
    ["c", "b"],
  );
  assert.deepEqual(
    rest.flights.map(({ id }) => id),
    ["c.1", "tb.1"],
  );
  assert.equal(rest.shown, "c.1");
  // What was picked stays, but for the route that is gone.
  assert.deepEqual(rest.did, {
    "c.1": { question: "route", picks: { altitude: "6500" } },
    "tb.1": did["tb.1"],
  });
  const [other] = without(all, (file) => file === "c");
  assert.deepEqual(other.did, did);
  assert.equal(other.shown, "ta.1");
  // Of another version of the page.
  const odd = last([both], { did: { "ta.1": {} } });
  const [it] = without(odd, (file) => file === "a");
  assert.deepEqual(it.did, { "c.1": { picks: {} } });
});

test("a way back the page made doesn't stay by itself", () => {
  const made = part("EDFE", "EDKB", route("b.1", { wayBack: true }));
  const all = last([THERE, made]);
  assert.deepEqual(
    without(all, (file) => file === "a"),
    [],
  );
  const [there] = without(all, (file) => file === "b");
  assert.equal(titleOf(there), "EDKB-EDFE");
  // Where it is open alone, it is one of those as any other.
  const alone = last([made]);
  assert.deepEqual(
    without(alone, () => false),
    [alone],
  );
  // With a route of the pilot's beside it, it does.
  const own = part("EDFE", "EDKB", ...made.routes, route("c.1"));
  const [both] = without(last([THERE, own]), (file) => file === "a");
  assert.equal(titleOf(both), "EDFE-EDKB");
});

test("the last five are kept, and no more than there is room for", () => {
  const all = Array.from({ length: 7 }, (_, i) => ({
    ...last([THERE]),
    id: String(i),
    used: i,
  }));
  const ids = (kept) => kept.map(({ id }) => id).join("");
  assert.equal(ids(fitting(all)), "65432");
  assert.equal(ids(fitting(all, 2)), "65");
  const large = (size) => (one) => ({
    ...one,
    files: [{ ...one.files[0], bytes: { length: size * 2 ** 20 } }],
  });
  assert.equal(ids(fitting(all.map(large(8)))), "65");
  // The one used last is kept in any case, as far as the browser does.
  assert.equal(ids(fitting(all.map(large(30)))), "6");
});

test("what another version of the page kept otherwise is none", () => {
  const good = last([THERE]);
  assert.ok(isLast(good));
  for (const wrong of [
    null,
    "a",
    {},
    { ...good, id: 1 },
    { ...good, used: "today" },
    { ...good, used: NaN },
    { ...good, did: null },
    { ...good, crafts: undefined },
    { ...good, files: [] },
    { ...good, files: [{ ...good.files[0], bytes: undefined }] },
    { ...good, files: [null] },
    { ...good, flights: {} },
    { ...good, flights: [{ ...THERE, routes: [] }] },
    { ...good, flights: [{ ...THERE, title: null }] },
  ]) {
    assert.ok(!isLast(wrong), JSON.stringify(wrong));
  }
});

test("a flight is called by its airfields, a trip by its way", () => {
  assert.equal(titleOf({ flights: [THERE] }), "EDKB-EDFE");
  assert.equal(titleOf({ flights: [THERE, BACK] }), "EDKB-EDFE-EDKB");
  const way = ["EDKB", "EDFE", "EDTY", "EDNY", "EDDM", "EDMA"];
  const legs = way.slice(1).map((to, i) => part(way[i], to, route(`${i}.1`)));
  assert.equal(
    titleOf({ flights: legs.slice(0, 4) }),
    "EDKB-EDFE-EDTY-EDNY-EDDM",
  );
  assert.equal(titleOf({ flights: legs }), "EDKB-EDFE-EDTY-…-EDMA");
  // Those that don't follow each other, and those without codes.
  assert.equal(titleOf({ flights: [THERE, THERE] }), "EDKB-EDFE and EDKB-EDFE");
  assert.equal(
    titleOf({ flights: [THERE, legs[2], BACK, BACK] }),
    "EDKB-EDFE, EDTY-EDNY and 2 more",
  );
  const named = { ...THERE, title: "Sunday" };
  assert.equal(titleOf({ flights: [named] }), "Sunday");
  assert.equal(titleOf({ flights: [named, BACK] }), "Sunday and EDFE-EDKB");
});

test("below it stand its aircraft, its length and the day of its file", () => {
  const about = (...of) => plain(aboutOf(last(...of), NOW));
  assert.equal(about([THERE]), "D-EXXX, 74 NM, saved yesterday");
  assert.equal(about([THERE, BACK]), "D-EXXX, 2 routes, saved yesterday");
  const older = last([THERE]);
  older.files[0].saved = null;
  assert.equal(plain(aboutOf(older, NOW)), "D-EXXX, 74 NM");

  // In the aircraft picked, also where that isn't here any more.
  const did = { "ta.1": { picks: { aircraft: "c" } } };
  const crafts = { c: { name: "Cessna 172", registration: "" } };
  assert.equal(
    about([THERE], { did, crafts }),
    "Cessna 172, 74 NM, saved yesterday",
  );
  assert.equal(about([THERE], { did }), "D-EXXX, 74 NM, saved yesterday");
  // By the route picked, and by each of a trip.
  const other = route("c.1", { registration: "D-EYYY" });
  const both = part("EDKB", "EDFE", route("a.1"), other);
  const picked = { did: { "ta.1": { picks: { route: "c.1" } } } };
  assert.match(about([both], picked), /^D-EYYY, 2 routes/);
  assert.match(
    about([THERE, part("EDFE", "EDKB", other)]),
    /^D-EXXX and D-EYYY, 2 routes/,
  );
  // One the route doesn't name.
  const nameless = route("a.1", { name: "", registration: "" });
  assert.equal(
    about([part("EDKB", "EDFE", nameless)]),
    "74 NM, saved yesterday",
  );
});

test("a direct line the page made says so", () => {
  const flight = part("EDKB", "EDFE", route("a.1", { direct: true }));
  assert.equal(
    plain(aboutOf(last([flight]), NOW)),
    "D-EXXX, direct line, 74 NM, saved yesterday",
  );
});

test("a route the page made of a text says so", () => {
  const flight = part("EDKB", "EDFE", route("a.1", { pasted: true }));
  assert.equal(
    plain(aboutOf(last([flight]), NOW)),
    "D-EXXX, pasted route, 74 NM, saved yesterday",
  );
});

test("a plan of SimBrief's says so, and one made of it", () => {
  const plan = route("s.1", { source: "simbrief" });
  const its = { ...part("EDKB", "EDFE", plan), simulatorOnly: true };
  const about = (...flights) => plain(aboutOf(last(flights), NOW));
  assert.equal(about(its), "SimBrief plan, D-EXXX, 74 NM, made yesterday");
  const other = route("t.1", { source: "simbrief" });
  assert.equal(
    about({ ...its, routes: [plan, other] }),
    "2 SimBrief plans, D-EXXX, made yesterday",
  );
  assert.equal(
    about({ ...THERE, simulatorOnly: true }),
    "simulator only, D-EXXX, 74 NM, saved yesterday",
  );
});

test("files of several days say the first and the last", () => {
  const days = (...ago) =>
    plain(
      daysOf(
        ago.map((days) => ({ saved: NOW - days * DAY })),
        NOW,
      ),
    );
  assert.equal(days(2, 2), "Thu 18 Jun");
  assert.equal(days(0, 12, 1), "Mon 8 Jun to today");
  assert.equal(days(), "");
  assert.equal(daysOf([{}, { saved: null }, { saved: 0 }], NOW), "");
  const trip = last([THERE, BACK]);
  trip.files[1].saved = NOW - 2 * DAY;
  const about = aboutOf(trip, NOW);
  assert.equal(plain(about), "D-EXXX, 2 routes, saved Thu 18 Jun to yesterday");
  // It wraps before the second day at most.
  assert.match(about, /, saved\u00a0Thu\u00a018\u00a0Jun to\u00a0yesterday$/);
});

test("two that would say the same say their files", () => {
  const other = part("EDKB", "EDFE", route("c.1"));
  const lines = (...all) =>
    linesOf(
      all.map((one) => last([one])),
      NOW,
    ).map(({ title, about }) => plain(`${title}: ${about}`));
  assert.deepEqual(lines(THERE, other, BACK), [
    "EDKB-EDFE: D-EXXX, 74 NM, saved yesterday, a.flightplan",
    "EDKB-EDFE: D-EXXX, 74 NM, saved yesterday, c.flightplan",
    "EDFE-EDKB: D-EXXX, 74 NM, saved yesterday",
  ]);
});

test("a day is the one of the pilot's calendar", () => {
  const midnight = new Date(2026, 5, 20).getTime();
  const day = (ms) => plain(dayBefore(ms, NOW));
  assert.equal(day(NOW), "today");
  assert.equal(day(midnight), "today");
  assert.equal(day(midnight - 1), "yesterday");
  assert.equal(day(midnight - DAY - 1), "Thu 18 Jun");
  assert.equal(day(new Date(2025, 5, 3).getTime()), "3 Jun 2025");
  // By a clock that is wrong.
  assert.equal(day(NOW + 3 * DAY), "today");
});
