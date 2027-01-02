// The one sentence beside the drawing: what follows from the figures
// shown, never advice.

/** @import { Choice, FuelUnit, Needed } from "../planner.d.ts" */
/** @import { Asked, DrawnFlight, DrawnPicks, Scene, Words } from "./types.d.ts" */

import { tenth } from "./geometry.js";
import { atMinute, emptyAt } from "./flight.js";
import { groundMark } from "./hills.js";
import { balanceWords } from "./limits.js";
import {
  balanceMark,
  faultsOf,
  inOneLine,
  isAlikeInBalance,
  isBlown,
  marksOf,
  mayBeBest,
  nameOfPlan,
  pickOf,
  toldLimit,
  whyTooHigh,
} from "./scene.js";
import {
  aboutFeet,
  bad,
  bold,
  capital,
  clock,
  fuelTail,
  fuelText,
  levelText,
  number,
  plain,
  pointText,
  rich,
  shiftWords,
} from "./words.js";

/** @typedef {ReturnType<typeof import("./hills.js").leastOver>} Over */
/** @typedef {ReturnType<typeof import("./slopes.js").dipOf>} Dip */

/**
 * What the sentence says of a flight as it is shown, its forms, the
 * longest first.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {DrawnPicks} picks
 * @param {Over} [over] how far the pick is above the ground, see leastOver
 * @param {Dip} [dip] how far it climbs or descends below the hills, see dipOf
 * @returns {Words[]}
 */
export function sentenceOf(flight, scene, picks, over = null, dip = null) {
  if (!flight.known) {
    return [
      "Without its aircraft: no climb, times or fuel",
      "No aircraft: no times or fuel",
    ];
  }
  return (
    whatIsWrong(flight, scene) ??
    atAirfields(scene) ??
    nearGround(over) ??
    belowHills(dip) ??
    tooHigh(scene) ??
    besidePlan(flight, scene, picks) ??
    bestInWind(flight, scene) ??
    besideOtherAircraft(flight, scene) ??
    shortestRoute(flight, scene) ??
    littleBetween(flight, scene) ??
    fromTo(flight, scene)
  );
}

/**
 * How long a route is, as it is written everywhere: differences are of
 * these, so that they fit the figures.
 *
 * @param {Choice} choice
 */
const miles = (choice) => Math.round(choice.dist);

/** The most letters of a name within the sentence. */
const NAME_LETTERS = 24;

/**
 * A choice's name, its beginning only of a long one, e.g. of a file.
 *
 * @param {Choice} choice
 */
const nameOf = ({ name }) =>
  name.length > NAME_LETTERS
    ? name.slice(0, NAME_LETTERS - 1).trimEnd() + "…"
    : name;

/** @type {(values: number[]) => [number, number]} */
const bounds = (values) => [Math.min(...values), Math.max(...values)];

/**
 * What the fuel isn't enough for, by the first line it doesn't cover.
 *
 * @type {Record<NonNullable<Needed["short"]>, string>}
 */
const NOT_FOR = {
  taxi: "to taxi",
  trip: "for the trip",
  diversion: "to get to the alternate",
  holding: "for all of the holding",
  landing: "for the landing fuel",
  contingency: "for the contingency",
  final: "for all of the final reserve",
};

