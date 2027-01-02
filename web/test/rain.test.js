/** What the rain radar is asked for, see draw/rain.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { rainAddress, rainPart } from "../draw/rain.js";
import { spotOf } from "../draw/view.js";

const AT = Date.parse("2026-06-20T13:35:00Z");

/** A map from one corner to another. */
function mapOf(northWest, southEast) {
  const whole = { x: 0, y: 0, across: 1, down: 1 };
  const [a, b] = [northWest, southEast].map((at) => spotOf(whole, at));
  return { x: a.x, y: a.y, across: b.x - a.x, down: b.y - a.y };
}

const asked = (world) => {
  const { sides, place } = rainPart(world);
  const { searchParams } = new URL(rainAddress(sides, AT, AT));
  return {
    place,
    time: searchParams.get("time"),
    bbox: searchParams.get("bbox").split(",").map(Number),
    size: ["width", "height"].map((side) => Number(searchParams.get(side))),
  };
};

test("a picture is of all of the map, a pixel for each km there", () => {
  const { place, time, bbox, size } = asked(
    mapOf({ lat: 51, lon: 7 }, { lat: 50, lon: 9 }),
  );
  assert.equal(time, "2026-06-20T13:35:00.000Z");
  // As the formula of EPSG:3857 has these corners.
  const want = [779236, 6446276, 1001875, 6621294];
  bbox.forEach((one, i) => assert.ok(Math.abs(one - want[i]) < 2, `${bbox}`));
  assert.deepEqual(size, [223, 175]);
  const all = Object.entries({ left: 0, top: 0, width: 1, height: 1 });
  for (const [name, share] of all) {
    assert.ok(Math.abs(place[name] - share) < 1e-9, name);
  }
});

test("a picture isn't too small, nor of more than the radars see", () => {
  const small = asked(mapOf({ lat: 50.1, lon: 8 }, { lat: 50, lon: 8.1 }));
  assert.deepEqual(small.size, [64, 64]);
  const world = mapOf({ lat: 60, lon: -80 }, { lat: 40, lon: 20 });
  const large = asked(world);
  assert.deepEqual(large.bbox, [162894, 5729950, 2085194, 7602217]);
  assert.deepEqual(large.size, [1922, 1872]);
  const { left, top, width, height } = large.place;
  assert.ok(left > 0.81 && left + width < 1 && top > 0 && top + height < 1);
  // The same of a map that goes around the other way.
  assert.deepEqual(asked({ ...world, x: world.x + 1 }).bbox, large.bbox);
});
