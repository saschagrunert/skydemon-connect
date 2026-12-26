// Random walks on the ground between a landing and the next takeoff:
// stands with the engine running or stopped, creeps and taxiing, in an
// order and of lengths drawn by a seed. They ask nothing but what holds
// in every flight, see monitor.js: above all that the EFB app and the
// route plugin agree on whether the route counts for the flight flown
// next.
//
// Every run flies the walks of SEEDS, see there for why those.
// SIMTEST_WALKS flies that many others instead, from the seed
// SIMTEST_SEED on, 1 unless given, and SIMTEST_SEED alone the walk of
// that seed. A walk that fails says its seed. Fly a few hundred by hand
// after a change to the flights' logic, with this file alone, which
// takes about a minute for three hundred of them:
//
//   SIMTEST_WALKS=300 node --test internal/plugin/simtest/walks.test.js
//
// make test-js with a node before 24 ends a test file that still runs
// after three minutes, see its JS_TEST_TIMEOUT, in milliseconds: with it,
// that many walks and flights need more, e.g.
// SIMTEST_WALKS=300 make test-js JS_TEST_TIMEOUT=600000.
//
// What the walks leave out, as the two scripts still look at the
// aircraft each by its own timer, once a second, not at the same moment:
// a creep shorter than a second and a half, which one of them may miss,
// and a stand within ten seconds of the two minutes that make a takeoff
// after it a new flight, or within five of the five seconds that put the
// aircraft on blocks, which one of them may time a second longer than
// the other.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { seeded } = require("./sim.js");

// The seeds of the walks every run flies, few, so that the tests stay
// fast. The walks are there for one rule above all: a takeoff after two
// minutes or more on blocks with the engine running starts a new flight,
// which each script tells by its own looks at the aircraft. So they are
// chosen, of the first five hundred, for the two sides of it:
//
//  - 5 and 9 take off after such a stand: a new flight for both, see
//    LONG. One walk in four does.
//  - 57, 143, 304 and 405 stand as long in all, but with a short creep
//    in between, see SPLIT: no new flight for either. They are the four
//    that fail with the scripts from before the route plugin looked at
//    the aircraft each second, the commit before "Fix four flight-logic
//    bugs found by a flight simulation": its look with each request,
//    every three seconds, missed the creep.
//
// A change to walk gives every seed another walk. Choose again then: fly
// five hundred as above, in about two minutes, which tell each walk's
// side below its name, and take a few of each, of SPLIT those that fail
// with SIMTEST_PACKAGE naming the package of a checkout of that commit.
// The last test fails while the walks of SEEDS no longer reach both
// sides.
const SEEDS = [5, 9, 57, 143, 304, 405];

const WALKS = Number(process.env.SIMTEST_WALKS) || 0;
const SEED = Number(process.env.SIMTEST_SEED) || 0;

// How long a stand on blocks with the engine running makes the takeoff
// after it a new flight, in seconds, as the scripts' TURNAROUND_S, and
// how long a creep at most a look with each request could miss, as the
// seconds between two of them.
const LONG_S = 120;
const MISSED_S = 3;

// The two sides of the rule, as a walk tells which it reaches.
const LONG = "takes off after a long stand, a new flight for both";
const SPLIT = "stands as long in all, split by a short creep";

// What both scripts log as a takeoff after a long stand starts a new
// flight.
const NEW_FLIGHT =
  "taken off after a stand on blocks with the engine running, a new flight";

// The lengths a step may have, in seconds: see above for those left out.
// A stand is all of the time between two rolls.
const STAND_S = [10, 20, 45, 90, 105, 135, 150, 240];
const STOPPED_S = [15, 30, 90];
const CREEP_S = [1.5, 2, 4, 8];
const TAXI_S = [10, 30];

/**
 * The steps of a walk drawn of random, each { text, kind, seconds, go },
 * go(pilot) what the pilot does: two to five stands, a creep or a taxi
 * between each two. In one stand of four the pilot stops the engine for
 * a while and starts it again.
 */
