/** The altitudes typed for a changed route, and its points as they move. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  levelOf,
  levelText,
  moved,
  movedTo,
  putAt,
  putIn,
  typedPoint,
} from "../page/routewords.js";

const ft = (levelFt) => ({ levelFt, flightLevel: false });
const fl = (level) => ({ levelFt: level * 100, flightLevel: true });

test("an altitude is read as pilots type it", () => {
  for (const [text, want] of Object.entries({
    4500: ft(4500),
    "4,500": ft(4500),
    " 4.500 ft ": ft(4500),
    "4 500ft": ft(4500),
    500: ft(500),
    99900: ft(99_900),
    FL95: fl(95),
    "fl 065": fl(65),
    95: fl(95),
    FL999: fl(999),
    "": ft(0),
    0: null,
    4: null,
    "95 ft": null,
    "FL95 ft": null,
    FL1000: null,
    99901: null,
    "-4500": null,
    high: null,
  })) {
    assert.deepEqual(levelOf(text), want, text);
  }
});

test("an altitude nobody has touched stays as the route has it", () => {
  for (const level of [ft(333), ft(0), fl(4), ft(4500)]) {
    const point = { id: "SGB", ...level };
    assert.equal(
      typedPoint({ key: "1", point, text: levelText(point) }),
      point,
    );
  }
  const point = { id: "SGB", ...ft(4500) };
  assert.deepEqual(typedPoint({ key: "1", point, text: "55" }), {
    id: "SGB",
    ...fl(55),
  });
  assert.equal(typedPoint({ key: "1", point, text: "x" }), null);
});

const stop = (
  id,
  levelFt,
  text = levelText(ft(levelFt)),
  levelAtEnd = false,
) => ({
  key: id,
  point: { id, ...ft(levelFt), levelAtEnd },
  text,
});
const said = (stops) =>
  stops.map(
    ({ key, point, text }) =>
      `${key} ${point.levelFt} ${text}${point.levelAtEnd ? " at its end" : ""}`,
  );

test("the altitudes stay with the legs as points come and go", () => {
  const stops = [
    stop("A", 0),
    stop("B", 2000, "25"),
    stop("C", 3000, "3,000", true),
    stop("D", 4000),
  ];
  const before = JSON.stringify(stops);
  assert.deepEqual(said(moved(stops, 2, -1)), [
    "A 0 ",
    "C 2000 25",
    "B 3000 3,000 at its end",
    "D 4000 4,000",
  ]);
  assert.deepEqual(moved(stops, 1, 1), moved(stops, 2, -1));
  assert.deepEqual(said(movedTo(stops, 1, 3)), [
    "A 0 ",
    "C 2000 25",
    "D 3000 3,000 at its end",
    "B 4000 4,000",
  ]);
  assert.deepEqual(movedTo(movedTo(stops, 1, 3), 3, 1), stops);
  assert.deepEqual(movedTo(stops, 2, 2), stops);
  const added = { id: "X", ...ft(0), levelAtEnd: false };
  assert.deepEqual(said(putIn(stops, 2, "X", added)), [
    "A 0 ",
    "B 2000 25",
    "X 3000 3,000 at its end",
    "C 3000 3,000",
    "D 4000 4,000",
  ]);
  assert.equal(putAt(stops, 2, added)[2].point.id, "X");
  assert.deepEqual(said(putAt(stops, 2, added)), [
    "A 0 ",
    "B 2000 25",
    "C 3000 3,000 at its end",
    "D 4000 4,000",
  ]);
  assert.equal(JSON.stringify(stops), before);
});
