/**
 * The planner's page: its state, its addresses and which page is shown.
 *
 * What a pilot does changes the state, then draw shows it. The pages are
 * modules of page/, each making a View of the state; the Go part has the
 * files and the sums, see page/session.js.
 */

/** @import { Air, Listing } from "./planner.d.ts" */
/** @import { App, FilesOpened, FlightState, LastFlight, Notice, Opening, PageName, State, View } from "./page/types.d.ts" */

import { checkAir, tellLack } from "./page/air.js";
import { aircraftView } from "./page/aircraft.js";
import { addByItself } from "./page/byitself.js";
import { carryOver, flightBefore, isGone } from "./page/carry.js";
import {
  afterPaint,
  keepScale,
  onRoomChange,
  room,
  save,
  unpressed,
  watchPressed,
  watchPresses,
} from "./page/device.js";
import { find, h, hold, refill } from "./page/dom.js";
import { comeSignedIn, takeReturn } from "./page/easyvfr.js";
import { watchErrors, watchTaps } from "./page/errors.js";
import { fileFields, watchDrops, watchPicks } from "./page/files.js";
import { recallFolder } from "./page/folder.js";
import { focusTitle, keepingPlace, watchKeys } from "./page/focus.js";
import {
  closeSheet,
  dismissSheet,
  drawSheet,
  openSheet,
  sheetOpen,
  showFrame,
  watchSheet,
  wireFrame,
} from "./page/frame.js";
import { keepOpen, outdate, recallLast, reopenLast } from "./page/last.js";
import { hasLast, keptOf, lastWith, readOnce } from "./page/lastkept.js";
import { titleOf } from "./page/lastwords.js";
import { hasFiles, hasRoute, routeOf } from "./page/link.js";
import {
  isLinkComing,
  linkNotice,
  openLinked,
  tapLast,
} from "./page/linked.js";
import { LoadError, notLoaded } from "./page/load.js";
import { drawn, styled } from "./page/pace.js";
import { takeRoute } from "./page/paste.js";
import { isBrief, nb, noticeBox } from "./page/parts.js";
import { flightOf, pickFor, soundPicks } from "./page/picks.js";
import { planView } from "./page/plan.js";
import { pickPower } from "./page/powers.js";
import { Session } from "./page/session.js";
import { hasLooked } from "./page/since.js";
import { isLooked } from "./page/sincewords.js";
import { importLatest, isImporting } from "./page/simbrief.js";
import { isOpeningExample, startView } from "./page/start.js";
import {
  forgetUnread,
  isByLink,
  isOutdated,
  keepInTab,
  keptInTab,
  takeNext,
} from "./page/store.js";
import { number } from "./page/text.js";
import { addWind } from "./page/windsheet.js";

/**
 * What EasyVFR sent the pilot back with, before anything looks at the page's
 * address and its step in the history.
 */
const returned = takeReturn();

/** @type {Listing} */
const NOTHING_OPEN = {
  files: [],
  flights: [],
  trips: [],
  aircraft: [],
  towns: false,
};

/** @type {State} */
const state = {
  page: "start",
  list: NOTHING_OPEN,
  flight: "",
  flights: {},
  aircraft: "",
  looks: {},
  notice: null,
  busy: "",
  done: 0,
  example: false,
  keeps: true,
  townless: false,
};

/** How much of the Go part came, e.g. "40 %", "" for nothing to say. */
let comes = "";

const session = new Session({
  changed: () =>
    unpressed(() => app.take(session.planner?.ask("list", {}) ?? state.list)),
  coming(share) {
    const percent = Math.floor(share * 100);
    // Nor once all is there: then it starts.
    const words = percent > 0 && share < 1 ? `${percent}\u00a0%` : "";
    if (words !== comes) {
      comes = words;
      showComing();
    }
  },
  left() {
    state.list = NOTHING_OPEN;
    state.flights = {};
    if (state.page !== "start") {
      // Until it is made anew: it is of flights that aren't open any more.
      for (const element of find("#main").children) {
        element.toggleAttribute("inert", true);
      }
    }
  },
  nameless: (error) =>
    unpressed(() => {
      state.notice ??= app.nameless(error);
      app.draw();
    }),
  terrain: () => unpressed(() => keepingPlace(() => view?.updateTerrain?.())),
  townless: () =>
    unpressed(() => {
      state.townless = true;
      app.draw();
    }),
});

/** The page shown, null before the first. */
let view = /** @type {View | null} */ (null);
/** Which page view is, and of what: with another one all is made anew. */
let shown = "";
/** What takes back the draw that waits for a pick to be seen, see drawSoon. */
let soon = /** @type {(() => void) | null} */ (null);