function walk(random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const step = (kind, seconds, text, go) => ({ kind, seconds, text, go });
  const stand = () => {
    const s = pick(STAND_S);
    return step("stand", s, "stands " + s + " s", (pilot) => pilot.stand(s));
  };
  const stopped = () => {
    const s = pick(STOPPED_S);
    return step(
      "stopped",
      s,
      "stops the engine for " + s + " s",
      async (pilot) => {
        pilot.brake(true);
        await pilot.shutDown(s);
        pilot.startEngine();
        await pilot.stand(20);
      },
    );
  };
  const creep = () => {
    const s = pick(CREEP_S);
    return step("creep", s, "creeps " + s + " s", (pilot) => pilot.creep(s));
  };
  const taxi = () => {
    const s = pick(TAXI_S);
    return step("taxi", s, "taxies " + s + " s", (pilot) => pilot.taxi(s));
  };
  const steps = [];
  for (let n = 2 + Math.floor(random() * 4); n > 0; n--) {
    if (steps.length > 0) {
      steps.push(pick([creep, creep, taxi])());
    }
    steps.push(random() < 0.25 ? stopped() : stand());
  }
  return steps;
}

/**
 * Whether steps, of a walk, stand for LONG_S or more in all with the
 * engine running, in stands each shorter than that, with only creeps
 * shorter than MISSED_S between them: see SPLIT. Not those of a walk
 * that stops the engine, whose start again begins a new flight anyway,
 * or that stands as long at a time besides.
 */
function splitStand(steps) {
  const long = (s) => s.kind === "stand" && s.seconds >= LONG_S;
  if (steps.some((s) => s.kind === "stopped" || long(s))) {
    return false;
  }
  let together = 0;
  for (const s of steps) {
    const joins =
      s.kind === "stand" || (s.kind === "creep" && s.seconds < MISSED_S);
    together = joins ? together + s.seconds : 0;
    if (together >= LONG_S && s.kind === "stand") {
      return true;
    }
  }
  return false;
}

// The seeds flown, and which sides of the rule the walk of each reached.
const seeds =
  WALKS || SEED
    ? Array.from({ length: WALKS || 1 }, (_, n) => (SEED || 1) + n)
    : SEEDS;
const reached = new Map();

for (const seed of seeds) {
  const random = seeded(seed);
  // The scripts load at any moment of the two seconds before the flight
  // starts, so that their looks at the aircraft fall anywhere in a
  // second.
  const options = {
    avionics: "G1000",
    seed,
    efbAfter: Math.floor(random() * 19) / 10,
    pluginAfter: Math.floor(random() * 19) / 10,
  };
  const steps = walk(random);
  test("walk " + seed + ": " + steps.map((s) => s.text).join(", "), (t) =>
    session(options, async ({ pilot, skyDemon, avionics: g1000, efb }) => {
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      await pilot.depart(EDBB);
      await pilot.flyTo(EDBB);
      await pilot.land();
      await pilot.taxi(40);
      for (const s of steps) {
        await s.go(pilot);
      }
      await pilot.depart(EDAA);
      await pilot.arrive(EDAA);
      await pilot.shutDown();

      const sides = [];
      if (efb.log.count(NEW_FLIGHT) > 0 && g1000.log.count(NEW_FLIGHT) > 0) {
        sides.push(LONG);
      }
      if (splitStand(steps)) {
        sides.push(SPLIT);
      }
      reached.set(seed, sides);
      for (const side of sides) {
        t.diagnostic(side);
      }
    }),
  );
}

test(
  "the walks of every run reach both sides of the rule they are there for",
  { skip: seeds !== SEEDS && "other walks than those of every run were flown" },
  (t) => {
    if (reached.size < SEEDS.length) {
      t.skip("not all of them were flown");
      return;
    }
    for (const side of [LONG, SPLIT]) {
      assert.ok(
        SEEDS.some((seed) => reached.get(seed).includes(side)),
        "none of the walks " + SEEDS.join(", ") + " " + side + ": see SEEDS",
      );
    }
  },
);
