/**
 * The flights that are open: to go from one to the other, and what those
 * that follow each other take together.
 */

/**
 * @import {
 *   Air,
 *   Flight,
 *   FuelUnit,
 *   PartialPicks,
 *   Plan,
 *   Trip,
 *   TripFlight,
 *   TripTotals,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { besideWeight, beyondBy } from "../draw/limits.js";
import { isLittle } from "../draw/scene.js";
import { tripCost } from "./cost.js";
import { find, h, s } from "./dom.js";
import { closedWith, closeFlight } from "./files.js";
import { daysOf } from "./lastwords.js";
import { dot, link, nb } from "./parts.js";
import { flightOf, isMade, laterIn, markOf, planOf, tripOf } from "./picks.js";
import { worstOf } from "./state.js";
import { age, clock, counted, fuel, listed, unbroken, weight } from "./text.js";
import { overOf } from "./weight.js";

/**
 * Where a flight is from, e.g. "3 SkyDemon routes", and from when, where that
 * wasn't today: one opened again may be older than SkyDemon's.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Flight[]} [together] whose routes to count: those of all its
 *   trip, which stand together in the head
 */
export function sourceOf(app, flight, together = flightsWith(app, flight)) {
  const { list, example } = app.state;
  if (example) {
    return "An example";
  }
  const [first] = flight.routes;
  if (flight.routes.every(isMade)) {
    return first.wayBack
      ? "Way back, added here"
      : first.direct
        ? "Direct line"
        : first.pasted
          ? "Pasted route"
          : "Changed here";
  }
  if (first.source === "simbrief") {
    const file = list.files.find(({ id }) => id === first.file);
    return file?.generated
      ? `SimBrief plan, ${age(file.generated, Date.now())}`
      : "SimBrief plan";
  }
  const routes = together
    .flatMap((each) => each.routes)
    .filter((route) => route.source === "skydemon" && !isMade(route));
  const days = daysOf(
    routes.map(({ file }) => app.contentOf(file) ?? {}),
    Date.now(),
  );
  return [
    routes.length === 1
      ? "SkyDemon route"
      : counted(routes.length, "SkyDemon route"),
    ...(days && days !== "today" ? [`saved\u00a0${days}`] : []),
  ].join(", ");
}

/**
 * The flights of a flight's trip, each once, in the order flown, or itself
 * alone.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function flightsWith({ state: { list } }, flight) {
  const trip = tripOf(list, flight.id);
  if (!trip) {
    return [flight];
  }
  return [...new Set(trip.flights)].flatMap((id) => flightOf(list, id) ?? []);
}

/**
 * The open flights, one shown, null for a flight alone.
 *
 * @param {App} app
 * @param {Flight} flight the one shown
 * @param {TripTotals | null} totals its trip's
 */
export function flightsPart(app, flight, totals) {
  const { list } = app.state;
  if (list.flights.length < 2) {
    return null;
  }
  const trip = tripOf(list, flight.id);
  const chips = h(
    "div",
    {
      class: "chips",
      role: "radiogroup",
      "aria-label": "Open flights",
      onscroll: () => markEnds(chips),
    },
    inOrder(app).map((each) => chip(app, flight, trip, totals, each)),
  );
  return h(
    "div",
    { class: "trip" },
    h("div", { class: "flights" }, chips, onward(chips, -1), onward(chips, 1)),
    bothPart(app, flight, totals),
    flightClose(app, flight, "shut", flight.title + markOf(flight)),
  );
}

/**
 * The line of a flight's trip as a whole, null for a flight alone.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {TripTotals | null} totals its trip's
 */
function bothPart(app, flight, totals) {
  const trip = tripOf(app.state.list, flight.id);
  return trip && h("p", { class: "both" }, tripWords(app, trip, totals));
}

/**
 * Closes the flight shown, null for one alone and in the example.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {string} place its class, see .shut in style/trip.css
 * @param {string} name what the flight is called where it goes alone
 */
export const flightClose = (app, flight, place, name) =>
  app.state.list.flights.length > 1 && !app.state.example
    ? link(
        "close-flight",
        ["Close ", nb(closedWith(app, flight) || name)],
        () => closeFlight(app, flight.id),
        place,
      )
    : null;

