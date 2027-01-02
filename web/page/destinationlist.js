/**
 * The destinations that were found: the weather at home, a small map, and a row
 * for each, the best first, whose tap opens the flight there. See destinations.js.
 */

/** @import { Destination, DestinationPlace, Destinations, DestinationSky, DestinationWeather, Mark } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { City } from "./destinationwords.js" */
/** @import { App } from "./types.d.ts" */

import { isGusty } from "../draw/words.js";
import {
  MAP,
  checkWords,
  groundOf,
  laidOut,
  markWords,
  named,
  skyWords,
  spread,
  timeText,
} from "./destinationwords.js";
import { h, s } from "./dom.js";
import { pointer } from "./nearby.js";
import { away, dot, heard, link, sign } from "./parts.js";
import { blowText, m } from "./runwaywords.js";
import { distance, zulu } from "./text.js";
import { CC_BY, OPEN_METEO } from "./windsheet.js";

/** How many are shown at first. */
const FIRST = 6;

/** How large the number of one is on the map. */
const DISC = 10;

/** The ground of a search's map, which stays as the map is made anew. */
let ground =
  /** @type {{ got: Destinations, element: SVGImageElement } | null} */ (null);

/** Of which search all are shown. */
let all = /** @type {Destinations | null} */ (null);

/**
 * @param {App} app
 * @param {Destinations} got
 * @param {boolean} isFar whether the flight back is too far ahead to be sure of its
 *   weather
 * @param {City[]} cities those to name on the map, the largest first
 * @param {(one: Destination) => void} take
 * @returns {Child}
 */
export function foundPart(app, got, isFar, cities, take) {
  const { home, back, backLast, found, by, wind } = got;
  const shown = all === got ? found : found.slice(0, FIRST);
  const more = found.length - shown.length;
  return [
    h(
      "ul",
      { class: "homes" },
      homeRow(home, `Takeoff ${zulu(home.at)}`),
      back && homeRow(back, backText(back.at, backLast), isFar),
    ),
    found.length === 0
      ? h(
          "p",
          { class: "note", role: "status" },
          dot("open"),
          h(
            "span",
            null,
            "None can be reached in that time and has a runway long enough in the weather then.",
          ),
        )
      : mapOf(got, shown, cities),
    found.length > 0 &&
      h(
        "ol",
        { class: "found" },
        shown.map((one, i) => row(one, i, take)),
      ),
    more > 0 &&
      link("more-destinations", `Show ${more} more`, () => {
        all = got;
        app.draw();
      }),
    found.length > 0 &&
      h("p", { class: "fine" }, checkWords(by, wind, found[0]?.leftM !== null)),
    h(
      "p",
      { class: "fine" },
      "Weather data by ",
      away(OPEN_METEO, "Open-Meteo.com"),
      found.length > 0 && [
        ", map by ",
        away("https://www.dwd.de", "Deutscher Wetterdienst"),
        ", made with Natural Earth, cities by ",
        away("https://www.geonames.org", "GeoNames"),
      ],
      ", ",
      away(CC_BY, "CC\u00a0BY\u00a04.0"),
      ".",
    ),
  ];
}

/**
 * When the flights back land.
 *
 * @param {number} first
 * @param {number | null} last
 */
const backText = (first, last) =>
  `Back home ${zulu(first)}` +
  (last !== null && zulu(last) !== zulu(first) ? ` to ${zulu(last)}` : "");

/**
 * The weather at home.
 *
 * @param {DestinationPlace} place
 * @param {string} what
 * @param {boolean} [isFar]
 */
const homeRow = (place, what, isFar = false) =>
  h(
    "li",
    null,
    skyOf(place.weather),
    h("b", null, place.airfield.id),
    h("span", { class: "what" }, what),
    weatherOf(place.weather),
    marksOf(place.marks),
    isFar && uncertain(),
  );

/** What is said of the weather on a flight back days from now. */
export const uncertain = () =>
  h(
    "span",
    { class: "judged" },
    h("span", null, dot("open"), "Forecast uncertain by then"),
  );

/**
 * @param {Destination} one
 * @param {number} i
 * @param {(one: Destination) => void} take
 */
