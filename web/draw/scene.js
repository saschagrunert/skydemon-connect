// What is shown: the choices of the question asked, the one picked, the
// plan they are compared with, and what is wrong with one.

/** @import { Choice, FuelUnit, Ground } from "../planner.d.ts" */
/** @import { Asked, DrawnFlight, DrawnPicks, Money, Scene, Words } from "./types.d.ts" */
/** @import { Marked } from "./words.js" */

import { tenth } from "./geometry.js";
import { aboveGround, groundMark } from "./hills.js";
import { balanceWords } from "./limits.js";
import { formAt } from "./svg.js";
import {
  HOUR,
  MINUS,
  aboutFeet,
  bad,
  bold,
  clock,
  fuelText,
  known,
  moneyText,
  moreMoney,
  moreMoneyText,
  number,
  plain,
  rich,
  shiftWords,
  shortClock,
  warning,
} from "./words.js";

/** @type {Record<Asked, string>} */
export const QUESTIONS = {
  altitude: "Altitude",
  power: "Power",
  route: "Route",
  aircraft: "Aircraft",
  departure: "Departure",
};

/**
 * The flight as planned beside what is picked: in the same wind, so at the same
 * departure.
 *
 * @param {DrawnPicks} picks
 * @returns {DrawnPicks}
 */
const asPlanned = ({ departure }) =>
  departure === undefined ? {} : { departure };

/**
 * The questions of a flight. One without a choice of anything is asked for
 * its altitude, the plan's.
 *
 * @param {DrawnFlight} flight
 * @returns {Asked[]}
 */
const questionsOf = (flight) =>
  flight.questions.length > 0 ? flight.questions : ["altitude"];

/**
 * The choice of a list that is picked, else the planned one.
 *
 * @param {Choice[]} list
 * @param {string | undefined} id
 */
export const pickOf = (list, id) =>
  list.find((choice) => choice.id === id) ??
  list.find((choice) => choice.planned) ??
  list[0];

/**
 * @param {DrawnFlight} flight
 * @param {Asked | undefined} asked
 * @param {DrawnPicks} picks
 * @returns {Scene}
 */
export function sceneOf(flight, asked, picks) {
  const questions = questionsOf(flight);
  const question = asked && questions.includes(asked) ? asked : questions[0];
  const list = flight.choices(question, picks);
  const pick = pickOf(list, picks[question]);
  const own = list.find((choice) => choice.plan);
  // A flight counted with another aircraft than its own has no plan: there
  // the others are compared with one of them, the same whichever is picked.
  const plan =
    own ??
    flight.choices(question, asPlanned(picks)).find((choice) => choice.plan) ??
    list.find((choice) => choice.planned) ??
    list[0];
  const others = list.filter((choice) => choice !== pick);
  if (!list.includes(plan)) {
    others.push(plan);
  }
  const inHours = isInHours(flight, picks);
  const money = moneyOf(flight, picks);
  // As soon as another departure is picked.
  const windOf = questions.includes("departure")
    ? pickOf(flight.choices("departure", picks), picks.departure).name
    : flight.windOf;
  return {
    question,
    list,
    pick,
    plan,
    others,
    windOf,
    inHours,
    money,
    picks,
    ground: (of) => flight.ground(of),
  };
}

/**
 * The choices of every question, a list for each, and the altitudes of
 * every route: one of them may have a choice more. The drawing is as high
 * as all of them need, so that no pick moves the page below it.
 *
 * @param {DrawnFlight} flight
 * @param {DrawnPicks} picks
 * @returns {{ question: Asked, list: Choice[], picks: DrawnPicks }[]}
 *   each with the picks it is of, as a scene has them
 */
export function everyList(flight, picks) {
  const lists = questionsOf(flight).map((question) => ({
    question,
    list: flight.choices(question, picks),
    picks,
  }));
  for (const route of flight.questions.includes("route")
    ? flight.choices("route", picks)
    : []) {
    const question = /** @type {const} */ ("altitude");
    const others = { ...picks, route: route.id };
    lists.push({
      question,
      list: flight.choices(question, others),
      picks: others,
    });
  }
  return lists;
}

