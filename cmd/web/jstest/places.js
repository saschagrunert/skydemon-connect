// A made-up places.bin.gz, as make places makes the real one, for the tests
// that have towns named: the format is that of internal/places. Of
// GeoNames' data none is in the repository.
"use strict";

const { gzipSync } = require("node:zlib");

/**
 * The file of places, each a name, a latitude and a longitude, all of the
 * country XA.
 */
function placesFile(places) {
  /** A text after a byte of its length. */
  const text = (s) => {
    const bytes = Buffer.from(s, "utf8");
    return Buffer.concat([Buffer.from([bytes.length]), bytes]);
  };
  const number = (n) => {
    const four = Buffer.alloc(4);
    four.writeInt32BE(n);
    return four;
  };
  const degrees = (deg) => number(Math.round(deg * 1e5));
  return gzipSync(
    Buffer.concat([
      Buffer.from("SDCPLACE\0\x02", "latin1"),
      ...["Made up", "2026-12-24", "00"].map(text),
      number(places.length),
      ...places.map(([, lat]) => degrees(lat)),
      ...places.map(([, , lon]) => degrees(lon)),
      ...places.map(([name]) => text(name)),
      ...places.map(() => Buffer.from("XA")),
      Buffer.alloc(places.length),
    ]),
  );
}

module.exports = { placesFile };
