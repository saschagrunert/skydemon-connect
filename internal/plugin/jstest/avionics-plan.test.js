// Unit tests of what the route plugin tells the EFB app's pilot log of the
// avionics' flight plan, see AvionicsPlan: see load.js. The legs are those
// the avionics' own FMS makes, by its source.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  load,
  simVar,
  settle,
  quietConsole,
  PLAN_FRAMEWORK,
} = require("./load.js");

const [DEPARTURE, ENROUTE, DESTINATION, ARRIVAL, APPROACH] = [1, 2, 3, 4, 5];
const GAP = { type: 99 };
const VECTORED = { type: 100 };

/**
 * A plugin's scope, off the ground, with the Garmin framework garmin, and
 * framework, more of the sim's.
 */
function plugin(garmin, framework = {}) {
  const { console, logged } = quietConsole();
  const vars = { "SIM ON GROUND": 0 };
  const clock = { now: 1e12 };
  const scope = load(
    "SkyDemonConnect/route-plugin.js",
    {
      console,
      Date: { now: () => clock.now },
      SimVar: simVar(vars),
      garminsdk: garmin,
      msfssdk: Object.assign(
        {
          registerPlugin: () => {},
          AvionicsPlugin: class {},
          FacilityType: {
            Airport: "A",
            VOR: "V",
            NDB: "N",
            Intersection: "W",
            USR: "U",
          },
        },
        PLAN_FRAMEWORK,
        framework,
      ),
    },
    ["AvionicsPlan"],
  );
  return Object.assign(scope, { logged, vars, clock });
}

const airport = (id) => "AED    " + id.padEnd(5);
const fix = (id) => "WED    " + id.padEnd(5);
const icaoOf = (id) => (/^ED/.test(id) ? airport(id) : fix(id));

/** A leg to id, by default a track to it; at, its position [lat, lon]. */
function leg(id, more = {}, at = null, flags = 0) {
  const def = {
    leg: Object.assign({ type: 18, fixIcao: id ? icaoOf(id) : "" }, more),
    flags,
  };
  return at
    ? Object.assign(def, { calculated: { endLat: at[0], endLon: at[1] } })
    : def;
}

const runway = (at) =>
  leg("", { fixIcao: "RED EDBB24  ", lat: at[0], lon: at[1] });

/** The three legs of a Direct-To to id, on course, if given. */
const direct = (id, course, at) => [
  leg("", GAP, null, 1),
  leg("", { type: 15 }, null, 1),
  leg(
    id,
    course === undefined ? { type: 7, course: 12 } : { type: 4, course },
    at,
    1,
  ),
];

/**
 * The route by ids as the plugin loaded it, see AvionicsPlan.follow, the
 * ends that are airports by their code taken as departure and destination,
 * and fms, the avionics', whose flight plan has it. fms.set(segments,
 * active, off) changes that: segments as { type: legs }, off the active
 * leg of a flight plan of a Direct-To off the route.
 */
function loaded(ids, { garmin, facilities = {}, g3x = false, framework } = {}) {
  const s = plugin(garmin, framework);
  const isAirport = (id) => /^ED/.test(id);
  const legs = ids.map((id, index) => ({
    index,
    fix: { icao: icaoOf(id) },
    userFac: null,
  }));
  const departure = isAirport(ids[0]) ? legs.shift().fix : null;
  const destination = isAirport(ids[ids.length - 1]) ? legs.pop().fix : null;
  const route = { id: "9f2c", points: ids.map(() => ({ lat: 50, lon: 7 })) };
  const state = { segments: [], active: 1, off: null, destination, batch: [] };
  const fpl = {
    segments: () =>
      state.segments
        .map(([segmentType, of], segmentIndex) => ({
          segmentIndex,
          segmentType,
          legs: of,
        }))
        .values(),
    get activeLateralLeg() {
      return state.active;
    },
    originAirport: departure ? departure.icao : undefined,
    get destinationAirport() {
      return state.destination ? state.destination.icao : undefined;
    },
    procedureDetails: {},
    getBatchStack: () => state.batch,
  };
  const looked = [];
  const fms = {
    state,
    looked,
    facLoader: {
      getFacility: async (type, icao) => {
        looked.push(type + ":" + icao);
        const fac = facilities[icao.substring(7).trim()];
        if (!fac) {
          throw new Error("none");
        }
        return Object.assign({ icao }, fac);
      },
    },
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => fpl,
    flightPlanner: {
      get activePlanIndex() {
        return state.off ? 1 : 0;
      },
      getActiveFlightPlan: () =>
        state.off
          ? { activeLateralLeg: 2, legs: () => state.off.values() }
          : fpl,
    },
    set: (segments, active = 1, off = null) =>
      Object.assign(state, { segments, active, off }),
  };
  const asLoaded = () => [
    [DEPARTURE, departure ? [leg(ids[0], { type: 15 })] : []],
    [ENROUTE, legs.map((p, i) => leg(ids[p.index], { type: i ? 18 : 15 }))],
    [DESTINATION, destination ? [leg(ids[ids.length - 1])] : []],
  ];
  fms.set(asLoaded());
  const plan = new s.AvionicsPlan(g3x);
  plan.follow(fms, { route, plan: { departure, destination, legs } });
  let loading = false;
  return {
    s,
    fms,
    plan,
    asLoaded,
    hold: (is) => {
      loading = is;
    },
    text: () =>
      plan.text(
        fms,
        () => loading,
        () => false,
      ),
  };
}

const ROUTE = ["EDAA", "ALFA", "BRAVO", "EDBB"];

/**
 * What ROUTE's plugin tells with segments, as fms.set takes them, but only
 * those given, the others as loaded.
 */
function told(segments, active, off, options) {
  const l = loaded(ROUTE, options);
  l.fms.set(
    [
      ...l
        .asLoaded()
        .filter(([type]) => type !== DESTINATION || !segments.gone)
        .map(([type, legs]) => [type, segments[type] || legs]),
      ...(segments[ARRIVAL] ? [[ARRIVAL, segments[ARRIVAL]]] : []),
      ...(segments[APPROACH] ? [[APPROACH, segments[APPROACH]]] : []),
    ],
    active,
    off,
  );
  return l.text();
}

const ENROUTE_LEGS = [leg("ALFA", { type: 15 }), leg("BRAVO")];
const TAGIL = [51.075, 7.1];
const OSPAK = [51.014, 6.922];
const RUNWAY = [50.88, 7.12];

/** An approach's segment and the destination's, emptied, with legs. */
const approach = (legs, enroute = ENROUTE_LEGS) => ({
  [ENROUTE]: enroute,
  [APPROACH]: legs,
  gone: true,
});

test("nothing is told while the flight plan is the route as loaded", () => {
  const l = loaded(ROUTE);
  assert.equal(l.text(), "");
  // Nor with another leg activated by hand.
  l.fms.set(l.asLoaded(), 2);
  assert.equal(l.text(), "");
  assert.deepEqual(l.s.logged.error, []);
});

test("nor where the avionics dropped a doubled fix as they loaded it", () => {
  const l = loaded(["EDAA", "ALFA", "ALFA", "BRAVO", "EDBB"]);
  const dropped = [
    [DEPARTURE, [leg("EDAA")]],
    [ENROUTE, [leg("ALFA"), leg("BRAVO")]],
    [DESTINATION, [leg("EDBB")]],
  ];
  l.fms.set(dropped);
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.text(), "");
});

test("a point added, removed, and put elsewhere", () => {
  assert.equal(
    told({ [ENROUTE]: [leg("ALFA"), leg("MIKE", {}, TAGIL), leg("BRAVO")] }, 2),
    "9f2c~2~~~0-1~.MIKE_51.0750_7.1000~2-3",
  );
  assert.equal(told({ [ENROUTE]: [leg("BRAVO")] }), "9f2c~1~~~0~2-3");
  assert.equal(
    told({ [ENROUTE]: [leg("BRAVO"), leg("ALFA")] }),
    "9f2c~1~~~0~2~1~3",
  );
});

test("a flight plan changed back to the route is told still", () => {
  const l = loaded(ROUTE);
  l.fms.set([
    [DEPARTURE, [leg("EDAA")]],
    [ENROUTE, [leg("ALFA")]],
    [DESTINATION, [leg("EDBB")]],
  ]);
  assert.equal(l.text(), "9f2c~1~~~0-1~3");
  l.fms.set(l.asLoaded(), 2);
  assert.equal(l.text(), "9f2c~2~~~0-3");
  // Until the next load.
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.text(), "");
});

test("a Direct-To's legs are no points: its target is flown to", () => {
  assert.equal(
    told({ [ENROUTE]: [...ENROUTE_LEGS, ...direct("BRAVO", 77)] }, 5),
    "9f2c~2~d~~0-3",
  );
  // One kept by a load counts as well, and once it was flown.
  const l = loaded(ROUTE);
  const [departure, , ...rest] = l.asLoaded();
  const enroute = [...ENROUTE_LEGS, ...direct("BRAVO", 77)];
  l.fms.set([departure, [ENROUTE, enroute], ...rest], 5);
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.text(), "9f2c~2~d~~0-3");
  l.fms.set(l.asLoaded(), 3);
  assert.equal(l.text(), "9f2c~3~~~0-3");
});

