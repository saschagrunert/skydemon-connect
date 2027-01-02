/**
 * The pilot's last flights, kept on this device: what was open together,
 * whole, with what the pilot did with it, to have it back with one tap after
 * the tab was closed. That is one route, routes compared, or a trip. The
 * start page shows them, see start.js; what is kept is in lastkept.js, their
 * words in lastwords.js.
 *
 * What is open is written with each change, as page/store.js can. A flight
 * closed stays among them. Two tabs share them: each change is made to what
 * is stored then, and one that another tab forgot isn't kept again by a pick.
 */

/** @import { Listing } from "../planner.d.ts" */
/** @import { App, FilesOpened, FlightState, LastFlight, Opening, Source } from "./types.d.ts" */
/** @import { Older } from "./files.js" */
/** @import { Allowance } from "./store.js" */

import { isInSteps, isSameCraft, planOf } from "./carry.js";
import { noticeOf } from "./files.js";
import { settleTaps } from "./frame.js";
import { keepTheirs, notForgotten } from "./keep.js";
import {
  allWritten,
  changeLast,
  keepsFlights,
  keptLast,
  keptOf,
  missLast,
  nowKeeps,
  openByNow,
  readLast,
  readOnce,
  wholeOf,
} from "./lastkept.js";
import {
  fitting,
  groupsOf,
  idOf,
  titleOf,
  without,
  withOthers,
} from "./lastwords.js";
import { tellMistake } from "./load.js";
import { nb } from "./parts.js";
import { aircraftOf, flightOf, soundPicks } from "./picks.js";
import { sourceOf } from "./session.js";
import { carryLooks } from "./sincewords.js";
import { endImport } from "./simbrief.js";
import {
  filesKeptInTab,
  idsInTab,
  isByLink,
  keepInTab,
  keepTab,
} from "./store.js";

/** How long what was handed over counts as such after the tab was closed, ms. */
const FRESH = 12 * 60 * 60_000;

/** What is open as it was written last, by LastFlight.id, null before. */
let written = /** @type {Map<string, string> | null} */ (null);
/** The files this tab knows to have been kept, by OpenFile.id, see write. */
const SEEN = "seen";
let seen = /** @type {Set<string>} */ (new Set());
/** When what is open was shown last, by LastFlight.id. */
const used = /** @type {Map<string, number>} */ (new Map());
/** The one on the plan page, "" for none. */
let shown = "";
/**
 * The files another version took the place of, until they are open again: the
 * tab knows them after a reload, which may come before that is written.
 */
const OUTDATED = "outdated";
const outdated = /** @type {Set<string>} */ (new Set());
/**
 * The files the page made itself in the tab of a link, e.g. a way back: they
 * take the place of none of the same name, as where they are made by hand.
 */
const MADE = "made";
const made = /** @type {Set<string>} */ (new Set(idsInTab(MADE)));
/** Those just forgotten, with their files, for the way back. */
const forgotten = /** @type {Map<string, LastFlight>} */ (new Map());
/** The one being opened by a tap, "" for none. */
let opening = "";
/** How many are being opened, of which only a part may be open. */
let coming = 0;
/** Whether one is being opened, by LastFlight.id. */
export const isOpeningLast = (/** @type {string} */ id) => opening === id;

/**
 * Reads those kept, also anew where another tab may have changed them: in the
 * tab of a link the aircraft too, as it says what keeping it takes.
 *
 * @param {App} app
 */
export async function recallLast(app) {
  if (!keptLast()) {
    seen = new Set(idsInTab(SEEN));
    idsInTab(OUTDATED).forEach((id) => outdated.add(id));
  }
  const isAnew = keptLast() !== null;
  if (await readLast()) {
    see();
  }
  if (isByLink() && isAnew && app.state.keeps) {
    await app.recallAircraft();
    app.drawLate();
  }
  if (app.state.page === "start") {
    app.drawLate();
  }
  keepOpen(app);
}

// ---- What is open

/**
 * What is open now, each flight or trip as it is kept, but for its files'
 * contents.
 *
 * @param {App} app
 * @returns {LastFlight[]}
 */
const openNow = (app) =>
  app.isOwn ? groupsOf(app.state.list).map((files) => openOne(app, files)) : [];

