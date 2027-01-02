/**
 * The sheet that changes the route of the flight shown: its points between the
 * two airfields are taken out, moved, or put in by a code, a name or a position,
 * and its legs get other altitudes. What that takes more or less stands above
 * and follows as it changes. The Go part makes a file of it, which is open then
 * as another route of the flight, beside the pilot's own: so the two are
 * compared, and it is saved, kept and closed as any other.
 */

/**
 * @import {
 *   Flight,
 *   FoundPoint,
 *   Plan,
 *   RerouteArg,
 *   RoutePoint,
 *   Sketch,
 * } from "../planner.d.ts"
 */
/** @import { App, Notice } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Stop } from "./routewords.js" */

import { fill, h, refill, s } from "./dom.js";
import { dragRow } from "./dragrow.js";
import { settleTaps, stillSheet } from "./frame.js";
import { isOfSimBrief } from "./handover.js";
import { noteMade } from "./last.js";
import { called, symbol } from "./legs.js";
import { focusField, form, leave, shownOf, submit } from "./lengthform.js";
import { tellMistake } from "./load.js";
import { button, dot, goes, link, nb } from "./parts.js";
import { flightOf, picksOf, routeOf } from "./picks.js";
import { CallError } from "./planner.js";
import {
  LEVELS,
  levelOf,
  levelText,
  moved,
  movedTo,
  putIn,
  typedPoint,
} from "./routewords.js";
import { sourceOf } from "./session.js";
import {
  distance,
  fuel as fuelText,
  miles,
  shortClock,
  signed,
  tenth,
} from "./text.js";
import { WayMap } from "./waymap.js";

/** From how many letters on a point is looked for, as Go has it. */
const SHORTEST = 1;
/** From how many on it says that there is none: fewer may yet become one. */
const TELLS = 3;

const OPENER = "change-route";
const FIELD = "add-point";
const UNDO = "undo-route";

/**
 * @typedef {object} RouteTyped
 * @property {string} of the flight, see Flight.id
 * @property {string} route Route.id
 * @property {Sketch} own the route before any change
 * @property {Stop[]} stops
 * @property {Stop[][]} before what Undo goes back to, the last one at the end
 * @property {string} changing the field of the altitude typed in last, by its
 *   stop: all that is typed there is one step back
 * @property {string} moving the stop whose grip was tapped, which has ways up and
 *   down, "" for none
 * @property {number} count of stops so far, for their keys
 * @property {string} search
 * @property {"" | "waits" | "failed"} names whether the airfields and the radio
 *   aids are there to be looked for
 * @property {boolean} isChecked whether the altitudes that can't be are marked
 * @property {HTMLElement} summary what the changes make of the route, kept as
 *   the findings are, so that these follow while a field stays as it is typed in
 * @property {HTMLElement} findings
 * @property {boolean} isOnMap whether it is changed on the map, else as a list
 * @property {WayMap | null} map once it was
 * @property {Pick<Of, "flight" | "plan"> | null} shown what the sheet was drawn
 *   with last
 */

let typed = /** @type {RouteTyped | null} */ (null);

const levelId = (/** @type {string} */ key) => `level-${key}`;

/**
 * Whether the route can be changed: not one of a SimBrief plan, which comes from
 * there, and none of the example, which no file is added to.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const canChange = (app, flight, plan) =>
  !app.state.example && !isOfSimBrief(flight, plan);

/**
 * The way to the sheet, null where there is none.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export const changeLink = (app, flight, plan) =>
  canChange(app, flight, plan)
    ? goes(OPENER, ["Change", h("span", { class: "sr" }, " the route")], () =>
        openRoute(app),
      )
    : null;

/**
 * Opens the sheet.
 *
 * @param {App} app
 * @param {boolean} [isOnMap] as RouteTyped has it
 */
