/**
 * The import of the pilot's latest SimBrief plan: who they are, the one
 * request, and what may go wrong, each with a way on.
 *
 * The page asks SimBrief on a tap only, once for each: it wants no app to
 * ask by itself. It doesn't promise that a page of another site may read
 * its answer either, so after a failure the plan can also come as a file,
 * which the pilot saves from the same address.
 */

/** @import { App } from "./types.d.ts" */
/** @import { Planner } from "./planner.js" */
/** @import { Child } from "./dom.js" */
/** @import { FetchCode } from "./fetch.js" */
/** @import { Problem } from "../planner.d.ts" */

import { h } from "./dom.js";
import { FetchFailure, STOPPED, answerOf } from "./fetch.js";
import { showOpened } from "./files.js";
import { settleTaps } from "./frame.js";
import { LoadError } from "./load.js";
import { button, dot, fileLink, link, nb } from "./parts.js";
import { CallError } from "./planner.js";
import { isByLink, keepUser, keptUser } from "./store.js";
import { inBrackets } from "./text.js";

/** SimBrief's page where a plan is made. */
const SIMBRIEF = "https://dispatch.simbrief.com/";

/**
 * Why there is no plan.
 *
 * @typedef {object} Failure
 * @property {Problem["code"] | FetchCode | "no-user"} code
 * @property {string} detail what else is known of it, "" for nothing
 */

/** Where the import is, for as long as the page is open. */
const importing = {
  /** @type {"idle" | "form" | "busy" | "failed"} */
  stage: "idle",
  /** Who to ask for, as typed. */
  user: "",
  /** Whether to remember them on this device. */
  remember: true,
  /** @type {Failure | null} */
  failure: null,
  /** What was asked, for the pilot to open it themselves, "" for nothing. */
  url: "",
  /** Ends the request under way. */
  stop: () => {},
};

/** Whether there is more to show than the button: the form, or a failure. */
export const importAsks = () => importing.stage !== "idle";

/** Whether SimBrief is being asked. */
export const isImporting = () => importing.stage === "busy";

/**
 * Imports the latest plan, in a tap: asks who the pilot is where that isn't
 * known, else SimBrief at once. It does nothing while one is on its way.
 *
 * @param {App} app
 */
export function importLatest(app) {
  if (importing.stage === "busy") {
    show(app);
    return;
  }
  const { name, isTicked } = keptUser();
  importing.failure = null;
  // It is of another way in, e.g. a file that couldn't be read.
  app.state.notice = null;
  if (name) {
    importing.user = name;
    importing.remember = isTicked;
    void ask(app);
    return;
  }
  importing.stage = "form";
  show(app);
}

/**
 * What importLatest shows on the start page, null for its button.
 *
 * @param {App} app
 */
export const importPart = (app) => (importAsks() ? panel(app) : null);

/**
 * Shows the import where the pilot is: the start page has its place for it,
 * the others open a sheet.
 *
 * @param {App} app
 */
function show(app) {
  settleTaps();
  if (app.state.page === "start") {
    app.draw();
  } else {
    app.sheet(
      "Import from SimBrief",
      () =>
        h(
          "div",
          { class: "panel" },
          h("h2", null, "Import from SimBrief"),
          panel(app),
        ),
      () => {
        importing.stop();
        rest();
      },
    );
  }
  // What to do next, also for a screen reader and the phone's keyboard.
  const next = document.querySelector("#simbrief-user, .ask [data-do]");
  if (next instanceof HTMLElement) {
    // Safari leaves a field behind the keyboard that it mustn't scroll to.
    next.focus({ preventScroll: next.matches("[data-do]") });
    next.closest(".ask")?.scrollIntoView({ block: "nearest" });
  }
}

/** Back to the button alone. */
function rest() {
  importing.stage = "idle";
  importing.failure = null;
}

/** The same once the pilot went on, but not while SimBrief is asked. */
export function endImport() {
  if (importing.stage !== "busy") {
    rest();
  }
}

/**
 * Asks SimBrief, and opens what it answers: the plan, or, asked for on the
 * aircraft page, that again.
 *
 * @param {App} app
 */
