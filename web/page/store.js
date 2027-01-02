/**
 * What the page keeps in this browser, and nowhere else:
 *
 * - the aircraft, in IndexedDB, until the pilot forgets them,
 * - the last flights, whole, with what the pilot did with them, in IndexedDB,
 *   until the pilot forgets them or later ones take their places, and in
 *   localStorage how many, for first.js,
 * - the names of points that files had, in localStorage, likewise,
 * - the pilot's own distances, runways, rates, prices and weather minima, the
 *   currency of these, and the power picked last for each aircraft, in
 *   localStorage, likewise,
 * - whether each flight gets its forecast by itself, in localStorage,
 *   likewise,
 * - which layers of the large map are switched off, in localStorage, likewise,
 * - the SimBrief user, in localStorage, only where the pilot ticked it,
 * - the sign-in for NOTAMs, in localStorage, until the pilot signs out,
 * - SkyDemon's Routes folder, as the browser names it to the page, in IndexedDB,
 *   until the pilot forgets it, and in localStorage what the page wrote there,
 * - what is open, the forecasts, the METARs and the TAFs got last, and who
 *   SimBrief was asked for last, in sessionStorage, so that a reload brings it
 *   back, and a tablet that threw the tab away while the pilot was in SimBrief.
 *   It goes with the tab.
 *
 * In a tab that opened a link's files nothing of all that but the last two
 * changes before the pilot keeps the tab, see isByLink.
 *
 * A browser may refuse all of it, e.g. in a private window, or have no
 * room. Then nothing is kept, and nothing here throws: what stores says
 * whether it did, so that the page doesn't promise more.
 *
 * Every key begins with PREFIX, as the other pages of saschagrunert.de
 * share this one's storage.
 */

/** @import { Mine, NamedPoint, ReportKind } from "../planner.d.ts" */

const PREFIX = "skydemonconnect.planner.";

/**
 * The databases, each with its one table and what that has its rows by. Three,
 * as one with another table can't be opened by an older version of the page
 * that is still open.
 */
const HANGAR = { database: "hangar", table: "aircraft", key: "name" };
const FLIGHTS = { database: "flights", table: "flights", key: "id" };
const FOLDER = { database: "folder", table: "folder", key: "id" };
const VERSION = 1;

/**
 * A file with its content, e.g. an aircraft under Kept.name, and when it was
 * saved, where that is known.
 *
 * @typedef {{ name: string, bytes: Uint8Array, saved?: number }} StoredFile
 */

// ---- The tab: what is open

/** Whether the page goes, with all it kept. */
let isLeaving = false;

/**
 * Keeps a value of the page for this tab, as JSON, under key, null for
 * none any more. It says whether it is kept.
 *
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean}
 */
export function keepInTab(key, value) {
  return (
    (value === null || (!isLeaving && isMarked())) &&
    put(tabStorage, key, value)
  );
}

/**
 * Forgets what is open, for good: a page that goes may be drawn once more
 * before it is gone, which keeps nothing then.
 */
export function leaveTab() {
  isLeaving = true;
  forgetKeys(tabStorage, "");
}

/**
 * What keepInTab kept under key, null for nothing. It is of an older
 * version of the page where that was open in this tab, so what takes it
 * checks what it has.
 *
 * @param {string} key
 * @returns {any}
 */
export function keptInTab(key) {
  return get(tabStorage, key);
}

/**
 * The files keepInTab kept under key, none for nothing.
 *
 * @param {string} key
 * @returns {string[]} OpenFile.id of each
 */
export function idsInTab(key) {
  const ids = keptInTab(key);
  return Array.isArray(ids) ? ids : [];
}

/** Under which the open files are, each with its place in the list. */
const FILE = "file.";
/** Holds room for all else of the tab, e.g. the picks, among the files. */
const ROOM = "room";
const ROOM_LETTERS = 50_000;

/**
 * Keeps the open files for this tab, instead of those before. A browser
 * gives a page some 5 MB for this. Where that is too little, those opened
 * last are kept: of the others only their names stay, for the page to say
 * so after a reload, see filesKeptInTab. It says whether all are kept.
 *
 * @param {StoredFile[]} files in the order they were opened
 */
export function keepFilesInTab(files) {
  forgetKeys(tabStorage, FILE);
  keepInTab(ROOM, " ".repeat(ROOM_LETTERS));
  files.forEach(({ name }, i) => keepInTab(FILE + i, { name }));
  let all = true;
  for (let i = files.length - 1; i >= 0; i--) {
    const { name, bytes, saved } = files[i];
    const content = toBase64(bytes);
    all = keepInTab(FILE + i, { name, content, saved }) && all;
  }
  keepInTab(ROOM, null);
  return all;
}

