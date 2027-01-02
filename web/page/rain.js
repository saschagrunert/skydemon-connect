/**
 * The rain radar on the large map: its switch, and below the map the time it is
 * of, from an hour ago on to what is reckoned for the next two. Only for a
 * flight that leaves soon or is on its way, and where the radar sees some of it:
 * there it is on, until the pilot switches it off, see layers.js.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { RainState, RainTimes } from "../draw/rain.js" */
/** @import { App } from "./types.d.ts" */

import { h, refill } from "./dom.js";
import { isIn, isLayerOn, setLayer } from "./layers.js";
import { mapButton, sign } from "./mapwords.js";
import { away } from "./parts.js";
import { departureOf } from "./picks.js";
import { zulu } from "./text.js";
import { CC_BY } from "./windsheet.js";

const MINUTE = 60_000;
/**
 * How long before the flight leaves there is a switch for it, and how long after
 * it would land: it may taxi, or leave late.
 */
const [SOON, AFTER] = [120 * MINUTE, 30 * MINUTE];
/** There is a new one this often, and it is there so long after its time. */
const [EVERY, LATE] = [5 * MINUTE, 6 * MINUTE];
/** The times there are, in steps of EVERY from the newest one on. */
const [FIRST, LAST] = [-12, 24];
/** How many steps on the next one is as they pass, and how soon it is, ms. */
const [STRIDE, PACE] = [3, 500];
/** How often it is looked whether there is a newer one, ms. */
const LOOKS = MINUTE;
/** How many times as long one that is still on its way is waited for. */
const WAITS = 8;
/** About what the radars see, in degrees. */
const SEEN = { south: 46, north: 55.9, west: 3.6, east: 16.5 };

const PLAY = "M5 3.5v9l7-4.5Z";
const PAUSE = "M5.5 3.5v9M10.5 3.5v9";

/**
 * Whether a flight has the radar.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {RouteMap} map
 */
export function hasRain(app, flight, plan, map) {
  const leaves = departureOf(app, flight, plan);
  const now = Date.now();
  if (leaves === null || leaves > now + SOON) {
    return false;
  }
  const lands = leaves + (plan.flown.minutes ?? 0) * MINUTE;
  return lands + AFTER >= now && isIn(map, SEEN);
}

const byLicence = () => [", ", away(CC_BY, "CC\u00a0BY\u00a04.0")];

/** Whose it is. */
export const rainCredit = () => [
  "© ",
  away("https://www.dwd.de", "Deutscher Wetterdienst"),
  byLicence(),
];

export class RainBar {
  isOn = false;
  /** Whether it is on and there is one, see Rain. */
  #state = /** @type {RainState} */ ("coming");
  /** The time of the newest one, ms, and the step from it that is shown. */
  #newest = 0;
  #step = 0;
  #timer = 0;
  #waited = 0;
  #looks = 0;

