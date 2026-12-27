/** What is said of money, and what is typed of it, see page/money.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CURRENCIES,
  amountOf,
  hasLargePrices,
  hourText,
  isCurrency,
  lacksPrice,
  priceText,
  symbolOf,
  usualCurrency,
} from "../page/money.js";

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

test("the currency is that of where the browser is, or none", () => {
  const all = {
    "Europe/Berlin": "EUR",
    "Atlantic/Canary": "EUR",
    "Europe/London": "GBP",
    "Europe/Zurich": "CHF",
    "America/New_York": "USD",
    "America/Toronto": "CAD",
    "Atlantic/Reykjavik": "ISK",
    UTC: "",
    "Asia/Tokyo": "",
    "Europe/San": "",
  };
  for (const [zone, currency] of Object.entries(all)) {
    assert.equal(usualCurrency(zone), currency, zone);
    assert.ok(isCurrency(currency), zone);
  }
  assert.ok(![null, "EURO", 1].some(isCurrency));
});

test("every currency has a sign or letters", () => {
  assert.deepEqual(["", "EUR", "CHF"].map(symbolOf), ["", "€", "CHF"]);
  assert.ok(CURRENCIES.every((one) => symbolOf(one) !== ""));
});

test("a rate and a price are written as typed", () => {
  assert.equal(plain(hourText(180, "EUR")), "€180 an hour");
  assert.equal(plain(hourText(1180.5, "CHF")), "CHF 1,180.50 an hour");
  assert.equal(plain(hourText(180, "")), "180 an hour");
  assert.equal(
    plain(priceText({ price: 2.899, per: "L" }, "EUR")),
    "€2.899 a litre",
  );
  assert.equal(
    plain(priceText({ price: 6.5, per: "USG" }, "USD")),
    "$6.50 a US gallon",
  );
});

test("an amount is taken however it is typed", () => {
  const hourly = { 180: 180, "€ 180": 180, "180,50 EUR": 180.5, "1,200": 1200 };
  for (const [text, value] of Object.entries(hourly)) {
    assert.equal(amountOf(text, true), value, text);
  }
  const litre = { "2,899": 2.899, 2.9: 2.9, "2.90 €": 2.9, ".95": 0.95 };
  for (const [text, value] of Object.entries(litre)) {
    assert.equal(amountOf(text), value, text);
  }
  // A litre is 1,200 in forints, and 1.2 in euros.
  assert.deepEqual(
    ["HUF", "EUR", ""].map((one) => amountOf("1,200", hasLargePrices(one))),
    [1200, 1.2, 1.2],
  );
  assert.deepEqual(["", "  "].map(amountOf), [0, 0]);
  for (const text of ["0", "-5", "abc", "1.2.3", "1e9", "10000000"]) {
    assert.equal(amountOf(text), null, text);
  }
});

test("only a rate without its fuel lacks a price", () => {
  const rate = { hourly: 120, withFuel: false, price: 0 };
  assert.equal(lacksPrice(rate), true);
  for (const other of [{ hourly: 0 }, { withFuel: true }, { price: 2 }]) {
    assert.equal(lacksPrice({ ...rate, ...other }), false);
  }
});
