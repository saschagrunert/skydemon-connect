/**
 * The pilot's files: picked, dropped, opened, closed, and what is said of
 * one that can't be read.
 */

/** @import { Flight, Opened, OpenFile, Problem, Route } from "../planner.d.ts" */
/** @import { StoredFile } from "./store.js" */
/** @import { App, Notice, Opening, Source } from "./types.d.ts" */

import { mayBeBackup, restoreFrom } from "./backup.js";
import { h } from "./dom.js";
import { settleTaps } from "./frame.js";
import { keepNewAircraft } from "./keep.js";
import { closeUnlike, openBefore, openedAgain } from "./last.js";
import { closedByPilot } from "./lastkept.js";
import { nb } from "./parts.js";
import { flightOf } from "./picks.js";
import { sourceOf } from "./session.js";
import { endImport } from "./simbrief.js";
import { isByLink } from "./store.js";
import { counted, inBrackets, number } from "./text.js";

/** @typedef {HTMLInputElement} Field one of fileInput's */

/** The page's fields to pick files with. */
const FIELDS = "input[type=file]";

/** @returns {NodeListOf<Field>} those the page has now */
export const fileFields = () => document.querySelectorAll(FIELDS);

/**
 * What a screen reader says of the page's buttons that open any of
 * SkyDemon's files, as index.html has it for those it holds.
 */
export const OPEN_FILES =
  "Open SkyDemon files: .flightplan, .aircraft, or the .gpx of a route for the names of its waypoints";

/**
 * @param {Event} event
 * @returns {Field | null} the one it is of, null for anything else
 */
const fieldOf = ({ target }) =>
  target instanceof HTMLInputElement && target.matches(FIELDS) ? target : null;

/**
 * Opens what is picked with any field of the page, also what was before the
 * scripts ran.
 *
 * A pilot may take long to pick, and the page draws itself anew meanwhile.
 * The field then goes on beside the page: Safari may drop one that is
 * nowhere in it before it answers.
 *
 * @param {App} app
 * @param {Iterable<Field>} first those of index.html, which another page may
 *   have taken the place of
 */
export function watchPicks(app, first) {
  /** The field whose picker may be open. */
  let asked = /** @type {Field | null} */ (null);
  const aside = h("div", { class: "sr", "aria-hidden": "true" });
  const redrawn = new MutationObserver(() => {
    if (asked && !asked.isConnected) {
      // Its button may come back, as the start page's does.
      asked.parentElement?.append(asked.cloneNode());
      asked.tabIndex = -1;
      aside.replaceChildren(asked);
      document.body.append(aside);
    }
  });
  const ask = (/** @type {Field | null} */ field) => {
    asked = field;
    aside.remove();
    redrawn.disconnect();
    if (field) {
      redrawn.observe(document.body, { childList: true, subtree: true });
    }
  };

  document.addEventListener("click", (event) => {
    const field = fieldOf(event);
    if (field) {
      ask(field);
      // While they look for the files.
      app.fetchNames();
    }
  });
  document.addEventListener("cancel", (event) => fieldOf(event) && ask(null));
  document.addEventListener("change", (event) => {
    const field = fieldOf(event);
    if (field) {
      ask(null);
      openPicked(app, field);
    }
  });

  for (const field of first) {
    openPicked(app, field);
  }
  // Its picker may be open since before the scripts ran.
  ask(document.querySelector(`main ${FIELDS}`));
}

/**
 * Opens what was picked with a field, for the flight that was shown then.
 *
 * @param {App} app
 * @param {Field} field
 */
function openPicked(app, field) {
  const files = [...(field.files ?? [])];
  if (files.length === 0) {
    return;
  }
  // Or the same file picked once more would be no change.
  field.value = "";
  const { state } = app;
  const flight = flightOf(state.list, field.dataset.flight ?? "");
  if (flight && (state.page !== "plan" || state.flight !== flight.id)) {
    app.go("plan", { flight: flight.id });
  }
  // It may have been picked in one, which would cover what is said of it.
  app.closeSheet();
  if (state.page !== "start") {
    endImport();
  }
  void openFiles(app, files, flight !== null);
}