/**
 * That the pick's fuel doesn't last, or not for its reserves, that it is
 * too heavy, or that it is outside of its balance limits: that this depends
 * on the tanks only where it does for all, as else the choice says it. In too
 * strong a wind that comes first.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function whatIsWrong(flight, { pick, list, inHours }) {
  if (isBlown(pick)) {
    return null;
  }
  const { fuel, reserve, weight } = faultsOf(pick, flight.fuelUnit);
  const balance =
    pick.balance === "outside" || isAlikeInBalance(pick, list)
      ? balanceWords(pick)
      : null;
  const outside = balanceMark(pick);
  // Of both the shorter forms, too, before one of them would go: the rows
  // leave out what the sentence says.
  const loaded =
    weight.length > 0 && balance
      ? [
          rich`${bad(weight[0])}, ${outside(balance.beside)}`,
          rich`${bad(weight[1])}, ${outside(balance.beside)}`,
          rich`${bad(weight[1])}, ${outside(balance.short)}`,
        ]
      : [
          ...weight.slice(0, 1).map(bad),
          balance && outside(balance.beside),
        ].filter((words) => words !== null);
  if (reserve.length > 0) {
    const [below, less] = reserve.map(bad);
    const isFor = NOT_FOR[pick.needed?.short ?? "trip"];
    const least = weight[1]
      ? bad(weight[1])
      : balance && outside(balance.short);
    return [
      ...loaded.map((words) => rich`${below}, ${words}`),
      ...(least ? [rich`${less}, ${least}`] : []),
      rich`${below}: not enough ${isFor}`,
      below,
    ];
  }
  if (fuel.length === 0) {
    if (weight.length > 0 && !balance) {
      return [rich`${bad(weight[0])} weight`, ...loaded];
    }
    return weight.length > 0
      ? loaded
      : balance && [outside(balance.alone), ...loaded];
  }
  const short = bad(fuel[0]);
  const all = loaded.map((words) => rich`${short}, ${words}`);
  if ((pick.usable ?? 0) <= 0) {
    return [...all, rich`${short}: empty at the takeoff`, short];
  }
  const minutes = emptyAt(pick) ?? 0;
  const toGo = bold(`${Math.round(pick.dist - atMinute(pick, minutes).nm)} NM`);
  const after = bold(clock(Math.round(minutes), inHours));
  const end = pointText(pick.points[pick.points.length - 1]);
  return [
    ...loaded
      .slice(0, 1)
      .map((words) => rich`${short}: empty after ${after}, ${words}`),
    ...all,
    rich`${short}: empty after ${after}, ${toGo} before ${end}`,
    rich`${short}: empty after ${after}`,
    short,
  ];
}

/**
 * What there is to look at at the airfields as the pick takes off and lands:
 * its key has room for a word of it.
 *
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function atAirfields({ pick }) {
  const all = marksOf(pick);
  return all.length > 0
    ? [0, 1, 2].map((form) =>
        inOneLine(
          all.map(({ mark, forms }, i) =>
            mark(i > 0 ? forms[form] : plain(capital(forms[form]))),
          ),
        ),
      )
    : null;
}

/**
 * That the pick is lower than the ground, or hardly higher: before what its
 * altitude saves.
 *
 * @param {Over} over
 * @returns {Words[] | null}
 */
export function nearGround(over) {
  const mark = over && groundMark(over.above);
  if (!mark) {
    return null;
  }
  const { above, isObstacle } = over;
  const what = isObstacle ? "obstacle" : "ground";
  const by = `${number(Math.abs(above))} ft`;
  const how =
    above > 0 ? `Only ${by} above` : above < 0 ? `${by} below` : "As low as";
  return [`the highest ${what} within 5 NM`, `the highest ${what}`, what].map(
    (words) => mark(`${how} ${words}`),
  );
}

/**
 * That the climb or the descent leads through hills which the altitude is clear
 * of: the line is red there.
 *
 * @param {Dip} dip
 * @returns {Words[] | null}
 */
function belowHills(dip) {
  if (!dip) {
    return null;
  }
  const { nm, phase } = dip;
  return [
    `Below the hills for ${Math.round(nm)} NM of the ${phase}`,
    `Below the hills in the ${phase}`,
    "Below the hills",
  ].map(bad);
}

/**
 * That an altitude can't be reached: the pick's, or those beside a plan
 * that is. In too strong a wind nothing can.
 *
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function tooHigh({ question, list, pick }) {
  const unreached = list.filter((choice) => !choice.reached);
  if (
    pick.reached &&
    (question !== "altitude" || !pick.plan || unreached.length === 0)
  ) {
    return null;
  }
  const first = pick.reached ? unreached[0] : pick;
  // What goes for the first may not for one with another reason.
  const alike = unreached.filter(
    (choice) => toldLimit(choice) === toldLimit(first),
  );
  const which = pick.reached
    ? inOneUnit(alike).join(alike.length === 2 ? " and " : ", ")
    : isBlown(pick)
      ? nameOf(pick)
      : levelText(pick, Math.max(...pick.heights));
  const why = whyTooHigh(first);
  if (isBlown(first)) {
    // Shorter, but never as if it were said of the plan.
    const above = list.slice(-alike.length);
    const isUpward =
      alike.length > 1 &&
      !first.plain &&
      alike.every((choice, i) => choice === above[i]);
    return [
      rich`${which}: ${why}`,
      ...(isUpward ? [rich`From ${nameOf(first)}: ${why}`] : []),
      ...(pick.reached ? [] : [capital(why)]),
    ];
  }
  const most = bold(aboutFeet(first.top));
  return [
    rich`${which}: ${why}, ${most} at most`,
    rich`${capital(why)}: ${most} at most`,
    capital(rich`${most} at most`),
  ];
}

/** The unit behind a choice's name. */
const TAIL = / (ft|%)$/;

