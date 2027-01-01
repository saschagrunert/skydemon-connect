/**
 * The files of a link, and the tab that opened them. Anybody can make a link,
 * so what comes by one is open in the tab alone, and the browser keeps nothing
 * of that tab before the pilot taps Keep, see isByLink of store.js. It opens
 * by itself only where nothing else is open: else the page asks, as it does
 * before one of the last flights takes the place of a link's.
 */

/** @import { Child } from "./dom.js" */
/** @import { Older } from "./files.js" */
/** @import { Allowance } from "./store.js" */
/** @import { App, LastFlight, Notice, Source } from "./types.d.ts" */

import { newVersions, openOf, openingOf, showOpened } from "./files.js";
import { MOST } from "./fetch.js";
import { settleTaps } from "./frame.js";
import { newerInTab } from "./keep.js";
import {
  areKept,
  isHere,
  keepOpened,
  notHere,
  openAsKept,
  openLast,
  recallLast,
  takenByTab,
} from "./last.js";
import { keptLast, missLast, wholeOf } from "./lastkept.js";
import { titleOf } from "./lastwords.js";
import { filesOf, notWhole, shownIn } from "./link.js";
import { nb } from "./parts.js";
import {
  dropTab,
  hasAside,
  isByLink,
  isSame,
  linkNow,
  namesTaken,
} from "./store.js";
import { counted } from "./text.js";

/**
 * A link's files, and which of their flights to show, see shownIn of link.js.
 *
 * @typedef {{ sources: Source[], shown: number }} Brought
 */

/**
 * What the pilot is asked about, null for nothing: a link's files, or one of
 * the last flights.
 *
 * @type {Brought | { last: LastFlight } | null}
 */
let waiting = null;
/** Whether a link is being opened. */
let isOpening = false;
/** Done once a link is open, and the tab kept: one after the other. */
let turn = /** @type {Promise<unknown>} */ (Promise.resolve());
/** How many links are to be opened by then. */
let links = 0;
/** What names the link opened last by this page had, see openAlready. */
let namesBefore = /** @type {Uint8Array[]} */ ([]);

/**
 * @param {App} app
 * @param {() => Promise<void>} act
 */
function inTurn(app, act) {
  const done = turn.then(act).finally(() => {
    isOpening = false;
    app.draw();
  });
  // The next one goes on where this fails, which watchErrors tells.
  turn = done.catch(() => {});
  return done;
}

/** Whether the tab is about to be one of a link, or may be. */
export const isLinkComing = () => links > 0;

/**
 * Opens the files of the page's address, see link.js, or asks first.
 *
 * @param {App} app
 * @param {string} hash
 */
export function openLinked(app, hash) {
  let sources = /** @type {Source[]} */ ([]);
  let shown = 0;
  /** @type {unknown} */
  let wrong;
  try {
    sources = filesOf(hash);
    shown = shownIn(hash);
  } catch (error) {
    wrong = error;
  }
  app.closeSheet();
  if (sources.length > 0) {
    links++;
    void inTurn(app, () =>
      open(app, { sources, shown }, false).finally(() => links--),
    );
  } else {
    app.tell(notWhole(hash, wrong));
  }
}

/**
 * @param {App} app
 * @param {Brought} link
 * @param {boolean} isAsked whether the pilot said that they are to be opened
 */
async function open(app, { sources, shown }, isAsked) {
  const busy = openingOf(sources);
  waiting = null;
  isOpening = true;
  app.wait(busy);
  app.draw();
  // Where the Go part didn't start app.js says so.
  const already = isAsked
    ? null
    : await openAlready(app, sources).catch(() => null);
  const opening = already
    ? undefined
    : await app
        .openLinked(sources, isAsked, (done) => app.wait(busy, done))
        .then((files) =>
          files?.opened.length ? openAsKept(app, files) : files,
        )
        // The Go part didn't start, which app.js says.
        .catch(() => undefined);
  if (app.state.busy === busy) {
    app.wait("");
  }
  if (already) {
    const flights = openOf(app, already).flatMap((file) => file.flights);
    const flight = flights[shown - 1] ?? flights[0];
    app.go(flight ? "plan" : "aircraft", flight ? { flight } : undefined);
  } else if (opening === null) {
    ask(app, { sources, shown });
  } else if (opening) {
    app.state.notice = null;
    namesBefore = await namesOf(sources);
    showOpened(app, opening, { isLinked: true, shown });
  }
}

