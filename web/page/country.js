/**
 * The country the browser is in, by its clock: its language may be English
 * anywhere. Its currency goes by it, and what it is asked about first, as an
 * airfield typed by its first letters.
 */

/** The time zones of a country, by their cities. */
const ZONES = {
  AD: "Andorra",
  AT: "Vienna",
  AU: "Sydney Melbourne Brisbane Perth Adelaide Hobart Darwin",
  BE: "Brussels",
  BG: "Sofia",
  CA: "Toronto Montreal Vancouver Edmonton Winnipeg Halifax Regina",
  CH: "Zurich",
  CY: "Nicosia",
  CZ: "Prague",
  DE: "Berlin Busingen",
  DK: "Copenhagen",
  EE: "Tallinn",
  ES: "Madrid Canary",
  FI: "Helsinki",
  FR: "Paris",
  GB: "London Belfast",
  GG: "Guernsey",
  GR: "Athens",
  HR: "Zagreb",
  HU: "Budapest",
  IE: "Dublin",
  IM: "Isle_of_Man",
  IS: "Reykjavik",
  IT: "Rome",
  JE: "Jersey",
  LI: "Vaduz",
  LT: "Vilnius",
  LU: "Luxembourg",
  LV: "Riga",
  MC: "Monaco",
  MT: "Malta",
  NL: "Amsterdam",
  NO: "Oslo",
  NZ: "Auckland",
  PL: "Warsaw",
  PT: "Lisbon Madeira Azores",
  RO: "Bucharest",
  SE: "Stockholm",
  SI: "Ljubljana",
  SK: "Bratislava",
  SM: "San_Marino",
  TR: "Istanbul",
  US:
    "New_York Chicago Denver Phoenix Los_Angeles Detroit Boise Anchorage " +
    "Honolulu",
  VA: "Vatican",
  ZA: "Johannesburg",
};

/**
 * The country of where the browser is, as ISO 3166-1 has it, "" where that isn't
 * certain.
 *
 * @param {string} [zone]
 */
export function usualCountry(
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  const city = (zone ?? "").split("/").pop();
  return (
    Object.entries(ZONES).find(([, cities]) =>
      cities.split(" ").some((one) => one === city),
    )?.[0] ?? ""
  );
}
