// Unit tests of what the EFB app's page says of what a route plugin did
// with the route: see pluginRouteText.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { ROUTE, routeSender, poll, pollGone } = require("./efb-helpers.js");

test("Sender: where a route plugin loads the routes, the page says what it did with the newest, and what to do", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s } = routeSender(box);
  const says = async (state, text) => {
    box.route = Object.assign({}, ROUTE, {
      routeState: state,
      routeText: text,
    });
    await poll(s);
    return s.status.get();
  };
  const TODAY = "The G1000 loads SkyDemon's routes in this aircraft";
  // None, as of an older plugin, and one not known.
  assert.equal(await says(undefined, undefined), TODAY);
  assert.equal(await says("", "x"), TODAY);
  assert.equal(await says("<b>", "x"), TODAY);
  assert.equal(await says(3, 4), TODAY);
  const name = s.nameOf(ROUTE);
  for (const [state, text, want] of [
    [
      "asked",
      "",
      `The G1000 asks whether to load ${name}: answer LOAD or KEEP on the MFD`,
    ],
    [
      "busy",
      "",
      `${name} not loaded yet: first answer the G1000's own question on the MFD`,
    ],
    [
      "unasked",
      "X not offered (G1000 error)",
      "X not offered (G1000 error), trying again",
    ],
    ["unasked", "", `${name} not offered, trying again`],
    [
      "kept",
      "",
      `${name} not loaded: you chose KEEP or closed the question. To load it, tap Load in the G1000`,
    ],
    [
      "closed",
      "",
      `${name} not loaded: you chose KEEP or closed the question. To load it, tap Load in the G1000`,
    ],
    [
      "old",
      "said",
      `${name} not loaded: saved before this flight, starts 0.0 NM away. To load it, tap Load in the G1000`,
    ],
    [
      "none",
      "",
      `The G1000 has no route for this flight: your newest, ${name}, starts 0.0 NM away. To use it, tap Load in the G1000`,
    ],
    [
      "emptied",
      "",
      `${name} no longer loaded: the G1000 emptied its flight plan as its power went off. To load it, tap Load in the G1000`,
    ],
    [
      "tooMany",
      "",
      `${name} not loaded: too many points for the G1000. Split it in SkyDemon`,
    ],
    [
      "loaded",
      "X loaded without 3 altitudes",
      "The G1000: X loaded without 3 altitudes",
    ],
    ["loaded", "", `The G1000: ${name} loaded`],
  ]) {
    assert.equal(await says(state, text), want);
    // A green dot once loaded only, and Load but for one it can't.
    assert.equal(s.sent.get(), state === "loaded", state);
    assert.equal(s.canSend.get(), state !== "tooMany", state);
    assert.equal(
      s.page.get().send,
      ["kept", "closed", "old", "none", "emptied"].includes(state),
      state,
    );
    assert.equal(
      s.sendText(),
      state === "loaded" ? "Load again in the G1000" : "Load in the G1000",
    );
  }
  assert.deepEqual(box.sent, []);
  // Asked elsewhere than on an MFD.
  for (const [avionics, on] of [
    ["G3000", "the left GTC"],
    ["G3X Touch", "its display"],
  ]) {
    box.avionics = avionics;
    assert.equal(
      await says("asked", ""),
      `The ${avionics} asks whether to load ${name}: answer LOAD or KEEP on ${on}`,
    );
  }
});

test("Sender: polls that tell nothing new of a route plugin's cockpit set-up leave the page as it is", async () => {
  const box = {
    route: Object.assign({}, ROUTE, {
      routeState: "loaded",
      cockpitSetupDone:
        "Cockpit set: ALT 4500\nAltitude 4500 ft, the cruise level",
      cockpitSetupRun: 1,
    }),
    g1000: true,
  };
  const { s } = routeSender(box);
  await poll(s);
  await poll(s);
  assert.match(s.setupStatus.get(), /^The G1000: Cockpit set /);
  assert.equal(s.setupByPlugin, true);
  // Set only as it changes, see Sender.refreshPage, and each time the page
  // makes its status line anew, on which a tap is lost at that moment.
  const changes = [];
  s.page.set = (now) => changes.push(now);
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(changes), []);
});

test("Sender: a route that is none for this flight stays said so whatever the route plugin did, but that it asks", async () => {
  const box = {
    route: Object.assign({}, ROUTE, { routeState: "loaded", routeText: "x" }),
    g1000: true,
  };
  const { s } = routeSender(box);
  s.counts = () => false;
  await poll(s);
  assert.match(s.status.get(), /^No route for this flight: your newest, /);
  assert.equal(s.sent.get(), false);
  box.route = Object.assign({}, ROUTE, { routeState: "asked" });
  await poll(s);
  assert.match(s.status.get(), /^The G1000 asks whether to load /);
});

test("Sender: a route the route plugin failed to load for good says why, with Send to avionics", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = Object.assign({}, ROUTE, {
    routeState: "failed",
    routeText: "EDAA-EDBB not loaded (G1000 refused it)",
  });
  await pollGone(s, clock);
  assert.equal(
    s.status.get(),
    "EDAA-EDBB not loaded (G1000 refused it): tap Send to avionics",
  );
  assert.equal(s.canSend.get(), true);
  assert.deepEqual(box.sent, []);
  // Not asked about, as its avionics can't ask.
  box.route = Object.assign({}, ROUTE, {
    routeState: "unasked",
    routeText: "EDAA-EDBB not offered (G3000 error)",
  });
  await poll(s);
  assert.equal(
    s.status.get(),
    "EDAA-EDBB not offered (G3000 error): tap Send to avionics",
  );
  // The plugin gone, or an older one: as before.
  box.route = ROUTE;
  await poll(s);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
});
