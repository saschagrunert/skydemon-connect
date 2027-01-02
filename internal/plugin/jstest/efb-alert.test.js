// Unit tests of what is wrong as the EFB app says it on every page: the fuel
// in flight, the plan before the engine start, and the notifications of the
// fuel. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  app,
  C172,
  LBS,
  ROUTE,
  pageState,
  routeDetails,
  viewed,
} = require("./efb-helpers.js");

// The balances as SkyDemonConnect answers them, which a Go test writes.
const BALANCES = require("./testdata/balance.golden.json");

const PERFORMANCE = {
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 120, burn: 30 }],
};

/** The details of ROUTE with more. */
const detailsOf = (scope, more) =>
  routeDetails(
    scope,
    Object.assign({}, ROUTE, { performance: PERFORMANCE }, more),
  );

/** In flight on the first leg, low at the destination, with more. */
const flying = (low, more) =>
  Object.assign(
    {
      routeId: ROUTE.id,
      legIndex: 1,
      at: [null, { nm: 9, ete: 300, eta: 5400, fuel: 10 }],
      passed: [3000, null],
      low,
    },
    more,
  );

test("fuelAlert: the fuel at the destination or the alternate, the worse of them, on a diversion there alone, null for enough", () => {
  const scope = app();
  const { fuelAlert } = scope;
  const alternate = { code: "AD03", lat: 0, lon: 3, levelFt: 0 };
  const d = detailsOf(scope, { alternate });
  const said = (live) => {
    const alert = fuelAlert(d, live);
    return alert && alert.mark + ": " + alert.text;
  };
  const WARN = "warn: Less than 30 min of usable fuel left at ";
  assert.equal(said(flying("")), null);
  assert.equal(said(flying("sdc-warn")), WARN + "AD02");
  assert.equal(said(flying("sdc-low")), "bad: No usable fuel left at AD02");
  const there = (low, to = null) => ({ alternate: { fuel: 1, low, to } });
  assert.equal(said(flying("", there("sdc-warn"))), WARN + "AD03");
  // As bad at both: the destination, which comes first.
  assert.equal(said(flying("sdc-warn", there("sdc-warn"))), WARN + "AD02");
  assert.equal(
    said(flying("sdc-warn", there("sdc-low"))),
    "bad: No usable fuel left at AD03",
  );
  const diverted = there("", { nm: 9 });
  assert.equal(said(flying("sdc-low", diverted)), null);
  // Nothing without a flight, a route, or of another one.
  assert.equal(said(null), null);
  assert.equal(fuelAlert(null, flying("sdc-low")), null);
  assert.equal(said(flying("sdc-low", { routeId: "other" })), null);
});

test("FuelAlerts: each airport once a flight, once more as none is left there, not again as it changes back", () => {
  const { FuelAlerts } = app();
  const told = [];
  const alerts = new FuelAlerts((text, style) => told.push([text, style]));
  const of = (mark, name) => mark && { mark, name, text: mark + " " + name };
  const looks = (flight, ...all) => {
    told.length = 0;
    for (const [mark, name] of all) {
      alerts.look(of(mark, name), flight);
    }
    return told.map(([text, style]) => text + " " + style);
  };
  const warn = ["warn", "AD02"];
  const bad = ["bad", "AD02"];
  assert.deepEqual(looks(1, [null], warn, warn, [null], warn), [
    "warn AD02 warning",
  ]);
  assert.deepEqual(looks(1, bad, warn, bad), ["bad AD02 error"]);
  assert.deepEqual(looks(1, ["warn", "AD03"]), ["warn AD03 warning"]);
  // The next flight tells anew.
  assert.deepEqual(looks(2, warn), ["warn AD02 warning"]);
});

