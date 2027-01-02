/**
 * What the page makes of the NOTAMs that NOTAMbriefing.com has for a flight:
 * which there are, to what they belong, and which are to be looked at first. It
 * leaves none out, as one that is missing is worse than one too many: where it
 * can't read one, or there are more than came, it says so.
 */

/** @import { NotamLimit, Plan, PlanField } from "../planner.d.ts" */
/** @import { Outlines } from "./notamareas.js" */

import { limitOf, outlinesOf } from "./notamareas.js";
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
 * @property {[string, string]} limits e.g. "GND" and "4500 FT AMSL", as
 *   published
 * @property {NotamLimit | null} low where it begins, null for not known
 * @property {NotamLimit | null} high where it ends
 * @property {string} format what EasyVFR draws it as, e.g. "area"
 * @property {Outlines | null} outlines where it is, as far as that is an area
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
export const textOf = (value) =>
  typeof value === "string" ? value.trim() : "";

/** @param {unknown} value */
export const timeOf = (value) => Date.parse(textOf(value));

/**
 * An address on NOTAMbriefing.com, "" for any other.
 *
 * @param {unknown} value
 */
export const linkOf = (value) => {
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
        // One of the briefings may have come without the areas.
        if (!all.get(notam.id)?.outlines) {
          all.set(notam.id, notam);
        }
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
  const { easyvfr, geometry, geometrySource } = record ?? {};
  const { notam } = easyvfr ?? {};
  const id = textOf(record?._id);
  const code = textOf(notam?.qCode);
  const published = textOf(notam?.itemE);
  const text = plain(textOf(notam?.itemEReadable)) || published;
  if (!id || !text) {
    return null;
  }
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
    limits: [textOf(easyvfr.lowerLimitText), textOf(easyvfr.upperLimitText)],
    low: limitOf(record.lowerLimit),
    high: limitOf(record.upperLimit),
    format: textOf(easyvfr.format),
    outlines: outlinesOf(geometry, geometrySource),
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
 * Whether a NOTAM doesn't concern a flight: one above it, or for IFR only.
 *
 * @param {Pick<Notam, "isForIFR" | "low">} notam
 * @param {{ flown: Pick<Plan["flown"], "levels" | "heights"> }} plan
 * @param {boolean} isVFR whether no part of the flight is by IFR
 */
export const isApart = ({ isForIFR, low }, { flown }, isVFR) =>
  (isVFR && isForIFR) ||
  (low?.ft ?? 0) >= Math.max(0, ...flown.levels, ...flown.heights) + CLEAR_OF;

/**
 * A NOTAM as it is of a flight, or of a part of it.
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

/** When one begins and ends, null for not known. */
/** @typedef {{ leaves: number | null, lands: number | null }} Times */

const UNKNOWN = { leaves: null, lands: null };

/**
 * A NOTAM as it is on the way, wherever that is.
 *
 * @param {Notam} notam
 * @param {Times} [times]
 * @param {boolean} [isOwn] as for lookWords
 * @returns {Item}
 */
export const onWay = (notam, { leaves, lands } = UNKNOWN, isOwn = false) => ({
  notam,
  look: lookWords(notam, isOwn),
  isThen: isIn(notam, leaves, lands),
});

/** @type {(notam: Notam, from: number | null, to: number | null) => boolean} */
const isIn = (notam, from, to) =>
  from === null || to === null || mayHold(notam, { from, to });

/**
 * The NOTAMs of a flight by its airfields, which are there without any, too,
 * then those on the way, and last those that hardly concern it: of airfields it
 * only passes, and above it or for IFR.
 *
 * @param {Notam[]} all
 * @param {Pick<Plan, "fields"> & { flown: Pick<Plan["flown"], "levels" | "heights"> }} plan
 * @param {boolean} isVFR whether no part of it is by IFR
 * @param {Times} [times]
 * @returns {Group[]}
 */
export function groupsOf(all, plan, isVFR, times = UNKNOWN) {
  const { fields } = plan;
  const coded = fields.filter(({ airfield }) => airfield.coded);
  const codes = [...new Set(coded.map(({ airfield }) => airfield.id))];
  // One of an airfield of the flight without a code can't be told by it.
  const areCoded = coded.length === fields.length;
  /** @type {Map<string, Item[]>} */
  const groups = new Map([...codes, WAY, PASSED, APART].map((id) => [id, []]));
  const ends = { from: times.leaves, to: times.lands, alternate: null };
  for (const notam of all) {
    const at = codes.filter((code) => notam.places.includes(code));
    if (isApart(notam, plan, isVFR)) {
      groups.get(APART)?.push({ notam, look: "", isThen: true });
    } else if (at.length > 0) {
      const look = lookWords(notam, true);
      for (const code of at) {
        const isThen = coded.some(
          ({ airfield, role }) =>
            airfield.id === code && isIn(notam, ends[role], ends[role]),
        );
        groups.get(code)?.push({ notam, look, isThen });
      }
    } else if (areCoded && isOfField(notam)) {
      groups.get(PASSED)?.push({ notam, look: "", isThen: true });
    } else {
      groups.get(WAY)?.push(onWay(notam, times, !areCoded));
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

/** The id of the group of those on the way. */
export const WAY = "way";
const [PASSED, APART] = ["passed", "apart"];
const NAMES = new Map([
  [WAY, "On the way"],
  [PASSED, "Airfields you pass"],
  [APART, "Above you, or for IFR only"],
]);
/** Those without anything to look at first. */
const UNLOOKED = new Set([PASSED, APART]);

/** How many of a group stand there without a look at their kinds. */
const FEW = 8;

/**
 * What NOTAMs on the way are about, by the subject of their Q-code, those a
 * flight by sight asks for first at the top.
 *
 * @type {[RegExp, string, string][]}
 */
const KINDS = [
  [/^QR/, "areas", "Restricted and danger areas"],
  [/^QW/, "activities", "Activities in the air"],
  [/^QO[BL]/, "obstacles", "Obstacles"],
  [/^QA/, "airspace", "Airspace and routes"],
  [/^Q[CGINS]/, "radio", "Radio, navigation, services"],
  [/^Q[FLM]/, "fields", "Airfields"],
  [/^/, "others", "Others"],
];

/**
 * A long group in parts: those to look at first, which stand, and the rest by
 * what they are about. Of a short one all stand.
 *
 * @param {Group} group
 * @returns {{ first: Item[], kinds: { id: string, name: string, items: Item[] }[] }}
 */
export function partsOf({ id, items }) {
  const rest = items.filter(({ look }) => !look);
  if (id !== WAY || rest.length <= FEW) {
    return { first: items, kinds: [] };
  }
  const kinds = KINDS.map(([, kind, name]) => ({
    id: kind,
    name,
    items: /** @type {Item[]} */ ([]),
  }));
  for (const item of rest) {
    kinds[KINDS.findIndex(([code]) => code.test(item.notam.code))].items.push(
      item,
    );
  }
  return {
    first: items.filter(({ look }) => look),
    kinds: kinds.filter((kind) => kind.items.length > 0),
  };
}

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

/**
 * Between which limits a NOTAM holds, "" where it says none.
 *
 * @param {[string, string]} limits
 */
export const limitWords = ([low, high]) =>
  low && high
    ? `${low} to ${high}`
    : low
      ? `From ${low}`
      : high && `Up to ${high}`;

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

// ---- What of them the runways' part tells

/** Why an airfield, or its runway, may not be there to take off or land on, the
 * one that says most first. */
const CLOSES = [
  "Airfield closed",
  "Closed to VFR",
  "Runway closed",
  "May be closed",
];

/** The runways a text names, e.g. "RWY 08L/26R" or "Runways 11 and 29". */
const NAMED =
  /\b(?:RWYS?|RUNWAYS?)[ :]*(\d\d[LCR]?(?:(?: *[/,&+-] *| (?:and|or|und) )(?:RWY )?\d\d[LCR]?)*)/gi;

/**
 * The runways in a text, each by one of its two names.
 *
 * @param {string} text
 */
const runwaysIn = (text) =>
  [...text.matchAll(NAMED)].flatMap(([, names]) =>
    (names.toUpperCase().match(/\d\d[LCR]?/g) ?? []).map(bothWays),
  );

/** The sides as seen from the other end. @type {Record<string, string>} */
const ACROSS = { L: "R", R: "L" };

/**
 * A runway by the lower one of its two names.
 *
 * @param {string} name e.g. "26R"
 */
function bothWays(name) {
  const number = parseInt(name, 10);
  const side = name.replace(/\d+/, "");
  return number > 18
    ? `${number - 18}${ACROSS[side] ?? side}`
    : `${number}${side}`;
}

/**
 * Whether a NOTAM closes only other runways of an airfield than the one taken
 * there: not where it names one that isn't known, as they get new numbers.
 *
 * @param {string} text
 * @param {Pick<PlanField, "sums">} field
 */
function isOfOthers(text, { sums }) {
  const [taken, ...others] = sums.ends.map(({ name }) => bothWays(name));
  const named = runwaysIn(text);
  return (
    named.length > 0 &&
    !named.includes(taken) &&
    named.every((one) => others.includes(one))
  );
}

/**
 * What closes each airfield of a flight, or the runway taken there, as it takes
 * off or lands, "" for nothing known of.
 *
 * @param {Group[]} groups see groupsOf
 * @param {Pick<PlanField, "airfield" | "sums">[]} fields
 * @param {boolean} isVFR
 */
export const closuresIn = (groups, fields, isVFR) =>
  fields.map((field) => {
    const { airfield } = field;
    const group = airfield.coded && groups.find(({ id }) => id === airfield.id);
    const all = group ? group.items : [];
    const looks = all
      .filter(
        ({ notam, look, isThen }) =>
          isThen &&
          (isVFR || look !== "Closed to VFR") &&
          !(look === "Runway closed" && isOfOthers(notam.text, field)),
      )
      .map(({ look }) => look);
    return CLOSES.find((look) => looks.includes(look)) ?? "";
  });