/**
 * The names of choices in a row, whose unit stands once, behind the last:
 * but for one of another unit, as an altitude in feet before a flight level.
 *
 * @param {Choice[]} choices
 */
function inOneUnit(choices) {
  /** @type {(choice: Choice) => string | undefined} */
  const tailOf = ({ name }) => TAIL.exec(name)?.[0];
  const last = choices[choices.length - 1];
  return choices.map((choice) =>
    choice !== last && tailOf(choice) === tailOf(last)
      ? choice.name.replace(TAIL, "")
      : choice.name,
  );
}

/**
 * A pick that isn't as planned beside the plan, with the picks of the
 * other questions, whose figures are in it too.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {DrawnPicks} picks
 * @returns {Words[] | null}
 */
function besidePlan(flight, { question, pick, plan }, picks) {
  if (pick === plan || isBlown(plan)) {
    return null;
  }
  /** @type {Partial<Record<Asked, string>>} */
  const too = {};
  for (const other of flight.questions) {
    const all = other === question ? [] : flight.choices(other, picks);
    // Where none is the planned one, the aircraft goes without saying.
    if (all.some((choice) => choice.planned)) {
      const choice = pickOf(all, picks[other]);
      too[other] = choice.planned ? "" : nameOf(choice);
    }
  }
  const moved = shiftWords(too.altitude ?? "");
  const how = [moved ? "" : too.altitude, too.power]
    .filter(Boolean)
    .join(" and ");
  // Else "+1,000 ft north" would read as a way to the north.
  const isStepped = question === "altitude" && pick.sub.length > 0;
  const name = nameOf(pick) + (isStepped && too.route ? "," : "");
  const who =
    [name, too.route, how && `at ${how}`].filter(Boolean).join(" ") +
    [moved, too.aircraft].map((one) => (one ? `, ${one}` : "")).join("");
  const unit = flight.fuelUnit;
  const than = nameOfPlan(plan);
  const more = moreThan(pick, plan, than, unit);
  return [
    rich`${who}: ${more}`,
    ...(who === nameOf(pick) ? [] : [rich`Together: ${more}`]),
    capital(more),
    capital(moreThan(pick, plan, than, unit, "without miles")),
  ];
}

/**
 * What a flight needs more or less than another: what goes the same way
 * stands together, e.g. "12 NM and 8 min more, 0.1 L less than planned".
 *
 * @param {Choice} choice
 * @param {Choice} other
 * @param {string} name what the other is called
 * @param {FuelUnit} unit
 * @param {"with miles" | "without miles" | "time first"} [how] the last
 *   without them, too
 * @returns {Words}
 */
function moreThan(choice, other, name, unit, how = "with miles") {
  const nm = how === "with miles" ? miles(choice) - miles(other) : 0;
  const fuel = tenth((choice.trip ?? 0) - (other.trip ?? 0));
  const minutes = (choice.minutes ?? 0) - (other.minutes ?? 0);
  const figures = [
    { by: nm, words: bold(`${Math.abs(nm)} NM`) },
    { by: fuel, words: bold(fuelText(Math.abs(fuel), unit)) },
    { by: minutes, words: bold(`${Math.abs(minutes)} min`) },
  ].filter((figure) => figure.by !== 0);
  if (how === "time first") {
    figures.reverse();
  }
  if (figures.length === 0) {
    return `same time and fuel as ${name}`;
  }
  const more = figures[0].by > 0;
  const ways = [
    inWords(
      figures.filter((figure) => figure.by > 0 === more),
      more ? "more" : "less",
    ),
    inWords(
      figures.filter((figure) => figure.by > 0 !== more),
      more ? "less" : "more",
    ),
  ].filter((words) => words !== null);
  const both = ways.length > 1 ? rich`${ways[0]}, ${ways[1]}` : ways[0];
  const same = minutes === 0 ? ", same time" : fuel === 0 ? ", same fuel" : "";
  return rich`${both} than ${name}${same}`;
}

