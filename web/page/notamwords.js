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
 * @property {string[]} scopes what it is for, e.g. "aerodrome", as EasyVFR has it
 * @property {string} text
 * @property {boolean} isClosing whether the text says of an airfield that it is
 *   closed, whatever the code is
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
  const code = textOf(notam?.qCode);
  const published = textOf(notam?.itemE);
  const text = plain(textOf(notam?.itemEReadable)) || published;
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
    code,
    scopes: Array.isArray(easyvfr.scopes) ? easyvfr.scopes : [],
    text,
    isClosing: (/^QFAA/.test(code) ? CLOSED : CLOSING).test(
      `${published} ${text}`,
    ),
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

/** What is said of an airfield that is closed, as published or written out. */
const CLOSING =
  /\b(AD|ARPT|AERODROME|AIRPORT|AIRFIELD)\b:? (IS |WILL BE )?(CLSD|CLOSED|NOT AVBL|NOT AVAILABLE)\b/i;
/** The same where it is about the airfield's hours, or who may use it. */
const CLOSED = /\b(CLSD|CLOSED)\b/i;

/**
 * A text written out by EasyVFR without the forms it leaves open, as of CLSD:
 * "close(d/ing)".
 *
 * @param {string} text
 */
const plain = (text) =>
  text
    .replace(/\b(close)\(d\/ing\)/gi, "$1d")
    .replace(/\b(hour)\(s\) of service\/servicing\b/gi, "$1s of service");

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
 * What Q-codes of an airfield are to be looked at, by their subject and what is
 * with it: the words are of the code, as the text may say that it is for one of
 * several runways.
 *
 * @type {[RegExp, string][]}
 */
const AT_FIELD = [
  [/^QFA(LC|AU)$/, "Airfield closed"],
  [/^QFALV$/, "Closed to VFR"],
  [/^QFALN$/, "Closed at night"],
  [/^QMR(LC|AU)$/, "Runway closed"],
  [/^QFU(LC|AU)$/, "No fuel"],
];

/** Those of it that come after what the text says of it. @type {[RegExp, string][]} */
const IN_TEXT = [
  [/^QFAAH$/, "Opening hours"],
  [/^QFAAP$/, "Only with permission"],
];

/** Those of airspace, wherever that is. @type {[RegExp, string][]} */
const ON_WAY = [
  [/^QRP(?!CD|CN|XX)/, "Prohibited area"],
  [/^QRT(?!CD|CN|XX)/, "Temporary restricted area"],
  [/^QRRCA$/, "Restricted area active"],
  [/^QRDCA$/, "Danger area active"],
];

/**
 * @param {[RegExp, string][]} kinds
 * @param {string} code
 */
const wordsOf = (kinds, code) =>
  kinds.find(([kind]) => kind.test(code))?.[1] ?? "";

/**
 * Why to look at a NOTAM first, "" for no such reason.
 *
 * @param {Pick<Notam, "code" | "isClosing">} notam
 * @param {boolean} isOwn whether it is with an airfield of the flight
 */
export const lookWords = ({ code, isClosing }, isOwn) =>
  wordsOf(ON_WAY, code) ||
  (isOwn
    ? wordsOf(AT_FIELD, code) ||
      (isClosing ? "May be closed" : wordsOf(IN_TEXT, code))
    : "");

// ---- To what they belong

/** How far above the highest altitude of a flight one is out of its way, ft. */
const CLEAR_OF = 1000;

/**
 * A NOTAM in a group.
 *
 * @typedef {object} Item
 * @property {Notam} notam
 * @property {string} look why to look at it first, "" for no such reason
 * @property {boolean} isThen whether it may hold while the flight is there
 */

/**
 * NOTAMs that belong together, those to look at first at the top.
 *
 * @typedef {object} Group
 * @property {string} id
 * @property {string} name
 * @property {Item[]} items
 * @property {string[]} looks why to look at some of them, each once
 */

/** When a flight is somewhere, in ms. @typedef {{ from: number, to: number }} Stay */

/**
 * The NOTAMs of a flight by its airfields, which are there without any, too,
 * then those on the way, and last those that hardly concern it: of airfields it
 * only passes, and above it or for IFR.
 *
 * @param {Notam[]} all
 * @param {Pick<Plan, "fields"> & { flown: Pick<Plan["flown"], "levels"> }} plan
 * @param {boolean} isVFR whether no part of it is by IFR
 * @param {{ leaves: number | null, lands: number | null }} [times] when it does,
 *   null for not known
 * @returns {Group[]}
 */
