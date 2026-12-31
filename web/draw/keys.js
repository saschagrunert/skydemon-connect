// The choices as keys, where there is no width for rows, as on a phone:
// each with a bar of its fuel from zero.

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { KeyForm, Scene, Words } from "./types.d.ts" */

import { emptyAt, phases } from "./flight.js";
import { clamp } from "./geometry.js";
import {
  bestAt,
  besidePlanned,
  costText,
  differenceText,
  factsOf,
  hasCosts,
  isBlown,
  isTooHigh,
  moreCostText,
  warningsOf,
} from "./scene.js";
import {
  commonForm,
  cut,
  firstFitting,
  formAt,
  svg,
  text,
  widthOf,
} from "./svg.js";
import { markWidth, windMark } from "./wind.js";
import { fuelText, shortClock } from "./words.js";

/** The size of the quiet words, px, and the height of a line of words. */
const SMALL = 12;
export const KEY_LINE = 16;
/** The narrowest key a finger hits. */
const LEAST_WIDTH = 44;
/** The widest a name counts, px: a longer one is cut. */
const NAME_WIDTH = 90;
/** The bar's height. */
const BAR = 8;
/** What a key is the best at, by how much room there is for that. */
const BEST = {
  fuel: ["least fuel", "least"],
  time: ["quickest", "fastest"],
  "": [""],
};
/** What a key says in the place of its figures, a word each. */
const BLOWN = ["wind", "too", "strong"];

/** @typedef {(choice: Choice) => number} Width */

/**
 * The widest of a list's choices by a width.
 *
 * @param {Choice[]} list
 * @param {Width} width
 */
const widest = (list, width) => Math.max(...list.map(width));

/** @type {(size: number, most?: number) => Width} */
const nameWidth =
  (size, most = NAME_WIDTH) =>
  (choice) =>
    Math.min(most, widthOf(choice.short, size, true));

/** @type {(scene: Scene, size: number) => Width} */
const timeWidth =
  ({ inHours }, size) =>
  (choice) =>
    widthOf(shortClock(choice.minutes ?? 0, inHours), size, true);

/** @type {(size: number, unit: FuelUnit) => Width} */
const fuelWidth = (size, unit) => (choice) =>
  widthOf(fuelText(choice.trip ?? 0, unit), size, true);

/**
 * The width of the time and the fuel below each other, see besidePlanned.
 *
 * @type {(scene: Scene, size: number, unit: FuelUnit) => Width}
 */
const besideWidth = (scene, size, unit) => (choice) => {
  const { time, fuel } = besidePlanned(scene, choice, unit);
  return Math.max(
    ...[time, fuel].map(({ words }) => widthOf(words, size, true)),
  );
};

/**
 * What a choice costs, without its currency where that has no room. No head
 * says what it is, as over the rows, so where nothing else does a word.
 *
 * @type {(scene: Scene, choice: Choice, hasUnit: boolean) => string}
 */
const costWords = (scene, choice, hasUnit) => {
  const words = costText(scene, choice);
  if (!hasUnit) {
    return words.replace(/^\D+/, "");
  }
  return words && scene.money?.currency === "" ? `cost ${words}` : words;
};

/** @type {(scene: Scene, size: number, hasUnit: boolean) => Width} */
const costWidth = (scene, size, hasUnit) => (choice) =>
  widthOf(costWords(scene, choice, hasUnit), size, true);

/** @type {(scene: Scene, size: number) => Width} */
const moreCostWidth = (scene, size) => (choice) =>
  hasCostLine(scene, true)
    ? widthOf(
        moreCostText(scene, choice) || costWords(scene, choice, false),
        size,
        true,
      )
    : 0;

/**
 * Whether the keys have a line for what the choices cost. Narrow ones only
 * where that differs, as they say by how much, and has a sign that tells it
 * from the other figures.
 *
 * @param {Pick<Scene, "list" | "money" | "plan">} scene
 * @param {boolean} stacked
 */