export function openRoute(app, isOnMap = false) {
  const shown = shownOf(app);
  const own = shown && ownOf(app, shown);
  if (!shown || !own) {
    return;
  }
  const route = routeOf(shown.flight, shown.plan).id;
  // As the pilot closed it, without Apply: Undo goes back from there.
  const before =
    typed?.of === shown.flight.id &&
    typed.route === route &&
    typed.before.length > 0 &&
    isStill(typed, own)
      ? typed
      : null;
  typed = {
    of: shown.flight.id,
    route,
    own,
    ...{ before: [], changing: "", moving: "", search: "", isChecked: false },
    stops: own.points.map((point, i) => ({
      key: `${i}`,
      point,
      text: levelText(point),
    })),
    count: own.points.length,
    names: "waits",
    summary: h("div", { class: "sums stay", "aria-live": "polite" }),
    findings: h("div", { class: "findings" }),
    ...{ isOnMap, map: null, shown: null },
    ...(before && {
      stops: before.stops,
      before: before.before,
      count: before.count,
    }),
  };
  const opened = typed;
  app.sheet(
    "Change the route",
    () => {
      const now = shownOf(app);
      return typed &&
        now &&
        typed.of === now.flight.id &&
        typed.route === routeOf(now.flight, now.plan).id &&
        isStill(typed, ownOf(app, now))
        ? routePanel({ app, ...now, typed })
        : null;
    },
    () => leave(app, OPENER),
  );
  void named(app, opened);
}

/**
 * Has the airfields and the radio aids there to be looked for.
 *
 * @param {App} app
 * @param {RouteTyped} opened
 */
async function named(app, opened) {
  opened.names = "waits";
  try {
    await app.named();
    opened.names = "";
  } catch (error) {
    opened.names = "failed";
    tellMistake(error);
  }
  if (typed === opened) {
    app.draw();
  }
}

/**
 * The route as it is, null for one the Go part can't tell of.
 *
 * @param {App} app
 * @param {{ flight: Flight, plan: Plan }} shown
 */
const ownOf = (app, { flight, plan }) =>
  sketchOf(app, { flight: flight.id, picks: picksOf(plan), points: [] });

/**
 * Whether the route is the one the sheet was opened with: its file may have been
 * opened anew meanwhile, with other points. Its points are called as they are
 * now, as the airfields and the radio aids may have come since.
 *
 * @param {RouteTyped} typed
 * @param {Sketch | null} now
 */
function isStill(typed, now) {
  const placeOf = (/** @type {Sketch | null} */ sketch) =>
    JSON.stringify(
      sketch?.points.map(({ lat, lon, levelFt }) => [lat, lon, levelFt]),
    );
  if (!now || placeOf(now) !== placeOf(typed.own)) {
    return false;
  }
  typed.own = now;
  for (const stop of typed.stops) {
    const own = now.points[stop.point.own ?? -1];
    if (own) {
      const { kind, id, coded, name } = own;
      stop.point = { ...stop.point, kind, id, coded, name };
    }
  }
  return true;
}

/**
 * What the sheet is of.
 *
 * @typedef {object} Of
 * @property {App} app
 * @property {Flight} flight
 * @property {Plan} plan the flight as the page has it
 * @property {RouteTyped} typed
 */

/** @typedef {Pick<Of, "app" | "typed">} Sheet */

/** @param {Of} of */
function routePanel(of) {
  const { flight, typed } = of;
  const { stops, summary, findings } = typed;
  const sketch = count(of);
  const title = h("h2", null, "Change ", nb(flight.title));
  if (typed.isOnMap) {
    return form(
      "route-form on-a-map",
      () => void apply(of),
      ...[title, summary, mapPart(of), foot(of)],
    );
  }
  search(of);
  return form(
    "route-form",
    () => void apply(of),
    title,
    summary,
    addField(of),
    findings,
    h(
      "ol",
      { class: "stops" },
      stops.map((stop, i) => stopRow(of, i, sketch?.points[i])),
    ),
    foot(of),
  );
}

/** @param {Sheet} of */
function foot({ app, typed }) {
  return h(
    "div",
    { class: "two stay foot" },
    submit("apply-route", "Apply"),
    Object.assign(
      button(UNDO, "Undo", () => {
        typed.stops = typed.before.pop() ?? typed.stops;
        typed.changing = "";
        app.draw();
      }),
      { disabled: typed.before.length === 0 },
    ),
  );
}

