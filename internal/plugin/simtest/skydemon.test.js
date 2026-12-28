// SkyDemon on the PC isn't connected, as SkyDemonConnect tells with each
// answer: the page says so once an engine runs with the cockpit set, until
// the takeoff, at no other time.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { GAME_STATES } = require("./sim.js");

const TEXT = "SkyDemon isn't connected: Go Flying, Connect to X-Plane";

for (const [aircraft, avionics, from, to] of [
  ["with a G1000", "G1000", EDAA, EDBB],
  ["without a route plugin or a route from here", null, EDBB, EDCC],
]) {
  test(
    aircraft +
      ", SkyDemon not connected shows from the engine start to the takeoff alone, of each flight, and goes once it is",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, skyDemonConnect, efb } = world;
        const page = efb.open();
        const shows = (want, when) => {
          assert.equal(page.said("statusBar") === TEXT, want, when);
          assert.ok(!want || page.amber("statusBar"), when);
        };
        skyDemonConnect.notConnected(TEXT);
        skyDemon.save(route(from, to), { ago: 3600 });
        await pilot.prepare();
        for (const next of [EDBB, EDAA]) {
          shows(false, "at the stand");
          pilot.startEngine();
          await pilot.stand(3);
          shows(false, "the engine just started");
          await pilot.stand(17);
          shows(true, "the engine running");
          await pilot.taxi(5);
          shows(true, "taxiing out");
          skyDemonConnect.notConnected("");
          await pilot.taxi(5);
          shows(false, "connected");
          skyDemonConnect.notConnected(TEXT);
          await pilot.stand(5);
          shows(true, "at the holding point");
          pilot.stopEngine();
          await pilot.stand(5);
          shows(false, "the engine stopped");
          await pilot.depart(next);
          shows(false, "taken off");
          await pilot.arrive(next);
          shows(false, "taxied in");
          await pilot.shutDown();
        }
        pilot.startEngine();
        await pilot.taxi(5);
        shows(true, "taxiing out");
        world.sim.setState(GAME_STATES.mainmenu);
        await pilot.stand(5);
        shows(false, "in the menu");
        efb.notifications.never(TEXT);
      }),
  );
}

test("without a route plugin, a new route saved while taxiing out is told of before SkyDemon, until it is sent", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    const page = efb.open();
    skyDemonConnect.notConnected(TEXT);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    pilot.startEngine();
    await pilot.taxi(5);
    assert.equal(page.said("statusBar"), TEXT);
    skyDemon.save(route(EDBB, EDCC));
    await pilot.taxi(10);
    assert.match(
      page.said("statusBar"),
      /^New route: the avionics still have the old one$/,
    );
    pilot.tapSend();
    await pilot.taxi(10);
    assert.equal(page.said("statusBar"), TEXT);
  }));

test("SkyDemon not connected gives way to an answer that can't be read", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    const page = efb.open();
    efb.log.expectError(/^unreadable route: /);
    skyDemonConnect.notConnected(TEXT);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    pilot.startEngine();
    await pilot.taxi(5);
    assert.equal(page.said("statusBar"), TEXT);
    skyDemonConnect.unreadable();
    await pilot.taxi(5);
    assert.match(page.said("statusBar"), /route can't be read$/);
  }));
