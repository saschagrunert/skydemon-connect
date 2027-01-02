/**
 * What is known of an airfield but its runways: whether it is open then, the
 * fuel, permission, the side of the circuit, parachutes, winches and lights, as
 * small marks, which open a sheet with all of it, and its page of the AIP. The
 * Go part works it out, see FieldFacts.
 */

/** @import { FieldFacts, FieldHours, Plan, PlanField } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { alternateName } from "./alternate.js";
import { h, s } from "./dom.js";
import { percent } from "./gauge.js";
import { leave, shownOf } from "./lengthform.js";
import { away, classes, dot, heard, nb } from "./parts.js";
import { listed } from "./text.js";

/** The signs, each drawn in 16 by 16. */
const SIGNS = {
  clock: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 5v3.2l2.3 1.4",
  fuel: "M3 13.5v-11h6v11M1.8 13.5h8.4M5 5.5h2M9 7.5h1.3a1 1 0 0 1 1 1v2.3a1.1 1.1 0 0 0 2.2 0V5.5l-2-2",
  parachute: "M2.5 7a5.5 4.8 0 0 1 11 0ZM2.5 7 8 13.8 13.5 7M6 7l2 6.8L10 7",
  winch: "M1.5 13.5h4M3.5 13.5 11.5 5M8 2.8l6.5 4.4M12.9 3.8l-2.6 3.8",
  right: "M4 14V3h7v8M8.5 8.5 11 11l2.5-2.5",
};

/** @param {keyof typeof SIGNS} name */
const sign = (name) =>
  s(
    "svg",
    {
      class: "sign",
      width: 16,
      height: 16,
      viewBox: "0 0 16 16",
      "aria-hidden": "true",
    },
    s("path", { d: SIGNS[name] }),
  );

/** What an aircraft asks for, by what it burns. */
const WANTED = /** @type {Record<string, string>} */ ({
  avgas: "Avgas",
  mogas: "Mogas",
  jet: "Jet A-1",
  diesel: "Jet A-1",
});

/**
 * A mark: what is seen of it, and what it says. Without words the sign stands
 * alone.
 *
 * @typedef {{ sign: keyof typeof SIGNS | "amber" | "open", words: string, said: string, isLacking?: boolean }} FactMark
 */

/**
 * The marks of an airfield, what is to look at first.
 *
 * @param {FieldFacts} facts
 * @param {string} runway the one taken, "" for none
 * @returns {FactMark[]}
 */
export function marksOf(facts, runway) {
  const { hours, ppr, fuel, burns, right, skydive, winch, unlit } = facts;
  const wanted = WANTED[burns] ?? "";
  /** @type {(FactMark | false | null | "" | undefined)[]} */
  const marks = [
    unlit && {
      sign: "amber",
      words: "Lights?",
      said: "dark then, no runway lights known",
    },
    hours?.words && {
      sign: hours.look ? "amber" : hours.state === "open" ? "clock" : "open",
      words: hours.words,
      said: hours.words,
    },
    ppr && { sign: "open", words: "PPR", said: "ask before you come" },
    fuel?.for && { sign: "fuel", words: fuel.for, said: fuel.for },
    fuel &&
      !fuel.for &&
      wanted && {
        sign: "fuel",
        words: wanted,
        said: `no ${wanted}`,
        isLacking: true,
      },
    right.includes(runway) && {
      sign: "right",
      words: "",
      said: "right-hand circuit",
    },
    skydive && { sign: "parachute", words: "", said: "parachutes" },
    winch && { sign: "winch", words: "", said: "winch launches" },
  ];
  return marks
    .filter((one) => Boolean(one))
    .map((one) => /** @type {FactMark} */ (one));
}

/**
 * The marks in a button, with the angle that it leads on behind the last one.
 *
 * @param {FactMark[]} marks
 * @param {boolean} isSmall whether there is only room for the signs
 */
function marksPart(marks, isSmall) {
  const angle = h("i", { class: "on-to" });
  if (marks.length === 0) {
    return [!isSmall && "Airfield", angle];
  }
  return marks.map(({ sign: seen, words, said, isLacking }, i) =>
    h(
      "span",
      { class: classes("bit", isLacking && "without"), title: said },
      heard(
        [
          seen === "amber" || seen === "open" ? dot(seen) : sign(seen),
          !isSmall && words && h("span", null, words),
          i === marks.length - 1 && angle,
        ],
        `${said} `,
      ),
    ),
  );
}

/**
 * The marks of an airfield of the flight, and its page of the AIP, null for
 * nothing known.
 *
 * @param {App} app
 * @param {PlanField} field
 * @returns {Child}
 */
export function factsPart(app, { role, airfield, facts, sums }) {
  if (!facts) {
    return null;
  }
  return h(
    "div",
    { class: "afield" },
    h(
      "button",
      {
        type: "button",
        class: "marks",
        "data-do": "facts-" + role,
        onclick: () => openFacts(app, role),
      },
      h("span", { class: "sr" }, `${alternateName(airfield)}: `),
      marksPart(marksOf(facts, sums.ends[0]?.name ?? ""), false),
    ),
    aipLink(facts, airfield.id),
  );
}

/**
 * @param {FieldFacts} facts
 * @param {string} name the airfield's
 */
const aipLink = ({ page }, name) =>
  page !== "" &&
  Object.assign(away(page, "AIP"), { className: "aip", title: `AIP ${name}` });

/**
 * The same in an airfield's chip among the alternates nearby: the signs alone,
 * and all of the chip opens the sheet.
 *
 * @param {App} app
 * @param {{ id: string }} airfield
 * @param {FieldFacts} facts
 * @returns {Child}
 */