test("a Direct-To off the route is put before the point flown to", () => {
  const off = direct("OFFRT", undefined, OSPAK);
  assert.equal(told({}, 2, off), "9f2c~2~o~~0-1~.OFFRT_51.0140_6.9220~2-3");
  // The approach after it starts one later.
  assert.equal(
    told(approach([leg("TAGIL", {}, TAGIL), runway(RUNWAY)]), 2, off),
    "9f2c~2~o~4_~0-1~.OFFRT_51.0140_6.9220~2~.TAGIL_51.0750_7.1000~3_50.8800_7.1200",
  );
  // An airport ends the list, and with it an approach after it.
  assert.equal(
    told(
      approach([leg("TAGIL", {}, TAGIL), runway(RUNWAY)]),
      2,
      direct("EDZZ", undefined, OSPAK),
    ),
    "9f2c~2~o~~0-1~.EDZZ_51.0140_6.9220",
  );
  // One of the points to come is that one.
  assert.equal(told({}, 1, direct("EDBB")), "9f2c~3~o~~0-3");
  // One passed is put in again.
  assert.equal(
    told({}, 2, direct("ALFA", 90, TAGIL)),
    "9f2c~2~o~~0-1~.ALFA_51.0750_7.1000~2-3",
  );
});

test("a Direct-To back to the departure airport ends the list", () => {
  const l = loaded(ROUTE);
  l.fms.set(
    [
      [DEPARTURE, l.asLoaded()[0][1]],
      [ENROUTE, [leg("ALFA")]],
    ],
    1,
  );
  l.fms.state.destination = null;
  assert.equal(l.text(), "9f2c~1~~~0-1");
  l.fms.set(
    [
      [DEPARTURE, [leg("EDAA", {}, RUNWAY), ...direct("EDAA", undefined)]],
      ...l.asLoaded().slice(1),
    ],
    3,
  );
  l.plan.facilities.set(airport("EDAA"), { lat: 50, lon: 7 });
  // From the way to the first point, and from that to the second.
  assert.equal(l.text(), "9f2c~1~d~~0~.EDAA_50.0000_7.0000");
  const back = l.fms.state.segments;
  l.fms.set(l.asLoaded(), 2);
  l.text();
  l.fms.set(back, 3);
  assert.equal(l.text(), "9f2c~2~d~~0-1~.EDAA_50.0000_7.0000");
  // Not before the takeoff, where no leg is flown yet.
  l.s.vars["SIM ON GROUND"] = 1;
  assert.equal(l.text(), "9f2c~2~~~0-2");
});

test("the G3X Touch's own Direct-To to the first point isn't the pilot's, one back there is", () => {
  const l = loaded(ROUTE, { g3x: true });
  const own = [
    [DEPARTURE, [leg("EDAA", {}, RUNWAY), ...direct("EDAA")]],
    ...l.asLoaded().slice(1),
  ];
  l.fms.set(own, 3);
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.text(), "");
  // Gone on to the first point on the way.
  l.fms.set(own, 4);
  assert.equal(l.text(), "");
  l.plan.facilities.set(airport("EDAA"), { lat: 50, lon: 7 });
  l.fms.set(own, 3);
  assert.equal(l.text(), "9f2c~1~d~~0~.EDAA_50.0000_7.0000");
});

test("the G3X Touch's Direct-To off the route empties its flight plan: its point is put into the route", () => {
  const l = loaded(ROUTE, { g3x: true });
  // Its flight plan with id alone, in the segment it puts it in.
  const alone = (id, at) =>
    l.fms.set(
      [
        [
          /^ED/.test(id) ? DEPARTURE : ENROUTE,
          [leg(id, {}, at), ...direct(id, undefined, at)],
        ],
      ],
      3,
    );
  l.fms.set(l.asLoaded(), 2);
  assert.equal(l.text(), "");
  l.fms.state.destination = null;
  alone("OFFRT", OSPAK);
  assert.equal(l.text(), "9f2c~2~o~~0-1~.OFFRT_51.0140_6.9220~2-3");
  assert.equal(l.text(), "9f2c~2~o~~0-1~.OFFRT_51.0140_6.9220~2-3");
  // Another one takes its place, and an airport ends the list.
  alone("MIKE", TAGIL);
  assert.equal(l.text(), "9f2c~2~o~~0-1~.MIKE_51.0750_7.1000~2-3");
  alone("EDZZ", OSPAK);
  assert.equal(l.text(), "9f2c~2~o~~0-1~.EDZZ_51.0140_6.9220");
  // A point of the route's isn't in its flight plan anymore either.
  alone("BRAVO", TAGIL);
  assert.equal(l.text(), "9f2c~2~o~~0-3");
  alone("EDBB", TAGIL);
  assert.equal(l.text(), "9f2c~3~o~~0-3");
  alone("EDAA", TAGIL);
  assert.equal(l.text(), "9f2c~3~o~~0-2~.EDAA_51.0750_7.1000");
  // On the ground it is the first point of another flight plan.
  l.s.vars["SIM ON GROUND"] = 1;
  assert.equal(l.text(), "");
  l.s.vars["SIM ON GROUND"] = 0;
  // Loaded so, e.g. from an airport back to it, it is the route.
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.text(), "");
});

test("a point left alone in the G1000's flight plan is all of it", () => {
  const enroute = [leg("BRAVO"), ...direct("BRAVO")];
  const l = loaded(ROUTE);
  l.fms.state.destination = null;
  l.fms.set([[ENROUTE, enroute]], 3);
  assert.equal(l.text(), "9f2c~1~d~~0~2");
});

test("an approach's points come before the destination, at its runway", () => {
  assert.equal(
    told(
      approach([
        leg("TAGIL", { type: 15 }, TAGIL),
        leg("TAGIL", { type: 13 }),
        leg("OSPAK", { type: 4 }, OSPAK),
        runway(RUNWAY),
      ]),
    ),
    "9f2c~1~~3_~0-2~.TAGIL_51.0750_7.1000_h~.OSPAK_51.0140_6.9220~3_50.8800_7.1200",
  );
  // One that ends at no runway: the airport is still the last.
  assert.equal(
    told(approach([leg("TAGIL", {}, TAGIL)])),
    "9f2c~1~~3_~0-2~.TAGIL_51.0750_7.1000~3",
  );
  // A visual one with the runway alone has its line above that.
  assert.equal(
    told(approach([runway(RUNWAY)])),
    "9f2c~1~~3_~0-2~3_50.8800_7.1200",
  );
});

test("an arrival to no runway ends at the airport, which is the destination", () => {
  const list = "~0-2~.TAGIL_51.0750_7.1000~3";
  const legs = [leg("TAGIL", {}, TAGIL), leg("EDBB", {}, RUNWAY)];
  const arrival = (of) => ({ [ARRIVAL]: of, gone: true });
  assert.equal(told(arrival(legs)), "9f2c~1~~" + list);
  assert.equal(told(arrival(legs), 4), "9f2c~4~~" + list);
  assert.equal(
    told(arrival([...legs, ...direct("EDBB")]), 7),
    "9f2c~4~d~" + list,
  );
});

test("a hold at the destination marks that, and is flown there", () => {
  const hold = { type: 14 };
  const at = [leg("EDBB"), leg("EDBB", hold)];
  assert.equal(told({ [DESTINATION]: at }, 3), "9f2c~3~~~0-2~3_h");
  assert.equal(told({ [DESTINATION]: at }, 4), "9f2c~3~~~0-2~3_h");
  // By a Direct-To, whose legs come before it.
  const [airportLeg, holdLeg] = at;
  assert.equal(
    told({ [DESTINATION]: [airportLeg, ...direct("EDBB"), holdLeg] }, 7),
    "9f2c~3~~~0-2~3_h",
  );
  // At an approach's runway, with a missed approach's after it.
  const legs = [
    leg("TAGIL", {}, TAGIL),
    runway(RUNWAY),
    Object.assign(runway(RUNWAY), { leg: { ...runway(RUNWAY).leg, ...hold } }),
    leg("HOLDX", {}, TAGIL, 2),
    leg("HOLDX", hold, null, 2),
  ];
  for (const active of [4, 5]) {
    assert.equal(
      told(approach(legs), active),
      "9f2c~4~~3_~0-2~.TAGIL_51.0750_7.1000~3_50.8800_7.1200_h",
    );
  }
});

test("a leg that names the fix it starts from ends at none", () => {
  assert.equal(
    told(
      approach([
        leg("TAGIL", {}, TAGIL),
        // A procedure turn, a course to an altitude, one to a DME distance.
        leg("TAGIL", { type: 16 }),
        leg("TAGIL", { type: 8 }),
        leg("TAGIL", { type: 9 }),
        runway(RUNWAY),
      ]),
    ),
    "9f2c~1~~3_~0-2~.TAGIL_51.0750_7.1000_t~3_50.8800_7.1200",
  );
});

