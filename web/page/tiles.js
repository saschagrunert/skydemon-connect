/**
 * The four tiles of a phone below the three numbers: whether the fuel, the
 * balance, the runways and the weather are all right, each as a mark, one
 * figure and a small picture. A tap goes to what is behind it.
 */

/** @import { Flight, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { State } from "./state.js" */

import { extentOf } from "../draw/envelope.js";
import { beyondBy, nearest, unitOf } from "../draw/limits.js";
import { h, s } from "./dom.js";
import { uncounted } from "./alternate.js";
import { isComing } from "./byitself.js";
import { goToPart } from "./fold.js";
import { enoughOf } from "./fuel.js";
import { percent } from "./gauge.js";
import { skyOf } from "./minima.js";
import { closuresOf } from "./notams.js";
import { openWay } from "./onway.js";
import { classes, dot, tick } from "./parts.js";
import { runwaysLine } from "./runways.js";
import { pickedAt } from "./runwaysheet.js";
import { windAt } from "./runwaywords.js";
import { fuelState, runwaysState, weightState } from "./state.js";
import { fuelUnit, number, signed, tenth, weight } from "./text.js";
import { overOf } from "./weight.js";
import { addWind } from "./windsheet.js";

/**
 * What a tile shows.
 *
 * @typedef {object} Tile
 * @property {string} name
 * @property {State | null} state null for one that says no more than its figure
 * @property {string} figure
 * @property {string} unit
 * @property {string} said all of it, for a screen reader
 * @property {Child} picture
 * @property {(() => void) | null} act null where the page has nothing of it to
 *   go to: then it is no button
 */

/**
 * The tiles of a flight whose aircraft is known.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const tilesPart = (app, flight, plan) =>
  h(
    "div",
    { class: "tiles" },
    [
      fuelTile(flight, plan),
      balanceTile(plan),
      runwaysTile(app, flight, plan),
      weatherTile(app, flight, plan),
    ].map(tile),
  );

/**
 * Those of what is loaded, for the sheet that changes it: the fuel, the weight
 * and the balance, which lead nowhere.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const loadTiles = (flight, plan) =>
  h(
    "div",
    { class: "tiles three" },
    [fuelTile(flight, plan), weightTile(plan), balanceTile(plan)].map((one) =>
      tile({ ...one, act: null }),
    ),
  );

/** @param {Tile} tile */
const tile = ({ name, state, figure, unit, said, picture, act }) =>
  h(
    act ? "button" : "div",
    {
      class: classes("tile", state),
      "aria-label": `${name}: ${said}`,
      ...(act
        ? {
            type: "button",
            "data-do": "tile-" + name.toLowerCase(),
            onclick: act,
          }
        : { role: "group" }),
    },
    h(
      "span",
      { class: "l" },
      name,
      state === "ok" ? tick() : state && dot(state),
    ),
    h("b", null, figure, unit && h("small", null, `\u00a0${unit}`)),
    picture,
  );

/** What stands for a figure that nobody knows. */
const UNKNOWN = "–";

/**
 * A bar with how much there is, and a mark at the limit.
 *
 * @param {number} part of 1
 * @param {number} limit alike
 */
const bar = (part, limit) =>
  h(
    "span",
    { class: "meter" },
    h("i", { style: { width: percent(Math.min(part, 1), 1) } }),
    h("u", { style: { left: percent(Math.min(limit, 1), 1) } }),
  );

/**
 * How much fuel is above the minimum, or missing: the bar is what is in the
 * tanks, its mark the minimum.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Tile}
 */
function fuelTile({ fuelUnit: unit }, plan) {
  const { needed, usable } = plan.flown;
  const spare = needed?.spare ?? null;
  // Without either there is no card, see fuelCard.
  const act = needed || plan.fuel ? () => goToPart("fuel") : null;
  // The longest has no room, and stands with what is left above.
  const shown = fuelUnit(unit).length <= 3 ? fuelUnit(unit) : "";
  const rest = { name: "Fuel", state: fuelState(plan), act };
  if (!needed || spare === null) {
    const all = needed?.total ?? null;
    return {
      ...rest,
      figure: all === null ? UNKNOWN : tenth(all),
      unit: all === null ? "" : shown,
      said: all === null ? "not checked" : `minimum ${tenth(all)}`,
      picture: bar(0, 0),
    };
  }
  const whole = Math.max(needed.total, usable ?? 0, 1);
  const { first } = enoughOf(needed, {
    unit,
    way: null,
    empty: "",
    filling: "",
    without: uncounted(plan.flown),
  });
  return {
    ...rest,
    figure: signed(spare, tenth),
    unit: shown,
    said: first,
    picture: bar((usable ?? 0) / whole, needed.total / whole),
  };
}

