// Unit tests of the radios in the EFB app's cockpit set-up: the COM, NAV
// and ADF frequencies it tunes at the route's start, and the radios it
// listens to. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { app, simFac, poll } = require("./efb-helpers.js");
const {
  NAV_FACILITIES,
  NAV_ROUTE,
  cockpitSender,
  comEvents,
} = require("./efb-cockpit-helpers.js");

test("Sender: the set-up's NAV and ADF lines name the stations in full, the status line by ident", async () => {
  // MSFS's names, DR's a key of its texts. INN is named by the sim's
  // ident only, as SkyDemonConnect names it by MSFS's list, LEG by
  // openAIP, by its ident, of any case.
  const names = { INN: "INNSBRUCK", DR: "TT:NAV.DR", LEG: "LEGGEND" };
  const named = {
    1: { name: "INN", ident: "INN", nameFrom: "sim" },
    3: { name: "LEGEND", ident: "leg", nameFrom: "openaip" },
  };
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) => Object.assign({}, p, named[i])),
    }),
    facilities: NAV_FACILITIES.map((f) => {
      const id = f.icao.substring(7).trim();
      return names[id] ? Object.assign({}, f, { name: names[id] }) : f;
    }),
  };
  const { s } = cockpitSender(box);
  await poll(s);
  const lines = plain(
    s.setupLines.get().filter((l) => /^(NAV\d|ADF)( standby)? \d/.test(l)),
  );
  // Without the sim's Utils, a key is no name.
  assert.deepEqual(lines, [
    "NAV1 115.00 INN (INNSBRUCK): the route's first VOR",
    "NAV1 standby 112.30 LEG (LEGEND): the route's second VOR",
    "NAV2 112.30 LEG (LEGEND): the route's second VOR",
    "ADF standby 340.5 DR: the route's first NDB",
  ]);
  assert.match(s.setupStatus.get(), /, NAV INN\/LEG, ADF DR,/);
});

test("COM frequencies of the sim's airport data: those the radios tune, from 118 up to, not at, 137 MHz", () => {
  const { airportFrequencies, frequencyList } = app();
  const airport = Object.assign(simFac("A", "EDAA", 50, 7), {
    frequencies: [117.975, 118, 136.99, 137, 137.5].map((freqMHz) => ({
      type: 6,
      freqMHz,
      name: "",
    })),
  });
  assert.deepEqual(
    plain(airportFrequencies(airport).map((f) => f.mhz)),
    [118, 136.99],
  );
  assert.equal(
    frequencyList(airport),
    "EDAA's frequencies in the sim: Tower 118.000, Tower 136.990",
  );
});

test("Sender: the status line names the NAV radios' actives, and NAV2's course of its own", async () => {
  // INN, then SPR north of DR, LEG and WLD: NAV1 INN, its standby and
  // NAV2 SPR, NAV2's standby LEG; NAV2's course the leg's to SPR.
  const spr = Object.assign(simFac("V", "SPR", 50.3, 7.6), { freqMHz: 116.6 });
  const wld = Object.assign(simFac("V", "WLD", 50.1, 7.9), { freqMHz: 117.8 });
  const at = (f) => ({ lat: f.lat, lon: f.lon, type: "RadioAid" });
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points
        .slice(0, 3)
        .concat([at(spr)], NAV_ROUTE.points.slice(3, 4), [at(wld)])
        .concat(NAV_ROUTE.points.slice(4)),
    }),
    facilities: NAV_FACILITIES.concat([spr, wld]),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(
    plain(all).filter(([e]) => /^K:(NAV|VOR)/.test(e)),
    [
      ["K:VOR1_SET", 93],
      ["K:VOR2_SET", 15],
      ["K:NAV1_RADIO_SET_HZ", 115000000],
      ["K:NAV1_STBY_SET_HZ", 116600000],
      ["K:NAV2_RADIO_SET_HZ", 116600000],
      ["K:NAV2_STBY_SET_HZ", 112300000],
    ],
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS1 093, CRS2 015, QNH 1018, COM DEL/ATIS," +
      " NAV INN/SPR, ADF DR, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^NAV/.test(l))), [
    "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
    "NAV2 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W",
    "NAV1 115.00 INN: the route's first VOR",
    "NAV1 standby 116.60 SPR: the route's second VOR",
    "NAV2 116.60 SPR: the route's second VOR",
    "NAV2 standby 112.30 LEG: the route's third VOR",
  ]);
});