/**
 * Figures in a row, e.g. "12 NM, 1.4 L and 7 min more".
 *
 * @param {{ words: Words }[]} figures
 * @param {string} way
 * @returns {Words | null}
 */
function inWords(figures, way) {
  const [first, ...rest] = figures.map((figure) => figure.words);
  if (!first) {
    return null;
  }
  const row = rest.reduce(
    (words, next, i) =>
      i < rest.length - 1
        ? rich`${words}, ${next}`
        : rich`${words} and ${next}`,
    first,
  );
  return rich`${row} ${way}`;
}

/** Below so many minutes a wind decides nothing. */
const ENOUGH = 2;

/** What a choice is that nothing is better than. */
const LEAST = "is quickest and burns least";

/**
 * Which choice is the quickest in the wind and which burns the least, or
 * that none is worth it. In nearly the same time they are told as in still
 * air. Beside the plan only those count that may be the best, see mayBeBest:
 * none that is low above the ground, or short of fuel. Where one of those
 * left out is quicker or burns less than the best of them, nothing is said of
 * a best: its figures stand beside the sentence.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function bestInWind({ fuelUnit }, scene) {
  const { question, list, plan, windOf, inHours } = scene;
  const all = list
    .filter((choice) => choice === plan || mayBeBest(scene, choice, fuelUnit))
    .map((choice) => ({
      choice,
      minutes: choice.minutes ?? 0,
      trip: tenth(choice.trip ?? 0),
    }));
  if (windOf === null || all.length < 2 || isBlown(plan)) {
    return null;
  }
  /** @typedef {(typeof all)[number]} One */
  /** @type {(a: One) => number} */
  const isOther = ({ choice }) => Number(choice !== plan);
  const [quick] = [...all].sort(
    (a, b) =>
      a.minutes - b.minutes || a.trip - b.trip || isOther(a) - isOther(b),
  );
  const [thrifty] = [...all].sort(
    (a, b) =>
      a.trip - b.trip || a.minutes - b.minutes || isOther(a) - isOther(b),
  );
  const [, slowest] = bounds(all.map(({ minutes }) => minutes));
  if (slowest - quick.minutes < ENOUGH) {
    return null;
  }
  // What is left out has its figures all the same, beside the sentence: but
  // for one the wind is too strong for, which has none.
  const out = list.filter(
    (choice) => !all.some((one) => one.choice === choice),
  );
  if (
    out.some(
      (choice) =>
        (choice.minutes ?? Infinity) < quick.minutes ||
        tenth(choice.trip ?? Infinity) < thrifty.trip,
    )
  ) {
    return null;
  }
  const trip = tenth(plan.trip ?? 0);
  const little = trip * LITTLE_FUEL;
  const over = tenth(quick.trip - thrifty.trip);
  const names = [quick, thrifty].map(({ choice }) => nameOf(choice));
  if (over > 0 && over >= little) {
    const time = bold(clock(quick.minutes, inHours));
    const fuel = bold(fuelText(thrifty.trip, fuelUnit));
    return [
      rich`Quickest: ${names[0]}, ${time}. Least fuel: ${names[1]}, ${fuel}`,
      rich`Quickest: ${names[0]}. Least fuel: ${names[1]}`,
      rich`${names[0]}, ${time}, or ${names[1]}, ${fuel}`,
    ];
  }
  const best = over === 0 ? LEAST : "is quickest";
  if (quick.choice === plan) {
    return [
      ...(plan.plan ? [rich`${names[0]}, as planned, ${best}`] : []),
      rich`${names[0]} ${best}`,
      rich`${names[0]} is quickest`,
    ];
  }
  const minutes = (plan.minutes ?? 0) - quick.minutes;
  const saved = tenth(trip - thrifty.trip);
  if (minutes < ENOUGH && saved < little) {
    const most = [
      minutes > 0 ? bold(`${minutes} min`) : null,
      saved > 0 ? bold(fuelText(saved, fuelUnit)) : null,
    ].filter((words) => words !== null);
    const words = most.length > 1 ? rich`${most[0]} or ${most[1]}` : most[0];
    return words
      ? [
          rich`No other ${question} saves more than ${words}`,
          rich`No other saves more than ${words}`,
        ]
      : [`No other ${question} saves time or fuel`];
  }
  return savedBy(quick.choice, plan, best, fuelUnit);
}

