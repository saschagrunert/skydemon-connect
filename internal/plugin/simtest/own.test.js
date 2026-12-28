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
const STBY2 = "COM STANDBY FREQUENCY:2";
const QNH = "KOHLSMAN SETTING MB:1";
const ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR";
const COURSE = "AUTOPILOT HEADING LOCK DIR:1";

/** Taps of, a frequency of the route's point, its row opened first. */
const tune = (page, of, point = "0") => {
  if (!page.said("log").includes(of.split(" ")[1])) {
    page.tapIn("log", "data-point", point);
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
        tune(page, "atis 123.130");
        tune(page, "com 122.500", "2");
        await pilot.stand(3);
        const own = {
          [CODE]: 4512,
          [STBY]: 122.5,
          [STBY2]: 123.13,
          [COM1]: 121.9,
        };
        skyDemon.save(route(EDAA, EDCC, { levelFt: 5000 }));
        await holds(pilot, cockpit, 90, own);
        assert.equal(cockpit.read(COURSE), 348);
        assert.match(page.tells("setupHead"), /[Cc]ockpit set again/);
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
        tune(page, "atis 123.130");
        tune(page, "com 122.500", "2");
        await pilot.stand(3);
        assert.equal(cockpit.read(STBY), 122.5);
        assert.equal(cockpit.read(STBY2), 123.13);
        pilot.tapSetUp();
        await pilot.stand(20);
        assert.equal(cockpit.read(STBY), 118.3);
        assert.equal(cockpit.read(STBY2), 121.5);
        assert.equal(cockpit.read(CODE), 1200);
        assert.match(
          page.said("setupNot"),
          /transponder \(it is set only once, before the first takeoff\)/,
        );
        // Those tapped since stay through its reads again.
        tune(page, "com 122.500", "2");
        tune(page, "atis 123.130");
        await pilot.stand(3);
        await holds(pilot, cockpit, 90, {
          [STBY]: 122.5,
          [STBY2]: 123.13,
          [CODE]: 1200,
        });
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
            tune(page, "com 122.500", "2");
            await pilot.stand(3);
            pilot.set({ [COM1]: 122.5, [STBY]: 121.9 });
            await holds(pilot, cockpit, 60, { [COM1]: 122.5 });
            pilot.tapSetUp();
            await pilot.stand(8);
            assert.equal(cockpit.read(COM1), 121.9);
            // As a GTN that still starts does.
            pilot.set({ [COM1]: 122.5 });
            if (another) {
              tune(page, "com 121.900");
            }
            await pilot.stand(90);
            assert.equal(cockpit.read(COM1), 121.9);
            assert.equal(cockpit.read(STBY), another ? 121.9 : 118.3);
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
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
        assert.match(page.said("setupLines"), /NAV, ADF and transponder/);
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
          assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ/);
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
        const landed = page.said("landed");
        assert.match(
          landed,
          /^Landed at EDBB .* Flight time \| 0:\d\d \| 0:07 \|/,
        );
        pilot.set({ [CODE]: 1200 });
        await pilot.shutDown();
        await pilot.stand(60);
        assert.match(page.said("setupValues"), /COM1 \| 122\.500/);
        assert.equal(cockpit.read(CODE), 1200);
        assert.ok(
          page.said("landed").startsWith(landed.split(" | Engine start")[0]),
        );
        assert.match(page.said("landed"), /Fuel used/);
      }),
  );
}

