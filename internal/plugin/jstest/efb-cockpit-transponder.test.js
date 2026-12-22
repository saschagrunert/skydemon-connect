// Unit tests of the transponder in the EFB app's cockpit set-up: the VFR
// code of the departure's region, never over a code ATC may have assigned.
// See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { simFac, poll } = require("./efb-helpers.js");
const {
  TURN_ROUTE,
  LEVEL_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
  NAV_FACILITIES,
  NAV_ROUTE,
  navSavedAgain,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

const CODE = "TRANSPONDER CODE:1";
// In an aircraft with a transponder, holding 2200.
const XPDR = { "TRANSPONDER AVAILABLE": 1, [CODE]: 2200 };

/** The transponder's key events of all, and its lines of s's set-up. */
const codes = (all) => plain(all).filter(([e]) => /XPNDR/.test(e));
const xpdrLines = (s) =>
  plain(s.setupLines.get().filter((l) => l.startsWith("Transponder")));

/** NAV_FACILITIES, its departure of code, in region. */
const from = (code, region) =>
  NAV_FACILITIES.map((f, i) =>
    i === 0
      ? Object.assign(simFac("A", code, 50, 7), {
          frequencies: f.frequencies,
          region,
        })
      : f,
  );

test("Sender: the set-up of a VFR route sets the VFR code of its departure's region", async () => {
  for (const [code, region, want] of [
    ["EDAA", "ED", "7000"],
    ["LOWI", "", "7000"],
    // Spain's outside Europe, not Morocco's.
    ["GCLP", "", "7000"],
    ["GEML", "", "7000"],
    ["GMMN", "", ""],
    ["KBOS", "K6", "1200"],
    ["CYYZ", "CY", "1200"],
    // Alaska's, Hawaii's, Guam's, Puerto Rico's and the US Virgin
    // Islands', by either.
    ["PANC", "", "1200"],
    ["PFYU", "", "1200"],
    ["POLI", "", "1200"],
    ["PPIZ", "", "1200"],
    ["PHNL", "", "1200"],
    ["AK5", "PA", "1200"],
    ["HI01", "PH", "1200"],
    ["PGUM", "PG", "1200"],
    ["GU1", "PG", "1200"],
    ["TJSJ", "", "1200"],
    ["PR24", "TJ", "1200"],
    ["TIST", "TI", "1200"],
    // A US field's code that isn't an ICAO one, by its region.
    ["1G4", "K2", "1200"],
    ["FACT", "FA", ""],
    // Not Midway, Wake, the Marshall Islands, Palau nor Kiribati.
    ["PMDY", "PM", ""],
    ["PWAK", "PW", ""],
    ["PKMJ", "PK", ""],
    ["PTRO", "PT", ""],
    ["PLCH", "PL", ""],
    ["1G4", "", ""],
  ]) {
    const box = { route: NAV_ROUTE, facilities: from(code, region) };
    const { s, all, values } = cockpitSender(box, XPDR);
    await poll(s);
    if (want) {
      // In BCD16, its digits as hex digits.
      assert.deepEqual(codes(all), [["K:1:XPNDR_SET", parseInt(want, 16)]]);
      assert.equal(values[CODE], Number(want));
      assert.deepEqual(xpdrLines(s), [
        "Transponder " + want + ": the VFR code at " + code,
      ]);
      assert.match(
        s.setupStatus.get(),
        new RegExp(", ADF DR, XPDR " + want + ", fuel and payload$"),
      );
    } else {
      assert.deepEqual(codes(all), []);
      assert.deepEqual(xpdrLines(s), [
        "Transponder not set: no VFR code known for " + code,
      ]);
      assert.doesNotMatch(s.setupStatus.get(), /XPDR/);
    }
  }
});

test("Sender: the set-up sets the transponder of no IFR route, nor without a transponder, and says nothing of it", async () => {
  for (const [vfr, more] of [
    [false, XPDR],
    [true, { [CODE]: 2200 }],
  ]) {
    const { s, all } = cockpitSender(
      { route: Object.assign({}, NAV_ROUTE, { vfr }) },
      more,
    );
    await poll(s);
    assert.match(s.setupStatus.get(), /^Cockpit set /);
    assert.deepEqual(codes(all), []);
    assert.deepEqual(xpdrLines(s), []);
  }
});

test("Sender: the set-up sets the VFR code over a usual default alone, so that a code ATC assigned stays", async () => {
  for (const held of [1200, 7000, 2000, 2200, 0]) {
    const { s, values } = cockpitSender(
      { route: NAV_ROUTE },
      Object.assign({}, XPDR, { [CODE]: held }),
    );
    await poll(s);
    assert.equal(values[CODE], 7000, String(held));
  }
  for (const [held, text] of [
    [4512, "4512"],
    [21, "0021"],
    [7600, "7600"],
  ]) {
    const { s, all } = cockpitSender(
      { route: NAV_ROUTE },
      Object.assign({}, XPDR, { [CODE]: held }),
    );
    await poll(s);
    assert.deepEqual(codes(all), []);
    assert.deepEqual(xpdrLines(s), [
      "Transponder " +
        text +
        " stays, not set to 7000: ATC may have assigned it",
    ]);
  }
});

test("Sender: a transponder that doesn't take the VFR code is said not taken, once set again", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, all } = cockpitSender(box, XPDR, ["K:1:XPNDR_SET"]);
  await poll(s);
  assert.match(s.setupStatus.get(), /; not taken: XPDR$/);
  assert.deepEqual(xpdrLines(s), [
    "Transponder 7000 not taken by this aircraft",
  ]);
  assert.equal(codes(all).length, 1);
  box.caught[10000]();
  await settle();
  assert.equal(codes(all).length, 2);
});

