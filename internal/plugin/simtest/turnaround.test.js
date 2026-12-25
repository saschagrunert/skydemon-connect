// A turnaround with the engine stopped at the destination, the next
// route saved in SkyDemon during the flight: it goes to the avionics by
// itself there, and the cockpit is set up for it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

// What the MFD tells of a cockpit set up for the route on to EDCC: its
// first leg's course is 306° true, 303° magnetic.
const SET_FOR_EDCC = /^SkyDemonConnect: Cockpit set: ALT 3000, HDG\/CRS 303\b/;

// The notification by which the EFB app offers the route saved in flight.
const OFFER =
  "New SkyDemon route EDBB-EDCC: open SkyDemonConnect and tap Send to avionics to load it";

/**
 * Flies from EDAA towards EDBB. Halfway, the pilot saves the route on
 * from EDBB to EDCC in SkyDemon, and flies on for a minute: the aircraft
 * is still in the air.
 */
async function flySavingTheNext({ pilot, skyDemon }) {
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  skyDemon.save(route(EDBB, EDCC));
  await pilot.flyTo(along(EDAA, 90, 8));
}

test("with a G1000, the route saved in flight is asked about, then loads by itself in the turnaround at its start", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, avionics: g1000, efb } = world;
    await flySavingTheNext(world);

    // In the air the G1000 asks, and the pilot closes the question
    // without an answer. Nothing is loaded, also not after the landing,
    // while the engine runs.
    g1000.log.told("EDBB-EDCC: asked about");
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC\?/);
    pilot.answer("CLR");
    await pilot.arrive(EDBB);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 1);

    await pilot.shutDown();

    // On blocks at EDBB with the engine stopped, it starts here.
    g1000.log.told("EDBB-EDCC: loaded by itself, at its start");
    g1000.mfd.told("EDBB-EDCC loaded");
    g1000.mfd.told(SET_FOR_EDCC);
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 2);
    assert.deepEqual(efb.sent, []);
  }));

test("with a G1000, a route answered with KEEP in flight is asked about again in the turnaround", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, avionics: g1000 } = world;
    await flySavingTheNext(world);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC\?/);
    pilot.answer("KEEP");
    await pilot.arrive(EDBB);
    // Not asked again while the engine runs.
    assert.equal(g1000.question(), "");
    await pilot.shutDown();

    g1000.log.told(
      "EDBB-EDCC: asked about again in the turnaround, answered with KEEP before",
    );
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);

    // LOAD loads it, and sets up the cockpit.
    pilot.answer("LOAD");
    await pilot.stand(30);
    g1000.mfd.told("EDBB-EDCC loaded");
    g1000.mfd.told(SET_FOR_EDCC);
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
  }));

test("without a route plugin, the route saved in flight is offered, then sent by itself in the turnaround at its start", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, efb } = world;
    await flySavingTheNext(world);

    // In the air the EFB app offers it. Nothing is sent without a tap,
    // also not after the landing, while the engine runs.
    efb.status.told(
      "Next route ready: it is sent once you shut down at its start. To fly it now, tap Send to avionics",
    );
    efb.notifications.told(OFFER);
    await pilot.arrive(EDBB);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
    efb.withdrawn.never(OFFER);

    await pilot.shutDown();

    // Sent, it is offered no longer: the app takes its notification back.
    efb.log.told("EDBB-EDCC: sent by itself, at its start in the turnaround");
    efb.withdrawn.told(OFFER);
    efb.notifications.told("EDBB-EDCC handed to the avionics");
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: ALT 3000, HDG\/CRS 303/);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDBB VRP01 EDCC"]);
  }));

test("with a G1000, LOAD answered after the turnaround has the route count, though it starts elsewhere", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    skyDemon.save(route(EDAA, EDAA), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    skyDemon.save(route(EDBB, EDCC));
    await pilot.flyTo(along(EDAA, 90, 8));
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    // The question stays open in the turnaround, where the route is none.
    g1000.mfd.told(/^SkyDemonConnect: No route for this flight: EDBB-EDCC /);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC\?/);
    assert.match(efb.status.last, /^The G1000 asks whether to load EDBB-EDCC/);
    await pilot.stand(60);
    pilot.answer("LOAD");
    for (const s of [30, 300]) {
      await pilot.stand(s);
      assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
      assert.equal(efb.status.last, "The G1000: EDBB-EDCC loaded");
    }
  }));