export const hasCostLine = (scene, stacked) =>
  hasCosts(scene.list) &&
  (!stacked ||
    (scene.money?.currency !== "" &&
      scene.list.some((choice) =>
        // Of a plan without a cost nobody knows by how much.
        scene.plan.cost === null
          ? choice.cost !== null
          : /[1-9]/.test(moreCostText(scene, choice)),
      )));

/**
 * How much of what the choices cost there is room for: first goes how that
 * compares, then the currency.
 *
 * @param {Scene} scene
 * @param {boolean} stacked
 * @param {number} room
 * @param {(hasUnit: boolean) => Width} width
 * @returns {Pick<KeyForm, "costUnit" | "costMore">}
 */
function costForm(scene, stacked, room, width) {
  const { list } = scene;
  const costUnit = widest(list, width(true)) <= room;
  /** @type {Width} */
  const both = (choice) =>
    width(true)(choice) + widthOf(moreCostText(scene, choice), SMALL) + 8;
  return { costUnit, costMore: !stacked && widest(list, both) <= room };
}

/**
 * The width of what is wrong with a choice, in the shortest form, or in one
 * of its others.
 *
 * @type {(scene: Scene, unit: FuelUnit, form?: number) => Width}
 */
const warningWidth =
  (scene, unit, form = Infinity) =>
  (choice) => {
    const warnings = factsOf(choice, unit, scene.list)
      ? []
      : warningsOf(choice, unit, scene.list, true);
    return widthOf(formAt(warnings, form), SMALL);
  };

/**
 * The width of the last line, which says how a choice compares, or what is
 * wrong with it, as warningWidth.
 *
 * @type {(scene: Scene, unit: FuelUnit, tag: string, form?: number) => Width}
 */
const lastWidth = (scene, unit, tag, form) => (choice) =>
  isBlown(choice)
    ? widthOf(BLOWN[2], SMALL)
    : Math.max(
        widthOf(choice.plan ? tag : differenceText(scene, choice, unit), SMALL),
        warningWidth(scene, unit, form)(choice),
      );

/**
 * The same of a narrow key, which says there what its choice is best at.
 *
 * @type {(scene: Scene, unit: FuelUnit, tag: string) => Width}
 */
const markedWidth = (scene, unit, tag) => (choice) =>
  isBlown(choice)
    ? widthOf(BLOWN[2], SMALL)
    : Math.max(
        widthOf(markWords(scene, choice, unit, tag)[1], SMALL, true),
        warningWidth(scene, unit)(choice),
      );

/**
 * What a narrow key says below its figures, and that in its shortest form.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {string} tag
 */
function markWords(scene, choice, unit, tag) {
  if (choice.plan) {
    return [tag, tag];
  }
  if (isTooHigh(scene, choice)) {
    return ["too high", "too high"];
  }
  const forms = BEST[bestAt(scene, choice, unit)];
  return [forms[0], forms[forms.length - 1]];
}

/**
 * The width of a choice's facts below each other, in their shortest form.
 *
 * @type {(unit: FuelUnit, list: Choice[]) => Width}
 */
const factsWidth = (unit, list) => (choice) => {
  const facts = factsOf(choice, unit, list);
  return Math.max(
    ...[facts?.left ?? [], facts?.mass ?? []].map((forms) =>
      widthOf(forms[forms.length - 1] ?? "", SMALL),
    ),
  );
};

/**
 * How many lines of keys a question's choices need: one, unless the keys
 * would be too narrow for a finger or for their words.
 *
 * @param {number} width the drawing's
 * @param {Scene} scene
 * @param {FuelUnit} unit
 */
export function keyLines(width, scene, unit) {
  const { list } = scene;
  for (let lines = 1; lines < list.length; lines++) {
    const form = keyForm(width, scene, unit, lines);
    // The facts are a sentence each: they stand clear of the edge.
    const words = Math.max(
      widest(list, narrowWidth(scene, unit, form.size, form.tag)),
      widest(list, factsWidth(unit, list)) + 3,
      widest(list, warningWidth(scene, unit)) + CLOSER,
    );
    // On the smallest phone seven keys have only so much.
    if (form.width >= LEAST_WIDTH && words <= form.width - CLOSER) {
      return lines;
    }
  }
  return list.length;
}

