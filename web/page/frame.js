/**
 * What is around every page: the header, the tabs, the bar at a small
 * screen's foot, and the sheet over it all. index.html holds them but for
 * the sheet, so that they stand before the scripts run; this shows in them
 * what the page is. An extension may have taken one away: the page does
 * without it.
 */

/** @import { App, PageName, View } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { clamp } from "../draw/geometry.js";
import { fill, h, refill } from "./dom.js";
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
  document.title = view.title
    ? `${view.title}: SkyDemonConnect`
    : "SkyDemonConnect: plan and compare";
  fillAny(".top .from", view.from);
  const open = flightOf(list, flight);
  for (const tab of document.querySelectorAll(".tab")) {
    const its = pageOf(tab);
    // A big screen has no tab for the start page: it is where Plan begins.
    const isBar = tab.closest(".bar") !== null;
    if (its === page || (!isBar && its === "plan" && page === "start")) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
    // Without a flight there is no plan to go to.
    const isEmpty = isBar && its === "plan" && list.flights.length === 0;
    if (isEmpty) {
      tab.setAttribute("aria-disabled", "true");
    } else {
      tab.removeAttribute("aria-disabled");
    }
  }

  fillAny(
    ".top .way",
    page === "start" &&
      open &&
      link("back", ["Back to ", nb(open.title)], () => {
        settleTaps();
        app.go("plan");
      }),
  );
  fillAny(".bar .acts", view.acts);
  // A landmark as long as it holds something: a screen reader finds the
  // buttons at a small screen's foot by it, as it finds the pages.
  const acts = document.querySelector(".bar .acts");
  if (acts?.hasChildNodes()) {
    acts.setAttribute("role", "region");
    acts.setAttribute("aria-label", "Actions");
  } else {
    acts?.removeAttribute("role");
    acts?.removeAttribute("aria-label");
  }
}

/**
 * Fills the element a selector finds, if there is one.
 *
 * @param {string} selector
 * @param {Child} child
 */
function fillAny(selector, child) {
  const found = document.querySelector(selector);
  if (found) {
    fill(found, child);
  }
}

/** @type {Record<string, PageName>} */
const PAGES = { "#": "start", "#plan": "plan", "#aircraft": "aircraft" };

/**
 * Where a tab, or the page's name in the header, leads.
 *
 * @param {Element} tab
 */
const pageOf = (tab) => PAGES[tab.getAttribute("href") ?? "#"];

/**
 * Has the header's button for the import and the tabs do what they are for.
 *
 * @param {App} app
 * @param {() => void} onImport
 */
export function wireFrame(app, onImport) {
  for (const each of document.querySelectorAll(".brand, .tab")) {
    each.addEventListener("click", (event) => {
      const { ctrlKey, metaKey, shiftKey } = /** @type {MouseEvent} */ (event);
      if (ctrlKey || metaKey || shiftKey) {
        return; // In a tab of its own, as the pilot wants it.
      }
      event.preventDefault();
      if (each.getAttribute("aria-disabled") !== "true") {
        app.go(pageOf(each), {}, each.matches(".tab"));
      }
    });
  }
  const button = document.querySelector(".top [data-do=import]");
  button?.addEventListener("click", onImport);
  button?.removeAttribute("disabled");
  // More taps of an impatient finger aren't for Keep either, which comes where
  // the pilot answered.
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      const isIt = target instanceof Element && target.closest(".told.linked");
      if (isIt && isSettling()) {
        settleTaps(document.documentElement.classList.contains("anew"));
      }
    },
    { capture: true, passive: true },
  );
}

// ---- Taps

/** How long after a tap a second one is of the same, ms. */
const TWICE = 600;

let settling = 0;

/**
 * Has the buttons of the bar, of a sheet and of other places that a tap
 * changed take none for a moment, see style/frame.css: the second of a quick
 * two is for the button that was there, not for the one that came under the
 * finger.
 *
 * @param {boolean} [isAnew] whether the page begins anew at its top, so that
 *   what is there takes none either
 */
export function settleTaps(isAnew = false) {
  const { classList } = document.documentElement;
  classList.add("settling");
  classList.toggle("anew", isAnew);
  clearTimeout(settling);
  // From when the change is made: a slow phone takes long for one, and
  // comes to the second tap only then.
  settling = setTimeout(() => {
    settling = setTimeout(() => classList.remove("settling"), TWICE);
  });
}

const isSettling = () =>
  document.documentElement.classList.contains("settling");

// ---- The sheet

/**
 * The sheet that is open.
 *
 * @type {{
 *   label: string,
 *   make: () => Child,
 *   closed: () => void,
 *   hear: () => string,
 * } | null}
 */
let open = null;

/** @type {ReturnType<typeof makeSheet> | null} */
let made = null;

/** What the page does as a sheet opens, see watchSheet. */
let opening = () => {};

/**
 * Has the page told as a sheet opens: app.js gives it a step in the
 * browser's history then, so that a step back closes it.
 *
 * @param {() => void} opened
 */
export function watchSheet(opened) {
  opening = opened;
}

/** The sheet's elements, made when they are first asked for. */
const parts = () => (made ??= makeSheet());

/**
 * The sheet: what a screen reader is told in it, and all else of it. The
 * first stays while the other is drawn anew, or nobody would hear a change.
 */