/**
 * @param {App} app
 * @param {string[]} ids OpenFile.id of each of its files
 * @returns {LastFlight}
 */
function openOne(app, ids) {
  const { list, flight: open, flights: all } = app.state;
  const id = idOf(ids);
  const before = keptOf(id);
  const files = list.files
    .filter((file) => ids.includes(file.id))
    .map((file) => ({
      id: file.id,
      name: file.name,
      saved: file.generated ?? app.contentOf(file.id)?.saved ?? null,
    }));
  // Those of a trip in the order flown.
  const order = [
    ...list.trips.flatMap(({ flights }) => flights),
    ...list.flights.map((flight) => flight.id),
  ];
  const flights = [...new Set(order)]
    .flatMap((flight) => flightOf(list, flight) ?? [])
    .filter(({ routes }) => routes.some(({ file }) => ids.includes(file)))
    .map(({ id, title, from, to, simulatorOnly, routes }) => ({
      ...{ id, title, from: from.id, to: to.id, simulatorOnly },
      routes: routes.map(
        ({
          id,
          file,
          nm,
          source,
          wayBack,
          direct,
          changed,
          pasted,
          aircraft,
        }) => ({
          ...{ id, file, nm, source, wayBack, direct, changed, pasted },
          name: aircraft.name,
          registration: aircraft.registration,
          isWhole: aircraft.from === "route",
        }),
      ),
    }));
  /** @type {LastFlight["did"]} */
  const did = {};
  /** @type {LastFlight["crafts"]} */
  const crafts = {};
  for (const flight of flights) {
    if (all[flight.id]) {
      did[flight.id] = { ...all[flight.id] };
      // Only until checkAir has looked at it, once all is open.
      delete did[flight.id].isMoved;
    }
    const picked = did[flight.id]?.picks.aircraft ?? "";
    const craft = aircraftOf(list, picked) ?? before?.crafts[picked];
    if (craft) {
      const { name, registration } = craft;
      crafts[picked] = { name, registration };
    }
  }
  const at = [open, before?.shown].find((shown) =>
    flights.some((flight) => flight.id === shown),
  );
  return {
    ...{ id, files, flights, did, crafts },
    used: used.get(id) ?? before?.used ?? 0,
    shown: at ?? flights[0]?.id ?? "",
  };
}

/** Later than any before, also where the clock was set back. */
const later = () =>
  Math.max(
    Date.now(),
    ...[...used.values(), ...(keptLast() ?? []).map((one) => one.used)].map(
      (at) => at + 1,
    ),
  );

/**
 * Keeps what is open, where that is new or the pilot did something with it:
 * to be called with each draw.
 *
 * @param {App} app
 */
export function keepOpen(app) {
  if (app.isReopening || coming > 0) {
    return;
  }
  if (!app.isOwn) {
    // What comes is opened by the pilot, not again after a reload.
    written ??= new Map();
    return;
  }
  if (!keptLast()) {
    return;
  }
  const { page, flight } = app.state;
  const now = openNow(app);
  const files = app.state.list.files.map(({ id }) => id);
  openByNow(files);
  if (files.filter((id) => outdated.delete(id)).length > 0) {
    keepInTab(OUTDATED, [...outdated]);
  }
  const use = (/** @type {LastFlight} */ one) => {
    one.used = later();
    used.set(one.id, one.used);
  };
  now.filter((one) => one.used === 0).forEach(use);
  const at = now.find(({ flights }) => flights.some(({ id }) => id === flight));
  const isOn = at && page === "plan";
  if (isOn && at.id !== shown) {
    use(at);
  }
  shown = isOn ? at.id : "";
  if (isByLink()) {
    // The store would refuse it: once the tab is kept all of it is new.
    return;
  }
  const texts = new Map(now.map((one) => [one.id, JSON.stringify(one)]));
  const before = written;
  written = texts;
  if (before) {
    // What the pilot opens is kept, whatever another tab did with it.
    const had = new Set([...before.keys()].flatMap((id) => id.split(" ")));
    files.filter((id) => !had.has(id)).forEach((id) => seen.delete(id));
  }
  if ([...texts].some(([id, text]) => before?.get(id) !== text)) {
    void write(app, now);
  }
}