/**
 * The lists of everyList as planned, and as picked.
 *
 * @param {DrawnFlight} flight
 * @param {DrawnPicks} picks
 */
const bothLists = (flight, picks) => [
  ...everyList(flight, asPlanned(picks)),
  ...everyList(flight, picks),
];

/**
 * Whether the times of a flight are in hours: all of them or none, as two
 * forms beside each other can't be compared at a glance. One of less than an
 * hour among them keeps all in minutes.
 *
 * @param {DrawnFlight} flight
 * @param {DrawnPicks} picks
 */
export function isInHours(flight, picks) {
  const lists = bothLists(flight, picks);
  const times = [
    ...lists.flatMap(({ list }) => list.map((choice) => choice.minutes)),
    ...flight.routes.map(({ simbrief }) => simbrief?.minutes ?? null),
  ].filter((minutes) => minutes !== null);
  return times.length > 0 && Math.min(...times) >= HOUR;
}

/** From here on a cost is written in whole units. */
export const WHOLE_FROM = 100;

/**
 * How the costs of a flight are written, all alike as its times are: null
 * where none of its choices has one.
 *
 * @param {DrawnFlight} flight
 * @param {DrawnPicks} picks
 * @returns {Money | null}
 */
export function moneyOf(flight, picks) {
  const lists = bothLists(flight, picks);
  const costs = lists
    .flatMap(({ list }) => list.map(({ cost }) => cost))
    .filter((cost) => cost !== null);
  return costs.length > 0
    ? { currency: flight.currency, whole: Math.max(...costs) >= WHOLE_FROM }
    : null;
}

/**
 * Whether one of a question's choices has a cost: else there is no line nor
 * column for it.
 *
 * @param {Choice[]} list
 */
export const hasCosts = (list) => list.some(({ cost }) => cost !== null);

/**
 * What a choice costs, "" for one of an aircraft without a rate, and where
 * nothing is counted.
 *
 * @param {Pick<Scene, "money">} scene
 * @param {Choice} choice
 */
export const costText = ({ money }, choice) =>
  !money || choice.cost === null || isBlown(choice)
    ? ""
    : moneyText(choice.cost, money);

/**
 * That beside the plan's, e.g. "+€12", "" for that itself, and where one of
 * them has none.
 *
 * @param {Pick<Scene, "money" | "plan">} scene
 * @param {Choice} choice
 */
export const moreCostText = ({ money, plan }, choice) =>
  !money || choice === plan || choice.cost === null || plan.cost === null
    ? ""
    : moreMoneyText(moreMoney(choice.cost, plan.cost, money), money);

/**
 * Whether the wind is too strong to get anywhere with a choice, so that it
 * has neither figures nor a line.
 *
 * @param {Pick<Choice, "limit">} choice
 */
export const isBlown = ({ limit }) => limit === "wind";

/**
 * Whether it is this choice that keeps the flight below its altitude, or
 * from getting there at all: with another power it would get no higher.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
export const isTooHigh = ({ question, list }, choice) =>
  !choice.reached &&
  (isBlown(choice) ||
    question === "altitude" ||
    (question !== "power" && list.some((other) => other.reached)));

/**
 * What keeps a choice from its altitude, see Choice.limit, as it is told: one
 * in steps is at that for some legs only, whatever all of the way is too
 * short for.
 *
 * @param {Pick<Choice, "limit" | "levels">} choice
 */
export const toldLimit = ({ limit, levels }) =>
  limit === "distance" && new Set(levels).size > 1 ? "leg" : limit;

/**
 * Why a choice doesn't get to its altitude.
 *
 * @param {Choice} choice
 * @returns {Words}
 */
export function whyTooHigh(choice) {
  switch (toldLimit(choice)) {
    case "ceiling":
      return "above the aircraft's ceiling";
    case "leg":
      return "too high for such a short leg";
    case "wind":
      return "too strong a wind";
    default:
      return rich`too high for ${bold(`${Math.round(choice.dist)} NM`)}`;
  }
}