function makeSheet() {
  const heard = h("p", { class: "sr", role: "status" });
  const held = h("div");
  const box = h(
    "dialog",
    {
      // Not "sheet", as extensions take away what is called like an overlay.
      class: "pane",
      tabindex: -1,
      onclick: (/** @type {Event} */ event) => {
        if (event.target === box && !isSettling()) {
          dismissSheet();
        }
      },
      // Escape, or a phone's Back, but not of a picker for files in it.
      oncancel: (/** @type {Event} */ event) => {
        if (event.target === box) {
          event.preventDefault();
          dismissSheet();
        }
      },
    },
    heard,
    // Kept through each draw, so that a finger can hold on to it.
    h(
      "div",
      {
        class: "grip",
        onpointerdown: (/** @type {PointerEvent} */ event) => drag(box, event),
      },
      link("close", "Close", dismissSheet, "x"),
    ),
    held,
  );
  // A turned tablet has another place for it, see holdSheet.
  window.addEventListener("resize", () => {
    if (box.style.marginTop && window.innerWidth !== heldAt) {
      freeSheet();
    }
  });
  return { box, heard, held };
}

/** How far down a finger draws a sheet to close it, px. */
const PULLED = 90;

/**
 * Has a sheet follow the finger at its head downwards, and close where that
 * went far enough.
 *
 * @param {HTMLElement} box
 * @param {PointerEvent} event
 */
function drag(box, event) {
  const { currentTarget: grip, target, pointerId, clientY: from } = event;
  if (
    !(grip instanceof HTMLElement) ||
    event.pointerType === "mouse" ||
    (target instanceof Element && target.closest(".x"))
  ) {
    return;
  }
  const done = new AbortController();
  const { signal } = done;
  let by = 0;
  grip.setPointerCapture(pointerId);
  grip.addEventListener(
    "pointermove",
    ({ clientY }) => {
      by = Math.max(0, clientY - from);
      box.style.translate = `0 ${by}px`;
    },
    { signal },
  );
  const leave = (/** @type {boolean} */ closes) => {
    done.abort();
    box.style.translate = "";
    if (closes && by > PULLED) {
      dismissSheet();
    }
  };
  grip.addEventListener("pointerup", () => leave(true), { signal });
  grip.addEventListener("pointercancel", () => leave(false), { signal });
}

/**
 * Opens a sheet, see App.sheet.
 *
 * @param {string} label
 * @param {() => Child} make
 * @param {() => void} [closed]
 * @param {() => string} [hear]
 */
export function openSheet(label, make, closed = () => {}, hear = () => "") {
  const { box } = parts();
  freeSheet();
  open = { label, make, closed, hear };
  isStill = false;
  box.setAttribute("aria-label", label);
  drawSheet();
  if (!box.isConnected) {
    document.body.append(box);
  }
  if (!box.open) {
    settleTaps();
    opening();
    box.showModal();
    // Not "Close", the first: what the sheet is comes first.
    box.scrollTop = 0;
    box.focus();
  }
}

/** Whether something in the sheet is being dragged, see stillSheet. */
let isStill = false;

/**
 * Has the sheet not be drawn anew while something in it is dragged, which would
 * be lost to the finger. Who lets go of it draws.
 *
 * @param {boolean} is
 */
export function stillSheet(is) {
  isStill = is;
}

/** Makes what the open sheet holds anew. */
export function drawSheet() {
  if (open && !isStill) {
    const { heard, held } = parts();
    fill(held, open.make());
    refill(heard, open.hear());
  }
}

/** Goes to the start of the open sheet, as what it holds is another thing now. */
export function startSheet() {
  const { box } = parts();
  box.scrollTop = 0;
  box.focus({ preventScroll: true });
}

/** How wide the window was as the sheet was held, px. */
let heldAt = 0;

/**
 * Has what is in the open sheet stay where it is through the next draw,
 * whatever that has more or less of below it: a sheet at the foot of the
 * screen, or in its middle, else moves all of it, and a second tap goes to
 * another row, or beside the sheet, which closes it. It keeps its top, and
 * its content the most height it had. Until freeSheet, and the next one.
 */
export function holdSheet() {
  const { box, held } = parts();
  if (!box.style.marginTop) {
    const { top, bottom } = box.getBoundingClientRect();
    // Room below it as there was, but no more than it looks well with.
    const below = clamp(window.innerHeight - bottom, 0, 24);
    heldAt = window.innerWidth;
    box.style.margin = `${top}px auto auto`;
    box.style.maxHeight = `calc(100dvh - ${top + below}px)`;
  }
  held.style.minHeight = `${held.offsetHeight}px`;
}

/** Has the sheet be where and as high as it is made for again. */
export function freeSheet() {
  const { box, held } = parts();
  box.removeAttribute("style");
  held.removeAttribute("style");
}

/** The label of the sheet that is open, "" for none. */
export const sheetOpen = () => open?.label ?? "";

/** Closes the sheet, as the page itself does. */
export function closeSheet() {
  open = null;
  const { box, heard, held } = parts();
  if (box.open) {
    box.close();
  }
  fill(held);
  refill(heard);
}

/** Closes the sheet, as the pilot does. */
export function dismissSheet() {
  const closed = open?.closed;
  closeSheet();
  closed?.();
}