/** Done once all is open again that this tab had: start calls haveReopened. */
let haveReopened = () => {};
const reopened = /** @type {Promise<void>} */ (
  new Promise((resolve) => {
    haveReopened = resolve;
  })
);
/** Whether it isn't yet: until then the list has less than the state. */
let isReopening = true;

/** How the start of the Go part goes, and why it failed. */
let startup = /** @type {"runs" | "slow" | "failed" | "done"} */ ("runs");
let failure = /** @type {unknown} */ (null);

/** @type {App} */
const app = {
  state,
  room,
  get planner() {
    return session.planner;
  },
  get isReopening() {
    return isReopening && state.flight !== "" && !state.example;
  },
  get isReady() {
    return !isReopening;
  },
  get isOwn() {
    return session.isOwn;
  },
  get comes() {
    return comes;
  },

  async ready() {
    await reopened;
    return session.started.catch(tellNotStarted);
  },

  async own() {
    await reopened;
    const planner = await session.own().catch(tellNotStarted);
    state.example = false;
    app.relist(planner.ask("list", {}));
    return planner;
  },

  async named() {
    // As own does it, before what may take longer.
    await app.own();
    const planner = await session.named();
    app.relist(planner.ask("list", {}));
    return planner;
  },

  async example() {
    await reopened;
    return session.example();
  },

  async open(sources, step = () => {}, isAlone = () => false) {
    const opening = await openBy((took) =>
      session.open(sources, step, took, isAlone),
    );
    return /** @type {Opening} */ (opening);
  },

  openLinked: (sources, isAsked, step) =>
    openBy((took) => session.openLinked(sources, isAsked, step, took)),

  async recallAircraft() {
    await session.recallAircraft();
    app.relist(session.planner?.ask("list", {}) ?? state.list);
  },

  contentOf: (file) => session.contentOf(file),

  wait(busy, done = 0) {
    Object.assign(state, { busy, done });
    showNotice();
  },

  go(page, change = {}, isTab = false) {
    left.set(state.page, { of: subject(), at: window.scrollY });
    const isOther = page !== state.page;
    went++;
    state.notice = null;
    Object.assign(state, change, { page });
    settle();
    closeSheet();
    remember(true);
    show();
    focusTitle();
    const was = left.get(page);
    const isBack = isTab && isOther && page !== "start";
    window.scrollTo(0, isBack && was?.of === subject() ? was.at : 0);
  },

  drawLate: () => unpressed(app.draw),

  drawSoon() {
    settle();
    remember(false);
    keepState();
    soon ??= afterPaint(app.draw);
  },

  draw() {
    soon?.();
    soon = null;
    settle();
    remember(false);
    keepState();
    if (shown === subject() && view?.update) {
      const same = view;
      let fits = true;
      keepingPlace(() => {
        fits = same.update?.() === true;
        if (fits) {
          showFrame(app, same);
          showNotice();
          nameTowns();
          keepLooked();
        }
      });
      if (!fits) {
        keepingPlace(show);
      }
    } else {
      keepingPlace(show);
    }
    keepingPlace(drawSheet);
  },

  tell(notice) {
    state.notice = notice;
    app.draw();
    seeNotice();
  },

  take(list) {
    app.relist(list);
    const { notice } = state;
    state.notice = notice?.anew ? notice.anew() : notice;
    app.draw();
  },

  relist(list, replaced = []) {
    const { flight } = state;
    outdate(replaced);
    const lost = carryOver(app, list, replaced);
    if (state.flight !== flight) {
      // No step of its own: it is the flight it was.
      remember(false);
    }
    return lost;
  },

  flightState(flight) {
    return (state.flights[flight] ??= {
      question: null,
      picks: {},
      power: null,
      fields: {},
      air: null,
      departure: null,
      simbrief: null,
      skydemon: null,
    });
  },

  takeFlights,

  pick(question, id) {
    if (question === "power") {
      pickPower(app, state.flight, id);
    } else {
      pickFor(app, state.flight, question, id);
    }
  },

  nameless: (error) =>
    error
      ? notLoaded("The names and elevations of airfields are missing.", error, {
          label: "Load them again",
          act() {
            state.notice = null;
            app.draw();
            session.retryNames();
          },
        })
      : null,

  noExample: (error) =>
    startup === "failed"
      ? notStarted()
      : notLoaded("The example couldn't be loaded.", error),

  readWinds: (url, answer, fields) => session.forecast(url, answer, fields),
  winds: (id) => session.winds(id),
  readReport: (ask, answer, got) => session.report(ask, answer, got),
  mine: () => session.mine,
  changeMine: (change) => session.changeMine(change),
  get currency() {
    return session.currency;
  },
  changeCurrency: (currency) => session.changeCurrency(currency),

  fetchNames: () => void session.fetchNames(),
  fetchTerrain: (files) => void session.fetchTerrain(files),
  fetchAirspace: (files) => void session.fetchAirspace(files),
  fetchPeaks: (files) => void session.fetchPeaks(files),
  loadGround: (files) => session.loadGround(files),

  close(files) {
    session.close(files);
    app.relist(session.planner?.ask("list", {}) ?? state.list);
    return state.list;
  },

  storedName: (id) => session.storedName(id),
  setStored: (id, name) => session.setStored(id, name),
  save,
  sheet: openSheet,
  sheetOpen,
  closeSheet,
};