function row(one, i, take) {
  const { place, country, nm, track, minutes, back } = one;
  const { lengthM, leftM, wet } = one;
  const { airfield, weather, marks } = place;
  return h(
    "li",
    null,
    h(
      "button",
      {
        type: "button",
        class: "destination",
        "data-do": `destination ${airfield.id}`,
        onclick: () => take(one),
      },
      h("i", { class: "rank" }, i + 1),
      skyOf(weather),
      h(
        "span",
        { class: "where" },
        h("b", null, airfield.id),
        " ",
        h("bdi", null, airfield.name),
        country && `, ${country}`,
      ),
      h("b", { class: "time" }, timeText(minutes)),
      h(
        "span",
        { class: "about" },
        h("span", null, pointer(track), distance(nm)),
        weatherOf(weather),
        h(
          "span",
          null,
          sign("landing"),
          leftM === null
            ? heard(m(lengthM), `runway ${m(lengthM)} long`)
            : heard(
                `${m(leftM)}${wet ? " wet" : ""}`,
                `${m(leftM)} of ${wet ? "wet " : ""}runway left`,
              ),
        ),
      ),
      marksOf(marks),
      back && [
        returns(),
        skyOf(back.place.weather),
        h(
          "span",
          { class: "where about" },
          h("span", null, zulu(back.place.at)),
          weatherOf(back.place.weather),
        ),
        h("b", { class: "time" }, timeText(back.minutes)),
        marksOf(back.place.marks),
      ],
    ),
  );
}

const DOTS = /** @type {const} */ ({
  bad: "red",
  warning: "amber",
  known: "open",
});

/** @param {Mark[]} marks */
const marksOf = (marks) =>
  marks.length > 0 &&
  h(
    "span",
    { class: "judged" },
    marks.map((mark) => h("span", null, dot(DOTS[mark.kind]), markWords(mark))),
  );

/**
 * The wind and the temperature.
 *
 * @param {DestinationWeather | null} weather
 */
const weatherOf = (weather) =>
  weather && [
    h(
      "span",
      null,
      weather.wind.kt === 0
        ? "calm"
        : blowText(weather.wind.from, weather.wind.kt),
      isGusty(weather.wind) && ` G${weather.wind.gustKt}`,
    ),
    weather.tempC !== null &&
      h("span", null, `${weather.tempC}\u00a0°C`.replace("-", "−")),
  ];

// ---- The signs of the sky

const CLOUD =
  "M5.4 14.5a3.4 3.4 0 0 1-.3-6.8 4.9 4.9 0 0 1 9.4-.5 3.7 3.7 0 0 1-.1 7.3Z";
const SUN = "M10 6.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6Z";
const RAYS =
  "M10 1.6v2M10 16.4v2M1.6 10h2M16.4 10h2M4.1 4.1l1.4 1.4M14.5 14.5l1.4 1.4M15.9 4.1l-1.4 1.4M5.5 14.5l-1.4 1.4";
/** A cloud with room below it. */
const HIGH =
  "M5.4 11.5a3.4 3.4 0 0 1-.3-6.8 4.9 4.9 0 0 1 9.4-.5 3.7 3.7 0 0 1-.1 7.3Z";

/** Each as its class and its path. @type {Record<DestinationSky | "", [string, string][]>} */
const SKIES = {
  clear: [
    ["sun", SUN],
    ["rays", RAYS],
  ],
  part: [
    ["sun", "M13 1.8a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.2Z"],
    [
      "cloud",
      "M5 17a3.2 3.2 0 0 1-.3-6.4 4.6 4.6 0 0 1 8.9-.4A3.4 3.4 0 0 1 13.5 17Z",
    ],
  ],
  cloudy: [["cloud", CLOUD]],
  fog: [["line", "M3 5.5h14M4.5 9h12M3 12.5h13M5 16h11"]],
  rain: [
    ["cloud", HIGH],
    ["drops", "M6.5 14l-1 3.2M10.5 14l-1 3.2M14.5 14l-1 3.2"],
  ],
  snow: [
    ["cloud", HIGH],
    ["flakes", "M6 14.6v.1M10 14.6v.1M14 14.6v.1M8 17.6v.1M12 17.6v.1"],
  ],
  storm: [
    ["cloud", HIGH],
    ["flash", "M10.8 9.5 7.6 14.4h2.6L9 18.6l4.2-5.6h-2.7l1.5-3.5Z"],
  ],
  "": [["line", "M5 10h10"]],
};

