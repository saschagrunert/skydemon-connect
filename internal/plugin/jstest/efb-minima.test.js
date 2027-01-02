// Unit tests of what the EFB app warns of by the weather: the crosswind
// against the pilot's limit, the altimeter against the QNH of the field on the
// way in, and its METAR below what VFR needs. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app } = require("./efb-helpers.js");

const spaced = (text) => plain(text).replace(/\u00a0/g, " ");

test("overCross: the steady wind, its gusts and its turns against the limit, which itself is none too many", () => {
  const { overCross, metarBlows, windAlong } = app();
  // On runway 26, 260° true.
  const says = (wind, limitKt = 12) => {
    const blows = metarBlows({ ident: "EDFE", text: "EDFE 151450Z " + wind });
    const along = blows && windAlong(blows, 260);
    const crossKt = along ? Math.round(along.cross) : null;
    return overCross({ crossKt }, 260, blows, limitKt);
  };
  assert.equal(says("35012KT"), "");
  assert.equal(says("35013KT"), "crosswind 13 kt right, over your 12");
  assert.equal(says("17014KT 9999"), "crosswind 14 kt left, over your 12");
  assert.equal(
    says("AUTO 17010G21KT", 15),
    "crosswind 10 kt left, 21 in gusts, over your 15",
  );
  assert.equal(says("26010G40KT"), "");
  // 7 m/s are 13.6 kt.
  assert.equal(says("35007MPS"), "crosswind 14 kt right, over your 12");
  // It turns through what is across, also over north.
  assert.equal(says("26014KT 230V290"), "");
  assert.equal(says("28014KT 250V350"), "crosswind up to 14 kt, over your 12");
  assert.equal(says("32014KT 320V010"), "crosswind up to 14 kt, over your 12");
  assert.equal(says("VRB04KT"), "");
  assert.equal(says("VRB08G20KT"), "crosswind up to 20 kt, over your 12");
  // Not known, or without a report, as of the wind at the aircraft.
  assert.equal(says("/////KT"), "");
  assert.equal(
    overCross({ crossKt: -13 }, null, null, 12),
    "crosswind 13 kt left, over your 12",
  );
  assert.equal(overCross({ crossKt: null }, 260, null, 12), "");
});

test("skyOf: the ceiling and the visibility of a METAR, not of its trend or remarks", () => {
  const { skyOf } = app();
  const says = (text) => {
    const { ceilingFt, sightM, sight, known } = skyOf({
      ident: "EDFE",
      text: "METAR EDFE 151450Z 24010KT " + text + " =",
    });
    return [ceilingFt, sightM && Math.round(sightM), spaced(sight), known];
  };
  assert.deepEqual(says("CAVOK 14/05 Q1018"), [null, 10000, "", true]);
  assert.deepEqual(says("9999 FEW005 SCT010 14/05 Q1018"), [
    null,
    9999,
    "9,999 m",
    true,
  ]);
  assert.deepEqual(says("3000 BR BKN020 OVC008CB VV/// 14/13 Q1018"), [
    800,
    3000,
    "3,000 m",
    false,
  ]);
  assert.deepEqual(says("0300 R25/0600 FG VV001 04/04 Q1018")[0], 100);
  assert.deepEqual(says("4000NDV 1500SW NSC Q1018 TEMPO 0800 BKN002"), [
    null,
    4000,
    "4,000 m",
    true,
  ]);
  assert.deepEqual(says("10SM CLR A2992 RMK AO2 OVC001"), [
    null,
    16093,
    "10 SM",
    true,
  ]);
  assert.deepEqual(says("1 1/2SM OVC012"), [1200, 2414, "1 1/2 SM", true]);
  assert.deepEqual(says("M1/4SM OVC000"), [0, 402, "under 1/4 SM", true]);
  assert.deepEqual(says("P6SM SKC"), [null, 9656, "6 SM", true]);
  // Not said, as by a station without the sensors.
  assert.deepEqual(says("//// ////// 14/05 Q1018"), [null, null, "", false]);
  assert.deepEqual(says("9999 ////// Q1018")[3], false);
});

const runway = {
  designation: "08-26",
  direction: 84,
  length: 1400,
  surface: 4,
  designatorCharPrimary: 0,
  designatorCharSecondary: 0,
};
const airport = (id, more) => ({
  icao: "A      " + id + " ",
  icaoStruct: { id },
  lat: 49.96,
  lon: 8.643,
  altitude: 117,
  runways: [runway],
  ...more,
});

/**
 * What metarWarnings tells in flight, 30 NM or less from the end of a VFR route
 * to EDFE, with the alternate EDFZ, whose METARs are text and other, the
 * altimeter at 1018 hPa: more changes values, the SimVars, field, the
 * destination's, metar, its FieldMetar, route, near, the fields near, and
 * levelFt, the flight level to fly.
 */