/**
 * Has the page go on with files as the session opens them: null where it
 * opened none, as the pilot is to be asked first.
 *
 * @param {(took: NonNullable<Parameters<Session["open"]>[2]>) =>
 *   Promise<FilesOpened | null>} open
 * @returns {Promise<Opening | null>}
 */
async function openBy(open) {
  await reopened;
  let lost = "";
  const files = await open((list, replaced) => {
    // Not for new files alone: what the page has of the others holds.
    if (isGone(state.list, list)) {
      // With the files the state is of, as a reload may come next.
      session.keep();
      lost = app.relist(list, replaced) || lost;
      void apart(app.draw);
    }
  }).catch(tellNotStarted);
  if (!files) {
    return null;
  }
  state.example &&= session.isExample;
  lost = app.relist(files.list, files.replaced) || lost;
  return { ...files, shown: flightBefore(files, state.flight), lost };
}

// ---- What is shown

/** Puts right what the state can't be, e.g. a flight that was closed. */
function settle() {
  const { list } = state;
  if (startup === "failed" && state.page !== "start") {
    state.page = "start";
    state.notice = notStarted();
  }
  if (isReopening) {
    return;
  }
  // The start page is the pilot's own, also while it is open behind that.
  if (session.planner && state.page !== "aircraft") {
    state.example = state.page === "plan" && session.isExample;
  }
  if (!flightOf(list, state.flight)) {
    state.flight = list.flights[0]?.id ?? "";
  }
  if (state.page === "plan" && state.flight === "") {
    state.page = "start";
    // Not while something is on its way, which the page says.
    const isWaiting = state.busy !== "" || isImporting() || isOpeningExample();
    // The last flights, where there are any, say what to go on with.
    if (!isWaiting && !hasLast()) {
      state.notice ??= nothingOpen(list.files.length > 0);
    }
  }
  checkAir(app);
  tellLack(app, addByItself(app), () => addWind(app));
}

/**
 * What to say where the plan was asked for and there is none.
 *
 * @param {boolean} hasFile whether an aircraft's file is open
 * @returns {Notice}
 */
const nothingOpen = (hasFile) => ({
  isFine: true,
  lines: [hasFile ? "No route is open yet." : "Nothing is open yet."],
  more: "Open a SkyDemon file or import your SimBrief plan.",
  ways: [],
});

/** What the page is of: with another subject it is made anew. */
const subject = () =>
  state.page === "plan" ? "plan " + state.flight : state.page;

/** Where each page was left, of what it showed, for the way back by a tab. */
const left = /** @type {Map<string, { of: string, at: number }>} */ (new Map());

/** Makes the page anew. */
function show() {
  soon?.();
  soon = null;
  keepState();
  view?.gone?.();
  shown = subject();
  view = viewOf(state.page);
  // The start page is there already: a button of it that was taken out and put
  // back would lose the click of a press from before.
  hold(find("#main"), view.main);
  showFrame(app, view);
  showNotice();
  view.shown?.();
  nameTowns();
  keepLooked();
}

/** Keeps the figures just shown, for what changed the next time. */
function keepLooked() {
  if (hasLooked()) {
    keepState();
  }
}

/** Has the towns of the routes named, whose flight is drawn by now. */
function nameTowns() {
  if (state.page === "plan" && view !== NOTHING) {
    void session.nameTowns(state.list);
  }
}

/**
 * While the page waits, which showNotice says.
 *
 * @type {View}
 */
const NOTHING = { title: "", from: "", main: [], acts: [] };

/**
 * @param {PageName} page
 * @returns {View}
 */