/**
 * Opens files dropped anywhere on the page, also on a button that opens
 * files: so it hears of them before that does.
 *
 * @param {App} app
 */
export function watchDrops(app) {
  const sign = h("div", { class: "drop", id: "drop" }, [
    "Drop them to open",
    h(
      "small",
      null,
      ".flightplan, .aircraft, or the .gpx with a route's names",
    ),
  ]);
  document.body.append(sign);
  // One enters the next element before it leaves the last.
  let inside = 0;
  const show = (/** @type {number} */ count) => {
    inside = count;
    sign.classList.toggle("on", count > 0);
  };
  const isFiles = (/** @type {DragEvent} */ event) =>
    event.dataTransfer?.types.includes("Files") === true;

  addEventListener("dragenter", (event) => {
    if (isFiles(event)) {
      event.preventDefault();
      show(inside + 1);
    }
  });
  addEventListener("dragover", (event) => {
    if (isFiles(event)) {
      event.preventDefault();
    }
  });
  addEventListener("dragleave", (event) => {
    if (isFiles(event)) {
      show(Math.max(0, inside - 1));
    }
  });
  addEventListener(
    "drop",
    (event) => {
      if (!isFiles(event)) {
        return;
      }
      // Else the browser leaves the page and shows the file.
      event.preventDefault();
      show(0);
      app.closeSheet();
      void openFiles(app, [...(event.dataTransfer?.files ?? [])], false);
    },
    { capture: true },
  );
}

/**
 * How the page goes on with files opened, see showOpened.
 *
 * @typedef {object} Asked
 * @property {boolean} [forFlight] whether they are for the flight shown
 * @property {boolean} [forAircraft] whether they are for the aircraft
 *   page, for the aircraft of a SimBrief plan
 * @property {boolean} [isBack] whether they were here before, and the pilot
 *   takes them back
 * @property {boolean} [isLinked] whether they came by a link: what they take
 *   the place of is told as the tab is kept
 * @property {number} [shown] which of their flights to show, from 1, 0 or
 *   missing where that isn't said
 */

/**
 * Opens files, one after the other, and shows what was in them. A backup is
 * restored instead, after the others, and one at a time.
 *
 * @param {App} app
 * @param {File[]} files
 * @param {boolean} forFlight
 */
