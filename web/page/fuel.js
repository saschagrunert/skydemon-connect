/**
 * The fuel's card: whether what is aboard is enough with the reserves, and
 * what it is needed for. Where nobody knows that, e.g. for a plan of
 * SimBrief's, what is used and left alone.
 */

/**
 * @import {
 *   Airfield,
 *   Choice,
 *   Diversion,
 *   Fuel,
 *   FuelUnit,
 *   Needed,
 *   Plan,
 *   Route,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Uncounted } from "./alternate.js" */
/** @import { Mark } from "./parts.js" */
/** @import { GoingOn } from "./trip.js" */

import { belowMinimum, isLittle } from "../draw/scene.js";
import { altitudeText, aboutFeet, pointText } from "../draw/words.js";
import { h } from "./dom.js";
import { fold } from "./fold.js";
import { gauge, key, mark, percent, row } from "./gauge.js";
import {
  alternateWords,
  isWithout,
  uncounted,
  uncountedWords,
} from "./alternate.js";
import { nearbyPart } from "./nearby.js";
import { classes, dot, heard, tick, withoutRefuelling } from "./parts.js";
import { isReadyMade } from "./ready.js";
import { fuelState } from "./state.js";
import {
  clock,
  distance,
  fuel as fuelText,
  fuelUnit,
  listed,
  number,
  tenth,
  unbroken,
} from "./text.js";

/**
 * What the card has to know beside the plan.
 *
 * @typedef {object} About
 * @property {FuelUnit} unit
 * @property {string} craft what to call the aircraft
 * @property {string} change what to do where it isn't enough, "" where that
 *   is said
 * @property {Child} load the way to change it, null where there is none
 * @property {Route} route
 * @property {boolean} inHours whether the flight's times are, see isInHours
 * @property {boolean} isWindy
 * @property {GoingOn | null} goingOn how it is without refuelling, where the
 *   flight is later in a trip
 */

/**
 * The card, null where nothing is known.
 *
 * @param {App} app
 * @param {Plan} plan
 * @param {About} about
 * @returns {Child}
 */
export function fuelCard(app, plan, about) {
  const { fuel, flown } = plan;
  const { needed } = flown;
  if (needed) {
    return neededCard(app, plan, needed, about);
  }
  return fuel && usedCard(app, plan, fuel, about);
}

// ---- With the reserves

/**
 * A line of what is needed, in SkyDemon's order.
 *
 * @typedef {object} NeededLine
 * @property {NonNullable<Needed["short"]>} part
 * @property {string} name
 * @property {string} detail how long, or how much of the trip
 * @property {number} fuel
 */

/** The final reserve by the rule for VFR by day, see Choice.ruleMin. */
const DAY = 30;

/** The colour of each line in the bar: what is flown, and what is kept. */
const COLOURS = {
  taxi: "taxi",
  trip: "used",
  diversion: "onto",
  holding: "rest",
  landing: "rest",
  contingency: "rest",
  final: "rest",
};

/**
 * The lines SkyDemon has, too: without a time to hold it leaves that out.
 * It shows the final reserve in any case: here one of 0 min stands only
 * where there is no other reserve.
 *
 * @param {Needed} needed
 * @param {number | null} minutes the flight's
 * @param {Airfield | null} alternate
 * @param {boolean} inHours see About
 * @returns {NeededLine[]}
 */
export function linesOf(needed, minutes, alternate, inHours) {
  const { holdingMin, finalMin, contingencyPercent, alternate: way } = needed;
  /** @type {[NeededLine["part"], string, string, boolean][]} */
  const all = [
    ["taxi", "Taxi", "", needed.taxi > 0],
    ["trip", "Trip", clock(minutes ?? 0, inHours), true],
    [
      "diversion",
      alternate?.coded ? `Diversion to ${alternate.id}` : "Diversion",
      clock(way?.minutes ?? 0, true),
      way !== null,
    ],
    ["holding", "Holding", clock(holdingMin, true), holdingMin > 0],
    ["landing", "Landing", "", needed.landing > 0],
    [
      "contingency",
      "Contingency",
      `${contingencyPercent.toLocaleString("en-US")}\u00a0%`,
      contingencyPercent > 0,
    ],
    [
      "final",
      "Final reserve",
      clock(finalMin, true),
      finalMin > 0 || !needed.reserve,
    ],
  ];
  return all
    .filter(([, , , isThere]) => isThere)
    .map(([part, name, detail]) => ({
      part,
      name,
      detail,
      fuel: needed[part],
    }));
}