/**
 * Whether each choice is low above a ground, as isLow found it: the keys ask
 * that of every choice many times as they are laid out.
 *
 * @type {WeakMap<Choice, { below: Ground, low: boolean }>}
 */
const lows = new WeakMap();

/**
 * Whether a choice has a mark for the ground of its route, which it is low
 * above, or no higher than: see groundMark.
 *
 * @param {Pick<Scene, "question" | "picks" | "ground">} scene
 * @param {Choice} choice
 */
export function isLow({ question, picks, ground }, choice) {
  const below = ground({ ...picks, [question]: choice.id });
  const known = lows.get(choice);
  if (known?.below === below) {
    return known.low;
  }
  const low = groundMark(aboveGround(choice, below)) !== null;
  lows.set(choice, { below, low });
  return low;
}

/**
 * Whether a choice may be called the best of its list at something: it gets
 * where it is to, nothing is wrong with it, and it has no mark for the ground.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export const mayBeBest = (scene, choice, unit) =>
  choice.reached &&
  !isBlown(choice) &&
  choice.minutes !== null &&
  warningsOf(choice, unit, scene.list, true).length === 0 &&
  !isLow(scene, choice);

/**
 * How much fuel a choice needs more than the plan, below 0 less.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
const moreFuel = ({ plan }, choice) =>
  tenth((choice.trip ?? 0) - (plan.trip ?? 0));

/**
 * A choice beside the plan, e.g. "+1.1 L" or "too high", "" for that itself,
 * and where the plan has no figures to compare it with.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function differenceText(scene, choice, unit) {
  if (isTooHigh(scene, choice)) {
    return isBlown(choice) ? "wind too strong" : "too high";
  }
  if (choice === scene.plan || isBlown(scene.plan)) {
    return "";
  }
  const more = moreFuel(scene, choice);
  return signOf(more) + fuelText(Math.abs(more), unit);
}

/** @param {number} more */
const signOf = (more) => (more < 0 ? MINUS : more > 0 ? "+" : "±");

/**
 * The time and the fuel of a choice as a narrow key has them: how they differ
 * from the plan's, and whether each is less, or, of the plan itself and where
 * nothing is known of that, the figures themselves.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function besidePlanned(scene, choice, unit) {
  const { plan, inHours } = scene;
  const { minutes, trip } = choice;
  const isPlan = choice.plan || choice === plan;
  if (isPlan || plan.minutes === null || minutes === null) {
    return {
      time: { words: shortClock(minutes ?? 0, inHours), isLess: false },
      fuel: { words: fuelText(trip ?? 0, unit), isLess: false },
    };
  }
  const later = minutes - plan.minutes;
  const more = moreFuel(scene, choice);
  return {
    time: {
      words: `${signOf(later)}${Math.abs(later)} min`,
      isLess: later < 0,
    },
    fuel: {
      words: signOf(more) + fuelText(Math.abs(more), unit),
      isLess: more < 0,
    },
  };
}

/**
 * What a choice is the best of a list at, "" for none: only where it saves
 * something of the plan, and of those that may be the best, see mayBeBest.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @returns {"fuel" | "time" | ""}
 */
export function bestAt(scene, choice, unit) {
  const { plan, list } = scene;
  const right = list.filter((one) => mayBeBest(scene, one, unit));
  if (!right.includes(choice) || plan.minutes === null) {
    return "";
  }
  const least = Math.min(...right.map((one) => moreFuel(scene, one)));
  if (least < 0 && moreFuel(scene, choice) === least) {
    return "fuel";
  }
  const soonest = Math.min(...right.map((one) => one.minutes ?? Infinity));
  const isFirst = right.find((one) => one.minutes === soonest) === choice;
  return soonest < plan.minutes && isFirst ? "time" : "";
}

/**
 * How much of its fuel a flight is short of, 0 where it lasts.
 *
 * @param {Choice} choice
 */
const missingFuel = (choice) => Math.max(0, -(choice.left ?? 0));