function viewOf(page) {
  if (page === "start") {
    return startView(app);
  }
  // Where the Go part fails, watchStart says so.
  if (!session.planner || isReopening) {
    app.ready().then(app.draw, () => {});
    return NOTHING;
  }
  if (page === "aircraft" && !state.example && !session.isOwn) {
    // The example is closed first.
    app.own().then(app.draw, () => {});
    return NOTHING;
  }
  return page === "aircraft" ? aircraftView(app) : planView(app);
}

/** What the page waits for, "" for nothing. */
function waitsFor() {
  const { busy } = state;
  if (session.planner || (!busy && view !== NOTHING)) {
    return busy;
  }
  return startup === "slow"
    ? "This takes longer than usual"
    : busy || "Loading";
}

/** The box of the notice shown last, and the line of what the page waits for. */
const said = {
  notice: /** @type {Notice | null} */ (null),
  box: /** @type {HTMLElement | null} */ (null),
  /** What there is to say of a link, above both, see linked.js. */
  linked: /** @type {Notice | null} */ (null),
  linkBox: /** @type {HTMLElement | null} */ (null),
  busy: h("p", { class: "busy", role: "status" }),
};

/**
 * Shows what went wrong, and what the page waits for, above the page. The
 * elements stay as long as they say the same, as a screen reader reads a
 * new one out, in the middle of what the pilot is doing.
 */
function showNotice() {
  const { notice, done } = state;
  if (notice !== said.notice) {
    said.notice = notice;
    said.box =
      notice &&
      noticeBox(notice, () => {
        state.notice = null;
        app.draw();
      });
    leaveSoon(notice);
  }
  const linked = linkNotice(app);
  if (linked !== said.linked) {
    said.linked = linked;
    said.linkBox = linked && noticeBox(linked, null);
    said.linkBox?.classList.add("linked");
  }
  const busy = waitsFor();
  refill(
    said.busy,
    busy,
    // Too often for a screen reader.
    done > 0 && h("span", { "aria-hidden": "true" }, `, ${number(done)} done`),
    busy &&
      done === 0 &&
      comes &&
      h("span", { "aria-hidden": "true" }, `, ${comes} loaded`),
  );
  // The start page has its place for it, beside the buttons.
  const place =
    document.querySelector("#main .heard") ??
    find("#main").insertBefore(
      h("div", { class: "heard" }),
      find("#main").firstChild,
    );
  // And another where the pilot's flights will be, which moves nothing. Once
  // they are there it says nothing of a reload: a line that comes and goes
  // would move the buttons under a finger.
  const coming = document.querySelector("#main .coming");
  const isSaid = coming !== null || state.page !== "start" || busy !== OPENING;
  const line = busy && isSaid ? said.busy : null;
  hold(place, [said.linkBox, said.box, coming ? null : line]);
  if (coming) {
    hold(coming, [line]);
  }
}

/** How long a notice stays that only confirms, ms, as long as it is seen. */
const SEEN = 8000;

/** What ends the wait for the notice that leaves by itself. */
let leaving = new AbortController();

/**
 * Has a notice that only confirms leave after a while, or at the next tap
 * beside it: that of a pilot who went to SimBrief meanwhile is still there.
 *
 * @param {Notice | null} notice
 */
function leaveSoon(notice) {
  leaving.abort();
  if (!notice || !isBrief(notice)) {
    return;
  }
  leaving = new AbortController();
  const { signal } = leaving;
  let timer = 0;
  const leave = () => {
    leaving.abort();
    if (state.notice === notice) {
      state.notice = null;
      showNotice();
    }
  };
  const wait = () => {
    clearTimeout(timer);
    timer = document.hidden ? 0 : setTimeout(leave, SEEN);
  };
  signal.addEventListener("abort", () => clearTimeout(timer));
  document.addEventListener("visibilitychange", wait, { signal });
  // Of a press that begins now, not of the one that brought it.
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if (!(target instanceof Element && said.box?.contains(target))) {
        document.addEventListener("click", () => setTimeout(leave), {
          signal,
          once: true,
        });
      }
    },
    { signal },
  );
  wait();
}

/** Says how much of the Go part came, wherever the page waits for that. */
function showComing() {
  if (state.page === "start" && isOpeningExample()) {
    view?.update?.();
  }
  if (said.busy.isConnected) {
    showNotice();
  }
}

/** Has the notice in view, as the page may be scrolled away from it. */
const seeNotice = () => said.box?.scrollIntoView({ block: "nearest" });

// ---- The addresses

const PAGES = /** @type {Record<string, PageName>} */ ({
  "#plan": "plan",
  "#aircraft": "aircraft",
});

/** The page of the address, the start page for any that is none. */
const pageOfAddress = () => PAGES[location.hash] ?? "start";

