// An update of MSFS may take away a part of what the scripts use of the
// avionics' and the EFB's frameworks. Without each in turn, the route
// reaches the avionics all the same, or SkyDemonConnect's log says why not:
// what the scripts log themselves only MSFS's developer mode shows.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { World } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

// What the route plugin uses of the frameworks, by the avionics it is
// removed in, and what the EFB app does: a part of one of the globals, as
// far as the simulated avionics and EFB have it.
const PARTS = [
  [
    "G1000",
    [
      "msfssdk",
      "msfssdk.registerPlugin",
      "msfssdk.AvionicsPlugin",
      "msfssdk.GameStateProvider",
      "msfssdk.FacilityType",
      "msfssdk.FacilityType.Airport",
      "msfssdk.FacilityType.USR",
      "msfssdk.FacilitySearchType",
      "msfssdk.FlightPlanRouteUtils",
      "msfssdk.FlightPlanRouteUtils.emptyRoute",
      "msfssdk.FlightPlanSegmentType",
      "msfssdk.FlightPlanSegmentType.Enroute",
      "msfssdk.LegType",
      "msfssdk.Wait",
      "msfssdk.UserFacilityUtils",
    ],
  ],
  ["G3000", ["garminsdk", "garminsdk.GarminPrimaryFlightPlanRouteLoader"]],
  ["G3X Touch", ["g3xtouch"]],
  [
    null,
    [
      "EFB_API",
      "EFB_API.use",
      "msfssdk",
      "msfssdk.DisplayComponent",
      "msfssdk.FSComponent",
      "msfssdk.FSComponent.buildComponent",
      "msfssdk.Subject",
      "msfssdk.FacilityLoader",
      "msfssdk.FacilityRepository",
      "msfssdk.GameStateProvider",
      "msfssdk.FacilitySearchType",
      "msfssdk.FacilityType",
      "msfssdk.FlightPlanRouteUtils",
      "msfssdk.FlightPlanRouteUtils.emptyRoute",
      "msfssdk.FlightPlanRouteUtils.emptyEnrouteLeg",
      "msfssdk.FlightPlanRouteManager",
      "msfssdk.FlightPlanRouteManager.getManager",
    ],
  ],
];

/** globals without the part at path, copied along it, or null without it. */
function without(globals, path) {
  const out = Object.assign({}, globals);
  const names = path.split(".");
  const last = names.pop();
  let at = out;
  for (const name of names) {
    if (!at[name]) {
      return null;
    }
    const copy = Object.create(Object.getPrototypeOf(at[name]));
    at[name] = Object.assign(copy, at[name]);
    at = at[name];
  }
  if (!last || !(last in at)) {
    return null;
  }
  at[last] = undefined;
  return out;
}

/**
 * Starts a flight at a route's start, in an aircraft with avionics, null
 * for none with a route plugin, without part in the script that brings the
 * route to the avionics there, the route plugin's or the EFB app's, ""
 * for none: what the avionics got of it, and the errors SkyDemonConnect
 * would log. The session's own checks are of scripts that run whole.
 */
async function started(avionics, part) {
  const world = new World({ avionics });
  world.monitor.check = () => {};
  const load = world.load.bind(world);
  let removed = part === "";
  world.load = (file, who, timers, globals) => {
    const cut = who === (avionics || "EFB") && without(globals, part);
    removed = removed || !!cut;
    load(file, who, timers, cut || globals);
  };
  const unhandled = () => {};
  const others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", unhandled);
  try {
    world.skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    try {
      await world.start();
      world.pilot.powerOn();
      await world.run(60);
      // The EFB makes the app's page.
      world.efb.open();
    } catch {
      // The simulated EFB or avionics don't go on without the script.
    }
    await world.run(30);
  } finally {
    process.removeListener("unhandledRejection", unhandled);
    others.forEach((l) => process.on("unhandledRejection", l));
    world.server.close();
  }
  assert.ok(removed, part + " is none of the simulation's");
  return {
    got: avionics
      ? world.avionics && world.avionics.flightPlan().join(" ")
      : world.efb && world.efb.sent.join(" | "),
    errors: world.server.errors,
  };
}

for (const [avionics, parts] of PARTS) {
  const whom = avionics ? "the " + avionics : "the EFB app";
  test(
    whom +
      " without a part of the framework gets the route, or the log says why not",
    async () => {
      const whole = await started(avionics, "");
      assert.match(whole.got, /EDAA.*EDBB/);
      assert.deepEqual(whole.errors, []);
      for (const part of parts) {
        const { got, errors } = await started(avionics, part);
        if (process.env.SIMTEST_TIMELINE) {
          process.stderr.write(part + ": " + got + " " + errors + "\n");
        }
        assert.ok(
          got === whole.got || errors.length > 0,
          "without " +
            part +
            ", " +
            whom +
            " got " +
            got +
            ", and none said so",
        );
        assert.equal(new Set(errors).size, errors.length, part + ": " + errors);
        // Without its page alone, the EFB app still started.
        if (part.startsWith("msfssdk.FSComponent")) {
          assert.match(errors.join("\n"), /^EFB: page not made: .*$/);
        }
      }
    },
  );
}
