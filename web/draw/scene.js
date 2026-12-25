// What is shown: the choices of the question asked, the one picked, the
// plan they are compared with, and what is wrong with one.

/** @import { Choice, FuelUnit, PartialPicks, Question } from "../planner.d.ts" */
/** @import { DrawnFlight, Scene, Words } from "./types.d.ts" */

import { tenth } from "./geometry.js";
import {
  aboutFeet,
  bold,
  clock,
  fuelText,
  number,
  plain,
  rich,
  warning,
} from "./words.js";

/** @type {Record<Question, string>} */
export const QUESTIONS = {
  altitude: "Altitude",
  power: "Power",
  route: "Route",
  aircraft: "Aircraft",
};

/**
 * The questions of a flight. One without a choice of anything is asked for
 * its altitude, the plan's.
 *
 * @param {DrawnFlight} flight
 * @returns {Question[]}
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
 * @param {Question | undefined} asked
 * @param {PartialPicks} picks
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
    flight.choices(question, {}).find((choice) => choice.plan) ??
    list.find((choice) => choice.planned) ??
    list[0];
  const others = list.filter((choice) => choice !== pick);
  if (!list.includes(plan)) {
    others.push(plan);
  }
  return { question, list, pick, plan, others };
}

/**
 * The choices of every question, a list for each, and the altitudes of
 * every route: one of them may have a choice more. The drawing is as high
 * as all of them need, so that no pick moves the page below it.
 *
 * @param {DrawnFlight} flight
 * @param {PartialPicks} picks
 * @returns {{ question: Question, list: Choice[] }[]}
 */
export function everyList(flight, picks) {
  const lists = questionsOf(flight).map((question) => ({
    question,
    list: flight.choices(question, picks),
  }));
  for (const route of flight.questions.includes("route")
    ? flight.choices("route", picks)
    : []) {
    const question = /** @type {const} */ ("altitude");
    const others = { ...picks, route: route.id };
    lists.push({ question, list: flight.choices(question, others) });
  }
  return lists;
}

/**
 * Whether it is this choice that keeps the flight below its altitude: with
 * another power it would get no higher.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
export const isTooHigh = ({ question, list }, choice) =>
  !choice.reached &&
  (question === "altitude" ||
    (question !== "power" && list.some((other) => other.reached)));

/**
 * Why a choice doesn't get to its altitude, see Choice.limit.
 *
 * @param {Choice} choice
 * @returns {Words}
 */
export function whyTooHigh({ limit, dist }) {
  switch (limit) {
    case "ceiling":
      return "above the aircraft's ceiling";
    case "leg":
      return "too high for such a short leg";
    default:
      return rich`too high for ${bold(`${Math.round(dist)} NM`)}`;
  }
}

/**
 * How much fuel a choice needs more than the plan, below 0 less.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 */
const moreFuel = ({ plan }, choice) =>
  tenth((choice.trip ?? 0) - (plan.trip ?? 0));

/**
 * A choice beside the plan, e.g. "+1.1 L" or "too high", "" for that itself.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function differenceText(scene, choice, unit) {
  if (isTooHigh(scene, choice)) {
    return "too high";
  }
  if (choice === scene.plan) {
    return "";
  }
  const more = moreFuel(scene, choice);
  const sign = more < 0 ? "−" : more > 0 ? "+" : "±";
  return sign + fuelText(Math.abs(more), unit);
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
 * What is wrong with a choice: that its fuel doesn't last, that it hardly
 * does, and that it is too heavy, each in its forms, longest first, none
 * for what is right.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @returns {{ fuel: string[], little: string[], weight: string[] }}
 */
export function faultsOf(choice, unit) {
  const missing = missingFuel(choice);
  const over = overweight(choice);
  return {
    fuel: missing > 0 ? [`${fuelText(missing, unit)} short`, "short"] : [],
    little: isLittle(choice) ? [`${choice.leftMin} min left`, "little"] : [],
    weight:
      over > 0
        ? [`${number(over)} kg over maximum`, `${number(over)} kg over`, "over"]
        : [],
  };
}

/**
 * The warnings of a choice in one line, longest first, none for a choice
 * that is right. A weight that is over by the same for all of a list isn't
 * said with each: the sentence says it.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Choice[]} list
 * @returns {Words[]}
 */
export function warningsOf(choice, unit, list) {
  const { fuel: short, little, weight } = faultsOf(choice, unit);
  const fuel = [...short, ...little];
  if (list.every((other) => overweight(other) === overweight(choice))) {
    return fuel.map(warning);
  }
  if (fuel.length > 0 && weight.length > 0) {
    return [
      rich`${warning(fuel[0])}, ${warning(weight[0])}`,
      rich`${warning(fuel[0])}, ${warning(weight[1])}`,
      ...fuel.map(warning),
    ];
  }
  return [...fuel, ...weight].map(warning);
}

/**
 * The facts of a choice's note, but a warning for one that is wrong: what
 * is left, then the weight, each longest first.
 *
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @returns {{ left: Words[], mass: Words[] } | null} null without a note
 */
export function factsOf(choice, unit) {
  if (choice.note.length === 0) {
    return null;
  }
  const { fuel, little, weight } = faultsOf(choice, unit);
  const [left = [], mass = []] = choice.note;
  const wrong = little.length > 0 ? left : fuel;
  return {
    left: wrong.length > 0 ? wrong.map(warning) : left,
    mass: weight.length > 0 ? weight.map(warning) : mass,
  };
}

/**
 * What the flight is called that the others are compared with.
 *
 * @param {Choice} plan
 */
export const nameOfPlan = (plan) => (plan.plan ? "planned" : plan.name);

/**
 * A choice as a screen reader says it.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function spokenChoice(scene, choice, unit) {
  /** @type {(Words | undefined)[]} */
  const parts = [choice.name + (choice.plan ? ", planned" : ""), choice.sub[0]];
  if (choice.minutes !== null && choice.trip !== null) {
    parts.push(clock(choice.minutes), fuelText(choice.trip, unit));
    const { plan } = scene;
    const other = nameOfPlan(plan);
    const more = moreFuel(scene, choice);
    if (isTooHigh(scene, choice)) {
      parts.push(whyTooHigh(choice), `${aboutFeet(choice.top)} at most`);
    } else if (choice !== plan && more === 0) {
      parts.push(`the same fuel as ${other}`);
    } else if (choice !== plan) {
      const way = more > 0 ? "more" : "less";
      parts.push(`${fuelText(Math.abs(more), unit)} ${way} than ${other}`);
    }
  }
  const facts = factsOf(choice, unit);
  parts.push(
    ...(facts
      ? [facts.left[0], facts.mass[0]]
      : warningsOf(choice, unit, scene.list).slice(0, 1)),
  );
  return parts
    .map((part) => (part ? plain(part) : ""))
    .filter((part) => part !== "")
    .join(", ");
}
