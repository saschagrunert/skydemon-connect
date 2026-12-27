// The frequency called next, on COM1's standby 10 s after the pilot flipped
// to the one before it: out of the start and in to the destination, by the
// one of the route plugin and the EFB app that sets up the cockpit.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const COM1 = "COM ACTIVE FREQUENCY:1";
const STBY = "COM STANDBY FREQUENCY:1";
const STBY_KEY = "K:COM_STBY_RADIO_SET_HZ";
const TOLD = /^(The \S+: )?Next call: /;

const of = (list) =>
  list.map(([type, freqMHz, name]) => ({ type, freqMHz, name }));

// EDAA with a Delivery and a FIS besides, EDBB with a Tower and all.
const AA = of([
  [1, 123.13, "ATIS"],
  [7, 121.73, "DELIVERY"],
  [5, 121.9, "GROUND"],
  [6, 118.3, "TOWER"],
  [9, 125.105, "DEPARTURE"],
  [11, 128.955, "LANGEN INFORMATION"],
]);
const BB = of([
  [8, 120.855, "APPROACH"],
  [6, 119.105, "TOWER"],
  [5, 121.605, "GROUND"],
  [5, 121.805, "APRON"],
]);

/** Runs flight with these frequencies of EDAA and EDBB in the sim. */
async function withFields(aa, bb, flight) {
  const was = [EDAA, EDBB].map((a) => a.facility.frequencies);
  [EDAA, EDBB].forEach((a, i) => (a.facility.frequencies = [aa, bb][i]));
  try {
    await flight();
  } finally {
    [EDAA, EDBB].forEach((a, i) => (a.facility.frequencies = was[i]));
  }
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  /** What session of a world has of COM1 and of who tells the next call. */
  const seen = ({ pilot, cockpit, efb, avionics: g1000 }) => {
    const com = () => [cockpit.read(COM1), cockpit.read(STBY)];
    const tells = avionics ? g1000.mfd : efb.notifications;
    return {
      com,
      // Tells the next call, what its line and the MFD's have of it.
      told: (line, short) =>
        tells.told("Next call: " + (avionics ? short : line)),
      never: () => tells.toldNoMore(TOLD),
      // Only one of them tells, and sets.
      apart: () => {
        if (avionics) {
          efb.notifications.never(TOLD);
        }
      },
      sets: () => cockpit.keys.filter(([key]) => key === STBY_KEY).length,
      flip: () => {
        const [active, standby] = com();
        pilot.set({ [COM1]: standby, [STBY]: active });
      },
    };
  };

  for (const vfr of [true, false]) {
    test(
      whose +
        (vfr ? ", VFR" : ", IFR") +
        ": from Delivery to the Tower and out of the zone, and from the Approach to the Apron, each once",
      () =>
        withFields(AA, BB, () =>
          session({ avionics }, async (world) => {
            const { pilot, skyDemon } = world;
            const s = seen(world);
            skyDemon.save(route(EDAA, EDBB, { vfr }), { ago: 3600 });
            await pilot.prepare();
            assert.deepEqual(s.com(), [121.73, 121.9]);
            await pilot.stand(60);
            s.never();
            const before = s.sets();

            s.flip();
            await pilot.stand(9);
            assert.deepEqual(s.com(), [121.9, 121.73]);
            await pilot.stand(7);
            assert.deepEqual(s.com(), [121.9, 118.3]);
            s.told("COM1 standby Tower 118.300", "STBY TWR 118.300");
            s.flip();
            await pilot.stand(16);
            const [out, line, short] = vfr
              ? [
                  128.955,
                  "FIS 128.955 of the sim's airport data",
                  "FIS 128.955",
                ]
              : [125.105, "Departure 125.105", "DEP 125.105"];
            assert.deepEqual(s.com(), [118.3, out]);
            s.told("COM1 standby " + line, "STBY " + short);

            // No read again of the set-up puts its own back.
            await pilot.stand(90);
            await pilot.depart(EDBB);
            s.flip();
            await pilot.flyTo(along(EDAA, 90, 8));
            // The arrival presets, the Approach.
            assert.deepEqual(s.com(), [out, 120.855]);
            s.flip();
            await world.run(16);
            assert.deepEqual(s.com(), [120.855, 119.105]);
            s.told("COM1 standby Tower 119.105", "STBY TWR 119.105");
            s.flip();
            await world.run(16);
            assert.deepEqual(s.com(), [119.105, 121.605]);
            s.told("COM1 standby Ground 121.605", "STBY GND 121.605");
            await pilot.flyTo(EDBB);
            await pilot.land();
            s.flip();
            await pilot.taxi(16);
            assert.deepEqual(s.com(), [121.605, 121.805]);
            s.told("COM1 standby Apron 121.805", "STBY APRON 121.805");
            s.flip();
            await pilot.taxi(30);
            await pilot.park();
            await pilot.shutDown(120);
            assert.deepEqual(s.com(), [121.805, 121.605]);
            s.never();
            s.apart();
            // The next calls and the Approach.
            assert.equal(s.sets() - before, 6);
          }),
        ),
    );
  }

  test(
    whose +
      ", with the switch off nothing, on alone, without the cockpit set-up, the next frequency",
    () =>
      withFields(AA, BB, () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, cockpit, server } = world;
          const s = seen(world);
          server.cockpitSetup = false;
          server.cockpitNext = false;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          pilot.set({ [COM1]: 122.8, [STBY]: 121.9 });
          await pilot.prepare();
          s.flip();
          await pilot.stand(30);
          assert.equal(cockpit.keys.length, 0);
          server.cockpitNext = true;
          await pilot.stand(5);
          s.flip();
          await pilot.stand(5);
          s.flip();
          await pilot.stand(16);
          assert.deepEqual(s.com(), [121.9, 118.3]);
          assert.deepEqual(
            cockpit.keys.map(([key]) => key),
            [STBY_KEY],
          );
        }),
      ),
  );

  test(
    whose +
      ", an ATC program tunes COM1 itself, and a frequency tapped on the page stays on standby",
    () =>
      withFields(AA, BB, () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          const s = seen(world);
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          pilot.set({ [COM1]: 121.9 });
          await pilot.stand(16);
          assert.deepEqual(s.com(), [121.9, 118.3]);
          s.told("COM1 standby Tower 118.300", "STBY TWR 118.300");
          page.tapIn("log", "data-point", "2");
          page.tapIn("log", "data-tune", "com 120.855");
          await pilot.stand(5);
          assert.deepEqual(s.com(), [121.9, 120.855]);
          pilot.set({ [COM1]: 118.3 });
          await pilot.stand(60);
          assert.deepEqual(s.com(), [118.3, 120.855]);
          s.never();
        }),
      ),
  );

  test(whose + ", circuits: nothing after the Tower", () =>
    withFields(AA, BB, () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon } = world;
        const s = seen(world);
        const points = [EDAA, along(EDAA, 45, 3), EDAA].map((p, i) => ({
          lat: p.lat,
          lon: p.lon,
          type: i === 1 ? "ReportingPoint" : "Aerodrome",
        }));
        skyDemon.save(route(EDAA, EDAA, { points }), { ago: 3600 });
        await pilot.prepare();
        s.flip();
        await pilot.stand(16);
        s.told("COM1 standby Tower 118.300", "STBY TWR 118.300");
        s.flip();
        await pilot.stand(30);
        await pilot.depart(along(EDAA, 45, 3));
        await pilot.flyTo(along(EDAA, 45, 3));
        await pilot.flyTo(EDAA);
        await pilot.touchAndGo();
        await pilot.flyTo(along(EDAA, 45, 3));
        await pilot.arrive(EDAA);
        assert.deepEqual(s.com(), [118.3, 121.9]);
        s.never();
      }),
    ),
  );

  test(
    whose +
      ", a missed approach, the diversion to the alternate, and the flight back from there",
    () =>
      withFields(AA, BB, () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon } = world;
          const was = EDCC.facility.frequencies;
          EDCC.facility.frequencies = of([
            [8, 120.055, "APPROACH"],
            [6, 119.905, "TOWER"],
            [5, 121.655, "GROUND"],
          ]);
          try {
            const s = seen(world);
            skyDemon.save(route(EDAA, EDBB, { alternate: EDCC }), {
              ago: 3600,
            });
            await pilot.prepare();
            await pilot.depart(EDBB);
            await pilot.flyTo(along(EDBB, 270, 4));
            pilot.set({ [COM1]: 119.105 });
            await world.run(16);
            s.told("COM1 standby Ground 121.605", "STBY GND 121.605");
            await pilot.flyTo(EDBB);
            await pilot.touchAndGo();
            // The destination's Approach again: its Tower stays there.
            pilot.set({ [STBY]: 120.855 });
            await world.run(5);
            s.flip();
            await world.run(16);
            assert.deepEqual(s.com(), [120.855, 119.105]);
            s.never();
            pilot.set({ [STBY]: 120.055 });
            await world.run(5);
            s.flip();
            await world.run(16);
            assert.deepEqual(s.com(), [120.055, 119.905]);
            s.told("COM1 standby Tower 119.905", "STBY TWR 119.905");
            s.flip();
            await world.run(16);
            assert.deepEqual(s.com(), [119.905, 121.655]);
            s.told("COM1 standby Ground 121.655", "STBY GND 121.655");
            await pilot.arrive(EDCC);
            await pilot.shutDown();
            pilot.powerOff();
            skyDemon.save(route(EDCC, EDAA));
            await pilot.stand(30);
            pilot.powerOn();
            await pilot.stand(40);
            // The set-up's, then the same calls anew, as it leaves.
            assert.deepEqual(s.com(), [121.655, 119.905]);
            s.flip();
            await pilot.stand(16);
            assert.deepEqual(s.com(), [119.905, 120.055]);
            s.told("COM1 standby Approach 120.055", "STBY APP 120.055");
            s.never();
            s.apart();
          } finally {
            EDCC.facility.frequencies = was;
          }
        }),
      ),
  );

  test(
    whose +
      ", the pilot's own standby flipped to and back stays, and the start's radar on the way out leaves the arrival preset, though it is the alternate's",
    () =>
      withFields(AA.concat(of([[8, 120.055, "APPROACH"]])), BB, () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon } = world;
          const s = seen(world);
          skyDemon.save(route(EDAA, EDBB, { alternate: EDAA }), { ago: 3600 });
          await pilot.prepare();
          await pilot.stand(60);
          const before = s.sets();
          pilot.set({ [STBY]: 119.905 });
          await pilot.stand(5);
          // Nobody answers there, soon and later.
          for (const seconds of [6, 40]) {
            s.flip();
            await pilot.stand(seconds);
            s.flip();
            await pilot.stand(30);
            assert.deepEqual(s.com(), [121.73, 119.905]);
          }
          assert.equal(s.sets(), before);

          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 6.5));
          pilot.set({ [COM1]: 120.055 });
          await pilot.flyTo(along(EDAA, 90, 11));
          assert.deepEqual(s.com(), [120.055, 120.855]);
          s.never();
          assert.equal(s.sets() - before, 1);
        }),
      ),
  );

  test(
    whose + ", between fields without a Tower: nothing in to the destination",
    () =>
      session({ avionics, at: EDBB }, async (world) => {
        const { pilot, skyDemon } = world;
        const s = seen(world);
        skyDemon.save(route(EDBB, EDCC), { ago: 3600 });
        await pilot.prepare();
        const before = s.com();
        await pilot.depart(EDCC);
        await pilot.flyTo(along(EDCC, 180, 4));
        assert.deepEqual(s.com(), [before[0], 123.65]);
        s.flip();
        await pilot.arrive(EDCC);
        assert.deepEqual(s.com(), [123.65, before[0]]);
        s.never();
      }),
  );
}
