// Random whole flights: two legs with what a pilot may do on the stand
// and in the air, routes saved, the avionics' question answered, Send to
// avionics tapped, the sim's clock set, SkyDemonConnect quit and started
// again, touch and goes, turnarounds with the engine stopped or running,
// the aircraft moved and the flight restarted by MSFS, in an order drawn
// by a seed: with a G1000, with a G3000, whose pilot may also switch the
// avionics off before the engine at the stand or after it, and without a
// route plugin. They ask what holds in every flight, see monitor.js, and
// that a pilot who parked where the newest route starts has it, see
// offered.
//
// Every run flies the flights of SEEDS, see there for why those. By hand,
// SIMTEST_WALKS and SIMTEST_SEED fly others, as in walks.test.js: a
// flight that fails says its seed and its steps. Three hundred of each
// kind take several minutes, so fly them with this file alone:
//
//   SIMTEST_WALKS=300 node --test internal/plugin/simtest/flights.test.js
//
// What the flights leave out: a route saved in the first seconds of a
// flight, before the EFB app noticed that it started, which the two
// scripts may take differently, one as saved before it and one since: with
// a first stand of 2 s instead of 10, the flight of seed 4 with a G1000
// fails on it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, route } = require("./places.js");
const { seeded, along, distanceNm } = require("./sim.js");

// What the flights of every run reach, see SEEDS, in each kind of
// aircraft, or in the one that has it.
const SIDES = {
  "a route saved before the flight": ["G1000", "G3000", null],
  "a route saved at the stand": ["G1000", "G3000", null],
  "a route saved in the air": ["G1000", "G3000", null],
  "LOAD answered": ["G1000", "G3000"],
  "KEEP answered": ["G1000", "G3000"],
  "CLR answered": ["G1000", "G3000"],
  "Send to avionics tapped": [null],
  "SkyDemonConnect restarted": ["G1000", "G3000", null],
  "the clock set": ["G1000", "G3000", null],
  "a touch and go": ["G1000", "G3000", null],
  "a long stand with the engine running": ["G1000", "G3000", null],
  "parked where the newest route starts": ["G1000", "G3000", null],
  "moved by MSFS": ["G1000", "G3000", null],
  "restarted by MSFS": ["G1000", "G3000", null],
  "the avionics off before the engine": ["G3000"],
  "the avionics off after the engine": ["G3000"],
};

// The seeds of the flights every run flies, few, so that the tests stay
// fast. They were chosen, of the first three hundred, so that each side
// of SIDES is reached three times or more in each kind of aircraft, and
// four of them as only a few notice: 6 and 23 where the two scripts differ
// in how long a stand with the engine running makes the next takeoff a new
// flight, 32 and 87 where the next route, saved before the G3000 is
// switched off ahead of the engine, is lost with its flight plan. The last
// test fails while they no longer reach all of it: a change to flight
// gives every seed another flight. Choose again then: fly three hundred,
// which tell what each reached.
const SEEDS = [1, 2, 3, 4, 6, 9, 23, 32, 45, 87, 118, 249];

const WALKS = Number(process.env.SIMTEST_WALKS) || 0;
const SEED = Number(process.env.SIMTEST_SEED) || 0;

const HOUR_S = 3600;

// The errors a script may log in any of these flights: that
// SkyDemonConnect doesn't answer, that the pilot taxies out with other
// loads than planned, and that a route saved ends where the aircraft is
// parked.
const MAY_LOG = [
  "SkyDemonConnect isn't answering",
  /^Before takeoff: the aircraft holds /,
  /^ED\w\w-ED\w\w ends here\. /,
];

// And once MSFS restarted the flight, whose cockpit is cold and dark
// again: a set-up of the moment before it read again.
const MAY_LOG_RESTARTED = [
  /^cockpit set-up: .* went back to .* after it was set/,
  /^Cockpit set: .*; not taken: /,
];

/** Has each script's log take errors, what it may log as errors from now on. */
function mayLog(world, errors) {
  for (const log of world.logs.values()) {
    for (const what of errors) {
      log.mayError(what);
    }
  }
}

/** The airport nearest to the aircraft. */
function nearest({ sim }) {
  const nm = (a) => distanceNm(a, sim.position());
  return AIRPORTS.reduce((a, b) => (nm(b) < nm(a) ? b : a));
}