test("active legs that end at no fix", () => {
  const legs = [
    leg("TAGIL", {}, TAGIL),
    leg("TAGIL", { type: 14 }),
    leg("", { type: 21 }),
    leg("OSPAK", {}, OSPAK),
    runway(RUNWAY),
    leg("HOLDX", {}, TAGIL, 2),
    leg("HOLDX", { type: 14 }, null, 2),
  ];
  // Of the segments' legs, the approach's first is the fourth.
  const flownTo = (i) => Number(told(approach(legs), 3 + i).split("~")[1]);
  // The hold is at TAGIL, the heading leads to OSPAK, and the missed
  // approach leaves the destination.
  assert.deepEqual(
    legs.map((def, i) => flownTo(i)),
    [3, 3, 4, 4, 5, 5, 5],
  );
  // Direct to a point of the missed approach, neither.
  assert.equal(
    told(approach([...legs.slice(0, 6), ...direct("HOLDX")]), 11).slice(0, 8),
    "9f2c~5~~",
  );
});

test("vectors mark the point they lead to, loaded and activated", () => {
  const loadedOnly = [
    leg("", VECTORED),
    leg("TAGIL", {}, TAGIL),
    leg("OSPAK", {}, OSPAK, 16),
    runway(RUNWAY),
  ];
  assert.equal(
    told(approach(loadedOnly)),
    "9f2c~1~~3_~0-2~.TAGIL_51.0750_7.1000_v~.OSPAK_51.0140_6.9220~3_50.8800_7.1200",
  );
  const activated = [
    ...loadedOnly.slice(0, 2),
    leg("", VECTORED, null, 8),
    ...loadedOnly.slice(2),
  ];
  assert.equal(
    told(approach(activated), 6),
    "9f2c~4~~3_~0-2~.TAGIL_51.0750_7.1000_v~.OSPAK_51.0140_6.9220_v~3_50.8800_7.1200",
  );
  // The arrival's, flown by hand.
  assert.equal(
    told({
      [ARRIVAL]: [
        leg("ALFA", { type: 11 }),
        leg("MIKE", { type: 22 }),
        leg("MIKE", {}, TAGIL),
      ],
    }),
    "9f2c~1~~~0-2~.MIKE_51.0750_7.1000_v~3",
  );
});

test("the airport the avionics put before an approach is none until flown to", () => {
  const legs = [leg("TAGIL", {}, TAGIL), runway(RUNWAY)];
  const before = [...ENROUTE_LEGS, leg("EDBB", {}, RUNWAY)];
  assert.equal(
    told(approach(legs, before)),
    "9f2c~1~~3_~0-2~.TAGIL_51.0750_7.1000~3_50.8800_7.1200",
  );
  // The avionics go there past the last point on the way.
  assert.equal(
    told(approach(legs, before), 3),
    "9f2c~3~~4_~0-2~.EDBB_50.8800_7.1200~.TAGIL_51.0750_7.1000~3_50.8800_7.1200",
  );
  assert.equal(
    told(approach(legs, [...before, ...direct("EDBB")]), 6).slice(0, 9),
    "9f2c~3~d~",
  );
});

/** Puts an approach at id into l's flight plan, after the enroute legs. */
function approachAt(l, id, enroute, active = 1, more = []) {
  l.fms.set(
    [
      [DEPARTURE, [leg("EDAA")]],
      [ENROUTE, enroute],
      ...more,
      [APPROACH, [leg("OSPAK", {}, OSPAK), runway(RUNWAY)]],
    ],
    active,
  );
  l.fms.state.destination = { icao: airport(id) };
}

const TO_EDZZ = ".OSPAK_51.0140_6.9220~.EDZZ_50.8800_7.1200";
const TO_EDBB = ".OSPAK_51.0140_6.9220~3_50.8800_7.1200";

test("an approach at another airport: the list ends there", () => {
  const l = loaded(ROUTE);
  approachAt(l, "EDZZ", [...ENROUTE_LEGS, leg("EDBB", {}, TAGIL)]);
  assert.equal(l.text(), "9f2c~1~~3_~0-2~" + TO_EDZZ);
  // On a route without a point on the way too.
  const short = loaded(["EDAA", "EDBB"]);
  approachAt(short, "EDZZ", [leg("EDBB", {}, TAGIL)], 2);
  assert.equal(short.text(), "9f2c~1~~1_~0~" + TO_EDZZ);
});

test("the airports of the approaches loaded before are none either", () => {
  const l = loaded(ROUTE);
  const [EDBB_, EDZZ_] = ["EDBB", "EDZZ"].map((id) => leg(id, {}, TAGIL));
  const enroute = [...ENROUTE_LEGS, EDBB_];
  approachAt(l, "EDZZ", enroute);
  l.text();
  approachAt(l, "EDBB", [...enroute, EDZZ_]);
  assert.equal(l.text(), "9f2c~1~~3_~0-2~" + TO_EDBB);
  // But the one they fly to.
  approachAt(l, "EDBB", [...enroute, EDZZ_], 4);
  assert.equal(l.text(), "9f2c~3~~4_~0-2~.EDZZ_51.0750_7.1000~" + TO_EDBB);
  approachAt(l, "EDZZ", [...enroute, EDZZ_, EDBB_]);
  assert.equal(l.text(), "9f2c~1~~3_~0-2~" + TO_EDZZ);
});

test("an airport of the route's or the pilot's before an approach stays", () => {
  // One of the route's with a practice approach first.
  const l = loaded(["EDAA", "ALFA", "EDDD", "EDBB"]);
  const [EDDD_, EDBB_, EDYY_] = ["EDDD", "EDBB", "EDYY"].map((id) =>
    leg(id, {}, TAGIL),
  );
  const enroute = [leg("ALFA"), EDDD_, EDBB_];
  approachAt(l, "EDDD", enroute);
  assert.equal(
    l.text(),
    "9f2c~1~~3_~0-2~.OSPAK_51.0140_6.9220~.EDDD_50.8800_7.1200",
  );
  approachAt(l, "EDBB", [...enroute, leg("EDDD")]);
  assert.equal(l.text(), "9f2c~1~~3_~0-2~" + TO_EDBB);
  // One the pilot put in, with an approach at the next one.
  const added = loaded(ROUTE);
  approachAt(added, "EDBB", [...ENROUTE_LEGS, EDYY_, EDBB_]);
  assert.equal(added.text(), "9f2c~1~~4_~0-2~.EDYY_51.0750_7.1000~" + TO_EDBB);
  // One the pilot holds at.
  const hold = leg("EDBB", { type: 14 });
  approachAt(added, "EDBB", [...ENROUTE_LEGS, EDBB_, hold], 4);
  assert.equal(
    added.text(),
    "9f2c~3~~4_~0-2~.EDBB_51.0750_7.1000_h~" + TO_EDBB,
  );
  // The route's destination, which the pilot flies on from.
  const on = loaded(ROUTE);
  on.fms.set([
    [ENROUTE, [...ENROUTE_LEGS, EDBB_]],
    [DESTINATION, [leg("EDZZ", {}, OSPAK)]],
  ]);
  on.fms.state.destination = { icao: airport("EDZZ") };
  on.text();
  approachAt(on, "EDZZ", [...ENROUTE_LEGS, EDBB_, leg("EDZZ", {}, OSPAK)]);
  assert.equal(on.text(), "9f2c~1~~4_~0-2~.EDBB_51.0750_7.1000~" + TO_EDZZ);
});

test("an arrival's airport is none with the approach at another", () => {
  const l = loaded(ROUTE);
  const arrival = [leg("STARA", {}, TAGIL), leg("EDBB", {}, RUNWAY)];
  approachAt(l, "EDZZ", ENROUTE_LEGS, 1, [[ARRIVAL, arrival]]);
  assert.equal(l.text(), "9f2c~1~~4_~0-2~.STARA_51.0750_7.1000~" + TO_EDZZ);
});

test("an approach that begins at the route's last point has that one", () => {
  const legs = [leg("BRAVO", { type: 15 }, TAGIL), leg("OSPAK", {}, OSPAK)];
  const before = [...ENROUTE_LEGS, leg("EDBB", {}, RUNWAY)];
  const list = "~2_~0-2~.OSPAK_51.0140_6.9220~3";
  assert.equal(told(approach(legs, before)), "9f2c~1~" + list);
  // Flown to on the way or in the approach, and by a Direct-To there.
  assert.equal(told(approach(legs, before), 2), "9f2c~2~" + list);
  assert.equal(told(approach(legs, before), 4), "9f2c~2~" + list);
  assert.equal(
    told(
      approach([legs[0], ...direct("BRAVO", undefined), legs[1]], before),
      7,
    ),
    "9f2c~2~d" + list,
  );
  // Not one flown back to from the airport, nor by vectors.
  assert.equal(
    told(approach(legs, before), 3),
    "9f2c~3~~4_~0-2~.EDBB_50.8800_7.1200~.BRAVO_51.0750_7.1000~.OSPAK_51.0140_6.9220~3",
  );
  assert.equal(
    told(approach([leg("", VECTORED), ...legs], before)),
    "9f2c~1~~3_~0-2~.BRAVO_51.0750_7.1000_v~.OSPAK_51.0140_6.9220~3",
  );
});