/**
 * @param {App} app
 * @param {Plan} plan
 * @param {Needed} needed
 * @param {About} about
 */
function neededCard(app, plan, needed, about) {
  const { flown, fuel } = plan;
  const { unit, route, change, load, craft, inHours, goingOn } = about;
  const { alternate } = route;
  const { total, spare } = needed;
  const lines = linesOf(needed, flown.minutes, alternate, inHours);
  const usable = spare === null ? null : total + spare;
  const {
    mark: sign,
    first,
    second,
  } = enoughOf(needed, {
    unit,
    way: wayWords(alternate),
    empty: fuel?.empty ? emptyWords(plan, fuel, fuel.empty, inHours) : "",
    filling: fuel ? FILLINGS[fuel.from] : "",
    without: uncounted(flown),
  });
  const other = (/** @type {number} */ value) =>
    fuel ? fuelText(value * fuel.otherPerUnit, fuel.other) : "";
  return fold(app, "fuel", {
    tag: "section",
    of: "card oil",
    head: (open) => [
      h("div", { class: "over" }, h("h2", null, open("Fuel")), load),
      h(
        "p",
        { class: classes("verdict", sign) },
        h(
          "b",
          null,
          sign ? dot(sign) : fuelState(plan) === "ok" && tick(),
          unbroken(first),
        ),
        h("span", null, unbroken(second)),
        goingOn &&
          goingOn.spare !== null &&
          h("span", null, goingOnWords(goingOn, goingOn.spare)),
      ),
      ruleLine(flown, route),
      usable !== null && neededBar(lines, total, usable),
      (spare ?? 0) < 0 && change && h("p", { class: "fine" }, change),
    ],
    more: [
      h(
        "ul",
        { class: "rows parts" },
        partRows(plan, needed, lines, about),
        row("Minimum", [other(total), fuelText(total, unit)], "sum"),
        usable !== null &&
          row("Usable", [other(usable), fuelText(usable, unit)], "soft"),
      ),
      fuel && h("p", { class: "fine" }, tanksWords(fuel, craft)),
      nearbyPart(app, plan, about),
    ],
  });
}

/**
 * That what is left is less than the rule asks for, null where it isn't, or
 * where the aircraft's own reserves say more already.
 *
 * @param {Choice} flown
 * @param {Route} route
 */
const ruleLine = (flown, route) =>
  isLittle(flown) &&
  belowMinimum(flown) === 0 &&
  h("p", { class: "fine look rule" }, dot(), ruleWords(flown, route));

/**
 * @param {Pick<Choice, "leftMin" | "ruleMin">} flown
 * @param {Pick<Route, "rules">} route
 */
export function ruleWords({ leftMin, ruleMin }, { rules }) {
  const isNight = rules === "VFR" && ruleMin > DAY;
  const when = isNight ? "at night" : rules === "VFR" ? "by day" : "by IFR";
  return unbroken(
    `${clock(leftMin ?? 0, true)} left at landing: the rule is ${ruleMin}\u00a0min ${when}.`,
  );
}

/** What is in the tanks where the route doesn't say it: see Fuel.from. */
const FILLINGS = {
  route: "",
  usual: "its usual fuel",
  full: "full tanks",
  picked: "",
};

/**
 * The rows of the lines, and what there is to say of the way to the
 * alternate: also that there is none.
 *
 * @param {Plan} plan
 * @param {Needed} needed
 * @param {NeededLine[]} lines
 * @param {About} about
 * @returns {Child[]}
 */