  /**
   * @param {() => void} turned called as it is turned on or off
   * @param {() => void} passed called now and then while it is on
   * @param {() => void} changed called as another one is to be shown
   */
  constructor(turned, passed, changed) {
    this.turned = turned;
    this.passed = passed;
    this.changed = changed;
    this.button = mapButton(
      "rain",
      { "aria-pressed": "false", hidden: true, onclick: () => this.#turn() },
      "Rain",
    );
    this.play = h("button", {
      type: "button",
      class: "time-play",
      "data-do": "rain-play",
      onclick: () => (this.#timer ? this.#stop() : this.#start()),
    });
    this.slider = h("input", {
      type: "range",
      min: FIRST,
      max: LAST,
      value: 0,
      "aria-label": "Time of the radar",
      oninput: () => {
        this.#step = Number(this.slider.value);
        this.#stop();
        this.changed();
      },
    });
    this.time = h("span", { class: "time-shown" });
    this.element = h(
      "div",
      { class: "layer", hidden: true },
      h("div", { class: "time-bar" }, this.play, this.slider, this.time),
      h(
        "p",
        { class: "fine whose-areas" },
        "0.1 ",
        h("i", { class: "rain-scale" }),
        " 150 mm/h © ",
        away("https://www.dwd.de", "DWD"),
        byLicence(),
      ),
    );
    this.#tell();
  }

  /**
   * The times to show: all of them, once they pass.
   *
   * @returns {RainTimes}
   */
  get times() {
    const newest = this.#newest;
    const length = this.#timer ? (LAST - FIRST) / STRIDE + 1 : 0;
    return {
      at: newest + this.#step * EVERY,
      others: Array.from(
        { length },
        (_, i) => newest + (FIRST + i * STRIDE) * EVERY,
      ),
      newest,
    };
  }

  /**
   * Has the switch there for a flight that has the radar, and on, if the pilot
   * left it so: what isn't there is off. To be called with each draw.
   *
   * @param {boolean} isThere
   */
  offer(isThere) {
    this.button.hidden = !isThere;
    const isOn = isThere && isLayerOn("rain");
    if (isOn !== this.isOn) {
      this.#set(isOn);
    }
    // Not as they pass.
    if (!this.#timer) {
      this.#renew();
    }
  }

  /** @param {RainState} state of the one shown */
  tell(state) {
    this.#state = state;
    this.#tell();
  }

  /** Has nothing go on, as the map is closed. */
  close() {
    this.#rest();
    window.clearInterval(this.#looks);
  }

  #rest() {
    window.clearInterval(this.#timer);
    this.#timer = 0;
  }

  /** Takes the newest one there is, but for a time picked, which stays. */
  #renew() {
    const newest = newestAt(Date.now());
    if (this.#step !== 0) {
      const passed = (newest - this.#newest) / EVERY;
      this.#step = Math.max(this.#step - passed, FIRST);
    }
    this.#newest = newest;
  }

  #turn() {
    const isOn = !this.isOn;
    setLayer("rain", isOn);
    this.#set(isOn);
    this.turned();
  }

  /** @param {boolean} isOn */
  #set(isOn) {
    this.close();
    if (isOn) {
      this.#newest = newestAt(Date.now());
      this.#step = 0;
      this.#looks = window.setInterval(this.passed, LOOKS);
    }
    this.isOn = isOn;
    this.#state = "coming";
    this.button.setAttribute("aria-pressed", String(isOn));
    this.element.hidden = !isOn;
    this.#tell();
  }

  #start() {
    this.#step = Math.round(this.#step / STRIDE) * STRIDE;
    // From the first one on, where it is at its end.
    if (this.#step === LAST) {
      this.#step = FIRST;
    }
    this.#timer = window.setInterval(() => {
      // One that is on its way is waited for.
      if (this.#state !== "coming" || ++this.#waited > WAITS) {
        this.#waited = 0;
        if (this.#step === LAST) {
          this.#renew();
          this.#step = FIRST;
        } else {
          this.#step += STRIDE;
        }
        this.changed();
      }
    }, PACE);
    this.changed();
  }

  #stop() {
    this.#rest();
    this.#tell();
  }

  #tell() {
    const isPlaying = this.#timer !== 0;
    this.play.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
    refill(this.play, sign(isPlaying ? PAUSE : PLAY));
    const [time, what] = [zulu(this.times.at), whatOf(this.#step, this.#state)];
    this.slider.value = String(this.#step);
    this.slider.setAttribute("aria-valuetext", `${time} ${what}`);
    refill(this.time, h("b", null, time), h("small", null, what));
  }
}

/** @param {number} now */
const newestAt = (now) => Math.floor((now - LATE) / EVERY) * EVERY;

/**
 * What a picture is, in a word.
 *
 * @param {number} step
 * @param {RainState} state
 */
const whatOf = (step, state) =>
  state === "lost"
    ? "didn't come"
    : state === "coming"
      ? "loading"
      : step > 0
        ? "forecast"
        : "radar";
