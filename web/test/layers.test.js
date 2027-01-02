/** What the large map has over its chart, see page/layers.js and gafor.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { spotOf } from "../draw/view.js";
import { gaforFor } from "../page/gafor.js";
import { forgetLayers, isLayerOn, setLayer } from "../page/layers.js";

const HOUR = 3600_000;

test("a layer is on until it is switched off, also where nothing is kept", () => {
  // There is no localStorage here.
  assert.ok(isLayerOn("gafor") && isLayerOn("rain"));
  setLayer("rain", false);
  assert.ok(isLayerOn("gafor") && !isLayerOn("rain"));
  setLayer("gafor", false);
  setLayer("rain", true);
  assert.ok(!isLayerOn("gafor") && isLayerOn("rain"));
  forgetLayers();
  assert.ok(isLayerOn("gafor"));
});

/** What the GAFOR is for a flight of half an hour from a place. */
function gaforOf({
  at = { lat: 50, lon: 8 },
  to = at,
  leaves = null,
  rules = "VFR",
}) {
  const world = { x: 0, y: 0, across: 1, down: 1 };
  const points = [spotOf(world, at), spotOf(world, to)];
  const route = { id: "a", offBlocks: leaves, rules };
  return gaforFor(
    { flightState: () => ({ air: null }) },
    { id: "f", routes: [route] },
    { picks: { route: "a" }, flown: { minutes: 30 } },
    { world, routes: [{ points }] },
  );
}

test("the GAFOR is for a flight by sight where and when there is one", () => {
  const now = Date.now();
  const is = (isThere, isFor) => ({ isThere, isFor });
  for (const [flight, want] of [
    [{}, is(true, true)],
    [{ at: { lat: 47, lon: 8 } }, is(true, true)],
    [{ at: { lat: 52, lon: 0 } }, is(false, true)],
    [{ at: { lat: 40, lon: -74 } }, is(false, true)],
    // Over it, from Liège to Poland.
    [
      { at: { lat: 50.6, lon: 5.4 }, to: { lat: 51.1, lon: 17.5 } },
      is(true, true),
    ],
    [{ at: { lat: 50.6, lon: 5.4 }, to: { lat: 43, lon: 5 } }, is(false, true)],
    [{ rules: "IFR" }, is(true, false)],
    [{ rules: "VFR + IFR" }, is(true, true)],
    [{ leaves: now + 24 * HOUR }, is(true, true)],
    [{ leaves: now + 50 * HOUR }, is(true, false)],
    [{ leaves: now - HOUR / 2 }, is(true, true)],
    [{ leaves: now - 2 * HOUR }, is(true, false)],
  ]) {
    assert.deepEqual(gaforOf(flight), want, JSON.stringify(flight));
  }
});
