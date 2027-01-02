/**
 * The Go part's calls, see page/planner.js, and what is made of picks, see
 * page/picks.js: with a stand-in for the Go part.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { markOf, pickFor, picksOf, samePicks } from "../page/picks.js";
import { CallError, Planner, ownPicks } from "../page/planner.js";

const PLANNED = { altitude: "4500", power: "65", route: "r1", aircraft: "a1" };
const flight = (id, planned = PLANNED) => ({ id, planned, title: id });

/** A Go part that answers each call by give, and notes what it was asked. */
function goPart(give = () => ({ choices: [] })) {
  const asked = [];
  return {
    asked,
    call(name, arg, bytes) {
      asked.push([name, JSON.parse(arg), bytes]);
      const { file, ...answer } = give(name, JSON.parse(arg));
      return { json: JSON.stringify(answer), bytes: file };
    },
  };
}

test("a call has its argument and its file, and so has the answer", () => {
  const go = goPart(() => ({
    name: "a.flightplan",
    file: new Uint8Array([7]),
  }));
  const planner = new Planner(go);
  const bytes = new Uint8Array([1, 2]);
  const made = planner.make("open", { name: "x" }, bytes);
  assert.deepEqual(go.asked, [["open", { name: "x" }, bytes]]);
  assert.deepEqual(made.answer, { name: "a.flightplan" });
  assert.deepEqual([...made.bytes], [7]);
});

test("a call that fails says why", () => {
  const error = { code: "damaged", detail: "no end", max: null };
  const planner = new Planner(goPart(() => ({ error })));
  assert.throws(
    () => planner.ask("list", {}),
    (thrown) =>
      thrown instanceof CallError &&
      thrown.problem.code === "damaged" &&
      thrown.message === "damaged: no end",
  );
});

test("the choices of the same picks are asked for once", () => {
  const go = goPart(() => ({ choices: [{ id: "4500" }] }));
  const planner = new Planner(go);
  const first = planner.choices(flight("f"), "altitude", {});
  // Its own pick doesn't matter, nor whether what is planned is said.
  for (const picks of [{ altitude: "6500" }, { power: "65" }]) {
    assert.equal(planner.choices(flight("f"), "altitude", picks), first);
  }
  assert.equal(go.asked.length, 1);

  planner.choices(flight("f"), "altitude", { power: "75" });
  planner.choices(flight("f"), "power", {});
  planner.choices(flight("g"), "altitude", {});
  assert.equal(go.asked.length, 4);
});

test("the figures of the same picks are asked for once a minute, and anew with what is open", () => {
  const go = goPart(() => ({ figures: [] }));
  const planner = new Planner(go);
  const noon = Date.UTC(2026, 5, 20, 12);
  const asked = { flight: "f", picks: PLANNED, now: noon };
  const first = planner.plan(asked);
  assert.equal(planner.plan({ ...asked, now: noon + 59_999 }), first);
  assert.equal(go.asked.length, 1);
  // For the time it was asked at, as some of it is said by the clock.
  assert.deepEqual(go.asked[0][1], asked);

  const isNew = (what, one = asked) => {
    const before = go.asked.length;
    const plan = planner.plan(one);
    assert.equal(go.asked.length, before + 1, what);
    assert.equal(planner.plan(one), plan, what);
    assert.equal(go.asked.length, before + 1, what);
  };
  isNew("another pick", { ...asked, picks: { ...PLANNED, altitude: "6500" } });
  isNew("the next minute", { ...asked, now: noon + 60_000 });
  planner.ask("list", {});
  const before = go.asked.length;
  planner.plan({ ...asked, now: noon + 60_000 });
  assert.equal(go.asked.length, before, "a question changes nothing");
  for (const [name, bytes] of [
    ["terrain", new Uint8Array(1)],
    ["report", new Uint8Array(1)],
    ["close", undefined],
  ]) {
    planner.ask(name, {}, bytes);
    isNew(name, { ...asked, now: noon + 60_000 });
  }
});

test("the choices are other ones in the wind, and in each", () => {
  const go = goPart(() => ({ choices: [] }));
  const planner = new Planner(go);
  const air = { winds: "w1", departure: Date.UTC(2026, 5, 20, 14) };
  const still = planner.drawn(flight("f"), null, "EUR");
  const windy = planner.drawn(flight("f"), air, "");
  assert.deepEqual([still.windOf, windy.windOf], [null, "14:00Z"]);
  assert.deepEqual([still.currency, windy.currency], ["EUR", ""]);
  still.choices("altitude", {});
  const list = windy.choices("altitude", {});
  assert.equal(windy.choices("altitude", {}), list);
  assert.deepEqual(
    go.asked.map(([, arg]) => arg.air),
    [null, air],
  );
  // Another time of the same forecast, and another forecast.
  for (const change of [{ departure: air.departure + 1 }, { winds: "w2" }]) {
    planner.choices(flight("f"), "altitude", {}, { ...air, ...change });
  }
  assert.equal(go.asked.length, 4);
});