const addressNow = () => location.pathname + location.search + location.hash;

const addressOfPage = () =>
  location.pathname +
  location.search +
  (state.page === "start" ? "" : "#" + state.page);

/** How many steps the page has made: the number of the one shown. */
let step = Number(history.state?.step ?? 0);
/** How many steps wait for their flight, whose address stays meanwhile. */
let stepping = 0;
/** How often the pilot went to a page otherwise than by such a step. */
let went = 0;

/**
 * Has the browser's history tell the page, by its address, and the flight:
 * by a new step where that is another page or plan. Not where nothing is
 * new: Back would seem to do nothing, and Safari allows 100 calls in 10 s.
 *
 * @param {boolean} isStep
 */
function remember(isStep) {
  const { page, flight } = state;
  const isOther = addressNow() !== addressOfPage();
  if (stepping > 0) {
    if (!isStep) {
      return;
    }
    // The pilot goes on from where the browser is, not from the page shown.
    step = Number(history.state?.step ?? step + 1);
  }
  if (isOther || history.state?.flight !== flight) {
    const isNew = isStep && (isOther || page === "plan");
    step += isNew ? 1 : 0;
    // Another page takes the place of a sheet's step, as nothing is at that
    // one any more. What changes on the page below keeps it a sheet's, for
    // Back to lead on from it.
    const sheet = atSheet && !isNew;
    const how = isNew && !atSheet ? "pushState" : "replaceState";
    try {
      history[how](
        sheet ? { flight, step, sheet } : { flight, step },
        "",
        addressOfPage(),
      );
      atSheet = sheet;
    } catch {
      // Refused: then the page goes on without its address.
    }
  }
}

/**
 * Whether the step shown is one made for a sheet, with the address and the
 * flight of the page below it: a step back from it closes the sheet and
 * leaves the page as it is. A sheet closed otherwise leaves its step the
 * newest, where the next sheet takes it, or the next page.
 */
let atSheet = history.state?.sheet === true;
/** How many steps back of the page's own, from such a step, are on their way. */
let bouncing = 0;

/** Gives a sheet that opens its step, unless the one shown is one. */
function stepIntoSheet() {
  if (atSheet) {
    return;
  }
  try {
    // The page's own step is known by its number, see steppedBySheet: one
    // the browser made has none yet.
    const below = history.state ?? { flight: state.flight, step };
    history.replaceState(below, "");
    history.pushState({ ...below, sheet: true }, "");
    atSheet = true;
  } catch {
    // Refused: then a step back leaves the page, as without one.
  }
}

/**
 * Does what a step back or forward is for where it is from or to the step
 * of a sheet.
 *
 * @param {PopStateEvent} event
 * @returns {boolean} whether that was all of it, and the page stays
 */
function steppedBySheet(event) {
  const was = atSheet;
  atSheet = event.state?.sheet === true;
  if (bouncing > 0) {
    bouncing--;
    return true;
  }
  // Of another page, also the step of a sheet that a step back from a later
  // page leads to: that page is to be shown.
  if (!event.state || Number(event.state.step ?? 0) !== step) {
    return false;
  }
  if (atSheet) {
    // Forward, to the step of a sheet that Back closed: nothing is there.
    bouncing++;
    history.back();
    return true;
  }
  if (!was) {
    return false;
  }
  // Back to the page the sheet is over, which closes it. From the step of
  // one that is closed already, the pilot wants to where that page came
  // from.
  if (sheetOpen() !== "") {
    dismissSheet();
  } else {
    history.back();
  }
  return true;
}

/** @typedef {Pick<PopStateEvent, "state">} Step */

/**
 * Shows the page of a step back or forward only once its flight is there.
 *
 * @param {Step} event
 * @param {Promise<void>} opened
 * @param {() => void} showIt
 */
async function stepAfter(event, opened, showIt) {
  const before = went;
  stepping++;
  await opened;
  stepping--;
  const { state: now } = history;
  // Another page is shown already, also a flight the pilot went on to, unless
  // the one opened now closed that.
  const isThere =
    pageOfAddress() !== "plan" ||
    (went !== before && flightOf(state.list, now?.flight));
  if (stepping > 0 || isThere) {
    // Of several steps that wait the last one shows its page.
    app.draw();
  } else if (now?.step === event.state?.step) {
    showIt();
  } else {
    // Of a step since, whose flight the one opened now may have closed.
    showStep({ state: now });
  }
}

/**
 * Opens a flight again that a step leads to, as another was opened in its
 * place.
 *
 * @param {LastFlight} last
 */