/**
 * How much a flight is above its aircraft's maximum weight, kg.
 *
 * @param {Choice} choice
 */
const overweight = (choice) =>
  choice.takeoffKg !== null && choice.maxKg !== null
    ? Math.max(0, choice.takeoffKg - choice.maxKg)
    : 0;

/**
 * How a flight is outside of its balance limits, or may be, its forms,
 * longest first: none for more than the maximum weight, which overweight
 * tells.
 *
 * @param {Choice} choice
 */
function imbalance(choice) {
  const words = balanceWords(choice);
  return words ? [words.beside, words.short, words.least] : [];
}

/**
 * Whether all of a list are out of balance alike, by the same words: routes
 * may have other people and baggage each.
 *
 * @param {Choice} choice
 * @param {Choice[]} list
 */
export const isAlikeInBalance = (choice, list) =>
  list.every((other) => imbalance(other)[0] === imbalance(choice)[0]);

/**
 * Whether the fuel of all of a list doesn't last, or lasts for all, but is
 * below the minimum.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Choice[]} list
 */
function isAlikeInFuel(choice, unit, list) {
  const { fuel, reserve } = faultsOf(choice, unit);
  const what = fuel.length > 0 ? "fuel" : "reserve";
  return (
    fuel.length + reserve.length > 0 &&
    list.every((other) => faultsOf(other, unit)[what].length > 0)
  );
}

/** Below so many minutes in the tanks at the landing is little. */
const LITTLE_LEFT = 30;

/**
 * Whether the fuel lasts, but hardly longer than the flight.
 *
 * @param {Pick<Choice, "left" | "leftMin">} choice
 */
export const isLittle = ({ left, leftMin }) =>
  left !== null && left >= 0 && leftMin !== null && leftMin < LITTLE_LEFT;

/**
 * How much fuel a choice lacks to have its reserves, too, 0 where it has
 * them, or where nobody knows.
 *
 * @param {Pick<Choice, "needed">} choice
 */
export const belowMinimum = ({ needed }) => Math.max(0, -(needed?.spare ?? 0));

/** What Choice.uncounted is called, in the fewest words. */
export const UNCOUNTED = {
  procedures: "SID/STAR",
  SID: "SID",
  STAR: "STAR",
  climb: "climb",
  alternate: "alternate",
};

/**
 * What to know of a choice's fuel before it is called enough: that it has no
 * reserve, or what isn't counted of its flight, its forms, longest first.
 *
 * @param {Choice} choice
 * @returns {string[]}
 */
function doubtsOf({ trip, left, needed, uncounted }) {
  if (trip === null || left === null) {
    return [];
  }
  const lacks = [
    needed ? "" : "reserve",
    ...uncounted.map((one) => UNCOUNTED[one]),
  ].filter(Boolean);
  if (needed && !needed.reserve) {
    return ["no reserve set", "no reserve", "unclear"];
  }
  return lacks.length > 0
    ? [`without ${lacks.join(" and ")}`, `without ${lacks[0]}`, "unclear"]
    : [];
}

/**
 * What to know of a choice's fuel where it is none that is wrong, and where
 * others of the list know more: said of all alike it would tell none apart.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Choice[]} list
 */
function doubtsBeside(choice, unit, list) {
  const { fuel, reserve, little } = faultsOf(choice, unit);
  const doubts = doubtsOf(choice);
  const isRight = [fuel, reserve, little].every((forms) => forms.length === 0);
  return isRight && list.some((other) => doubtsOf(other)[0] !== doubts[0])
    ? doubts
    : [];
}

/**
 * What is wrong with a choice: that its fuel doesn't last, that it lasts but
 * is less than with the reserves, or that it hardly lasts, that it is too
 * heavy, and that it is out of balance, each in its forms, longest first,
 * none for what is right. Of the first three it is the first that goes.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @returns {Record<"fuel" | "reserve" | "little" | "weight" | "balance", string[]>}
 */
