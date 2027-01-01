/**
 * What the page makes of the NOTAMs that NOTAMbriefing.com has for a flight:
 * which there are, to what they belong, and which are to be looked at first. It
 * leaves none out, as one that is missing is worse than one too many: where it
 * can't read one, or there are more than came, it says so.
 */

/** @import { Plan } from "../planner.d.ts" */

import { zuluOfDay } from "./text.js";

/**
 * A briefing as it came, of which nothing is sure.
 *
 * @typedef {any} Briefing
 */

/**
 * A NOTAM, each text "" for none.
 *
 * @typedef {object} Notam
 * @property {string} id
 * @property {string} number e.g. "A0123/26"
 * @property {string[]} places the codes of the airfields or FIRs it is of
 * @property {string} code its Q-code, e.g. "QMRLC"
 * @property {string} text
 * @property {string} schedule when it holds within its time, as published
 * @property {number} from in ms, NaN for not known
 * @property {number} until NaN for no end, or none known
 * @property {boolean} isPermanent
 * @property {boolean} isEstimated whether until is about
 * @property {string} limits e.g. "GND to 4500 FT AMSL"
 * @property {number} lowFt where it begins, at least, 0 for not known
 * @property {boolean} isForIFR whether it is for IFR flights alone
 * @property {string} link its page, "" for none
 */

/**
 * All NOTAMs of a flight, each once.
 *
 * @typedef {object} Notams
 * @property {Notam[]} all
 * @property {boolean} isWhole whether these are all there are
 * @property {number} checked when EasyVFR knew of none newer, NaN for not told
 * @property {{ text: string, url: string }} source whom to name for them
 * @property {string} link the whole briefing's page, "" for none
 */

const SITE = "https://notambriefing.com/";

/** @param {unknown} value */
const textOf = (value) => (typeof value === "string" ? value.trim() : "");

/** @param {unknown} value */
const timeOf = (value) => Date.parse(textOf(value));

/**
 * An address on NOTAMbriefing.com, "" for any other.
 *
 * @param {unknown} value
 */
const linkOf = (value) => {
  const link = textOf(value);
  return link === SITE.slice(0, -1) || link.startsWith(SITE) ? link : "";
};

/**
 * The NOTAMs of briefings, which may have some of them in common.
 *
 * @param {Briefing[]} briefings
 * @returns {Notams}
 */
export function notamsOf(briefings) {
  const all = /** @type {Map<string, Notam>} */ (new Map());
  let isWhole = true;
  for (const { sections, receipt } of briefings) {
    const items = Array.isArray(sections)
      ? sections.flatMap((section) => section?.items ?? [])
      : [];
    const ids = new Set();
    for (const item of items) {
      const notam = notamOf(item?.record);
      if (notam) {
        ids.add(notam.id);
        all.set(notam.id, notam);
      }
    }
    isWhole &&=
      Array.isArray(sections) &&
      receipt?.complete === true &&
      receipt.counts?.notams === ids.size;
  }
  const [first] = briefings;
  const { text, url } = first?.meta?.attribution ?? {};
  return {
    all: [...all.values()],
    isWhole,
    checked: Math.min(
      ...briefings.map(({ receipt }) => timeOf(receipt?.checkedAt)),
    ),
    source: {
      text: textOf(text) || "© EasyVFR · NOTAMbriefing.com",
      url: linkOf(url) || SITE,
    },
    link: briefings.length === 1 ? linkOf(first?.links?.map) : "",
  };
}

/**
 * @param {any} record
 * @returns {Notam | null} null for one that says nothing
 */
function notamOf(record) {
  const { easyvfr, lowerLimit } = record ?? {};
  const { notam } = easyvfr ?? {};
  const id = textOf(record?._id);
  const text = textOf(notam?.itemEReadable) || textOf(notam?.itemE);
  if (!id || !text) {
    return null;
  }
  const [low, high] = [easyvfr.lowerLimitText, easyvfr.upperLimitText].map(
    textOf,
  );
  return {
    id,
    number: textOf(notam.number) || id,
    places: textOf(notam.locations)
      .split(/[\s,]+/)
      .filter(Boolean),
    code: textOf(notam.qCode),
    text,
    schedule: textOf(notam.itemD),
    from: timeOf(easyvfr.validFrom),
    until: timeOf(easyvfr.validUntil),
    isPermanent: easyvfr.permanent === true,
    isEstimated: easyvfr.estimated === true,
    limits: [low, high].filter(Boolean).join(" to "),
    lowFt: feetOf(lowerLimit),
    isForIFR:
      Array.isArray(easyvfr.topics) && easyvfr.topics.includes("ifr-only"),
    link: linkOf(easyvfr.links?.map),
  };
}

/** What each of EasyVFR's units is in feet: metres, feet and flight levels. */
const FEET = new Map([
  [0, 1 / 0.3048],
  [1, 1],
  [6, 100],
]);

/**
 * A limit in feet, 0 for one that isn't known. One above the ground is higher
 * than that.
 *
 * @param {any} limit
 */