test("a point the avionics moved into the approach or the departure stays the route's", () => {
  assert.equal(
    told(approach([leg("BRAVO", {}, TAGIL), runway(RUNWAY)], [leg("ALFA")])),
    "9f2c~1~~2_~0-2~3_50.8800_7.1200",
  );
  assert.equal(
    told({
      [DEPARTURE]: [
        // From a runway, with a climb first.
        runway(RUNWAY),
        leg("", { type: 2 }),
        leg("MIKE", {}, TAGIL),
        leg("ALFA"),
      ],
      [ENROUTE]: [leg("BRAVO")],
    }),
    "9f2c~1~~~0~.MIKE_51.0750_7.1000~1-3",
  );
});

test("a departure's runway after its airport is the start, not the destination", () => {
  const legs = [leg("EDAA"), runway(RUNWAY), leg("MIKE", {}, TAGIL)];
  assert.equal(
    told({ [DEPARTURE]: legs }, 1),
    "9f2c~1~~~0~.MIKE_51.0750_7.1000~1-3",
  );
});

test("a fix twice in the route keeps its own index", () => {
  const ids = ["EDAA", "ALFA", "BRAVO", "ALFA", "CHARL", "EDAA"];
  const l = loaded(ids);
  const enroute = (...of) =>
    l.fms.set([
      [DEPARTURE, [leg("EDAA")]],
      [ENROUTE, of.map((id) => leg(id))],
      [DESTINATION, [leg("EDAA")]],
    ]);
  assert.equal(l.text(), "", "from an airport back to it");
  enroute("BRAVO", "ALFA", "CHARL");
  assert.equal(l.text(), "9f2c~1~~~0~2-5");
  enroute("ALFA", "BRAVO", "CHARL");
  assert.equal(l.text(), "9f2c~1~~~0-2~4-5");
  enroute("ALFA", "CHARL");
  assert.equal(l.text(), "9f2c~1~~~0-1~4-5");
});

test("a route between points that are no airports", () => {
  const l = loaded(["ALFA", "BRAVO", "CHARL"]);
  assert.equal(l.text(), "");
  const legs = [leg("ALFA"), leg("CHARL")];
  l.fms.set([[ENROUTE, legs]], 1);
  assert.equal(l.text(), "9f2c~1~~~0~2");
});

test("an empty flight plan and another one than the route's tell nothing", () => {
  const l = loaded(ROUTE);
  l.fms.set([[ENROUTE, [leg("BRAVO")]]]);
  l.fms.state.destination = null;
  assert.equal(l.text(), "9f2c~1~~~0~2");
  l.fms.set([[ENROUTE, []]], 0);
  assert.equal(l.text(), "");
  l.fms.set([[ENROUTE, [leg("EDAA"), leg("OTHER", {}, TAGIL)]]]);
  assert.equal(l.text(), "");
  assert.deepEqual(l.s.logged.error, []);
});

test("the last text stays while a load runs or the flight plan is being changed", () => {
  const l = loaded(ROUTE);
  l.fms.set([[ENROUTE, [leg("BRAVO")]]]);
  const before = l.text();
  l.fms.set([]);
  l.fms.state.destination = null;
  l.hold(true);
  assert.equal(l.text(), before);
  l.hold(false);
  l.fms.state.batch = [{}];
  assert.equal(l.text(), before);
  l.fms.state.batch = [];
  assert.equal(l.text(), "");
});

test("a point's position is its facility's where its leg has none", async () => {
  const l = loaded(ROUTE, { facilities: { MIKE: { lat: 51.5, lon: -7 } } });
  const put = (id, more) =>
    l.fms.set(
      [
        [ENROUTE, [leg("ALFA"), leg(id, more)]],
        [DESTINATION, [leg("EDBB")]],
      ],
      0,
    );
  l.fms.set([[ENROUTE, [leg("ALFA")]]], 0);
  const before = l.text();
  // Not 0/0, which a leg on the way may have.
  put("MIKE", { lat: 0, lon: 0 });
  assert.equal(l.text(), before, "the last text until it is known");
  await settle();
  assert.equal(l.text(), "9f2c~1~~~0-1~.MIKE_51.5000_-7.0000~3");
  l.text();
  assert.deepEqual(l.fms.looked, ["W:" + fix("MIKE")]);
  // Never found: no list after a few reads.
  put("NOVEM");
  const texts = [];
  for (let i = 0; i < 6; i++) {
    texts.push(l.text());
    await settle();
  }
  assert.equal(texts.lastIndexOf(texts[0]), 3);
  assert.deepEqual(texts.slice(4), ["", ""]);
});

test("too long a text isn't told", () => {
  const many = (n) =>
    Array.from({ length: n }, (_, i) => leg("P" + i, {}, TAGIL));
  const with_ = (n) =>
    told({ [ENROUTE]: [...ENROUTE_LEGS, ...many(n)] }).length;
  assert.ok(with_(100) > 1000);
  assert.equal(with_(160), 0);
});

test("the approach's name comes once it is known, and never holds the list up", async () => {
  const list = "~0-2~.TAGIL_51.0750_7.1000~3_50.8800_7.1200";
  const garmin = {
    FmsUtils: {
      getApproachFromPlan: (fpl, at) => at.approaches[0],
      getApproachNameAsString: (name) => name,
    },
  };
  const with_ = (options) => {
    const l = loaded(ROUTE, options);
    l.fms.set(
      [
        [ENROUTE, ENROUTE_LEGS],
        [APPROACH, [leg("TAGIL", {}, TAGIL), runway(RUNWAY)]],
      ],
      0,
    );
    return l;
  };
  // As the framework joins them, and one with what would end the name.
  for (const [name, shown] of [
    ["RNAVGPS Y 24 LNAV/VNAV", "RNAV GPS Y 24 LNAV/VNAV"],
    ["RNAVRNP Z 24", "RNAV RNP Z 24"],
    ["VOR–A", "VOR A"],
    ["ILS_Y~24", "ILS Y 24"],
  ]) {
    const l = with_({ garmin, facilities: { EDBB: { approaches: [name] } } });
    assert.equal(l.text(), "9f2c~1~~3_" + list);
    await settle();
    assert.equal(l.text(), "9f2c~1~~3_" + shown + list);
  }
  // Not looked up, not of this framework, or one that throws.
  for (const options of [
    { garmin },
    { garmin: {} },
    { garmin: undefined },
    {
      garmin: {
        FmsUtils: {
          getApproachFromPlan: () => {
            throw new Error("odd");
          },
        },
      },
      facilities: { EDBB: {} },
    },
  ]) {
    const other = with_(options);
    other.text();
    await settle();
    assert.equal(other.text(), "9f2c~1~~3_" + list);
  }
});

// The sim's data of the airports of the SID and the STAR loaded, as the
// framework's AirportFacility has them.
const SID = {
  name: "LAVAA5",
  commonLegs: [leg("KILOA").leg],
  enRouteTransitions: [{ name: "BBBBB", legs: [leg("BBBBB").leg] }],
  runwayTransitions: [{ runwayNumber: 10, runwayDesignation: 2, legs: [] }],
};
const STAR = {
  name: "HELNS5",
  commonLegs: [leg("CCCCC").leg],
  enRouteTransitions: [{ name: "SEA", legs: [leg("SEA").leg] }],
  runwayTransitions: [{ runwayNumber: 0, runwayDesignation: 0, legs: [] }],
};
const PROCEDURES = {
  EDAA: { departures: [{ name: "OTHER1" }, SID] },
  EDBB: { arrivals: [STAR] },
};
const DEPARTS = {
  departureFacilityIcao: airport("EDAA"),
  departureIndex: 1,
  departureTransitionIndex: 0,
  departureRunwayIndex: 0,
  originRunway: { designation: "10R" },
};
const ARRIVES = {
  arrivalFacilityIcao: airport("EDBB"),
  arrivalIndex: 0,
  arrivalTransitionIndex: 0,
  arrivalRunwayTransitionIndex: 0,
  arrivalRunway: { designation: "8L" },
};
const NONE = { departureIndex: -1, arrivalIndex: -1, approachIndex: -1 };

/**
 * ROUTE's plugin with details, of the flight plan's procedureDetails, its
 * SID by KILOA to ALFA, which the route has too, its STAR from BRAVO by
 * LIMAB, unless given, once the airports' data are there.
 */
async function withProcedures(details, segments = {}, options = {}) {
  const l = loaded(ROUTE, Object.assign({ facilities: PROCEDURES }, options));
  l.fms.getPrimaryFlightPlan().procedureDetails = details;
  l.fms.set([
    [
      DEPARTURE,
      segments.sid || [leg("EDAA"), leg("KILOA", {}, TAGIL), leg("ALFA")],
    ],
    [ENROUTE, segments.enroute || []],
    [
      ARRIVAL,
      segments.star || [leg("BRAVO"), leg("LIMAB", {}, OSPAK), leg("EDBB")],
    ],
    ...(segments.approach ? [[APPROACH, segments.approach]] : []),
  ]);
  l.text();
  await settle();
  return l;
}