/**
 * Has files the pilot opened be those kept, with what the pilot did with
 * them, whatever their names, e.g. the same SimBrief plan imported again. They
 * count as opened once more, though they were open already.
 *
 * @param {App} app
 * @param {string[]} files OpenFile.id of each
 */
export function openedAgain(app, files) {
  noteMade(files, false);
  groupsOf(app.state.list)
    .filter((ids) => ids.some((id) => files.includes(id)))
    .flatMap((ids) => keptOf(idOf(ids)) ?? [])
    .forEach((last) => takeBack(app, last));
  for (const id of written?.keys() ?? []) {
    if (files.some((file) => id.split(" ").includes(file))) {
      written?.delete(id);
    }
  }
}

/**
 * Notes whether the page itself made files that are open now.
 *
 * @param {string[]} files OpenFile.id of each
 * @param {boolean} [isMade]
 */
export function noteMade(files, isMade = true) {
  if (isByLink()) {
    files.forEach((id) => (isMade ? made.add(id) : made.delete(id)));
    keepInTab(MADE, made.size > 0 ? [...made] : null);
  }
}

/**
 * Writes what is open. One of whose files none is stored any more, though
 * this tab knows that they were, was forgotten in another, and stays so. What
 * is closed, or was kept with a file that is open otherwise now, stays by
 * itself. The content of a file that is stored stays as it is, whatever this
 * tab has of the same ID: that of a SimBrief plan is of its number alone.
 *
 * @param {App} app
 * @param {LastFlight[]} now
 * @param {Allowance} [allowed] for the tab of a link, which the pilot keeps:
 *   then all of it is written, also what another tab has forgotten
 */
async function write(app, now, allowed) {
  const whole = now.map((one) => ({
    ...one,
    files: one.files.map(({ id, name, saved }) => ({
      ...{ id, name, saved },
      // The bytes alone: a view would bring all of its buffer along.
      bytes: app.contentOf(id)?.bytes.slice(),
    })),
  }));
  /** @type {string[]} */
  let there = [];
  /** @type {LastFlight["files"]} */
  let gone = [];
  const isKept = await changeLast((before) => {
    there = filesOf(before);
    const stored = before.flatMap(({ files }) => files);
    gone = stored.filter(({ id }) => outdated.has(id));
    const mine = whole
      .filter(
        ({ files }) =>
          allowed ||
          files.some(({ id }) => there.includes(id) || !seen.has(id)),
      )
      .map((one) => ({
        ...one,
        files: one.files.map((file) => ({
          ...file,
          bytes: stored.find(({ id }) => id === file.id)?.bytes ?? file.bytes,
        })),
      }));
    return withOthers(before, mine, outdated);
  }, allowed);
  if (isKept) {
    // Those there was no room for are kept again once they are looked at.
    there.forEach((id) => seen.delete(id));
    see();
    // Those open, for after a reload.
    keepInTab(
      SEEN,
      filesOf(now).filter((id) => seen.has(id)),
    );
  }
  if (nowKeeps(isKept) || app.state.page === "start") {
    app.drawLate();
  }
  return { isKept, gone };
}

/** OpenFile.id of all files of flights. */
const filesOf = (/** @type {LastFlight[]} */ all) =>
  all.flatMap(({ files }) => files.map(({ id }) => id));

/** Notes that this tab knows those kept now. */
const see = () => filesOf(keptLast() ?? []).forEach((id) => seen.add(id));

/**
 * Notes that files took the place of others, which aren't kept any longer.
 *
 * @param {FilesOpened["replaced"]} replaced
 */
export function outdate(replaced) {
  replaced.forEach(({ was }) => outdated.add(was));
  // The one before may be back.
  replaced.forEach(({ now }) => outdated.delete(now));
  if (replaced.length > 0) {
    keepInTab(OUTDATED, [...outdated]);
  }
}

// ---- On the start page

/**
 * The flights for the start page, the one used last first: those open, also
 * where the browser keeps none, those kept, and in their places those just
 * forgotten. In the tab of a link only what the browser keeps, as it keeps it,
 * whatever of the same is open there.
 *
 * @param {App} app
 * @returns {{ last: LastFlight, isGone: boolean }[]}
 */