/**
 * The route on the map, which stays as long as the sheet does.
 *
 * @param {Of} of
 */
function mapPart(of) {
  const { app, flight, plan, typed } = of;
  typed.shown = { flight, plan };
  if (!typed.map) {
    typed.map = new WayMap(app, {
      key: () => `${typed.count++}`,
      // Not the plan anew each time, which a phone is too slow for.
      over: (stops) => void total({ ...of, ...typed.shown }, stops),
      drop: (stops) => change(app, typed, stops),
      remove: (key) => {
        settleTaps();
        change(
          app,
          typed,
          typed.stops.filter((stop) => stop.key !== key),
        );
      },
      list: () => show(app, typed, false),
    });
    typed.map.open();
  }
  typed.map.show(flight, plan, typed.stops);
  return typed.map.element;
}

/**
 * Shows the route on the map, or as a list.
 *
 * @param {App} app
 * @param {RouteTyped} typed
 * @param {boolean} isOnMap
 */
function show(app, typed, isOnMap) {
  settleTaps();
  typed.isOnMap = isOnMap;
  if (isOnMap) {
    typed.map?.open();
  }
  app.draw();
}

// ---- What it makes of the route

/**
 * The points as typed, null where an altitude can't be.
 *
 * @param {Stop[]} stops
 */
function pointsOf(stops) {
  const points = stops.map(typedPoint);
  return points.every((point) => point !== null) && !isWithoutFirst(points)
    ? points
    : null;
}

/**
 * Whether only later legs have an altitude: none is before the first for that
 * to go by.
 *
 * @param {(RoutePoint | null)[]} points
 */
const isWithoutFirst = ([, first, ...others]) =>
  first?.levelFt === 0 && others.some((point) => point?.levelFt !== 0);

/**
 * Writes what the route takes by the stops, and says how long its legs are then.
 * While an altitude can't be, its leg has that of the one before, and the
 * figures are paler.
 *
 * @param {Of} of
 * @param {Stop[]} stops
 * @returns {Sketch | null} null where it can't be told
 */
function total({ app, flight, plan, typed }, stops) {
  const { summary, own } = typed;
  const all = pointsOf(stops);
  const points =
    all ??
    stops.map(
      (stop) =>
        typedPoint(stop) ?? { ...stop.point, levelFt: 0, flightLevel: false },
    );
  const sketch = sketchOf(app, {
    flight: flight.id,
    picks: picksOf(plan),
    points,
  });
  summary.classList.toggle("old", all === null || sketch === null);
  if (!sketch) {
    return null;
  }
  const { fuelUnit: unit } = flight;
  refill(summary, [
    figure("Distance", distance(sketch.nm), sketch.nm - own.nm, miles),
    sketch.minutes !== null &&
      own.minutes !== null &&
      figure(
        "Time",
        shortClock(sketch.minutes, true),
        sketch.minutes - own.minutes,
      ),
    sketch.trip !== null &&
      own.trip !== null &&
      figure(
        "Fuel",
        fuelText(sketch.trip, unit),
        sketch.trip - own.trip,
        tenth,
      ),
  ]);
  return sketch;
}

/**
 * Writes that of the stops as typed, and what an empty altitude is then.
 *
 * @param {Of} of
 */
function count(of) {
  const { stops } = of.typed;
  const sketch = total(of, stops);
  sketch?.points.forEach((point, i) => {
    const field = document.getElementById(levelId(stops[i].key));
    if (field instanceof HTMLInputElement) {
      field.placeholder = asBefore(point);
    }
  });
  return sketch;
}

/**
 * What the Go part makes of it, null where that is nothing it can have, e.g. of
 * a file it can't change: Apply says why.
 *
 * @param {App} app
 * @param {RerouteArg} arg
 */
function sketchOf(app, arg) {
  try {
    return app.planner?.ask("sketch", arg) ?? null;
  } catch (error) {
    if (error instanceof CallError) {
      return null;
    }
    throw error;
  }
}