/**
 * Fails unless the pilot, parked for a minute with the engine stopped,
 * has the newest route if it starts here: it is in the avionics, or they
 * ask about it, or the EFB app's page has Send to avionics. Not where the
 * aircraft took off here since the engine started, by flownFrom, the
 * codes of the airports it did: that route is taken for the one just
 * flown. Returns whether it starts here.
 */
function offered({ server, sim, avionics, efb }, flownFrom) {
  const newest = server.route;
  const code = (p) => AIRPORTS.find((a) => distanceNm(a, p) < 0.1).code;
  if (
    !newest ||
    distanceNm(newest.points[0], sim.position()) > 5 ||
    flownFrom.has(code(newest.points[0]))
  ) {
    return false;
  }
  const plan = avionics
    ? avionics.flightPlan()
    : (efb.sent[efb.sent.length - 1] || "").split(" ");
  const held =
    plan[0] === code(newest.points[0]) &&
    plan[plan.length - 1] === code(newest.points[2]);
  const asks = avionics ? avionics.question() !== "" : efb.canSend();
  assert.ok(
    held || asks,
    "parked where " + newest.name + " starts, the pilot doesn't have it",
  );
  return true;
}

/**
 * The steps of a flight with avionics drawn of random, each { text, go }, go(world,
 * reach) what is done, reach(side) told of what of SIDES it reached.
 */
function flight(random, avionics) {
  // Drawn for the G3000 alone, so that a seed's other flights stay as
  // they were.
  const power = avionics === "G3000";
  const pick = (list) => list[Math.floor(random() * list.length)];
  const steps = [];
  const step = (text, go) => steps.push({ text, go });
  // Where the aircraft took off since its engine started, see offered.
  const flownFrom = new Set();

  // A route saved, side, ago seconds ago, mostly from where the aircraft
  // is, or, in the air, on from to, where it flies.
  const save = (side, ago, to) => {
    const start =
      random() < 0.3 ? pick(AIRPORTS) : to && random() < 0.6 ? to : null;
    const end = pick(AIRPORTS);
    const levelFt = pick([2500, 3000]);
    const loads = pick([[], [{ name: "Fuel", fuel: true, amount: 100 }]]);
    step(
      "saves " +
        (start ? start.code : "here") +
        "-" +
        end.code +
        " at " +
        levelFt +
        " ft" +
        (loads.length > 0 ? " with 100 L" : "") +
        (ago ? ", an hour ago" : ""),
      async (world, reach) => {
        const more = { levelFt, loads };
        world.skyDemon.save(route(start || nearest(world), end, more), { ago });
        reach(side);
        await world.run(5);
      },
    );
  };
  const outage = () => {
    const s = pick([0, 2, 10, 60]);
    step("quits SkyDemonConnect for " + s + " s", async (world, reach) => {
      world.skyDemonConnect.quit();
      await world.run(s);
      world.skyDemonConnect.start();
      reach("SkyDemonConnect restarted");
      await world.run(5);
    });
  };
  const setClock = () => {
    const h = pick([-1, 1, 5]);
    step("sets the clock by " + h + " h", async (world, reach) => {
      world.msfs.setClock(h * HOUR_S);
      reach("the clock set");
      await world.run(5);
    });
  };
  const answer = () => {
    const choice = pick(["LOAD", "KEEP", "CLR"]);
    step("answers " + choice, async (world, reach) => {
      const { pilot, avionics, efb } = world;
      if (avionics && avionics.question() !== "") {
        pilot.answer(choice);
        reach(choice + " answered");
      } else if (choice === "LOAD" && efb.canSend()) {
        pilot.tapSend();
        reach("Send to avionics tapped");
      }
      await world.run(10);
    });
  };
  // Up to most of what may happen at any time, or a route saved, see
  // save, and an answer to what is asked then.
  const happens = (most, side, to) => {
    for (let n = Math.floor(random() * (most + 1)); n > 0; n--) {
      pick([() => save(side, 0, to), outage, setClock])();
    }
    answer();
  };

  step("sits for 10 s", ({ pilot }) => pilot.stand(10));
  if (random() < 0.8) {
    save("a route saved before the flight", pick([0, HOUR_S]));
  }
  step("gets ready", ({ pilot }) => pilot.prepare());
  for (let leg = 0; leg < 2; leg++) {
    if (random() < 0.15) {
      const to = pick(AIRPORTS);
      step("is moved to " + to.code, async ({ msfs, pilot }, reach) => {
        msfs.move(to);
        reach("moved by MSFS");
        await pilot.stand(30);
      });
    }
    if (random() < 0.15) {
      step("restarts the flight", async (world, reach) => {
        mayLog(world, MAY_LOG_RESTARTED);
        world.msfs.restartFlight();
        reach("restarted by MSFS");
        await world.pilot.prepare();
      });
    }
    happens(1, "a route saved at the stand");
    const to = pick(AIRPORTS);
    step("flies towards " + to.code, async (world) => {
      const from = nearest(world);
      flownFrom.add(from.code);
      await world.pilot.depart(to === from ? along(from, 90, 5) : to);
      await world.pilot.flyTo(along(from, 45, 4));
    });
    happens(2, "a route saved in the air", to);
    if (random() < 0.25) {
      step("touches and goes", async ({ pilot }, reach) => {
        await pilot.flyTo(to);
        await pilot.touchAndGo();
        reach("a touch and go");
        await pilot.flyTo(along(to, 45, 3));
      });
    }
    step("lands at " + to.code, ({ pilot }) => pilot.arrive(to));
    if (power && random() < 0.5) {
      save("a route saved at the stand", 0);
    }
    if (random() < 0.3) {
      const s = pick([10, 60, 150]);
      step("stands for " + s + " s", async ({ pilot }, reach) => {
        await pilot.stand(s);
        if (s >= 120) {
          reach("a long stand with the engine running");
        }
      });
    } else {
      const s = pick([15, 60, 200]);
      const off = power
        ? pick(["", "the avionics off before", "the avionics off after"])
        : "";
      const text = "shuts down for " + s + " s" + (off ? ", " + off : "");
      step(text, async (world, reach) => {
        const { pilot } = world;
        if (off) {
          if (off.endsWith("before")) {
            pilot.powerOff();
            await world.run(5);
            pilot.stopEngine();
          } else {
            pilot.stopEngine();
            await world.run(5);
          }
          // Stopping the engine alone leaves the battery on.
          pilot.powerOff();
          await pilot.stand(s);
          pilot.powerOn();
          await pilot.stand(30);
          reach(off + " the engine");
        } else {
          await pilot.shutDown(s);
        }
        if (s >= 60 && offered(world, flownFrom)) {
          reach("parked where the newest route starts");
        }
        flownFrom.clear();
      });
    }
  }
  return steps;
}

