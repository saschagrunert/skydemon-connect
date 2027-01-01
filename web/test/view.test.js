import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WHOLE,
  around,
  isLeftFreer,
  leastShare,
  moved,
  placeOf,
  positionAt,
  seen,
  seenAt,
  spotOf,
  tilesOf,
  zoomed,
} from "../draw/view.js";

/** A map of a degree and a half around Ljubljana, twice as wide as high. */
const LJUBLJANA = {
  x: (14.5 - 0.75 + 180) / 360,
  y: 0.3535,
  across: 1.5 / 360,
  down: 0.75 / 360,
};
const near = (got, want) =>
  assert.ok(Math.abs(got - want) < 1e-9, `${got}, not ${want}`);

test("what is below the finger stays there as the map comes closer", () => {
  const at = { x: 0.25, y: 0.75 };
  const placeAt = ({ x, y, share }) => [x + at.x * share, y + at.y * share];
  let view = WHOLE;
  for (const times of [2, 3, 0.5]) {
    const before = placeAt(view);
    view = zoomed(view, times, at, 0.01);
    placeAt(view).forEach((place, i) => near(place, before[i]));
  }
  near(view.share, 1 / 3);
  assert.equal(zoomed(view, 1000, at, 0.01).share, 0.01);
  assert.deepEqual(zoomed(view, 0.01, at, 0.01), WHOLE);
});

test("the map goes no further than its edges", () => {
  assert.deepEqual(moved(WHOLE, 0.3, -0.3), WHOLE);
  const closer = { x: 0.4, y: 0.4, share: 0.5 };
  const { x, y } = moved(closer, 0.1, -0.1);
  near(x, 0.45);
  near(y, 0.35);
  assert.deepEqual(moved(closer, 5, -5), { x: 0.5, y: 0, share: 0.5 });
});

test("a map seen from closer has its places further apart", () => {
  const place = { x: 0.5, y: 0.5, id: "A" };
  const map = {
    ...{ files: [], ground: null, world: LJUBLJANA, nm: 80 },
    routes: [{ id: "one", points: [{ ...place, nm: 3 }] }],
    fields: [place],
    others: [{ ...place, x: 0 }],
  };
  assert.deepEqual(seen(map, WHOLE), map);
  const got = seen(map, { x: 0.25, y: 0.5, share: 0.25 });
  assert.equal(got.nm, 20);
  assert.deepEqual(got.routes[0].points[0], { x: 1, y: 0, id: "A", nm: 3 });
  assert.deepEqual(got.fields, [{ x: 1, y: 0, id: "A" }]);
  assert.equal(got.others[0].x, -1);
});

test("the tiles of a view cover it, without a gap or one too many", () => {
  for (const [width, share, level] of [
    // At 7 a tile is 2.8° wide, and shown 256 px wide or more.
    [390, 1, 8],
    [1300, 1, 10],
    [390, 0.25, 10],
    // There are none closer than that.
    [1300, 0.02, 12],
  ]) {
    const view = { x: 0.3 * (1 - share), y: 0.6 * (1 - share), share };
    const height = width / 2;
    const tiles = tilesOf(LJUBLJANA, view, width);
    const all = tiles.map((tile) => {
      assert.equal(tile.level, level);
      return placeOf(tile, LJUBLJANA, view, width, height);
    });
    assert.ok(!all.includes(null), `one too many of ${all.length}`);
    const covered = all.reduce((sum, { left, top, ...size }) => {
      const across = Math.min(left + size.width, width) - Math.max(left, 0);
      const down = Math.min(top + size.height, height) - Math.max(top, 0);
      return sum + across * down;
    }, 0);
    assert.equal(covered, width * height, `at level ${level}`);
  }
});

test("the tiles are those of the map of the world", () => {
  // Ljubljana's airport, as OpenStreetMap numbers them.
  const world = { x: 0.54016, y: 0.35487, across: 1e-5, down: 1e-5 };
  assert.deepEqual(tilesOf(world, WHOLE, 10), [
    { key: "11/1106/726", level: 11, east: 1106, south: 726 },
  ]);
});

