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
  assert.equal(
    said({}, null, balance("warn", "")),
    "warn | Balance: outside, At takeoff | plan | balanceCard",
  );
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
