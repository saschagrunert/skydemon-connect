/**
 * The route as text, on the start page: two airfields, for the direct line
 * between them, to see about what it takes before SkyDemon has a route, or all
 * of a route, typed or as another program has it, such as Navigraph Charts or a
 * flight plan. It is opened in an aircraft kept on this device, or in a ready-made
 * one for the simulator, as a pilot without SkyDemon has none. The Go part
 * reads the text and makes a file of it, as of a way back, so it is kept and
 * closed as any other. The page says what it read before it opens that, and
 * which words it left out, as nobody would see afterwards that a point is
 * missing. It isn't planned around airspace: that stands here, and as a note
 * with the flight, see Route.direct and Route.pasted. A link may bring the text,
 * see link.js: then it stands here as if the pilot had pasted it.
 */

/** @import { RouteText } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { usualCountry } from "./country.js";
import { find, h, refill } from "./dom.js";
import { tellMistake } from "./load.js";
import { goToMade, hasCraft, openMade, writeCraft } from "./made.js";
import { dot } from "./parts.js";
import { readAs, rowsOf, unknownAs, wrongOf } from "./pastewords.js";
import { Suggestions } from "./suggest.js";

/** How long nobody types until the text is read, in ms. */
const PAUSE = 250;

/** What the pilot has typed or pasted, for as long as the page is open. */
const paste = {
  text: "",
  /** What the page read in that, null until it did. */
  read: /** @type {RouteText | null} */ (null),
  /** What is wrong with it, once wanted, "" for nothing. */
  wrong: "",
  /** Whether the field was used: the rest of the form is there from then on. */
  isUsed: false,
  isBusy: false,
};

/** The form, once made: it stays, as a finger may be in it. */
let form = /** @type {HTMLFormElement | null} */ (null);
let points = /** @type {Suggestions | null} */ (null);
let pause = 0;

/**
 * The form for the start page, null until it is known which aircraft are here.
 *
 * @param {App} app
 */
export function pastePart(app) {
  if (hasCraft(app) === null) {
    return null;
  }
  form ??= made(app);
  write(app, form);
  return form;
}

/** @param {App} app */
function made(app) {
  const suggestions = new Suggestions(
    "paste-points",
    () => fieldOf(form ?? document),
    async (before, after) =>
      (await app.named()).ask("suggest", {
        before,
        after,
        country: usualCountry(),
      }).found,
    (text) => type(app, text),
  );
  points = suggestions;
  return /** @type {HTMLFormElement} */ (
    h(
      "form",
      {
        class: "quick",
        "aria-label": "Route as text",
        onfocusin: () => void use(app),
        /** @param {Event} event */
        onsubmit: (event) => {
          event.preventDefault();
          void fly(app);
        },
      },
      h("p", { class: "without" }, "No SkyDemon? Type a route"),
      h("textarea", {
        id: "paste-text",
        "aria-label": "Route, e.g. EDKB EDFE or EDKB TAU EDFE",
        "aria-describedby": "paste-is paste-unknown",
        "aria-autocomplete": "list",
        "aria-controls": suggestions.element.id,
        placeholder: "Route, e.g. EDKB EDFE",
        rows: 1,
        autocomplete: "off",
        autocapitalize: "characters",
        autocorrect: "off",
        spellcheck: "false",
        enterkeyhint: "go",
        /** @param {Event} event */
        oninput: (event) => {
          type(app, /** @type {HTMLTextAreaElement} */ (event.target).value);
          suggestions.typed(event);
        },
        onblur: () => suggestions.close(),
        /** @param {KeyboardEvent} event */
        onkeydown: (event) => {
          if (suggestions.key(event)) {
            event.preventDefault();
          } else if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            void fly(app);
          }
        },
      }),
      h(
        "button",
        { class: "btn", type: "submit", "data-do": "paste" },
        h("span", null, "Plan route"),
      ),
      suggestions.element,
      h("p", { class: "is", id: "paste-is", role: "status" }),
      h("p", { class: "is wrong", id: "paste-unknown", role: "status" }),
      h(
        "div",
        { class: "more" },
        h("div", { class: "in" }),
        h("p", { class: "fine sim" }, dot("open"), h("span", null, "Sim only")),
        h(
          "p",
          { class: "fine check" },
          dot("open"),
          h("span", null, "Check its airspace"),
        ),
      ),
    )
  );
}