/**
 * The files keepFilesInTab kept, in their order, and the names of those
 * that had no room.
 */
export function filesKeptInTab() {
  /** @type {StoredFile[]} */
  const files = [];
  /** @type {string[]} */
  const lost = [];
  const places = keysOf(tabStorage, FILE).map((key) =>
    Number(key.slice(FILE.length)),
  );
  for (const i of places.sort((a, b) => a - b)) {
    const file = keptInTab(FILE + i);
    const bytes = fromBase64(file?.content);
    if (bytes) {
      const saved = typeof file.saved === "number" && { saved: file.saved };
      files.push({ name: String(file.name), bytes, ...saved });
    } else if (typeof file?.name === "string") {
      lost.push(file.name);
    }
  }
  return { files, lost };
}

/** Under which the forecasts are, each with its place among them. */
const WINDS = "winds.";

/**
 * A forecast as it came: what was asked, when the answer came, and that, and
 * the same of the airfields' own one, which not each has.
 *
 * @typedef {{
 *   url: string,
 *   got: number,
 *   answer: string,
 *   fields?: { url: string, answer: string },
 * }} StoredWinds
 */

/**
 * Keeps the forecasts for this tab, instead of those before: where there
 * isn't room for all, those got last. The pilot's files come first, so give
 * none before these are kept, and all again after.
 *
 * @param {StoredWinds[]} winds the newest last
 */
export function keepWindsInTab(winds) {
  forgetKeys(tabStorage, WINDS);
  keepInTab(ROOM, " ".repeat(ROOM_LETTERS));
  for (let i = winds.length - 1; i >= 0; i--) {
    if (!keepInTab(WINDS + i, winds[i])) {
      break;
    }
  }
  keepInTab(ROOM, null);
}

/**
 * The forecasts keepWindsInTab kept, the newest last.
 *
 * @returns {StoredWinds[]}
 */
export const windsKeptInTab = () =>
  keysOf(tabStorage, WINDS)
    .map((key) => Number(key.slice(WINDS.length)))
    .sort((a, b) => a - b)
    .map((i) => keptInTab(WINDS + i))
    .filter(
      (kept) =>
        typeof kept?.url === "string" &&
        typeof kept.got === "number" &&
        typeof kept.answer === "string",
    );

/** Under which the METARs and TAFs are. */
const REPORTS = "reports";

/**
 * A METAR or a TAF, when it came and what of it, see ReportRead, "" for none
 * there.
 *
 * @typedef {{ kind: ReportKind, station: string, got: number, kept: string }} StoredReport
 */

/**
 * Keeps the METARs and TAFs for this tab, instead of those before, where there
 * is room for them.
 *
 * @param {StoredReport[]} reports
 */
export const keepReportsInTab = (reports) =>
  keepInTab(REPORTS, reports.length > 0 ? reports : null) ||
  keepInTab(REPORTS, null);

/**
 * Those keepReportsInTab kept.
 *
 * @returns {StoredReport[]}
 */
export function reportsKeptInTab() {
  const all = keptInTab(REPORTS);
  return Array.isArray(all)
    ? all.filter(
        (one) =>
          (one?.kind === "metar" || one?.kind === "taf") &&
          typeof one.station === "string" &&
          typeof one.got === "number" &&
          typeof one.kept === "string",
      )
    : [];
}

// ---- The tab of a link

/** Under which a tab is marked as one of a link, for after a reload. */
const LINK = "link";
/** Under which it has what else the browser would keep, each by its key. */
const ASIDE = "aside.";

/** The link this tab is of, "" for none, see isByLink. */
let byLink = markNow();

/**
 * Whether files of a link were opened in this tab, and the pilot hasn't kept
 * it since. Anybody can make a link, so until then nothing that is done in the
 * tab changes what the browser keeps: put and inDatabase see to that for all
 * of the page, but for what the pilot has forgotten by a tap. What the browser
 * has is read as ever, and what it would keep of the tab goes with the tab. Nor
 * does keeping the tab write more than it may, see Allowance: until all of it is
 * kept the tab is one of a link.
 */
export const isByLink = () => byLink !== "";

/** Which link the tab is of, "" for none: another one has another name. */
export const linkNow = () => byLink;