export function lastFlights(app) {
  const now = app.isReopening || isByLink() ? [] : openNow(app);
  const open = new Set(now.flatMap(({ files }) => files.map(({ id }) => id)));
  const kept = (keptLast() ?? []).filter(
    ({ files }) =>
      isByLink() || !files.some(({ id }) => open.has(id) || outdated.has(id)),
  );
  return [
    ...[...now, ...kept]
      .filter(({ id }) => !forgotten.has(id))
      .map((last) => ({ last, isGone: false })),
    ...[...forgotten.values()].map((last) => ({ last, isGone: true })),
  ].sort((a, b) => b.last.used - a.last.used);
}

/**
 * Forgets one, and closes it where it is open: also where another tab has its
 * files kept with others by now. Its place says so, with the way back, until
 * the pilot leaves the page.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
export async function forgetLast(app, last) {
  settleTaps();
  const files = last.files.map((file) => ({
    ...file,
    bytes: app.contentOf(file.id)?.bytes.slice(),
  }));
  const wasKept = keepsFlights() || keptOf(last.id) !== undefined;
  forgotten.set(last.id, { ...last, files });
  const close = () => {
    if (app.state.list.files.some(({ id }) => id === files[0].id)) {
      app.close(files.map(({ id }) => id));
      app.draw();
    }
  };
  if (app.isReopening) {
    app.ready().then(close, () => {});
  } else {
    close();
  }
  app.draw();
  const isDone = await changeLast((before) => {
    if (forgotten.has(last.id)) {
      const there = before.flatMap((one) => one.files);
      const whole = files.map(
        (file) => there.find(({ id }) => id === file.id) ?? file,
      );
      forgotten.set(last.id, { ...last, files: whole });
    }
    return withoutFiles(before, last);
  }, true);
  if (!isDone && wasKept) {
    forgotten.delete(last.id);
    app.tell(notForgotten("the flight"));
  }
}

/**
 * Those kept without the files of one.
 *
 * @param {LastFlight[]} all
 * @param {LastFlight} last
 */
const withoutFiles = (all, { files }) =>
  all.flatMap((one) =>
    without(one, (file) => files.some(({ id }) => id === file)),
  );

/**
 * Has one back that was just forgotten.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
export async function bringLast(app, last) {
  settleTaps();
  await allWritten();
  const whole = forgotten.get(last.id);
  if (!whole) {
    return;
  }
  // Another tab may have forgotten it before.
  const isWhole = whole.files.every(({ bytes }) => bytes);
  if (isWhole) {
    await changeLast((before) => [whole, ...withoutFiles(before, whole)], true);
    see();
  }
  forgotten.delete(last.id);
  if (isWhole) {
    app.draw();
  } else {
    app.tell(notHere(last));
  }
}

/**
 * Whether one is kept still, as far as the page knows.
 *
 * @param {LastFlight} last
 */
export const isHere = ({ id }) =>
  keptOf(id) !== undefined && !forgotten.has(id);

/** Once the pilot leaves the start page. */
export const leaveLast = () => forgotten.clear();

/**
 * Opens one with one tap, in place of what is open, which stays among them:
 * where it is open already the page just goes there.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
export async function openLast(app, last) {
  const { state } = app;
  if (opening) {
    return;
  }
  if (flightOf(state.list, last.shown)) {
    app.go("plan", { flight: last.shown });
    return;
  }
  opening = last.id;
  const busy = `Opening ${titleOf(last)}`;
  state.notice = null;
  app.wait(busy);
  app.draw();
  const files = await openAlone(app, last).catch(tellMistake);
  opening = "";
  if (state.busy === busy) {
    app.wait("");
  }
  endImport();
  if (files === null) {
    missLast(last.id);
    if (forgotten.has(last.id)) {
      app.draw();
    } else {
      app.tell(notHere(last));
    }
  } else if (files?.flight) {
    app.go("plan", files);
  } else {
    // It went wrong, which is said already, or none of them can be opened.
    state.notice = files?.notice ?? state.notice;
    app.draw();
  }
}

/**
 * Opens one alone, null where it isn't kept any more: another tab may have
 * forgotten it.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
async function openAlone(app, last) {
  await app.ready();
  if (flightOf(app.state.list, last.shown)) {
    // By a reload.
    return { flight: last.shown, notice: null };
  }
  const whole = await wholeOf(last.id);
  if (!whole) {
    return null;
  }
  const { files, flight, lost } = await openWhole(app, whole, areKept);
  const notice = noticeOf(app, files, null, flight);
  return { flight, notice: notice ?? (lost ? craftless(lost) : null) };
}

/**
 * Whether the browser keeps all flights that are open, for another one to take
 * their place: else they would be lost. It is asked once it is the turn of the
 * other's files, see Session.open.
 *
 * @param {Listing} list
 */