/**
 * All flights in the order they were opened, but those of a trip together,
 * in the order flown: the same whichever is shown, so that none moves away
 * as it is picked.
 *
 * @param {App} app
 */
function inOrder(app) {
  const { flights } = app.state.list;
  return [...new Set(flights.flatMap((flight) => flightsWith(app, flight)))];
}

/**
 * A button to what a row of many flights has further on, or before, for a
 * mouse, which can't push the row, and as the sign that there is more. The
 * keys go through the flights without it.
 *
 * @param {HTMLElement} chips
 * @param {-1 | 1} way
 */
const onward = (chips, way) =>
  h(
    "button",
    {
      class: way < 0 ? "onward back" : "onward",
      type: "button",
      tabindex: -1,
      "aria-hidden": "true",
      onclick: () => {
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        chips.scrollBy({
          left: way * (chips.clientWidth - 2 * EDGE),
          behavior: still ? "auto" : "smooth",
        });
      },
    },
    s(
      "svg",
      { width: 20, height: 20, viewBox: "0 0 20 20" },
      s("path", { d: "M7.5 4 13.5 10 7.5 16" }),
    ),
  );

/** The width of onward's button, and a little of the flight beside it, px. */
const EDGE = 70;

/** The most rows of flights: more would push the flight itself away. */
const ROWS = 2;

/** Where the row of flights was scrolled to, and for which flight at which
 * width, as each draw makes it anew. */
let scrolled = { to: 0, for: "" };

/**
 * Has the flights stand in two rows at most: more are in one that scrolls
 * to its sides, the flight shown in view.
 *
 * @param {HTMLElement} head what flightsPart is in
 */
export function fitFlights(head) {
  const chips = head.querySelector(".chips");
  if (!(chips instanceof HTMLElement)) {
    return;
  }
  const row = find(".flights", head);
  row.classList.remove("row");
  const tops = [...chips.children].map(
    (one) => one.getBoundingClientRect().top,
  );
  if (new Set(tops.map(Math.round)).size <= ROWS) {
    scrolled = { to: 0, for: "" };
    return;
  }
  row.classList.add("row");
  chips.scrollLeft = scrolled.to;
  const input = /** @type {HTMLInputElement} */ (find("input:checked", chips));
  const shown = `${input.value} ${chips.clientWidth}`;
  if (shown !== scrolled.for) {
    const { left, right, width } = chips.getBoundingClientRect();
    const chosen = (input.parentElement ?? input).getBoundingClientRect();
    // With a little of the others beside it, where there is room for that.
    const beside = Math.min(EDGE, (width - chosen.width) / 2);
    chips.scrollLeft += Math.min(
      Math.max(0, chosen.right - right + beside),
      chosen.left - left - beside,
    );
  }
  scrolled.for = shown;
  markEnds(chips);
}

/**
 * Notes where the row of flights is scrolled to, and which of its ends have
 * more beyond.
 *
 * @param {HTMLElement} chips
 */
function markEnds(chips) {
  const { scrollLeft, scrollWidth, clientWidth, parentElement } = chips;
  if (!parentElement?.classList.contains("row")) {
    return;
  }
  scrolled.to = scrollLeft;
  parentElement.classList.toggle("before", scrollLeft > 1);
  parentElement.classList.toggle(
    "after",
    scrollLeft < scrollWidth - clientWidth - 1,
  );
}

/** @typedef {{ words: string, mark: "red" | "amber" }} Wrong */

/** What the marks of the flights say aloud. */
const WORST = { red: ", with a problem", amber: ", to check" };

/**
 * A flight to go to, with its number in the trip, or its numbers, e.g.
 * "1, 3": a file may go there, back, and there again. Its mark is that of the
 * worst there is to say of it: a pilot sees it without going there.
 *
 * @param {App} app
 * @param {Flight} shown
 * @param {Trip | null} trip that of shown
 * @param {TripTotals | null} totals of that
 * @param {Flight} flight
 */
