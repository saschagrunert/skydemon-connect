// Unit tests of the QNH in the EFB app's cockpit set-up: as each
// altimeter takes and shows it, read again, and on the other altimeters.
// See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { simFac, poll } = require("./efb-helpers.js");
const {
  NAV_FACILITIES,
  NAV_ROUTE,
  withoutAirport,
  cockpitSender,
  FAR_OLD_ROUTE,
  readAgain,
} = require("./efb-cockpit-helpers.js");

test("cockpit set-up: QNH, set whatever the altimeter held, not taken, or without the sim's pressure", async () => {
  const kept = { route: NAV_ROUTE };
  const t = cockpitSender(kept);
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );

  // Changed since the flight's first poll, e.g. as the altimeter
  // restores its own setting as it boots: set all the same.
  const booted = { route: null };
  const u = withoutAirport(cockpitSender(booted));
  await poll(u.s);
  u.values["KOHLSMAN SETTING MB:1"] = 1015;
  booted.route = NAV_ROUTE;
  await poll(u.s);
  assert.ok(
    u.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );
  assert.equal(u.values["KOHLSMAN SETTING MB:1"], 1018);

  const ignored = { route: NAV_ROUTE };
  const v = cockpitSender(ignored, {}, ["K:BAROMETRIC", "K:KOHLSMAN_SET"]);
  await poll(v.s);
  assert.match(v.s.setupStatus.get(), /; not taken: QNH$/);
  assert.ok(
    v.s.setupLines
      .get()
      .includes("Altimeter QNH 1018 hPa not taken by this aircraft"),
  );

  // On STD, as WT's G3000 stays, BAROMETRIC taken as the preselected
  // QNH: not taken, said why.
  const std = { route: NAV_ROUTE };
  const x = cockpitSender(
    std,
    { "L:XMLVAR_Baro1_ForcedToSTD": 1, "KOHLSMAN SETTING MB:1": 1013.25 },
    ["K:BAROMETRIC"],
  );
  await poll(x.s);
  assert.match(x.s.setupStatus.get(), /; not taken: QNH$/);
  // Nor KOHLSMAN_SET, which the G3000 would pass to the sim's altimeter
  // on STD: see qnhSet.
  assert.ok(!x.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  assert.ok(
    x.s.setupLines
      .get()
      .includes(
        "Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)",
      ),
  );
  // The L:var left on, e.g. by another aircraft, with the altimeter at
  // the QNH: taken.
  const left = { route: NAV_ROUTE };
  const z = cockpitSender(left, {
    "L:XMLVAR_Baro1_ForcedToSTD": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
  });
  await poll(z.s);
  assert.ok(
    z.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );
  const off = { route: NAV_ROUTE };
  const y = cockpitSender(off, { "KOHLSMAN SETTING MB:1": 1013.25 });
  Object.defineProperty(y.values, "L:XMLVAR_Baro1_ForcedToSTD", {
    get: () => (y.values["KOHLSMAN SETTING MB:1"] === 1013.25 ? 1 : 0),
  });
  await poll(y.s);
  assert.ok(
    y.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );

  const none = { route: NAV_ROUTE };
  const w = cockpitSender(none, { "SEA LEVEL PRESSURE": 0 });
  await poll(w.s);
  assert.ok(
    w.s.setupLines
      .get()
      .includes("QNH not set: no sea-level pressure from the sim"),
  );
});

/**
 * The box of cockpitSender's at the airport code, at EDAA's place, its
 * facility with more, of the route route: NAV_ROUTE without one.
 */
function qnhBox(code, more, route) {
  return {
    route: route || NAV_ROUTE,
    facilities: [
      Object.assign({}, NAV_FACILITIES[0], simFac("A", code, 50, 7), more),
    ].concat(NAV_FACILITIES.slice(1)),
  };
}

/**
 * What the set-up at the airport code, see qnhBox, of a sea-level
 * pressure of hpa sets and says of the QNH, of o: in an aircraft that
 * doesn't take the key events in o.ignores, of o.values besides, its
 * facility with o.fac, the box with o.box, o.before given the sender
 * before the set-up: { line, set, got, status }, set the QNH's key
 * events and the G3000's preselect, in order.
 */
async function qnhAt(code, hpa, o = {}) {
  const box = Object.assign(qnhBox(code, o.fac), o.box);
  const t = cockpitSender(
    box,
    Object.assign({ "SEA LEVEL PRESSURE": hpa }, o.values),
    o.ignores,
  );
  const set = [];
  const preselect = "L:XMLVAR_Baro1_SavedPressure";
  Object.defineProperty(t.values, preselect, {
    set: (v) => {
      set.push([preselect, v]);
    },
  });
  if (o.before) {
    o.before(t);
  }
  await poll(t.s);
  return {
    line: t.s.setupLines.get().find((l) => /QNH/.test(l)),
    set: t.all
      .filter(([event]) => /KOHLSMAN|BAROMETRIC/.test(event))
      .concat(set),
    got: t.values["KOHLSMAN SETTING MB:1"],
    status: t.s.setupStatus.get(),
  };
}

