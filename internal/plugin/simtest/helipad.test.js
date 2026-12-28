// A stand nearer to a helipad than to its airport's own position, as on
// the ramps of big airports with a hospital beside them: without a route
// the cockpit is set up for the airport, and the pilot log names it. But
// not for the airport next to an airstrip whose code may not be matched.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, airport } = require("./places.js");
const { along } = require("./sim.js");

const PAD = [];
const STRIP = [{}];

/**
 * Runs flight with EDAA's position, with a runway, nm east of its stand,
 * and others west of it, each [code, NM, runways].
 */
async function among(nm, others, flight) {
  const facility = EDAA.facility;
  const was = { ...facility };
  Object.assign(facility, along(EDAA, 90, nm), { runways: STRIP });
  for (const [code, west, runways] of others) {
    const at = along(EDAA, 270, west);
    const other = airport(code, "Other", at.lat, at.lon, []);
    AIRPORTS.push(other);
    other.facility.runways = runways;
  }
  try {
    await flight();
  } finally {
    AIRPORTS.length -= others.length;
    Object.assign(facility, was);
  }
}

for (const avionics of ["G1000", null]) {
  const name = avionics ? "with a G1000, " : "without a route plugin, ";
  for (const [what, others] of [
    ["a code no airport has", [["US-0188", 0.4, PAD]]],
    ["a code as an airport's", [["04PA", 0.2, PAD]]],
  ]) {
    test(
      name +
        "a helipad of " +
        what +
        " nearer than the airport's position: the airport sets up and names the flight",
      () =>
        among(0.65, others, () =>
          session({ avionics }, async ({ pilot, cockpit, efb }) => {
            const page = efb.open();
            await pilot.prepare();
            assert.match(page.tells("setupHead"), /[Cc]ockpit set /);
            assert.match(efb.setupLines().join("\n"), /For EDAA, without/);
            assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
            assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 118.3);
            assert.equal(cockpit.read("COM ACTIVE FREQUENCY:2"), 123.13);
            assert.equal(page.said("log"), "EDAA (no route)");
          }),
        ),
    );
  }

  test(
    name + "on an airstrip of a code no airport has: not the airport near it",
    () =>
      among(2.2, [["DE-0478", 0, STRIP]], () =>
        session({ avionics }, async ({ pilot, cockpit, efb }) => {
          const page = efb.open();
          await pilot.prepare();
          assert.match(page.said("setupHead"), /not set up: no airport where/);
          assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 118);
          assert.equal(page.said("log"), "no airport (no route)");
        }),
      ),
  );

  test(name + "on a helipad with such an airstrip near it: the helipad", () =>
    among(
      6,
      [
        ["04PA", 0, PAD],
        ["DE-0478", 2, STRIP],
      ],
      () =>
        session({ avionics }, async ({ pilot, efb }) => {
          const page = efb.open();
          await pilot.prepare();
          assert.match(efb.setupLines().join("\n"), /For 04PA, without/);
          assert.equal(page.said("log"), "04PA (no route)");
        }),
    ),
  );
}