export function groupsOf(
  all,
  { fields, flown },
  isVFR,
  { leaves, lands } = { leaves: null, lands: null },
) {
  const coded = fields.filter(({ airfield }) => airfield.coded);
  const codes = [...new Set(coded.map(({ airfield }) => airfield.id))];
  // One of an airfield of the flight without a code can't be told by it.
  const areCoded = coded.length === fields.length;
  const top = Math.max(0, ...flown.levels) + CLEAR_OF;
  /** @type {Map<string, Item[]>} */
  const groups = new Map([...codes, WAY, PASSED, APART].map((id) => [id, []]));
  const ends = { from: leaves, to: lands, alternate: null };
  /** @type {(id: string) => (number | null)[][]} */
  const staysAt = (id) =>
    id === WAY
      ? [[leaves, lands]]
      : coded
          .filter(({ airfield }) => airfield.id === id)
          .map(({ role }) => [ends[role], ends[role]]);
  for (const notam of all) {
    const at = codes.filter((code) => notam.places.includes(code));
    const isApart = (isVFR && notam.isForIFR) || notam.lowFt >= top;
    const isPassed = areCoded && isOfField(notam);
    for (const id of isApart
      ? [APART]
      : at.length > 0
        ? at
        : [isPassed ? PASSED : WAY]) {
      const look = UNLOOKED.has(id)
        ? ""
        : lookWords(notam, at.length > 0 || !areCoded);
      groups.get(id)?.push({
        ...{ notam, look },
        isThen: staysAt(id).some(
          ([from, to]) =>
            from === null || to === null || mayHold(notam, { from, to }),
        ),
      });
    }
  }
  return [...groups]
    .filter(([id, items]) => !UNLOOKED.has(id) || items.length > 0)
    .map(([id, items]) => ({
      id,
      name: NAMES.get(id) ?? id,
      items: [
        ...items.filter(({ look, isThen }) => look && isThen),
        ...items.filter(({ look, isThen }) => look && !isThen),
        ...items.filter(({ look }) => !look),
      ],
      looks: [
        ...new Set(
          items.flatMap(({ look, isThen }) => (look && isThen ? [look] : [])),
        ),
      ],
    }));
}

const [WAY, PASSED, APART] = ["way", "passed", "apart"];
const NAMES = new Map([
  [WAY, "On the way"],
  [PASSED, "Airfields you pass"],
  [APART, "Above you, or for IFR only"],
]);
/** Those without anything to look at first. */
const UNLOOKED = new Set([PASSED, APART]);

/**
 * Whether a NOTAM is of an airfield alone, not of the airspace around: by its
 * scope, or its Q-code, of what is on the ground there.
 *
 * @param {Notam} notam
 */
const isOfField = ({ code, scopes }) =>
  !/^Q[RW]/.test(code) &&
  (/^Q[FM]/.test(code) || scopes.join() === "aerodrome");

// ---- When they hold

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Item D where it is but times of each day, e.g. "2200-0345". */
const DAILY =
  /^(?:DAILY |DLY )?((?:[01]\d|2[0-4])[0-5]\d-(?:[01]\d|2[0-4])[0-5]\d(?:[ ,]+(?=\d)|$))+$/;

/**
 * Whether a NOTAM may hold while a flight is somewhere, an hour sooner or later:
 * as its time and its schedule have it, and that only where it is the same each
 * day. Else it may.
 *
 * @param {Pick<Notam, "from" | "until" | "isEstimated" | "isPermanent" | "schedule">} notam
 * @param {Stay} stay
 */
export function mayHold(notam, stay) {
  const { from, until, isEstimated, isPermanent, schedule } = notam;
  const [first, last] = [stay.from - HOUR, stay.to + HOUR];
  const isEndless = isEstimated || isPermanent;
  if (from > last || (!isEndless && until < first)) {
    return false;
  }
  if (!DAILY.test(schedule)) {
    return true;
  }
  const times = [...schedule.matchAll(/(\d\d)(\d\d)-(\d\d)(\d\d)/g)].map(
    ([, ...all]) => {
      const [h, min, toH, toMin] = all.map(Number);
      const [starts, ends] = [
        h * HOUR + min * MINUTE,
        toH * HOUR + toMin * MINUTE,
      ];
      return { starts, ends: ends > starts ? ends : ends + DAY };
    },
  );
  for (let day = Math.floor(first / DAY) * DAY - DAY; day <= last; day += DAY) {
    if (
      times.some(
        ({ starts, ends }) => day + starts <= last && day + ends >= first,
      )
    ) {
      return true;
    }
  }
  return false;
}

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