// The radios' own, all of them, put back once the airport alone is set up,
// as a GTN does that boots slowly: its read again, due then, gives up for
// the route's set-up, which sets them all the same.
for (const avionics of ["G1000", "G3000", null]) {
  const whose = avionics ? "with a " + avionics : "without a route plugin";
  const RADIOS = [
    COM1,
    STBY,
    "COM ACTIVE FREQUENCY:2",
    "COM STANDBY FREQUENCY:2",
  ];
  const SET = [121.9, 118.3, 123.13, 121.5];
  const radios = (cockpit) => RADIOS.map((name) => cockpit.read(name));

  /** Has the airport alone set up, and returns what the radios held. */
  async function airportAlone(pilot, cockpit) {
    await pilot.stand(30);
    const own = Object.fromEntries(RADIOS.map((n) => [n, cockpit.read(n)]));
    pilot.powerOn();
    // Set up 5 s on, read back 2 s later.
    await pilot.stand(11);
    assert.equal(cockpit.read(COM1), SET[0]);
    return own;
  }

  test(
    whose +
      ", a route saved right after the radios put their own over the airport's set-up: they hold the route's, not said to be the pilot's",
    async () => {
      for (const back of [0, 3]) {
        for (const save of [1, 4]) {
          await session(
            { avionics },
            async ({ pilot, skyDemon, cockpit, efb }) => {
              const own = await airportAlone(pilot, cockpit);
              await pilot.stand(back);
              pilot.set(own);
              await pilot.stand(save);
              skyDemon.save(route(EDAA, EDBB));
              await pilot.stand(20);
              assert.equal(cockpit.read(COURSE), 78);
              assert.deepEqual(radios(cockpit), SET, back + " s, " + save);
              assert.doesNotMatch(efb.setupLines().join("\n"), / stays, /);
            },
          );
        }
      }
    },
  );

  test(
    whose +
      ", a route saved before the airport's first read again sets over all that changed since: frequencies a GTN stored, also with the route's own on the other side, and the altimeter",
    async () => {
      for (const stored of [
        [119.5, 124.2, 130.1, 131.2],
        [SET[1], 124.2, SET[3], 131.2],
      ]) {
        for (const [back, save] of [
          [0, 4],
          [3, 1],
        ]) {
          await session(
            { avionics },
            async ({ pilot, skyDemon, cockpit, efb }) => {
              pilot.set({ "SEA LEVEL PRESSURE": 998 });
              await airportAlone(pilot, cockpit);
              assert.equal(cockpit.read(QNH), 998);
              await pilot.stand(back);
              pilot.set({ [QNH]: 1013 });
              RADIOS.forEach((name, i) => pilot.set({ [name]: stored[i] }));
              await pilot.stand(save);
              skyDemon.save(route(EDAA, EDBB));
              await pilot.stand(20);
              assert.equal(cockpit.read(COURSE), 78);
              assert.deepEqual(radios(cockpit), SET, back + " s, " + save);
              assert.equal(cockpit.read(QNH), 998);
              assert.doesNotMatch(efb.setupLines().join("\n"), / stays, /);
            },
          );
        }
      }
    },
  );

  test(
    whose +
      ", after the airport's first read again, a route sets over a stored frequency put back once more, not over what the pilot sets",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit }) => {
        pilot.set({ "SEA LEVEL PRESSURE": 998 });
        await airportAlone(pilot, cockpit);
        pilot.set({ [COM1]: 119.5 });
        await pilot.stand(20);
        assert.equal(cockpit.read(COM1), SET[0]);
        const own = { [STBY]: 124.2, [QNH]: 1013 };
        pilot.set(Object.assign({ [COM1]: 119.5 }, own));
        await pilot.stand(1);
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(20);
        await holds(
          pilot,
          cockpit,
          70,
          Object.assign({ [COM1]: SET[0], [COURSE]: 78 }, own),
        );
      }),
  );

  test(
    whose +
      ", a frequency from before the airport's set-up tuned again after its last read again stays as the route is saved",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const own = await airportAlone(pilot, cockpit);
        await pilot.stand(90);
        pilot.set({ [COM1]: own[COM1] });
        await pilot.stand(5);
        skyDemon.save(route(EDAA, EDBB));
        await holds(pilot, cockpit, 90, { [COM1]: own[COM1] });
        assert.equal(cockpit.read(COURSE), 78);
        assert.match(
          efb.setupLines().join("\n"),
          /^COM1 118\.000 stays, not set to 121\.900: you changed it/m,
        );
      }),
  );

  test(
    whose +
      ", COM1 flipped back to its frequency from before right after the airport's set-up, which put it on standby, stays flipped as the route is saved",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit }) => {
        const tower = EDAA.facility.frequencies.find((f) => f.type === 6);
        const was = tower.freqMHz;
        try {
          tower.freqMHz = cockpit.read(COM1);
          await airportAlone(pilot, cockpit);
          const flipped = { [COM1]: tower.freqMHz, [STBY]: SET[0] };
          pilot.set(flipped);
          await pilot.stand(1);
          skyDemon.save(route(EDAA, EDBB));
          await holds(pilot, cockpit, 90, flipped);
          assert.equal(cockpit.read(COURSE), 78);
        } finally {
          tower.freqMHz = was;
        }
      }),
  );
}