function chip(app, shown, trip, totals, flight) {
  const numbers = (trip?.flights ?? []).flatMap((id, i) =>
    id === flight.id ? i + 1 : [],
  );
  const worst =
    app.planner &&
    worstOf(planOf(app, flight, numbers.length > 0 ? totals : null));
  return h(
    "label",
    { class: "leg" },
    h("input", {
      type: "radio",
      name: "flight",
      value: flight.id,
      checked: flight.id === shown.id,
      onchange: () => showFlight(app, shown.id, flight.id),
    }),
    h(
      "span",
      null,
      numbers.length > 0 &&
        h("span", { class: "nr" }, `${numbers.join(", ")} `),
      h("b", null, flight.title),
      flight.simulatorOnly && h("span", { class: "sim" }, markOf(flight)),
    ),
    worst && [dot(worst), h("span", { class: "sr" }, WORST[worst])],
  );
}

/**
 * Goes to another flight, with the question of the one before, so that
 * there and back are compared alike.
 *
 * @param {App} app
 * @param {string} from Flight.id
 * @param {string} to alike
 */
function showFlight(app, from, to) {
  app.flightState(to).question ??= app.flightState(from).question;
  app.go("plan", { flight: to });
  const chosen = document.querySelector('[name="flight"]:checked');
  if (chosen instanceof HTMLElement) {
    chosen.focus({ preventScroll: true });
  }
}

const MINUTE = 60_000;

/**
 * The figures of a trip as picked, null before there is a planner.
 *
 * @param {App} app
 * @param {Trip} trip
 * @param {boolean} [still] whether without the wind the flights have
 */
function totalsOf(app, trip, still = false) {
  /** @type {Record<string, PartialPicks>} */
  const picks = {};
  /** @type {Record<string, Air>} */
  const air = {};
  for (const id of trip.flights) {
    const did = app.flightState(id);
    picks[id] = did.picks;
    if (did.air && !still) {
      air[id] = did.air;
    }
  }
  return app.planner?.ask("trip", { trip: trip.id, picks, air }) ?? null;
}

/**
 * The figures of a flight's trip, null for a flight alone, and before there
 * is a planner.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function tripTotals(app, flight) {
  const trip = tripOf(app.state.list, flight.id);
  return trip ? totalsOf(app, trip) : null;
}

/**
 * What to say of a flight's trip where one of its flights leaves, by the
 * departures its wind is for, before the one before it has landed.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @returns {string[]}
 */
export function outOfOrder(app, flight) {
  const trip = tripOf(app.state.list, flight);
  return trip ? tooEarly(app, totalsOf(app, trip)) : [];
}

/** @type {(app: App, totals: TripTotals | null) => string[]} */
function tooEarly(app, totals) {
  const flown = totals?.wind ? totals.flights : [];
  const ids = flown.map((one) => one.flight);
  const nameOf = (/** @type {string} */ id) =>
    flightOf(app.state.list, id)?.title ?? "";
  const leaves = (/** @type {string} */ id) =>
    app.flightState(id).air?.departure ?? 0;
  return flown.flatMap(({ flight: id }, i) => {
    const before = flown[i - 1];
    // One that is there twice has the departure of its first time.
    const isFirst =
      before && [i, i - 1].every((k) => ids.indexOf(ids[k]) === k);
    return isFirst &&
      leaves(id) < leaves(before.flight) + (before.minutes ?? 0) * MINUTE
      ? [`${nameOf(id)} leaves before ${nameOf(before.flight)} lands.`]
      : [];
  });
}

/**
 * What the flights of a trip take together, on one filling, with what each
 * takes for taxiing, or which of them can't be counted.
 *
 * @param {App} app
 * @param {Trip} trip
 * @param {TripTotals | null} totals
 * @returns {Child}
 */