test("Sender: without a VOR to tune, the set-up's line says why of each radio aid", async () => {
  // INN with no frequency in the sim, LEG not there: a user waypoint by
  // SkyDemonConnect's name. The points after the first are those of the
  // EFB's lookup, the destination too.
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) =>
        i === 3 ? Object.assign({}, p, { ident: "LEG" }) : p,
      ),
    }),
    facilities: NAV_FACILITIES.filter((f) => !/LEG/.test(f.icao)).map((f) =>
      /INN/.test(f.icao) ? Object.assign({}, f, { freqMHz: 0 }) : f,
    ),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.ok(!all.some(([event]) => /^K:NAV\d_STBY/.test(event)));
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "NAV not set: point 2 INN: no frequency; point 4 LEG: loaded as a user waypoint",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: at a Tower with POZNAN INFORMATION, a FIS, for the area beyond it, as EPZG, the set-up tunes COM1 to both and COM2 to guard", async () => {
  // EPZG's frequencies in MSFS, as its log lists them: "Tower ZIELONA
  // GORA 118.755, Unicom POZNAN INFORMATION 126.300"; the FIS on
  // standby, VFR or not.
  for (const vfr of [true, false]) {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { vfr }),
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), {
          frequencies: [
            { type: 6, freqMHz: 118.755, name: "ZIELONA GORA" },
            { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
          ],
        }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s, all, values } = cockpitSender(box, {
      "COM STANDBY FREQUENCY:2": 124.325,
    });
    await poll(s);
    assert.deepEqual(comEvents(all), [
      ["K:COM2_RADIO_SET_HZ", 121500000],
      ["K:COM_RADIO_SET_HZ", 118755000],
      ["K:COM_STBY_RADIO_SET_HZ", 126300000],
    ]);
    assert.equal(values["COM ACTIVE FREQUENCY:1"], 118.755);
    assert.equal(values["COM STANDBY FREQUENCY:1"], 126.3);
    assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(values["COM STANDBY FREQUENCY:2"], 124.325);
    assert.deepEqual(
      plain(s.setupLines.get()).filter(
        (l) => /^COM\d /.test(l) && !l.includes(" receive "),
      ),
      [
        "COM2 guard 121.500",
        "COM1 Tower 118.755: EDAA's, of the sim's airport data",
        "COM1 standby FIS 126.300: EDAA's POZNAN INFORMATION, of the sim's airport data",
        "COM2 standby not set: no ATIS in the sim's airport data",
      ],
    );
    assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);
    // Only the key events the sim's stand-in takes.
    assert.deepEqual(
      Object.keys(values).filter((k) => /^[KH]:/.test(k)),
      [],
    );
  }
});

test("comFrequency: a COM value tunes its frequency by the 8.33 kHz channels' naming, the same frequency is one", () => {
  const { comFrequency, sameComFrequency, publishedChannel } = app();
  for (const [mhz, tunes] of [
    [135.155, 135.15],
    [135.15, 135.15],
    [118.755, 118.75],
    [121.855, 121.85],
    [132.13, 132.125],
    [135.16, 135.15 + 0.025 / 3],
    [135.165, 135.15 + 0.05 / 3],
    // No channel: itself.
    [135.17, 135.17],
  ]) {
    assert.ok(Math.abs(comFrequency(mhz) - tunes) < 1e-9, String(mhz));
  }
  assert.ok(sameComFrequency(135.15, 135.155));
  assert.ok(sameComFrequency(132.125, 132.13));
  assert.ok(!sameComFrequency(135.15, 135.16));
  assert.ok(!sameComFrequency(135.15, 135.17));
  // Within half a kHz only.
  assert.ok(sameComFrequency(121.5, 121.5004));
  assert.ok(!sameComFrequency(121.5, 121.502));
  assert.ok(!sameComFrequency(135.155, 135.1583));
  assert.equal(publishedChannel(135.15, [135.155, 135.15]), 135.155);
  assert.equal(publishedChannel(135.15, [135.15, 135.16]), 135.15);
});

