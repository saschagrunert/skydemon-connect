// Looking back on the EFB app's page Flight at the flights flown before,
// since MSFS started the flight: each one's summary and pilot log, until the
// next flight's engine start, takeoff or landing, and nothing else goes by it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

/** The flights the page offers, the one it shows marked with a star. */
const flights = (page) =>
  page.said("flights") === ""
    ? []
    : page
        .html("flights")
        .split('<div class="sdc-button')
        .slice(1)
        .map(
          (b) =>
            (b.includes("sdc-picked") ? "* " : "") +
            b
              .replace(/^[^>]*>/, "")
              .replace(/<[^>]*>/g, " ")
              .replace(/\d\d:\d\dZ/, "at")
              .replace(/\s+/g, " ")
              .trim(),
        );

const look = (page, number) =>
  page.tapIn("flights", "data-flight", String(number));

/** Flies from where the aircraft stands to to, and parks there. */
async function fly(world, to) {
  const { pilot, avionics } = world;
  await pilot.depart(to);
  await pilot.arrive(to);
  await pilot.shutDown();
  if (avionics && avionics.question()) {
    pilot.answer("LOAD");
    await pilot.stand(20);
  }
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", three flights one after the other: the page looks back at each of those before, and only looks",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, cockpit, msfs } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(route(EDBB, EDCC));
        await pilot.world.run(12);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.arrive(EDBB);
        // None before this one.
        assert.deepEqual(flights(page), []);
        const first = page.html("landed");
        assert.match(page.said("landed"), /^Landed at EDBB/);
        await pilot.shutDown();
        if (avionics) {
          pilot.answer("LOAD");
          await pilot.stand(20);
        }
        const stopped = page.html("landed");
        assert.notEqual(stopped, first);

        // The engine started, the page is the next flight's, and has the one
        // before to look back at.
        await pilot.depart(EDCC);
        assert.deepEqual(flights(page), [
          "1 EDAA-EDBB Landed at",
          "* This flight Now",
        ]);
        assert.ok(!page.shown("landedCard"));
        assert.match(page.said("log"), /^Bb - Cc|^EDBB-EDCC/);

        // A tap shows it, as it was, its pilot log too, and does no more.
        const now = () => [
          cockpit.keys.length,
          efb.sent.length,
          avionics && world.avionics.loads,
          page.html("planCard"),
          page.html("statusBar"),
        ];
        const before = now();
        look(page, 1);
        assert.deepEqual(flights(page), [
          "* 1 EDAA-EDBB Landed at",
          "This flight Now",
        ]);
        assert.equal(page.html("landed"), stopped);
        // The summary has its points, else the log is there, as flown.
        assert.ok(page.shown("logBox"));
        assert.match(page.said("log"), /^(?:Aa - Bb|EDAA-EDBB) /);
        assert.match(page.said("log"), /VRP01 \|[^V]*\d\d:\d\dZ/);
        // What opens there would tune the radios of now.
        const log = page.html("log");
        page.tapIn("log", "data-point", "0");
        assert.equal(page.html("log"), log);
        await pilot.world.run(1);
        assert.equal(page.html("landed"), stopped);
        assert.equal(page.html("log"), log);
        assert.deepEqual(now(), before);

        // Back at the one now by a tap, or by itself at the landing.
        look(page, 2);
        assert.ok(!page.shown("landedCard"));
        assert.match(page.said("log"), /^Bb - Cc|^EDBB-EDCC/);
        look(page, 1);
        skyDemon.save(route(EDCC, EDAA));
        await pilot.arrive(EDCC);
        assert.deepEqual(flights(page), [
          "1 EDAA-EDBB Landed at",
          "* 2 EDBB-EDCC Landed at",
        ]);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        await pilot.shutDown();
        if (avionics && world.avionics.question()) {
          pilot.answer("LOAD");
          await pilot.stand(20);
        }

        // At the stand too, until the engine starts.
        look(page, 1);
        await pilot.stand(30);
        assert.equal(page.html("landed"), stopped);
        await fly(world, EDAA);
        assert.deepEqual(flights(page), [
          "1 EDAA-EDBB Landed at",
          "2 EDBB-EDCC Landed at",
          "* 3 EDCC-EDAA Landed at",
        ]);
        look(page, 2);
        assert.match(page.said("landed"), /^Landed at EDCC/);

        // MSFS's next flight has none of them.
        msfs.restartFlight();
        await pilot.stand(20);
        assert.deepEqual(flights(page), []);
        assert.ok(!page.shown("landedCard"));
        await pilot.prepare();
        await pilot.depart(EDBB);
        assert.deepEqual(flights(page), []);
      }),
  );
}

test("a touch and go ends looking back for good, and a flight that ended on blocks with the engine running keeps its block time", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    skyDemon.save(route(EDBB, EDCC));
    // Longer than a turnaround takes, the engine running all along.
    await pilot.stand(150);
    assert.match(page.said("landed"), /Block time \| 0:\d\d/);
    const stood = page.html("landed");
    // A hold on the way out is no stand of the flight before.
    await pilot.taxi(60);
    await pilot.stand(30);
    await pilot.depart(EDCC);
    assert.deepEqual(flights(page), [
      "1 EDAA-EDBB Landed at",
      "* This flight Now",
    ]);
    look(page, 1);
    assert.equal(page.html("landed"), stood);

    await pilot.flyTo(EDCC);
    look(page, 1);
    assert.ok(page.shown("landedCard"));
    await pilot.touchAndGo();
    await pilot.climbOut();
    assert.ok(!page.shown("landedCard"));
    assert.equal(flights(page)[1], "* This flight Now");
  }));

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", the next route taken in the air: the flight before keeps the pilot log of its own",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 9));
        skyDemon.save(route(EDBB, EDCC));
        await pilot.world.run(12);
        if (avionics) {
          pilot.answer("LOAD");
        } else {
          pilot.tapSend();
        }
        await pilot.world.run(12);
        assert.match(page.said("log"), /^(?:Bb - Cc|EDBB-EDCC) /);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        await pilot.depart(EDCC);
        look(page, 1);
        const log = page.said("log");
        assert.match(log, /^(?:Aa - Bb|EDAA-EDBB) /);
        // The start, the point between and the destination, each with its time.
        assert.equal(log.match(/\d\d:\d\dZ/g).length, 3, log);
      }),
  );
}