function partRows(plan, { short, alternate: way }, lines, about) {
  const { unit, route } = about;
  const last = lines.findIndex(({ part }) => part === short);
  return lines.map((line, i) => [
    row(
      [key(short && i > last ? "lack" : COLOURS[line.part]), line.name],
      [line.detail, fuelText(line.fuel, unit)],
      [
        line.part === short && "partly",
        line.fuel === 0 && line.part !== "trip" && "soft",
      ]
        .filter(Boolean)
        .join(" "),
    ),
    line.part === "diversion" &&
      way &&
      line.fuel > 0 &&
      h(
        "li",
        { class: "how" },
        placeOf(route.alternate),
        unbroken(
          diversionWords(way, about, !plan.flown.uncounted.includes("climb")),
        ),
      ),
    // Where a pilot looks for the way there.
    line.part === "trip" &&
      !way &&
      h(
        "li",
        { class: "soft none" },
        h("span", null, key("onto"), "Diversion"),
        h(
          "span",
          null,
          isWithout(plan, route) ? "no alternate planned" : "not counted",
        ),
      ),
  ]);
}

/**
 * Where the alternate is, before how far that is, null where only its code or
 * its position tells it.
 *
 * @param {Airfield | null} alternate
 * @returns {Child}
 */
function placeOf(alternate) {
  const { name, near } = alternate ?? {};
  return name || near
    ? [near && "Near ", h("bdi", null, name || near), ", "]
    : null;
}

/**
 * What to call the way to the alternate within a sentence, "" without one.
 *
 * @param {Airfield | null} alternate
 */
const wayWords = (alternate) =>
  alternate && `the way to ${alternate.coded ? alternate.id : "the alternate"}`;

/**
 * Whether the fuel is enough, and for what: the mark before it, the verdict,
 * and what it covers. It is never just enough where something is known to be
 * missing: a reserve, or a part that isn't counted, nor where nobody has said
 * what is in the tanks.
 *
 * @param {Needed} needed
 * @param {object} about
 * @param {FuelUnit} about.unit
 * @param {string | null} about.way see wayWords
 * @param {string} about.empty where the tanks are, "" where they last
 * @param {string} about.filling see FILLINGS
 * @param {Uncounted[]} about.without
 * @returns {{ mark: Mark | null, first: string, second: string }}
 */
export function enoughOf(needed, { unit, way, empty, filling, without }) {
  const { total, spare, short, reserve, diversion, holding, final } = needed;
  const flown = ["the trip", diversion > 0 ? way : ""].filter((one) => !!one);
  const names = /** @type {string[]} */ (flown);
  const none =
    "SkyDemon has no holding time and no final reserve for this aircraft.";
  const missing = uncountedWords(without);
  if (spare === null) {
    return {
      mark: "open",
      first: `${fuelText(total, unit)} needed`,
      second: "Nobody knows what is in the tanks.",
    };
  }
  /** @type {(...words: string[]) => string} */
  const all = (...words) =>
    [...words, !reserve && none, capital(missing)].filter(Boolean).join(" ");
  if (short === "taxi" || short === "trip") {
    // That it doesn't get there comes before what is left out of the reserves.
    const lack = needed.taxi + needed.trip - total - spare;
    return {
      mark: "red",
      first: `${fuelText(lack, unit)} short for the trip`,
      second: all(
        empty || (short === "taxi" ? "Not enough to taxi." : ""),
        `${fuelText(-spare, unit)} below the minimum.`,
      ),
    };
  }
  if (short) {
    return {
      mark: "red",
      first: `${fuelText(-spare, unit)} below the minimum`,
      second: all(
        {
          diversion: `Covers the trip, but not ${way}.`,
          holding: `Covers ${listed(names)}, but not all of the holding.`,
          landing: `Covers ${listed(holding > 0 ? [...names, "the holding"] : names)}, but not the landing fuel.`,
          contingency: `Covers all but the contingency${final > 0 ? " and the final reserve" : ""}.`,
          final: `Covers all but ${-spare < final ? "part of " : ""}the final reserve.`,
        }[short],
      ),
    };
  }
  if (!reserve) {
    return {
      mark: "open",
      first: "No reserve is set",
      second: all(`Covers ${listed(names)}.`),
    };
  }
  const covers = `Covers ${listed([...names, "the reserves"])}`;
  if (filling || missing) {
    const names = listed(without.map((one) => one.name));
    const how = [filling && `with ${filling}`, names && `without ${names}`];
    return {
      mark: "open",
      first: `Enough ${how.filter(Boolean).join(", ")}, ${fuelText(spare, unit)} above`,
      second: missing ? `${covers}, but ${missing}` : `${covers}.`,
    };
  }
  return {
    mark: null,
    first:
      spare > 0
        ? `Enough, ${fuelText(spare, unit)} above the minimum`
        : "Just enough, at the minimum",
    second: `${covers}.`,
  };
}