test("Sender: at EDAQ, its Tower 135.150 and its FSS OPPIN 135.155 one station, the set-up tunes COM1 to its 8.33 kHz channel, no FIS on standby", async () => {
  // EDAQ's frequencies in MSFS, as its log lists them: "FSS OPPIN
  // 135.155, Tower Oppin Info 135.150", the published channel 135.155
  // of the frequency 135.150 MHz, listed twice.
  /** EDAA with frequencies, the others of NAV_FACILITIES. */
  const at = (frequencies) =>
    [Object.assign(simFac("A", "EDAA", 50, 7), { frequencies })].concat(
      NAV_FACILITIES.slice(1),
    );
  const box = {
    route: Object.assign({}, NAV_ROUTE, { vfr: true }),
    facilities: at([
      { type: 11, freqMHz: 135.155, name: "OPPIN" },
      { type: 6, freqMHz: 135.15, name: "Oppin Info" },
    ]),
  };
  const { s, all, values } = cockpitSender(box, {
    "COM STANDBY FREQUENCY:1": 122.8,
  });
  await poll(s);
  assert.deepEqual(comEvents(all), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 135155000],
  ]);
  assert.equal(values["COM ACTIVE FREQUENCY:1"], 135.155);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 122.8);
  assert.deepEqual(
    plain(s.setupLines.get()).filter(
      (l) => /^COM\d /.test(l) && !l.includes(" receive "),
    ),
    [
      "COM2 guard 121.500",
      "COM1 Tower 135.155: EDAA's, of the sim's airport data",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);

  // A real FIS on 135.155 beside a Tower on 135.150 is skipped too: the
  // Approach next. COM2's ATIS pair of one frequency, 123.125 and
  // 123.130, is one: the channel on the active, guard on standby.
  const t = cockpitSender({
    route: Object.assign({}, NAV_ROUTE, { vfr: true }),
    facilities: at([
      { type: 1, freqMHz: 123.125, name: "ARR ATIS" },
      { type: 1, freqMHz: 123.13, name: "DEP ATIS" },
      { type: 8, freqMHz: 120.4, name: "APPROACH" },
      { type: 6, freqMHz: 135.15, name: "TOWER" },
      { type: 3, freqMHz: 135.155, name: "LANGEN INFORMATION" },
    ]),
  });
  await poll(t.s);
  assert.deepEqual(comEvents(t.all), [
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 135155000],
    ["K:COM_STBY_RADIO_SET_HZ", 120400000],
  ]);
  assert.deepEqual(
    plain(t.s.setupLines.get()).filter(
      (l) => /^COM\d /.test(l) && !l.includes(" receive "),
    ),
    [
      "COM2 departure ATIS 123.130: EDAA's, of the sim's airport data",
      "COM2 standby guard 121.500",
      "COM1 Tower 135.155: EDAA's, of the sim's airport data",
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data",
    ],
  );
});

test("Sender: COM1's standby behind the Tower is the FIS first on a VFR route, the Approach first on an IFR one", async () => {
  const APP = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const TWR = { type: 6, freqMHz: 118.1, name: "TOWER" };
  const FSS = { type: 11, freqMHz: 124.4, name: "" };
  const of = ": EDAA's, of the sim's airport data";
  for (const [frequencies, vfr, line] of [
    [[APP, FSS, TWR], true, "COM1 standby FIS 124.400" + of],
    [[APP, FSS, TWR], false, "COM1 standby Approach 120.400" + of],
    // A field's "Info" isn't a FIS, nor is an ATIS named INFORMATION.
    [
      [
        { type: 3, freqMHz: 123.5, name: "INGOLSTADT INFO" },
        { type: 1, freqMHz: 125.9, name: "INFORMATION ATIS" },
        TWR,
      ],
      true,
      "COM1 standby Unicom 123.500" + of,
    ],
    // The FIS on the active, a UK AFIS's own: the next FIS.
    [
      [
        { type: 3, freqMHz: 123.5, name: "WELLESBOURNE INFORMATION" },
        { type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" },
      ],
      true,
      "COM1 standby FIS 124.600: EDAA's LONDON INFORMATION, of the sim's airport data",
    ],
    // A US FSS named RADIO isn't a FIS.
    [
      [{ type: 11, freqMHz: 122.2, name: "MCALESTER RADIO" }, APP, TWR],
      true,
      "COM1 standby Approach 120.400" + of,
    ],
    // Without a Tower, the field's own station goes active, not a FIS
    // listed before it, which goes on standby.
    [
      [
        { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
        { type: 3, freqMHz: 123.5, name: "XYZ RADIO" },
      ],
      true,
      "COM1 standby FIS 126.300: EDAA's POZNAN INFORMATION, of the sim's airport data",
    ],
  ]) {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { vfr }),
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s } = cockpitSender(box);
    await poll(s);
    assert.deepEqual(
      plain(s.setupLines.get()).filter((l) => l.startsWith("COM1 standby")),
      [line],
      JSON.stringify([frequencies, vfr]),
    );
  }
});

test("Sender: without an ATIS, guard goes on COM2's active also where its standby holds guard already, left as it is", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [{ type: 6, freqMHz: 118.1, name: "TOWER" }],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box, {
    "COM ACTIVE FREQUENCY:2": 124.325,
    "COM STANDBY FREQUENCY:2": 121.5,
  });
  await poll(s);
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(
    plain(s.setupLines.get()).filter(
      (l) => l.startsWith("COM2") && !l.includes(" receive "),
    ),
    [
      "COM2 guard 121.500",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);
  assert.deepEqual(
    Object.keys(values).filter((k) => /^[KH]:/.test(k)),
    [],
  );
});