test("the SID and the STAR loaded are told beside the flight plan, whose text stays as an older EFB app reads it", async () => {
  const both = Object.assign({}, NONE, DEPARTS, ARRIVES);
  const l = await withProcedures(both);
  assert.equal(
    l.text(),
    "9f2c~1~~~0~.KILOA_51.0750_7.1000~1-2~.LIMAB_51.0140_6.9220~3",
  );
  assert.equal(
    l.plan.procedures,
    "9f2c~1_2_LAVAA5_BBBBB_10R~3_4_HELNS5_SEA_08L",
  );
  // Gone with them, and with another route loaded.
  l.fms.getPrimaryFlightPlan().procedureDetails = NONE;
  l.text();
  assert.equal(l.plan.procedures, "");
  l.fms.getPrimaryFlightPlan().procedureDetails = both;
  l.text();
  assert.notEqual(l.plan.procedures, "");
  l.plan.follow(l.fms, l.plan.loaded);
  assert.equal(l.plan.procedures, "");
});

test("what the avionics don't know of a SID and a STAR is left out, never the list", async () => {
  const told = async (details, segments, options) => {
    const l = await withProcedures(
      Object.assign({}, NONE, details),
      segments,
      options,
    );
    assert.match(l.text(), /^9f2c~1~~/);
    assert.deepEqual(l.s.logged.error, []);
    return l.plan.procedures;
  };
  const sid = (more) => told(Object.assign({}, DEPARTS, more));
  const star = (more, segments) =>
    told(Object.assign({}, ARRIVES, more), segments);
  // The runway of its transition; without a transition, where it ends.
  assert.equal(
    await sid({ originRunway: undefined, departureTransitionIndex: -1 }),
    "9f2c~1_2_LAVAA5_KILOA_10R~",
  );
  assert.equal(
    await sid({ originRunway: undefined, departureRunwayIndex: -1 }),
    "9f2c~1_2_LAVAA5_BBBBB_~",
  );
  // By its IcaoValue alone, which this framework can't tell: of the origin.
  assert.equal(
    await sid({ departureFacilityIcao: undefined }),
    "9f2c~1_2_LAVAA5_BBBBB_10R~",
  );
  // A STAR to all runways has that of the approach to its airport.
  assert.equal(
    await star({ arrivalRunway: undefined }),
    "9f2c~~3_4_HELNS5_SEA_",
  );
  const landing = {
    arrivalRunway: undefined,
    destinationRunway: { designation: "26" },
  };
  assert.equal(await star(landing), "9f2c~~3_4_HELNS5_SEA_26");
  assert.equal(
    await star(Object.assign({ arrivalTransitionIndex: -1 }, landing)),
    "9f2c~~3_4_HELNS5_CCCCC_26",
  );
  // Another airport's, no such procedure, data without any, and none at all.
  for (const [details, facilities] of [
    [{ departureFacilityIcao: airport("EDZZ") }, PROCEDURES],
    [{ departureIndex: 7 }, PROCEDURES],
    [{}, { EDAA: {} }],
    [{}, { EDAA: { departures: [{}] } }],
    [{}, {}],
  ]) {
    assert.equal(
      await told(Object.assign({}, DEPARTS, details), {}, { facilities }),
      "9f2c~1_2___10R~",
    );
  }
  // Of an older framework.
  assert.equal(await told({ departureIndex: undefined }), "");
  const l = await withProcedures(undefined);
  assert.match(l.text(), /^9f2c~1~~/);
  assert.equal(l.plan.procedures, "");
});

test("odd names of a SID don't end up in the text's parts", async () => {
  for (const [name, transition, shown] of [
    ["LAV_A~5", "BBBBB", "LAV A 5_BBBBB"],
    ["A name far too long for one", "RW10R", "A name far t_"],
    ["Ärger1", "D261H", "rger1_"],
    ["LAVAA5", "XX148", "LAVAA5_XX148"],
  ]) {
    const sid = {
      name,
      enRouteTransitions: [{ name: transition, legs: [{ type: 22 }] }],
    };
    const l = await withProcedures(
      Object.assign({}, NONE, DEPARTS),
      {},
      {
        facilities: { EDAA: { departures: [null, sid] } },
      },
    );
    l.text();
    assert.equal(l.plan.procedures, "9f2c~1_2_" + shown + "_10R~");
  }
});

test("one that fails to be read costs neither the list nor the approach", async () => {
  const details = Object.assign({}, NONE);
  Object.defineProperty(details, "departureIndex", {
    get: () => {
      throw new Error("odd");
    },
  });
  const l = await withProcedures(details);
  assert.match(l.text(), /^9f2c~1~~~0~\.KILOA/);
  assert.equal(l.plan.procedures, "");
  assert.equal(l.s.logged.error.length, 1);
});

test("a SID of vectors alone and a STAR without points of its own are above the next point", async () => {
  const enroute = [leg("ALFA"), leg("BRAVO")];
  const l = await withProcedures(Object.assign({}, NONE, DEPARTS, ARRIVES), {
    sid: [leg("EDAA"), leg("", { type: 22 })],
    enroute,
    star: [leg("EDBB")],
  });
  // The route's points alone, told all the same.
  assert.equal(l.text(), "9f2c~1~~~0~1_v~2-3");
  assert.equal(
    l.plan.procedures,
    "9f2c~1_1_LAVAA5_BBBBB_10R~3_3_HELNS5_SEA_08L",
  );
});

test("a SID whose fixes are all the route's own is told though the points are as loaded", async () => {
  const l = await withProcedures(Object.assign({}, NONE, DEPARTS), {
    sid: [leg("EDAA"), leg("ALFA")],
    enroute: [leg("BRAVO"), leg("EDBB")],
    star: [],
  });
  assert.equal(l.text(), "9f2c~1~~~0-3");
  assert.equal(l.plan.procedures, "9f2c~1_1_LAVAA5_BBBBB_10R~");
});

test("a Direct-To off the route moves the points of a SID and a STAR on", async () => {
  const l = await withProcedures(Object.assign({}, NONE, DEPARTS, ARRIVES));
  const spans = () => {
    l.text();
    return l.plan.procedures.replace(/_[A-Z]\w*/g, "");
  };
  const to = (active, id) =>
    l.fms.set(l.fms.state.segments, active, direct(id, undefined, OSPAK));
  to(1, "OFFRT");
  assert.equal(spans(), "9f2c~2_3~4_5");
  to(2, "OFFRT");
  assert.equal(spans(), "9f2c~1_3~4_5");
  to(3, "OFFRT");
  assert.equal(spans(), "9f2c~1_2~4_5");
  // An airport ends the list.
  to(2, "EDZZ");
  assert.equal(spans(), "9f2c~1_2~");
  to(1, "EDZZ");
  assert.equal(spans(), "");
});

const FT = 0.3048;
const [UNUSED, AT, ABOVE, BELOW, BETWEEN] = [0, 1, 2, 3, 4];
// What the framework calls the missed approach point.
const MAP = 4;

/** A leg's published limits: of altitudes in ft, and of kt by desc. */
const chart = (altDesc, ft = [], kt = 0, desc = kt ? BELOW : UNUSED) => ({
  altDesc,
  altitude1: (ft[0] || 0) * FT,
  altitude2: (ft[1] || 0) * FT,
  speedRestriction: kt,
  speedRestrictionDesc: desc,
});

/** The same as a leg's verticalData, those above 18,000 ft levels. */
const held = (altDesc, ft = [], kt = 0, desc = kt ? BELOW : UNUSED) => ({
  altDesc,
  altitude1: (ft[0] || 0) * FT,
  altitude2: (ft[1] || 0) * FT,
  displayAltitude1AsFlightLevel: (ft[0] || 0) >= 18000,
  displayAltitude2AsFlightLevel: (ft[1] || 0) >= 18000,
  speed: kt,
  speedDesc: desc,
  speedUnit: 0,
});

/**
 * The limit told at LIMAB of a STAR, by its leg's more and its
 * verticalData, "" for none, with advanced VNAV as the G3000.
 */
async function limitTold(more, verticalData, advanced = false) {
  const limab = leg("LIMAB", more, OSPAK);
  Object.assign(limab, { verticalData });
  const l = await withProcedures(Object.assign({}, NONE, ARRIVES), {
    star: [leg("BRAVO"), limab, leg("EDBB")],
  });
  l.fms.isAdvancedVnav = advanced;
  assert.match(l.text(), /^9f2c~1~~/);
  assert.deepEqual(l.s.logged.error, []);
  const [, , star, limits = ""] = l.plan.procedures.split("~");
  assert.equal(star, "3_4_HELNS5_SEA_08L");
  assert.match(limits, /^(4|$)/);
  return limits.slice(1);
}