/** What the tab is marked with, by this page or another one before it. */
function markNow() {
  const mark = read(tabStorage, LINK);
  return typeof mark === "string" ? mark : "";
}

/**
 * Whether what the tab has now would be taken for a link's after a reload,
 * where it is: else it may keep nothing.
 */
const isMarked = () =>
  !byLink || markNow() === byLink || put(tabStorage, LINK, byLink);

/**
 * Whether the tab is of another link by now than as this page was shown last,
 * or of one or none alone: the browser's Back may show one again that another
 * one took the place of.
 */
export const isOutdated = () => byLink !== markNow();

/**
 * Has the tab be one of a link from now on. The names of another link's files
 * are gone with these. It gives the way back, for where no file can be opened.
 */
export function openByLink() {
  const was = byLink;
  const names = get(tabStorage, ASIDE + NAMES);
  byLink = String(Math.random());
  isMarked();
  put(tabStorage, ASIDE + NAMES, null);
  return () => {
    keepInTab(ASIDE + NAMES, names);
    if (was) {
      byLink = was;
      isMarked();
    } else {
      leaveLink();
    }
  };
}

/**
 * What keeping the tab of a link may take of what the browser keeps: that alone
 * which the page has named to the pilot before. What would take more is refused
 * here, whatever the page thinks it takes, in the one step that reads what there
 * is: another tab may have kept something just before.
 *
 * @typedef {object} Allowance
 * @property {Set<string>} flights LastFlight.id of those that may lose a file
 * @property {Set<string>} aircraft StoredFile.name of those that may be another
 * @property {NamesTaken} names
 * @property {boolean} isExceeded whether something was refused so
 */

/**
 * Has the tab be one as any other again, by the pilot's tap alone, once what it
 * had aside is kept: the page has kept the files before. It gives the key of
 * what the browser didn't keep, "" for nothing: the tab is one of a link still
 * then.
 *
 * @param {Allowance} allowed
 */
export function keepTab(allowed) {
  for (const aside of keysOf(tabStorage, ASIDE)) {
    const key = aside.slice(ASIDE.length);
    const taken = key === NAMES ? namesTaken() : 0;
    if (taken > allowed.names) {
      allowed.isExceeded = true;
      return key;
    }
    const value = get(browserStorage, key);
    const isNone = Array.isArray(value) && value.length === 0;
    // Names that say nothing new are left as they are.
    const isKept =
      (key === NAMES && taken === 0) ||
      write(browserStorage, key, isNone ? null : value);
    if (!isKept) {
      return key;
    }
    write(tabStorage, aside, null);
  }
  leaveLink();
  return "";
}

function leaveLink() {
  byLink = "";
  put(tabStorage, LINK, null);
}

/** Under which the tab has what to open once it is of no link any more. */
const NEXT = "next";

/**
 * Drops all of the tab of a link, for the page to begin anew without it: what
 * the browser keeps is as it was.
 *
 * @param {string} next LastFlight.id of the flight to open then
 */
export function dropTab(next) {
  leaveTab();
  write(tabStorage, NEXT, next);
}

/** Which one is to be opened, "" for none: it says so but once. */
export function takeNext() {
  const next = read(tabStorage, NEXT);
  write(tabStorage, NEXT, null);
  return typeof next === "string" ? next : "";
}

/** Whether the tab has something the browser would keep but for a link. */
export const hasAside = () => keysOf(tabStorage, ASIDE).length > 0;

/** How far apart one point may be in two files, degrees: some 100 m. */
const CRUMBS = 0.001;

/**
 * What keeping the tab does to the names of points that the browser has: 0 for
 * nothing, 1 where it adds some, 2 where some of them go for that. One that only
 * moves by the last digits of its position is the same, but not one that is of
 * something else: it may count before others then.
 *
 * @typedef {0 | 1 | 2} NamesTaken
 * @returns {NamesTaken}
 */
export function namesTaken() {
  const { more = [], gone = [] } = read(tabStorage, ASIDE + NAMES) ?? {};
  /** @type {NamedPoint[]} */
  const before = more.length + gone.length > 0 ? readNames() : [];
  const lost = before.filter((one) => gone.includes(JSON.stringify(one)));
  const isIn = (
    /** @type {NamedPoint} */ one,
    /** @type {NamedPoint[]} */ all,
  ) =>
    all.some(
      (other) =>
        whatOf(one) === whatOf(other) &&
        Math.abs(one.lat - other.lat) < CRUMBS &&
        Math.abs(one.lon - other.lon) < CRUMBS,
    );
  if (lost.some((one) => !isIn(one, more))) {
    return 2;
  }
  const isNew = (/** @type {NamedPoint} */ one) => !isIn(one, before);
  return more.some(isNew) ? 1 : 0;
}