export const areKept = (list) =>
  groupsOf(list).every(
    (ids) => keepsFlights() && keptOf(idOf(ids)) !== undefined,
  );

/**
 * Where the aircraft it was flown in was forgotten.
 *
 * @param {string} craft
 */
const craftless = (craft) => ({
  lines: [[nb(craft), " isn't kept on this device any more."]],
  more: "The flight is counted with the route's own aircraft. Open the other one's file to pick it again.",
  ways: [],
});

/**
 * Opens one again, with what the pilot did with it.
 *
 * @param {App} app
 * @param {LastFlight} whole with its files' contents
 * @param {(list: Listing) => boolean} [isAlone] see Session.open
 */
async function openWhole(app, whole, isAlone) {
  coming++;
  try {
    const files = await app.open(sourcesOf(whole), () => {}, isAlone);
    return { files, ...takeBack(app, whole) };
  } finally {
    coming--;
  }
}

/** @param {LastFlight} last */
export const notHere = (last) => ({
  lines: [[nb(titleOf(last)), " isn't kept on this device any more."]],
  more: "Open its file again.",
  ways: [],
});

/**
 * @param {LastFlight} last with its files' contents
 * @returns {Source[]}
 */
const sourcesOf = ({ files }) =>
  files.map(({ name, saved, bytes = new Uint8Array() }) =>
    sourceOf(name, bytes, saved),
  );

/**
 * Has what the pilot did with a flight count again that is open again, as
 * far as it still means something: a forecast only where this tab has it,
 * and another version of the aircraft picked in the place of that. Not over
 * what the pilot did with it since, or with one it is a route of now.
 *
 * @param {App} app
 * @param {LastFlight} last
 * @returns {{ flight: string, lost: string }} Flight.id of the one shown last,
 *   "" for none, and the aircraft it was in where that isn't here any more
 */
function takeBack(app, { files, flights, did, crafts, shown }) {
  const { planner } = app;
  const { list, flights: done } = app.state;
  let lost = "";
  // By its routes: with others open it may be of another ID.
  const nowOf = (/** @type {string} */ id) => {
    const its = flights.find((flight) => flight.id === id)?.routes ?? [];
    const isIts = (/** @type {{ id: string }} */ route) =>
      its.some((one) => one.id === route.id);
    const now = list.flights.find(({ routes }) => routes.some(isIts));
    return { id: now?.id ?? "", isAlone: now?.routes.every(isIts) === true };
  };
  /** @type {Record<string, FlightState>} */
  const all = {};
  for (const [id, one] of Object.entries(did)) {
    const { id: flight, isAlone } = nowOf(id);
    const { picks: picked = {}, fields = {} } = done[flight] ?? {};
    const isNew = Object.keys({ ...picked, ...fields }).length === 0;
    const isAny = typeof one?.picks === "object" && one.picks !== null;
    if (!isAlone || !isNew || !isAny) {
      continue;
    }
    const picks = soundPicks(one.picks);
    const { aircraft, route } = picks;
    // As in carry.js: with another first route its steps would be moved
    // otherwise.
    if (
      planner &&
      picks.altitude &&
      route &&
      flight !== id &&
      isInSteps(planOf(planner, flight, { route }))
    ) {
      delete picks.altitude;
    }
    if (aircraft && !aircraftOf(list, aircraft)) {
      const craft = crafts[aircraft];
      const now = list.aircraft.find((it) => craft && isSameCraft(it, craft));
      delete picks.aircraft;
      Object.assign(picks, now && { aircraft: now.id });
      if (!now && craft && id === shown) {
        lost = craft.registration || craft.name;
      }
    }
    const isFresh = (/** @type {FlightState["simbrief"]} */ done) =>
      done && Date.now() - done.at < FRESH ? done : null;
    all[flight] = {
      ...one,
      ...{ looked: null, since: null },
      picks,
      // Other flights may have been picked for since.
      power: null,
      air: one.air && app.winds(one.air.winds) ? one.air : null,
      simbrief: isFresh(one.simbrief),
      skydemon: isFresh(one.skydemon),
    };
    // Not in another aircraft than the one before.
    if (!aircraft || picks.aircraft) {
      carryLooks(one, all[flight], true);
    }
  }
  app.takeFlights(all);
  // Another version of the page may call its flights otherwise.
  const its = list.flights.find(({ routes }) =>
    routes.some(({ file }) => files.some(({ id }) => id === file)),
  );
  return { flight: nowOf(shown).id || (its?.id ?? ""), lost };
}