/**
 * What the choice that is quickest in the wind saves of the plan. That is
 * only fuel where that one is as quick.
 *
 * @param {Choice} choice
 * @param {Choice} plan
 * @param {string} best what else it is
 * @param {FuelUnit} unit
 * @returns {Words[]}
 */
function savedBy(choice, plan, best, unit) {
  const name = nameOf(choice);
  const minutes = (plan.minutes ?? 0) - (choice.minutes ?? 0);
  const less = tenth((plan.trip ?? 0) - (choice.trip ?? 0));
  const than = nameOfPlan(plan);
  if (minutes === 0 && best === LEAST) {
    const fuel = bold(fuelText(less, unit));
    return [
      rich`${name} burns least: ${fuel} less than ${than}, same time`,
      rich`${name} burns least: ${fuel} less`,
      rich`${name} burns least`,
    ];
  }
  const more = moreThan(choice, plan, than, unit, "time first");
  return [
    rich`${name} ${best}: ${more}`,
    ...(minutes > 0 && less > 0
      ? [
          rich`${name} ${best}: ${bold(`${minutes} min`)}, ${bold(fuelText(less, unit))} less`,
        ]
      : []),
    rich`${name} ${best}`,
    rich`${name} is quickest`,
  ];
}

/**
 * The planned aircraft beside the other one, where there are two.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function besideOtherAircraft(flight, { question, list, pick }) {
  if (
    question !== "aircraft" ||
    list.length !== 2 ||
    list.some((choice) => isBlown(choice))
  ) {
    return null;
  }
  const other = list[0] === pick ? list[1] : list[0];
  const more = moreThan(pick, other, nameOf(other), flight.fuelUnit);
  return [rich`${nameOf(pick)}: ${more}`, capital(more)];
}

/**
 * The shortest route, and which one burns the least of those that may be the
 * best, see mayBeBest: of one that is low above the ground only how long it
 * is, and nothing of the fuel where one of those left out burns less.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function shortestRoute({ fuelUnit }, scene) {
  const { question, list } = scene;
  const near = list.reduce((a, b) => (miles(b) < miles(a) ? b : a));
  const far = list.reduce((a, b) => (miles(b) > miles(a) ? b : a));
  if (
    question !== "route" ||
    miles(far) === miles(near) ||
    list.some((choice) => isBlown(choice))
  ) {
    return null;
  }
  const rest = list.filter((choice) => choice !== near);
  /** @type {(choice: Choice) => number} */
  const trip = (choice) => choice.trip ?? 0;
  const right = list.filter((choice) => mayBeBest(scene, choice, fuelUnit));
  const thrifty = right.reduce((a, b) => (trip(b) < trip(a) ? b : a), near);
  const isLeast = list.every(
    (choice) => tenth(trip(choice)) >= tenth(trip(thrifty)),
  );
  const [lessNM, mostNM] = bounds(rest.map((c) => miles(c) - miles(near)));
  const [lessFuel, mostFuel] = bounds(
    rest.map((choice) => tenth(trip(choice) - trip(near))),
  );
  /** @type {Words[]} */
  const forms = [];
  if (thrifty !== near && isLeast) {
    const saved = fuelText(tenth(trip(near) - trip(thrifty)), fuelUnit);
    forms.push(
      rich`${nameOf(near)} is the shortest, ${nameOf(thrifty)} burns least: ${bold(saved)} less`,
    );
  } else if (right.includes(near) && lessNM > 0 && lessFuel > 0) {
    const nm = `${lessNM === mostNM ? "" : `${lessNM} to `}${mostNM} NM`;
    const tail = fuelTail(fuelUnit);
    const fuel =
      (lessFuel === mostFuel
        ? ""
        : `${fuelText(lessFuel, fuelUnit).slice(0, -tail.length)} to `) +
      fuelText(mostFuel, fuelUnit);
    const than = rest.length > 1 ? "the others" : nameOf(rest[0]);
    forms.push(
      rich`${nameOf(near)}: ${bold(nm)} and ${bold(fuel)} less than ${than}`,
    );
  }
  const shorter = bold(`${miles(far) - miles(near)} NM`);
  const upTo = rest.length > 1 ? "up to " : "";
  return [
    ...forms,
    rich`${nameOf(near)} is the shortest: ${shorter} less than ${nameOf(far)}`,
    rich`${nameOf(near)} is the shortest, by ${upTo}${shorter}`,
    bold(`${miles(near)} to ${miles(far)} NM`),
  ];
}

