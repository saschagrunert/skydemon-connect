/**
 * Made-up answers of Open-Meteo and metars.eu, as no test asks them, nor do
 * the pictures.
 */
import { answered } from "./pilot.js";

/**
 * A wind: where it is from, in degrees, and its speed in kt.
 *
 * @typedef {{ ft: number, latitude: number, longitude: number, hours: number, model: string }} At
 * @typedef {(at: At) => [number, number]} Weather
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
const MILD = {
  temperature_2m: 15,
  pressure_msl: 1018,
  precipitation: 0,
  cloud_cover: 0,
  cloud_cover_low: 30,
  weather_code: 1,
  freezing_level_height: 3500,
  cape: 0,
};

/** By how many times its gusts are stronger than a wind. */
const GUSTY = 1.65;

/** The units of the values asked for, those of a level without its pressure. */
const UNITS = {
  temperature_2m: "°C",
  pressure_msl: "hPa",
  precipitation: "mm",
  cloud_cover: "%",
  cloud_cover_low: "%",
  weather_code: "wmo code",
  freezing_level_height: "m",
  cape: "J/kg",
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
 * @param {Partial<Record<keyof typeof MILD, number | ((at: At) => number)>>} [ground]
 *   each as a number everywhere, or by the place and the hour as a weather is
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
        const place = { ft: metres / METRES, latitude, longitude };
        const valueOf = (model, hours) => {
          const at = { ...place, hours, model };
          const [from, kt] = weather(at);
          if (typeof ground[what] === "function") {
            return ground[what](at);
          }
          return (
            {
              ...MILD,
              ...ground,
              wind_speed: Math.round(kt * 10) / 10,
              wind_gusts: Math.round(kt * GUSTY * 10) / 10,
              wind_direction: Math.round(from + 360) % 360,
            }[what] ?? metres
          );
        };
        for (const [i, end] of ends.entries()) {
          hourly[name + end] = time.map((_, hours) =>
            valueOf(models[i], hours),
          );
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
 * @param {Parameters<typeof forecastFor>[2]} [ground]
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

/** Whether a request is one for a METAR or a TAF. */
export const asksForReport = (request) =>
  request.url().startsWith("https://metars.eu/api/");

/** Which one, e.g. "taf EDDK". */
export const whichReport = (request) => {
  const [kind, station] = request.url().split("/").slice(-2);
  return `${kind.slice(0, -1)} ${station}`;
};

/**
 * What metars.eu has of some stations, by what whichReport calls them, as
 * windTest's report: of all others none, as a station without gets a 404,
 * which tests/browsers.js would count as wrong.
 *
 * @param {Record<string, string>} texts as sent, e.g. "EDXA 201320Z …"
 */
export const reportsOf = (texts) => (request) => {
  const which = whichReport(request);
  const [, station] = which.split(" ");
  const rawText = texts[which];
  return answered(
    JSON.stringify(rawText === undefined ? [] : [{ station, rawText }]),
    200,
  );
};

/**
 * Those of the example's flight on the day of the tests, 20 June at 13:42Z:
 * EDKB has none, nor has EDFE, so they are of the airports beside them.
 */
export const REPORTS = {
  "metar EDDK": "EDDK 201320Z AUTO 29006KT 9999 FEW042 15/08 Q1018 NOSIG",
  "taf EDDK":
    "TAF EDDK 201100Z 2012/2118 28007KT 9999 SCT040 BECMG 2018/2020 25008KT",
  "metar EDDF": "EDDF 201320Z 26008KT 9999 FEW040 SCT060 17/09 Q1017 NOSIG",
  "taf EDDF":
    "TAF EDDF 201100Z 2012/2118 27010KT 9999 SCT045 BECMG 2018/2020 25008KT",
};

/**
 * The ground of a day with low clouds at first, and showers and a storm later:
 * the hours are those from now on, in the tests' own.
 */
export const SHOWERY = {
  cloud_cover_low: ({ hours }) =>
    [100, 95, 80, 60, 40, 30][hours] ?? 20 + hours,
  precipitation: ({ hours }) =>
    [0, 0, 0, 0, 0.3, 1.2, 3.4, 2.1, 0.4][hours] ?? 0,
  weather_code: ({ hours }) =>
    hours > 20 ? 45 : hours > 5 && hours < 8 ? 95 : 3,
};

/** Two beside the example's route, which has none on its way. */
const BESIDE = [
  "M\tEDRK\tKoblenz-Winningen\t50.3256\t7.5286\t640\t06 1175 asphalt 4 4",
  "M\tEDXW\tWesterwald\t50.47\t8.02\t1966\t13 1620 asphalt 4 4",
];

/** Low clouds at one of them, and nothing at the other. */
export const LOW = {
  ...REPORTS,
  "metar EDXW": "EDXW 201320Z AUTO 29012KT 4000 BR BKN009 12/11 Q1017",
  "metar EDRK": "EDRK 201320Z 29006KT CAVOK 17/08 Q1018",
};
/** Has the page know these airports, too. */
export const withMore = (page) =>
  page.route("**/airports.txt", async (route) => {
    const text = await (await route.fetch()).text();
    const [head, ...lines] = text.trimEnd().split("\n");
    const latitude = (line) => Number(line.split("\t")[3]);
    const all = [...lines, ...BESIDE].sort((a, b) => latitude(a) - latitude(b));
    await route.fulfill({
      contentType: "text/plain",
      body: [head, ...all, ""].join("\n"),
    });
  });
