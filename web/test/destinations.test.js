/**
 * What the sheet "Where to?" says, and where its map has each, see
 * page/destinationwords.js.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAP,
  checkWords,
  foundWords,
  laidOut,
  markWords,
  searchWords,
  skyWords,
  spread,
  whyWords,
} from "../page/destinationwords.js";

const NOW = Date.UTC(2026, 5, 20, 12, 40);
const HOUR = 3600_000;
const plain = (text) => text.replaceAll("\u00a0", " ");

test("what was looked for stands in a line", () => {
  const search = { from: "EDKB", departure: NOW, back: null, minutes: 45 };
  assert.equal(plain(searchWords(search, NOW)), "EDKB, 12:40Z, up to 45 min");
  const back = { ...search, minutes: 90, back: NOW + 26 * HOUR };
  assert.equal(
    plain(searchWords(back, NOW)),
    "EDKB, 12:40Z, up to 1 h 30, back Sun 14:40Z",
  );
});

test("why there is none is told", () => {
  const why = (code, from = " EDXY ") =>
    plain(whyWords(code, from, 168 * HOUR, NOW));
  assert.equal(why("from"), "No airfield here is called EDXY");
  assert.equal(why("from", " "), "Type the airfield you leave from");
  assert.match(why("ahead"), /27 Jun$/);
  assert.match(why("none"), /paved runway/);
  assert.match(why("cruise"), /no cruise/);
});

test("a sky and a mark have their words", () => {
  assert.equal(skyWords({ sky: "storm" }), "thunderstorms");
  assert.equal(skyWords({ sky: "" }), "weather not known");
  assert.equal(skyWords(null), "weather not known");
  assert.equal(markWords({ words: ["fog by GFS"] }), "Fog by GFS");
  assert.equal(foundWords(0), "No destination found");
  assert.equal(foundWords(1), "1 destination found");
  assert.equal(foundWords(12), "12 destinations found");
  assert.match(
    checkWords(["ICON-D2", "GFS"], true, true),
    /^Runway left .* by ICON-D2 and GFS\. A/,
  );
  assert.match(
    checkWords(["GFS"], false, false),
    /^Length .* by GFS, the flights in still air\./,
  );
});

test("the map has all places, north up", () => {
  const home = { lat: 50, lon: 179.5 };
  const places = [
    { lat: 51, lon: 179.5 },
    // Across the date line, as far to the east.
    { lat: 50, lon: 179.5 + 1 / Math.cos((50 * Math.PI) / 180) - 360 },
    { lat: 49.5, lon: 179.5 },
  ];
  const { home: at, spots, ring } = laidOut(home, places);
  const [north, east, south] = spots;
  assert.ok(Math.abs(north.x - at.x) < 0.01 && north.y < at.y);
  assert.ok(Math.abs(east.y - at.y) < 0.01);
  assert.ok(Math.abs(east.x - at.x - (at.y - north.y)) < 0.01);
  assert.ok(south.y > at.y);
  assert.equal(ring.nm, 50);
  for (const { x, y } of [at, ring, ...spots]) {
    assert.ok(x >= 0 && x <= MAP.width && y >= 0 && y <= MAP.height);
  }
});

test("places beside each other are moved apart, and no others", () => {
  const all = spread(
    [
      { x: 50, y: 50 },
      { x: 56, y: 50 },
      { x: 90, y: 90 },
      { x: 90, y: 90 },
      { x: 150, y: 20 },
    ],
    20,
  );
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  assert.ok(apart(all[0], all[1]) > 19.9 && apart(all[2], all[3]) > 19.9);
  assert.equal(all[0].y, 50);
  assert.deepEqual(all[4], { x: 150, y: 20 });
});

test("a single place beside home has a map, too", () => {
  const home = { lat: 50, lon: 8 };
  const { spots, ring } = laidOut(home, [{ lat: 50.01, lon: 8 }]);
  assert.ok([spots[0].x, spots[0].y, ring.x, ring.y].every(Number.isFinite));
});