/**
 * All of a name but where its point is.
 *
 * @param {NamedPoint} point
 */
const whatOf = ({ ident, name, kind, from, fix }) =>
  JSON.stringify([ident, name, kind, from, fix]);

/** Those the browser has, whatever this tab has. */
function readNames() {
  const names = read(browserStorage, NAMES);
  return Array.isArray(names) ? names : [];
}

/**
 * Keeps in the tab what the browser would keep. Of a list only what is new in
 * it and what is gone from it: another tab may change the rest until the pilot
 * keeps this one.
 *
 * @param {string} key
 * @param {unknown} value
 */
function putAside(key, value) {
  const kept = read(browserStorage, key);
  if (!Array.isArray(kept) && !Array.isArray(value)) {
    const isSame = JSON.stringify(kept) === JSON.stringify(value);
    return keepInTab(ASIDE + key, isSame ? null : { is: value });
  }
  const [before, now] = [kept, value].map((list) =>
    Array.isArray(list) ? list : [],
  );
  const [had, has] = [before, now].map(textsOf);
  const more = now.filter((one) => !had.has(JSON.stringify(one)));
  const gone = [...had].filter((text) => !has.has(text));
  const isSame = more.length + gone.length === 0;
  return keepInTab(ASIDE + key, isSame ? null : { more, gone });
}

/** @param {unknown[]} list */
const textsOf = (list) => new Set(list.map((one) => JSON.stringify(one)));

/**
 * What the browser keeps, as it is with what putAside has of it.
 *
 * @param {string} key
 */
function getAside(key) {
  const kept = read(browserStorage, key);
  const aside = read(tabStorage, ASIDE + key);
  if (Array.isArray(aside?.more) && Array.isArray(aside.gone)) {
    const gone = new Set(aside.gone);
    const all = Array.isArray(kept) ? kept : [];
    return [
      ...all.filter((one) => !gone.has(JSON.stringify(one))),
      ...aside.more,
    ];
  }
  return aside?.is === undefined ? kept : aside.is;
}

// ---- The SimBrief user, of the tab or of the browser

const USER = "simbrief-user";

/**
 * Keeps the SimBrief user: on this device where the pilot ticked that,
 * else as long as the tab is open.
 *
 * @param {string} user
 * @param {boolean} onDevice
 */
export function keepUser(user, onDevice) {
  put(tabStorage, USER, user);
  put(browserStorage, USER, onDevice ? user : null);
}

/**
 * The SimBrief user kept, "" for none, whether on this device, and whether the
 * pilot ticked that: in the tab of a link it is there only once that is kept.
 */
export function keptUser() {
  for (const storage of [browserStorage, tabStorage]) {
    const name = get(storage, USER);
    if (typeof name === "string" && name !== "") {
      const isTicked = storage === browserStorage;
      const isAside = read(tabStorage, ASIDE + USER) !== null;
      return { name, onDevice: isTicked && !isAside, isTicked };
    }
  }
  return { name: "", onDevice: false, isTicked: false };
}

/** Forgets the SimBrief user, in this tab too. It says whether it did. */
export const forgetUser = () =>
  [
    put(tabStorage, USER, null),
    put(tabStorage, ASIDE + USER, null),
    write(browserStorage, USER, null),
  ].every(Boolean);

// ---- The browser: the names of points

const NAMES = "names";

/** Whether there was room for the names last. */
let hasRoom = true;

/**
 * Keeps the names of points, as the Go part gave them, instead of those
 * before. It says whether they are kept.
 *
 * @param {NamedPoint[]} names
 */
export function keepNames(names) {
  hasRoom = put(browserStorage, NAMES, names.length > 0 ? names : null);
  return hasRoom;
}

/**
 * Whether the names of points stay in this browser: not where it refuses
 * that, nor where it had no room for them.
 */
export const keepsNames = () => hasRoom && put(browserStorage, "none", null);

/**
 * The names of points kept: of an older version of the page where that kept
 * them, so whoever takes them checks what they are.
 *
 * @returns {NamedPoint[]}
 */
export function keptNames() {
  const names = get(browserStorage, NAMES);
  return Array.isArray(names) ? names : [];
}