export const nearFacts = (app, { id }, facts) => [
  h(
    "button",
    {
      type: "button",
      class: "marks",
      "data-do": "facts-" + id,
      onclick: () => openFacts(app, id),
    },
    h("span", { class: "sr" }, `${id}: `),
    marksPart(marksOf(facts, ""), true),
  ),
  aipLink(facts, id),
];

// ---- The sheet

/**
 * @param {App} app
 * @param {string} which PlanField.role, or the code of one nearby
 */
function openFacts(app, which) {
  const now = () => {
    const shown = shownOf(app);
    return shown && factsIn(shown.plan, which);
  };
  const first = now();
  if (!first) {
    return;
  }
  app.sheet(
    `Airfield ${alternateName(first.airfield)}`,
    () => {
      const field = now();
      return field && panel(field);
    },
    () => leave(app, "facts-" + which),
    () => "",
  );
}

/**
 * @param {Plan} plan
 * @param {string} which
 */
function factsIn({ fields, nearby }, which) {
  const one =
    fields.find(({ role }) => role === which) ??
    nearby.find(({ airfield }) => airfield.id === which);
  return one?.facts ? { airfield: one.airfield, facts: one.facts } : null;
}

/** @param {{ airfield: PlanField["airfield"], facts: FieldFacts }} field */
function panel({ airfield, facts }) {
  const { hours, skydive, winch } = facts;
  const beware = [skydive && "parachutes", winch && "winch launches"].filter(
    (one) => one !== false,
  );
  /** @type {[string, Child][]} */
  const rows = [
    ["Before you come", facts.ppr && [dot("open"), "Ask, it is PPR"]],
    ["Fuel", facts.fuel && [lacksFuel(facts) && dot(), fuelWords(facts)]],
    ["Right circuit", facts.right.join(", ")],
    ["Look out for", beware.length > 0 && listed(beware)],
    ["Runway lights", lightWords(facts)],
  ];
  return h(
    "div",
    { class: "panel airfield" },
    h("h2", null, nb(alternateName(airfield)), " ", airfield.name),
    hours && hoursPart(hours),
    h(
      "dl",
      null,
      rows.map(
        ([name, what]) =>
          what && h("div", null, h("dt", null, name), h("dd", null, what)),
      ),
    ),
    facts.page && h("p", { class: "to-aip" }, away(facts.page, "Open the AIP")),
    h(
      "p",
      { class: "fine" },
      "This may be out of date: the AIP and the NOTAMs decide.",
    ),
  );
}

/** @param {FieldFacts} facts */
function lightWords({ lit, unlit }) {
  return unlit
    ? [dot("amber"), "None known, and it is dark then"]
    : lit && "There are some";
}

/**
 * The fuel there is, what the aircraft burns first, or that it isn't there.
 *
 * @param {Pick<FieldFacts, "fuel" | "burns">} facts
 */
export function fuelWords({ fuel, burns }) {
  if (!fuel) {
    return "";
  }
  const wanted = WANTED[burns];
  const all = [...new Set([fuel.for, ...fuel.all].filter(Boolean))].join(", ");
  return fuel.for || !wanted ? all : `No ${wanted}: only ${all}`;
}

/** @param {FieldFacts} facts */
const lacksFuel = ({ fuel, burns }) => fuel?.for === "" && burns in WANTED;

// ---- The hours

/** What each state is called, in the order they are told. */
const STATES = {
  open: "Open",
  ask: "PPR",
  shut: "Closed",
  unclear: "See the AIP",
};

/** How long a day is, in minutes. */
const DAY = 1440;

/** @param {number} minutes of a day */
const clock = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * When an airfield is what, e.g. ["Open", "06:00 to 18:30Z"].
 *
 * @param {FieldHours} hours
 */
export const hoursWords = ({ spans }) =>
  /** @type {(keyof typeof STATES)[]} */ (Object.keys(STATES)).flatMap(
    (state) => {
      const own = spans.filter((one) => one.state === state);
      if (own.length === 0) {
        return [];
      }
      const times = own.map(({ from, to }) =>
        from === 0 && to === DAY
          ? "all day"
          : `${clock(from)} to ${clock(to)}Z`,
      );
      return [{ state, name: STATES[state], times: times.join(", ") }];
    },
  );

/** @param {FieldHours} hours */
function hoursPart(hours) {
  const { day, spans, at, look, words, state, more } = hours;
  const date = new Date(day).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return h(
    "div",
    { class: "open-hours" },
    h(
      "p",
      { class: "lead" },
      look ? dot("amber") : state !== "" && state !== "open" && dot("open"),
      at === null ? `On ${date}` : `${words}, you are there at ${clock(at)}Z`,
    ),
    h(
      "div",
      { class: "day-bar", "aria-hidden": "true" },
      spans.map(({ from, to, state: is }) =>
        h("i", {
          class: "is-" + is,
          style: { left: percent(from, DAY), width: percent(to - from, DAY) },
        }),
      ),
      at !== null && h("u", { style: { left: percent(at, DAY) } }),
    ),
    h(
      "div",
      { class: "day-hours", "aria-hidden": "true" },
      [0, 6, 12, 18, 24].map((hour) => h("span", null, String(hour))),
    ),
    h(
      "ul",
      null,
      hoursWords(hours).map(({ state: is, name, times }) =>
        h(
          "li",
          null,
          h("i", { class: "key is-" + is }),
          h("b", null, name),
          " ",
          times,
        ),
      ),
    ),
    more && h("p", { class: "fine" }, "The AIP says more of its hours."),
  );
}