export function faultsOf(choice, unit) {
  const missing = missingFuel(choice);
  const over = overweight(choice);
  const below = missing > 0 ? 0 : belowMinimum(choice);
  const less = `${fuelText(below, unit)} below min`;
  return {
    fuel: missing > 0 ? [`${fuelText(missing, unit)} short`, "short"] : [],
    reserve:
      below > 0 ? [`${less}imum`, `${less}.`, "below min.", "below"] : [],
    little:
      isLittle(choice) && below === 0
        ? [`${choice.leftMin} min left`, "little"]
        : [],
    weight:
      over > 0
        ? [`${number(over)} kg over maximum`, `${number(over)} kg over`, "over"]
        : [],
    balance: imbalance(choice),
  };
}

/**
 * The mark of a flight that is outside of its balance limits, or may be: that
 * is only to look at.
 *
 * @param {Pick<Choice, "balance">} choice
 */
export const balanceMark = ({ balance }) =>
  balance === "tanks" ? warning : bad;

/**
 * Several warnings in a line.
 *
 * @param {Words[]} words
 * @returns {Words}
 */
export const inOneLine = (words) =>
  words.reduce((line, one) => rich`${line}, ${one}`);

/** What stands before what there is to look at at an airfield. */
const MARKS = { bad, warning, known };

/**
 * What there is to look at at the airfields of a choice, see Choice.marks.
 *
 * @param {Pick<Choice, "marks">} choice
 * @returns {{ mark: Marked, forms: string[] }[]}
 */
export const marksOf = ({ marks }) =>
  marks.map(({ kind, words }) => ({ mark: MARKS[kind], forms: words }));

/**
 * The warnings of a choice in one line, longest first, none for a choice
 * that is right. A weight that is over by the same for all of a list isn't
 * said with each: the sentence says it. Nor is a balance, where that stands
 * alike for all. What is only to know of the fuel or the airfields comes last.
 * However short, it says of several that there are.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Choice[]} list
 * @param {boolean} [isBrief] whether not to say either that the fuel doesn't
 *   last, or that it is below the minimum, where that is so for all: each has
 *   by how much, which only the sentence has then
 * @returns {Words[]}
 */
export function warningsOf(choice, unit, list, isBrief = false) {
  const { fuel, reserve, little, weight, balance } = faultsOf(choice, unit);
  const isAlike = list.every(
    (other) => overweight(other) === overweight(choice),
  );
  const all = [
    {
      mark: little.length > 0 ? warning : bad,
      forms:
        isBrief && isAlikeInFuel(choice, unit, list)
          ? []
          : [...fuel, ...reserve, ...little],
    },
    { mark: bad, forms: isAlike ? [] : weight },
    {
      mark: balanceMark(choice),
      forms: isAlikeInBalance(choice, list) ? [] : balance,
    },
  ];
  const marks = marksOf(choice);
  /** @type {{ mark: Marked, forms: string[] }[]} */
  const told = [
    ...all,
    ...marks,
    { mark: known, forms: doubtsBeside(choice, unit, list) },
  ].filter(({ forms }) => forms.length > 0);
  // One mark for all of them is that of the worst.
  const worst =
    [bad, warning].find((one) => told.some(({ mark }) => mark === one)) ??
    known;
  // What is only to know last.
  told.sort((a, b) => Number(a.mark === known) - Number(b.mark === known));
  if (told.length === 0) {
    return [];
  }
  const [first, ...others] = told;
  if (others.length === 0) {
    return first.forms.map(first.mark);
  }
  const shortest = told.map(({ forms }) => formAt(forms, Infinity));
  return [
    inOneLine(told.map(({ mark, forms }) => mark(forms[0]))),
    inOneLine([
      first.mark(first.forms[0]),
      ...others.map(({ mark, forms }) => mark(forms[1])),
    ]),
    worst([first.forms[0], ...shortest.slice(1)].join(", ")),
    worst(shortest.join(", ")),
    worst(`${shortest[0]}, ${others.length} more`),
    ...(marks.length > 0 ? [worst(`${shortest[0]} +${others.length}`)] : []),
  ];
}

