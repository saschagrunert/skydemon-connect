// What the pilot or ATC put into the radios after a cockpit set-up, a
// frequency tapped on the EFB app's page and a code on the transponder:
// no set again puts another over it, whichever way it comes, another
// route from the same start, a route after the airport's own set-up, or a
// tap. A set-up anew with a tap has its own frequencies, but not a code.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

const CODE = "TRANSPONDER CODE:1";
const COM1 = "COM ACTIVE FREQUENCY:1";
const STBY = "COM STANDBY FREQUENCY:1";
const ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR";
const COURSE = "AUTOPILOT HEADING LOCK DIR:1";

const tune = (page, of) => {
  if (!page.said("log").includes("ATIS 123.130")) {
    page.tapIn("log", "data-point", "0");
  }
  page.tapIn("log", "data-tune", of);
};

/** Stands for sec seconds, in each of which the aircraft holds want. */
async function holds(pilot, cockpit, sec, want) {
  for (let s = 0; s < sec; s++) {
    await pilot.stand(1);
    for (const [name, value] of Object.entries(want)) {
      assert.equal(cockpit.read(name), value, name + " after " + s + " s");
    }
  }
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";
  const load = (pilot) => (avionics ? pilot.tapLoad() : pilot.tapSend());

  test(
    whose +
      ", another route from the same start sets again what it changed, not the code nor the frequency tapped",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.equal(cockpit.read(CODE), 7000);
        pilot.set({ [CODE]: 4512 });
        tune(page, "com 123.130");
        await pilot.stand(3);
        const own = { [CODE]: 4512, [STBY]: 123.13, [COM1]: 121.9 };
        skyDemon.save(route(EDAA, EDCC, { levelFt: 5000 }));
        await holds(pilot, cockpit, 90, own);
        assert.equal(cockpit.read(COURSE), 348);
        assert.match(page.said("setupHead"), /Cockpit set again/);
        // Also one for IFR, whose code ATC assigns, and back.
        skyDemon.save(route(EDAA, EDBB, { levelFt: 6000, vfr: false }));
        await holds(pilot, cockpit, 90, own);
        assert.equal(cockpit.read(COURSE), 78);
        skyDemon.save(route(EDAA, EDCC));
        await holds(pilot, cockpit, 90, own);
      }),
  );

  test(
    whose +
      ", a frequency tapped that is the set-up's own is the pilot's as the sim's airport data changes",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.equal(cockpit.read(STBY), 118.3);
        tune(page, "com 118.300");
        await pilot.stand(3);
        const tower = EDAA.facility.frequencies.find((f) => f.type === 6);
        const was = tower.freqMHz;
        try {
          tower.freqMHz = 119.7;
          skyDemon.save(route(EDAA, EDCC));
          await holds(pilot, cockpit, 60, { [STBY]: 118.3 });
        } finally {
          tower.freqMHz = was;
        }
      }),
  );

  test(
    whose +
      ", Set up the cockpit now after the set-up has its own frequencies, but leaves the code",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.set({ [CODE]: 1200, [ALTITUDE]: 500 });
        tune(page, "com 123.130");
        await pilot.stand(3);
        pilot.tapSetUp();
        await pilot.stand(20);
        assert.equal(cockpit.read(STBY), 118.3);
        assert.equal(cockpit.read(CODE), 1200);
        assert.match(
          page.said("setupNot"),
          /transponder \(it is set only once, before the first takeoff\)/,
        );
        // One tapped since stays through its reads again.
        tune(page, "com 123.130");
        await pilot.stand(3);
        await holds(pilot, cockpit, 90, { [STBY]: 123.13, [CODE]: 1200 });
      }),
  );

  test(
    whose +
      ", a frequency tapped before Set up the cockpit now and put back by the radio is set over, also with another tapped since",
    async () => {
      for (const another of [false, true]) {
        await session(
          { avionics },
          async ({ pilot, skyDemon, cockpit, efb }) => {
            const page = efb.open();
            skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
            await pilot.prepare();
            tune(page, "com 123.130");
            await pilot.stand(3);
            pilot.set({ [COM1]: 123.13, [STBY]: 121.9 });
            await holds(pilot, cockpit, 60, { [COM1]: 123.13 });
            pilot.tapSetUp();
            await pilot.stand(8);
            assert.equal(cockpit.read(COM1), 121.9);
            // As a GTN that still starts does.
            pilot.set({ [COM1]: 123.13 });
            if (another) {
              page.tapIn("log", "data-point", "2");
              page.tapIn("log", "data-tune", "com 122.500");
            }
            await pilot.stand(90);
            assert.equal(cockpit.read(COM1), 121.9);
            assert.equal(cockpit.read(STBY), another ? 122.5 : 118.3);
          },
        );
      }
    },
  );

  test(
    whose +
      ", a route from elsewhere loaded and the cockpit set up with a tap at once: the airport's set-up leaves the code, and what is tapped after stays",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
        await pilot.prepare();
        assert.equal(cockpit.read(CODE), 2200);
        pilot.tapSetUp();
        load(pilot);
        await pilot.stand(20);
        assert.equal(cockpit.read(CODE), 2200);
        assert.equal(cockpit.read(STBY), 118.3);
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        assert.match(page.said("setupNot"), /NAV, ADF and transponder/);
        page.tapIn("log", "data-point", "0");
        page.tapIn("log", "data-tune", "com 122.500");
        pilot.set({ [CODE]: 4512 });
        await pilot.stand(3);
        await holds(pilot, cockpit, 90, { [STBY]: 122.5, [CODE]: 4512 });
      }),
  );

  for (const [code, want] of [
    [2200, 7000],
    [4512, 4512],
  ]) {
    test(
      whose +
        ", a route after the airport's own set-up leaves what was tapped since, and sets the code over " +
        code +
        (want === code ? " not at all" : ""),
      () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
          await pilot.prepare();
          load(pilot);
          await pilot.stand(10);
          page.tapIn("log", "data-point", "0");
          page.tapIn("log", "data-tune", "com 122.500");
          await pilot.stand(3);
          pilot.set({ [CODE]: code });
          skyDemon.save(route(EDAA, EDBB));
          await pilot.stand(40);
          assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ/);
          assert.equal(cockpit.read(COURSE), 78);
          await holds(pilot, cockpit, 60, { [STBY]: 122.5, [CODE]: want });
        }),
    );
  }

  test(
    whose +
      ", a route from elsewhere chosen after the landing: the airport's set-up leaves ATC's code",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        const performance = {
          trueAirspeed: true,
          entries: [{ levelFt: 0, kt: 110, burn: 26 }],
        };
        skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        pilot.set({ [CODE]: 7000 });
        skyDemon.save(route(EDCC, EDAA), { ago: 1800 });
        await pilot.stand(5);
        load(pilot);
        await pilot.stand(5);
        const landed = page.said("landedCard");
        assert.match(landed, /^Landed at EDBB .* \| planned 0:07/);
        pilot.set({ [CODE]: 1200 });
        await pilot.shutDown();
        await pilot.stand(60);
        assert.match(page.said("setupValues"), /COM1 \| 122\.500/);
        assert.equal(cockpit.read(CODE), 1200);
        assert.ok(page.said("landedCard").startsWith(landed.split(" | T")[0]));
        assert.match(page.said("landedCard"), /Fuel used/);
      }),
  );
}