/** Below these shares of the plan's fuel and time a choice hardly matters. */
const LITTLE_FUEL = 0.03;
const LITTLE_TIME = 0.04;

/**
 * That the choices are nearly the same.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[] | null}
 */
function littleBetween({ fuelUnit }, { list, plan }) {
  const reached = list.filter((choice) => choice.reached);
  if (reached.length < 2) {
    return null;
  }
  const [low, high] = bounds(reached.map((choice) => choice.trip ?? 0));
  const [fast, slow] = bounds(reached.map((choice) => choice.minutes ?? 0));
  if (
    high - low >= (plan.trip ?? 0) * LITTLE_FUEL ||
    slow - fast >= (plan.minutes ?? 0) * LITTLE_TIME
  ) {
    return null;
  }
  const fuel = bold(fuelText(high - low, fuelUnit));
  const time = bold(`${slow - fast} min`);
  if (tenth(high - low) === 0) {
    return slow === fast
      ? ["No difference in time or fuel"]
      : [rich`Little difference: ${time}, same fuel`];
  }
  return slow === fast
    ? [rich`Little difference: ${fuel}, same time`]
    : [rich`Little difference: ${fuel} and ${time} at most`];
}

/**
 * The fuel and the time from the first choice to the last, so that what
 * goes together stands together.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @returns {Words[]}
 */
function fromTo({ fuelUnit }, { question, list, inHours }) {
  const reached = list.filter((choice) => choice.reached);
  const [first, last] = [reached[0], reached[reached.length - 1]];
  let which = nameOf(last);
  if (reached.length > 1 && (question === "route" || question === "aircraft")) {
    which = `${reached.length} ${question === "route" ? "routes" : "aircraft"}`;
  } else if (first !== last) {
    // Of steps the plan is only one more, e.g. "Planned to +3,000 ft".
    const ends = [first, last].map((one) =>
      one.plain ? { ...one, name: nameOfPlan(one) } : one,
    );
    which = inOneUnit(ends)
      .join(" to ")
      .replace(/^planned/, "Planned");
  }
  const fuel = range(
    reached.map((choice) => choice.trip ?? 0),
    (value) => fuelText(value, fuelUnit),
    fuelTail(fuelUnit),
  );
  const minutes = reached.map((choice) => choice.minutes ?? 0);
  const [fast, slow] = bounds(minutes);
  // A minute less from the first to the last says nothing, and reads as if
  // it were the wrong way round.
  const time = range(
    slow - fast < ENOUGH ? [fast, slow] : minutes,
    (value) => clock(value, inHours),
    " min",
  );
  return [rich`${which}: ${fuel}, ${time}`, rich`${fuel}, ${time}`];
}

/**
 * The first and the last value where they only rise or only fall, else
 * the least and the most, e.g. "12.2 to 14.8 L".
 *
 * @param {number[]} values
 * @param {(value: number) => string} say
 * @param {string} unit
 */
function range(values, say, unit) {
  const rises = values.every((value, i) => i === 0 || value >= values[i - 1]);
  const falls = values.every((value, i) => i === 0 || value <= values[i - 1]);
  const [from, to] =
    rises || falls ? [values[0], values[values.length - 1]] : bounds(values);
  const start = say(from).endsWith(unit)
    ? say(from).slice(0, -unit.length)
    : say(from);
  return bold(from === to ? say(from) : `${start} to ${say(to)}`);
}
