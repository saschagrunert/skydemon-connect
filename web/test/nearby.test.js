/** What the fuel's card says of the airfields near the destination. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { nearbyWords } from "../page/nearby.js";

const ONE = {
  spare: 12,
  left: 30,
  fuel: 4,
  leftM: 500,
  wind: false,
  weather: null,
};

test("the figures of airfields nearby are named by what is known", () => {
  const rest = "Weather, airspace and permission aren't checked.";
  for (const [one, isWindy, words] of [
    [{}, false, "Fuel above the minimum and runway left"],
    [{ wind: true }, true, "Fuel above the minimum and runway left"],
    [{}, true, "Fuel above the minimum in still air and runway left"],
    [{ spare: null }, false, "Fuel left there and runway left"],
    [
      { spare: null, left: null, leftM: null },
      false,
      "Fuel to get there and length of the runway",
    ],
  ]) {
    assert.equal(
      nearbyWords([{ ...ONE, ...one }], isWindy),
      `${words}, dry and without wind. ${rest}`,
    );
  }
  // Where its hours are known, they are checked.
  const known = { ...ONE, facts: { hours: { words: "PPR" } } };
  assert.match(nearbyWords([known], false), /Weather and airspace aren't/);
  assert.match(nearbyWords([known, ONE], false), /and permission aren't/);
});

test("their weather is checked where there is a station for one of them", () => {
  const weather = { at: 0, metar: null, taf: null, sky: {} };
  assert.match(
    nearbyWords([ONE, { ...ONE, weather }], false),
    / without wind\. Airspace and permission aren't checked\.$/,
  );
  const facts = { hours: { words: "Open" } };
  assert.match(
    nearbyWords([{ ...ONE, weather: {}, facts }], false),
    / without wind\. Airspace isn't checked\.$/,
  );
});