/**
 * One of them, with how much more or less that is than without the changes: of
 * nothing the line stays, so that nothing moves as it comes.
 *
 * @param {string} name
 * @param {string} all
 * @param {number} more
 * @param {(value: number) => string} [text]
 */
function figure(name, all, more, text) {
  const size = signed(more, text);
  return h(
    "p",
    null,
    h("span", null, name),
    h("b", null, all),
    h("span", null, /[1-9]/.test(size) ? size : "\u00a0"),
  );
}

// ---- A point to put in

/**
 * @param {Of} of
 * @returns {HTMLElement}
 */
function addField(of) {
  const { app, typed } = of;
  return h(
    "div",
    { class: "typed" },
    h(
      "div",
      { class: "line" },
      h("label", { for: FIELD }, "Add a point"),
      link("route-map", "On the map", () => show(app, typed, true)),
    ),
    h(
      "span",
      { class: "meters" },
      h("input", {
        id: FIELD,
        type: "text",
        ...{ autocomplete: "off", autocorrect: "off", spellcheck: "false" },
        ...{ autocapitalize: "characters", enterkeyhint: "done" },
        placeholder: "Code, name or position",
        value: typed.search,
        /** @param {Event} event */
        oninput: ({ target }) => {
          typed.search = /** @type {HTMLInputElement} */ (target).value;
          search(of);
        },
        /** @param {KeyboardEvent} event */
        onkeydown: (event) => {
          if (event.key !== "Enter" || event.isComposing) {
            return;
          }
          // Not for Apply. Empty, the keys are done here.
          event.preventDefault();
          const first = foundBy(app, typed).find(({ here }) => !here);
          if (first) {
            put(of, first);
            focusField(FIELD);
          } else if (typed.search.trim() === "") {
            document.getElementById(FIELD)?.blur();
          }
        },
      }),
    ),
  );
}

/**
 * The points that what is typed may be, the likeliest first.
 *
 * @param {App} app
 * @param {RouteTyped} typed
 * @returns {FoundPoint[]}
 */
const foundBy = (app, { search, stops }) =>
  (search.trim().length >= SHORTEST &&
    app.planner?.ask("find", {
      text: search,
      points: stops.map((stop) => typedPoint(stop) ?? stop.point),
    }).found) ||
  [];

/**
 * Writes what is found.
 *
 * @param {Sheet} of
 */
function search(of) {
  const { app, typed } = of;
  const found = foundBy(app, typed);
  fill(
    typed.findings,
    found.map((one, i) => foundButton(of, one, i)),
    found.length === 0 && noneWords(typed),
  );
}

/**
 * Why nothing is found, null while there may yet be something.
 *
 * @param {RouteTyped} typed
 */
function noneWords({ names, search }) {
  const { length } = search.trim();
  if (names === "failed") {
    return h(
      "p",
      { class: "fine look" },
      dot(),
      "Only positions, as 503338N0071029E: the airfields couldn't be loaded.",
    );
  }
  return length < TELLS || names === "waits"
    ? null
    : h(
        "p",
        { class: "fine" },
        "No airfield, radio aid or reporting point of that name. A position does as well, as 503338N0071029E.",
      );
}

/**
 * @param {Sheet} of
 * @param {FoundPoint} found
 * @param {number} i
 */
const foundButton = (of, found, i) =>
  h(
    "button",
    {
      type: "button",
      "data-do": `put-point ${i}`,
      disabled: found.here,
      onclick: () => {
        settleTaps();
        const key = put(of, found);
        // On the point rather than back in the field, whose keyboard would
        // cover it.
        const row = document.getElementById(`stop-${key}`);
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "center" });
      },
    },
    symbol(found.point.kind),
    called(found.point),
    h(
      "span",
      { class: "more" },
      found.here
        ? "in the route"
        : found.moreNm < 0.5
          ? "on the way"
          : `+${distance(found.moreNm)}`,
    ),
  );