test("without a route plugin, the airport's set-up keeps its reason though a route is sent meanwhile", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    await pilot.arrive(EDAA);
    skyDemon.save(route(EDAA, EDBB));
    await pilot.shutDown();
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
    assert.equal(
      efb.setupLines()[0],
      "For EDAA, without a route: after the landing, your newest route starts where the aircraft took off",
    );
  }));

test("a route answered with KEEP, or closed, at its start is asked about again as the aircraft is back there in a later turnaround, and LOAD sets up", async () => {
  for (const [avionics, choice] of [
    ["G1000", "KEEP"],
    ["G1000", "CLR"],
    ["G3000", "KEEP"],
    ["G3X Touch", "KEEP"],
  ]) {
    await session({ avionics }, async (world) => {
      const { pilot, skyDemon, avionics: panel, cockpit } = world;
      // Over a flight plan the pilot changed, a route is asked about also
      // at its start.
      skyDemon.save(route(EDAA, EDCC), { ago: 3600 });
      await pilot.prepare();
      pilot.addWaypoint();
      skyDemon.save(route(EDAA, EDBB, { levelFt: 4000 }));
      await pilot.stand(10);
      assert.match(panel.question(), /^Load the SkyDemon route EDAA-EDBB/);
      pilot.answer(choice);
      await pilot.stand(10);
      assert.equal(panel.question(), "");
      await pilot.depart(EDCC);
      await pilot.arrive(EDCC);
      await pilot.shutDown();
      assert.equal(panel.question(), "");
      await pilot.depart(EDAA);
      await pilot.arrive(EDAA);
      await pilot.shutDown();
      assert.match(
        panel.question(),
        /^Load the SkyDemon route EDAA-EDBB/,
        avionics + " after " + choice,
      );
      pilot.answer("LOAD");
      await pilot.stand(30);
      assert.deepEqual(panel.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
      assert.equal(cockpit.read("AUTOPILOT ALTITUDE LOCK VAR:1"), 4000);
    });
  }
});

// What the page tells to tap where the set-up leaves a route alone.
const TAP_SET_UP = /\. Tap Set up the cockpit now to set it up/;

for (const [aircraft, avionics] of [
  ["with a G1000", "G1000"],
  ["with a G3000", "G3000"],
  ["without a route plugin", null],
]) {
  test(
    aircraft +
      ", the next route from where the flight began, saved with the engine running: the page tells to tap Set up the cockpit now only while it has it",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const loads = [{ name: "Fuel", fuel: true, amount: 100 }];
        skyDemon.save(route(EDAA, EDAA, { loads }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(along(EDAA, 45, 6));
        await pilot.flyTo(along(EDAA, 45, 6));
        await pilot.arrive(EDAA);
        skyDemon.save(route(EDAA, EDBB, { loads }));
        await pilot.stand(30);
        const said = () =>
          ["setupHead", "needLine", "loadedLine"].map((id) => page.said(id));
        const why = / starts near where the aircraft took off/;
        assert.match(said()[0], why);
        assert.match(said()[0], TAP_SET_UP);
        assert.equal(page.shown("setUpButtons"), true);
        pilot.brake(false);
        await pilot.taxi(30);
        assert.equal(page.shown("setUpButtons"), false);
        assert.match(said()[0], why);
        assert.doesNotMatch(said().join("\n"), TAP_SET_UP);
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        assert.doesNotMatch(said().join("\n"), TAP_SET_UP);
      }),
  );

  test(
    aircraft +
      ", the next route saved in flight, landed with the engine running: the one button needed loads it and sets up the cockpit",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const page = efb.open();
        await flySavingTheNext(world);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.arrive(EDBB);
        await pilot.stand(10);
        assert.equal(page.needed("send"), true);
        assert.equal(page.shown("setUpButtons"), true);
        assert.equal(page.needed("setUp"), false);
        if (avionics) {
          pilot.tapLoad();
        } else {
          pilot.tapSend();
        }
        await pilot.stand(30);
        assert.match(page.said("statusBar"), /^Route loaded, cockpit set/);
        assert.equal(page.needed("send"), false);
        assert.equal(page.needed("setUp"), false);
      }),
  );
}

for (const [aircraft, avionics] of [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
]) {
  test(
    aircraft +
      ", landed elsewhere than the route ends: it is no route for the next flight, not said to be flown",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb, ...world }) => {
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        assert.match(
          efb.status.last,
          /^No route for this flight: your newest, EDAA-EDBB, starts 12 NM away/,
        );
        if (avionics) {
          world.avionics.mfd.told(
            "No route for this flight: EDAA-EDBB starts 12 NM away",
          );
        }
      }),
  );
}