// ---- A file saved anew

/**
 * Opens those kept that have a file of the same name as one of those the
 * pilot opens, for that to take its place as if both were open: the Go part
 * tells whether they are two versions of one. It gives them, for closeLast.
 *
 * @param {App} app
 * @param {Source[]} sources
 */
export async function openBefore(app, sources) {
  // With all open that the tab had: that isn't closed again.
  await Promise.all([readOnce, app.ready()]);
  const { files: open } = app.state.list;
  const isOpen = (/** @type {LastFlight} */ { files }) =>
    open.some((file) => files.some(({ id }) => id === file.id));
  // In the tab of a link one that is open took the place of that kept.
  const taken = isByLink()
    ? open.filter(({ id }) => !made.has(id)).map(({ name }) => name)
    : [];
  const names = sources
    .map(({ name }) => name)
    .filter((name) => name && !taken.includes(name));
  return openKept(app, (one) => !isOpen(one) && hasName(one, names));
}

/**
 * @param {LastFlight} last
 * @param {string[]} names
 */
const hasName = ({ files }, names) =>
  files.some(({ name }) => names.includes(name));

/**
 * Opens some of those kept, and gives them.
 *
 * @param {App} app
 * @param {(last: LastFlight) => boolean} isIt
 */
async function openKept(app, isIt) {
  /** @type {LastFlight[]} */
  const opened = [];
  for (const { id } of (keptLast() ?? []).filter(isIt)) {
    const whole = await wholeOf(id);
    if (whole) {
      const { flight } = await openWhole(app, whole);
      app.state.flight ||= flight;
      opened.push(whole);
    } else {
      missLast(id);
    }
  }
  return opened;
}

/**
 * Closes those of openBefore again that no file opened is another version
 * of, nor the same.
 *
 * @param {App} app
 * @param {LastFlight[]} before
 * @param {FilesOpened} files
 */
export function closeUnlike(app, before, { opened, replaced }) {
  for (const { files } of before) {
    const isLike = files.some(
      ({ id }) =>
        opened.some(({ file }) => file.id === id) ||
        replaced.some(({ was }) => was === id),
    );
    if (!isLike) {
      app.close(files.map(({ id }) => id));
    }
  }
}

// ---- The tab of a link

/**
 * Has the files of a link be open as they are where the pilot opens them by
 * hand: with what the pilot did with the version of each that the browser
 * keeps, and with those it keeps of the same content in their places. It only
 * reads them. A link's files are opened first, as only then it shows whether
 * they can be, and which they are.
 *
 * @param {App} app
 * @param {Opening} opening
 * @returns {Promise<Opening>}
 */
export async function openAsKept(app, opening) {
  await readOnce;
  const files = opening.opened.flatMap(({ file, names }) =>
    names ? [] : file,
  );
  const names = files.map(({ name }) => name).filter(Boolean);
  const isSame = (/** @type {string} */ id) =>
    files.some((file) => file.id === id);
  const isIt = (/** @type {LastFlight} */ last) =>
    last.files.some(({ id }) => isSame(id)) || hasName(last, names);
  if (!keptLast()?.some(isIt)) {
    return opening;
  }
  coming++;
  try {
    const sources = files.flatMap(({ id }) => {
      const content = app.contentOf(id);
      return content
        ? sourceOf(content.name, content.bytes, content.saved)
        : [];
    });
    app.close(files.map(({ id }) => id));
    const before = await openKept(app, isIt);
    const again = await app.open(sources);
    closeUnlike(app, before, again);
    const named = opening.opened.filter(({ names }) => names);
    return {
      ...again,
      opened: [...again.opened, ...named],
      wrong: opening.wrong,
    };
  } finally {
    coming--;
  }
}