// ---- The browser: the pilot's own distances, runways, rates, prices, powers
// and minima

/** The parts of Mine, each a key. */
const MINE = /** @type {const} */ ([
  "distances",
  "runways",
  "rates",
  "prices",
  "powers",
  "minima",
]);
/** The most of each: those changed last. */
const MOST = 200;

/** Whether there was room for them last. */
let hasRoomForMine = true;

/**
 * Keeps the pilot's own distances, runways, rates, prices, powers and minima,
 * instead of those before. It says whether they are kept.
 *
 * @param {Mine} mine those changed last at the end
 */
export function keepMine(mine) {
  hasRoomForMine = MINE.map((key) =>
    put(
      browserStorage,
      key,
      mine[key].length > 0 ? mine[key].slice(-MOST) : null,
    ),
  ).every(Boolean);
  return hasRoomForMine;
}

/** About as much as one more takes. */
const ONE_MORE = " ".repeat(200);

/**
 * Whether they stay in this browser, as keepsNames. It is asked before the
 * pilot types one in, so it tries whether there is room for that.
 */
export const keepsMine = () =>
  hasRoomForMine &&
  put(browserStorage, "none", ONE_MORE) &&
  put(browserStorage, "none", null);

/**
 * Those kept, maybe of another version of the page: the Go part leaves out
 * what is none.
 *
 * @returns {Mine}
 */
export function keptMine() {
  const [distances, runways, rates, prices, powers, minima] = MINE.map(
    (key) => {
      const all = get(browserStorage, key);
      return Array.isArray(all)
        ? all.filter((one) => typeof one === "object" && one !== null)
        : [];
    },
  );
  return { distances, runways, rates, prices, powers, minima };
}

const CURRENCY = "currency";

/**
 * Keeps the pilot's currency, "" for none. It says whether it is kept.
 *
 * @param {string} currency
 */
export const keepCurrency = (currency) =>
  put(browserStorage, CURRENCY, currency);

/** The currency kept, which nobody checked, null where none was picked. */
export const keptCurrency = () => get(browserStorage, CURRENCY);

/** Whether the browser was asked since the page is open. */
let isAsked = false;

/**
 * Asks the browser not to clear what the page keeps when it needs room, in a tap
 * of the pilot's that has it keep what SkyDemon lacks, and once: Firefox asks the
 * pilot then. Most decide by themselves, and Safari doesn't say that it clears
 * nothing after a week, so nobody is promised anything.
 */
export function askToStay() {
  if (isAsked) {
    return;
  }
  isAsked = true;
  void quietly(
    async () => navigator.storage.persist(),
    false,
    () => true,
  );
}

// ---- The browser: whether each flight gets its forecast by itself

const ALWAYS = "forecast";

/**
 * Keeps whether it does. It says whether that is kept: where a no isn't, the
 * yes before it is gone at least. A page that goes, see leaveTab, keeps none.
 *
 * @param {boolean | null} isOn null to forget it
 */
export const keepAlways = (isOn) =>
  (!isLeaving && put(browserStorage, ALWAYS, isOn)) ||
  (put(browserStorage, ALWAYS, null) && false);

/** That, null for never said. */
export function keptAlways() {
  const isOn = get(browserStorage, ALWAYS);
  return typeof isOn === "boolean" ? isOn : null;
}

// ---- The browser: which layers the large map is without

const LAYERS = "layers";

/**
 * Keeps those switched off, [] for none. It says whether they are kept.
 *
 * @param {string[]} off
 */
export const keepLayersOff = (off) =>
  put(browserStorage, LAYERS, off.length > 0 ? off : null);

/** Those kept. */
export function keptLayersOff() {
  const off = get(browserStorage, LAYERS);
  return Array.isArray(off) ? off : [];
}

// ---- The browser: what earlier pages kept

/** Forgets what they did and no page reads: that the maps' chart was off. */
export const forgetUnread = () => put(browserStorage, "chart", null);

// ---- The browser: the sign-in for NOTAMs

const SIGNED_IN = "notams";

/**
 * What EasyVFR gave for the sign-in of a pilot, see easyvfr.js: access is asked
 * with until a time, in ms, and renew once for the next ones.
 *
 * @typedef {{ access: string, until: number, renew: string }} SignIn
 */

/**
 * Keeps it, null for none any more, also in the tab of a link, as the pilot
 * signed in there by a tap: a renewed one takes the place of the one before for
 * all tabs, which is worth nothing then. It says whether it is kept.
 *
 * @param {SignIn | null} signIn
 */