/**
 * Puts a point in, and says by which key it is there.
 *
 * @param {Sheet} of
 * @param {FoundPoint} found
 */
function put({ app, typed }, { at, point }) {
  const key = `${typed.count}`;
  typed.count++;
  typed.search = "";
  change(app, typed, putIn(typed.stops, at, key, point));
  return key;
}

/**
 * Has the sheet show other stops, and Undo go back to those of before.
 *
 * @param {App} app
 * @param {RouteTyped} typed
 * @param {Stop[]} stops
 */
function change(app, typed, stops) {
  typed.before.push(typed.stops);
  typed.changing = "";
  typed.stops = stops;
  app.draw();
}

// ---- The points there are

/**
 * A point with what can be done with it, and above it the leg to it. The two
 * airfields stay: to others it is another flight.
 *
 * @param {Of} of
 * @param {number} i
 * @param {RoutePoint | undefined} sketched the point as Go has it, with how
 *   long the leg is
 */
function stopRow(of, i, sketched) {
  const { app, plan, typed } = of;
  // Not for what is tapped later, as an altitude may be typed meanwhile.
  const { stops } = typed;
  const { key, point } = stops[i];
  const last = stops.length - 1;
  const near = point.own === null ? "" : plan.points[point.own]?.near;
  /** @param {-1 | 1} by */
  const move = (by) => {
    const to = i + by;
    if (to < 1 || to >= last) {
      return;
    }
    const before = topOf(key);
    change(app, typed, moved(typed.stops, i, by));
    // Under the finger still, for the next tap, where the sheet has room.
    document.querySelector(".pane")?.scrollBy(0, topOf(key) - before);
  };
  const isMid = i > 0 && i < last;
  const canMove = isMid && last > 2;
  return h(
    "li",
    null,
    i > 0 && legPart(of, i, sketched),
    h(
      "div",
      {
        class: canMove ? "stop mobile" : "stop",
        id: `stop-${key}`,
        tabindex: -1,
        onpointerdown:
          canMove &&
          ((/** @type {PointerEvent} */ event) => take(of, i, event)),
      },
      symbol(point.kind),
      called(point, near),
      isMid && h("span", { class: "acts" }, actsOf(of, i, canMove && move)),
    ),
  );
}

/**
 * What can be done with a point: a cross to remove it, and a grip to drag it by.
 * A tap on that has ways up and down in place of the cross, for who can't drag.
 *
 * @param {Of} of
 * @param {number} i
 * @param {false | ((by: -1 | 1) => void)} move
 */
function actsOf({ app, typed }, i, move) {
  const { stops } = typed;
  const { key, point } = stops[i];
  const last = stops.length - 1;
  const isMoving = move && typed.moving === key;
  return [
    isMoving
      ? [
          iconButton(`up ${key}`, `Move ${point.id} up`, UP, i < 2, () =>
            move(-1),
          ),
          iconButton(
            `down ${key}`,
            `Move ${point.id} down`,
            DOWN,
            i > last - 2,
            () => move(1),
          ),
        ]
      : iconButton(`drop ${key}`, `Remove ${point.id}`, CROSS, false, () => {
          settleTaps();
          change(
            app,
            typed,
            typed.stops.filter((stop) => stop.key !== key),
          );
          document
            .getElementById(`stop-${stops[i + 1].key}`)
            ?.focus({ preventScroll: true });
        }),
    move &&
      Object.assign(
        iconButton(`hold ${key}`, `Move ${point.id}`, GRIP, false, () => {
          typed.moving = isMoving ? "" : key;
          app.draw();
        }),
        {
          className: "hold",
          ariaExpanded: String(isMoving),
          onkeydown: (/** @type {KeyboardEvent} */ event) => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              move(event.key === "ArrowUp" ? -1 : 1);
            }
          },
        },
      ),
  ];
}

/**
 * Has a point follow a finger on its grip, or the mouse anywhere on it. What the
 * route takes follows, and it is one step for Undo.
 *
 * @param {Of} of
 * @param {number} i
 * @param {PointerEvent} event
 */