test("choices are asked for anew once other files are open", () => {
  const go = goPart(() => ({ choices: [] }));
  const planner = new Planner(go);
  planner.choices(flight("f"), "altitude", {});
  planner.ask("list", {});
  planner.choices(flight("f"), "altitude", {});
  assert.equal(go.asked.length, 2);
  planner.ask("open", { name: "x" }, new Uint8Array());
  planner.choices(flight("f"), "altitude", {});
  assert.equal(go.asked.length, 4);
});

test("the ground is asked for once a route, and anew once more is read", () => {
  const go = goPart(() => ({ nm: [], ft: [], hills: [] }));
  const planner = new Planner(go);
  const drawn = planner.drawn(flight("f"), null, "");
  const first = drawn.ground({});
  for (const picks of [{ route: "r1" }, { altitude: "6500", power: "75" }]) {
    assert.equal(drawn.ground(picks), first);
  }
  assert.equal(go.asked.length, 1);
  drawn.ground({ route: "r2" });
  planner.ground(flight("g"), {});
  assert.equal(go.asked.length, 3);

  planner.ask("terrain", {}, new Uint8Array());
  assert.notEqual(drawn.ground({}), first);
  planner.ask("open", { name: "x" }, new Uint8Array());
  drawn.ground({});
  assert.equal(go.asked.length, 7);
});

test("a map is asked for once a shape, and anew once more is read", () => {
  const go = goPart(() => ({ files: [] }));
  const planner = new Planner(go);
  const first = planner.map(flight("f"), 1.8);
  assert.equal(planner.map(flight("f"), 1.8), first);
  planner.map(flight("f"), 3);
  assert.equal(go.asked.length, 2);
  for (const name of ["terrain", "airports"]) {
    planner.ask(name, {}, new Uint8Array());
    assert.notEqual(planner.map(flight("f"), 1.8), first);
  }
  assert.equal(go.asked.length, 6);
});

test("the night and the clouds are asked for once for each pick", () => {
  const go = goPart(() => ({ dark: [], turns: [], clouds: [], zero: {} }));
  const planner = new Planner(go);
  const wind = { winds: "w1", departure: 1 };
  const drawn = planner.drawn(flight("f"), wind, "");
  const first = drawn.air({}, 50);
  assert.equal(drawn.air({ altitude: "4500" }, 50), first);
  assert.deepEqual(go.asked, [
    ["drawnAir", { flight: "f", picks: {}, air: wind, minutes: 50 }, undefined],
  ]);
  drawn.air({ altitude: "6500" }, 50);
  drawn.air({}, 60);
  planner.drawn(flight("f"), null, "").air({}, 50);
  planner.air(flight("f"), {}, 50, { ...wind, departure: 2 });
  assert.equal(go.asked.length, 5);

  planner.ask("open", { name: "x" }, new Uint8Array());
  assert.notEqual(drawn.air({}, 50), first);
});

test("a power kept leaves the choices as they are, a rate doesn't", () => {
  const go = goPart(() => ({ choices: [] }));
  const planner = new Planner(go);
  const mine = { rates: [], powers: [] };
  const asks = (own) => {
    planner.ask("mine", own);
    planner.choices(flight("f"), "power", {});
    return go.asked.filter(([name]) => name === "choices").length;
  };
  assert.equal(asks(mine), 1);
  assert.equal(asks({ ...mine, powers: [{ power: "75 %" }] }), 1);
  assert.equal(asks({ ...mine, rates: [{ hourly: 9 }] }), 2);
});

/** What pickFor needs of the page. */
function pageOf(flights, trips = []) {
  const states = {};
  return {
    state: { list: { flights, trips } },
    flightState: (id) => (states[id] ??= { picks: {} }),
  };
}

test("what is as planned is no pick", () => {
  const app = pageOf([flight("f")]);
  pickFor(app, "f", "altitude", "6500");
  assert.deepEqual(app.flightState("f").picks, { altitude: "6500" });
  pickFor(app, "f", "altitude", "4500");
  assert.deepEqual(app.flightState("f").picks, {});
});