test("Sender: each COM radio's receive on by its audio panel's button, the mic's radio too, never off", async () => {
  /** The receive and transmit events of all. */
  const receives = (all) =>
    plain(all).filter(([event]) => /RECEIVE|TRANSMIT/.test(event));
  // The mic on COM1, its button off, as a GMA 340 after the pilot
  // deselected it, COM RECEIVE on while it transmits: sent and taken,
  // the transmitter left as it is.
  {
    const box = { route: NAV_ROUTE };
    const { s, all, values } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE:1": 1,
      "COM RECEIVE EX1:1": 0,
      "COM RECEIVE EX1:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM1_RECEIVE_SELECT", 1]]);
    assert.equal(values["COM RECEIVE EX1:1"], 1);
    assert.equal(values["COM TRANSMIT:1"], 1);
    const lines = plain(s.setupLines.get());
    assert.ok(lines.includes("COM1 receive on"), lines.join("\n"));
    assert.ok(lines.includes("COM2 receive on"), lines.join("\n"));
  }
  // The mic on COM1, its button on: not sent, as an aircraft may take
  // it as a toggle, but taken.
  {
    const box = { route: NAV_ROUTE };
    const { s, all } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE EX1:1": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM2_RECEIVE_SELECT", 1]]);
    assert.ok(plain(s.setupLines.get()).includes("COM1 receive on"));
  }
  // EX1 not read: by COM RECEIVE, as the fallback reads it.
  {
    const box = { route: NAV_ROUTE };
    const { s, all } = cockpitSender(box, {
      "COM RECEIVE EX1:2": NaN,
      "COM RECEIVE:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM1_RECEIVE_SELECT", 1]]);
  }
  // EX1 not read, the mic on COM1: by COM RECEIVE alone, off sent and
  // taken, on, as it reads while the radio transmits, not sent.
  for (const [rx, want] of [
    [0, [["K:COM1_RECEIVE_SELECT", 1]]],
    [1, []],
  ]) {
    const box = { route: NAV_ROUTE };
    const { s, all, values } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE EX1:1": NaN,
      "COM RECEIVE:1": rx,
      "COM RECEIVE EX1:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), want, "COM RECEIVE:1 " + rx);
    // Read back by the fallback, which the key event set.
    assert.equal(values["COM RECEIVE:1"], 1);
    assert.ok(Number.isNaN(values["COM RECEIVE EX1:1"]));
    assert.equal(values["COM TRANSMIT:1"], 1);
    assert.ok(plain(s.setupLines.get()).includes("COM1 receive on"));
  }
});

test("Sender: the route's first point, no airport, is no navaid of the set-up, as for the route plugin", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: [{ lat: 50, lon: 7.05, type: "RadioAid" }].concat(
        NAV_ROUTE.points.slice(1),
      ),
    }),
    facilities: NAV_FACILITIES.concat([
      Object.assign(simFac("V", "STA", 50, 7.05), { freqMHz: 113.5, type: 1 }),
    ]),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.ok(
    plain(all).some(
      ([event, v]) => event === "K:NAV1_RADIO_SET_HZ" && v === 115000000,
    ),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim",
      ),
  );
});

test("Sender: cockpit set-up, a frequency the radio rounds to its own steps is taken, as it has it", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box);
  await poll(s);
  // A radio of 25 kHz channels: 121.855 as 121.850. COM2's changed
  // meanwhile, far off, is neither taken nor not, nor COM1's standby,
  // one 8.33 kHz channel on, off the 25 kHz steps.
  values["COM ACTIVE FREQUENCY:1"] = 121.85;
  values["COM ACTIVE FREQUENCY:2"] = 118;
  values["COM STANDBY FREQUENCY:1"] = 121.9083;
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes(
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
    ),
    lines.join("\n"),
  );
  assert.ok(
    lines.includes("COM2 ATIS 123.130: changed to 118.000 meanwhile"),
    lines.join("\n"),
  );
  assert.ok(
    lines.includes("COM1 standby Ground 121.900: changed to 121.908 meanwhile"),
    lines.join("\n"),
  );
  assert.match(s.setupStatus.get(), /COM DEL/);
  assert.doesNotMatch(s.setupStatus.get(), /not taken/);

  // Also where the radio was on that channel already.
  const on = { route: NAV_ROUTE, caught: {} };
  const t = cockpitSender(on, { "COM ACTIVE FREQUENCY:1": 121.85 });
  await poll(t.s);
  t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
  on.caught[2000]();
  await settle();
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
      ),
    t.s.setupLines.get().join("\n"),
  );
  assert.doesNotMatch(t.s.setupStatus.get(), /not taken/);
});
