/**
 * The GAFOR on the large map: how well one can fly by sight in the areas of
 * Germany and along the routes of Austria and Switzerland, for two days ahead.
 * It is this project's own, made of DWD's weather model every 3 hours, see
 * internal/gafor, and no official one: the page says so below the map.
 *
 * It is on as the map opens, until the pilot switches it off, see layers.js, for
 * a flight by sight that it is for. Others have the switch, where it has some of
 * their route. All ask for the same file, which says nothing of a flight.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { WayGafor } from "../draw/types.d.ts" */
/** @import { Gafor, GaforPlace, Outlook } from "./gaforwords.js" */
/** @import { Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */

import { classOf, isWithin } from "../draw/gafor.js";
import { h, refill } from "./dom.js";
import { STOPPED, answerOf } from "./fetch.js";
import {
  CLASSES,
  LIMITS,
  classWords,
  cloudWords,
  gaforOf,
  hasTime,
  periodAt,
  periodWords,
  runWords,
  visibilityWords,
  weatherWords,
} from "./gaforwords.js";
import { isIn, isLayerOn, setLayer } from "./layers.js";
import { LoadError, loaded } from "./load.js";
import { mapButton } from "./mapwords.js";
import { ringsOn } from "./notamareas.js";
import { dot, link } from "./parts.js";
import { departureOf, routeOf } from "./picks.js";
import { feet } from "./text.js";

/** Where .github/workflows/gafor.yml puts it: GitHub, as the page itself. */
const FORECAST =
  "https://raw.githubusercontent.com/saschagrunert/skydemon-connect/gafor/gafor.json";
/** How long one that came is taken for the newest, ms. */
const FRESH = 30 * 60_000;
/** How often it is looked whether that is over, and what time it is, ms. */
const LOOKS = 60_000;
/** Where its areas and routes are, in degrees. */
const AREA = { south: 45.7, north: 55.2, west: 5.5, east: 17.3 };
/** How far ahead it goes at least, and how long after a flight it is for it. */
const [AHEAD_MS, AFTER] = [42 * 60 * 60_000, 30 * 60_000];
/** How near a tap is to a route that it is for, px. */
const NEAR = 16;
/** How many periods are told of a place tapped. */
const AHEAD = 4;

/** What a tap on the map shows: a place, by its id, or what the classes are. */
const LEGEND = "legend";

// For this visit, whichever flight's map is open.

let places = /** @type {GaforPlace[]} */ ([]);
let gafor = /** @type {Gafor | null} */ (null);
/** When that was asked for, in ms. */
let asked = -Infinity;

/**
 * Whether a flight has the GAFOR, and whether it is for it: one by sight, which
 * isn't over, and doesn't leave after the GAFOR's end.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {RouteMap} map
 */
export function gaforFor(app, flight, plan, map) {
  const [leaves, now] = [departureOf(app, flight, plan), Date.now()];
  const lands = (leaves ?? now) + (plan.flown.minutes ?? 0) * 60_000;
  return {
    isThere: isIn(map, AREA),
    isFor:
      routeOf(flight, plan).rules !== "IFR" &&
      lands + AFTER >= now &&
      (leaves ?? now) < now + AHEAD_MS,
  };
}

/** @param {GaforPlace} place */
const idOf = ({ country, nr }) => country + nr;

export class GaforLayer {
  isOn = false;
  /** Whether it is for the flight, and what the pilot picked on this map. */
  #isFor = false;
  #turned = /** @type {boolean | null} */ (null);
  /** Of one that isn't there: gone is for a page that is out of date. */
  #state = /** @type {"coming" | "lost" | "gone"} */ ("coming");
  /** What the bar says is missing, "" for the time of one there or coming. */
  #told = /** @type {"" | "lost" | "gone" | null} */ (null);
  #asking = /** @type {AbortController | null} */ (null);
  #looks = 0;
  /** When the period picked begins, null for that of the departure. */
  #picked = /** @type {number | null} */ (null);
  #read = "";
  #shown = /** @type {WayGafor[]} */ ([]);

