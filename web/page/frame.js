/**
 * What is around every page: the header, the tabs, the bar at a small
 * screen's foot, and the sheet over it all. index.html holds them, so that
 * they stand before the scripts run; this shows in them what the page is.
 */

/** @import { App, PageName, View } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { fill, find } from "./dom.js";
import { link, nb } from "./parts.js";
import { flightOf } from "./picks.js";

/**
 * Shows in the frame which page there is, with its buttons.
 *
 * @param {App} app
 * @param {View} view
 */
export function showFrame(app, view) {
  const { page, list, flight } = app.state;
  const { classList } = document.documentElement;
  // As index.html has it, it is the start page.
  classList.toggle("within", page !== "start");
  classList.toggle("at-plan", page === "plan");
  document.title = view.title
    ? `${view.title}: SkyDemonConnect`
    : "SkyDemonConnect: plan and compare";
  fill(find(".top .from"), view.from);
  for (const tab of document.querySelectorAll(".tab")) {
    const its = page === "aircraft" ? "aircraft" : "plan";
    if (tab.getAttribute("href") === "#" + its) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  }

  const back = page === "start" ? flightOf(list, flight) : null;
  fill(
    find(".top .way"),
    page === "start"
      ? back && link("back", ["Back to ", nb(back.title)], () => app.go("plan"))
      : link("another", "Open another", () => app.go("start")),
  );
  fill(find(".bar .acts"), view.acts);
}

/**
 * Has the header's buttons and the tabs do what they are for.
 *
 * @param {App} app
 * @param {Record<string, () => void>} acts by data-do
 */
export function wireFrame(app, acts) {
  /** @type {Record<string, PageName>} */
  const pages = { "#": "start", "#plan": "plan", "#aircraft": "aircraft" };
  for (const each of document.querySelectorAll(".brand, .tab")) {
    each.addEventListener("click", (event) => {
      const { ctrlKey, metaKey, shiftKey } = /** @type {MouseEvent} */ (event);
      if (ctrlKey || metaKey || shiftKey) {
        return; // In a tab of its own, as the pilot wants it.
      }
      event.preventDefault();
      app.go(pages[each.getAttribute("href") ?? "#"]);
    });
  }
  for (const each of document.querySelectorAll(".top .wide [data-do]")) {
    each.addEventListener("click", () => {
      acts[each.getAttribute("data-do") ?? ""]();
    });
  }
}

// ---- Taps

/** How long after a tap a second one is of the same, ms. */
const TWICE = 600;

let settling = 0;

/**
 * Has the buttons of the bar and of a sheet, which a tap changed, take none
 * for a moment, see style.css: the second of a quick two is for the button
 * that was there, not for the one that came under the finger.
 */
export function settleTaps() {
  const { classList } = document.documentElement;
  classList.add("settling");
  clearTimeout(settling);
  settling = setTimeout(() => classList.remove("settling"), TWICE);
}

const isSettling = () =>
  document.documentElement.classList.contains("settling");

// ---- The sheet

/**
 * The sheet that is open.
 *
 * @type {{ make: () => Child, closed: () => void } | null}
 */
let open = null;

/** @returns {HTMLDialogElement} */
const dialog = () => /** @type {HTMLDialogElement} */ (find("dialog.sheet"));

/** Has the sheet close by Escape, and by a tap beside it. */
export function wireSheet() {
  const box = dialog();
  box.addEventListener("click", (event) => {
    if (event.target === box && !isSettling()) {
      dismiss();
    }
  });
  // Escape, or a phone's Back.
  box.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismiss();
  });
}

/**
 * Opens a sheet, see App.sheet.
 *
 * @param {string} label
 * @param {() => Child} make
 * @param {() => void} [closed]
 */
export function openSheet(label, make, closed = () => {}) {
  const box = dialog();
  open = { make, closed };
  box.setAttribute("aria-label", label);
  drawSheet();
  if (!box.open) {
    box.showModal();
    // Not "Close", the first: what the sheet is comes first.
    box.scrollTop = 0;
    box.focus();
  }
}

/** Makes what the open sheet holds anew. */
export function drawSheet() {
  if (open) {
    fill(dialog(), link("close", "Close", dismiss, "x"), open.make());
  }
}

/** Closes the sheet, as the page itself does. */
export function closeSheet() {
  open = null;
  const box = dialog();
  if (box.open) {
    box.close();
  }
  fill(box);
}

/** Closes the sheet, as the pilot does. */
function dismiss() {
  const closed = open?.closed;
  closeSheet();
  closed?.();
}