/**
 * What keeping the tab of a link keeps of its flights, and takes of those the
 * browser keeps: the files whose newer version is kept, by the Go part's rule
 * for that, and others where there is no room for all.
 *
 * @param {App} app
 */
export function takenByTab(app) {
  const all = keptLast() ?? [];
  // The pilot keeps them now, in the order they used them: however long the tab
  // was open, they aren't the oldest.
  const at = later();
  const now = openNow(app)
    .sort((a, b) => a.used - b.used)
    .map((one, i) => ({
      ...one,
      used: at + i,
      files: one.files.map((file) => ({
        ...file,
        size: app.contentOf(file.id)?.bytes.length,
      })),
    }));
  const mine = fitting(now);
  const older = olderKept(app, filesOf(mine));
  const gone = new Set(older.map(({ id }) => id));
  const stays = new Set(filesOf(fitting(withOthers(all, mine, gone))));
  const loses = (/** @type {LastFlight} */ { files }) =>
    files.some(({ id }) => !stays.has(id));
  return {
    ...{ now, mine, older },
    /** Those of the tab there is no room for. */
    left: now.filter((one) => !mine.includes(one)),
    /** Those kept that are gone, or a file of them. */
    lost: all.filter(({ files }) =>
      files.some(({ id }) => !stays.has(id) && !gone.has(id)),
    ),
    ids: all.filter(loses).map(({ id }) => id),
  };
}

/**
 * The files kept that one open is another version of: of its name and kind,
 * between the same airfields, as the Go part has it.
 *
 * @param {App} app
 * @param {string[]} its OpenFile.id of those open that count
 */
function olderKept(app, its) {
  /** @type {(flights: LastFlight["flights"], file: string) => string[]} */
  const waysOf = (flights, file) =>
    flights.flatMap(({ from, to, routes }) =>
      routes
        .filter((route) => route.file === file)
        .map(({ source }) => `${source} ${from} ${to}`),
    );
  const now = openNow(app).flatMap(({ flights }) => flights);
  const open = app.state.list.files.map(({ id, name }) => ({
    ...{ id, name },
    ways: its.includes(id) && !made.has(id) ? waysOf(now, id) : [],
  }));
  return (keptLast() ?? []).flatMap(({ files, flights }) =>
    files.filter(
      ({ id, name }) =>
        name !== "" &&
        !open.some((file) => file.id === id) &&
        open.some(
          (file) =>
            file.name === name &&
            waysOf(flights, id).some((way) => file.ways.includes(way)),
        ),
    ),
  );
}

/**
 * Has the browser keep the tab of a link as it is, in the place of no more than
 * is allowed. It notes the versions that are gone by that, and gives what isn't
 * kept, "" for nothing: only then the tab is one of a link no more, so that
 * nothing is lost where the page goes in between.
 *
 * @param {App} app
 * @param {Allowance} allowed
 * @param {Older[]} older
 */
export async function keepOpened(app, allowed, older) {
  const { files } = app.state.list;
  if (!app.isOwn || (files.length === 0 && filesKeptInTab().files.length > 0)) {
    return "it";
  }
  const taken = takenByTab(app);
  taken.now.forEach((one) => used.set(one.id, one.used));
  outdated.clear();
  taken.older.forEach(({ id }) => outdated.add(id));
  if (taken.mine.length > 0) {
    const { isKept, gone } = await write(app, taken.mine, allowed);
    if (!isKept) {
      return "it";
    }
    for (const { name, bytes = new Uint8Array(), saved } of gone) {
      const file = { name, bytes, saved: saved ?? undefined };
      older.push({ name, isCraft: false, file });
    }
  }
  if (!(await keepTheirs(app, allowed, older))) {
    return "the aircraft";
  }
  const left = keepTab(allowed);
  if (left) {
    return left === "names" ? "the names of waypoints" : "what you entered";
  }
  // It is written: the next change of it is the pilot's.
  written = new Map(openNow(app).map((one) => [one.id, JSON.stringify(one)]));
  return "";
}

// ---- The way back

/**
 * Has one open again, for a step back to it: it says whether it is.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
export const reopenLast = (app, last) =>
  openAlone(app, last).then(
    (files) => Boolean(files?.flight),
    (error) => {
      tellMistake(error);
      return false;
    },
  );