async function openAgain(last) {
  const busy = `Opening ${titleOf(last)}`;
  app.wait(busy);
  await reopenLast(app, last);
  if (state.busy === busy) {
    app.wait("");
  }
}

/**
 * Shows the page of a step back or forward.
 *
 * @param {Step} event
 * @param {boolean} [isOpen] whether its flight is as open as it gets
 * @param {Notice | null} [notice] what is to be said there
 */
function showStep(event, isOpen = false, notice = null) {
  const flight = event.state?.flight;
  if (!isOpen && pageOfAddress() === "plan") {
    if (isReopening) {
      state.notice = null;
      // Which flights are open shows only then, and what became of them.
      void stepAfter(event, reopened, () =>
        showStep(event, false, state.notice),
      );
      return;
    }
    // One kept isn't opened beside those of a link, nor in their place.
    const last =
      isByLink() || isLinkComing() || flightOf(state.list, flight)
        ? null
        : lastWith(flight);
    if (last) {
      void stepAfter(event, openAgain(last), () => showStep(event, true));
      return;
    }
  }
  const to = Number(event.state?.step ?? step + 1);
  const way = Math.sign(to - step);
  const before = subject();
  const isClosed = pageOfAddress() === "plan" && !flightOf(state.list, flight);
  // Steps in a row may lead to the page shown without one that is closed.
  const isNext = Math.abs(to - step) === 1;
  step = to;
  state.page = pageOfAddress();
  if (typeof flight === "string" && flightOf(state.list, flight)) {
    state.flight = flight;
  }
  state.notice = notice;
  settle();
  closeSheet();
  remember(false);
  // The browser itself scrolls to where that page was.
  show();
  focusTitle();
  if (
    event.state &&
    way !== 0 &&
    step > 0 &&
    (isNext || isClosed) &&
    startup !== "failed" &&
    subject() === before
  ) {
    // The step was to a flight that is closed: Back would seem to do nothing.
    history.go(way);
  }
}

/** Whether the page's address brings something. */
const isLink = () => hasFiles(location.hash) || hasRoute(location.hash);

/**
 * Takes the files or the route out of the page's address, "" for none: they are
 * in it but once, so that a reload, Back or a bookmark doesn't open them again,
 * nor shows the address whom they name.
 */
function takeLinked() {
  const { hash } = location;
  if (!isLink()) {
    return "";
  }
  try {
    const { pathname, search } = location;
    history.replaceState({ flight: state.flight, step }, "", pathname + search);
  } catch {
    // Refused: then they open all the same.
  }
  return hash;
}

/** @param {string} hash what takeLinked took */
const openAddress = (hash) =>
  hasRoute(hash) ? takeRoute(app, routeOf(hash)) : openLinked(app, hash);

/**
 * Goes a step back or forward, or opens what a link brought that came while the
 * page is open.
 *
 * @param {PopStateEvent} event
 */
function followAddress(event) {
  if (isLink()) {
    // The browser made a step of its own for it, which is no sheet's.
    step++;
    atSheet = false;
    void openAddress(takeLinked());
  } else if (!steppedBySheet(event)) {
    showStep(event);
  }
}

/**
 * Has the page be loaded anew where the browser's Back shows it as it was
 * left, and another one was in its tab since that opened a link, or kept it.
 *
 * @param {PageTransitionEvent} event
 */
function comeBack({ persisted }) {
  if (persisted && isOutdated()) {
    location.reload();
  }
}

// ---- What a reload brings back

/** Under which the state is kept in the tab, see store.js. */
const KEPT = "state";

function keepState() {
  const { flights, aircraft, looks, example } = state;
  // The example's isn't open again after a reload of the start page.
  const flight = session.isExample && !example ? "" : state.flight;
  // Without the Go part nothing is open, but may be after a reload.
  if (!isReopening && startup !== "failed") {
    keepInTab(KEPT, { flight, flights, aircraft, looks, example });
    keepOpen(app);
  }
}

/**
 * Takes back what keepState kept, but for what a tab with an older version
 * of the page had otherwise.
 *
 * @param {unknown} kept
 */
function takeState(kept) {
  if (typeof kept !== "object" || kept === null) {
    return;
  }
  const { flight, flights, aircraft, looks, example } =
    /** @type {Partial<State>} */ (kept);
  state.flight = typeof flight === "string" ? flight : "";
  state.aircraft = typeof aircraft === "string" ? aircraft : "";
  state.looks = looks ?? {};
  state.example = example === true;
  takeFlights(flights);
}

/**
 * Takes what the pilot did with flights, as it was kept.
 *
 * @param {Record<string, FlightState>} [flights]
 */