test("plannedAlert: the worst of the plan: the fuel left, the weight, a runway, the balance, else null", () => {
  const scope = app(Object.assign({}, C172, { "EMPTY WEIGHT": 900 * LBS }));
  const { plannedAlert } = scope;
  const loads = (fuel, pilot) => ({
    loads: [
      { name: "Fuel", fuel: true, amount: fuel },
      { name: "Pilot", fuel: false, amount: pilot },
    ],
  });
  const profile = { emptyKg: 900, maxKg: 1100, fuelKgPerL: 0.72 };
  const said = (more, fields = null, answer = null) => {
    const alert = plannedAlert(detailsOf(scope, more), fields, answer);
    return (
      alert &&
      [alert.mark, alert.text, alert.page, alert.part]
        .join(" | ")
        .replace(/\u00a0/g, " ")
    );
  };
  assert.equal(said({}), null);
  assert.equal(said({ ...loads(100, 80), profile }), null);
  assert.equal(
    said({ ...loads(22, 80), profile }),
    "warn | Less than 30 min of usable fuel left at AD02 | plan | fuelCard",
  );
  // Worse than that, though it comes later.
  assert.equal(
    said({ ...loads(22, 200), profile }),
    "bad | Takeoff weight 16 kg above maximum | plan | fuelCard",
  );
  const field = (name, verdict, leftM) => ({
    name,
    sums: { ends: [{ name: "29", verdict, leftM }] },
  });
  const rows = (...all) => ({ route: ROUTE.id, rows: all, now: [] });
  const enough = field("AD01", "ok", 300);
  assert.equal(said({}, rows(enough, enough, null)), null);
  assert.match(
    said({}, rows(enough, field("AD02", "tight", 40), null)),
    /^warn \| AD02 runway 29: .*40 m.* \| plan \| fieldsCard$/,
  );
  assert.match(
    said({}, rows(field("AD01", "short", -40), enough, null)),
    /^bad \| AD01 runway 29: .*40 m.* \| plan \| fieldsCard$/,
  );
  // Nobody plans to go to the alternate: a look at most.
  assert.match(
    said({}, rows(enough, enough, field("AD03", "short", -40))),
    /^warn \| AD03 runway 29: /,
  );
  // Of another route's fields nothing.
  const other = Object.assign(rows(field("AD01", "short", -40)), {
    route: "other",
  });
  assert.equal(said({}, other), null);
  const balance = (tone, warn) => ({
    balance: { tone, warn, says: "outside", where: "At takeoff" },
  });
  assert.equal(said({}, null, balance("ok", "")), null);
  assert.equal(
    said({}, null, balance("bad", "too far aft")),
    "bad | Too far aft | plan | balanceCard",
  );
  // One sentence of what its card says in two parts, as the balance has them.
  const later = (says, where) => ({
    balance: { tone: "warn", warn: "", says, where },
  });
  for (const [says, where, text] of [
    [
      "Too far aft",
      "With less than 96 L left",
      "Balance: too far aft with less than 96 L left",
    ],
    [
      "Too far forward",
      "With the last of the usable fuel",
      "Balance: too far forward with the last of the usable fuel",
    ],
    [
      "4 mm too far aft",
      "At worst, by tank",
      "Balance: 4 mm too far aft at worst, by tank",
    ],
  ]) {
    assert.equal(
      said({}, null, later(says, where)),
      "warn | " + text + " | plan | balanceCard",
    );
  }
});

test("massAlert: red where the aircraft now weighs more than its maximum, null at it, below it or without either", () => {
  const { massAlert } = app();
  assert.deepEqual(
    JSON.parse(JSON.stringify(massAlert({ kg: 1129, maxKg: 1111 }))),
    {
      mark: "bad",
      text: "Weight now 18 kg above maximum",
      page: "plan",
      part: "fuelCard",
      flies: true,
    },
  );
  for (const mass of [
    { kg: 1111, maxKg: 1111 },
    { kg: 1038, maxKg: 1111 },
    { kg: 1129, maxKg: 0 },
    null,
  ]) {
    assert.equal(massAlert(mass), null);
  }
});

