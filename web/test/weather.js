/**
 * A made-up answer of Open-Meteo's, as no test asks it, nor do the pictures.
 */
import { answered } from "./pilot.js";

/**
 * A wind: where it is from, in degrees, and its speed in kt.
 *
 * @typedef {(at: { ft: number, latitude: number, longitude: number, hours: number }) => [number, number]} Weather
 */

/**
 * From the west and stronger with the altitude, veering a little to the east
 * of the route. hours are those since the first one asked for.
 *
 * @type {Weather}
 */
export const WESTERLY = ({ ft, longitude, hours }) => [
  292 + ft / 500 + 6 * (longitude - 7.5) + hours,
  5 + ft / 340 + 3 * (longitude - 7.5),
];

/** The other way round, e.g. against the example's first flight. */
export const EASTERLY = (at) => {
  const [from, kt] = WESTERLY(at);
  return [from - 180, kt];
};

/** One wind everywhere. */
export const always = (from, kt) => () => [from, kt];

const METRES = 0.3048;

/**
 * What Open-Meteo would answer to an address in a weather.
 *
 * @param {string} address
 * @param {Weather} [weather]
 */
export function forecastFor(address, weather = WESTERLY) {
  const asked = new URL(address).searchParams;
  const list = (name) => asked.get(name).split(",");
  const [first, last] = ["start_hour", "end_hour"].map(
    (name) => Date.parse(asked.get(name) + "Z") / 1000,
  );
  const time = [];
  for (let at = first; at <= last; at += 3600) {
    time.push(at);
  }
  const longitudes = list("longitude").map(Number);
  const places = list("latitude")
    .map(Number)
    .map((latitude, i) => {
      const longitude = longitudes[i];
      const hourly = { time };
      const units = { time: "unixtime" };
      for (const name of list("hourly")) {
        const [, what, hPa] = /^(.*)_(\d+)hPa$/.exec(name);
        const metres = Math.round(44330 * (1 - (hPa / 1013.25) ** 0.19));
        const at = { ft: metres / METRES, latitude, longitude };
        hourly[name] = time.map((_, hours) => {
          const [from, kt] = weather({ ...at, hours });
          return (
            {
              wind_speed: Math.round(kt * 10) / 10,
              wind_direction: Math.round(from + 360) % 360,
            }[what] ?? metres
          );
        });
        units[name] = { wind_speed: "kn", wind_direction: "°" }[what] ?? "m";
      }
      return { latitude, longitude, hourly_units: units, hourly };
    });
  return JSON.stringify(places.length > 1 ? places : places[0]);
}

/** Whether a request is one for the wind. */
export const asksForWind = (request) =>
  request.url().startsWith("https://api.open-meteo.com/");

/**
 * That as options.answer of browserTest takes it.
 *
 * @param {Weather} [weather]
 */
export const windOf = (weather) => (request) =>
  asksForWind(request)
    ? answered(forecastFor(request.url(), weather), 200)
    : null;