test("the limits at a procedure's points are told as published, whatever the avionics made of them", async () => {
  for (const [published, want] of [
    [chart(AT, [3000]), "a300"],
    [chart(ABOVE, [5000], 250), "o500ku250"],
    [chart(BELOW, [4000]), "u400"],
    [chart(BETWEEN, [12000, 9000], 210), "b1200-900ku210"],
    // The lower first, and of a level each.
    [chart(BETWEEN, [9000, 12000]), "b1200-900"],
    [chart(BETWEEN, [24000, 17000]), "bF240-1700"],
    [chart(ABOVE, [18000]), "oF180"],
    [chart(ABOVE, [18050]), "o1805"],
    [chart(UNUSED, [], 160, ABOVE), "ko160"],
    [chart(UNUSED, [3000], 180, AT), "ka180"],
    [chart(UNUSED), ""],
  ]) {
    const { altDesc, altitude1, altitude2 } = published;
    const kt = [published.speedRestriction, published.speedRestrictionDesc];
    // As the G1000 holds them, a STAR's and a SID's, the G3000, and none.
    const lower = (altDesc === BETWEEN ? altitude2 : altitude1) / FT;
    for (const [data, advanced] of [
      [held(altDesc === UNUSED ? UNUSED : AT, [lower], ...kt), false],
      [held(UNUSED, [], ...kt), false],
      [held(altDesc, [altitude1 / FT, altitude2 / FT], ...kt), true],
      [held(UNUSED), true],
      [undefined, false],
      [undefined, true],
    ]) {
      assert.equal(
        await limitTold(published, data, advanced),
        want,
        JSON.stringify([published, data, advanced]),
      );
    }
  }
});

test("those the pilot changed in the avionics are told as he did", async () => {
  const published = chart(ABOVE, [5000], 250);
  for (const [data, advanced, want] of [
    [held(AT, [6000], 250), false, "a600ku250"],
    [held(AT, [6000], 230), false, "a600ku230"],
    [held(BETWEEN, [8000, 6000], 250), true, "b800-600ku250"],
    [held(AT, [5000], 250), true, "a500ku250"],
    // A Mach number is no knots.
    [Object.assign(held(AT, [6000], 0.7), { speedUnit: 1 }), true, "a600ku250"],
    // A level below the framework's, as the pilot entered it.
    [
      Object.assign(held(ABOVE, [10000]), {
        displayAltitude1AsFlightLevel: true,
      }),
      true,
      "oF100ku250",
    ],
  ]) {
    assert.equal(await limitTold(published, data, advanced), want);
  }
  assert.equal(await limitTold({}, held(AT, [2500])), "a250");
});

test("odd limits are none, and those without any chart's", async () => {
  for (const published of [
    {},
    chart(7, [3000]),
    chart(AT, [0]),
    chart(AT, [-200]),
    chart(AT, [70000]),
    chart(AT, [NaN]),
    { altDesc: AT },
    { altDesc: "1", altitude1: null },
    // One of two is odd: not the other alone, which would be at that.
    chart(BETWEEN, [5000, 0]),
    chart(UNUSED, [], 20),
    chart(UNUSED, [], 999),
    chart(UNUSED, [], NaN, BELOW),
    chart(UNUSED, [], 200, BETWEEN),
    // The glide path's altitude, and a point made up for a visual approach.
    Object.assign(chart(AT, [430]), { fixTypeFlags: MAP }),
  ]) {
    for (const advanced of [false, true]) {
      assert.equal(
        await limitTold(published, undefined, advanced),
        "",
        JSON.stringify(published),
      );
    }
  }
  // What is known of one that is odd in part.
  assert.equal(await limitTold(chart(AT, [NaN], 200)), "ku200");
  assert.equal(await limitTold(chart(AT, [3000], 5000)), "a300");
  const visual = Object.assign(
    leg("FINAL", Object.assign(chart(AT, [1600]), { fixIcao: "S      FINAL" })),
    { calculated: { endLat: OSPAK[0], endLon: OSPAK[1] } },
  );
  const l = await withProcedures(NONE, { star: [], approach: [visual] });
  assert.match(l.text(), /~\.FINAL_/);
  assert.equal(l.plan.procedures, "");
});

test("limits are told of the SID, the STAR and the approach by their points, not of the route's, a runway nor the missed approach", async () => {
  const at = (id, ft, where, flags) =>
    leg(id, chart(ABOVE, [ft]), where, flags);
  const threshold = runway(RUNWAY);
  Object.assign(threshold.leg, chart(AT, [430]));
  const segments = {
    sid: [
      at("EDAA", 400),
      leg("", Object.assign({ type: 22 }, chart(AT, [700]))),
      at("KILOA", 1500, TAGIL),
      at("ALFA", 2500),
    ],
    enroute: [at("BRAVO", 4500)],
    star: [at("LIMAB", 3500, OSPAK)],
    approach: [
      // Where the STAR ends, by its own limits, then a hold there.
      at("LIMAB", 3000, OSPAK),
      leg("LIMAB", Object.assign({ type: 12 }, chart(AT, [9000]))),
      at("TAGIL", 2000, TAGIL),
      threshold,
      at("TAGIL", 5000, TAGIL, 2),
    ],
  };
  const l = await withProcedures(NONE, segments);
  assert.equal(
    l.text(),
    "9f2c~1~~4_~0~.KILOA_51.0750_7.1000_v~1-2~.LIMAB_51.0140_6.9220_h~.TAGIL_51.0750_7.1000~3_50.8800_7.1200",
  );
  assert.equal(l.plan.procedures, "9f2c~~~1o150_2o250_4o300_5o200");
});

test("limits stay with their points by a Direct-To, along the flight plan and off it", async () => {
  const at = (id, ft, where) => leg(id, chart(ABOVE, [ft]), where);
  const l = await withProcedures(NONE, {
    star: [
      at("BRAVO", 5500),
      // Told by the point itself, not by the legs of the Direct-To to it.
      ...direct("BRAVO", undefined, OSPAK),
      at("LIMAB", 3500, OSPAK),
    ],
    // Without a limit of the approach's own, the STAR's stays.
    approach: [
      leg("LIMAB", {}, OSPAK),
      at("TAGIL", 2000, TAGIL),
      runway(RUNWAY),
    ],
  });
  const limits = () => l.text() && l.plan.procedures;
  assert.equal(limits(), "9f2c~~~3o550_4o350_5o200");
  // Off it, before the point flown to: those from there on are one further.
  const { segments } = l.fms.state;
  const [[, sid], , [, star]] = segments;
  l.fms.state.active = sid.length + star.indexOf(star[4]);
  assert.equal(limits(), "9f2c~~~3o550_4o350_5o200");
  l.fms.state.off = direct("ZULU", undefined, [50.5, 7.5]);
  assert.match(l.text(), /~\.ZULU_/);
  assert.equal(limits(), "9f2c~~~3o550_5o350_6o200");
});

test("too many limits are none, not some, and one that fails to be read costs nothing else", async () => {
  const both = Object.assign({}, NONE, DEPARTS, ARRIVES);
  const many = (n) => ({
    star: Array.from({ length: n }, (_, i) =>
      leg("P" + i, chart(BETWEEN, [12000, 9000], 250), TAGIL),
    ),
  });
  const few = await withProcedures(both, many(35));
  few.text();
  assert.equal(few.plan.procedures.match(/b1200-900ku250/g).length, 35);
  assert.ok(few.plan.procedures.length <= 640);
  const more = await withProcedures(both, many(50));
  assert.match(more.text(), /P49/);
  assert.equal(
    more.plan.procedures,
    "9f2c~1_2_LAVAA5_BBBBB_10R~3_52_HELNS5_SEA_08L",
  );

  const odd = leg("LIMAB", {}, OSPAK);
  Object.defineProperty(odd, "verticalData", {
    get: () => {
      throw new Error("odd");
    },
  });
  const l = await withProcedures(both, { star: [odd] });
  assert.match(l.text(), /~\.LIMAB_/);
  l.text();
  assert.equal(
    l.plan.procedures,
    "9f2c~1_2_LAVAA5_BBBBB_10R~3_3_HELNS5_SEA_08L",
  );
  assert.equal(l.s.logged.error.length, 1);
});

// ILS 26 at EDFE as the framework's facility of it has it, FRANK the final
// approach fix, its station IFSW, its missed approach to a hold at TAGIL.
const M = 1 / 0.3048;
const feet = (ft) => ft / M;
const FAF = { type: 18, fixIcao: fix("FRANK"), fixTypeFlags: 8 };
const MISSED_LEGS = [
  { type: 2, course: 257, altDesc: 2, altitude1: feet(800) },
  { type: 7, fixIcao: fix("OTTER") },
  { type: 18, fixIcao: fix("TAGIL"), altDesc: 2, altitude1: feet(4000) },
  {
    type: 14,
    fixIcao: fix("TAGIL"),
    course: 79,
    turnDirection: 1,
    distanceMinutes: true,
    distance: 1,
  },
];
const STATION = "VED    IFSW ";
const ILS_DATA = {
  freqMHz: 110.3,
  localizerCourse: 257.2,
  hasGlideslope: true,
  glideslopeAngle: 3,
};
const ILS_26 = {
  approachType: 4,
  runwayNumber: 26,
  runwayDesignator: 0,
  finalLegs: [
    { type: 4, fixIcao: fix("OSPAK") },
    Object.assign({ originIcao: STATION }, FAF),
    { type: 4, fixIcao: "RED EDFE26  ", course: 257 },
  ],
  missedLegs: MISSED_LEGS,
};
const MISSED_TEXT = "80_OTTER_TAGIL.079.L.10m.400";
const TOLD = (needs, station, missed = MISSED_TEXT) =>
  needs + "_50.0000_8.0000_" + station + "_" + missed + "_EDBB_26_ILS 26";
