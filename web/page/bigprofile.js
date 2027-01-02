/**
 * The profile in its sheet, as large as the screen, to look closer at the
 * airspace on the way: a finger or the mouse moves it, two fingers, the wheel
 * and the keys look closer, as on the large map.
 */

/** @import { Flight } from "../planner.d.ts" */
/** @import { Around } from "../draw/profile.js" */
/** @import { Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */

import { textScale } from "../draw/frame.js";
import { leastOf, profileElement, skyOf } from "../draw/profile.js";
import { watchSize } from "../draw/sizes.js";
import { KINDS } from "../draw/spaces.js";
import { setAttributes } from "../draw/svg.js";
import { WHOLE, moved, zoomed } from "../draw/view.js";
import { fill, h } from "./dom.js";
import { Looking, MIDDLE } from "./looking.js";
import { boxesIn, unlessGone, zoomButtons } from "./mapwords.js";
import { notamsCredit } from "./notams.js";
import { away, nb } from "./parts.js";

/** Whose airspace it is, and the licence they give it under. */
export const OPENAIP = "https://www.openaip.net";
export const LICENCE = "https://creativecommons.org/licenses/by-nc/4.0/";

export class BigProfile {
  #look = WHOLE;
  #frame = 0;

  /**
   * Opens it, all of the flight in sight.
   *
   * @param {App} app
   * @param {Flight} flight
   * @param {() => Around} around the flight as picked
   * @param {() => void} closed
   */
  constructor(app, flight, around, closed) {
    this.flight = flight;
    this.around = around;
    this.closed = closed;
    this.picture = h("div", {
      class: "fd fd-profile",
      role: "img",
      tabindex: 0,
    });
    new Looking(this.picture, {
      zoom: (times, at) => this.#zoom(times, at),
      move: (east, south) => this.#move(east, south),
    });
    this.zooms = zoomButtons((times) => this.#zoom(times));
    this.tools = h("div", { class: "map-tools on-right" }, this.zooms.buttons);
    this.credit = h("p", { class: "fine credit" });
    this.element = h(
      "div",
      { class: "panel big-map" },
      h("h2", null, nb(flight.title)),
      h("div", { class: "map-frame" }, this.picture, this.tools),
      this.credit,
    );
    app.sheet(
      "Profile",
      () => this.element,
      () => this.#close(),
    );
    this.stopSizes = watchSize(this.picture, () => {
      if (this.picture.isConnected) {
        this.#drawSoon();
      } else {
        this.#close();
      }
    });
    this.draw();
  }

  #close() {
    this.stopSizes();
    cancelAnimationFrame(this.#frame);
    this.closed();
  }

  #drawSoon() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => unlessGone(() => this.draw()));
  }

  /** Draws it, also once more of what is around the flight is known. */
  draw() {
    const { picture, tools } = this;
    const { clientWidth: width, clientHeight: height } = picture;
    if (!width || !height) {
      return;
    }
    const around = this.around();
    const least = leastOf(around.pick);
    this.#look = zoomed(this.#look, 1, MIDDLE, least);
    this.zooms.tell(this.#look, least);
    const scale = textScale(width);
    const drawn = profileElement(
      around,
      this.#look,
      width / scale,
      height / scale,
      boxesIn(picture, tools).map(({ left, top, right, bottom }) => ({
        left: left / scale,
        top: top / scale,
        right: right / scale,
        bottom: bottom / scale,
      })),
    );
    setAttributes(drawn, { width, height });
    picture.replaceChildren(drawn);
    picture.setAttribute("aria-label", this.#label(around));
    fill(this.credit, creditOf(around));
  }

  /**
   * What a screen reader says of it: all airspace the flight is in.
   *
   * @param {Around} around
   */
  #label({ spaces: { spaces } }) {
    const all = spaces
      .filter((space) => space.in.length > 0)
      .map(({ kind, name, floor, ceiling, told }) =>
        [
          ...[KINDS[kind], name],
          floor && `from ${floor}`,
          ceiling && `${floor ? "to" : "up to"} ${ceiling}`,
          told && `(${told})`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    const through = all.length > 0 ? `, through ${all.join(", ")}` : "";
    return `Profile of ${this.flight.title}${through}`;
  }

  /** What of the picture is its sky, which is what a view is of. */
  #sky() {
    const { clientWidth: width, clientHeight: height } = this.picture;
    const scale = textScale(width);
    return skyOf(width / scale, height / scale);
  }

  /**
   * @param {number} times
   * @param {{ x: number, y: number }} [at] of the picture
   */
  #zoom(times, at) {
    const least = leastOf(this.around().pick);
    const { left, wide, high } = this.#sky();
    const place = at ? { x: (at.x - left) / wide, y: at.y / high } : MIDDLE;
    this.#look = zoomed(this.#look, times, place, least);
    this.#drawSoon();
  }

  /**
   * @param {number} east
   * @param {number} south
   */
  #move(east, south) {
    const { wide, high } = this.#sky();
    this.#look = moved(this.#look, east / wide, south / high);
    this.#drawSoon();
  }
}

/**
 * Whose the airspace is, and what it isn't for, and whose the NOTAMs are.
 *
 * @param {Around} around
 * @returns {Child[]}
 */
function creditOf({ spaces: { known, gaps, spaces } }) {
  const notams = spaces.filter(({ kind }) => kind === "NOTAM").length;
  const isTold = spaces.some(({ told }) => told);
  const credit = (notams > 0 || isTold) && [" ", notamsCredit(isTold), "."];
  if (!known || (spaces.length === notams && gaps.length > 0)) {
    return ["No airspace data here.", credit];
  }
  return [
    "Airspace © ",
    away(OPENAIP, "openAIP"),
    ", ",
    away(LICENCE, "CC BY-NC 4.0"),
    isTold
      ? ". A hint. Not to navigate by."
      : `. A hint: not when it is active${notams > 0 ? "" : ", and no NOTAM"}. Not to navigate by.`,
    credit,
  ];
}
