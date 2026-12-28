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
 * The air at the ground, everywhere the same: a mild and dry day. Its wind is
 * the weather's there.
 */
const MILD = { temperature_2m: 15, pressure_msl: 1018, precipitation: 0 };

/** By how many times its gusts are stronger than a wind. */
const GUSTY = 1.65;

/** The units of the values asked for, those of a level without its pressure. */
const UNITS = {
  temperature_2m: "°C",
  pressure_msl: "hPa",
  precipitation: "mm",
  wind_speed: "kn",
  wind_gusts: "kn",
  wind_direction: "°",
  geopotential_height: "m",
};

/**
 * What Open-Meteo would answer to an address in a weather.
 *
 * @param {string} address
 * @param {Weather} [weather]
 * @param {Partial<typeof MILD>} [ground]
 */
function forecastFor(address, weather = WESTERLY, ground = {}) {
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
      // With several models the values have theirs behind their names.
      const models = list("models");
      const ends = models.length > 1 ? models.map((one) => `_${one}`) : [""];
      for (const name of list("hourly")) {
        // A level's, or that 10 m above the ground, else one of MILD.
        const [, what, hPa] = /^(.*)_(?:(\d+)hPa|10m)$/.exec(name) ?? [
          name,
          name,
        ];
        const metres = hPa
          ? Math.round(44330 * (1 - (hPa / 1013.25) ** 0.19))
          : 10;
        const at = { ft: metres / METRES, latitude, longitude };
        const values = time.map((_, hours) => {
          const [from, kt] = weather({ ...at, hours });
          return (
            {
              ...MILD,
              ...ground,
              wind_speed: Math.round(kt * 10) / 10,
              wind_gusts: Math.round(kt * GUSTY * 10) / 10,
              wind_direction: Math.round(from + 360) % 360,
            }[what] ?? metres
          );
        });
        for (const end of ends) {
          hourly[name + end] = values;
          units[name + end] = UNITS[what];
        }
      }
      const elevation = 100;
      return { latitude, longitude, elevation, hourly_units: units, hourly };
    });
  return JSON.stringify(places.length > 1 ? places : places[0]);
}

/** Whether a request is one for the wind. */
export const asksForWind = (request) =>
  request.url().startsWith("https://api.open-meteo.com/");

/** Whether it is the second one, for the airfields themselves. */
export const asksForFields = (request) =>
  asksForWind(request) &&
  new URL(request.url()).searchParams.get("models").includes(",");

/**
 * That as options.answer of browserTest takes it.
 *
 * @param {Weather} [weather]
 * @param {Partial<typeof MILD>} [ground]
 */
export const windOf = (weather, ground) => (request) =>
  asksForWind(request)
    ? answered(forecastFor(request.url(), weather, ground), 200)
    : null;

/**
 * The same, but the airfields' own answer without a model at some of its
 * places: they are from south to north.
 *
 * @param {string} model as asked for
 * @param {(i: number) => boolean} isWithout
 * @param {Weather} [weather]
 */
export const windWithout = (model, isWithout, weather) => (request) => {
  const answer = windOf(weather)(request);
  if (!asksForFields(request)) {
    return answer;
  }
  const places = JSON.parse(answer.body);
  for (const { hourly } of places.filter((_, i) => isWithout(i))) {
    for (const name of Object.keys(hourly)) {
      if (name.endsWith(`_${model}`)) {
        hourly[name] = hourly[name].map(() => null);
      }
    }
  }
  return { ...answer, body: JSON.stringify(places) };
};