function takeFlights(flights) {
  for (const [id, did] of Object.entries(flights ?? {})) {
    if (typeof did !== "object" || did === null) {
      continue;
    }
    /** @type {FlightState} */
    const { question, picks, power, fields, air, departure, isStill } = did;
    const { simbrief, skydemon, looked, since } = did;
    if (typeof picks === "object" && picks !== null) {
      state.flights[id] = {
        question: question ?? null,
        picks: soundPicks(picks),
        power: power ?? null,
        fields: fields ?? {},
        air: isAir(air) ? air : null,
        departure: typeof departure === "number" ? departure : null,
        isStill: isStill === true,
        simbrief: simbrief ?? null,
        skydemon: skydemon ?? null,
        looked: isLooked(looked) ? looked : null,
        since: isLooked(since) ? since : null,
      };
    }
  }
}

/**
 * @param {unknown} air
 * @returns {air is Air}
 */
const isAir = (air) =>
  typeof air === "object" &&
  air !== null &&
  "winds" in air &&
  "departure" in air &&
  typeof air.departure === "number";

const OPENING = "Opening your files";

/**
 * Opens again what the tab had open, the example too, and then shows the
 * page of the address.
 */
async function reopen() {
  try {
    await session.recallWinds();
    await session.recallReports();
    if (state.example) {
      session.keepOpen();
      const planner = await session.example();
      state.list = planner?.ask("list", {}) ?? state.list;
    } else {
      await reopenOwn();
    }
  } catch (error) {
    // Where the Go part fails, watchStart says so. Nothing is to be said on
    // the start page, nor where other files are being opened meanwhile.
    if (state.example && startup !== "failed" && state.busy === OPENING) {
      state.notice ??= app.noExample(error);
    }
    state.example = false;
  }
  isReopening = false;
  // Not where files are waiting that were opened meanwhile.
  if (state.busy === OPENING) {
    app.wait("");
  }
}

/** Opens the pilot's own files again, if there are any. */
async function reopenOwn() {
  // Not where the busy line is of files opened meanwhile.
  const kept = await session.reopen(
    (done) => state.busy === OPENING && app.wait(OPENING, done),
  );
  if (!kept) {
    if (pageOfAddress() === "aircraft") {
      state.list = (await session.own()).ask("list", {});
    }
    return;
  }
  const { list, lost, nameless } = kept;
  state.list = list;
  state.notice =
    lost.length > 0 ? notKept(lost) : (app.nameless(nameless) ?? state.notice);
}

/**
 * What to say of files a reload didn't bring back.
 *
 * @param {string[]} names "" for a SimBrief plan
 * @returns {Notice}
 */
const notKept = (names) => ({
  lines: names.map((name) => [
    nb(name || "A SimBrief plan"),
    " isn't open any more.",
  ]),
  more: "This browser had no room to keep it through the reload. Open it again.",
  ways: [],
});

/** Says so where the Go part can't be loaded or started. */
async function watchStart() {
  const slow = setTimeout(() => {
    startup = "slow";
    if (waitsFor()) {
      showNotice();
    }
  }, 10_000);
  try {
    await session.started;
    startup = "done";
  } catch (error) {
    startup = "failed";
    failure = error;
    state.busy = "";
    state.notice = notStarted();
    state.page = "start";
    void styled().then(() => keepingPlace(show));
  } finally {
    clearTimeout(slow);
  }
}

const notStarted = () =>
  notLoaded(
    failure instanceof LoadError && failure.why === "unusable"
      ? "This browser can't run the planner."
      : "The planner couldn't be loaded.",
    failure,
  );

/**
 * Says so once more, after a tap for which it was closed.
 *
 * @param {unknown} error
 * @returns {never}
 */
function tellNotStarted(error) {
  state.notice = notStarted();
  throw error;
}

// ---- The start

/**
 * Does what the page stands without: where that fails, the rest goes on, and
 * watchErrors tells of it, as of any promise that nobody waits for.
 *
 * @param {() => void} act
 */
const apart = async (act) => act();

/**
 * Says what went wrong. Nothing is made anew: that may be what fails.
 *
 * @param {Notice} notice
 */
function warn(notice) {
  state.notice = notice;
  closeSheet();
  showNotice();
  seeNotice();
}

/**
 * Says how old all is by now, and what is of another day, once the page is
 * looked at again: on a tablet that may be the next morning. A forecast that
 * is old by then, or had no connection, is asked for anew, see byitself.js.
 */
function showAge() {
  if (document.hidden) {
    return;
  }
  session.tilesAgain();
  if (state.page !== "aircraft") {
    app.draw();
  }
  void recallLast(app);
}

