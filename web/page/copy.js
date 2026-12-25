/**
 * To SimBrief: an aircraft's values, copied one after the other, as
 * SimBrief has no file of an aircraft to open. A pilot goes there and back
 * for each, so what was copied is remembered as long as the tab is there.
 */

/** @import { AircraftPage, CopyValue } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { h } from "./dom.js";
import { button, classes, dot, tick } from "./parts.js";
import { keepInTab, keptInTab } from "./store.js";
import { counted, number, zulu } from "./text.js";

/** SimBrief's page with the aircraft the pilot saved there. */
const AIRFRAMES = "https://dispatch.simbrief.com/airframes";

/** @type {Record<CopyValue["what"], string>} */
const NAMES = {
  type: "Type",
  registration: "Registration",
  "empty-weight": "Empty weight",
  "maximum-weight": "Maximum weight",
  "maximum-fuel": "Maximum fuel",
  equipment: "Equipment",
  name: "Name",
};

/** What was copied is kept in this tab under it. */
const COPIED = "copied";

/** What was done with one aircraft's values. */
const progress = {
  /** Aircraft.id of whose. */
  aircraft: "",
  /** @type {CopyValue["what"][]} */
  copied: [],
  /** When SimBrief's page was opened, null if not. */
  opened: /** @type {number | null} */ (null),
  /** What the browser refused to copy. */
  refused: /** @type {CopyValue | null} */ (null),
};

/**
 * What was done with the values of an aircraft: of another one it begins
 * anew, also of the same with other values, whose id differs.
 *
 * @param {string} aircraft
 */
function progressOf(aircraft) {
  if (progress.aircraft !== aircraft) {
    const kept = keptInTab(COPIED);
    const same = kept?.aircraft === aircraft && Array.isArray(kept.copied);
    progress.aircraft = aircraft;
    progress.copied = same ? kept.copied : [];
    progress.opened = null;
    progress.refused = null;
  }
  return progress;
}

/** @param {CopyValue["what"][]} copied */
function setCopied(copied) {
  progress.copied = copied;
  keepInTab(COPIED, { aircraft: progress.aircraft, copied });
}

/** How many values there are to copy, for the button that leads here. */
export const copyCount = (/** @type {AircraftPage} */ { copy }) =>
  `${counted(copy.length, "value")} to copy`;

/**
 * The values, and one large button for the next.
 *
 * @param {App} app
 * @param {AircraftPage} page with SkyDemon's aircraft
 */
export function copyPanel(app, page) {
  const { opened, copied, refused } = progressOf(page.skydemon?.id ?? "");
  const next = page.copy.find(({ what }) => !copied.includes(what));
  const mass = page.copy.find(({ unit }) => unit !== "")?.unit;
  return h(
    "div",
    { class: "panel" },
    h("h2", null, "To SimBrief"),
    h(
      "p",
      { class: "lead" },
      "Open your aircraft in SimBrief, ",
      mass && `set its weights to ${mass}, `,
      "then copy value by value.",
    ),
    button(
      "airframes",
      "Open SimBrief's aircraft page",
      () => {
        progress.opened = Date.now();
        // Once the browser has followed the link, which this makes anew.
        setTimeout(() => app.draw(), 0);
      },
      {
        small:
          opened === null
            ? "in a new tab"
            : `opened ${zulu(opened)} in a new tab`,
        href: AIRFRAMES,
      },
    ),
    h(
      "ul",
      { class: "copy" },
      page.copy.map((value) => {
        const done = copied.includes(value.what);
        return h("li", null, valueRow(app, value, done, value === next));
      }),
    ),
    next
      ? button("copy-next", `Copy ${shown(next)}`, copier(app, next), {
          main: true,
          class: "stay",
          small: `${NAMES[next.what].toLowerCase()}, ${
            page.copy.indexOf(next) + 1
          } of ${page.copy.length}`,
        })
      : [
          h(
            "div",
            { class: "done", role: "status" },
            h(
              "p",
              null,
              tick(),
              h("span", null, `All ${page.copy.length} copied`),
            ),
          ),
          button("copy-next", "Start again", () => {
            setCopied([]);
            app.draw();
          }),
        ],
    h(
      "p",
      { class: "fine", "aria-live": "polite" },
      refused
        ? [
            dot(),
            "Not copied: your browser didn't allow it. ",
            `Type ${refused.text}.`,
          ]
        : "SimBrief plans with its own " +
            (page.skydemon?.type || "aircraft") +
            ", so its time and fuel differ from SkyDemon's.",
    ),
  );
}

/**
 * @param {App} app
 * @param {CopyValue} value
 * @param {boolean} done
 * @param {boolean} next
 */
const valueRow = (app, value, done, next) =>
  h(
    "button",
    {
      type: "button",
      class: classes(done && "did", next && "next"),
      "data-do": "copy-" + value.what,
      onclick: copier(app, value),
    },
    h("span", { class: "k" }, NAMES[value.what]),
    h("b", null, shown(value)),
    h(
      "span",
      { class: "c" },
      done
        ? [tick(), h("span", { class: "sr" }, "Copied")]
        : next
          ? "Next"
          : "Copy",
    ),
  );

/**
 * A value as the page shows it: a weight as the others of the page, where
 * SimBrief's field takes its digits alone.
 *
 * @param {CopyValue} value
 */
const shown = ({ text, unit }) =>
  unit === "" ? text : `${number(Number(text))}\u00a0${unit}`;

/**
 * What a tap on a value does.
 *
 * @param {App} app
 * @param {CopyValue} value
 */
const copier = (app, value) => async () => {
  const done = await toClipboard(value.text);
  if (done && !progress.copied.includes(value.what)) {
    setCopied([...progress.copied, value.what]);
  }
  progress.refused = done ? null : value;
  app.draw();
};

/**
 * Copies a text, in a tap. It returns whether the clipboard has it.
 *
 * @param {string} text
 */
async function toClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copySelected(text);
  }
}

/**
 * Copies a text as a pilot would by hand, for a browser that refuses the
 * other way: it takes what is selected.
 *
 * @param {string} text
 */
function copySelected(text) {
  const field = h("textarea", { class: "sr", readonly: true }, text);
  // Within an open sheet: nothing outside of it can be selected.
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