const BY_ILS = "ILS_110.30_IFSW_257_3.0";

/**
 * What is told of the approach of, of ILS_26 but for what it has else, loaded
 * with EDBB, once the sim's data are there: with the station's and the
 * runway's ILS, in MSFS 2024 the first, in 2020 the second.
 */
async function approachTold(of = {}, more = {}) {
  const { ils = ILS_DATA, runway: end, station = {}, g3x, before } = more;
  const l = loaded(ROUTE, {
    g3x,
    garmin: {
      FmsUtils: {
        getApproachFromPlan: () => null,
        getApproachNameAsString: () => "ILS 26",
      },
    },
    framework: {
      RunwayUtils: {
        matchOneWayRunway: (airport_, number, designator) =>
          airport_.lat === 51 && number === 26 && designator === 0 && end
            ? { ilsFrequency: end }
            : undefined,
      },
      // MSFS 2024's.
      ICAO: { valueToStringV1: (value) => value.v1 },
    },
    facilities: {
      EDBB: {
        lat: 51,
        lon: 9,
        approaches: [{}, Object.assign({}, ILS_26, of)],
      },
      FRANK: { lat: 50, lon: 8 },
      IFSW: Object.assign({ type: 6, freqMHz: 110.3, ils }, station),
    },
  });
  const fpl = l.fms.getPrimaryFlightPlan();
  fpl.procedureDetails = { approachIndex: 1 };
  if (before) {
    before(l, fpl);
  }
  // The airport, then the fix and the station.
  for (let poll = 0; poll < 3; poll++) {
    l.text();
    await settle();
  }
  l.text();
  return Object.assign(l, { approach: l.plan.approach });
}

test("the approach loaded is told with its station, its figures and its missed approach", async () => {
  for (const [name, of, more, want] of [
    ["MSFS 2024", {}, {}, TOLD("na", BY_ILS)],
    ["MSFS 2020", {}, { ils: null, runway: ILS_DATA }, TOLD("na", BY_ILS)],
    [
      "the runway's of another frequency",
      {},
      { ils: null, runway: Object.assign({}, ILS_DATA, { freqMHz: 111.3 }) },
      TOLD("na", "ILS_110.30_IFSW__"),
    ],
    [
      "due north, no glidepath",
      {},
      { ils: { freqMHz: 110.3, localizerCourse: 0.2, hasGlideslope: false } },
      TOLD("na", "ILS_110.30_IFSW_360_"),
    ],
    [
      "an odd glidepath and course",
      {},
      {
        ils: {
          freqMHz: 110.3,
          localizerCourse: -1,
          hasGlideslope: true,
          glideslopeAngle: 0,
        },
      },
      TOLD("na", "ILS_110.30_IFSW__"),
    ],
    ["LOC", { approachType: 5 }, {}, TOLD("na", "LOC_110.30_IFSW_257_")],
    ["SDF", { approachType: 6 }, {}, TOLD("na", "SDF_110.30_IFSW_257_3.0")],
    ["LDA", { approachType: 7 }, {}, TOLD("na", "LDA_110.30_IFSW_257_3.0")],
    ["BC", { approachType: 11 }, {}, TOLD("na", "BC_110.30_IFSW_257_")],
    [
      "a localizer's approach by a VOR",
      {},
      { station: { type: 3 } },
      TOLD("xa", "____"),
    ],
    [
      "a station of no NAV frequency",
      {},
      { station: { freqMHz: 0 } },
      TOLD("xa", "____"),
    ],
    [
      "VOR",
      { approachType: 2 },
      { station: { type: 3, freqMHz: 115.95 } },
      TOLD("na", "VOR_115.95_IFSW_257_"),
    ],
    [
      "VOR/DME, its course true",
      {
        approachType: 8,
        finalLegs: [
          ILS_26.finalLegs[1],
          Object.assign({ trueDegrees: true }, ILS_26.finalLegs[2]),
        ],
      },
      { station: { type: 3 } },
      TOLD("na", "VOR_110.30_IFSW__"),
    ],
    ["GPS", { approachType: 1 }, {}, TOLD("ga", "____")],
    ["RNAV", { approachType: 10 }, {}, TOLD("ga", "____")],
    ["NDB", { approachType: 3 }, {}, TOLD("xa", "____")],
    ["the G3X Touch", {}, { g3x: true }, TOLD("xa", BY_ILS)],
    [
      "another destination since",
      {},
      {
        before: (l, fpl) => {
          Object.defineProperty(fpl, "destinationAirport", {
            value: airport("EDCC"),
          });
          fpl.procedureDetails.approachFacilityIcao = airport("EDBB");
        },
      },
      TOLD("na", BY_ILS),
    ],
  ]) {
    const l = await approachTold(of, more);
    assert.equal(l.approach, want, name);
    assert.deepEqual(l.s.logged.error, [], name);
  }
  // Without a final approach fix, by its airport.
  const none = await approachTold({
    finalLegs: ILS_26.finalLegs.slice(2),
  });
  assert.equal(
    none.approach,
    "xa_51.0000_9.0000______" + MISSED_TEXT + "_EDBB_26_ILS 26",
  );
});

test("a missed approach is told as far as its data say it", async () => {
  const [climb, otter, tagil, hold] = MISSED_LEGS;
  const at = (leg_, more) => Object.assign({}, leg_, more);
  for (const [name, missedLegs, want] of [
    ["none", [], "__"],
    ["no hold", [climb, otter, tagil], "80_OTTER.TAGIL_"],
    // Not the 4,000 ft after it, which would be missed as the first.
    [
      "at or below first",
      [at(climb, { type: 4, altDesc: 3 }), otter, tagil, hold],
      "_OTTER_TAGIL.079.L.10m.400",
    ],
    [
      "between two first",
      [at(otter, { altDesc: 4, altitude1: feet(3000) }), tagil, hold],
      "_OTTER_TAGIL.079.L.10m.400",
    ],
    [
      "a heading to an altitude without a restriction",
      [at(climb, { type: 19, altDesc: 0 }), otter],
      "80_OTTER_",
    ],
    [
      "right turns of 4 NM, true, at its own altitude",
      [
        otter,
        at(hold, {
          trueDegrees: true,
          turnDirection: 2,
          distanceMinutes: false,
          distance: 4 * 1852,
          altDesc: 1,
          altitude1: feet(3000),
        }),
      ],
      "300_OTTER_TAGIL..R.40n.300",
    ],
    [
      "a hold of nothing known",
      [at(hold, { course: undefined, turnDirection: 0, distance: 0 })],
      "__TAGIL....",
    ],
    [
      "a runway and a fix twice",
      [at(otter, { fixIcao: "RED EDFE26  " }), otter, otter],
      "_OTTER_",
    ],
  ]) {
    const l = await approachTold({ missedLegs });
    assert.equal(l.approach, TOLD("na", BY_ILS, want), name);
  }
});

test("how far the avionics are on an approach is told as their flight phase has it", async () => {
  const legs = [
    leg("OSPAK"),
    leg("FRANK", { fixTypeFlags: 8 }),
    leg("", { fixIcao: "RED EDFE26  " }),
    leg("OTTER", {}, null, 2),
    leg("TAGIL", { fixTypeFlags: 8 }, null, 2),
  ];
  // The approach's first leg is the flight plan's third.
  const enroute = [leg("ALFA"), leg("BRAVO")];
  const phase = async (active, of = legs, off = null) =>
    (
      await approachTold(
        {},
        {
          before: ({ fms }) =>
            fms.set(
              [
                [ENROUTE, enroute],
                [APPROACH, of],
              ],
              active,
              off,
            ),
        },
      )
    ).approach.charAt(1);
  assert.equal(await phase(1), "a");
  assert.equal(await phase(2), "a");
  assert.equal(await phase(3), "f");
  assert.equal(await phase(4), "p");
  assert.equal(await phase(5), "m");
  assert.equal(await phase(9), "m");
  // The approach's first leg isn't flown to, even to its fix.
  assert.equal(await phase(2, legs.slice(1)), "a");
  assert.equal(await phase(3, legs.slice(1)), "p");
  // Without a fix, nothing is known.
  assert.equal(await phase(3, [leg("OSPAK"), leg("ALFA"), leg("BRAVO")]), "a");
  // A Direct-To to the fix, whose last leg has its flags too.
  const on = [
    ...legs.slice(0, 2),
    ...direct("FRANK", undefined, [50, 8]).map((d) =>
      Object.assign(d, { leg: Object.assign({ fixTypeFlags: 8 }, d.leg) }),
    ),
    ...legs.slice(2),
  ];
  assert.equal(await phase(6, on), "f");
  // One off the flight plan is flown for now.
  assert.equal(await phase(4, legs, direct("BRAVO", undefined, [50, 8])), "a");
});