function tripWords(app, trip, totals) {
  const uncounted = totals?.minutes === null && uncountedFlights(totals);
  const mark = totals?.flights.some(({ blown }) => blown) ? "red" : "amber";
  // Then the line has the room it has without the wind.
  const counted = uncounted ? totalsOf(app, trip, true) : totals;
  if (
    !totals ||
    !counted ||
    counted.minutes === null ||
    counted.burned === null
  ) {
    return uncounted ? [dot(mark), uncounted] : null;
  }
  const { minutes, burned, left, unit } = counted;
  const cost = tripCost(counted.cost, app.currency);
  const count = trip.flights.length;
  if (!app.room.tablet) {
    /** @type {Wrong | null} */
    const why = uncounted ? { words: uncounted, mark } : null;
    return inOneLine(app, totals, counted, why);
  }
  const isStill = isInStillAir(app, totals);
  const taxi = counted.taxi ?? 0;
  const taken = () => [
    count === 2 ? "Both" : `All ${count}`,
    isStill ? ", in still air: " : ": ",
    clock(minutes, true),
    ", ",
    cost && [cost, ", "],
    fuel(burned + taxi, unit),
    " used",
    taxi > 0 && " with taxi",
  ];
  const early = tooEarly(app, totals).map((words) => [". ", dot(), nb(words)]);
  /** @type {(isMarked: boolean, by: number, isShort: boolean) => Child[]} */
  const all = (isMarked, by, isShort) => [
    taken(),
    left !== null && [
      ", ",
      isMarked && dot(isShort ? "red" : "amber"),
      fuel(by, unit),
      isShort ? " short" : " left",
      " without refuelling",
    ],
  ];
  const isShort = (left ?? 0) < 0;
  const said = uncounted
    ? [dot(mark), uncounted]
    : all(isShort || isLittle(counted), Math.abs(left ?? 0), isShort);
  const wrong = wrongFlights(totals);
  // A SimBrief plan may have a weight and its maximum alone.
  const isChecked = counted.flights.some(
    ({ spare, balance, takeoffKg, maxKg }) =>
      spare !== null ||
      (balance !== null && balance !== "unknown") ||
      (takeoffKg !== null && maxKg !== null),
  );
  return isChecked || uncounted
    ? [
        h(
          "span",
          null,
          said,
          wrong && [", ", dot(wrong.mark), unbroken(wrong.words)],
          early,
        ),
        // Its room, so that no pick that has it come or go moves the page.
        [
          shortOf(count, 100, unit),
          `${numbered([count - 1, count])}: fuel and balance`,
        ].map((words) =>
          h(
            "span",
            { class: "longest", "aria-hidden": "true" },
            all(true, 100, true),
            [", ", dot(), unbroken(words)],
          ),
        ),
      ]
    : [said, early];
}

/**
 * Whether a trip is counted without the wind some of its flights have, as one
 * has none.
 *
 * @param {App} app
 * @param {TripTotals} totals
 */
const isInStillAir = (app, { wind, flights }) =>
  !wind && flights.some(({ flight }) => app.flightState(flight).air);

/**
 * The same for a phone, in one line whatever is picked: what is wrong stands
 * in the place of what is used and left.
 *
 * @param {App} app
 * @param {TripTotals} totals
 * @param {TripTotals} counted the same, or what they are without the wind
 *   where that is too strong
 * @param {Wrong | null} uncounted why it has no total
 * @returns {Child}
 */
function inOneLine(app, totals, counted, uncounted) {
  const { flights, minutes, burned, taxi, left, unit } = counted;
  const count = flights.length;
  const [early] = tooEarly(app, totals);
  const wrong =
    uncounted ||
    wrongFlights(totals) ||
    (early ? { words: early, mark: /** @type {const} */ ("amber") } : null);
  const cost = tripCost(counted.cost, app.currency);
  const isStill = isInStillAir(app, totals);
  const both = [
    count === 2 ? "Both: " : `All ${count}: `,
    isStill && !wrong && "still air, ",
    clock(minutes ?? 0, true),
    ", ",
  ];
  return h("span", { class: "in-one" }, [
    // Of what can't be added up there is no time either, and beside what is
    // wrong only where there is room.
    !uncounted && (wrong ? h("span", { class: "time" }, both) : both),
    wrong
      ? [dot(wrong.mark), unbroken(wrong.words)]
      : [
          cost && h("span", { class: "cost" }, cost, ", "),
          `${fuel((burned ?? 0) + (taxi ?? 0), unit)} used`,
          left !== null && [
            ", ",
            left < 0 ? dot("red") : isLittle(counted) && dot(),
            `${fuel(Math.abs(left), unit)} ${left < 0 ? "short" : "left"}`,
            h("span", { class: "sr" }, " without refuelling"),
          ],
        ],
  ]);
}

/**
 * Which flights of a trip can't be added up, so that it has no total: in too
 * strong a wind, or in an aircraft that isn't here, has no cruise or whose
 * fuel can't be told in the trip's unit. "" where none can without a wind, as
 * the box above says why.
 *
 * @param {TripTotals} totals
 */