/** @param {string} words */
const capital = (words) => words.slice(0, 1).toUpperCase() + words.slice(1);

/**
 * Whether what the flight before leaves is enough, too.
 *
 * @param {GoingOn} goingOn
 * @param {number} spare its own
 * @returns {Child}
 */
function goingOnWords({ after, short, left, unit }, spare) {
  const by = fuelText(Math.abs(spare), unit);
  const words =
    short === "taxi" || short === "trip"
      ? `${fuelText(-(left ?? 0), unit)} short for the trip.`
      : `${by} ${spare < 0 ? "below" : "above"} the minimum.`;
  return withoutRefuelling(
    after,
    spare === 0 ? "at the minimum." : words,
    spare < 0 ? "red" : null,
  );
}

/**
 * How the way to the alternate is counted, and why it isn't as in SkyDemon.
 *
 * @param {Diversion} way
 * @param {About} about
 * @param {boolean} climbs whether that is counted
 */
function diversionWords(way, { isWindy }, climbs) {
  const { nm, levelFt, flightLevel, top } = way;
  const level = altitudeText(levelFt, flightLevel ? "FL" : "ft");
  return [
    distance(nm),
    top < levelFt ? `, up to ${aboutFeet(top)}` : ` at ${level}`,
    isWindy && !way.wind && ", in still air",
    climbs && ", with its climb, which SkyDemon leaves out",
  ]
    .filter(Boolean)
    .join("");
}

/**
 * What is needed, part by part, on the usable fuel: the mark is where the
 * minimum ends, or, where that is more, the usable fuel.
 *
 * @param {NeededLine[]} lines
 * @param {number} total
 * @param {number} usable
 */
function neededBar(lines, total, usable) {
  const isShort = usable < total;
  const whole = Math.max(total, usable);
  const [at, name] = isShort ? [usable, "usable "] : [total, "minimum "];
  let ahead = 0;
  const parts = lines.map(({ part, fuel }) => {
    const size = Math.min(fuel, usable - ahead);
    ahead += fuel;
    return { class: COLOURS[part], size };
  });
  return gauge({
    label: isShort
      ? `Usable ${tenth(usable)} of ${tenth(total)} needed`
      : `Minimum ${tenth(total)} of ${tenth(usable)} usable`,
    class: "w",
    whole,
    parts,
    marks: [
      isShort &&
        h("i", {
          class: "lack",
          style: {
            left: percent(usable, whole),
            width: percent(total - usable, whole),
          },
        }),
      mark(at, whole, at < whole / 2 ? "max early" : "max", name, tenth(at)),
      !isShort &&
        usable > total &&
        h(
          "i",
          {
            class: "spare",
            style: {
              left: percent(total, whole),
              width: percent(usable - total, whole),
            },
          },
          // Where it has room beside the minimum's, see fitParts.
          h("em", null, `${tenth(usable - total)} to spare`),
        ),
    ],
  });
}

/**
 * Has how long a part takes stand below its name where a line has no room for
 * both and the fuel, and its bar without the words that would touch others.
 *
 * @param {HTMLElement} side what the card is in
 */