/**
 * The files open that are those of a link, null where it brings another one:
 * the same contents, and no names but those of the link before.
 *
 * @param {App} app
 * @param {Source[]} sources
 */
async function openAlready(app, sources) {
  await app.ready();
  const open = app.state.list.files.flatMap(({ id }) => {
    const { bytes } = app.contentOf(id) ?? {};
    return bytes ? { id, bytes } : [];
  });
  const known = [...open, ...namesBefore.map((bytes) => ({ id: "", bytes }))];
  const its = [];
  for (const { read, size } of sources) {
    const like = known.filter(({ bytes }) => bytes.length === size);
    // Not one unpacked for nothing.
    const bytes = like.length > 0 && (await read().catch(() => null));
    const same = like.find((one) => bytes && isSame(one.bytes, bytes));
    if (!same) {
      return null;
    }
    its.push(same.id);
  }
  const files = its.filter(Boolean);
  return files.length > 0 ? files : null;
}

/**
 * The contents of a link's files of names, which stay open as no file.
 *
 * @param {Source[]} sources
 */
const namesOf = (sources) =>
  Promise.all(
    sources
      .filter(({ name, size }) => /\.gpx$/i.test(name) && size <= MOST)
      .map(({ read }) => read().catch(() => new Uint8Array())),
  );

/**
 * @param {App} app
 * @param {NonNullable<typeof waiting>} what
 */