/**
 * Writes what may have changed.
 *
 * @param {App} app
 * @param {HTMLFormElement} form
 */
function write(app, form) {
  const { text, read, wrong } = paste;
  const unknown = read && !wrong ? unknownAs(read) : "";
  const field = fieldOf(form);
  if (field.value !== text) {
    field.value = text;
  }
  field.rows = rowsOf(text);
  field.setAttribute("aria-invalid", String(wrong !== ""));
  const place = find("#paste-is", form);
  place.classList.toggle("wrong", wrong !== "");
  refill(place, wrong || (read && readAs(read)) || null);
  refill(find("#paste-unknown", form), unknown || null);
  form.classList.toggle("touched", paste.isUsed);
  form.classList.toggle("ready", hasCraft(app) === false);
  form.classList.toggle("own", hasCraft(app) === true);
  writeCraft(app, find(".in", form));
}

/** @param {ParentNode} form */
const fieldOf = (form) =>
  /** @type {HTMLTextAreaElement} */ (find("#paste-text", form));

/**
 * Has the pilot's own aircraft there as soon as the field is used: an example
 * open behind the start page is closed by that.
 *
 * @param {App} app
 */
async function use(app) {
  if (paste.isUsed && app.isOwn) {
    return;
  }
  paste.isUsed = true;
  app.fetchNames();
  app.draw();
  await app.own().catch(tellMistake);
  app.draw();
}

/**
 * Has the route of a link in the field, for the pilot to open: nothing else
 * comes of a link.
 *
 * @param {App} app
 * @param {string} text
 */
export async function takeRoute(app, text) {
  app.closeSheet();
  if (app.state.page !== "start") {
    app.go("start");
  }
  type(app, text);
  await use(app);
  form?.querySelector("button")?.focus();
}

/**
 * Takes what is typed or pasted, and reads it once that is over.
 *
 * @param {App} app
 * @param {string} text
 */
function type(app, text) {
  paste.text = text;
  paste.read = null;
  paste.wrong = "";
  app.draw();
  clearTimeout(pause);
  pause = window.setTimeout(() => {
    // A failure is told once the pilot wants the flight.
    void look(app).then(
      () => app.draw(),
      () => {},
    );
  }, PAUSE);
}

/**
 * Reads the text, which may have changed until the airfields are there.
 *
 * @param {App} app
 */
async function look(app) {
  const planner = await app.named();
  const { text } = paste;
  paste.read = text.trim() === "" ? null : planner.ask("routeText", { text });
  return planner;
}

/**
 * Makes the flight and goes there. Words left out that the page hasn't shown
 * yet stop it once: another tap opens the route without them.
 *
 * @param {App} app
 */
async function fly(app) {
  if (paste.isBusy) {
    return;
  }
  clearTimeout(pause);
  points?.close();
  paste.isBusy = true;
  const isSeen = paste.read !== null;
  const isThere = await goToMade(app, {
    busy: "Planning the route",
    open: async () => {
      const planner = await look(app);
      const { text, read } = paste;
      paste.wrong = wrongOf(read);
      const isNew = !isSeen && (read?.unknown.length ?? 0) > 0;
      return paste.wrong || isNew ? "" : openMade(app, planner, text);
    },
    onBadCall: () => {
      paste.wrong = "Too near for a flight";
    },
    failed: "The route couldn't be planned.",
  });
  paste.isBusy = false;
  if (isThere) {
    Object.assign(paste, { text: "", read: null, wrong: "", isUsed: false });
    return;
  }
  app.draw();
  if (form && paste.wrong) {
    fieldOf(form).focus();
  }
}
