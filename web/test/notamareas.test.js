/** Which NOTAMs have an area to draw, and where that is, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areasAt,
  areasOf,
  areasOn,
  isDrawn,
  limitOf,
  outlinesOf,
} from "../page/notamareas.js";
import { notamsOf, onWay } from "../page/notamwords.js";
import { AREAS, SOME, briefing, circle, notam, outline } from "./notams.js";

const readOf = (...records) =>
  notamsOf([JSON.parse(briefing(records).body)]).all;

const itemsOf = (...records) => readOf(...records).map((one) => onWay(one));

const RING = [
  [8, 50],
  [9, 50],
  [9, 51],
  [8, 50],
];

test("outlines are read of whatever GeoJSON has them", () => {
  const polygon = { type: "Polygon", coordinates: [RING] };
  const many = { type: "MultiPolygon", coordinates: [[RING], [RING, RING]] };
  const point = { type: "Point", coordinates: [8, 50] };
  const within = (...geometries) => ({
    type: "GeometryCollection",
    geometries,
  });
  const count = (geometry) =>
    outlinesOf(geometry, "feeder")?.polygons.map((rings) => rings.length);
  assert.deepEqual(count(polygon), [1]);
  assert.deepEqual(count(many), [1, 2]);
  assert.deepEqual(count(within(point, polygon, within(many))), [1, 1, 2]);
  for (const none of [
    undefined,
    null,
    "Polygon",
    point,
    { type: "LineString", coordinates: RING },
    { type: "Polygon" },
    { type: "Polygon", coordinates: [RING.slice(2)] },
    { type: "Polygon", coordinates: [[...RING, ["8", 50]]] },
    { type: "Polygon", coordinates: [[...RING, [8, 91]]] },
    { type: "Polygon", coordinates: [[...RING, null]] },
    { type: "MultiPolygon", coordinates: [null, 1, []] },
    within(null, within()),
  ]) {
    assert.equal(outlinesOf(none, "feeder"), null, JSON.stringify(none));
  }
});

test("an outline across 180° goes on beyond it", () => {
  const { geometry } = outline(179, 50, -179, 51);
  const [[ring]] = outlinesOf(geometry, "feeder").polygons;
  assert.deepEqual(
    ring.map(([lon]) => lon),
    [179, 181, 181, 179, 179],
  );
});

test("an area is drawn of NOTAMs of airspace that say where it is", () => {
  assert.deepEqual(
    readOf(...SOME, ...AREAS)
      .filter(isDrawn)
      .map(({ number }) => number),
    // Not that of a whole region.
    ["D3331/26", "D3332/26", "D3333/26", "D3334/26"],
  );
  const drawn = (code, more) =>
    isDrawn(readOf(notam("A1/26", "EDGG", "x", { code, ...more }))[0]);
  const area = outline(8, 50, 9, 51);
  assert.ok(drawn("QRRCA", { area }));
  // One that ends it, or withdraws it.
  assert.ok(!drawn("QRRCD", { area, format: "area" }));
  assert.ok(!drawn("QRTCN", { area }));
  // Of a mast, a light or an airfield, unless it is drawn as an area there.
  assert.ok(!drawn("QOBCE", { area }));
  assert.ok(drawn("QAFXX", { area, format: "airspace" }));
  // 30 NM around its middle, but no more.
  assert.ok(drawn("QRTCA", { area: circle(8, 50, 0.5) }));
  assert.ok(!drawn("QRTCA", { area: circle(8, 50, 0.52) }));
  // An outline is as large as it is.
  assert.ok(drawn("QRTCA", { area: outline(5, 47, 15, 55) }));
});

/** From 7.2° to 10.8° east, and some 48.5° to 51.5° north. */
const world = { x: 0.52, y: 0.332, across: 0.01, down: 0.013 };

test("areas are where they are on the map, those to look at above", () => {
  const all = areasOn({ world }, itemsOf(...AREAS.slice(0, 3)));
  assert.deepEqual(
    all.map(({ isLook, isAbout }) => [isLook, isAbout]),
    [
      [false, true],
      [true, false],
      [true, true],
    ],
  );
  // At another time there is nothing to look at.
  const then = { leaves: 0, lands: 0 };
  const late = readOf(...AREAS.slice(0, 3)).map((one) => onWay(one, then));
  assert.ok(areasOn({ world }, late).every(({ isLook }) => !isLook));
  const [[corner, next]] = all[1].polygons[0];
  // 7.9° east is 0.7 of the 3.6 there are.
  assert.ok(Math.abs(corner.x - 0.7 / 3.6) < 1e-9);
  assert.ok(Math.abs(next.x - 1 / 3.6) < 1e-9);
  // Mercator's map has 50.1° north at 0.33871 of its height.
  assert.ok(Math.abs(corner.y - (0.33871 - 0.332) / 0.013) < 0.01);
  // A map across 180° has those beyond it.
  const east = { ...world, x: 0.995 };
  const [{ polygons }] = areasOn(
    { world: east },
    itemsOf(notam("A1/26", "X", "x", { area: outline(-179, 0, -178.9, 1) })),
  );
  assert.ok(Math.abs(polygons[0][0][0].x - (1 / 360 + 0.005) / 0.01) < 1e-9);
});

test("a place is in the areas around it, but in no hole", () => {
  const square = (from, to) => [
    { x: from, y: from },
    { x: to, y: from },
    { x: to, y: to },
    { x: from, y: to },
  ];
  const areas = [
    { id: "below", polygons: [[square(0, 1)]] },
    { id: "holed", polygons: [[square(0.1, 0.9), square(0.4, 0.6)]] },
    { id: "two", polygons: [[square(0, 0.05)], [square(0.45, 0.55)]] },
  ];
  const at = (place) =>
    areasAt(areas, { x: place, y: place }).map(({ id }) => id);
  assert.deepEqual(at(0.02), ["two", "below"]);
  assert.deepEqual(at(0.2), ["holed", "below"]);
  assert.deepEqual(at(0.5), ["two", "below"]);
  assert.deepEqual(at(1.1), []);
});

test("limits are in feet, above what they are of", () => {
  const of = (value, unit, referenceDatum) =>
    limitOf({ value, unit, referenceDatum });
  assert.deepEqual(of(1500, 1, 0), { of: "ground", ft: 1500 });
  assert.deepEqual(of(65, 6, 2), { of: "level", ft: 6500 });
  assert.equal(Math.round(of(1000, 0, 1).ft), 3281);
  for (const none of [undefined, null, {}]) {
    assert.equal(limitOf(none), null);
  }
  assert.equal(of(1500, 1, 9), null);
  assert.equal(of(1500, 9, 1), null);
  assert.equal(of("1500", 1, 1), null);
});

test("the Go part gets latitudes first, and an area for each outline", () => {
  const [one] = readOf(AREAS[0]);
  const two = { ...one, outlines: { polygons: [[RING, RING], [RING]] } };
  const areas = areasOf([one, two]);
  assert.deepEqual(
    areas.map(({ notam: of }) => of === one),
    [true, false, false],
  );
  assert.deepEqual(areas[0].area.corners[1], [50.1, 8.2]);
  assert.deepEqual(areas[0].area.low, { of: "level", ft: 2000 });
  assert.deepEqual(areas[0].area.high, { of: "level", ft: 8000 });
});