/**
 * How far the weight is below the maximum, or above: the bar is what it
 * weighs, its mark the maximum.
 *
 * @param {Plan} plan
 * @returns {Tile}
 */
function weightTile({ weight: mass }) {
  const rest = { name: "Weight", unit: "kg", act: null };
  if (!mass || mass.maxKg === null) {
    return {
      ...rest,
      state: "open",
      figure: mass ? number(mass.takeoffKg) : UNKNOWN,
      unit: mass ? "kg" : "",
      said: mass ? weight(mass.takeoffKg) : "not checked",
      picture: bar(0, 0),
    };
  }
  const { takeoffKg, maxKg } = mass;
  const spare = maxKg - takeoffKg;
  const whole = Math.max(takeoffKg, maxKg);
  return {
    ...rest,
    state: spare < 0 ? "red" : "ok",
    figure: number(takeoffKg),
    said:
      `${weight(takeoffKg)}, ${weight(Math.abs(spare))} ` +
      (spare < 0 ? "over the maximum" : "below the maximum"),
    picture: bar(takeoffKg / whole, maxKg / whole),
  };
}

/**
 * How far the balance is from its nearer limit, or beyond one, in the
 * aircraft's envelope: how heavy it is stands right above.
 *
 * @param {Plan} plan
 * @returns {Tile}
 */
function balanceTile(plan) {
  const { balance, weight: mass } = plan;
  // Nor has plan.js one of the weight where nothing is known of the fuel.
  const act = mass || plan.fuel ? () => goToPart("weight") : null;
  const rest = {
    name: "Balance",
    state: weightState(plan),
    act,
    picture: envelope(plan),
  };
  const over = overOf(mass);
  const [breach] = balance?.outside ?? [];
  const near = balance && nearest(balance);
  if (balance?.state === "tanks") {
    const said = "depends on which tank is used first";
    return { ...rest, figure: "unsure", unit: "", said };
  }
  if (balance?.state === "outside" && breach) {
    const { limit, by } = breach;
    const said = beyondBy(breach);
    return { ...rest, figure: `+${number(by)}`, unit: unitOf(limit), said };
  }
  if (over > 0) {
    const said = `${weight(over)} over the maximum`;
    return { ...rest, figure: `+${number(over)}`, unit: "kg", said };
  }
  return near
    ? {
        ...rest,
        figure: number(near.by),
        unit: "mm",
        said: `inside, ${number(near.by)} mm from the ${near.limit} limit`,
      }
    : { ...rest, figure: UNKNOWN, unit: "", said: "not checked" };
}

/** The room of the envelope's picture, px. */
const [WIDE, HIGH] = [30, 15];

/**
 * The aircraft's envelope with the takeoff in it, null without one.
 *
 * @param {Plan} plan
 */
function envelope({ balance }) {
  if (!balance?.envelope || !balance.takeoff) {
    return bar(0, 0);
  }
  const { corners } = balance.envelope;
  const { mm, kg } = balance.takeoff;
  const { lowest, highest } = extentOf(balance.envelope);
  const arms = [...corners.map(([arm]) => arm), mm];
  const [from, to] = [Math.min(...arms), Math.max(...arms)];
  const [low, high] = [Math.min(lowest, kg), Math.max(highest, kg)];
  /** @type {(arm: number, mass: number) => string} */
  const at = (arm, mass) =>
    `${(3 + ((arm - from) / (to - from || 1)) * WIDE).toFixed(1)} ` +
    (3 + ((high - mass) / (high - low || 1)) * HIGH).toFixed(1);
  const [x, y] = at(mm, kg).split(" ");
  return s(
    "svg",
    { viewBox: `0 0 ${WIDE + 6} ${HIGH + 6}`, "aria-hidden": "true" },
    s("path", {
      d: `M${corners.map(([arm, mass]) => at(arm, mass)).join("L")}Z`,
    }),
    s("circle", { cx: x, cy: y, r: 2.6 }),
  );
}