  /**
   * @param {() => number | null} departure when the flight leaves, null for not
   *   known
   * @param {() => void} changed draws the map anew
   * @param {() => void} came draws it anew for what the pilot didn't do
   * @param {() => void} read has nothing else read on it
   */
  constructor(departure, changed, came, read) {
    this.departure = departure;
    this.changed = changed;
    this.came = came;
    this.read = read;
    this.button = mapButton(
      "gafor",
      { "aria-pressed": "false", hidden: true, onclick: () => this.#turn() },
      "GAFOR",
    );
    this.time = h("b");
    this.beyond = h(
      "p",
      { class: "fine", hidden: true },
      "It doesn't go as far as your departure.",
    );
    this.slider = h("input", {
      type: "range",
      min: 0,
      step: 1,
      "aria-label": "Time of the GAFOR",
      "data-do": "gafor-time",
      oninput: () => {
        const { from = 0, length = 0 } = gafor ?? {};
        this.#picked = from + Number(this.slider.value) * length;
        this.#tell();
        changed();
      },
    });
    this.bar = h("div", { class: "layer gafor-bar", hidden: true });
  }

  /**
   * Has the switch there for a flight that has it, and on, as the pilot left it,
   * for one that it is for. To be called with each draw.
   *
   * @param {{ isThere: boolean, isFor: boolean }} what
   */
  offer({ isThere, isFor }) {
    this.button.hidden = !isThere;
    this.#isFor = isFor;
    const isOn = isThere && (this.#turned ?? (isFor && isLayerOn("gafor")));
    if (isOn !== this.isOn) {
      this.#set(isOn);
    }
  }

  /** Asks for it once more, where it is on and didn't come. */
  again() {
    if (this.isOn && !this.#gafor) {
      void this.#get();
      this.#tell();
    }
  }

  /** Nothing is waited for any more. */
  close() {
    window.clearInterval(this.#looks);
    this.#asking?.abort(STOPPED);
  }

  /** @param {boolean} isOn */
  #set(isOn) {
    this.isOn = isOn;
    this.button.setAttribute("aria-pressed", String(isOn));
    this.bar.hidden = !isOn;
    if (this.#read) {
      this.#read = "";
      this.read();
    }
    window.clearInterval(this.#looks);
    if (isOn) {
      if (!this.#gafor) {
        asked = -Infinity;
      }
      this.#looks = window.setInterval(this.came, LOOKS);
      this.#renew();
      this.#tell();
    }
  }

  #turn() {
    this.#turned = !this.isOn;
    // That of a flight it isn't for is for this map alone.
    if (this.#isFor) {
      setLayer("gafor", this.#turned);
    }
    this.#set(this.#turned);
    this.changed();
  }

  /** Asks for a newer one, once in a while. */
  #renew() {
    if (this.isOn && Date.now() - asked > FRESH) {
      void this.#get();
    }
  }

  async #get() {
    if (this.#asking) {
      return;
    }
    const stop = new AbortController();
    this.#asking = stop;
    this.#state = "coming";
    asked = Date.now();
    try {
      const [all, { status, bytes }] = await Promise.all([
        places.length > 0
          ? places
          : loaded("gafor/places.json").then((answer) => answer.json()),
        answerOf(FORECAST, stop, { redirect: "error" }),
      ]);
      places = all;
      gafor =
        (status === 200 &&
          gaforOf(JSON.parse(new TextDecoder().decode(bytes)))) ||
        gafor;
      this.#state = "lost";
    } catch (error) {
      // What came before stays.
      const isGone = error instanceof LoadError && error.why === "gone";
      this.#state = isGone ? "gone" : "lost";
    }
    this.#asking = null;
    if (stop.signal.reason === STOPPED) {
      asked = -Infinity;
    } else {
      this.#tell();
      this.came();
    }
  }

  /** The forecast, null for none, or for one that is over. */
  get #gafor() {
    const now = Date.now();
    return this.isOn && gafor && now < gafor.from + gafor.length * gafor.count
      ? gafor
      : null;
  }