test("Sender: a code dialled in after the set-up isn't set over, one put back to a default is", async () => {
  const read = async (first, then) => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = first ? [15000, 1000] : [15000, 1000, 2000];
    const t = cockpitSender(box, XPDR);
    await poll(t.s);
    if (first) {
      t.values[CODE] = first;
      box.caught[2000]();
      await settle();
    }
    if (then) {
      t.values[CODE] = then;
    }
    box.caught[10000]();
    await settle();
    return t;
  };
  const log =
    "[SkyDemonConnect] cockpit set-up: XPDR changed to 4512 after it was set: left as it is";
  // Before the read again, and before the read back.
  const late = await read(0, 4512);
  assert.equal(late.values[CODE], 4512);
  assert.equal(codes(late.all).length, 1);
  assert.ok(late.logged.log.includes(log));
  const soon = await read(4512, 0);
  assert.equal(soon.values[CODE], 4512);
  assert.equal(codes(soon.all).length, 1);
  assert.ok(soon.logged.log.includes(log));
  assert.deepEqual(xpdrLines(soon.s), [
    "Transponder 7000: changed to 4512 meanwhile",
  ]);
  // As the avionics boot.
  const back = await read(0, 1200);
  assert.equal(back.values[CODE], 7000);
  assert.equal(codes(back.all).length, 2);
});

test("Sender: the transponder is set by the flight's first set-up alone, not with the route saved again nor anew with a tap", async () => {
  const box = { route: NAV_ROUTE };
  const { s, all, values } = cockpitSender(box, XPDR);
  await poll(s);
  assert.equal(codes(all).length, 1);
  values[CODE] = 2000;
  box.route = navSavedAgain(1, 25);
  await poll(s);
  s.sendNewest();
  await settle();
  assert.deepEqual(xpdrLines(s), [
    "Transponder not set: it is set only once, before the first takeoff",
  ]);
  assert.equal(codes(all).length, 1);
  assert.equal(values[CODE], 2000);
});

test("Sender: the transponder isn't set in a turnaround", async () => {
  const box = { route: LEVEL_ROUTE };
  const a = cockpitSender(box, Object.assign({ "ENG COMBUSTION:1": 1 }, XPDR));
  await poll(a.s);
  assert.equal(codes(a.all).length, 1);
  const t = await efbLandedAtEnd(a);
  a.values[CODE] = 2000;
  box.route = TURN_ROUTE;
  await poll(a.s);
  await efbTurnAround(t);
  assert.match(a.s.setupStatus.get(), /ALT 5500/);
  assert.equal(codes(a.all).length, 1);
  assert.equal(a.values[CODE], 2000);
});

test("Sender: with the fuel and payload left out, the set-up sets the transponder all the same, and leaves it as they are switched on", async () => {
  const off = Object.assign({}, NAV_ROUTE, { cockpitLoads: false });
  const box = { route: off };
  const { s, all, values } = cockpitSender(box, XPDR);
  await poll(s);
  assert.equal(values[CODE], 7000);
  assert.ok(s.setupLines.get().some((l) => /payload not loaded/.test(l)));
  values[CODE] = 4512;
  box.route = NAV_ROUTE;
  await poll(s);
  await settle();
  assert.equal(values[CODE], 4512);
  assert.equal(codes(all).length, 1);
});
