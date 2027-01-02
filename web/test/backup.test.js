/** What a backup does to the pilot's own figures, see page/backup.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedBy, mayBeBackup, merged } from "../page/backup.js";

const DA40 = { name: "Diamond DA40D", registration: "D-EXXX" };
const C172 = { name: "Cessna 172", registration: "D-EYYY" };
const NONE = {
  ...{ distances: [], runways: [], rates: [] },
  ...{ prices: [], powers: [], minima: [] },
};
const runway = (code, lengthM) => ({
  ...{ code, name: "29", lengthM, surface: "paved" },
});

test("a backup's figures take the place of those of the same thing alone", () => {
  const mine = {
    distances: [{ ...DA40, takeoffM: 500, landingM: 400, crossLimitKt: 0 }],
    runways: [runway("EDKB", 800), runway("EDXX", 500)],
    rates: [{ ...C172, hourly: 180, withFuel: true }],
    prices: [{ fuel: "avgas", price: 2.9, per: "L" }],
    powers: [{ ...DA40, power: "55 %" }],
    minima: [{ ceilingFt: 2000, visibilityM: 8000 }],
  };
  const theirs = {
    // As an aircraft is told: whatever the case of its registration is.
    distances: [
      { ...DA40, registration: "d-exxx", takeoffM: 600, landingM: 450 },
    ],
    runways: [runway("EDKB", 850), runway("EDFE", 1400)],
    rates: [{ ...DA40, hourly: 210, withFuel: false }],
    prices: [{ fuel: "jet", price: 1.9, per: "L" }],
    powers: [
      { ...DA40, power: "75 %" },
      { ...C172, power: "65 %" },
    ],
    minima: [{ ceilingFt: 1500, visibilityM: 5000 }],
  };
  assert.deepEqual(merged(mine, theirs), {
    distances: theirs.distances,
    runways: [runway("EDXX", 500), ...theirs.runways],
    rates: [...mine.rates, ...theirs.rates],
    prices: [...mine.prices, ...theirs.prices],
    // The one picked here is the later one.
    powers: [theirs.powers[1], mine.powers[0]],
    minima: theirs.minima,
  });
  // The distances, a runway and the minima.
  assert.equal(changedBy(mine, theirs), 3);
});

test("a backup of what is here changes nothing", () => {
  const mine = {
    ...NONE,
    // As an older version of the page kept it, without a limit.
    distances: [{ ...DA40, takeoffM: 500, landingM: 400 }],
    runways: [runway("EDKB", 800)],
    powers: [{ ...DA40, power: "55 %" }],
  };
  const theirs = {
    ...mine,
    distances: [{ crossLimitKt: 0, ...mine.distances[0] }],
    powers: [{ ...DA40, power: "75 %" }],
  };
  assert.equal(changedBy(mine, theirs), 0);
  assert.equal(changedBy(mine, NONE), 0);
  assert.equal(changedBy(NONE, theirs), 0);
  assert.deepEqual(merged(mine, NONE), mine);
});

test("a backup is told by its name", () => {
  assert.ok(mayBeBackup({ name: "SkyDemonConnect backup 2027-01-02 (1).ZIP" }));
  assert.ok(!mayBeBackup({ name: "EDKB-EDFE.flightplan" }));
});