test("a view from too far away has no tiles, one from closer has", () => {
  const europe = { x: 0.5, y: 0.3, across: 0.04, down: 0.02 };
  assert.equal(tilesOf(europe, WHOLE, 250), null);
  // The small map of a phone, for a flight of some 350 NM.
  const tiles = tilesOf(europe, WHOLE, 390);
  assert.equal(tiles?.[0].level, 7);
  assert.ok(tiles.length <= 45, String(tiles.length));
});

test("a map across 180° has the tiles of both sides, and none beyond a pole", () => {
  const world = { x: 0.99, y: -0.001, across: 0.02, down: 0.01 };
  const tiles = tilesOf(world, WHOLE, 700);
  const count = 2 ** tiles[0].level;
  assert.ok(tiles.some(({ east }) => east < count));
  assert.ok(tiles.some(({ east }) => east >= count));
  assert.equal(Math.min(...tiles.map(({ south }) => south)), 0);
});

test("no view is from closer than the chart is read", () => {
  const share = leastShare(LJUBLJANA, 1300);
  const [{ level, east, south }] = tilesOf(
    LJUBLJANA,
    { x: 0.5, y: 0.5, share },
    1300,
  );
  assert.equal(level, 12);
  const { width } = placeOf(
    { level, east, south },
    LJUBLJANA,
    { x: 0.5, y: 0.5, share },
    1300,
    650,
  );
  assert.ok(Math.abs(width - 512) <= 1, String(width));
  // A map that is as close already isn't cut.
  assert.equal(leastShare({ ...LJUBLJANA, across: 1e-6 }, 1300), 1);
});

test("what is on a map goes where the flight doesn't", () => {
  const map = (...ends) => ({
    routes: [{ points: ends.map(([x, y]) => ({ x, y })) }],
    fields: ends.map(([x, y]) => ({ x, y })),
  });
  const size = { width: 0.35, height: 0.3 };
  for (const [ends, top, low] of [
    // To the north-east: right above and left below it is in the way.
    [
      [
        [0.14, 0.86],
        [0.86, 0.14],
      ],
      true,
      false,
    ],
    [
      [
        [0.14, 0.14],
        [0.86, 0.86],
      ],
      false,
      true,
    ],
    // In the middle there is room in all.
    [
      [
        [0.45, 0.14],
        [0.55, 0.86],
      ],
      false,
      false,
    ],
  ]) {
    assert.equal(isLeftFreer(map(...ends), size, true), top, String(ends));
    assert.equal(isLeftFreer(map(...ends), size, false), low, String(ends));
  }
});

test("a position is at its place on the map, and back", () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a}, not ${b}`);
  // Ljubljana's tile of level 10, as its address on any such map has it.
  const tile = {
    x: 553 / 1024,
    y: 364 / 1024,
    across: 1 / 1024,
    down: 1 / 1024,
  };
  const at = spotOf(tile, { lat: 46.0514, lon: 14.506 });
  assert.ok(at.x > 0 && at.x < 1 && at.y > 0 && at.y < 1, JSON.stringify(at));
  // Across 180°, and far beside the map.
  const date = { x: 0.99, y: 0.4, across: 0.02, down: 0.01 };
  for (const world of [tile, date, LJUBLJANA]) {
    for (const place of [
      { x: 0.2, y: 0.7 },
      { x: 0.9, y: 0.1 },
      { x: -0.5, y: 1.5 },
    ]) {
      const { x, y } = spotOf(world, positionAt(world, place));
      near(x, place.x);
      near(y, place.y);
    }
  }
  const { lat, lon } = positionAt(date, { x: 0.75, y: 0.5 });
  assert.ok(lat > 30 && lat < 35);
  near(lon, -178.2);
});

test("all of a route is in sight, with room around it", () => {
  const places = [
    { x: 0.4, y: 0.5 },
    { x: 0.5, y: 0.54 },
  ];
  const view = around(places, 0.01);
  assert.ok(view.share > 0.1 && view.share < 0.2);
  for (const { x, y } of places.map((one) => seenAt(one, view))) {
    assert.ok(x > 0.1 && x < 0.9 && y > 0.1 && y < 0.9);
  }
  // No closer than there is, and never beside the map.
  assert.equal(around([places[0]], 0.3).share, 0.3);
  assert.deepEqual(around([...places, { x: 0, y: 1.3 }], 0.01), WHOLE);
});