/**
 * The sky as a sign, with its name for a screen reader.
 *
 * @param {DestinationWeather | null} weather
 */
function skyOf(weather) {
  const sky = weather?.sky ?? "";
  return h(
    "span",
    { class: "sky-sign", title: skyWords(weather) },
    s(
      "svg",
      { viewBox: "0 0 20 20", "aria-hidden": "true" },
      SKIES[sky].map(([name, d]) => s("path", { class: name, d })),
    ),
    h("span", { class: "sr" }, `${skyWords(weather)}, `),
  );
}

// ---- The map

/** The sign of the flight back. */
const returns = () =>
  h(
    "span",
    { class: "returns" },
    s(
      "svg",
      { viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", { d: "M6 3 2.5 6.5 6 10M2.5 6.5h7a4 4 0 0 1 0 8H7" }),
    ),
    h("span", { class: "sr" }, "Back, "),
  );

/**
 * Where they are around home, north up, each by its number: the rows say all of
 * it, too.
 *
 * @param {Destinations} got
 * @param {Destination[]} shown
 * @param {City[]} cities
 */
function mapOf(got, shown, cities) {
  const { home, found, others } = got;
  const places = [...found.map(({ place }) => place), ...others];
  const { home: at, spots: all, ring, sides } = laidOut(home, places);
  const spots = spread(all.slice(0, shown.length), 2 * DISC + 1);
  const { width, height } = MAP;
  const names = named(cities, sides, [
    ...spots.map((spot) => ({ ...spot, wide: DISC, high: DISC })),
    ...all.slice(shown.length).map((spot) => ({ ...spot, wide: 3, high: 3 })),
    { ...at, wide: 5, high: 5 },
    { ...ring, wide: 22, high: 6 },
  ]);
  return s(
    "svg",
    {
      class: "around",
      viewBox: `0 0 ${width} ${height}`,
      "aria-hidden": "true",
    },
    groundFor(got, sides),
    s("rect", { class: "veil", width, height }),
    // Light below the lines, for the rivers and borders on the ground.
    ["edge", ""].map((edge) => [
      s("circle", { class: `ring ${edge}`, cx: at.x, cy: at.y, r: ring.r }),
      spots.map(({ x, y }) =>
        s("line", { class: `way ${edge}`, x1: at.x, y1: at.y, x2: x, y2: y }),
      ),
    ]),
    all
      .slice(shown.length)
      .map(({ x, y }) => s("circle", { class: "other", cx: x, cy: y, r: 2.5 })),
    names.map(({ name, x, y }) =>
      s("text", { class: "city", x, y: y + 4 }, name),
    ),
    s("circle", { class: "home", cx: at.x, cy: at.y, r: 4 }),
    s(
      "text",
      { class: "ring-name", x: ring.x, y: ring.y + 4 },
      `${ring.nm}\u00a0NM`,
    ),
    shown
      .map((_, i) =>
        s(
          "g",
          { class: "spot", onclick: () => focusRow(shown[i]) },
          s("circle", { cx: spots[i].x, cy: spots[i].y, r: DISC }),
          s("text", { x: spots[i].x, y: spots[i].y + 4 }, i + 1),
        ),
      )
      // The best lies on top.
      .reverse(),
  );
}

/**
 * What is below the places: the map is as well without it, where it doesn't come.
 *
 * @param {Destinations} got
 * @param {number[]} sides as laidOut has them
 */
function groundFor(got, sides) {
  if (ground?.got !== got) {
    const element = s("image", {
      ...{ href: groundOf(sides), width: MAP.width, height: MAP.height },
      preserveAspectRatio: "none",
      onload: () => element.classList.add("there"),
    });
    ground = { got, element };
  }
  return ground.element;
}

/** @param {Destination} one */
function focusRow({ place: { airfield } }) {
  const row = document.querySelector(`[data-do="destination ${airfield.id}"]`);
  if (row instanceof HTMLElement) {
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }
}
