/** The weather's signs and the names of mountains, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { leastOver } from "../draw/hills.js";
import { highestOf } from "../draw/peaks.js";
import { sceneOf } from "../draw/scene.js";
import {
  signBox,
  signPlaces,
  stretchesOf,
  throughWeather,
  weatherWords,
} from "../draw/weather.js";
import { levelText } from "../draw/words.js";
import { isApart } from "../page/notamwords.js";
import { FLIGHTS } from "./flights.js";

const ICE = {
  kind: "ice",
  in: [
    [10, 20],
    [22, 30],
    [60, 61],
  ],
};
const CLOUD = { kind: "cloud", in: [[30, 32]] };

test("the weather is told as a hint, and where it is", () => {
  assert.equal(throughWeather([]), "");
  assert.equal(
    throughWeather([ICE, CLOUD]),
    "through clouds with ice and clouds by the forecast",
  );
  const at = (nm) => weatherWords({ weather: [ICE, CLOUD] }, nm);
  assert.equal(at(9.9), "");
  assert.equal(at(20), "in clouds with ice by the forecast");
  assert.equal(at(21), "");
  assert.equal(at(30), "in clouds with ice and clouds by the forecast");
});

test("short stretches beside each other have one sign", () => {
  const rows = stretchesOf([ICE, CLOUD], (nm) => nm * 10);
  assert.deepEqual(rows, [
    { kind: "ice", left: 100, right: 300 },
    { kind: "ice", left: 600, right: 610 },
    { kind: "cloud", left: 300, right: 320 },
  ]);
});

test("a sign is at the middle of its stretch, close to the line", () => {
  const places = signPlaces({ left: 100, right: 200 }, (x) => x);
  const { x, y } = places[0];
  assert.deepEqual([x, y], [150, 135]);
  // None of them covers the line.
  for (const place of places) {
    const { top, bottom } = signBox(place);
    assert.ok(bottom < place.x || top > place.x);
    assert.ok(place.x >= 100 && place.x <= 200);
  }
});

test("the highest ground has the name of the mountain that makes it", () => {
  const ground = {
    nm: [0, 1, 2, 3, 4, 5, 6],
    ft: [900, 4000, 9000, 9000, 4000, 900, 900],
    hills: [],
  };
  const highest = { first: 2, last: 3 };
  const peak = (name, nm, ft, pass = false) => ({ name, nm, ft, pass });
  const nameOf = (...peaks) => highestOf(peaks, ground, highest)?.name;
  const low = peak("Low", 2, 8750);
  assert.equal(nameOf(low, peak("High", 4, 8900)), "High");
  assert.equal(nameOf(low, peak("Pass", 2, 9000, true)), "Low");
  assert.equal(nameOf(peak("Mound", 2, 8600), peak("Far", 6, 9000)), undefined);
});

test("a flight level is drawn where it is, and keeps its name", () => {
  const { icy } = FLIGHTS;
  const { pick } = sceneOf(icy, "altitude", {});
  assert.deepEqual(new Set(pick.levels), new Set([6500]));
  const [ft] = pick.heights;
  assert.equal(ft, 5879);
  assert.equal(levelText(pick, ft), "FL65");
  // One that nobody planned is in feet.
  assert.equal(levelText(pick, 6500), "6,500 ft");
  assert.equal(pick.top, ft);
  const ground = { nm: [0, 30, pick.dist], ft: [100, 5000, 100], hills: [] };
  assert.equal(leastOver(pick, ground)?.above, 879);
});

test("a NOTAM is out of the way only of both heights of a flight", () => {
  const plan = (heights) => ({ flown: { levels: [6500], heights } });
  const notam = { isForIFR: false, low: { ft: 7600 } };
  assert.equal(isApart(notam, plan([5850]), true), true);
  assert.equal(isApart(notam, plan([6950]), true), false);
});