  /**
   * Which period is shown.
   *
   * @param {Gafor} of
   */
  #period(of) {
    // Not one that is over, of a flight that left.
    const leaves = Math.max(this.departure() ?? 0, Date.now());
    return periodAt(of, this.#picked ?? leaves);
  }

  /** Says in the bar what the map shows. */
  #tell() {
    const of = this.#gafor;
    const told = of || this.#state === "coming" ? "" : this.#state;
    // What is there stays the same element, or a finger on it would lose it.
    if (told !== this.#told) {
      this.#told = told;
      refill(this.bar, told ? this.#missing(told) : this.#barParts());
    }
    this.slider.disabled = !of;
    if (!of) {
      // As high as the one to come: the map stays as large, and its rain.
      this.time.textContent = "Loading";
      return;
    }
    const period = this.#period(of);
    const now = Date.now();
    const words = periodWords(of, period, now);
    this.slider.max = String(of.count - 1);
    this.slider.value = String(period);
    this.slider.setAttribute("aria-valuetext", words);
    this.time.textContent = words;
    const leaves = this.departure() ?? 0;
    this.beyond.hidden = leaves < now || hasTime(of, leaves);
  }

  /** @returns {Child} */
  #barParts() {
    return [
      h(
        "div",
        { class: "time-bar" },
        this.slider,
        h(
          "span",
          { class: "time-shown" },
          this.time,
          h("small", null, "GAFOR"),
        ),
      ),
      h(
        "button",
        {
          type: "button",
          class: "gafor-classes",
          "data-do": "gafor-legend",
          "aria-label": "What the classes mean",
          onclick: () => this.#toggle(LEGEND),
        },
        CLASSES.map(([letter, name]) =>
          h("span", null, chip(letter), h("span", null, name)),
        ),
      ),
      h("p", { class: "fine" }, CALCULATED),
      this.beyond,
    ];
  }

  /**
   * @param {"lost" | "gone"} why
   * @returns {Child}
   */
  #missing(why) {
    const words = {
      lost: [
        dot("amber"),
        "No GAFOR came. ",
        link("gafor-again", "Try again", () => this.again()),
      ],
      gone: [
        dot("amber"),
        "There is a new version of this page. ",
        link("gafor-reload", "Reload the page", () => location.reload()),
      ],
    };
    return h("p", { role: "status" }, words[why]);
  }

  /** @param {string} read */
  #toggle(read) {
    this.#read = this.#read === read ? "" : read;
    this.read();
    this.changed();
  }

  /**
   * What the map draws of it.
   *
   * @param {Pick<RouteMap, "world">} map
   * @returns {WayGafor[]}
   */
  on({ world }) {
    this.#renew();
    this.#tell();
    const of = this.#gafor;
    const period = of ? this.#period(of) : 0;
    this.#shown = of
      ? places.flatMap((place) => {
          const outlook = of.places.get(idOf(place))?.[period];
          return outlook
            ? {
                id: idOf(place),
                nr: place.nr,
                class: outlook.class,
                isArea: place.ring !== undefined,
                corners: ringsOn(world, [place.ring ?? place.line ?? []])[0],
              }
            : [];
        })
      : [];
    return this.#shown;
  }

  /**
   * Reads what a tap is on, a route before the area below it, and says whether
   * there is anything: not what is read already.
   *
   * @param {{ x: number, y: number }} place as shares of the map
   * @param {number} across how wide all of the map would be, px
   * @param {number} down how high
   */
  tap({ x, y }, across, down) {
    /** @type {(one: WayGafor) => [number, number][]} */
    const px = ({ corners }) =>
      corners.map((corner) => [corner.x * across, corner.y * down]);
    const [atX, atY] = [x * across, y * down];
    const routes = this.#shown
      .filter(({ isArea }) => !isArea)
      .map((one) => ({ one, far: farFrom(px(one), atX, atY) }))
      .filter(({ far }) => far <= NEAR)
      .sort((a, b) => a.far - b.far);
    const found =
      routes[0]?.one ??
      this.#shown.find((one) => one.isArea && isWithin(px(one), atX, atY));
    const read = found && found.id !== this.#read ? found.id : "";
    this.#read = read;
    return read !== "";
  }

  /** Reads nothing any more. */
  forget() {
    this.#read = "";
  }

  /**
   * What is read, null for nothing.
   *
   * @returns {Child}
   */
  part() {
    if (this.#read === LEGEND) {
      return legendPart();
    }
    const of = this.#gafor;
    if (!of || !this.#read) {
      return null;
    }
    const place = places.find((one) => idOf(one) === this.#read);
    const all = of.places.get(this.#read);
    return place && all ? placePart(of, place, all, this.#period(of)) : null;
  }
}

const CALCULATED =
  "Calculated by SkyDemonConnect from DWD's weather model, not an official GAFOR.";

/** @param {string} name */
const chip = (name) => h("b", { class: `gafor-chip ${classOf(name)}` }, name);

/**
 * A place, for the period picked and those after it.
 *
 * @param {Gafor} of
 * @param {GaforPlace} place
 * @param {Outlook[]} all
 * @param {number} period
 * @returns {Child}
 */
function placePart(of, { nr, name, refFt }, all, period) {
  const now = Date.now();
  const outlook = all[period];
  const first = Math.min(period, Math.max(of.count - AHEAD, 0));
  const rows = [
    ["Clouds", cloudWords(outlook, refFt)],
    ["Visibility", visibilityWords(outlook)],
    outlook.weather && ["Weather", weatherWords(outlook.weather)],
  ].filter((row) => Array.isArray(row));
  return [
    h("h3", null, `${nr} ${name}`),
    h(
      "ol",
      { class: "gafor-periods" },
      all
        .slice(first, first + AHEAD)
        .map((one, i) =>
          h(
            "li",
            { "aria-current": first + i === period ? "true" : undefined },
            chip(one.class),
            h("span", null, periodWords(of, first + i, now)),
          ),
        ),
    ),
    h("p", null, h("b", null, classWords(outlook.class))),
    h(
      "dl",
      { class: "gafor-why" },
      rows.map(([what, words]) =>
        h("div", null, h("dt", null, what), h("dd", null, words)),
      ),
    ),
    h(
      "p",
      { class: "fine" },
      `Reference ${feet(refFt)}. The model ran at ${runWords(of, now)}.`,
    ),
  ];
}

/** What the classes mean, as tables of their limits. */
const legendPart = () => [
  h("h3", null, "GAFOR classes"),
  LIMITS.map(({ of, ft, km, rows }) =>
    h(
      "table",
      { class: "gafor-limits" },
      h("caption", null, of),
      h(
        "tbody",
        null,
        rows.map((row, i) =>
          h(
            "tr",
            null,
            h("th", { scope: "row" }, ft[i]),
            row.map((name) => h("td", null, chip(name))),
          ),
        ),
      ),
      h(
        "tfoot",
        null,
        h(
          "tr",
          null,
          h("th", { scope: "row" }, "ft / km"),
          km.map((from) => h("th", { scope: "col" }, from)),
        ),
      ),
    ),
  ),
  h(
    "p",
    { class: "fine" },
    "By the ceiling, above the place's reference altitude, and the visibility.",
  ),
];

/**
 * How far a place is from a line, px.
 *
 * @param {[number, number][]} corners
 * @param {number} x
 * @param {number} y
 */
function farFrom(corners, x, y) {
  let far = Infinity;
  for (let i = 1; i < corners.length; i++) {
    const [[ax, ay], [bx, by]] = [corners[i - 1], corners[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const all = dx * dx + dy * dy;
    const share = all > 0 ? ((x - ax) * dx + (y - ay) * dy) / all : 0;
    const on = Math.min(Math.max(share, 0), 1);
    far = Math.min(far, Math.hypot(x - ax - on * dx, y - ay - on * dy));
  }
  return far;
}