function warned(text, { other = "", ...more } = {}) {
  const scope = app(
    Object.assign(
      {
        "SIM ON GROUND": 0,
        "KOHLSMAN SETTING MB:1": 1018,
        "PLANE ALTITUDE": 3000,
      },
      more.values,
    ),
  );
  const fac = airport("EDFE", more.field);
  const of = (ident, said) =>
    said && {
      ...scope.stationMetar({ ident, name: "", text: said, m: 0 }),
      own: true,
    };
  const at = more.at || 1;
  const metars = [
    null,
    { ...of("EDFE", "EDFE 151450Z " + text), ...more.metar },
    of("EDFZ", other && "EDFZ 151450Z " + other),
  ];
  const looks = {
    places: [
      null,
      { name: "EDFE", fac, at: 1 },
      { name: "EDFZ", fac: airport("EDFZ"), at: 2 },
    ],
    metarOf: (p) => metars[p.at] || null,
    near: () => more.near || [1, 2],
  };
  const d = {
    route: {
      vfr: true,
      points: [{ lat: 49.96, lon: 8.643 }],
      alternate: { code: "EDFZ", lat: 49.97, lon: 8.15, levelFt: 0 },
      ...more.route,
    },
  };
  return plain(
    scope.metarWarnings(looks, d, { at, ident: "EDFE" }, more.levelFt || 0),
  ).map((w) => [spaced(w.text), spaced(w.more)]);
}

const FINE = "24010KT 9999 SCT045 14/05 ";

test("metarWarnings: the altimeter 2 hPa or more off the QNH near the field, in its unit, until the landing", () => {
  const says = (qnh, more) =>
    warned(FINE + qnh, more).map(([text, below]) => {
      assert.equal(text, below);
      return text;
    });
  assert.deepEqual(says("Q1018"), []);
  assert.deepEqual(says("Q1019"), []);
  assert.deepEqual(says("Q1017"), []);
  assert.deepEqual(says("Q1020"), [
    "Altimeter 1018 · EDFE 1020: reads 50 ft low",
  ]);
  assert.deepEqual(says("Q1012"), [
    "Altimeter 1018 · EDFE 1012: reads 160 ft high",
  ]);
  // Of another station's, by its name.
  assert.deepEqual(
    says("Q1012", { metar: { own: false, ident: "EDDF", m: 30000 } }),
    ["Altimeter 1018 · EDDF 1012: reads 160 ft high"],
  );
  assert.deepEqual(says("Q1012", { near: [] }), []);
  assert.deepEqual(says("Q1012", { values: { "SIM ON GROUND": 1 } }), []);
  // None in the sim, and none in the METAR.
  for (const none of [0, null, NaN]) {
    const values = { "KOHLSMAN SETTING MB:1": none };
    assert.deepEqual(says("Q1012", { values }), []);
  }
  assert.deepEqual(says(""), []);
  // On STD higher up, where a flight level may be flown, not yet.
  const std = (ft) => ({
    values: { "KOHLSMAN SETTING MB:1": 1013.25, "PLANE ALTITUDE": ft },
  });
  assert.deepEqual(says("Q1021", std(8000)), []);
  assert.deepEqual(says("Q1021", std(5000)), [
    "Altimeter 1013 · EDFE 1021: reads 210 ft low",
  ]);
  // Nor at the flight level its leg is planned at, until it is left.
  const level = (standard, hpa = 1013.25) => ({
    levelFt: 6500,
    values: {
      "KOHLSMAN SETTING MB:1": hpa,
      "PLANE ALTITUDE": 5000,
      "PRESSURE ALTITUDE": standard,
    },
  });
  assert.deepEqual(says("Q1021", level(6500)), []);
  assert.deepEqual(says("Q1021", level(6250)), []);
  assert.deepEqual(says("Q1021", level(8000)), []);
  for (const [told, standard, hpa] of [
    ["1013 · EDFE 1021: reads 210 ft low", 6240],
    ["1013 · EDFE 1021: reads 210 ft low", 0],
    ["1015 · EDFE 1021: reads 160 ft low", 6500, 1015],
  ]) {
    assert.deepEqual(says("Q1021", level(standard, hpa)), [
      "Altimeter " + told,
    ]);
  }
  // In inHg where the field has it so.
  const field = { icao: "A      KJFK ", icaoStruct: { id: "KJFK" } };
  assert.deepEqual(says("A3018", { field }), [
    "Altimeter 30.06 · EDFE 30.18: reads 110 ft low",
  ]);
  assert.deepEqual(says("A3010", { field }), []);
});

test("flightLevelFlown: the level of the leg flown, the last one's without, and of the way to the alternate, none for an altitude", () => {
  const { flightLevelFlown } = app();
  const d = {
    route: {
      id: "r",
      points: [
        { lat: 50, lon: 7, levelFt: 0 },
        { lat: 50, lon: 8, levelFt: 6500, flightLevel: true },
        { lat: 50, lon: 9, levelFt: 0 },
        { lat: 50, lon: 10, levelFt: 3000, flightLevel: false },
      ],
      alternate: { lat: 50, lon: 11, levelFt: 8500, flightLevel: true },
    },
  };
  const on = (legIndex, more) =>
    flightLevelFlown(d, { routeId: "r", legIndex, ...more });
  assert.deepEqual(
    [1, 2, 3].map((leg) => on(leg)),
    [6500, 6500, 0],
  );
  assert.equal(on(3, { alternate: { to: {} } }), 8500);
  assert.equal(on(3, { alternate: {} }), 0);
  assert.equal(on(null), 0);
  assert.equal(on(1, { routeId: "other" }), 0);
  assert.equal(flightLevelFlown(null, { routeId: "r", legIndex: 1 }), 0);
});