/**
 * The width of a key's words where each has a line of its own, a name's at
 * most named.
 *
 * @type {(scene: Scene, unit: FuelUnit, size: number, tag: string, named?: number) => Width}
 */
const narrowWidth = (scene, unit, size, tag, named) => (choice) =>
  Math.max(
    markedWidth(scene, unit, tag)(choice),
    nameWidth(size, named)(choice),
    besideWidth(scene, size, unit)(choice),
    moreCostWidth(scene, size)(choice),
    // Those of steps, which no other second line has to show in full.
    scene.question === "altitude"
      ? widthOf(formAt(choice.sub, Infinity), SMALL)
      : 0,
  );

/**
 * How the keys of a question look, by what has to fit into them: all as wide,
 * their words and the bar from the same edge. Up to three side by side
 * say more about each.
 *
 * @param {number} full the drawing's width
 * @param {Scene} scene
 * @param {FuelUnit} unit
 * @param {number} lines
 * @returns {KeyForm}
 */
export function keyForm(full, scene, unit, lines) {
  const { list } = scene;
  const columns = Math.ceil(list.length / lines);
  const gap = gapOf(columns, full < 350);
  const width = (full - gap * (columns - 1)) / columns;
  const planned = widest(list, markedWidth(scene, unit, "planned"));
  const tag = columns > 5 && width - planned < 6 ? "plan" : "planned";
  // In a wide key a long name is cut, rather than standing at its edges.
  const named = width < 80 ? NAME_WIDTH : width - 16;
  /** @type {(size: number) => number} */
  const stackedWidth = (size) =>
    Math.max(
      widest(list, narrowWidth(scene, unit, size, tag, named)),
      widest(list, factsWidth(unit, list)),
    );
  /** @type {(size: number) => number} */
  const inOneLine = (size) =>
    widest(
      list,
      (choice) =>
        timeWidth(scene, size)(choice) + fuelWidth(size, unit)(choice),
    ) + 10;

  let pad = width < 150 ? 8 : 10;
  let size = inOneLine(13) > width - 2 * pad ? 12 : 13;
  const stacked = columns > 3 || inOneLine(size) > width - 2 * pad;
  let close = false;
  if (stacked) {
    size = width - stackedWidth(13) < 7 ? 12 : 13;
    const free = width - stackedWidth(size);
    close = free < 5;
    // What is wrong with a choice has no unit that comes closer.
    const most = width - widest(list, warningWidth(scene, unit)) - 2;
    const even = Math.floor(free + (close ? CLOSER : 0)) / 2;
    pad = clamp(Math.min(even, most), CLOSER, 8);
  }
  const room = width - 2 * pad;
  const tagWidth = stacked
    ? markedWidth(scene, unit, tag)
    : lastWidth(scene, unit, tag);
  const lasts = WARNING_FORMS.map((one) => lastWidth(scene, unit, tag, one));
  const sub = subPlace(list, columns, room, nameWidth(size), lasts);
  const facts = factPlace(list, columns, room, unit, tagWidth);
  // Where the plan itself has a warning, every key has a line for its own.
  // Else it stands in the place of the difference.
  const warned =
    facts.facts === "none" &&
    warningsOf(scene.plan, unit, list, true).length > 0;
  const factLines = { none: 0, beside: 1, below: 2 }[facts.facts];
  return {
    columns,
    width,
    gap,
    pad,
    size,
    stacked,
    close,
    ...sub,
    ...facts,
    tag,
    warned,
    windUnit: widest(list, (choice) => markWidth(choice, size)) <= room,
    ...costForm(scene, stacked, room, (hasUnit) =>
      costWidth(scene, size, hasUnit),
    ),
    height:
      74 +
      KEY_LINE *
        (Number(stacked) +
          Number(sub.sub === "below") +
          Number(warned) +
          factLines),
  };
}

