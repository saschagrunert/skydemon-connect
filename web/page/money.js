/**
 * What the flights cost in words, and the pilot's currency: SkyDemon's files
 * have none, so it is guessed by where the browser is, and picked where that
 * is wrong. Nothing is converted.
 */

/** @import { FuelPrice, Rate } from "../planner.d.ts" */

/** Those to pick: the ones asked for most first. */
export const CURRENCIES = [
  ...["EUR", "GBP", "USD", "CHF"],
  ...["AUD", "CAD", "CZK", "DKK", "HUF", "ISK", "NOK", "NZD"],
  ...["PLN", "RON", "SEK", "TRY", "ZAR"],
];

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export const isCurrency = (value) =>
  value === "" || CURRENCIES.includes(/** @type {string} */ (value));

/**
 * The time zones of a currency, by their cities: a browser's language may be
 * English anywhere, but its clock is that of where it is.
 */
const ZONES = {
  EUR:
    "Amsterdam Andorra Athens Berlin Bratislava Brussels Dublin Helsinki " +
    "Lisbon Ljubljana Luxembourg Madrid Malta Monaco Paris Riga Rome " +
    "San_Marino Sofia Tallinn Vatican Vienna Vilnius Zagreb Canary Madeira " +
    "Azores Nicosia",
  GBP: "London Belfast Guernsey Jersey Isle_of_Man",
  USD:
    "New_York Chicago Denver Phoenix Los_Angeles Detroit Boise Anchorage " +
    "Honolulu",
  CHF: "Zurich Vaduz",
  CZK: "Prague",
  DKK: "Copenhagen",
  HUF: "Budapest",
  NOK: "Oslo",
  PLN: "Warsaw",
  RON: "Bucharest",
  SEK: "Stockholm",
  AUD: "Sydney Melbourne Brisbane Perth Adelaide Hobart Darwin",
  CAD: "Toronto Montreal Vancouver Edmonton Winnipeg Halifax Regina",
  ISK: "Reykjavik",
  NZD: "Auckland",
  TRY: "Istanbul",
  ZAR: "Johannesburg",
};

/**
 * The currency of where the browser is, "" where that isn't certain.
 *
 * @param {string} [zone]
 */
export function usualCurrency(
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const city = (zone ?? "").split("/").pop();
  return (
    Object.entries(ZONES).find(([, cities]) =>
      cities.split(" ").some((one) => one === city),
    )?.[0] ?? ""
  );
}

/**
 * How a currency is written, e.g. "€" or "CHF", "" for none.
 *
 * @param {string} currency
 */
export const symbolOf = (currency) =>
  currency &&
  (new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  })
    .formatToParts(0)
    .find(({ type }) => type === "currency")?.value ??
    "");

/**
 * An amount as the pilot or SkyDemon has it: with what is behind its point,
 * but of a whole one nothing.
 *
 * @param {number} value
 * @param {string} currency
 */
export function amountText(value, currency) {
  const symbol = symbolOf(currency);
  const figure = value.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 3,
  });
  return symbol + (/^\p{L}/u.test(symbol) ? "\u00a0" : "") + figure;
}

/**
 * What an hour costs, e.g. "€180 an hour".
 *
 * @param {number} hourly
 * @param {string} currency
 */
export const hourText = (hourly, currency) =>
  `${amountText(hourly, currency)} an\u00a0hour`;

/** The fuels as pilots call them. */
export const FUELS = {
  avgas: "Avgas",
  mogas: "Mogas",
  jet: "Jet-A1",
  diesel: "Diesel",
  "": "fuel",
};

/** @type {(fuel: keyof typeof FUELS) => string} a fuel within a sentence */
export const fuelWord = (fuel) =>
  fuel === "jet" ? FUELS.jet : FUELS[fuel].toLowerCase();

/** What a price is for. */
export const PER = { L: "a\u00a0litre", USG: "a\u00a0US\u00a0gallon" };

/**
 * What a fuel costs, e.g. "€2.90 a litre".
 *
 * @param {Pick<FuelPrice, "price" | "per">} price
 * @param {string} currency
 */
export const priceText = ({ price, per }, currency) =>
  `${amountText(price, currency)}\u00a0${PER[per]}`;

/**
 * Whether what an aircraft costs lacks the price of its fuel.
 *
 * @param {Rate} rate
 */
export const lacksPrice = ({ hourly, withFuel, price }) =>
  hourly > 0 && !withFuel && price <= 0;

/**
 * What a fuel is bought by where nobody has said it: by the litre, but where
 * it is paid in US dollars.
 *
 * @param {string} currency
 * @returns {FuelPrice["per"]}
 */
export const usualPer = (currency) => (currency === "USD" ? "USG" : "L");

/**
 * What is typed as an amount of money, also as "2,90" or "€180", 0 for
 * nothing and null for what can't be one.
 *
 * @param {string} text
 * @param {boolean} [isLarge] whether "1,200" is above a thousand, as of an
 *   hour, not a little more than one, as of a litre: see hasLargePrices
 */
export function amountOf(text, isLarge = false) {
  const bare = text
    .replace(/[\s'’]/g, "")
    .replace(/^(\p{Sc}|\p{L}+\.?)|(\p{Sc}|\p{L}+\.?)$/gu, "");
  if (bare === "") {
    return text.trim() === "" ? 0 : null;
  }
  const digits = isLarge ? bare.replace(/[.,](?=\d{3}(\D|$))/g, "") : bare;
  const value = Number(
    /^\d*[.,]?\d*$/.test(digits) ? digits.replace(",", ".") : NaN,
  );
  return value > 0 && value <= MOST ? value : null;
}

/**
 * Whether even a litre costs hundreds in a currency.
 *
 * @param {string} currency
 */
export const hasLargePrices = (currency) =>
  currency === "HUF" || currency === "ISK";

/** The most a rate or a price can be, as the Go part has it. */
const MOST = 1e6;