function ask(app, what) {
  waiting = what;
  app.draw();
  const box = document.querySelector(".told.linked");
  if (box instanceof HTMLElement) {
    // Else the next draw scrolls back to what has the focus, see watchKeys.
    box.tabIndex = -1;
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Opens one of the last flights, once a link that is on its way is open: then it
 * asks first, as in any link's tab.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
export const tapLast = (app, last) =>
  void inTurn(app, async () =>
    isByLink() ? askLast(app, last) : openLast(app, last),
  );

/**
 * Asks whether one of the last flights is to be opened in the place of all
 * that a link's tab has.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
function askLast(app, last) {
  if (hasNothing(app)) {
    void leaveFor(app, last);
  } else {
    ask(app, { last });
  }
}

/** Whether nothing would be lost with the tab. */
const hasNothing = (/** @type {App} */ { isReopening, state: { list } }) =>
  !isReopening && list.files.length === 0 && !hasAside();

/**
 * Has the page begin anew without the link, for one of the last flights: so
 * nothing of the link is left in the Go part either. But not for one that isn't
 * kept any more, as another tab may have forgotten it.
 *
 * @param {App} app
 * @param {LastFlight} last
 */
async function leaveFor(app, last) {
  settleTaps();
  // It waits for one just forgotten that is still on its way.
  if (await wholeOf(last.id)) {
    dropTab(last.id);
    location.reload();
  } else {
    missLast(last.id);
    app.tell(notHere(last));
  }
}

/**
 * The versions that gave way to those of the link's tab so far, and which link
 * that is: where the browser kept only a part, the next tap goes on.
 */
const gone = { link: "", older: /** @type {Older[]} */ ([]) };

/**
 * Has the browser keep all that is open in the tab, as if the pilot opened it
 * by hand: but where that takes more than the notice said, nothing more is kept,
 * and it is said anew.
 *
 * @param {App} app
 */
async function keep(app) {
  const { words, allowed } = standing;
  const link = linkNow();
  await inTurn(app, async () => {
    // Else there is nothing to keep yet.
    await app.ready();
    if (linkNow() !== link || !allowed) {
      return;
    }
    // Another tab may have changed what is kept.
    await recallLast(app);
    if (unkept(app).words !== words) {
      return;
    }
    allowed.isExceeded = false;
    if (gone.link !== link) {
      Object.assign(gone, { link, older: [] });
    }
    const missing = await keepOpened(app, allowed, gone.older);
    if (!missing) {
      app.state.notice = newVersions(app, gone.older) ?? app.state.notice;
      return;
    }
    await recallLast(app);
    // Where the notice says something else by now that is why.
    if (!allowed.isExceeded || unkept(app).words === words) {
      app.state.notice = notKept(missing);
    }
  }).catch(() => {
    // The Go part didn't start, which app.js says.
  });
}

/** What of the tab isn't kept where that is all of it, see keepOpened. */
const ALL = "it";

/** @type {(what: string) => Notice} */
const notKept = (what) => ({
  lines: [`This browser didn't keep ${what}.`],
  more:
    what === ALL
      ? "It may have no room left, or keep nothing in a private window. It is open until you close the tab."
      : "It may have no room left. Tap Keep to try again.",
  ways: [],
});

// ---- What stands above the page

/** The notice that stands there, and the words it is of. */
const standing = {
  words: "",
  notice: /** @type {Notice | null} */ (null),
  /** What Keep may take by it, null where it has no such button. */
  allowed: /** @type {Allowance | null} */ (null),
};

/**
 * What there is to say of a link for as long as it is so, wherever the pilot
 * goes on the page, null for nothing: the same object while it says the same.
 *
 * @param {App} app
 * @returns {Notice | null}
 */
export function linkNotice(app) {
  const { words, make, allowed = null } = saidNow(app);
  if (words !== standing.words) {
    // The second of two quick taps isn't for a button that wasn't there.
    settleTaps();
    Object.assign(standing, { words, allowed, notice: make() });
  }
  return standing.notice;
}

/**
 * @typedef {{
 *   words: string,
 *   make: () => Notice | null,
 *   allowed?: Allowance,
 * }} Said
 */

/**
 * @param {App} app
 * @returns {Said}
 */
function saidNow(app) {
  if (waiting && "last" in waiting && keptLast() && !isHere(waiting.last)) {
    // It was forgotten since.
    waiting = null;
  }
  if (waiting) {
    return question(app, waiting);
  }
  // Not over the example, nor on the start page while it is open behind that:
  // then the list is of the example.
  const isListed = app.isOwn || app.state.list.files.length === 0;
  const isIts = app.isReopening || (isListed && !hasNothing(app));
  return linkNow() !== "" && isIts && !isOpening
    ? unkept(app)
    : { words: "", make: () => null };
}

/** The most files of a link, or flights, to name. */
const NAMED = 2;

/** The most letters of a name that a link gives. */
const LETTERS = 40;

/** @param {string} name */
const short = (name) =>
  name.length > LETTERS ? `${name.slice(0, LETTERS)}…` : name;

/**
 * Whether to open a link's files, or a last flight, as they would take the
 * place of others.
 *
 * @param {App} app
 * @param {NonNullable<typeof waiting>} what
 * @returns {Said}
 */
function question(app, what) {
  const isLost = linkNow() !== "" || !areKept(app.state.list);
  /** @type {(string | [string])[]} */
  const asked =
    "last" in what ? ["Open ", [titleOf(what.last)]] : brought(what.sources);
  const line = [...asked, " in place of what is open here?"];
  return {
    words: `${isLost} ${JSON.stringify(line)}`,
    make: () => ({
      isFine: true,
      stays: true,
      lines: [inLine(line)],
      more: isLost ? "What is open here isn't kept on this device." : "",
      ways: [
        {
          label: "Open",
          act() {
            settleTaps();
            // By now it may be about another one that is called the same.
            if (waiting && "last" in waiting) {
              void leaveFor(app, waiting.last);
            } else if (waiting) {
              const link = waiting;
              void inTurn(app, () => open(app, link, true));
            }
          },
        },
        {
          label: "Not now",
          act() {
            waiting = null;
            app.draw();
          },
        },
      ],
    }),
  };
}

/**
 * What a link brings, as the question has it.
 *
 * @param {Source[]} sources
 * @returns {(string | [string])[]}
 */
function brought(sources) {
  const routes = sources.filter(({ name }) => /\.flightplan$/i.test(name));
  const named = (routes.length > 0 ? routes : sources).map(({ name }) =>
    name.replace(/\.flightplan$/i, ""),
  );
  const it = sources.length === 1 || named.length === 1 ? "it" : "them";
  /** @type {(string | [string])[]} */
  const what =
    named.length > NAMED
      ? [counted(named.length, routes.length > 0 ? "route" : "file")]
      : named.flatMap((name, i) => [i > 0 ? " and " : "", [short(name)]]);
  return ["A link brings ", ...what, `. Open ${it}`];
}

/**
 * That nothing of the tab is kept, and what of the pilot's goes where they
 * keep it: Keep may take that, and no more.
 *
 * @param {App} app
 * @returns {Said}
 */
function unkept(app) {
  const line = "This tab is from a link and isn't kept.";
  const keepIt = { label: "Keep", act: () => void keep(app) };
  if (!app.isReady || !keptLast()) {
    // What it would take shows only then.
    return {
      words: "waits",
      make: () => ({
        ...{ isFine: true, stays: true, lines: [line], more: "" },
        ways: [{ ...keepIt, isWaiting: true }],
      }),
    };
  }
  const { older, lost, left, ids } = takenByTab(app);
  const crafts = newerInTab(app).flatMap(({ kept }) => kept ?? []);
  const names = namesTaken();
  const replaced = [
    ...older.map(({ name }) => short(name)),
    ...crafts.map(({ name, registration }) => registration || name),
  ];
  const said = [
    replaced.length > 0 && [
      "Keep also replaces your ",
      ...these([...new Set(replaced)], Infinity),
      " with what is in this tab.",
    ],
    lost.length > 0 && [
      `Your oldest ${lost.length === 1 ? "flight gives" : "flights give"} way: `,
      ...these(lost.map(titleOf), NAMED),
      ".",
    ],
    left.length > 0 && [
      "Keep has no room for ",
      ...these(left.map(titleOf), NAMED),
      " of this tab.",
    ],
    names > 0 && [
      "Keep also takes its names of waypoints for all your routes",
      names > 1 ? ", in place of some of yours." : ".",
    ],
  ].filter((one) => one !== false);
  const stored = crafts.map(({ id }) => app.storedName(id));
  const more = said.flatMap((one, i) => (i > 0 ? [" ", ...one] : one));
  return {
    // Also which they are: two flights may be called the same.
    words: `unkept ${JSON.stringify([more, ids, stored])}`,
    allowed: {
      flights: new Set(ids),
      aircraft: new Set(stored),
      names,
      isExceeded: false,
    },
    make: () => ({
      ...{ isFine: true, stays: true, lines: [line], ways: [keepIt] },
      more: more.length > 0 ? inLine(more) : "",
    }),
  };
}

/**
 * Some names in a sentence, each in brackets, and how many more there are where
 * there are more than one over most.
 *
 * @param {string[]} names
 * @param {number} most
 * @returns {(string | [string])[]}
 */
function these(names, most) {
  const isMany = names.length > most + 1;
  /** @type {(string | [string])[]} */
  const all = (isMany ? names.slice(0, most) : names).map((name) => [name]);
  if (isMany) {
    all.push(`${names.length - most} more`);
  }
  return all.flatMap((one, i) => {
    const between = i === all.length - 1 ? " and " : ", ";
    return i > 0 ? [between, one] : [one];
  });
}

/**
 * A line of which what stands in brackets is a name, which stays on one line.
 *
 * @param {(string | [string])[]} line
 * @returns {Child}
 */
const inLine = (line) =>
  line.map((one) => (Array.isArray(one) ? nb(one[0]) : one));