async function ask(app) {
  const from = app.state.page;
  // Before all that takes a while, so that the pilot can stop it at once.
  const stop = new AbortController();
  importing.stop = () => stop.abort(STOPPED);
  importing.stage = "busy";
  importing.failure = null;
  importing.url = "";
  // While SimBrief answers, which it doesn't without a connection.
  if (navigator.onLine) {
    app.fetchNames();
  }
  show(app);
  try {
    const planner = await app.ready();
    stop.signal.throwIfAborted();
    const { url, user } = planner.ask("simbriefRequest", {
      user: importing.user,
    });
    importing.url = url;
    const { status, bytes } = await answerOf(url, stop);
    const open = (/** @type {Planner} */ go) =>
      go.ask("simbriefAnswer", { status }, bytes);
    if (status !== 200) {
      // It throws: an answer that is no plan is told at once.
      open(planner);
    }
    const opening = await app.open([
      {
        name: "",
        size: bytes.length,
        // Other files may be opened before it: until then it can be stopped.
        read: async () => {
          stop.signal.throwIfAborted();
          return bytes;
        },
        open,
      },
    ]);
    const [wrong] = opening.wrong;
    if (wrong) {
      throw wrong.problem ? new CallError(wrong.problem) : STOPPED;
    }
    // Only one SimBrief knows, so not a slip of the finger.
    keepUser(user, importing.remember);
    rest();
    app.closeSheet();
    // Asked for there, it is for its aircraft: beside SkyDemon's, or the
    // one only SimBrief has.
    showOpened(app, opening, { forAircraft: from === "aircraft" });
  } catch (error) {
    if (error instanceof LoadError) {
      // The Go part's, which app.js says.
      rest();
      app.closeSheet();
      app.draw();
    } else if (error !== STOPPED) {
      fail(app, failureOf(error));
    }
  }
}

/**
 * Says what went wrong, where the pilot is.
 *
 * @param {App} app
 * @param {Failure} failure
 */
function fail(app, failure) {
  if (failure.code === "simbrief-no-plan") {
    // SimBrief knows them, so they needn't be typed again.
    keepUser(importing.user.trim(), importing.remember);
  }
  importing.stage = "failed";
  importing.failure = failure;
  show(app);
}

/**
 * What went wrong, of an error on the way.
 *
 * @param {unknown} error
 * @returns {Failure}
 */
function failureOf(error) {
  if (error instanceof FetchFailure) {
    return { code: error.code, detail: "" };
  }
  if (error instanceof CallError) {
    return { code: error.problem.code, detail: error.problem.detail };
  }
  return { code: "internal", detail: String(error) };
}

// ---- What is shown

/**
 * What a failure says.
 *
 * @typedef {object} Words
 * @property {Child} text what went wrong
 * @property {string} more what to do about it
 * @property {boolean} [who] whether another user name may help
 * @property {boolean} [plan] whether a plan must be made first
 * @property {boolean} [file] whether SimBrief's address shows the plan all
 *   the same, for the pilot to save it as a file
 * @property {boolean} [none] whether there is no plan, so no file of it
 */

/**
 * @param {Failure} failure
 * @returns {Words}
 */
function wordsOf({ code, detail }) {
  const user = nb(importing.user.trim());
  switch (code) {
    case "offline":
      return {
        text: "No connection.",
        more: "SimBrief needs one, SkyDemon files open without.",
      };
    case "late":
      return {
        text: "SimBrief doesn't answer.",
        more: "Try again in a minute.",
        file: true,
      };
    case "unreachable":
      return {
        text: "SimBrief can't be reached from this page.",
        more: "It may be down, or a blocker in this browser keeps the page from it.",
        file: true,
      };
    case "no-user":
      return {
        text: "Type your SimBrief user name first.",
        more: "",
        who: true,
        none: true,
      };
    case "simbrief-user":
      return {
        text: "That can't be a SimBrief user name.",
        more: "It has letters, digits, dots, dashes and underscores only.",
        who: true,
      };
    case "simbrief-unknown-user":
      return {
        text: ["SimBrief doesn't know ", user, "."],
        more: "Check the user name, or take your pilot ID, the number in your SimBrief account.",
        who: true,
        none: true,
      };
    case "simbrief-no-plan":
      return {
        text: ["SimBrief has no plan of ", user, " yet."],
        more: "Generate one there, then import it here.",
        who: true,
        plan: true,
        none: true,
      };
    case "simbrief-refused":
      return {
        text: "SimBrief refused.",
        more: `Wait some minutes, then try again.${inBrackets(detail)}`,
        file: true,
      };
    case "too-large":
      return {
        text: "SimBrief's plan is too large to open here.",
        more: "Generate a simpler one there, then import it here.",
        plan: true,
      };
    case "simbrief-answer":
      return {
        text: "SimBrief's plan can't be read.",
        more: "It may be busy: try again in a minute, or generate the plan again.",
        plan: true,
        file: true,
      };
    default:
      return {
        text: "The plan couldn't be opened.",
        more: `Reload the page and try again.${inBrackets(detail)}`,
      };
  }
}