test("metarWarnings: a METAR below 1,500 ft or 5 km in a VFR flight, at any distance, with how the alternate is", () => {
  const LOW = "24010KT 9999 BKN008 14/05 Q1018";
  const far = { near: [] };
  assert.deepEqual(warned(FINE + "Q1018", far), []);
  assert.deepEqual(warned("24010KT 5000 OVC015 14/05 Q1018", far), []);
  assert.deepEqual(warned(LOW, { ...far, other: FINE }), [
    [
      "EDFE: ceiling 800 ft",
      "Ceiling 800 ft: below 1,500 ft for VFR. Alternate EDFZ: fine.",
    ],
  ]);
  assert.deepEqual(
    warned("24010KT 3000 BR VV000 04/04 Q1018", { other: LOW }),
    [
      [
        "EDFE: ceiling under 100 ft, visibility 3,000 m",
        "Ceiling under 100 ft, visibility 3,000 m: below 1,500 ft and 5 km " +
          "for VFR. Alternate EDFZ: ceiling 800 ft.",
      ],
    ],
  );
  const alternate = (more) => warned(LOW, more)[0][1].split("for VFR.")[1];
  assert.equal(alternate({}), " Alternate EDFZ: no METAR.");
  assert.equal(
    alternate({ other: "24010KT //// ////// Q1018" }),
    " Alternate EDFZ: not known.",
  );
  assert.equal(alternate({ route: { alternate: null } }), "");
  // Diverting there, it is the alternate's own.
  assert.deepEqual(warned(FINE, { at: 2, other: LOW })[0], [
    "EDFZ: ceiling 800 ft",
    "Ceiling 800 ft: below 1,500 ft for VFR.",
  ]);
  // IFR has no minima here.
  assert.deepEqual(warned(LOW, { route: { vfr: false } }), []);
  assert.deepEqual(warned(LOW, { values: { "SIM ON GROUND": 1 } }), []);
  // Another station counts within 15 NM, and is named.
  const station = (nm) => ({
    metar: { own: false, ident: "EDDF", m: nm * 1852 },
  });
  assert.equal(warned(LOW, station(14))[0][0], "EDFE: ceiling 800 ft at EDDF");
  assert.deepEqual(warned(LOW, station(16)), []);
  assert.deepEqual(warned(LOW, station(0)), []);
  // The altimeter first, which is set at once.
  const both = warned(LOW.replace("1018", "1008"));
  assert.match(both[0][0], /^Altimeter /);
  assert.equal(both[1][0], "EDFE: ceiling 800 ft");
});

test("weatherAlert: in the air what the METAR warns of, then the crosswind, before the takeoff that alone, and after the landing nothing", () => {
  const { weatherAlert } = app();
  const row = (name, over) => ({
    name,
    over,
    sums: { ends: [{ name: "26" }, { name: "08" }] },
  });
  const CROSS = "crosswind 14 kt left, over your 12";
  const f = (next, now = next === null ? [] : [next]) => ({
    rows: [row("EDKB", { 26: CROSS }), row("EDFE", { 26: CROSS }), null],
    next,
    now,
  });
  const says = (fields, live, airborne) => {
    const a = weatherAlert(fields, live, airborne);
    return a && [a.mark, a.text, a.page, a.part, a.flies].join(" | ");
  };
  const end = " runway 26: " + CROSS + " | flight | fieldNow | ";
  assert.equal(says(f(0), {}, false), "warn | EDKB" + end + "false");
  assert.equal(says(f(0), {}, true), null);
  assert.equal(says(f(1), {}, true), "warn | EDFE" + end + "true");
  assert.equal(says(f(1), {}, false), null);
  assert.equal(says(f(null), {}, true), null);
  assert.equal(says(null, null, true), null);
  // Of an aircraft without figures its card isn't there.
  assert.match(says(f(1, []), {}, true), /\| metarCard \|/);
  // The other end is over it, not the one taken.
  const other = f(1);
  other.rows[1] = row("EDFE", { "08": CROSS });
  assert.equal(says(other, {}, true), null);
  const live = {
    metar: { at: 1, warns: [{ text: "EDFE: ceiling 800 ft", more: "" }] },
  };
  assert.equal(
    says(f(1), live, true),
    "warn | EDFE: ceiling 800 ft | flight | fieldNow | true",
  );
  assert.match(says(f(1), live, false) || "none", /none/);
  assert.match(says(null, live, true), /\| metarCard \|/);
});