export const keepSignIn = (signIn) =>
  !(isLeaving && signIn) && write(browserStorage, SIGNED_IN, signIn);

/**
 * The one kept, null for none.
 *
 * @returns {SignIn | null}
 */
export function keptSignIn() {
  const { access, until, renew } = read(browserStorage, SIGNED_IN) ?? {};
  return typeof access === "string" &&
    typeof until === "number" &&
    typeof renew === "string"
    ? { access, until, renew }
    : null;
}

// ---- The browser: the aircraft

/**
 * Keeps an aircraft under its name, Kept.name, instead of the one of that
 * name before. It says whether it is kept.
 *
 * @param {StoredFile} aircraft
 * @param {Asked} [asked]
 * @returns {Promise<boolean>}
 */
export function storeAircraft({ name, bytes }, asked = false) {
  return quietly(
    () =>
      inDatabase(HANGAR, asked ? "asked" : "readwrite", (table) => {
        // The bytes alone: a view would bring all of its buffer along.
        const row = { name, content: bytes.slice().buffer };
        if (typeof asked === "boolean") {
          return table.put(row);
        }
        const there = table.get(name);
        there.addEventListener("success", () => {
          const { content } = there.result ?? {};
          const isOther = content && !isSame(new Uint8Array(content), bytes);
          if (isOther && !asked.aircraft.has(name)) {
            asked.isExceeded = true;
            table.transaction.abort();
          } else {
            table.put(row);
          }
        });
        return there;
      }),
    false,
    () => true,
  );
}

/**
 * By what the tab of a link may write all the same: true for what the pilot has
 * forgotten by a tap, or takes back, an Allowance for what they keep of it.
 *
 * @typedef {boolean | Allowance} Asked
 */

/** @type {(a: Uint8Array, b: Uint8Array) => boolean} */
export const isSame = (a, b) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The aircraft kept, by name: none where the browser refuses. */
export const storedAircraft = async () => (await aircraftKept()) ?? [];

/**
 * The same, but null where the browser refuses, as Safari does at times.
 *
 * @returns {Promise<StoredFile[] | null>}
 */
export function aircraftKept() {
  return quietly(
    () => inDatabase(HANGAR, "readonly", (table) => table.getAll()),
    /** @type {StoredFile[] | null} */ (null),
    (rows) =>
      rows.map((/** @type {{ name: string, content: ArrayBuffer }} */ row) => ({
        name: row.name,
        bytes: new Uint8Array(row.content),
      })),
  );
}

/**
 * Removes a kept aircraft by its name, which the pilot has asked for. It says
 * whether it is gone, as it is where the browser never kept it.
 *
 * @param {string} name
 * @returns {Promise<boolean>}
 */
export async function removeAircraft(name) {
  const isDone = await quietly(
    () => inDatabase(HANGAR, "asked", (table) => table.delete(name)),
    false,
    () => true,
  );
  return isDone || !(await storedAircraft()).some((row) => row.name === name);
}

// ---- The browser: the last flights

const COUNT = "flights";

/** Whether all is being forgotten, or was: then nothing is kept any more. */
let isForgetting = false;

/**
 * Changes the flights kept, in one step, whatever another tab does with them:
 * change gets those there are and gives those there are to be, the same
 * object for one that stays as it is. It gives these, null where the browser
 * refuses or has no room.
 *
 * @template {{ id: string }} T
 * @param {(before: any[]) => T[]} change
 * @param {Asked} [asked]
 * @returns {Promise<T[] | null>}
 */
export function changeFlights(change, asked = false) {
  if (isForgetting) {
    return Promise.resolve(null);
  }
  /** @type {T[] | null} */
  let now = null;
  return quietly(
    () =>
      inDatabase(FLIGHTS, asked ? "asked" : "readwrite", (table) => {
        const all = table.getAll();
        all.addEventListener("success", () => {
          try {
            const before = all.result;
            now = change(before);
            if (typeof asked !== "boolean" && takesMore(before, now, asked)) {
              asked.isExceeded = true;
              table.transaction.abort();
              return;
            }
            const ids = now.map(({ id }) => id);
            for (const { id } of before) {
              if (!ids.includes(id)) {
                table.delete(id);
              }
            }
            for (const one of now) {
              if (!before.includes(one)) {
                table.put(one);
              }
            }
          } catch {
            // As they were, all of them.
            table.transaction.abort();
          }
        });
        return all;
      }),
    null,
    () => now,
  );
}