/**
 * What stands in the place of the import's button.
 *
 * @param {App} app
 */
function panel(app) {
  if (importing.stage === "busy") {
    return h(
      "div",
      { class: "ask", role: "status" },
      h(
        "p",
        { class: "asking" },
        "Asking SimBrief for ",
        nb(importing.user),
        "…",
      ),
      link("import-stop", "Stop", () => {
        importing.stop();
        // The form, as it may have asked for somebody else's.
        importing.stage = "form";
        show(app);
      }),
    );
  }
  const words = importing.failure ? wordsOf(importing.failure) : null;
  return h(
    "form",
    {
      class: "ask",
      novalidate: true,
      /** @param {Event} event */
      onsubmit: (event) => {
        event.preventDefault();
        if (importing.user.trim() === "") {
          fail(app, { code: "no-user", detail: "" });
          return;
        }
        void ask(app);
      },
    },
    words && said(words),
    (!words || words.who) && whoFields(),
    h(
      "button",
      { class: "btn main", type: "submit", "data-do": "import-go" },
      h(
        "span",
        null,
        words && importing.failure?.code !== "no-user" ? "Try again" : "Import",
      ),
    ),
    words?.plan &&
      button("open-simbrief", "Open SimBrief", () => {}, {
        small: "in a new tab",
        href: SIMBRIEF,
      }),
    words && !words.none && asFile(words),
    // A sheet has its own way out.
    app.state.page === "start" &&
      link("import-cancel", "Cancel", () => {
        rest();
        app.draw();
      }),
  );
}

/** @param {Words} words */
const said = ({ text, more }) =>
  h(
    "div",
    { class: "said", role: "alert" },
    h("p", null, dot(), h("span", null, text)),
    more && h("p", { class: "then" }, more),
  );

/** Who the pilot is at SimBrief, and whether to remember it. */
const whoFields = () => [
  h("label", { for: "simbrief-user" }, "SimBrief user name or pilot ID"),
  h("input", {
    type: "text",
    id: "simbrief-user",
    autocomplete: "username",
    autocapitalize: "off",
    autocorrect: "off",
    spellcheck: "false",
    required: true,
    value: importing.user,
    /** @param {Event} event */
    oninput: (event) => {
      importing.user = /** @type {HTMLInputElement} */ (event.target).value;
    },
  }),
  h(
    "label",
    { class: "chk" },
    h("input", {
      type: "checkbox",
      id: "simbrief-remember",
      checked: importing.remember,
      /** @param {Event} event */
      onchange: (event) => {
        importing.remember = /** @type {HTMLInputElement} */ (
          event.target
        ).checked;
      },
    }),
    isByLink()
      ? "Remember it on this device once you tap Keep"
      : "Remember it on this device",
  ),
];

/**
 * The way without the page's own request: the plan as a file.
 *
 * @param {Words} words
 */
function asFile({ file }) {
  const pick = fileLink("import-file", "Open the plan as a file");
  if (!file || !importing.url) {
    return h("div", { class: "by-file" }, pick);
  }
  return h(
    "div",
    { class: "by-file" },
    h(
      "p",
      { class: "fine" },
      "Or ",
      h(
        "a",
        {
          href: importing.url,
          target: "_blank",
          rel: "noopener noreferrer",
          "data-do": "import-address",
        },
        "show it in a new tab",
      ),
      ", save that page, and open it here.",
    ),
    pick,
  );
}