// The seeds flown, and what the flight of each reached, by the avionics.
const seeds =
  WALKS || SEED
    ? Array.from({ length: WALKS || 1 }, (_, n) => (SEED || 1) + n)
    : SEEDS;
const reached = new Map([
  ["G1000", new Map()],
  ["G3000", new Map()],
  [null, new Map()],
]);

for (const avionics of reached.keys()) {
  for (const seed of seeds) {
    const random = seeded(seed);
    const options = {
      avionics,
      seed,
      // At any moment before the flight starts, see walks.test.js.
      efbAfter: Math.floor(random() * 19) / 10,
      pluginAfter: Math.floor(random() * 19) / 10,
    };
    const steps = flight(random, avionics);
    const name =
      "flight " + seed + (avionics ? " with a " + avionics : ", no plugin");
    test(name, async (t) => {
      const sides = new Set();
      try {
        await session(options, async (world) => {
          mayLog(world, MAY_LOG);
          for (const s of steps) {
            await s.go(world, (side) => sides.add(side));
          }
        });
      } catch (e) {
        e.message =
          "the pilot " + steps.map((s) => s.text).join(", ") + ": " + e.message;
        throw e;
      }
      reached.get(avionics).set(seed, sides);
      t.diagnostic([...sides].join("; "));
    });
  }
}

test(
  "the flights of every run reach all they are there for",
  { skip: seeds !== SEEDS && "other flights than those of every run" },
  (t) => {
    for (const [avionics, flights] of reached) {
      if (flights.size < SEEDS.length) {
        t.skip("not all of them were flown");
        return;
      }
      for (const [side, kinds] of Object.entries(SIDES)) {
        assert.ok(
          !kinds.includes(avionics) ||
            [...flights.values()].some((sides) => sides.has(side)),
          side + ", " + (avionics || "no plugin") + ": see SEEDS",
        );
      }
    }
  },
);