/**
 * The facts of a choice's note, but a warning for one that is wrong, and
 * what to know of the fuel as warningsOf has it: what is left, then the weight
 * and the balance, each longest first.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Choice[]} list
 * @returns {{ left: Words[], mass: Words[] } | null} null without a note
 */
export function factsOf(choice, unit, list) {
  if (choice.note.length === 0) {
    return null;
  }
  const { fuel, reserve, little, weight, balance } = faultsOf(choice, unit);
  const [left = [], mass = []] = choice.note;
  // Each of them has three forms.
  const loaded = [
    weight.map(bad),
    balance.map((words) => balanceMark(choice)(words)),
  ].filter((forms) => forms.length > 0);
  const wrong = little.length > 0 ? left : [...fuel, ...reserve];
  const mark = little.length > 0 ? warning : bad;
  const doubts = doubtsBeside(choice, unit, list);
  return {
    left:
      wrong.length > 0
        ? wrong.map((words) => mark(words))
        : doubts.length > 0
          ? doubts.map(known)
          : left,
    mass:
      loaded.length > 0
        ? loaded[0].map((_, i) => inOneLine(loaded.map((forms) => forms[i])))
        : mass,
  };
}

/**
 * What the flight is called that the others are compared with.
 *
 * @param {Choice} plan
 */
export const nameOfPlan = (plan) => (plan.plan ? "planned" : plan.name);

/**
 * What a choice costs as a screen reader says it, after its fuel.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
function spokenCost({ money, plan }, choice) {
  if (!money || choice.cost === null || isBlown(choice)) {
    return [];
  }
  const cost = `cost ${moneyText(choice.cost, money)}`;
  if (choice === plan || plan.cost === null) {
    return [cost];
  }
  const more = moreMoney(choice.cost, plan.cost, money);
  return [
    cost,
    more === 0
      ? `the same cost as ${nameOfPlan(plan)}`
      : `${moneyText(Math.abs(more), money)} ${more > 0 ? "more" : "less"}`,
  ];
}

/**
 * A choice as a screen reader says it.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function spokenChoice(scene, choice, unit) {
  let [name, sub] = [choice.name, choice.sub[0]];
  if (scene.question === "altitude") {
    name = shiftWords(name) ?? name;
    sub = sub?.replace("\u2013", " to ");
  }
  /** @type {(Words | undefined)[]} */
  const parts = [name + (choice.plan ? ", planned" : ""), sub];
  const tail = choice.wind?.tail ?? null;
  if (isBlown(choice)) {
    parts.push(whyTooHigh(choice));
  } else if (tail !== null) {
    parts.push(
      tail === 0
        ? "no head or tail wind"
        : `${Math.abs(tail)} kt ${tail > 0 ? "tailwind" : "headwind"}`,
    );
  }
  if (choice.minutes !== null && choice.trip !== null) {
    parts.push(
      clock(choice.minutes, scene.inHours),
      fuelText(choice.trip, unit),
    );
    const { plan } = scene;
    const other = nameOfPlan(plan);
    const more = moreFuel(scene, choice);
    if (isBlown(plan)) {
      // Nothing to compare it with.
    } else if (isTooHigh(scene, choice)) {
      parts.push(whyTooHigh(choice), `${aboutFeet(choice.top)} at most`);
    } else if (choice !== plan && more === 0) {
      parts.push(`the same fuel as ${other}`);
    } else if (choice !== plan) {
      const way = more > 0 ? "more" : "less";
      parts.push(`${fuelText(Math.abs(more), unit)} ${way} than ${other}`);
    }
  }
  parts.push(...spokenCost(scene, choice));
  const facts = factsOf(choice, unit, scene.list);
  parts.push(
    // In too strong a wind it isn't known what is left, and why is said.
    ...(facts
      ? [isBlown(choice) ? "" : facts.left[0], facts.mass[0]]
      : warningsOf(choice, unit, scene.list).slice(0, 1)),
  );
  return parts
    .map((part) => (part ? plain(part) : ""))
    .filter((part) => part !== "")
    .join(", ");
}
