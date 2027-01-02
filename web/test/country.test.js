/** Where the browser is, by its clock, see page/country.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { usualCountry } from "../page/country.js";

test("the country is that of the clock, or none", () => {
  const all = {
    "Europe/Berlin": "DE",
    "Europe/Vienna": "AT",
    "Atlantic/Canary": "ES",
    "America/New_York": "US",
    "America/Argentina/San_Juan": "",
    "Europe/San": "",
    UTC: "",
    "": "",
  };
  for (const [zone, country] of Object.entries(all)) {
    assert.equal(usualCountry(zone), country, zone);
  }
  assert.match(usualCountry(), /^([A-Z]{2})?$/);
});