test("view: the aircraft above its maximum once loaded is red on the status line of every page and on the Plan tab, until the takeoff: before what differs and the plan, after too little fuel and an app that doesn't answer", () => {
  const { scope, sender, r, view } = viewed();
  const bar = r.statusBar.instance;
  const line = () =>
    bar.innerHTML.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
  const marks = () =>
    ["plan", "cockpit", "flight"].map(
      (name) =>
        (/sdc-mark (\w+)/.exec(r[name + "Mark"].instance.innerHTML) || [])[1],
    );
  sender.route = Object.assign({}, ROUTE, { performance: PERFORMANCE });
  sender.details.set(detailsOf(scope, {}));
  // Taxiing out with part of the fuel: amber, on the Cockpit page.
  sender.live.set(flying("", { gs: 5, fob: 20, flow: 5 }));
  sender.taxiStatus.set("Fuel 37.9 L, planned 140.0 L");
  assert.equal(line(), "Fuel 37.9 L, planned 140.0 L");
  assert.deepEqual(marks(), [undefined, "warn", undefined]);
  const HEAVY = "Weight now 18 kg above maximum";
  sender.mass.set({ kg: 1129, maxKg: 1111 });
  assert.match(r.mass.instance.innerHTML, /sdc-low.*18\skg above maximum/);
  for (const page of ["flight", "cockpit"]) {
    r[page + "Tab"].instance.listeners.click();
    assert.equal(line(), HEAVY, page);
    assert.ok(bar.classes.has("sdc-low") && !bar.classes.has("sdc-warn"));
    assert.match(bar.innerHTML, /sdc-chevron/);
    assert.deepEqual(marks(), ["bad", undefined, undefined]);
  }
  // A tap leads to where the page Plan says it.
  for (const [name, top] of [
    ["main", 100],
    ["fuelCard", 460],
  ]) {
    r[name].instance.getBoundingClientRect = () => ({ top, width: 0 });
  }
  bar.listeners.click();
  assert.equal(view.shownPage, "plan");
  assert.ok(r.root.instance.scrollTop > 300);
  assert.doesNotMatch(bar.innerHTML, /sdc-chevron/);
  // Too little fuel in flight comes first.
  sender.live.set(flying("sdc-warn", { gs: 90, fob: 20, flow: 5 }));
  assert.match(line(), /^Less than 30 min of usable fuel left at AD02$/);
  // Before the engine start too, before what is wrong with the plan.
  sender.live.set(null);
  sender.taxiStatus.set("");
  sender.balance.set({ id: ROUTE.id, answer: BALANCES.leaves });
  assert.equal(line(), HEAVY);
  // An app that doesn't answer comes before it, on every page, as before:
  // the Cockpit page has more of that, and no tab a mark of the weight.
  sender.failing = "x";
  sender.status.set("SkyDemonConnect isn't answering");
  for (const page of ["flight", "cockpit", "plan"]) {
    r[page + "Tab"].instance.listeners.click();
    assert.equal(
      line().replace("&#39;", "'"),
      "SkyDemonConnect isn't answering",
      page,
    );
    assert.ok(bar.classes.has("sdc-warn") && !bar.classes.has("sdc-low"));
    assert.deepEqual(marks(), [undefined, "warn", undefined]);
  }
  assert.equal(view.statusPage(), "cockpit");
  sender.failing = null;
  sender.status.set("");
  assert.equal(line(), HEAVY);
  // Not in the air, where nothing can be taken out: the page Plan alone
  // says it there.
  sender.live.set(flying("", { gs: 90, fob: 20, flow: 5 }));
  assert.equal(line(), HEAVY);
  sender.page.set(pageState({ phase: "flight", flown: true, airborne: true }));
  assert.equal(line(), "");
  assert.deepEqual(marks(), [undefined, undefined, undefined]);
  assert.match(r.mass.instance.innerHTML, /sdc-low.*18\skg above maximum/);
  sender.live.set(flying("sdc-warn", { gs: 90, fob: 20, flow: 5 }));
  assert.match(line(), /^Less than 30 min of usable fuel left at AD02$/);
  // Nor on the ground after the takeoff, on a touch-and-go or the landing
  // roll.
  sender.live.set(flying("", { gs: 60, fob: 20, flow: 5 }));
  sender.page.set(pageState({ phase: "flight", flown: true }));
  sender.times.set(Object.assign(scope.noTimes(), { takeoff: 3000 }));
  assert.equal(line(), "");
  sender.times.set(
    Object.assign(scope.noTimes(), { takeoff: 3000, landing: 5400 }),
  );
  assert.equal(line(), "");
  assert.deepEqual(marks(), [undefined, undefined, undefined]);
  // Before the engine start it is as before.
  sender.times.set(scope.noTimes());
  sender.live.set(null);
  sender.page.set(pageState({}));
  assert.equal(line(), HEAVY);
  // It goes with what the page says.
  sender.mass.set({ kg: 1111, maxKg: 1111 });
  assert.equal(line(), "Balance 9 mm too far aft after 2 h 25 min");
  assert.deepEqual(marks(), ["bad", undefined, undefined]);
});