test("the final of the approach loaded is known for the heading bug, its course the station's, else as the avionics worked the leg out", async () => {
  // 5 NM from FRANK due west to the runway, the missed approach beyond.
  const legs = (initialDtk, fixTypeFlags = 8) => [
    leg("OSPAK", {}, [50, 8.13]),
    leg("FRANK", { fixTypeFlags }, [50, 8]),
    Object.assign(leg("", { fixIcao: "RED EDFE26  " }, [50, 7.87]), {
      calculated: { endLat: 50, endLon: 7.87, initialDtk },
    }),
    leg("OTTER", {}, [50, 7.7], 2),
  ];
  const final = async (of, more = {}, on = legs(268.6), active = 1) =>
    approachTold(
      of,
      Object.assign(
        {
          before: ({ fms }, fpl) => {
            fms.set([[APPROACH, on]], active);
            if (more.visual) {
              fpl.procedureDetails = {
                approachIndex: -1,
                approachFacilityIcao: airport("EDBB"),
              };
              fpl.getUserData = (key) =>
                key === "visual_approach" ? "26" : undefined;
            }
          },
        },
        more,
      ),
    );
  const LOC = { ils: { freqMHz: 110.3 } };
  for (const [name, of, more, want, card] of [
    ["ILS", {}, {}, 257, BY_ILS],
    ["its localizer without a course", {}, LOC, 269, "ILS_110.30_IFSW_269_"],
    // It is flown against its front course, which the card tells.
    ["BC", { approachType: 11 }, {}, 77, "BC_110.30_IFSW_257_"],
    ["BC unknown", { approachType: 11 }, LOC, null, "BC_110.30_IFSW__"],
    ["RNAV", { approachType: 10 }, {}, 269, "___269_"],
    ["NDB", { approachType: 3 }, {}, 269, "___269_"],
    ["visual", {}, { visual: true }, 269, null],
  ]) {
    const { plan, approach, s: scope } = await final(of, more);
    const f = plan.final;
    assert.equal(f && f.magnetic, want, name);
    if (card !== null) {
      assert.ok(approach.includes("_50.0000_8.0000_" + card + "_80_"), name);
    }
    if (f) {
      assert.equal(f.name, more.visual ? "visual 26" : "ILS 26", name);
      assert.deepEqual({ ...f.at }, { lat: 50, lon: 8 }, name);
      assert.ok(Math.abs(f.course - 270) < 0.1, name + ": " + f.course);
      assert.ok(Math.abs(f.lengthM / 9290 - 1) < 0.01, name + ": " + f.lengthM);
      assert.equal(f.missed, false, name);
    }
    assert.deepEqual(scope.logged.error, [], name);
  }
  const of = async (...a) => (await final({ approachType: 10 }, {}, ...a)).plan;
  assert.equal((await of(legs(0.2), 3)).final.magnetic, 360);
  assert.equal((await of(legs(269), 3)).final.missed, true);
  // Not worked out yet, without a fix, or with none loaded.
  assert.equal((await of(legs(undefined))).final, null);
  assert.equal((await of(legs(269, 0))).final, null);
  assert.equal((await of([])).final, null);
  const gone = await final({});
  gone.fms.getPrimaryFlightPlan().procedureDetails = {};
  gone.text();
  assert.equal(gone.plan.final, null);
});

test("an approach whose airport the sim didn't answer for is asked again, a few times", async () => {
  /** Has the first fails lookups of EDBB fail, and tells the approach then. */
  const failing = async (fails) => {
    const l = await approachTold(
      {},
      {
        before: ({ fms }) => {
          const { getFacility } = fms.facLoader;
          let n = 0;
          fms.facLoader.getFacility = async (type, icao) => {
            if (icao === airport("EDBB") && n++ < fails) {
              throw new Error("busy");
            }
            return getFacility(type, icao);
          };
          l0 = { asked: () => n };
        },
      },
    );
    const { asked } = l0;
    assert.equal(l.plan.approach, "");
    assert.equal(asked(), 1);
    for (let poll = 0; poll < 12; poll++) {
      // Not with each poll.
      l.s.clock.now += 10000;
      l.text();
      await settle();
    }
    l.text();
    return { told: l.plan.approach, asked: asked() };
  };
  let l0;
  assert.deepEqual(await failing(2), { told: TOLD("na", BY_ILS), asked: 3 });
  assert.deepEqual(await failing(9), { told: "", asked: 3 });
});

test("an approach is told without a route of SkyDemon's, behind what else is", async () => {
  const l = await approachTold();
  assert.equal(l.plan.proceduresTold(), "~~~~" + TOLD("na", BY_ILS));
  // As often as it is asked for.
  l.text();
  assert.equal(l.plan.proceduresTold(), "~~~~" + TOLD("na", BY_ILS));
  l.plan.procedures = "9f2c~0_2_SID1";
  assert.equal(
    l.plan.proceduresTold(),
    "9f2c~0_2_SID1~~~" + TOLD("na", BY_ILS),
  );
  l.plan.follow(l.fms, null);
  assert.equal(l.text(), "");
  assert.equal(l.plan.approach, TOLD("na", BY_ILS));
  // While the avionics load, the last stays.
  l.fms.getPrimaryFlightPlan().procedureDetails = { approachIndex: -1 };
  l.hold(true);
  l.text();
  assert.equal(l.plan.approach, TOLD("na", BY_ILS));
  l.hold(false);
  l.text();
  assert.equal(l.plan.approach, "");
  assert.equal(l.plan.proceduresTold(), "");
});

test("the G3X Touch's approach is told loaded and activated, no visual one", async () => {
  const userData = (data) => (_, fpl) => {
    fpl.procedureDetails = { approachIndex: -1 };
    fpl.getUserData = (key) => data[key];
  };
  const by = async (data) =>
    (await approachTold({}, { g3x: true, before: userData(data) })).approach;
  const icao = airport("EDBB");
  const at = { airportIcao: icao, approachIndex: 1 };
  assert.equal(await by({ g3x_loaded_approach: at }), TOLD("xa", BY_ILS));
  assert.equal(
    await by({
      g3x_loaded_approach: {
        airportIcaoStruct: { v1: icao },
        approachIndex: 1,
      },
    }),
    TOLD("xa", BY_ILS),
  );
  assert.equal(
    await by({ vfr_approach_data: { approachIndex: 1 } }),
    TOLD("xa", BY_ILS),
  );
  assert.equal(await by({ visual_approach_data: { runway: 26 } }), "");
  assert.equal(await by({}), "");
});

test("the approach's runway is told, none of a circling one, and of the avionics' visual one that and its airport alone", async () => {
  for (const [of, want] of [
    [{ runwayNumber: 8, runwayDesignator: 1 }, "08L"],
    [{ runwayNumber: 26, runwayDesignator: 3 }, "26C"],
    [{ runwayNumber: 0, runwayDesignator: 0 }, ""],
    [{ runway: "26", runwayNumber: 26, runwayDesignator: 0 }, "26"],
    [{ runway: "", runwayNumber: 26, runwayDesignator: 0 }, ""],
    [{ runwayNumber: undefined, runwayDesignator: undefined }, ""],
  ]) {
    const { approach } = await approachTold(of);
    assert.equal(
      approach,
      TOLD("na", BY_ILS).replace("_26_ILS", "_" + want + "_ILS"),
    );
  }
  const visual = async (data, at = "EDBB") =>
    (
      await approachTold(
        {},
        {
          before: (_, fpl) => {
            fpl.procedureDetails = {
              approachFacilityIcao: at && airport(at),
              approachIndex: -1,
            };
            fpl.getUserData = (key) => data[key];
          },
        },
      )
    ).approach;
  const told = (runway) => "va_0.0_0.0_________EDBB_" + runway + "_";
  const now = { runwayDesignation: "8L", isVtf: false };
  assert.equal(await visual({ visual_approach_data: now }), told("08L"));
  // An older framework's.
  assert.equal(await visual({ visual_approach: "26" }), told("26"));
  assert.equal(await visual({ visual_approach: "" }), "");
  // It stays in the flight plan as the pilot changes the destination.
  assert.equal(await visual({ visual_approach_data: now }, "EDCC"), "");
  assert.equal(await visual({ visual_approach_data: now }, ""), "");
});

test("too long a text of an approach is none, and one that fails to be read costs nothing else", async () => {
  const points = (n) =>
    Array.from({ length: n }, (_, i) => ({
      type: 18,
      fixIcao: fix("PT" + (100 + i)),
    }));
  assert.notEqual(
    (await approachTold({ missedLegs: points(30) })).approach,
    "",
  );
  assert.equal((await approachTold({ missedLegs: points(40) })).approach, "");
  const l = await approachTold({ finalLegs: null });
  assert.equal(l.approach, "");
  assert.equal(l.s.logged.error.length, 1);
  l.fms.set([[ENROUTE, [leg("BRAVO")]]]);
  assert.notEqual(l.text(), "");
});

test("a flight plan that can't be read tells nothing, logged once", () => {
  const l = loaded(ROUTE);
  l.fms.set([[ENROUTE, [leg("BRAVO")]]]);
  assert.notEqual(l.text(), "");
  l.fms.getPrimaryFlightPlan = () => {
    throw new Error("odd");
  };
  assert.equal(l.text(), "");
  assert.equal(l.text(), "");
  assert.equal(l.s.logged.error.length, 1);
  assert.match(
    l.s.logged.error[0],
    /flight plan not read for the pilot log: odd/,
  );
});