/** The page's worker, see sw.js. */
const WORKER = "sw.js";

/**
 * What a browser with Trusted Types has for the rule below. To the page's
 * types the address it makes stays text.
 *
 * @typedef {{ createScriptURL(url: string): string }} ScriptRule
 * @typedef {{ createPolicy(name: string, rule: ScriptRule): ScriptRule }} Trust
 */

/**
 * The page's policy takes no text for the address of a script, see
 * index.html: this rule, the only one it allows, makes the worker's, and
 * no other. Made as the script starts, not when the worker is asked for:
 * of a page that is left by then, WebKit refuses it in the console of the
 * next one.
 *
 * @returns {ScriptRule | null} null where the browser has no such rules
 */
function workerRule() {
  try {
    const { trustedTypes } = /** @type {{ trustedTypes?: Trust }} */ (
      globalThis
    );
    return (
      trustedTypes?.createPolicy("worker", {
        createScriptURL(url) {
          if (url !== WORKER) {
            throw new TypeError(`${url} is no script of the page`);
          }
          return url;
        },
      }) ?? null
    );
  } catch {
    // Refused: then the browser refuses the worker too.
    return null;
  }
}

const rule = workerRule();

/**
 * Has the browser keep the page, to start without a connection, see sw.js.
 * One that refuses, e.g. in a private window, has it from the net alone.
 */
const keepPage = async () => {
  try {
    if (!navigator.serviceWorker?.controller) {
      // The first visit's worker comes after what a route has asked for.
      navigator.serviceWorker?.addEventListener(
        "controllerchange",
        () => session.loadAgain(),
        { once: true },
      );
    }
    await navigator.serviceWorker?.register(
      rule ? rule.createScriptURL(WORKER) : WORKER,
    );
  } catch {
    // Refused: then the page comes from the net alone.
  }
};

/** Shows the page, first what stands without the Go part. */
async function start() {
  takeState(keptInTab(KEPT));
  const linked = takeLinked();
  // Another link may have come before the page began anew for that.
  const wasNext = takeNext();
  const next = linked || isByLink() ? "" : wasNext;

  const wanted = pageOfAddress();
  state.page = wanted;
  // The start page says so only of the pilot's own flights, in their place.
  state.busy = wanted === "start" && !app.isReopening ? "" : OPENING;
  // Also those of the start page, before another takes its place.
  const fields = fileFields();
  show();
  wireFrame(app, () => importLatest(app));
  watchSheet(stepIntoSheet);
  // The page stands, so index.html needn't say that it doesn't: what goes
  // wrong from here on it says itself.
  document.querySelector(".stuck")?.remove();
  for (const act of [
    () => watchErrors(warn),
    // Whatever the pilot does next is of the page as their pick left it.
    () => {
      const drawNow = () => soon && app.draw();
      for (const next of ["keydown", "beforeprint"]) {
        addEventListener(next, drawNow, { capture: true });
      }
      watchPressed(drawNow);
    },
    () => watchTaps(warn),
    watchKeys,
    watchPresses,
    keepScale,
    () => watchDrops(app),
    forgetUnread,
    () => onRoomChange(() => app.draw()),
    () => addEventListener("popstate", followAddress),
    () => addEventListener("pageshow", comeBack),
    () => document.addEventListener("visibilitychange", showAge),
    () => addEventListener("online", () => unpressed(showAge)),
    // Safari shows a finger that a button is pressed only where a page
    // listens.
    () => document.addEventListener("touchstart", () => {}, { passive: true }),
  ]) {
    void apart(act);
  }

  void watchStart();
  // What comes from here on is measured as it is shown.
  await styled();
  if (returned) {
    void apart(() => comeSignedIn(returned, app.drawLate));
  }
  void recallLast(app);
  void apart(() => recallFolder(app));
  void drawn()
    // Once all is there that the page needs first.
    .then(() => session.hasCome)
    .then(keepPage);
  const { flight } = history.state ?? {};
  if (wanted === "plan" && flight && state.flight && flight !== state.flight) {
    // Back from another site may lead to another step than the one shown last.
    showStep({ state: history.state });
  }
  const reopening = reopen();
  // What was picked so far waits for what is opened again.
  void apart(() => watchPicks(app, fields));
  if (linked) {
    void apart(() => openAddress(linked));
  }
  await reopening;
  haveReopened();
  // The last flights can be tapped by then, as ever.
  app.drawLate();
  if (next) {
    await readOnce;
    const last = keptOf(next);
    if (last) {
      tapLast(app, last);
    }
  }
}

void start();