export function fitParts(side) {
  const words = side.querySelector(".gauge .spare em");
  const gauge = words?.closest(".gauge");
  gauge?.classList.remove("crowded");
  const least = gauge?.querySelector(".max em")?.getBoundingClientRect();
  if (words && least) {
    const isClose = words.getBoundingClientRect().left < least.right + 12;
    gauge?.classList.toggle("crowded", isClose);
  }
  const list = side.querySelector(".rows.parts");
  list?.classList.remove("long");
  list?.classList.toggle("long", list.scrollWidth > list.clientWidth);
}

/**
 * How far above or below the minimum the fuel is, in the few words below
 * what is left at the landing, fewer where that has a narrow column: its
 * unit stands right above it. Where nobody knows, what isn't in that at all,
 * or null.
 *
 * @param {App} app
 * @param {Plan} plan
 * @param {FuelUnit} unit
 * @returns {Child}
 */
export function minimumLine({ room }, { flown, fuel, changed }, unit) {
  const { needed, left } = flown;
  const [without] = uncounted(flown);
  /** @type {(...words: Child[]) => Child} */
  const line = (...words) => h("span", { class: "s" }, words);
  if (!needed) {
    return left !== null && without && line(`without ${without.brief}`);
  }
  const { total, spare, reserve } = needed;
  if (spare === null) {
    return line(`minimum ${fuelText(total, unit)}`);
  }
  if (spare >= 0 && !reserve) {
    return line(dot("open"), "no reserve set");
  }
  if (spare >= 0 && without) {
    return line(`without ${without.brief}`);
  }
  // Of another aircraft the line of its name says it, and the card.
  const filling = fuel ? FILLINGS[fuel.from] : "";
  if (spare >= 0 && filling && !changed.includes("aircraft")) {
    return line(fuel?.from === "full" ? "with full tanks" : "with usual fuel");
  }
  if (spare === 0) {
    return h("span", { class: "s", "aria-live": "off" }, "at the minimum");
  }
  const way = spare < 0 ? "below" : "above";
  const by = Math.abs(spare);
  // From 100 on there is no room for its tenth, which the card has.
  const figure = (by >= 100 ? number : tenth)(by);
  // A wide column has room for the unit, which stands above it, in one letter.
  const tail =
    room.big && fuelUnit(unit).length === 1 ? `\u00a0${fuelUnit(unit)}` : "";
  const shown = `${figure}${tail} ${way} ${room.big ? "minimum" : "min."}`;
  const said = `${fuelText(by, unit)} ${way} minimum`;
  return h(
    "span",
    { class: "s", "aria-live": spare < 0 ? null : "off" },
    // Below fuel that doesn't last, which has it, it says no more than how much.
    spare < 0 && (left ?? 0) >= 0 && dot("red"),
    room.big && fuelState({ flown, fuel }) === "ok" && tick(),
    shown === said ? said : heard(shown, said),
  );
}

// ---- What is used and left alone

/**
 * @param {App} app
 * @param {Plan} plan
 * @param {Fuel} fuel
 * @param {About} about
 */
function usedCard(app, plan, fuel, about) {
  const { craft, change, load, route, inHours } = about;
  const missing = capital(uncountedWords(uncounted(plan.flown)));
  return fold(app, "fuel", {
    tag: "section",
    of: "card oil",
    head: (open) => [
      h("div", { class: "over" }, h("h2", null, open("Fuel")), load),
      bar(fuel),
      fuel.empty &&
        h(
          "p",
          { class: "fine look" },
          dot("red"),
          emptyWords(plan, fuel, fuel.empty, inHours),
        ),
      fuel.left < 0 && change && h("p", { class: "fine" }, change),
      ruleLine(plan.flown, route),
      missing && h("p", { class: "fine look" }, dot("open"), missing),
      alternateWords(plan, route, fuel.unit),
    ],
    more: [
      h("ul", { class: "rows three" }, rows(fuel)),
      h("p", { class: "fine" }, tanksWords(fuel, craft)),
      nearbyPart(app, plan, about),
    ],
  });
}