function uncountedFlights({ flights, wind }) {
  const lost = flights.flatMap((one, i) =>
    one.minutes === null ? { ...one, number: i + 1 } : [],
  );
  if (!wind && lost.length === flights.length) {
    return "";
  }
  const which = numbered(lost.map(({ number }) => number));
  return lost.every(({ blown }) => blown)
    ? `No total: too strong a wind for ${which}`
    : `No total: ${which} can't be added up`;
}

/**
 * Flights by their numbers in the trip, e.g. "flights 1 and 2".
 *
 * @param {number[]} numbers
 */
const numbered = (numbers) =>
  `flight${numbers.length > 1 ? "s" : ""}\u00a0${listed(numbers.map(String))}`;

/**
 * Which flights of a trip lack fuel for their reserves without refuelling, or
 * are too heavy or out of balance then, or may be, one with by how much, more
 * than two by how many they are, null for none. It is short, as it keeps its
 * room on the page also where there is nothing: the cards say the rest.
 *
 * @param {TripTotals} totals
 * @returns {Wrong | null}
 */
function wrongFlights({ flights, unit }) {
  const wrong = flights.flatMap((one, i) => {
    const [by, over] = [-(one.spare ?? 0), overOf(one)];
    const balance = outsideWords(one);
    return by > 0 || over > 0 || balance
      ? { number: i + 1, by, over, balance, isUnsure: one.balance === "tanks" }
      : [];
  });
  if (wrong.length === 0) {
    return null;
  }
  const mark = wrong.every(
    ({ by, over, isUnsure }) => by <= 0 && over <= 0 && isUnsure,
  )
    ? "amber"
    : "red";
  const which =
    wrong.length > 2
      ? `${wrong.length} flights`
      : numbered(wrong.map(({ number }) => number));
  const [{ number, by, over, balance }] = wrong;
  const isShort = wrong.some((one) => one.by > 0);
  const isHeavy = wrong.some((one) => one.over > 0);
  const isOut = wrong.some((one) => one.balance);
  if (!isHeavy && !isOut) {
    const words =
      wrong.length > 1 ? `${which} below minimum` : shortOf(number, by, unit);
    return { words, mark };
  }
  if (wrong.length === 1 && !isShort) {
    const words = `${which}: ${over > 0 ? `${weight(over)} over maximum` : balance}`;
    return { words, mark };
  }
  // The card to look at, or both of them in a word.
  const what = isHeavy && isOut ? "loading" : isHeavy ? "weight" : "balance";
  return { words: `${which}: ${isShort ? "fuel and" : "check"} ${what}`, mark };
}

/** @type {(number: number, by: number, unit: FuelUnit) => string} */
const shortOf = (number, by, unit) =>
  `flight\u00a0${number}: ${fuel(by, unit)} below minimum`;

/**
 * What is wrong with a flight's balance beside its weight, "" for nothing.
 *
 * @param {TripFlight} flight
 */
function outsideWords(flight) {
  if (flight.balance === "tanks") {
    return "balance unsure";
  }
  const breach = flight.balance === "outside" && besideWeight(flight);
  return breach ? beyondBy(breach) : "";
}

/**
 * How a flight later in a trip is without refuelling: its figures, those of
 * fuel in the unit.
 *
 * @typedef {object} More
 * @property {string} after the title of the flight whose fuel it goes on with
 * @property {boolean} isEmpty whether that leaves nothing
 * @property {FuelUnit} unit
 */
/** @typedef {Omit<TripFlight, "after"> & More} GoingOn */

/**
 * A flight with what the one before it in its trip leaves, null for any
 * other, see laterIn, and where nobody knows.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {TripTotals | null} totals its trip's
 * @returns {GoingOn | null}
 */
export function goingOn(app, flight, { picks }, totals) {
  const one = laterIn(totals, flight.id, picks.route);
  const before = one?.after && flightOf(app.state.list, one.after);
  if (!totals || !before || one.left === null) {
    return null;
  }
  const had = one.left + (one.taxi ?? 0) + (one.burned ?? 0);
  return {
    ...one,
    after: before.title,
    isEmpty: had < 0.05,
    unit: totals.unit,
  };
}