test("another aircraft flies the whole trip, another altitude one flight", () => {
  const app = pageOf(
    [flight("f"), flight("g", { ...PLANNED, aircraft: "a2" }), flight("h")],
    [{ flights: ["f", "g"] }],
  );
  pickFor(app, "f", "aircraft", "a2");
  pickFor(app, "f", "altitude", "6500");
  assert.deepEqual(app.flightState("f").picks, {
    aircraft: "a2",
    altitude: "6500",
  });
  // It is planned in that one anyway.
  assert.deepEqual(app.flightState("g").picks, {});
  assert.deepEqual(app.flightState("h").picks, {});
});

test("a flight for the simulator only is told from the pilot's own", () => {
  const mark = (simulatorOnly, source) =>
    markOf({ simulatorOnly, routes: [{ source }] });
  assert.equal(mark(false, "skydemon"), "");
  assert.equal(mark(true, "simbrief"), " SimBrief");
  // SkyDemon's file of such a plan, opened again.
  assert.equal(mark(true, "skydemon"), " sim only");
});

test("picks are the same whichever way they are said", () => {
  const picks = picksOf({
    changed: ["altitude"],
    picks: { ...PLANNED, altitude: "6500" },
  });
  assert.deepEqual(picks, { altitude: "6500" });
  assert.ok(samePicks(picks, { altitude: "6500", power: undefined }));
  assert.ok(!samePicks(picks, {}));
});

/** What the departures of a flight are asked with. */
const askedHours = (departure, goingOnKg = null) => ({
  flight: "f",
  picks: {},
  fields: {},
  goingOnKg,
  air: { winds: "w1", departure },
  departures: {},
});

test("the departures are asked for once until the next of them is past", (t) => {
  const HOUR = 3600_000;
  const start = Date.UTC(2026, 5, 20, 14);
  t.mock.timers.enable({ apis: ["Date"], now: start - HOUR / 2 });
  const go = goPart((name, { now }) => ({
    choices: [0, 1, 2, 3]
      .map((i) => ({ id: String(start + i * HOUR) }))
      .filter(({ id }) => Number(id) >= now),
    departures: {},
  }));
  const planner = new Planner(go);
  const first = planner.hours(askedHours(start));
  assert.equal(go.asked[0][1].now, Date.now());
  assert.equal(planner.hours(askedHours(start)), first);
  assert.equal(go.asked.length, 1);
  planner.hours(askedHours(start, 990));
  assert.equal(go.asked.length, 2);

  t.mock.timers.setTime(start + 1);
  const second = planner.hours(askedHours(start));
  assert.equal(second.choices.length, 3);
  assert.equal(planner.hours(askedHours(start)), second);
  assert.deepEqual([go.asked.length, planner.hoursAnew], [3, 1]);
});

for (const name of ["report", "mine"]) {
  test(`a ${name} leaves the departures as they are where it changes none`, (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1000 });
    let marks = [];
    const go = goPart((call) =>
      call === "hours"
        ? { choices: [{ id: "2000", marks }], departures: {} }
        : {},
    );
    const planner = new Planner(go);
    const first = planner.hours(askedHours(2000));
    planner.ask(name, {});
    assert.equal(planner.hours(askedHours(2000)), first);
    assert.deepEqual([go.asked.length, planner.hoursAnew], [3, 0]);

    marks = [{ kind: "warning", words: ["crosswind", "crosswind", "cross"] }];
    planner.ask(name, { aircraft: 1 });
    assert.deepEqual(planner.hours(askedHours(2000)).choices[0].marks, marks);
    assert.equal(planner.hoursAnew, 1);

    // Nothing of other files is left to compare with.
    planner.ask("close", {});
    assert.notEqual(planner.hours(askedHours(2000)), first);
    assert.equal(planner.hoursAnew, 1);
  });
}

test("the departure picked is the wind's, none of the Go part's picks", () => {
  const go = goPart(() => ({ choices: [] }));
  const air = { winds: "w1", departure: 1000 };
  const picks = { altitude: "6500", departure: "2000" };
  assert.deepEqual(ownPicks(picks), { altitude: "6500" });
  const drawn = new Planner(go).drawn(flight("f"), air, "");
  drawn.choices("altitude", picks);
  drawn.air(picks, 30);
  const later = { winds: "w1", departure: 2000 };
  assert.deepEqual(
    go.asked.map(([, arg]) => [arg.air, arg.picks]),
    [
      [later, { altitude: "6500" }],
      [later, { altitude: "6500" }],
    ],
  );
});