/**
 * The forms of a warning that an altitude beside it gets shorter for, the
 * second first, which still says all but by how much: see warningsOf.
 */
const WARNING_FORMS = [1, 2, 3, 4];

/** How much narrower the space before a unit may be, px, see draw.css. */
const CLOSER = 1.5;

/**
 * The gap between keys, px: less where there are many.
 *
 * @param {number} columns
 * @param {boolean} small whether it is a small phone
 */
function gapOf(columns, small) {
  if (columns <= 3) {
    return 4;
  }
  if (columns > 6 && small) {
    return 1.5;
  }
  return columns > 6 || small ? 2 : 4;
}

/**
 * The halves of a second line that stand apart, e.g. of "74 NM, at 4,500
 * ft", the other one "" for one that is whole.
 *
 * @param {string} words
 */
function halves(words) {
  const [first, ...rest] = words.split(", ");
  return [first, rest.join(", ")];
}

/**
 * Where the choices' second lines stand and which of their forms fits.
 *
 * @param {Choice[]} list
 * @param {number} columns
 * @param {number} room
 * @param {Width} name
 * @param {Width[]} lasts the last line's, longest first
 * @returns {Pick<KeyForm, "sub" | "subForm">}
 */
function subPlace(list, columns, room, name, lasts) {
  const texts = list.map((choice) => choice.sub);
  if (texts.every((forms) => forms.length === 0)) {
    return { sub: "none", subForm: 0 };
  }
  /** @type {(fits: (half: string[], choice: Choice) => boolean) => number} */
  const form = (fits) =>
    commonForm(texts, (words, i) => fits(halves(String(words)), list[i]));
  /** @type {(form: number, fits: (half: string[], choice: Choice) => boolean) => boolean} */
  const allFit = (at, fits) =>
    list.every((choice) => fits(halves(formAt(choice.sub, at)), choice));
  /** @type {(half: string[]) => number} */
  const whole = ([first, second]) =>
    widthOf(first + second, SMALL) + (second ? 6 : 0);

  if (columns < 3) {
    // Two routes: the miles beside the name, the altitude opposite the
    // difference.
    for (const last of lasts) {
      /** @type {(half: string[], choice: Choice) => boolean} */
      const splits = ([, second], choice) =>
        choice.note.length === 0 &&
        second !== "" &&
        widthOf(second, SMALL) + last(choice) + 8 <= room;
      if (allFit(form(splits), splits)) {
        return { sub: "split", subForm: form(splits) };
      }
    }
    /** @type {(half: string[], choice: Choice) => boolean} */
    const besides = (half, choice) => whole(half) + name(choice) + 8 <= room;
    if (allFit(form(besides), besides)) {
      return { sub: "beside", subForm: form(besides) };
    }
  }
  return { sub: "below", subForm: form((half) => whole(half) <= room) };
}

/**
 * Where the facts of the choices' notes stand and which form of each fits.
 *
 * @param {Choice[]} list
 * @param {number} columns
 * @param {number} room
 * @param {FuelUnit} unit
 * @param {Width} last
 * @returns {Pick<KeyForm, "facts" | "leftForm" | "massForm">}
 */
function factPlace(list, columns, room, unit, last) {
  const all = list.map((choice) => factsOf(choice, unit, list));
  if (all.every((facts) => facts === null)) {
    return { facts: "none", leftForm: 0, massForm: 0 };
  }
  const lefts = all.map((facts) => facts?.left ?? []);
  /** @type {(words: Words, i: number) => boolean} */
  const besides = (words, i) =>
    widthOf(words, SMALL) + last(list[i]) + 8 <= room;
  const beside =
    columns < 3 &&
    lefts.every((forms, i) => besides(forms[forms.length - 1] ?? "", i));
  return {
    facts: beside ? "beside" : "below",
    leftForm: commonForm(
      lefts,
      beside ? besides : (words) => widthOf(words, SMALL) <= room,
    ),
    massForm: commonForm(
      all.map((facts) => facts?.mass ?? []),
      (words) => widthOf(words, SMALL) <= room,
    ),
  };
}