function take(of, i, event) {
  const { app, typed } = of;
  const { target } = event;
  const button = target instanceof Element ? target.closest("button") : null;
  const isGrip = button?.classList.contains("hold");
  const list = document.querySelector(".stops");
  const box = list?.closest(".pane");
  const foot = document.querySelector(".route-form .foot");
  if (
    !(isGrip || (!button && event.pointerType === "mouse")) ||
    !(box instanceof HTMLElement) ||
    !list ||
    !foot
  ) {
    return;
  }
  const { key } = typed.stops[i];
  const last = typed.stops.length - 2;
  dragRow(event, {
    rows: [
      .../** @type {NodeListOf<HTMLElement>} */ (
        list.querySelectorAll(".stop")
      ),
    ],
    ...{ at: i, first: 1, last, box },
    seen: () => ({
      top: typed.summary.getBoundingClientRect().bottom,
      bottom: Math.min(
        foot.getBoundingClientRect().top,
        box.getBoundingClientRect().bottom,
      ),
    }),
    taken: () => stillSheet(true),
    over: (to) => {
      const sketch = total(of, movedTo(typed.stops, i, to));
      list.querySelectorAll(".long").forEach((long, leg) => {
        const point = sketch?.points[leg + 1];
        refill(long, point ? distance(point.nm) : null);
      });
    },
    drop: (to) => {
      stillSheet(false);
      if (to === i) {
        app.draw();
        return;
      }
      typed.moving = "";
      change(app, typed, movedTo(typed.stops, i, to));
      // Marked where it is now.
      document.getElementById(`stop-${key}`)?.focus({ preventScroll: true });
    },
  });
}

/** @param {string} key */
const topOf = (key) =>
  document.getElementById(`stop-${key}`)?.getBoundingClientRect().top ?? 0;

const UP = "M4 10 8 6l4 4";
const DOWN = "M4 6l4 4 4-4";
const CROSS = "M4.5 4.5l7 7M11.5 4.5l-7 7";
const GRIP = "M3 5.5h10M3 8h10M3 10.5h10";

/**
 * @param {string} name
 * @param {string} label
 * @param {string} path
 * @param {boolean} isOff it stays there for the keys, which are on it as its
 *   point comes to an end of the route
 * @param {() => void} act
 */
const iconButton = (name, label, path, isOff, act) =>
  h(
    "button",
    {
      type: "button",
      "data-do": name,
      "aria-label": label,
      "aria-disabled": isOff && "true",
      onclick: act,
    },
    s(
      "svg",
      { width: 20, height: 20, viewBox: "0 0 16 16", "aria-hidden": "true" },
      s("path", { d: path }),
    ),
  );

/**
 * What an empty field has: the altitude of the leg before, with its unit, as
 * the field's own isn't there then.
 *
 * @param {RoutePoint} point
 */
const asBefore = (point) =>
  levelText(point) + (point.levelFt > 0 && !point.flightLevel ? " ft" : "");

/**
 * The altitude of the leg to a point, and how long it is.
 *
 * @param {Of} of
 * @param {number} i
 * @param {RoutePoint | undefined} sketched
 */