/** @param {Fuel} fuel */
function bar(fuel) {
  const { unit, usable, taxi, trip, left } = fuel;
  if (left < 0) {
    return gauge({
      label: `${fuelText(-left, unit)} short`,
      class: "bare",
      whole: taxi + trip,
      parts: [
        { class: "used", size: usable - taxi },
        { class: "lack", size: -left },
        { class: "taxi", size: Math.min(usable, taxi) },
      ],
    });
  }
  const marks = hours(fuel);
  return gauge({
    label: `${tenth(left)} of ${fuelText(usable, unit)} left at landing`,
    class: marks.length > 0 ? "" : "bare",
    whole: usable,
    parts: [
      { class: "rest", size: left },
      { class: "used", size: trip },
      { class: "taxi", size: taxi },
    ],
    marks,
  });
}

/** How far apart two marks are at least, of the bar's width. */
const APART = 0.13;

/**
 * Marks of whole hours in cruise on what is left, not more than have room.
 *
 * @param {Fuel} fuel
 */
function hours({ usable, left, burn }) {
  const step = [1, 2, 3, 4, 6, 12].find(
    (every) => (every * burn) / usable >= APART,
  );
  const marks = [];
  if (step) {
    for (let hour = step; hour * burn < left; hour += step) {
      marks.push(mark(hour * burn, usable, null, `${hour} h`));
    }
  }
  return marks;
}

/** @param {Fuel} fuel */
function rows(fuel) {
  const { unit, usable, taxi, trip, left, other } = fuel;
  const inTenths = (/** @type {number} */ value) => Math.round(value * 10) / 10;
  const inOther = (/** @type {number} */ value) =>
    inTenths(value * fuel.otherPerUnit);
  // They add up as the figures beside them do: what is in the tanks stays
  // the same with every pick, so the trip is what the others make.
  const [start, taxied, rest] = [usable, taxi, left].map(inOther);
  const used = inTenths(start - taxied - rest);
  const beside = (/** @type {number} */ value) => fuelText(value, other);
  /** @type {(name: string, words: string, figures: number[]) => Child} */
  const less = (name, words, [value, others]) =>
    row(
      [key(name), words],
      ["−" + fuelText(value, unit), "−" + beside(others)],
    );
  return [
    row("At start", [fuelText(usable, unit), beside(start)]),
    taxi > 0 && less("taxi", "Taxi", [taxi, taxied]),
    less("used", "Trip", [trip, used]),
    left < 0
      ? row(
          [key("lack"), "Short"],
          [fuelText(-left, unit), beside(-rest)],
          "sum",
        )
      : row(
          [key("rest"), "At landing"],
          [fuelText(left, unit), beside(rest)],
          "sum",
        ),
  ];
}

/**
 * Where the tanks are empty.
 *
 * @param {Plan} plan
 * @param {Fuel} fuel
 * @param {NonNullable<Fuel["empty"]>} empty
 * @param {boolean} inHours
 */
const emptyWords = ({ points }, { usable, taxi }, { min, toGo }, inHours) =>
  usable <= taxi
    ? "Empty at the takeoff."
    : `Empty after ${clock(min, inHours)}, ${distance(toGo)} before ` +
      `${pointText(points[points.length - 1])}.`;

/**
 * What is in the tanks, and what of it nobody can use.
 *
 * @param {Fuel} fuel
 * @param {string} craft
 * @returns {Child}
 */
function tanksWords({ unit, tanks, unusable, from }, craft) {
  const whose = {
    route: "",
    usual: isReadyMade(craft)
      ? "Counted with full tanks. "
      : craft && `${craft}'s usual fuel in SkyDemon. `,
    full: "Counted with full tanks. ",
    picked: "Changed here. ",
  }[from];
  return [
    whose,
    `${fuelText(tanks, unit)} in the tanks`,
    unusable > 0 && tanks > 0
      ? `, ${tanks > unusable ? fuelText(unusable, unit) : "all"} of it unusable.`
      : ".",
  ];
}