/**
 * What a key shows, from its left and top edge.
 *
 * @param {KeyForm} form
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {number} left
 * @param {number} top
 */
export function keyElements(form, scene, choice, unit, left, top) {
  const main = isTooHigh(scene, choice) ? "fd-main fd-off" : "fd-main";
  const x = left + form.pad;
  const right = left + form.width - form.pad;
  const room = right - x;
  let y = top + 17;
  /** @type {(words: Words, size: number, of: string) => SVGElement} */
  const start = (words, size, of) =>
    text(x, y, words, { class: of, "font-size": size });
  /** @type {(words: Words, size: number, of: string) => SVGElement} */
  const end = (words, size, of) =>
    text(right, y, words, {
      class: of,
      "text-anchor": "end",
      "font-size": size,
    });

  const sub = formAt(choice.sub, form.subForm);
  const [first, second] = halves(sub);
  const opposite = { split: first, beside: sub, below: "", none: "" }[form.sub];
  const beside = opposite ? widthOf(opposite, SMALL) + 8 : 0;
  const name = cut(choice.short, room - beside, form.size, true);
  /** @type {(SVGElement | false | "")[]} */
  const elements = [start(name, form.size, main)];
  if (opposite) {
    elements.push(end(opposite, SMALL, "fd-d"));
  } else if (form.sub === "below") {
    y += KEY_LINE;
    elements.push(
      start(cut(first, room, SMALL), SMALL, "fd-d"),
      second && end(second, SMALL, "fd-d"),
    );
  }

  y += 9;
  if (isBlown(choice)) {
    // In place of its figures: like them below each other in a narrow key.
    const words = BLOWN.join(" ");
    const isWide = widthOf(words, SMALL) <= room;
    y += isWide ? BAR + 17 : BAR;
    for (const line of isWide ? [words] : BLOWN) {
      elements.push(start(line, SMALL, "fd-d"));
      y += KEY_LINE;
    }
    return elements;
  }
  // In the wind its number stands where the bar does, so that no key grows.
  elements.push(
    ...(scene.windOf === null
      ? barElements(scene, choice, x, y, room)
      : windMark(choice, x, null, y + BAR, {
          size: form.size,
          of: main,
          hasUnit: form.windUnit,
        })),
  );
  y += BAR + 17;
  const figures = form.stacked
    ? besidePlannedLines(scene, choice, unit, main)
    : [[shortClock(choice.minutes ?? 0, scene.inHours), main]];
  figures.forEach(([words, of], i) => {
    y += i > 0 ? KEY_LINE : 0;
    elements.push(start(words, form.size, of));
  });
  if (!form.stacked) {
    elements.push(end(fuelText(choice.trip ?? 0, unit), form.size, main));
  }

  if (hasCostLine(scene, form.stacked)) {
    y += KEY_LINE;
    const [cost, more] = costOf(form, scene, choice);
    elements.push(
      cost && start(cost, form.size, main),
      more && end(more, SMALL, "fd-d"),
    );
  }

  y += KEY_LINE;
  const apart = form.sub === "split" ? widthOf(second, SMALL) + 8 : 0;
  elements.push(
    ...lastLines(form, scene, choice, unit, room - apart).map((line) => {
      y += line.below ? KEY_LINE : 0;
      return (line.right ? end : start)(line.words, SMALL, line.of);
    }),
    form.sub === "split" && end(second, SMALL, "fd-d"),
  );
  return elements;
}

/**
 * The time and the fuel of a narrow key, each with its class.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {string} main
 * @returns {[Words, string][]}
 */
function besidePlannedLines(scene, choice, unit, main) {
  const { time, fuel } = besidePlanned(scene, choice, unit);
  return [time, fuel].map(({ words, isLess }) => [
    words,
    isLess ? "fd-main fd-less" : main,
  ]);
}

/**
 * What a key's choice costs, and how that compares where there is room.
 *
 * @param {KeyForm} form
 * @param {Scene} scene
 * @param {Choice} choice
 */