function legPart(of, i, sketched) {
  const { typed } = of;
  const { key, point, text } = typed.stops[i];
  const wrong = typed.isChecked && wrongStop(typed.stops) === key;
  const unit = h("i", { "aria-hidden": "true" });
  const mark = (/** @type {string} */ text) =>
    fill(unit, levelOf(text)?.flightLevel || /fl|ft/i.test(text) ? "" : "ft");
  mark(text);
  return h(
    "div",
    { class: "leg-of" },
    h(
      "span",
      { class: "meters of" },
      h("input", {
        id: levelId(key),
        type: "text",
        ...{ autocomplete: "off", spellcheck: "false", inputmode: "numeric" },
        "aria-label": `Altitude to ${point.id}`,
        "aria-invalid": wrong && "true",
        "aria-describedby": wrong && `${levelId(key)}-says`,
        placeholder: sketched && asBefore(sketched),
        value: text,
        /** @param {Event} event */
        oninput: ({ target }) => {
          const { value } = /** @type {HTMLInputElement} */ (target);
          if (typed.changing !== key) {
            typed.before.push(typed.stops);
            typed.changing = key;
            document
              .querySelector(`[data-do="${UNDO}"]`)
              ?.removeAttribute("disabled");
          }
          typed.stops = typed.stops.map((stop) =>
            stop.key === key ? { ...stop, text: value } : stop,
          );
          mark(value);
          count(of);
        },
        /** @param {Event} event */
        onchange: ({ target }) => {
          // As it is read, e.g. FL95 for 95.
          const now = typed.stops.find((stop) => stop.key === key);
          const read = now && typedPoint(now);
          if (read) {
            now.text = levelText(read);
            /** @type {HTMLInputElement} */ (target).value = now.text;
            mark(now.text);
          }
        },
      }),
      unit,
    ),
    h("span", { class: "long" }, sketched && distance(sketched.nm)),
    wrong &&
      h("small", { id: `${levelId(key)}-says`, class: "wrong" }, dot(), LEVELS),
  );
}

// ---- Apply

/**
 * The key of the first stop whose altitude can't be, "" for none.
 *
 * @param {Stop[]} stops
 */
function wrongStop(stops) {
  const points = stops.map(typedPoint);
  const i = isWithoutFirst(points) ? 1 : points.indexOf(null);
  return stops[i]?.key ?? "";
}

/** Has the sheet begin with the route as it is the next time. */
function forget() {
  typed = null;
}

/**
 * Opens the route as changed beside the one it is of, with the two compared, or
 * says what of it can't be.
 *
 * @param {Of} of
 */
async function apply({ app, flight, plan, typed }) {
  const points = pointsOf(typed.stops);
  if (!points) {
    typed.isChecked = true;
    // The list has its field.
    typed.isOnMap = false;
    app.draw();
    focusField(levelId(wrongStop(typed.stops)));
    return;
  }
  const arg = { flight: flight.id, picks: picksOf(plan), points };
  const isSame = sketchOf(app, arg)?.same;
  settleTaps(true);
  app.closeSheet();
  forget();
  if (isSame) {
    leave(app, OPENER);
    return;
  }
  const file = app.contentOf(routeOf(flight, plan).file);
  let source;
  try {
    const made = app.planner?.make("reroute", arg);
    if (!made) {
      return;
    }
    // As old as the route it is made of.
    source = sourceOf(made.answer.name, made.bytes, file?.saved);
  } catch (error) {
    app.tell(notMade(error));
    return;
  }
  const before = { ...app.flightState(flight.id).picks };
  const { opened, wrong } = await app.open([source]);
  noteMade(opened.map(({ file }) => file.id));
  const [one] = opened;
  const now = flightOf(app.state.list, one?.file.flights[0] ?? "");
  const route = now?.routes.find(({ file }) => file === one.file.id);
  if (!now || !route) {
    app.tell(notMade(wrong[0]?.problem?.code));
    return;
  }
  // Its altitudes are those shown, whatever was picked for the other's, and all
  // else stays as picked.
  const did = app.flightState(now.id);
  const { aircraft, power, loads } = before;
  did.picks = {
    ...(aircraft && { aircraft }),
    ...(power && { power }),
    ...(loads && { loads }),
    ...(route.id !== now.planned.route && { route: route.id }),
  };
  if (now.routes.length > 1) {
    // Beside the other, in the drawing and on the map.
    did.question = "route";
  }
  leave(app, OPENER);
  document.querySelector(".hero")?.scrollIntoView({ block: "start" });
}

/**
 * Why there is none.
 *
 * @param {unknown} error
 * @returns {Notice}
 */
const notMade = (error) => ({
  lines: ["The route couldn't be changed."],
  more:
    error instanceof CallError && error.problem.code === "changed"
      ? "Save the route in SkyDemon again, and open that one here."
      : `That is a mistake of this page (${String(error)}).`,
  ways: [],
});