/**
 * The least that is left of a runway: the bar is what is needed, its mark the
 * runway's end. One that a NOTAM closes is never fine, however long it is.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Tile}
 */
function runwaysTile(app, flight, plan) {
  const ends = plan.fields.flatMap(({ sums }) =>
    sums.ends.slice(0, 1).filter(({ needM }) => needM > 0),
  );
  const { text } = runwaysLine(
    plan,
    (field) =>
      field.dry || (field.hint !== "" && pickedAt(app, field).state === ""),
  );
  const shut = closuresOf(app, flight, plan).find((words) => words !== "");
  const state = runwaysState(plan);
  const rest = {
    name: "Runways",
    state: shut && state !== "red" ? "amber" : state,
    said: [shut, text].filter(Boolean).join(", "),
    act: () => goToPart("runways"),
  };
  const [first, ...others] = ends;
  if (!first) {
    return { ...rest, figure: UNKNOWN, unit: "", picture: bar(0, 0) };
  }
  const least = others.reduce((a, b) => (b.leftM < a.leftM ? b : a), first);
  const whole = Math.max(least.needM, least.availableM);
  return {
    ...rest,
    figure: signed(least.leftM),
    unit: "m",
    picture: bar(least.needM / whole, least.availableM / whole),
  };
}

/**
 * The stronger wind of the takeoff and the landing, as it blows with north up,
 * or the way to a forecast. It is marked where the weather is below the pilot's
 * minima, or nobody knows, but has no tick where it isn't: that would be the
 * word to go, see minima.js.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Tile}
 */
function weatherTile(app, flight, plan) {
  const { fields } = plan;
  const { air } = app.flightState(flight.id);
  const winds = fields.flatMap((field) => {
    const wind = windAt(field);
    return wind ? { field, wind } : [];
  });
  const most = (/** @type {typeof winds[number]} */ { wind }) =>
    Math.max(wind.kt, wind.gustKt ?? 0);
  const [first, ...others] = winds;
  if (!first && (isComing(flight.id) || air !== null)) {
    return {
      name: "Weather",
      state: null,
      figure: air ? UNKNOWN : "…",
      unit: "",
      said: air ? "no wind known at the airfields" : "getting the forecast",
      picture: arrow(null),
      act: () => goToPart("runways"),
    };
  }
  if (!first) {
    return {
      name: "Weather",
      state: null,
      figure: "Add",
      unit: "",
      said: "add forecast",
      picture: arrow(null),
      act: () => addWind(app),
    };
  }
  const strongest = others.reduce((a, b) => (most(b) > most(a) ? b : a), first);
  const { kt, gustKt, from } = strongest.wind;
  const gusts = gustKt !== null && gustKt > kt ? ` G${number(gustKt)}` : "";
  const figure = number(kt) + gusts;
  const { mark, words, isOnWay } = skyOf(plan);
  const sky = { ok: "", amber: words, open: "clouds and visibility not known" };
  return {
    name: "Weather",
    state: mark === "ok" ? null : mark,
    figure,
    // A storm has no room for it.
    unit: figure.length > 7 ? "" : "kt",
    said:
      [sky[mark], `${number(kt)} kt`, gusts && `gusts ${number(gustKt ?? 0)}`]
        .filter(Boolean)
        .join(", ") + ` at ${strongest.field.airfield.id}`,
    picture: arrow(from),
    act: () => (isOnWay ? openWay(app) : goToPart("runways")),
  };
}

/**
 * An arrow as the wind blows, null for none.
 *
 * @param {number | null} from
 */
const arrow = (from) =>
  s(
    "svg",
    { viewBox: "0 0 36 21", "aria-hidden": "true" },
    from === null
      ? s("path", {
          d: "M8 14.5h17.5a4 4 0 0 0 .6-7.9 6.5 6.5 0 0 0-12.4-1.2A4.7 4.7 0 0 0 8 14.5Z",
        })
      : s("path", {
          class: "full",
          transform: `rotate(${from} 18 10.5)`,
          d: "M18 20 13.4 11.5h3V1h3.2v10.5h3Z",
        }),
  );
