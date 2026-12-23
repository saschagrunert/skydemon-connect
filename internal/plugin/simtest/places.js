/**
 * The places of the simulated flights: three made-up airports, as the
 * sim has them, and the routes a pilot plans between them in SkyDemon.
 */
"use strict";

const { simFac } = require("../jstest/efb-helpers.js");
const { along, courseTo, distanceNm } = require("./sim.js");

/**
 * An airport: its code, its name in SkyDemon's route names, its
 * position, SkyDemon's and the sim's alike, and facility, the sim's
 * facility of it, with its frequencies, each [type, MHz, name], the type
 * the sim's, e.g. 1 for an ATIS.
 */
function airport(code, name, lat, lon, frequencies) {
  return {
    code,
    name,
    lat,
    lon,
    facility: Object.assign(simFac("A", code, lat, lon), {
      name: name + " airfield",
      altitude: 150,
      runways: [],
      frequencies: frequencies.map(([type, freqMHz, station]) => ({
        type,
        freqMHz,
        name: station,
      })),
    }),
  };
}

// EDAA has a tower. EDBB, 13.5 NM east of it, and EDCC, 12 NM north of
// it, are airfields with a radio alone. Each is farther than 10 NM from
// the others, so that no position is at two of them: a route counts
// within 5 NM of its start.
const EDAA = airport("EDAA", "Aa", 50, 7, [
  [1, 123.13, "ATIS"],
  [5, 121.9, "GROUND"],
  [6, 118.3, "TOWER"],
]);
const EDBB = airport("EDBB", "Bb", 50, 7.35, [[3, 122.5, "RADIO"]]);
const EDCC = airport("EDCC", "Cc", 50.2, 7, [[3, 123.65, "RADIO"]]);

const AIRPORTS = [EDAA, EDBB, EDCC];

/**
 * A route as planned in SkyDemon from one airport to another, by a
 * reporting point halfway, a mile left of the straight line, at 3000 ft:
 * { name, points, levelFt, vfr, loads }. A round trip from an airport
 * back to it goes by a point 6 NM north-east of it instead. more are
 * other values of it, e.g. its loads, each { name, fuel, amount }, the
 * fuel in litres, a payload in kg, as SkyDemon plans them, its alternate,
 * an airport, or selected, whether it is the one selected in SkyDemon as
 * it saves the plan, else the first.
 */
function route(from, to, { alternate, ...more } = {}) {
  const round = from === to;
  const half = round
    ? along(from, 45, 6)
    : along(
        along(from, courseTo(from, to), distanceNm(from, to) / 2),
        courseTo(from, to) - 90,
        1,
      );
  return Object.assign(
    {
      name: round ? from.name + " round" : from.name + " - " + to.name,
      levelFt: 3000,
      vfr: true,
      loads: [],
      points: [
        { lat: from.lat, lon: from.lon, type: "Aerodrome" },
        { lat: half.lat, lon: half.lon, type: "ReportingPoint" },
        { lat: to.lat, lon: to.lon, type: "Aerodrome" },
      ],
    },
    alternate && { alternate: { lat: alternate.lat, lon: alternate.lon } },
    more,
  );
}

module.exports = { EDAA, EDBB, EDCC, AIRPORTS, airport, route };