const costOf = ({ stacked, costUnit, costMore }, scene, choice) =>
  stacked
    ? [moreCostText(scene, choice) || costWords(scene, choice, costUnit), ""]
    : [
        costWords(scene, choice, costUnit),
        costMore ? moreCostText(scene, choice) : "",
      ];

/**
 * What a key says below its figures: how it compares, what is wrong, and
 * its facts.
 *
 * @param {KeyForm} form
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {number} room
 * @returns {{ words: Words, of: string, below?: boolean, right?: boolean }[]}
 */
function lastLines(form, scene, choice, unit, room) {
  const compared = form.stacked
    ? marked(scene, choice, unit, form.tag, room)
    : choice.plan
      ? { words: form.tag, of: "fd-tag" }
      : { words: differenceText(scene, choice, unit), of: "fd-d" };
  const facts = factsOf(choice, unit, scene.list);
  if (facts) {
    const left = formAt(facts.left, form.leftForm);
    const mass = formAt(facts.mass, form.massForm);
    const beside = form.facts === "beside";
    return [
      compared,
      { words: left, of: "fd-d", right: beside, below: !beside },
      { words: mass, of: "fd-d", below: true },
    ];
  }
  const warnings = warningsOf(choice, unit, scene.list, true);
  if (warnings.length === 0) {
    return [compared];
  }
  const words = firstFitting(warnings, room, SMALL);
  return form.warned
    ? [compared, { words, of: "fd-d", below: true }]
    : [{ words, of: "fd-d" }];
}

/**
 * What markWords has, as large a form as there is room for.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {string} tag
 * @param {number} room
 */
function marked(scene, choice, unit, tag, room) {
  const forms = markWords(scene, choice, unit, tag);
  const isBest = !choice.plan && !isTooHigh(scene, choice);
  return {
    words: firstFitting(forms, room, SMALL, isBest),
    of: choice.plan ? "fd-tag" : isBest ? "fd-less fd-best" : "fd-d",
  };
}

/**
 * The bar of a choice's fuel: the climb its own part, a mark at the plan,
 * and only outlined what the tanks don't hold.
 *
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {number} x
 * @param {number} y
 * @param {number} room
 */
function barElements(scene, choice, x, y, room) {
  const { plan, list } = scene;
  /** @type {(choice: Choice) => number} */
  const trip = ({ trip: fuel }) => Math.max(fuel ?? 0, 0.1);
  const px = room / Math.max(...[...list, plan].map(trip));
  const climb = phases(choice).find((part) => part.phase === "climb");
  const climbed = (climb?.fuel ?? 0) * px;
  const end = trip(choice) * px;
  /** @type {(from: number, to: number, of: string) => SVGElement} */
  const part = (from, to, of) => {
    const missing = of.endsWith("missing");
    const inset = missing ? 0.75 : 0;
    const width = Math.max(1, to - from - 2 * inset);
    return svg("rect", {
      class: `fd-fuel ${of}`,
      x: x + from + inset,
      y: y + inset,
      width,
      height: BAR - 2 * inset,
      rx: Math.min(2, width / 3),
    });
  };
  // The parts between their ends, but for a gap of 2 px where the cruise
  // begins, and what of them the tanks hold.
  const held =
    emptyAt(choice) === null ? Infinity : Math.max(0, choice.usable ?? 0) * px;
  const parts = [
    { from: 0, to: climbed - 1, of: "fd-climb" },
    { from: climbed > 0 ? climbed + 1 : 0, to: end, of: "fd-cruise" },
  ].filter((of) => of.of === "fd-cruise" || climbed > 0);
  const mark = Math.round(x + trip(plan) * px) + 0.5;
  return [
    ...parts.flatMap(({ from, to, of }) => [
      from < held && part(from, Math.min(to, held), of),
      to > held && part(Math.max(from, held), to, `${of} fd-missing`),
    ]),
    svg("path", { class: "fd-mark", d: `M${mark} ${y - 3}v14` }),
  ];
}