/**
 * Whether flights that aren't allowed to lose a file would lose one, or have
 * another content in it.
 *
 * @param {any[]} before
 * @param {any[]} now
 * @param {Allowance} allowed
 */
function takesMore(before, now, { flights }) {
  /** @type {{ id: string, bytes: Uint8Array }[]} */
  const files = now.flatMap((row) => row.files ?? []);
  const isThere = (/** @type {{ id: string, bytes: Uint8Array }} */ file) =>
    files.some(
      ({ id, bytes }) =>
        id === file.id &&
        (bytes === file.bytes || isSame(bytes ?? [], file.bytes ?? [])),
    );
  return before.some(
    (row) =>
      !now.includes(row) &&
      !flights.has(row.id) &&
      !(Array.isArray(row.files) && row.files.every(isThere)),
  );
}

/**
 * The flights kept, maybe of another version of the page, null where the
 * browser refuses.
 *
 * @returns {Promise<any[] | null>}
 */
export const flightsKept = () =>
  quietly(
    () => inDatabase(FLIGHTS, "readonly", (table) => table.getAll()),
    /** @type {any[] | null} */ (null),
    (rows) => rows,
  );

/**
 * Keeps how many there are, for the start page to be as it stays at once.
 *
 * @param {number} count
 * @param {Asked} [asked]
 */
export const countFlights = (count, asked = false) =>
  !isForgetting &&
  (asked || !byLink) &&
  write(browserStorage, COUNT, count > 0 ? count : null);

/** How many there were last. */
export function flightsCounted() {
  const count = get(browserStorage, COUNT);
  return Number.isInteger(count) ? Math.max(0, count) : 0;
}

// ---- The browser: SkyDemon's Routes folder

/** The one row of its table. */
const ROUTES = "routes";

/**
 * Keeps the folder the pilot picked, or forgets it for null, also from the tab
 * of a link: no link can pick one. Another day the browser asks the pilot before
 * the page may use it again.
 *
 * @param {FileSystemDirectoryHandle | null} handle
 */
export const storeFolder = (handle) =>
  quietly(
    () =>
      inDatabase(
        FOLDER,
        "asked",
        (table) =>
          /** @type {IDBRequest<unknown>} */ (
            handle ? table.put({ id: ROUTES, handle }) : table.delete(ROUTES)
          ),
      ),
    false,
    () => true,
  );

/**
 * The folder storeFolder kept.
 *
 * @returns {Promise<FileSystemDirectoryHandle | null>}
 */
export const keptFolder = () =>
  quietly(
    () => inDatabase(FOLDER, "readonly", (table) => table.get(ROUTES)),
    /** @type {FileSystemDirectoryHandle | null} */ (null),
    (row) => row?.handle ?? null,
  );

const WRITTEN = "written";
/** How many of them are remembered: an older one is the pilot's own then. */
const WRITTEN_MOST = 50;

/**
 * Remembers that the page wrote a file into the folder, and when that was saved
 * by that: nobody has saved it since while that stays.
 *
 * @param {string} name
 * @param {number} saved
 */
export function keepWritten(name, saved) {
  const all = Object.entries(keptWritten()).filter(([one]) => one !== name);
  put(
    browserStorage,
    WRITTEN,
    Object.fromEntries([...all, [name, saved]].slice(-WRITTEN_MOST)),
  );
}

/**
 * When each was saved that keepWritten remembers, by its name.
 *
 * @returns {Record<string, number>}
 */
export function keptWritten() {
  const kept = get(browserStorage, WRITTEN);
  return kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
}

// ---- All of it

/**
 * Forgets everything the page kept in this browser: the last flights, the
 * aircraft, the names of points, the pilot's own distances, runways, rates,
 * prices, powers and minima, whether the forecast comes by itself, the sign-in
 * for NOTAMs, SkyDemon's Routes folder, the SimBrief user and what is open. It
 * says whether all is gone.
 *
 * @returns {Promise<boolean>}
 */
export async function forgetEverything() {
  isForgetting = true;
  const storages = [tabStorage, browserStorage].map((storage) =>
    forgetKeys(storage, ""),
  );
  const isGone = [
    (await removeDatabase(HANGAR)) || (await storedAircraft()).length === 0,
    (await removeDatabase(FLIGHTS)) || !(await flightsKept())?.length,
    (await removeDatabase(FOLDER)) || (await keptFolder()) === null,
    ...storages,
  ].every(Boolean);
  isForgetting = isGone;
  return isGone;
}

