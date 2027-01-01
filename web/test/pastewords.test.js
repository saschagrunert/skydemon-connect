/** What the start page says of a route as text, see web/page/pastewords.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readAs, rowsOf, unknownAs, wrongOf } from "../page/pastewords.js";

const read = (ids, more) => ({
  points: ids.split(" ").flatMap((id) => (id ? [{ id }] : [])),
  ...{ unknown: [], whole: true, nm: 73.8, ...more },
});

test("a route read is there by its points, a long one by its ends", () => {
  for (const [ids, text] of [
    ["EDKB SGB EDFE", "EDKB → SGB → EDFE, 74\u00a0NM"],
    ["A B C D E", "A → B → C → D → E, 74\u00a0NM"],
    ["A B C D E F", "A → 4 points → F, 74\u00a0NM"],
    ["EDKB EDFE", "EDKB → EDFE, 74\u00a0NM"],
    ["EDKB", "EDKB"],
    ["", ""],
  ]) {
    assert.equal(readAs(read(ids)), text);
  }
});

test("a reporting point has its airfield beside it", () => {
  const points = [
    { id: "EDKB", kind: "Aerodrome", name: "Bonn-Hangelar" },
    { id: "E", kind: "Reporting point", name: "EDFE EDFH" },
    { id: "Siegen Nord", kind: "Reporting point", name: "" },
  ];
  assert.equal(
    readAs(read("", { points })),
    "EDKB → E (EDFE EDFH) → Siegen Nord, 74\u00a0NM",
  );
});

test("two places alone have their names", () => {
  const points = [
    { id: "EDKB", kind: "Aerodrome", name: "Bonn-Hangelar" },
    { id: "503338N0071029E", kind: "Waypoint", name: "" },
  ];
  assert.equal(
    readAs(read("", { points })),
    "Bonn-Hangelar → 503338N0071029E, 74\u00a0NM",
  );
});

test("the words left out are all there, but of very many", () => {
  const words = (count) => Array.from({ length: count }, (_, i) => `W${i}`);
  for (const [unknown, text] of [
    [[], ""],
    [["Z850"], "Not known, left out: Z850"],
    [["Z850", "KUMIK"], "Not known, left out: Z850 and KUMIK"],
    [words(9), /W7 and W8$/],
    [words(10), /W7 and 2 more$/],
  ]) {
    const said = unknownAs(read("A B", { unknown }));
    if (typeof text === "string") {
      assert.equal(said, text);
    } else {
      assert.match(said, text);
    }
  }
});

test("nothing is left out of what may not be typed yet", () => {
  assert.equal(unknownAs(read("EDKB", { unknown: ["ED"], whole: false })), "");
});

test("a text that is no flight says why", () => {
  for (const [what, text] of [
    [null, "Which route?"],
    [
      read("EDKB", { unknown: ["KUMIK", "QQQQ"], whole: false }),
      "Not known: KUMIK and QQQQ. A route starts and ends at a place known here.",
    ],
    [read("", { whole: false }), "Which route?"],
    [read("EDKB"), "A route needs two places."],
    [read("EDKB EDFE"), ""],
  ]) {
    assert.equal(wrongOf(what), text);
  }
});

test("the field is as tall as its text, up to a limit", () => {
  for (const [text, rows] of [
    ["", 1],
    ["EDKB SGB EDFE", 1],
    ["EDKB DCT 503338N0071029E DCT EDFE", 2],
    ["EDKB\nEDFE", 2],
    ["EDKB ".repeat(200), 6],
  ]) {
    assert.equal(rowsOf(text), rows, text);
  }
});