test("view: the aircraft above its maximum without a route is red on the status line as on the page Plan, on the ground, not below it nor once a route counts", () => {
  const { scope, sender, r, view } = viewed();
  const bar = r.statusBar.instance;
  const line = () =>
    bar.innerHTML.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
  const HEAVY = "Weight now 100 kg above maximum";
  sender.status.set("AD01 - AD02 starts 54 NM away");
  sender.noRoute.set("EDAA (no route)");
  sender.aircraft.set({ gallons: 40, mass: { kg: 1200, maxKg: 1200 } });
  assert.equal(line(), "AD01 - AD02 starts 54 NM away");
  sender.aircraft.set({ gallons: 40, mass: { kg: 1300, maxKg: 1200 } });
  assert.match(r.fuelHead.instance.innerHTML, /sdc-low">1,300/);
  assert.equal(line(), HEAVY);
  assert.ok(bar.classes.has("sdc-low"));
  assert.match(r.planMark.instance.innerHTML, /sdc-mark bad/);
  assert.equal(view.statusPage(), "plan");
  assert.notEqual(r.fuelCard.instance.style.display, "none");
  // In the air the page Plan alone says it.
  sender.page.set(pageState({ phase: "flight", airborne: true }));
  assert.equal(line(), "AD01 - AD02 starts 54 NM away");
  assert.match(r.fuelHead.instance.innerHTML, /sdc-low">1,300/);
  sender.page.set(pageState({}));
  assert.equal(line(), HEAVY);
  // With a route that counts the page shows that one's fuel and payload.
  sender.route = Object.assign({}, ROUTE, { performance: PERFORMANCE });
  sender.details.set(detailsOf(scope, {}));
  // Shown already, before it counts.
  assert.equal(line(), "AD01 - AD02 starts 54 NM away");
  sender.noRoute.set("");
  assert.doesNotMatch(r.fuelHead.instance.innerHTML, /1,300/);
  assert.equal(line(), "AD01 - AD02 starts 54 NM away");
});

test("view: little fuel on the status line of every page, whose tap leads to the next point, its tab marked; nothing on it in the air where all is well", () => {
  const { scope, sender, r } = viewed();
  const bar = r.statusBar.instance;
  const shown = () => bar.style.display !== "none";
  sender.route = Object.assign({}, ROUTE, { performance: PERFORMANCE });
  sender.details.set(detailsOf(scope, {}));
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.page.set(pageState({ phase: "flight" }));
  assert.ok(shown());
  assert.match(bar.innerHTML, /sdc-mark ok/);
  sender.page.set(pageState({ phase: "flight", airborne: true }));
  assert.ok(!shown());
  sender.live.set(flying("sdc-warn", { gs: 90, fob: 20, flow: 0 }));
  assert.ok(shown());
  assert.match(bar.innerHTML, /Less than 30\smin of usable\s.*AD02/);
  assert.ok(bar.classes.has("sdc-warn"));
  assert.match(r.flightMark.instance.innerHTML, /sdc-mark warn/);
  assert.equal(r.planMark.instance.innerHTML, "");
  r.planTab.instance.listeners.click();
  assert.ok(shown());
  // Scrolled to where it is said, below the page's top.
  for (const [name, top] of [
    ["main", 100],
    ["nextCard", 460],
  ]) {
    r[name].instance.getBoundingClientRect = () => ({ top, width: 0 });
  }
  bar.listeners.click();
  assert.ok(r.root.instance.scrollTop > 300);
  assert.notEqual(r.flightPage.instance.style.display, "none");
  sender.live.set(flying("sdc-low", { gs: 90, fob: 20, flow: 0 }));
  assert.ok(bar.classes.has("sdc-low") && !bar.classes.has("sdc-warn"));
  assert.match(r.flightMark.instance.innerHTML, /sdc-mark bad/);
  sender.live.set(flying("", { gs: 90, fob: 20, flow: 0 }));
  assert.ok(!shown());
});

test("view: too much crosswind is on the status line before the takeoff with an engine running, but not over what there is still to do, and in the air whatever the weather warns of, after the fuel", () => {
  const { scope, sender, r } = viewed();
  const line = () =>
    r.statusBar.instance.innerHTML
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  const CROSS = "crosswind 14 kt left, over your 12";
  const row = (name) => ({
    name,
    op: name === "AD01" ? "takeoff" : "landing",
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    nearby: false,
    loaded: false,
    against: "",
    over: { 26: CROSS },
    sums: { by: "", assumed: [], ends: [{ name: "26", wind: null }] },
  });
  const fields = (next) =>
    sender.fields.set({
      route: ROUTE.id,
      rows: [row("AD01"), row("AD02"), null],
      now: [],
      next,
      known: { text: "", own: { takeoffM: 0, landingM: 0 } },
      own: null,
      named: false,
      said: "",
    });
  sender.route = Object.assign({}, ROUTE, { performance: PERFORMANCE });
  sender.details.set(detailsOf(scope, {}));
  const STATUS = "Handed to the avionics at 01:00Z";
  sender.status.set(STATUS);
  sender.sent.set(true);
  const more = { gs: 0, fob: 20, flow: 20 };
  sender.live.set(flying("", more));
  sender.page.set(pageState({ phase: "flight" }));
  fields(0);
  assert.equal(line(), "AD01 runway 26: " + CROSS);
  for (const todo of [
    { send: true },
    { asked: true },
    { loading: true },
    { asks: "Load it?" },
  ]) {
    sender.page.set(pageState(Object.assign({ phase: "flight" }, todo)));
    assert.doesNotMatch(line(), /crosswind/, JSON.stringify(todo));
  }
  // In the air of the landing, and the METAR's before it.
  sender.page.set(pageState({ phase: "flight", airborne: true }));
  assert.doesNotMatch(line(), /crosswind/);
  fields(1);
  assert.equal(line(), "AD02 runway 26: " + CROSS);
  const text = "AD02: ceiling 800 ft";
  const metar = {
    ident: "AD02",
    name: "",
    text: "AD02 151450Z 24010KT 9999 BKN008",
    m: 0,
    of: "",
    at: 1,
    warns: [{ text, more: "Ceiling 800 ft: below 1,500 ft for VFR." }],
  };
  sender.live.set(flying("", Object.assign({ metar }, more)));
  assert.equal(line(), text);
  assert.match(r.metarCard.instance.innerHTML, /sdc-warn">.*below 1,500/);
  sender.live.set(flying("sdc-low", Object.assign({ metar }, more)));
  assert.match(line(), /usable/);
});