function feetOf(limit) {
  const feet = Number(limit?.value) * (FEET.get(limit?.unit) ?? NaN);
  return Number.isFinite(feet) ? feet : 0;
}

// ---- Which to look at first

/**
 * What Q-codes are to be looked at, by their subject and what is with it: the
 * words are of the code, as the text may say that it is for a part of the day,
 * or for one of several runways.
 *
 * @type {[RegExp, string][]}
 */
const LOOK = [
  [/^QFA(LC|AU)$/, "Airfield closed"],
  [/^QFALV$/, "Closed to VFR"],
  [/^QMR(LC|AU)$/, "Runway closed"],
  [/^QFU(LC|AU)$/, "No fuel"],
  [/^QRP(?!CD|CN|XX)/, "Prohibited area"],
  [/^QRT(?!CD|CN|XX)/, "Temporary restricted area"],
  [/^QRRCA$/, "Restricted area active"],
  [/^QRDCA$/, "Danger area active"],
];

/**
 * Why to look at a NOTAM first, "" for no such reason.
 *
 * @param {Pick<Notam, "code">} notam
 */
export const lookWords = ({ code }) =>
  LOOK.find(([kind]) => kind.test(code))?.[1] ?? "";

// ---- To what they belong

/** How far above the highest altitude of a flight one is out of its way, ft. */
const CLEAR_OF = 1000;

/**
 * NOTAMs that belong together, those to look at first at the top.
 *
 * @typedef {object} Group
 * @property {string} id
 * @property {string} name
 * @property {Notam[]} notams
 * @property {string[]} looks why to look at some of them, each once
 */

/**
 * The NOTAMs of a flight by its airfields, which are there without any, too,
 * then those on the way, and last those that don't concern it.
 *
 * @param {Notam[]} all
 * @param {Pick<Plan, "fields"> & { flown: Pick<Plan["flown"], "levels"> }} plan
 * @param {boolean} isVFR whether no part of it is by IFR
 * @returns {Group[]}
 */
export function groupsOf(all, { fields, flown }, isVFR) {
  const codes = [
    ...new Set(
      fields.flatMap(({ airfield: { id, coded } }) => (coded ? [id] : [])),
    ),
  ];
  const top = Math.max(0, ...flown.levels) + CLEAR_OF;
  /** @type {Map<string, Notam[]>} */
  const groups = new Map([...codes, WAY, APART].map((id) => [id, []]));
  for (const notam of all) {
    const at = codes.filter((code) => notam.places.includes(code));
    const isApart = (isVFR && notam.isForIFR) || notam.lowFt >= top;
    for (const id of isApart ? [APART] : at.length > 0 ? at : [WAY]) {
      groups.get(id)?.push(notam);
    }
  }
  return [...groups]
    .filter(([id, notams]) => id !== APART || notams.length > 0)
    .map(([id, notams]) => ({
      id,
      name: NAMES.get(id) ?? id,
      notams: [
        ...notams.filter((one) => lookWords(one)),
        ...notams.filter((one) => !lookWords(one)),
      ],
      looks:
        id === APART
          ? []
          : [...new Set(notams.map(lookWords).filter((words) => words))],
    }));
}

const [WAY, APART] = ["way", "apart"];
const NAMES = new Map([
  [WAY, "On the way"],
  [APART, "Above you, or for IFR only"],
]);

// ---- When they hold

/**
 * When a NOTAM holds, e.g. "Until about 2 Feb, 14:00Z".
 *
 * @param {Notam} notam
 * @param {number} now
 */
export function timeWords({ from, until, isPermanent, isEstimated }, now) {
  const starts = from > now ? zuluOfDay(from, now) : "";
  if (isPermanent || Number.isNaN(until)) {
    const end = isPermanent ? "permanent" : "";
    return capital(
      [starts && `from ${starts}`, end].filter(Boolean).join(", "),
    );
  }
  if (isEstimated && until <= now) {
    return "Past its estimated end, but not withdrawn";
  }
  const end = `${isEstimated ? "about " : ""}${zuluOfDay(until, now)}`;
  return starts ? `From ${starts} to ${end}` : `Until ${end}`;
}

/** @param {string} words */
const capital = (words) => words.slice(0, 1).toUpperCase() + words.slice(1);

// ---- The time to ask for

const DAY = 24 * 60 * 60_000;
/** The longest time EasyVFR takes. */
const LONGEST = 7 * DAY;

/**
 * The whole days, in UTC, of a flight that isn't over today, as what is left
 * of today is asked for without a time: null for one of today, of the past, or
 * of a time nobody knows.
 *
 * @param {number | null} leaves
 * @param {number | null} lands
 * @param {number} now
 * @returns {{ from: number, to: number } | null}
 */
export function daysOf(leaves, lands, now) {
  const today = Math.floor(now / DAY);
  if (leaves === null || Math.floor(leaves / DAY) < today) {
    return null;
  }
  const last = Math.floor(Math.max(leaves, lands ?? leaves) / DAY);
  if (last === today) {
    return null;
  }
  const from = Math.max(now, Math.floor(leaves / DAY) * DAY);
  return { from, to: Math.min((last + 1) * DAY, from + LONGEST) };
}