/** @param {{ database: string }} its */
const removeDatabase = ({ database }) =>
  quietly(
    () => done(indexedDB.deleteDatabase(PREFIX + database)),
    false,
    () => true,
  );

// ---- The browser's side

/** The storages, as functions: a browser may refuse even to name them. */
function tabStorage() {
  return sessionStorage;
}
function browserStorage() {
  return localStorage;
}

/**
 * Puts a value into a storage, or takes it out for null, but in the tab of a
 * link not into the browser's, see isByLink. It says whether that is done.
 *
 * @param {() => Storage} storage
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean}
 */
function put(storage, key, value) {
  return byLink && storage === browserStorage
    ? putAside(key, value)
    : write(storage, key, value);
}

/**
 * The same in the tab of a link too: only for what the pilot forgets there or
 * keeps by a tap, and for how many flights there are after that.
 *
 * @param {() => Storage} storage
 * @param {string} key
 * @param {unknown} value
 */
function write(storage, key, value) {
  try {
    if (value === null) {
      storage().removeItem(PREFIX + key);
    } else {
      storage().setItem(PREFIX + key, JSON.stringify(value));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * The value put into a storage, null for none.
 *
 * @param {() => Storage} storage
 * @param {string} key
 * @returns {any}
 */
function get(storage, key) {
  return byLink && storage === browserStorage
    ? getAside(key)
    : read(storage, key);
}

/**
 * The value a storage has, null for none.
 *
 * @param {() => Storage} storage
 * @param {string} key
 * @returns {any}
 */
function read(storage, key) {
  try {
    return JSON.parse(storage().getItem(PREFIX + key) ?? "null");
  } catch {
    return null;
  }
}

/**
 * The keys in a storage that begin with start, without PREFIX.
 *
 * @param {() => Storage} storage
 * @param {string} start
 */
function keysOf(storage, start) {
  try {
    return Object.keys(storage())
      .filter((key) => key.startsWith(PREFIX + start))
      .map((key) => key.slice(PREFIX.length));
  } catch {
    return [];
  }
}

/**
 * Takes all out of a storage whose key begins with start, also in the tab of a
 * link: out of the browser's only forgetEverything does.
 *
 * @param {() => Storage} storage
 * @param {string} start
 */
function forgetKeys(storage, start) {
  return keysOf(storage, start)
    .map((key) => write(storage, key, null))
    .every(Boolean);
}

/**
 * Does something with the table of a database and gives its result once
 * that is written. The database is opened for each: Safari loses one that
 * stays open while the page is in the background, and one open in another
 * tab would hold up forgetEverything.
 *
 * @template T
 * @param {typeof HANGAR} its
 * @param {"readonly" | "readwrite" | "asked"} mode the last is to write what
 *   the pilot asked for by a tap, see Asked: that the tab of a link does too
 * @param {(table: IDBObjectStore) => IDBRequest<T>} act
 * @returns {Promise<T>}
 */
async function inDatabase({ database: name, table, key }, mode, act) {
  if (byLink && mode === "readwrite") {
    throw new Error("not kept before the pilot keeps the tab");
  }
  const opening = indexedDB.open(PREFIX + name, VERSION);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore(table, { keyPath: key });
  };
  const database = await done(opening);
  try {
    const transaction = database.transaction(
      table,
      mode === "readonly" ? mode : "readwrite",
    );
    const request = act(transaction.objectStore(table));
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      // Without room for it: the request was fine, its end isn't.
      transaction.onabort = () => reject(transaction.error);
    });
    return request.result;
  } finally {
    database.close();
  }
}

/**
 * The result of a request to IndexedDB, once it is there.
 *
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * What then makes of act's result, or otherwise where the browser refuses
 * it.
 *
 * @template T, R
 * @param {() => Promise<T>} act
 * @param {R} otherwise
 * @param {(result: T) => R} then
 * @returns {Promise<R>}
 */
async function quietly(act, otherwise, then) {
  try {
    return then(await act());
  } catch {
    return otherwise;
  }
}

/** How many bytes toBase64 takes at once: a call takes so many arguments. */
const CHUNK = 0x8000;

/**
 * Bytes as text, for a storage that takes only that, or an address.
 *
 * @param {Uint8Array} bytes
 */
export function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(text);
}

/**
 * The bytes of toBase64's text, null for anything else.
 *
 * @param {unknown} text
 */
function fromBase64(text) {
  if (typeof text !== "string") {
    return null;
  }
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
