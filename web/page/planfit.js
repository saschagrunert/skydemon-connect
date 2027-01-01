/**
 * What of the plan page depends on how much room its words take.
 */

/** @import { App } from "./types.d.ts" */

/**
 * Has the title in the largest of its two sizes that has room for it.
 *
 * @param {HTMLElement} head
 */
export function fitTitle(head) {
  const title = head.querySelector("h1");
  if (!title) {
    return;
  }
  title.classList.remove("less");
  const line = parseFloat(getComputedStyle(title).lineHeight);
  if (
    title.offsetHeight > line * 1.5 ||
    title.scrollWidth > title.clientWidth + 1
  ) {
    title.classList.add("less");
  }
}

/**
 * Has the line of the runways in fewer words where they need more lines than
 * are kept free for it, see .strip-line in style/answers.css.
 *
 * @param {HTMLElement} head
 */
export function fitLine(head) {
  const line = head.querySelector(".strip-line");
  const words = line?.querySelector("span");
  if (!line || !words) {
    return;
  }
  const all = ["less", "least"];
  line.classList.remove(...all);
  const high = parseFloat(getComputedStyle(words).lineHeight);
  const free = parseFloat(getComputedStyle(line).minHeight) || high;
  for (const less of all) {
    if (
      words.scrollWidth <= words.clientWidth &&
      words.offsetHeight <= free + high / 2
    ) {
      return;
    }
    line.classList.add(less);
  }
}

/**
 * Has the words below the drawing follow its last line, which moves with
 * the number of its choices, though the drawing's height doesn't.
 *
 * @param {HTMLElement} draw
 * @param {HTMLElement} limits
 */
export function followDrawing(draw, limits) {
  limits.style.marginTop = "";
  const foot = draw.querySelector(".fd-foot");
  if (!foot) {
    limits.style.marginTop = "8px";
    return;
  }
  const room =
    limits.getBoundingClientRect().top - foot.getBoundingClientRect().bottom;
  limits.style.marginTop = `${Math.min(1, 3 - Math.round(room))}px`;
}

/**
 * Has the line say when the flight lands, and what the time of departure is of
 * in a word, where that leaves the line's rest beside it: else first not the
 * landing, which a screen reader still says, then "Off" alone, for both, and
 * on a phone the line without its rules, then without the hour of another
 * week's day, so that the drawing begins at one height for any departure. A
 * large text may have it below all the same, and then in full, as may a
 * SimBrief plan, whose line says more: its hour stays. The landing does only
 * where a line has room for it.
 *
 * @param {HTMLElement} head
 * @param {boolean} big
 */
export function fitDeparture(head, big) {
  const line = head.querySelector(".line");
  if (!line) {
    return;
  }
  const parts = [...line.children].filter((part) => !part.matches(".paper"));
  const [first] = parts;
  const last = parts[parts.length - 1];
  const isTooWide = () =>
    parts.some(
      (part) =>
        part.getBoundingClientRect().right >
        line.getBoundingClientRect().right + 1,
    );
  const isWrapped = () =>
    last.scrollWidth > last.clientWidth + 1 ||
    last.getBoundingClientRect().top >
      first.getBoundingClientRect().bottom - 1 ||
    isTooWide();
  const lands = line.querySelector(".lands")?.classList;
  const forms = big ? 1 : line.querySelector(".only") ? 2 : 3;
  const all = ["short", "ruleless", "hourless"].slice(0, forms);
  line.classList.remove(...all);
  lands?.remove("sr");
  if (isWrapped()) {
    lands?.add("sr");
  }
  for (const less of all) {
    if (!isWrapped()) {
      return;
    }
    line.classList.add(less);
  }
  if (isWrapped()) {
    line.classList.remove(...all);
    lands?.remove("sr");
    lands?.toggle("sr", isTooWide());
  }
}

/** What starts below a small screen's bar rather than being cut by it. */
const BLOCKS = [".log", ".side"];
/** Of how much of one there is to see it stays, cut, px: a card's title. */
const PEEK = 64;

/**
 * Has the bar at a small screen's foot leave no strip of a block, as long
 * as the page isn't scrolled: such a block starts below it. One of which
 * more is seen stays where it is, and shows that the page goes on.
 *
 * @param {App} app
 * @param {HTMLElement} page
 */
export function keepBlocksWhole({ room }, page) {
  const bar = document.querySelector(".bar");
  const blocks = BLOCKS.flatMap(
    (name) =>
      /** @type {HTMLElement | null} */ (page.querySelector(name)) ?? [],
  );
  if (room.big || !bar || window.scrollY > 8) {
    return;
  }
  const line = bar.getBoundingClientRect().top;
  for (const block of blocks) {
    block.style.marginTop = "";
    // Of the legs only their head: the table may well be cut.
    const words = block.matches(".log") ? block.querySelector("h2") : block;
    const { top, bottom } = (words ?? block).getBoundingClientRect();
    if (top < line && top > line - PEEK && bottom > line - 6) {
      const margin = parseFloat(getComputedStyle(block).marginTop);
      const down = line + 14 - block.getBoundingClientRect().top;
      block.style.marginTop = `${margin + down}px`;
    }
  }
}