export async function openFiles(app, files, forFlight) {
  const all = files.map((file) => ({
    name: file.name,
    size: file.size,
    saved: file.lastModified,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
  const sources = all.filter((one) => !mayBeBackup(one));
  if (sources.length > 0) {
    await openSources(app, sources, { forFlight });
  }
  const backup = all.find(mayBeBackup);
  if (backup) {
    await restoreFrom(app, backup);
  }
}

/**
 * What the page waits for while it opens files.
 *
 * @param {Source[]} sources
 */
export const openingOf = (sources) =>
  sources.length === 1
    ? `Opening ${sources[0].name}`
    : `Opening ${counted(sources.length, "file")}`;

/**
 * @param {App} app
 * @param {Source[]} sources
 * @param {Asked} asked
 */
async function openSources(app, sources, asked) {
  const busy = openingOf(sources);
  app.state.notice = null;
  app.wait(busy);
  // Before the page is drawn: a mistake there mustn't lose the files.
  const coming = openBefore(app, sources)
    .then(async (before) => {
      const files = await app.open(sources, (done) => app.wait(busy, done));
      closeUnlike(app, before, files);
      return files;
    })
    // The Go part didn't start, which app.js says.
    .catch(() => null);
  app.draw();
  const opening = await coming;
  // Not what is said of others, which were opened meanwhile.
  if (app.state.busy === busy) {
    app.wait("");
  }
  if (opening) {
    showOpened(app, opening, asked);
  } else {
    app.draw();
  }
}

/**
 * Shows files just opened: the flight shown, where they have a route of it,
 * else the first of them, or, of aircraft alone, their page. Those that only
 * name points leave the page where it is, but for the start page, which goes
 * on to a flight they are for: a phone has no other way to open them. An
 * aircraft opened for the flight shown stays with it: it is picked there,
 * where the flight can be flown in it. So does a route opened for the aircraft
 * it brings along, and a new version of the aircraft that flies it.
 *
 * @param {App} app
 * @param {Opening} opening
 * @param {Asked} [asked]
 */
export function showOpened(app, opening, asked = {}) {
  const { state } = app;
  const { opened, shown } = opening;
  openedAgain(
    app,
    opened.map(({ file }) => file.id),
  );
  if (opened.every(({ names }) => names)) {
    const its = namedRoutes(app, opened).map(({ flight }) => flight.id);
    if (state.page === "start" && its.length > 0) {
      endImport();
      const flight = its.includes(state.flight) ? state.flight : its[0];
      app.go("plan", {
        flight,
        notice: noticeOf(app, opening, null, flight),
      });
      return;
    }
    const flight = state.page === "plan" ? state.flight : "";
    app.tell(noticeOf(app, opening, null, flight));
    return;
  }
  // Also what is said of an import that failed before.
  endImport();
  app.closeSheet();
  const older = olderVersions(app, opening);
  const isTold = !asked.isBack && !asked.isLinked;
  const versions = isTold ? newVersions(app, older) : null;

  // As they are with all of them open: a file's flight may be another's.
  const now = openOf(
    app,
    opened.map(({ file }) => file.id),
  );
  const flights = now.flatMap((file) => file.flights);
  const flight =
    flights[(asked.shown ?? 0) - 1] ??
    flights.find((id) => id === state.flight) ??
    flights[0];
  const aircraft = now.find((file) => file.aircraft !== null)?.aircraft ?? "";
  const isStaying =
    !asked.forAircraft &&
    shown !== null &&
    stays(app, shown, flight, aircraft, asked.forFlight);
  const isBeside = asked.forAircraft || (isStaying && state.page !== "plan");
  const next = isStaying ? state.flight : (flight ?? "");
  const notice = noticeOf(app, opening, versions, isBeside ? "" : next);
  if (asked.forAircraft) {
    app.go("aircraft", {
      aircraft: "",
      flight: flight ?? state.flight,
      notice,
    });
  } else if (isStaying) {
    if (!isFlown(app, aircraft)) {
      flyIn(app, aircraft);
    }
    app.tell(notice);
  } else if (flight) {
    if (shown && flight === state.flight) {
      compareRoutes(app, opening, shown);
    }
    app.go("plan", { flight, notice });
  } else {
    app.go("aircraft", { aircraft, notice });
  }
}

/**
 * The open ones of some files, as the page lists them now.
 *
 * @param {App} app
 * @param {string[]} files OpenFile.id of each
 */
export const openOf = ({ state: { list } }, files) =>
  files.flatMap((file) => list.files.find(({ id }) => id === file) ?? []);

/**
 * Whether the page stays with the flight shown, as what was opened is for
 * that: it lacked its aircraft, or the pilot opened it there, or it is a new
 * version of the one that flies it.
 *
 * @param {App} app
 * @param {Flight} shown as it was before
 * @param {string | undefined} flight the first of those opened
 * @param {string} aircraft Aircraft.id of the first of those opened
 * @param {boolean} [forFlight]
 */
function stays(app, shown, flight, aircraft, forFlight = false) {
  const { page, list, flight: now } = app.state;
  if (flight === undefined) {
    const isOnPage = page === "plan" && isFlown(app, aircraft);
    return forFlight || !shown.known || isOnPage;
  }
  return forFlight && !shown.known && flightOf(list, now)?.known === true;
}

/**
 * The picks of the flight shown, also those that are as planned.
 *
 * @param {App} app
 */
const picksShown = ({ state: { flight, flights }, planner }) =>
  planner?.ask("plan", {
    flight,
    picks: flights[flight]?.picks ?? {},
    fields: null,
    goingOnKg: null,
    air: null,
    now: Date.now(),
  }).picks;

/**
 * Whether the flight shown is counted with an aircraft.
 *
 * @param {App} app
 * @param {string} aircraft Aircraft.id
 */
const isFlown = (app, aircraft) =>
  aircraft !== "" && picksShown(app)?.aircraft === aircraft;

/**
 * Goes on to the routes where another one of the flight shown was opened:
 * that is what it was opened for. So too for a new version of one that isn't
 * the one picked, which is seen there alone.
 *
 * @param {App} app
 * @param {Opening} opening
 * @param {Flight} shown as it was before
 */
function compareRoutes(app, { replaced }, shown) {
  const { list, flight } = app.state;
  const routes = flightOf(list, flight)?.routes ?? [];
  const picked = picksShown(app)?.route;
  const isBeside = routes.some(
    ({ id, file }) => id !== picked && replaced.some(({ now }) => now === file),
  );
  if (routes.length > shown.routes.length || isBeside) {
    app.flightState(flight).question = "route";
  }
}

/**
 * Picks an aircraft for the flight shown, where it is one of its choices.
 *
 * @param {App} app
 * @param {string} aircraft Aircraft.id
 */
function flyIn(app, aircraft) {
  const { state, planner } = app;
  const flight = flightOf(state.list, state.flight);
  if (!flight || !planner || !flight.questions.includes("aircraft")) {
    return;
  }
  const did = app.flightState(flight.id);
  const choices = planner.choices(flight, "aircraft", did.picks);
  if (choices.some(({ id }) => id === aircraft)) {
    app.pick("aircraft", aircraft);
    did.question = "aircraft";
  }
}

// ---- A file opened again with other contents

/**
 * The version of a file that was here before: name is that of the new one.
 *
 * @typedef {{ name: string, isCraft: boolean, file: StoredFile }} Older
 */

/**
 * The versions whose place the files opened took, those of aircraft kept on
 * this device too, where the new ones are kept instead.
 *
 * @param {App} app
 * @param {Opening} opening
 * @returns {Older[]}
 */
function olderVersions(app, opening) {
  const { opened, replaced } = opening;
  return [
    ...replaced.map(({ now, file }) => {
      const as = opened.find((one) => one.file.id === now)?.file;
      return {
        name: as?.name ?? file.name,
        isCraft: as?.kind === "aircraft",
        file,
      };
    }),
    ...keepNewAircraft(app, opening).map((file) => ({
      name: file.name,
      isCraft: true,
      file,
    })),
  ];
}

/** Of how many files opened again each is named. */
const NAMED = 2;

/**
 * Says which files are new versions, with the way back: a route's version
 * before is another route to compare, but an aircraft has one at a time.
 *
 * @param {App} app
 * @param {Older[]} older
 * @returns {Notice | null}
 */
export function newVersions(app, older) {
  if (older.length === 0) {
    return null;
  }
  const [crafts, routes] = [true, false].map((which) =>
    older.filter(({ isCraft }) => isCraft === which),
  );
  /** @type {(files: Older[], one: string, more: string) => string} */
  const label = (files, one, more) => (files.length > 1 ? more : one);
  const names = [...new Set(older.map(({ name }) => name))];
  return {
    isFine: true,
    lines:
      names.length > NAMED
        ? [`${number(names.length)} files are the new ones now.`]
        : names.map((name) => [nb(name), " is the new one now."]),
    more: "",
    ways: [
      routes.length > 0 && {
        label: label(routes, "Keep both", "Keep the older ones too"),
        act: () => {
          const taken = new Set(app.state.list.files.map((file) => file.name));
          const sources = routes.map(({ file: { name, bytes, saved } }) =>
            sourceOf(olderName(name, taken), bytes, saved),
          );
          void openSources(app, sources, {});
        },
      },
      crafts.length > 0 && {
        label: label(
          crafts,
          "Take the older one back",
          "Take the older ones back",
        ),
        act: () =>
          void openSources(
            app,
            crafts.map(({ file: { name, bytes } }) => sourceOf(name, bytes)),
            { isBack: true },
          ),
      },
    ].filter((way) => way !== false),
  };
}

/** The endings of a route's file, also of one a phone or a mail named. */
const ENDINGS = /(\.(flightplan|json|xml|txt))*$/i;

/**
 * The name for the version of a file before, e.g. "EDKB-EDFE older.flightplan",
 * which no other file has: with the one of another it would take that one's
 * place.
 *
 * @param {string} name
 * @param {Set<string>} taken the names of the others, which gets it, too
 */
function olderName(name, taken) {
  const [ending] = ENDINGS.exec(name) ?? [""];
  const base = name.slice(0, name.length - ending.length);
  let free = `${base} older${ending}`;
  for (let n = 2; taken.has(free); n++) {
    free = `${base} older ${n}${ending}`;
  }
  taken.add(free);
  return free;
}

/**
 * The open files a flight is of.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @returns {OpenFile[]}
 */
function filesOf(app, flight) {
  return app.state.list.files.filter(({ flights }) => flights.includes(flight));
}

/**
 * What no file has wrong, only a call for something else, or this page.
 *
 * @typedef {"gone"
 *   | "changed"
 *   | "simbrief-user"
 *   | "link-too-long"
 *   | "no-fuel-flow"
 *   | "no-callsign"
 *   | "wind-limit"
 *   | "wind-refused"
 *   | "wind-answer"
 *   | "wind-gone"
 *   | "report-answer"
 *   | "bad-call"
 *   | "internal"} NoFile
 */

/**
 * What to say of a file that can't be opened.
 *
 * @param {Problem} problem
 * @param {string} name the file's
 * @returns {Notice}
 */
function fileProblem(problem, name) {
  const file = nb(name);
  const again = "Save it in SkyDemon again, and open that one.";
  switch (problem.code) {
    case "empty":
      return said(["Nothing is in ", file, "."], again);
    case "too-large":
      return said(
        [file, " is too large for a route or an aircraft."],
        problem.max === null
          ? ""
          : `Files of up to ${number(Math.floor(problem.max / 2 ** 20))} MB can be opened.`,
      );
    case "not-skydemon":
      return said(
        ["That's no SkyDemon route or aircraft: ", file],
        "SkyDemon's end in .flightplan and .aircraft. The .gpx of a route can be opened too, for the names of its waypoints.",
      );
    case "damaged":
      return said([file, " is damaged, or not complete."], again);
    case "no-route":
      return said(
        ["No route to fly is in ", file, "."],
        needsOfRoute(problem.detail),
      );
    case "no-names":
      return said(
        ["No names of waypoints are in ", file, "."],
        `It has ${problem.detail}. Export the route as GPX in SkyDemon, and open that file.`,
      );
    case "simbrief-answer":
      return said(
        ["The SimBrief plan in ", file, " can't be read."],
        "Save the whole page of it as a file, or import the plan here.",
      );
    case "simbrief-no-plan":
      return said(
        ["No plan is in ", file, ": SimBrief had none."],
        "Generate one there, then import it here.",
      );
    case "simbrief-unknown-user":
      return said(
        ["No plan is in ", file, ": SimBrief didn't know the user."],
        "Import the plan here, by your user name or pilot ID.",
      );
    case "simbrief-refused":
      return said(
        ["No plan is in ", file, ": SimBrief refused."],
        "Wait some minutes, then import it here.",
      );
    default: {
      // tsc sees by it that all others have their case.
      const code = /** @satisfies {NoFile} */ (problem.code);
      return said(
        [file, " can't be opened."],
        `That is a mistake of this page (${code}).`,
      );
    }
  }
}

/**
 * What a route needs to be flown.
 *
 * @param {string} detail what one lacks, as the Go part says it
 */
const needsOfRoute = (detail) =>
  detail.includes("two points")
    ? "A route needs two points or more."
    : `A route needs two points or more, each with its position${inBrackets(detail)}.`;

/** @param {string} name */
const unreadable = (name) =>
  said(
    [nb(name), " can't be read on this device."],
    "One kept in a cloud needs a connection. A folder can't be opened.",
  );

/**
 * @param {Notice["lines"][number]} line
 * @param {string} more
 * @returns {Notice}
 */
const said = (line, more) => ({ lines: [line], more, ways: [] });

/**
 * What there is to say of files opened, null for nothing: what to do is said
 * once.
 *
 * @param {App} app
 * @param {Opening} opening
 * @param {Notice | null} versions what to say of their versions before
 * @param {string} flight Flight.id of the one the page shows then, "" for
 *   none
 * @returns {Notice | null}
 */
export function noticeOf(app, opening, versions, flight) {
  const { opened, wrong, nameless, lost } = opening;
  // Without a route nobody misses the airfields' names.
  const isRoute = opened.some(({ file }) => file.flights.length > 0);
  const notices = [
    ...wrong.map(({ name, problem }) =>
      problem ? fileProblem(problem, name) : unreadable(name),
    ),
    ...opened.map(({ file }) => skippedRoutes(file)),
    namesRead(app, opening, flight),
    isRoute ? app.nameless(nameless) : null,
    lost
      ? said(
          ["The flight can't be counted with ", nb(lost), " any more."],
          "Its new file has no cruise speed and burn, or no kind of fuel.",
        )
      : null,
    versions,
  ].filter((notice) => notice !== null);
  if (notices.length === 0) {
    return null;
  }
  const more = [...new Set(notices.map((notice) => notice.more))];
  return {
    isFine: notices.every(({ isFine }) => isFine),
    lines: notices.flatMap(({ lines }) => lines),
    more: more.filter(Boolean).join(" "),
    ways: notices.flatMap(({ ways }) => ways),
    // How many points have a name is another number once the towns have.
    ...(app.state.list.towns &&
      opened.some(({ names }) => names) && {
        anew: () => noticeOf(app, opening, versions, flight),
      }),
  };
}

/**
 * What to say of a file whose routes aren't all here, null for nothing.
 *
 * @param {OpenFile} file
 */
const skippedRoutes = ({ name, skipped, routes }) =>
  skipped.length > 0
    ? said(
        [
          `${number(skipped.length)} of the ${counted(routes, "route")} in `,
          nb(name),
          " can't be flown.",
        ],
        needsOfRoute(skipped[0].detail),
      )
    : null;

/**
 * The routes of SkyDemon's, each with its flight, that files with only names
 * go over: see Named.routes.
 *
 * @param {App} app
 * @param {Opened[]} opened
 */
function namedRoutes({ state }, opened) {
  const over = new Set(opened.flatMap(({ names }) => names?.routes ?? []));
  return state.list.flights.flatMap((flight) =>
    flight.routes
      .filter(({ id, source }) => source === "skydemon" && over.has(id))
      .map((route) => ({ flight, route })),
  );
}

/**
 * What to say of the files that only name points, null without one: what they
 * did for the route shown, else for another one, and what they don't.
 *
 * @param {App} app
 * @param {Opening} opening
 * @param {string} shown Flight.id, see noticeOf
 * @returns {Notice | null}
 */
function namesRead(app, { opened, keepsNames }, shown) {
  const files = opened.flatMap(({ names }) => names ?? []);
  if (files.length === 0) {
    return null;
  }
  const until = keepsNames ? "" : ", until you close or reload this page";
  const its = namedRoutes(app, opened);
  const { list, flights } = app.state;
  const picked =
    flights[shown]?.picks.route ?? flightOf(list, shown)?.planned.route;
  const one =
    its.find(({ route }) => route.id === picked) ??
    its.find(({ flight }) => flight.id === shown) ??
    its[0];
  if (one) {
    const { flight, route } = one;
    const other =
      flight.id === shown ? " of another route" : ` of ${flight.title}`;
    const whose = route.id === picked ? "" : other;
    const named = waypointsNamed(app, one, whose, until);
    return named && { ...named, isFine: true };
  }
  const [{ points }] = files;
  // Several files may well name the same points.
  const what =
    files.length > 1
      ? `Names of points in ${number(files.length)} files`
      : `${points === 1 ? "Name" : "Names"} of ${counted(points, "point")}`;
  // A SimBrief plan over them has its own.
  const isOfPlan = files.some(({ routes }) => routes.length > 0);
  const next =
    list.flights.length === 0
      ? "Now open the route itself, SkyDemon's .flightplan."
      : "None is a waypoint of a route open here.";
  const read = isByLink() ? "read" : `kept${until}`;
  return {
    ...said(`${what} ${read}.`, isOfPlan ? "" : next),
    isFine: true,
  };
}

/**
 * How many waypoints of a route have a name now that files with names were
 * opened that go over some, or over both ends of a direct one. A town whose
 * name is still to come has none, see Notice.anew. It is null where all of the
 * route shown have one, for good: that is seen.
 *
 * @param {App} app
 * @param {{ flight: Flight, route: Route }} one
 * @param {string} whose what to call the route, " of EDKB-EDFE", or "" for
 *   the one shown
 * @param {string} until how long, "" for always
 * @returns {Notice | null}
 */
function waypointsNamed({ planner }, { flight, route }, whose, until) {
  const picks = { route: route.id };
  const now = Date.now();
  const waypoints =
    planner
      ?.ask("plan", {
        flight: flight.id,
        picks,
        fields: null,
        goingOnKg: null,
        air: null,
        now,
      })
      .points.slice(1, -1)
      .filter(({ extra }) => !extra) ?? [];
  const without = waypoints.filter(({ coded }) => !coded);
  if (without.length === 0 && whose === "" && until === "") {
    return null;
  }
  if (waypoints.length === 0) {
    return said(`The airfields${whose} have their names now${until}.`, "");
  }
  const [all, named] = [waypoints.length, waypoints.length - without.length];
  if (named === all) {
    return said(
      all === 1
        ? `The waypoint${whose} has its name now${until}.`
        : `The waypoints${whose} have their names now${until}.`,
      "",
    );
  }
  const isAll = without.every(({ nameless }) => nameless);
  if (named === 0) {
    return said(
      `The waypoints${whose} have no names yet.`,
      isAll ? "SkyDemon's file has none for them." : "",
    );
  }
  return said(
    `${named} of ${all} waypoints${whose} ${named === 1 ? "has" : "have"} a name now${until}.`,
    isAll ? "SkyDemon's file has none for the others." : "",
  );
}

// ---- Closing

/**
 * Closes a flight, and with it the files it is of.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
export const closeFlight = (app, flight) =>
  closeFiles(
    app,
    filesOf(app, flight).map(({ id }) => id),
  );

/**
 * Closes one route of several of a flight.
 *
 * @param {App} app
 * @param {Route} route of a file of its own, see isAlone
 */
export const closeRoute = (app, route) => closeFiles(app, [route.file]);

/**
 * Whether a file has just the one route, so that it can be closed by itself.
 *
 * @param {App} app
 * @param {Route} route
 */
export const isAlone = ({ state }, { file }) =>
  state.list.files.find(({ id }) => id === file)?.flights.length === 1;

/**
 * Closes files. Then the page shows another flight that is open, or begins
 * anew.
 *
 * @param {App} app
 * @param {string[]} files OpenFile.id of each
 */
export function closeFiles(app, files) {
  settleTaps();
  closedByPilot(files);
  const { flights } = app.close(files);
  const { page, flight } = app.state;
  if (page === "start" || flights.some(({ id }) => id === flight)) {
    app.draw();
  } else {
    app.go("plan", { flight: flights[0]?.id ?? "" });
  }
}

/**
 * What closing a flight closes: its routes, and with them each flight that
 * no other file has a route of, as a file may have routes of several.
 *
 * @param {App} app
 * @param {Flight} flight
 * @returns {string} for its button, "" for the flight alone
 */
export function closedWith(app, flight) {
  const files = new Set(filesOf(app, flight.id).map(({ id }) => id));
  const gone = app.state.list.flights.filter(({ routes }) =>
    routes.every(({ file }) => files.has(file)),
  );
  if (gone.length > 1) {
    return gone.length === 2 ? "both flights" : `all ${gone.length} flights`;
  }
  const { routes } = flight;
  if (routes.length === 1) {
    return "";
  }
  const one = routes[0].source === "simbrief" ? "plan" : "route";
  return counted(routes.length, one);
}
