// Flights between fields without a Tower or a Ground, as many US ones:
// a VFR pilot has the field's own station on COM1, before the Delivery
// and the radar's Approach the sim's data lists there, and the recorded
// weather, an AWOS or ASOS, on COM2, as no field has an ATIS.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, EDBB, airport, route } = require("./places.js");

const COM1 = "COM ACTIVE FREQUENCY:1";
const COM2 = "COM ACTIVE FREQUENCY:2";
const STBY1 = "COM STANDBY FREQUENCY:1";
const STBY2 = "COM STANDBY FREQUENCY:2";
const CODE = "TRANSPONDER CODE:1";

const DELIVERY = { type: 7, freqMHz: 121.7, name: "CLEARANCE" };
const APPROACH = { type: 8, freqMHz: 125.1, name: "APPROACH" };
const CTAF = { type: 4, freqMHz: 122.8, name: "CTAF" };
const MULTICOM = { type: 2, freqMHz: 122.9, name: "MULTICOM" };
const AWOS = { type: 12, freqMHz: 118.325, name: "AWOS" };
const ASOS = { type: 13, freqMHz: 119.275, name: "ASOS" };

/** Runs flight with EDAA and EDBB of these frequencies in the sim. */
async function withFields(aa, bb, flight) {
  const was = [EDAA, EDBB].map((a) => a.facility.frequencies);
  EDAA.facility.frequencies = aa;
  EDBB.facility.frequencies = bb;
  try {
    await flight();
  } finally {
    [EDAA, EDBB].forEach((a, i) => (a.facility.frequencies = was[i]));
  }
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  test(
    whose +
      ", a VFR flight from a field with a CTAF to one with a Multicom: both on COM1 before Delivery and Approach, the AWOS and ASOS on COM2",
    () =>
      withFields(
        [DELIVERY, CTAF, APPROACH, ASOS],
        [APPROACH, MULTICOM, AWOS],
        () =>
          session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
            const page = efb.open();
            const holds = (want) =>
              assert.deepEqual(
                [COM1, STBY1, COM2, STBY2].map((name) => cockpit.read(name)),
                want,
              );
            skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
            await pilot.prepare();
            holds([122.8, 125.1, 119.275, 121.5]);
            // Below the destination, tapped, the same frequencies.
            page.tapIn("log", "data-point", "2");
            assert.match(page.said("log"), /MULTICOM 122\.900.*AWOS 118\.325/);

            await pilot.depart(EDBB);
            await pilot.flyTo(EDBB);
            holds([122.8, 122.9, 119.275, 118.325]);
            await pilot.land();
            await pilot.taxi(40);
            await pilot.park();
            await pilot.shutDown();
            // The airport alone, as a VFR departure, for the next flight.
            holds([122.8, 122.9, 119.275, 118.325]);
            await pilot.powerAgain();
            holds([122.9, 125.1, 118.325, 121.5]);
          }),
      ),
  );

  test(
    whose +
      ", an IFR flight between the same fields: Delivery first, inbound the Approach",
    () =>
      withFields([DELIVERY, CTAF, APPROACH, ASOS], [APPROACH, CTAF, AWOS], () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit }) => {
          skyDemon.save(route(EDAA, EDBB, { vfr: false }), { ago: 3600 });
          await pilot.prepare();
          assert.equal(cockpit.read(COM1), 121.7);
          assert.equal(cockpit.read(STBY1), 122.8);
          await pilot.depart(EDBB);
          await pilot.flyTo(EDBB);
          assert.equal(cockpit.read(STBY1), 125.1);
        }),
      ),
  );

  test(
    whose +
      ", the Multicom and the AWOS the radios put their own over after the set-up are set again",
    () =>
      withFields([DELIVERY, MULTICOM, APPROACH, AWOS], [CTAF], () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.stand(30);
          const own = {
            [COM1]: cockpit.read(COM1),
            [COM2]: cockpit.read(COM2),
          };
          pilot.powerOn();
          await pilot.stand(12);
          // Before the first read again, and before the last.
          for (const wait of [30, 60]) {
            assert.equal(cockpit.read(COM1), 122.9);
            assert.equal(cockpit.read(COM2), 118.325);
            pilot.set(own);
            await pilot.stand(wait);
          }
          assert.equal(cockpit.read(COM1), 122.9);
          assert.equal(cockpit.read(COM2), 118.325);
          const lines = efb.setupLines().join("\n");
          assert.match(
            lines,
            /^COM1 Multicom 122\.900: .* \(set again after /m,
          );
          assert.match(lines, /^COM2 AWOS 118\.325: .* \(set again after /m);
          assert.match(
            page.said("setupValues"),
            /COM1 \| 122\.900 \| EDAA Multicom .*COM2 \| 118\.325 \| EDAA AWOS/,
          );
        }),
      ),
  );

  test(
    whose +
      ", the route saved for IFR with the avionics off, and back: COM1 waits for their power, the page saying what comes",
    () =>
      withFields([DELIVERY, MULTICOM, APPROACH, AWOS], [CTAF], () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          const page = efb.open();
          const radios = () => [COM1, STBY1, COM2].map((n) => cockpit.read(n));
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          let was = [122.9, 125.1, 118.325];
          assert.deepEqual(radios(), was);
          for (const [vfr, now, coming] of [
            [
              false,
              [121.7, 122.9, 118.325],
              "COM1 | 121.700 | EDAA Delivery | COM1 standby | 122.900 | EDAA Multicom",
            ],
            [
              true,
              [122.9, 125.1, 118.325],
              "COM1 | 122.900 | EDAA Multicom | COM1 standby | 125.100 | EDAA Approach",
            ],
          ]) {
            pilot.powerOff();
            await pilot.stand(20);
            skyDemon.save(route(EDAA, EDBB, { vfr }));
            await pilot.stand(20);
            assert.equal(page.said("setupHead"), "Will be set again");
            assert.equal(page.said("setupValues"), coming);
            assert.deepEqual(radios(), was);
            pilot.powerOn();
            await pilot.stand(30);
            assert.deepEqual(radios(), now);
            assert.doesNotMatch(efb.setupLines().join("\n"), /in the sim$/m);
            was = now;
          }
        }),
      ),
  );

  test(
    whose +
      ", a VFR flight from Guam: 1200 on the transponder, as the page says before",
    async () => {
      const PGUM = airport("PGUM", "Gg", 13.48, 144.8, [[6, 118.1, "TOWER"]]);
      AIRPORTS.push(PGUM);
      try {
        await session(
          { avionics, at: PGUM },
          async ({ pilot, skyDemon, cockpit, efb }) => {
            const page = efb.open();
            skyDemon.save(route(PGUM, PGUM), { ago: 3600 });
            await pilot.stand(30);
            assert.match(
              page.said("setupValues"),
              /Transponder \| 1200 \| VFR/,
            );
            assert.equal(page.said("setupNot"), "");
            pilot.powerOn();
            await pilot.stand(30);
            assert.equal(cockpit.read(CODE), 1200);
            assert.doesNotMatch(page.said("setupNot"), /transponder/i);
          },
        );
      } finally {
        AIRPORTS.pop();
      }
    },
  );
}
