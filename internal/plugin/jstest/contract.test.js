// The route's JSON against the scripts that read it: each key of
// testdata/route.golden.json, which a Go test keeps to what the route
// server sends, is read by the G1000 plugin or the EFB app, as its name in
// their text tells, but those sent for neither on purpose.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const HTML_UI = path.join(__dirname, "..", "package", "html_ui");
const SCRIPTS = [
  "SkyDemonConnect/G1000/route-plugin.js",
  "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
];

// Keys sent that neither script reads, by their paths: the climb's burn at
// the ceiling, the cruise profile's name and the aircraft's type.
const UNREAD = [
  "performance.climbBurnCeiling",
  "cruiseProfile",
  "aircraft.type",
];

/** The paths of value's keys, e.g. "points.lat", also in arrays. */
function keyPaths(value, prefix) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => keyPaths(v, prefix));
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([key, v]) => {
    const p = prefix === "" ? key : prefix + "." + key;
    return [p, ...keyPaths(v, p)];
  });
}

const golden = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "route.golden.json"),
    "utf8",
  ),
);
const paths = [...new Set(keyPaths(golden, ""))];
const source = SCRIPTS.map((f) =>
  fs.readFileSync(path.join(HTML_UI, f), "utf8"),
).join("\n");

test("the scripts read every key of the route", () => {
  assert.ok(paths.length > 0, "no keys in the golden file");
  for (const p of paths) {
    if (UNREAD.includes(p)) {
      continue;
    }
    const key = p.split(".").pop();
    assert.match(
      source,
      new RegExp("\\b" + key + "\\b"),
      p + " is read by neither script: read it, or list it in UNREAD",
    );
  }
});

test("the keys left unread are sent", () => {
  for (const p of UNREAD) {
    assert.ok(paths.includes(p), p + " is no key of the route any more");
  }
});