test("cockpit set-up: the QNH rounded down, in whole hPa or 0.01 inHg as the field gives it, set and told as one", async () => {
  // As the G1000 NXi shows 1028.6 hPa: 1028, never 1029.
  const down = await qnhAt("EDMK", 1028.6);
  assert.equal(
    down.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.deepEqual(plain(down.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(down.got, 1028);
  assert.match(down.status, /, QNH 1028, /);
  // Whole already, also a hair below as a float may read.
  for (const hpa of [1028, 1027.9999]) {
    const whole = await qnhAt("EDMK", hpa);
    assert.equal(
      whole.line,
      "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
    );
    assert.equal(whole.got, 1028);
  }
  // At a field that gives it in inHg: to 0.01 inHg, set as exactly that,
  // so that an inHg display shows 29.92 of the standard 1013.25 hPa.
  const k = await qnhAt("KAAA", 1013.25);
  assert.equal(
    k.line,
    "Altimeter set to QNH 29.92 inHg: the sim's sea-level pressure",
  );
  assert.deepEqual(plain(k.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", Math.round(29.92 * 33.8639 * 16)],
  ]);
  assert.equal(k.got, Math.round(29.92 * 33.8639 * 16) / 16);
  assert.equal((k.got / 33.8639).toFixed(2), "29.92");
  assert.match(k.status, /, QNH 29\.92, /);
  // A hair below 29.92 inHg, as a float may read: 29.92.
  const hair = await qnhAt("KAAA", 1013.2078879999);
  assert.match(hair.line, /QNH 29\.92 inHg/);
  // Of the sim's own hPa of an inHg, also as a 32-bit float: every
  // hundredth as itself.
  for (const perInHg of [33.8638864, 33.86389]) {
    for (const inHg of ["28.00", "29.91", "29.92", "30.00", "31.49"]) {
      const exact = Math.fround(Number(inHg) * perInHg);
      const { line } = await qnhAt("KAAA", exact);
      assert.equal(
        line,
        "Altimeter set to QNH " + inHg + " inHg: the sim's sea-level pressure",
      );
    }
  }
  // Down, also in Canada; by the sim's region where the ident is no ICAO
  // code, e.g. a US field's; in hPa where neither is of one.
  const c = await qnhAt("CYOW", 1028.6);
  assert.equal(
    c.line,
    "Altimeter set to QNH 30.37 inHg: the sim's sea-level pressure",
  );
  const lid = await qnhAt("1G4", 1028.6, { fac: { region: "K2" } });
  assert.match(lid.line, /QNH 30\.37 inHg/);
  for (const code of [
    "PHNL",
    "PAFA",
    "MMMX",
    "RJTT",
    "TJSJ",
    "MZBZ",
    "MYNN",
    // American Samoa's and Palmyra's, of prefixes shared with others.
    "NSTU",
    "NSFQ",
    "NSAS",
    "PLPA",
  ]) {
    const inHg = await qnhAt(code, 1028.6);
    assert.match(inHg.line, /QNH 30\.37 inHg/);
  }
  for (const [code, region] of [
    ["1G4", ""],
    ["RKSI", ""],
    ["MGGT", ""],
    ["MRLB", ""],
    ["PLCH", ""],
    ["NSFA", ""],
    ["EKCH", "K2"],
  ]) {
    const hpa = await qnhAt(code, 1028.6, { fac: { region } });
    assert.match(hpa.line, /QNH 1028 hPa/);
  }
  // Without a code or a region, by its place; with one, by that.
  for (const [code, region, lat, lon, told] of [
    ["1G4", "", 36, -113.8, "30.37 inHg"],
    ["CEZ3", "", 53.4, -113.1, "30.37 inHg"],
    ["1G4", "", 47, 8, "1028 hPa"],
    ["1G4", "ED", 36, -113.8, "1028 hPa"],
  ]) {
    const { line } = await qnhAt(code, 1028.6, {
      fac: { region, lat, lon },
      values: { "PLANE LATITUDE": lat, "PLANE LONGITUDE": lon },
      box: {
        route: Object.assign({}, NAV_ROUTE, {
          points: NAV_ROUTE.points.map((p, i) =>
            i === 0 ? Object.assign({}, p, { lat, lon }) : p,
          ),
        }),
      },
    });
    assert.equal(
      line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
  }
  // The sim doesn't find the departure: by the route's code of it.
  for (const [code, told] of [
    ["KAAA", "30.37 inHg"],
    ["EDAA", "1028 hPa"],
  ]) {
    const { line } = await qnhAt("XXXX", 1028.6, {
      box: {
        route: Object.assign({}, NAV_ROUTE, {
          airports: [code, "EDBB"],
        }),
        facilities: NAV_FACILITIES.slice(1),
      },
    });
    assert.equal(
      line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
  }
  // One without a code, as openAIP names a field MSFS lacks: by its place,
  // not by the ident of the route's point, made of the field's name.
  for (const [name, lat, lon, told] of [
    ["KEHL", 48, 8, "1028 hPa"],
    ["CARK", 54.16, -2.96, "1028 hPa"],
    ["DALE", 36, -113.8, "30.37 inHg"],
  ]) {
    const { line } = await qnhAt("XXXX", 1028.6, {
      values: { "PLANE LATITUDE": lat, "PLANE LONGITUDE": lon },
      box: {
        route: Object.assign({}, NAV_ROUTE, {
          airports: ["", "EDBB"],
          points: NAV_ROUTE.points.map((p, i) =>
            i === 0 ? Object.assign({}, p, { lat, lon, ident: name, name }) : p,
          ),
        }),
        facilities: NAV_FACILITIES.slice(1),
      },
    });
    assert.equal(
      line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
      name,
    );
  }
  // Out of range, as it would be told: not set at all.
  const top = await qnhAt("EDMK", 1100.9);
  assert.match(top.line, /^Altimeter set to QNH 1100 hPa/);
  for (const [code, hpa, told] of [
    ["EDMK", 1101, "1101 hPa"],
    ["EDMK", 899.9, "899 hPa"],
    ["KAAA", 1101, "32.51 inHg"],
    ["KAAA", 899.9, "26.57 inHg"],
  ]) {
    const out = await qnhAt(code, hpa);
    assert.deepEqual(plain(out.set), []);
    assert.equal(
      out.line,
      "QNH not set: the sim's sea-level pressure of " +
        told +
        " is out of range",
    );
    assert.equal(out.got, 1013.25);
  }
});

test("cockpit set-up: the QNH of an aircraft that takes BAROMETRIC alone, or no BAROMETRIC, and on STD", async () => {
  // It holds the sim's pressure: taken, the line and the summary saying
  // what it shows where that isn't the QNH told.
  const near = await qnhAt("EDMK", 1018.2, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    near.line,
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
  );
  const far = await qnhAt("EDMK", 1028.6, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(far.got, 1028.6);
  assert.equal(
    far.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure (taken as 1029 hPa)",
  );
  assert.match(far.status, /, QNH 1029, /);
  const k = await qnhAt("KAAA", 1013.6, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    k.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure",
  );
  const kFar = await qnhAt("KAAA", 1014.1, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    kFar.line,
    "Altimeter set to QNH 29.94 inHg: the sim's sea-level pressure (taken as 29.95 inHg)",
  );
  assert.match(kFar.status, /, QNH 29\.95, /);
  // Set by the G1000 NXi of its setting in inHg to 0.01, as it leaves
  // STD: 1028 hPa as 30.36 inHg, 1028.11 hPa, taken as set.
  const nxi = await qnhAt("EDMK", 1028.6, {
    before: (t) => {
      Object.defineProperty(t.values, "K:KOHLSMAN_SET", {
        set: () => {
          t.values["KOHLSMAN SETTING MB:1"] = 30.36 * 33.8639;
        },
      });
    },
  });
  assert.equal(
    nxi.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.match(nxi.status, /, QNH 1028, /);
  // BAROMETRIC refused: no KOHLSMAN_SET after it.
  const box = { route: NAV_ROUTE, refused: ["K:BAROMETRIC"] };
  const r = cockpitSender(box);
  await poll(r.s);
  assert.ok(!r.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  assert.match(r.s.setupStatus.get(), /; not taken: QNH$/);
  // On STD, as WT's G3000 with its baro preselect stays: the preselect
  // set to the QNH told, as WT's G3000 sets it, never KOHLSMAN_SET.
  const std = {
    "L:XMLVAR_Baro1_ForcedToSTD": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
  };
  const g = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
  });
  assert.deepEqual(plain(g.set), [
    ["K:BAROMETRIC", 0],
    ["L:XMLVAR_Baro1_SavedPressure", 1028 * 16],
  ]);
  assert.equal(
    g.line,
    "Altimeter QNH 1028 hPa not taken by this aircraft (the altimeter is on STD)",
  );
  const gk = await qnhAt("KAAA", 1013.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
  });
  assert.deepEqual(plain(gk.set), [
    ["K:BAROMETRIC", 0],
    ["L:XMLVAR_Baro1_SavedPressure", Math.round(29.93 * 33.8639 * 16)],
  ]);
  // A QNH that reads as the standard pressure, on STD, is taken as it
  // is, also of a flag left on by another aircraft in one that takes
  // BAROMETRIC: never held on STD.
  for (const [code, ignores, told] of [
    ["KAAA", ["K:BAROMETRIC"], "29.92 inHg"],
    ["KAAA", [], "29.92 inHg"],
    ["EDMK", ["K:BAROMETRIC"], "1013 hPa"],
    ["EDMK", [], "1013 hPa"],
  ]) {
    const isa = await qnhAt(code, 1013.25, { ignores, values: std });
    assert.equal(
      isa.line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
    assert.doesNotMatch(isa.status, /not taken/);
  }
  // Also of any pressure that rounds down to it, held on STD.
  for (const [code, hpa, told] of [
    ["EDMK", 1013, "1013 hPa"],
    ["EDMK", 1013.6, "1013 hPa"],
    ["EDMK", 1013.9, "1013 hPa"],
    ["KAAA", 1013.5, "29.92 inHg"],
  ]) {
    const near = await qnhAt(code, hpa, {
      ignores: ["K:BAROMETRIC"],
      values: std,
    });
    assert.equal(
      near.line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
    assert.doesNotMatch(near.status, /not taken/);
  }
  // The flag left on by another aircraft, in one that takes BAROMETRIC,
  // the pressure near the standard one: set to the QNH, never on STD.
  for (const [hpa, told] of [
    [1013.1, "29.91"],
    [1013.15, "29.91"],
    [1013.4, "29.92"],
  ]) {
    const flag = await qnhAt("KAAA", hpa, { values: std });
    assert.equal(
      flag.line,
      "Altimeter set to QNH " + told + " inHg: the sim's sea-level pressure",
    );
    const raw = Math.round(Number(told) * 33.8639 * 16);
    assert.deepEqual(plain(flag.set), [
      ["K:BAROMETRIC", 0],
      ["K:KOHLSMAN_SET", raw],
    ]);
    assert.equal(flag.got, raw / 16);
    assert.doesNotMatch(flag.status, /not taken/);
  }
  // Started over during the wait: the preselect not set of the set-up
  // before.
  const waits = Object.assign(qnhBox("EDMK"), {
    timers: [15000, 1000, 2000],
    caught: {},
  });
  const over = cockpitSender(
    waits,
    Object.assign({ "SEA LEVEL PRESSURE": 1028.6 }, std),
    ["K:BAROMETRIC"],
  );
  const preselects = [];
  Object.defineProperty(over.values, "L:XMLVAR_Baro1_SavedPressure", {
    set: (v) => {
      preselects.push(v);
    },
  });
  await poll(over.s);
  assert.equal(typeof waits.caught[500], "function");
  over.s.setup.startOver();
  waits.caught[500]();
  await settle();
  assert.deepEqual(preselects, []);
  assert.ok(!over.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  // An altimeter that leaves STD after BAROMETRIC, slower, as MSFS's own
  // gauges may: KOHLSMAN_SET after the wait, BARO_WAIT_MS by the clock,
  // not at once.
  /** @type {number[]} */
  const at = [];
  const slow = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
    box: { advance: [500] },
    before: (t) => {
      const sent = Object.getOwnPropertyDescriptor(t.values, "K:BAROMETRIC");
      Object.defineProperty(t.values, "K:BAROMETRIC", {
        set: (v) => {
          at.push(t.clock.now);
          sent.set(v);
        },
      });
      Object.defineProperty(t.values, "L:XMLVAR_Baro1_ForcedToSTD", {
        get: () => (at.length > 0 && t.clock.now < at[0] + 500 ? 1 : 0),
      });
    },
  });
  assert.deepEqual(plain(slow.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(slow.got, 1028);
});

test("cockpit set-up: the QNH of an altimeter of whole hPa is taken, as it shows it", async () => {
  const whole = (event) => (t) => {
    const sent = Object.getOwnPropertyDescriptor(t.values, event);
    Object.defineProperty(t.values, event, {
      set: (v) => {
        sent.set(v);
        const name = "KOHLSMAN SETTING MB:1";
        t.values[name] = Math.round(t.values[name]);
      },
    });
  };
  // 29.93 inHg, 1013.56 hPa, kept as 1014.
  const inHg = await qnhAt("KAAA", 1013.6, {
    before: whole("K:KOHLSMAN_SET"),
  });
  assert.equal(inHg.got, 1014);
  assert.equal(
    inHg.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure (taken as 29.94 inHg)",
  );
  assert.doesNotMatch(inHg.status, /not taken/);
  // One that takes BAROMETRIC alone, 1028.6 hPa as 1029.
  const alone = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:KOHLSMAN_SET"],
    before: whole("K:BAROMETRIC"),
  });
  assert.equal(alone.got, 1029);
  assert.equal(
    alone.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure (taken as 1029 hPa)",
  );
  assert.doesNotMatch(alone.status, /not taken/);
  // One that rounds down, to whole hPa or 0.01 inHg: shown as told, it is
  // said so.
  const down = (to) => (t) => {
    const sent = Object.getOwnPropertyDescriptor(t.values, "K:KOHLSMAN_SET");
    Object.defineProperty(t.values, "K:KOHLSMAN_SET", {
      set: (v) => {
        sent.set(v);
        t.values["KOHLSMAN SETTING MB:1"] = to;
      },
    });
  };
  const hpa = await qnhAt("KAAA", 1013.6, { before: down(1013) });
  assert.equal(
    hpa.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure (taken as 29.91 inHg)",
  );
  assert.doesNotMatch(hpa.status, /not taken/);
  const hundredth = await qnhAt("EDMK", 1028.6, {
    before: down(30.35 * 33.8639),
  });
  assert.equal(
    hundredth.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.match(hundredth.status, /, QNH 1028, /);
});

test("cockpit set-up: the QNH read again, at the sim's pressure or set again, as the altimeter shows it", async () => {
  const MB = "KOHLSMAN SETTING MB:1";
  const start = async (ignores) => {
    const box = Object.assign(qnhBox("EDMK"), {
      timers: [15000, 1000, 2000, 500],
      caught: {},
    });
    const t = cockpitSender(box, { "SEA LEVEL PRESSURE": 1028.6 }, ignores);
    await poll(t.s);
    const again = async () => {
      box.caught[10000]();
      await settle();
    };
    const line = () => t.s.setupLines.get().find((l) => /QNH/.test(l));
    return { t, again, line };
  };
  const told = "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure";
  // The pilot's B key, then taxiing: the QNH all the same, as shown.
  const b = await start();
  assert.equal(b.line(), told);
  b.t.values[MB] = 1028.6;
  b.t.values["GROUND VELOCITY"] = 12;
  await b.again();
  assert.equal(b.line(), told + " (taken as 1029 hPa)");
  assert.match(b.t.s.setupStatus.get(), /, QNH 1029, /);
  assert.doesNotMatch(b.t.s.setupStatus.get(), /not taken/);

  // Put back while booting, after KOHLSMAN_SET was dropped: set again,
  // the summary as it shows now.
  const ignores = ["K:KOHLSMAN_SET"];
  const c = await start(ignores);
  assert.match(c.t.s.setupStatus.get(), /, QNH 1029, /);
  ignores.pop();
  c.t.values[MB] = 1013.25;
  await c.again();
  await c.again();
  assert.equal(c.t.values[MB], 1028);
  assert.equal(c.line(), told + " (set again after it changed to 1013 hPa)");
  assert.match(c.t.s.setupStatus.get(), /, QNH 1028, /);
});

test("cockpit set-up: the QNH set also where the sim doesn't answer BAROMETRIC in time", async () => {
  const late = await qnhAt("EDMK", 1028.6, {
    box: {
      late: ["K:BAROMETRIC"],
      timers: [15000, 1000, 2000, 500, 10000],
    },
  });
  assert.deepEqual(plain(late.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(late.got, 1028);
  assert.equal(
    late.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
});

test("cockpit set-up: the QNH of a route that starts at no airport, in hPa, also in the US", async () => {
  for (const [lat, lon] of [
    [50, 7],
    [40, -100],
  ]) {
    // From a reporting point, the sim's airports none of it: by
    // NAV_ROUTE's legs, moved there.
    const box = {
      route: Object.assign({}, NAV_ROUTE, {
        points: NAV_ROUTE.points.map((p, i) =>
          Object.assign(
            {},
            p,
            { lat: p.lat - 50 + lat, lon: p.lon - 7 + lon },
            i === 0 ? { aerodrome: false, type: "ReportingPoint" } : {},
          ),
        ),
      }),
      facilities: NAV_FACILITIES.filter((f) => f.icao[0] !== "A"),
    };
    const t = cockpitSender(box, {
      "SEA LEVEL PRESSURE": 1028.6,
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
    });
    await poll(t.s);
    const where = lat + ", " + lon;
    assert.ok(
      t.s.setupLines
        .get()
        .includes(
          "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
        ),
      where + ": " + t.s.setupLines.get().join("\n"),
    );
    assert.deepEqual(
      plain(t.all).filter(([event]) => event === "K:KOHLSMAN_SET"),
      [["K:KOHLSMAN_SET", 1028 * 16]],
      where,
    );
  }
});

test("cockpit set-up: a BAROMETRIC answered late, after the set-up ended, sets no QNH of its own after it", async () => {
  // Every key event's wait for the sim's answer, AP_SET_MS, kept.
  /** @type {(() => void)[]} */
  const waits = [];
  const caught = {};
  Object.defineProperty(caught, "10000", {
    set: (fn) => {
      waits.push(fn);
    },
  });
  const box = Object.assign(qnhBox("EDMK"), {
    late: ["K:BAROMETRIC"],
    timers: [15000, 1000, 2000, 500],
    caught,
  });
  const t = cockpitSender(box, {
    "SEA LEVEL PRESSURE": 1028.6,
    "KOHLSMAN SETTING MB:2": 1013.25,
  });
  const preselects = [];
  Object.defineProperty(t.values, "L:XMLVAR_Baro1_SavedPressure", {
    set: (v) => {
      preselects.push(v);
    },
  });
  await poll(t.s);
  // Waiting for the sim's answer to BAROMETRIC, which set the altimeter.
  assert.ok(t.all.some(([event]) => event === "K:BAROMETRIC"));
  assert.equal(t.values["KOHLSMAN SETTING MB:1"], 1028.6);
  // Started over, e.g. by a tap on Send of another route, then no answer
  // in time.
  t.s.setup.startOver();
  for (const wait of waits.splice(0)) {
    wait();
  }
  await settle();
  assert.ok(
    t.logged.error.includes(
      "[SkyDemonConnect] K:BAROMETRIC: no answer in 10 s",
    ),
  );
  assert.ok(!t.all.some(([event]) => /KOHLSMAN/.test(event)));
  assert.deepEqual(preselects, []);
  assert.equal(t.values["KOHLSMAN SETTING MB:1"], 1028.6);
  assert.equal(t.values["KOHLSMAN SETTING MB:2"], 1013.25);
});

test("cockpit set-up: the QNH on the other altimeters too, where KOHLSMAN_SET sets the first only", async () => {
  // What altimeter o.index, 2 without, got by its index, and what it held
  // after BAROMETRIC, which sets it with both true, o.slow ms later, in an
  // aircraft of o, see qnhAt.
  const second = async (both, o = {}) => {
    const SECOND = "KOHLSMAN SETTING MB:" + (o.index || 2);
    const calls = [];
    let held = NaN;
    const a = await qnhAt(
      "EDMK",
      1028.6,
      Object.assign({}, o, {
        values: Object.assign({ [SECOND]: 1013.25 }, o.values),
        box: {
          advance: [500],
          globals: {
            RegisterViewListener: (name, ready) => {
              calls.push(name);
              ready();
            },
            Coherent: {
              call: (...args) => {
                calls.push(args);
                return o.fails
                  ? Promise.reject(new Error("no listener"))
                  : Promise.resolve();
              },
            },
          },
        },
        before: (t) => {
          const sent = Object.getOwnPropertyDescriptor(
            t.values,
            "K:BAROMETRIC",
          );
          Object.defineProperty(t.values, "K:BAROMETRIC", {
            set: (v) => {
              sent.set(v);
              if (both) {
                const at = t.clock.now + (o.slow || 0);
                Object.defineProperty(t.values, SECOND, {
                  get: () =>
                    t.clock.now >= at
                      ? t.values["SEA LEVEL PRESSURE"]
                      : 1013.25,
                });
              }
              held = t.values[SECOND];
            },
          });
        },
      }),
    );
    return { calls: plain(calls), held, line: a.line };
  };
  const told = "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure";
  const one = await second(true);
  assert.equal(one.held, 1028.6);
  assert.deepEqual(one.calls, [
    "JS_LISTENER_KEYEVENT",
    ["TRIGGER_KEY_EVENT", "KOHLSMAN_SET", false, 1028 * 16, 2, 0],
  ]);
  assert.equal(one.line, told);
  // Never fails, where the sim refuses it.
  assert.equal((await second(true, { fails: true })).line, told);
  // Also one the sim has set only a moment later.
  const slow = await second(true, { slow: 500 });
  assert.equal(slow.held, 1013.25);
  assert.deepEqual(slow.calls, one.calls);
  // The standby one too, where the first stays on STD, as a G3000's.
  const std = await second(true, {
    index: 3,
    ignores: ["K:BAROMETRIC"],
    values: { "L:XMLVAR_Baro1_ForcedToSTD": 1 },
  });
  assert.deepEqual(std.calls, [
    "JS_LISTENER_KEYEVENT",
    ["TRIGGER_KEY_EVENT", "KOHLSMAN_SET", false, 1028 * 16, 3, 0],
  ]);
  assert.match(
    std.line,
    /not taken by this aircraft \(the altimeter is on STD/,
  );
  // Not one BAROMETRIC left as it was, nor where the first didn't take
  // KOHLSMAN_SET.
  assert.deepEqual((await second(false)).calls, []);
  const alone = await second(true, { ignores: ["K:KOHLSMAN_SET"] });
  assert.deepEqual(alone.calls, []);
});

// The COWS DA40's standby altimeter, in inHg.
const STANDBY = "L:KOHLSMAN SETTING HG:2";

test("cockpit set-up: the QNH on the COWS DA40's standby altimeter too, in inHg", async () => {
  // What the standby one, of o.values, has after the set-up at code, of
  // a sea-level pressure of hpa, and what was logged as an error.
  const standby = async (code, hpa, o) => {
    let t;
    const { line } = await qnhAt(code, hpa, {
      ...o,
      before: (u) => {
        t = u;
      },
    });
    return { got: t.values[STANDBY], line, errors: t.logged.error };
  };
  const at = (inHg) => ({ values: { [STANDBY]: inHg } });
  // To its knob's step, whatever it held, as the first.
  for (const held of [28, 29.5, 29.92, 31.5]) {
    const hpa = await standby("EDMK", 1018.6, at(held));
    assert.equal(hpa.got, 30.06);
    assert.equal(
      hpa.line,
      "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    );
    assert.deepEqual(hpa.errors, []);
    assert.equal((await standby("KAAA", 1013.25, at(held))).got, 29.92);
  }
  // At 0 yet, as its knob wasn't turned: by the aircraft's TITLE.
  for (const TITLE of ["COWS DA40 NG", "Diamond DA-40 XLS"]) {
    const zero = await standby("EDMK", 1018.6, { values: { TITLE } });
    assert.equal(zero.got, 30.06);
  }
  // Another aircraft's untouched.
  const other = { TITLE: "Cessna Skyhawk G1000", "KOHLSMAN SETTING MB:2": 1 };
  assert.equal(
    (await standby("EDMK", 1018.6, { values: other })).got,
    undefined,
  );
  assert.equal((await standby("EDMK", 1018.6, at(2992))).got, 2992);
  // As far as it can show, else left as it is.
  for (const [hpa, got] of [
    [28 * 33.8639, 28],
    [31.5 * 33.8639, 31.5],
    [27.99 * 33.8639, 29.5],
    [31.51 * 33.8639, 29.5],
  ]) {
    assert.equal((await standby("KAAA", hpa, at(29.5))).got, got);
  }
  // Not where the first didn't take the QNH, or only the sim's pressure,
  // nor where it is on STD, also of a QNH that reads as that.
  for (const ignores of [
    ["K:BAROMETRIC", "K:KOHLSMAN_SET"],
    ["K:KOHLSMAN_SET"],
  ]) {
    const not = await standby("EDMK", 1018.6, { ...at(29.5), ignores });
    assert.equal(not.got, 29.5);
  }
  for (const hpa of [1028.6, 1013.25]) {
    const std = await standby("KAAA", hpa, {
      ignores: ["K:BAROMETRIC"],
      values: {
        [STANDBY]: 29.5,
        "L:XMLVAR_Baro1_ForcedToSTD": 1,
        "KOHLSMAN SETTING MB:1": 1013.25,
      },
    });
    assert.equal(std.got, 29.5);
  }
  // Not taken: only logged.
  const refused = await standby("EDMK", 1018.6, {
    ...at(29.5),
    box: { refused: [STANDBY] },
  });
  assert.equal(refused.got, 29.5);
  assert.match(refused.line, /^Altimeter set to QNH 1018 hPa: [^(]*$/);
  assert.ok(
    refused.errors.includes(
      "[SkyDemonConnect] cockpit set-up: standby altimeter not set to 30.06 inHg: at 29.5",
    ),
  );
  // Nor where the COWS DA40 doesn't show it, as a write that went to the
  // sim's altimeter 2 reads back from there; in another DA40, where only
  // an earlier aircraft kept what it shows, nothing is told.
  const SHOWN = "L:STATE_BARO2";
  const shows = async (TITLE, shown) =>
    (
      await standby("EDMK", 1018.6, {
        values: { [STANDBY]: 29.5, TITLE, [SHOWN]: shown },
        box: { timers: [15000, 1000, 2000, 500] },
      })
    ).errors;
  assert.deepEqual(plain(await shows("DA40-XLS Ribbon 2", 29.5)), [
    "[SkyDemonConnect] cockpit set-up: standby altimeter not set to 30.06 inHg: at 29.5 as the aircraft shows it",
  ]);
  assert.deepEqual(plain(await shows("DA40-NG White", 30.06)), []);
  assert.deepEqual(plain(await shows("DA40-NG Asobo", 29.5)), []);
  // It may show it only a moment later.
  let slow;
  const looks = [29.5, 30.06];
  await qnhAt("EDMK", 1018.6, {
    values: { [STANDBY]: 29.5, TITLE: "DA40-NG White" },
    box: { timers: [15000, 1000, 2000, 500] },
    before: (t) => {
      slow = t;
      Object.defineProperty(t.values, SHOWN, { get: () => looks.shift() });
    },
  });
  assert.deepEqual(looks, []);
  assert.deepEqual(plain(slow.logged.error), []);
});

test("cockpit set-up: the COWS DA40's standby altimeter not set once the set-up ended, set again and kept with the first", async () => {
  const values = { "SEA LEVEL PRESSURE": 1018.6, [STANDBY]: 29.5 };
  // Started over while it waits for the first to have the QNH.
  const waits = Object.assign(qnhBox("EDMK"), {
    timers: [15000, 1000, 2000],
    caught: {},
  });
  const over = cockpitSender(waits, values);
  await poll(over.s);
  assert.equal(over.values["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(typeof waits.caught[500], "function");
  over.s.setup.startOver();
  waits.caught[500]();
  await settle();
  assert.equal(over.values[STANDBY], 29.5);

  // The first put back by the aircraft, and the standby one with it.
  const back = Object.assign(qnhBox("EDMK"), {
    timers: [15000, 1000, 2000, 500],
    caught: {},
  });
  const t = cockpitSender(back, values);
  await poll(t.s);
  assert.equal(t.values[STANDBY], 30.06);
  t.values["KOHLSMAN SETTING MB:1"] = 1013.25;
  t.values[STANDBY] = 29.92;
  back.caught[10000]();
  await settle();
  assert.equal(t.values["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(t.values[STANDBY], 30.06);

  // Set without a route, then both by the pilot: kept as the route comes.
  const box = Object.assign(qnhBox("EDMK", {}, FAR_OLD_ROUTE), {
    timers: [15000, 1000, 2000, 500],
    caught: {},
  });
  const u = cockpitSender(box, values);
  await poll(u.s);
  assert.equal(u.values[STANDBY], 30.06);
  await readAgain(box);
  u.values["KOHLSMAN SETTING MB:1"] = 1020;
  u.values[STANDBY] = 30.12;
  box.route = NAV_ROUTE;
  await poll(u.s);
  assert.equal(u.values["KOHLSMAN SETTING MB:1"], 1020);
  assert.equal(u.values[STANDBY], 30.12);
});

test("cockpit set-up: the QNH kept, put back and set again, said in the unit it is told in", async () => {
  // At a field of inHg, after the set-up without a route: the pilot's
  // own since stays, as the route's set-up says.
  const box = Object.assign(qnhBox("KAAA", {}, FAR_OLD_ROUTE), {
    timers: [15000, 1000, 2000, 500],
    caught: {},
  });
  const t = cockpitSender(box, { "SEA LEVEL PRESSURE": 1015.95 });
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "Altimeter set to QNH 30.00 inHg: the sim's sea-level pressure",
      ),
  );
  await readAgain(box);
  t.values["KOHLSMAN SETTING MB:1"] = 30.01 * 33.8639;
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "QNH 30.01 inHg stays, not set to 30.00 inHg: you changed it after the set-up",
      ),
    t.s.setupLines.get().join("\n"),
  );

  // Put back by the aircraft after the read back: set again, said so.
  const back = Object.assign(qnhBox("KAAA"), {
    timers: [15000, 1000, 2000, 500],
    caught: {},
  });
  const u = cockpitSender(back, { "SEA LEVEL PRESSURE": 1015.95 });
  await poll(u.s);
  u.values["KOHLSMAN SETTING MB:1"] = 30.01 * 33.8639;
  back.caught[10000]();
  await settle();
  back.caught[10000]();
  await settle();
  assert.ok(
    u.s.setupLines
      .get()
      .includes(
        "Altimeter set to QNH 30.00 inHg: the sim's sea-level pressure (set again after it changed to 30.01 inHg)",
      ),
    u.s.setupLines.get().join("\n"),
  );
});
