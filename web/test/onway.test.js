/** The weather on the way, see page/waymarks.js: where the map has it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { marksOn } from "../page/waymarks.js";

const report = (station, x, y, state) => ({
  ...{ x, y, metar: { station }, sky: { state } },
});
const place = ({ id, x, y, isOwn }) => [
  ...[id, Number(x.toFixed(6)), Number(y.toFixed(6))],
  isOwn,
];

test("an airport is where the map has that part of the world", () => {
  const world = { x: 0.5, y: 0.3, across: 0.02, down: 0.01 };
  const fields = [{ id: "EDAA", x: 0.1, y: 0.9 }];
  const ofField = (id, state) => ({ airfield: { id }, sky: { state } });
  const onWay = { reports: [report("EDXA", 0.505, 0.302, "fine")] };
  const marks = marksOn(
    { world, fields },
    { onWay, fields: [ofField("EDAA", "look"), ofField("EDBB", "look")] },
  );
  assert.deepEqual(marks.map(place), [
    ["EDAA", 0.1, 0.9, true],
    ["EDXA", 0.25, 0.2, false],
  ]);
  // Only what there is to look at at an airfield.
  const fine = { onWay: null, fields: [ofField("EDAA", "fine")] };
  assert.deepEqual(marksOn({ world, fields }, fine), []);
});

test("so it is on a map across 180°", () => {
  for (const [x, at] of [
    [0.995, 0.25],
    [0.005, 0.75],
  ]) {
    for (const west of [0.99, -0.01]) {
      const world = { x: west, y: 0.3, across: 0.02, down: 0.01 };
      const onWay = { reports: [report("NFXA", x, 0.305, "look")] };
      const [mark] = marksOn({ world, fields: [] }, { onWay, fields: [] });
      assert.deepEqual(place(mark), ["NFXA", at, 0.5, false]);
    }
  }
});
