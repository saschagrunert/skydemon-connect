/**
 * Tests with the wind of a made-up weather: what they open, when, and what a
 * pilot does with it.
 */
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { PLAN, answerOf, becomesTrue, open } from "./pilot.js";
import {
  asksForFields,
  asksForReport,
  asksForWind,
  whichReport,
  windOf,
} from "./weather.js";

export const THERE = "EDKB-EDFE.flightplan";
export const NORTH = "EDKB-EDFE north.flightplan";
export const BACK = "EDFE-EDKB.flightplan";

/** A quarter of an hour before the example's flights take off. */
export const NOW = Date.parse("2026-06-20T13:42:00Z");
export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

/** The browser's own word of an answer that is no 200, or of none. */
export const FAILED =
  /Failed to load resource|^\d+ for https:|^asked |access control/;

/**
 * Tests with the example's flight open at a time before it, with the
 * weather set in the test, and what was asked, for the airfields themselves
 * apart, and of METARs and TAFs, e.g. "metar EDDK": there are none but where
 * the test has report answer. always is whether the pilot has each flight get
 * its forecast by itself, null for one who never added any: most tests are of
 * one who turned that off, and adds each by a tap. begin is called before the
 * files are opened.
 */
export function windTest(name, options, fn) {
  const {
    files = [THERE],
    now = NOW,
    always = false,
    begin,
    ...rest
  } = options;
  const sky = {
    ...{ asked: [], fields: [], reports: [] },
    ...{ answer: () => null, report: () => null },
  };
  browserTest(
    name,
    {
      ...rest,
      answer: (request) => {
        if (asksForReport(request)) {
          sky.reports.push(whichReport(request));
          return sky.report(request);
        }
        if (!asksForWind(request)) {
          return answerOf(PLAN);
        }
        (asksForFields(request) ? sky.fields : sky.asked).push(request);
        return sky.answer(request);
      },
    },
    async ({ page, url }) => {
      Object.assign(sky, { asked: [], fields: [], reports: [] });
      Object.assign(sky, { answer: windOf(), report: () => null });
      await dateIs(page.context(), now);
      await page.goto(url);
      await setAlways(page, always);
      await begin?.(sky, page);
      await open(page, ...files);
      await page.locator(".facts").waitFor();
      await fn({ page, url, sky });
    },
  );
}

/**
 * Has each answer but the airfields' own wait for the returned function, one
 * after the other. That waits for the request: the page says that it asks
 * before the test hears of it.
 */
export function held(sky, answer = windOf()) {
  const waiting = [];
  sky.answer = (request) =>
    asksForFields(request)
      ? windOf()(request)
      : new Promise((resolve) => {
          waiting.push(() => resolve(answer(request)));
        });
  return async () => {
    await becomesTrue(() => waiting.length > 0);
    waiting.shift()();
  };
}

const ALWAYS = "skydemonconnect.planner.forecast";

/** Has the browser hold what the pilot said, null for nothing. */
export const setAlways = (page, isOn) =>
  page.evaluate(
    ([key, value]) =>
      value === null
        ? localStorage.removeItem(key)
        : localStorage.setItem(key, JSON.stringify(value)),
    [ALWAYS, isOn],
  );
/** What it holds, null for nothing. */
export const always = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)), ALWAYS);

export const button = (page) => page.locator('[data-do="wind"]');
/** Waits until the button says a state, see WindState. */
export const until = (page, state) =>
  page.locator(`[data-do="wind"][data-wind="${state}"]`).waitFor();
export const sheet = (page) => page.locator("dialog[open]");

/** Adds the wind, by the button. */
export async function addWind(page) {
  await button(page).click();
  await until(page, "counted");
}

/** Opens the sheet, once a tap isn't the second of the one before. */
export async function openSheet(page) {
  await page.waitForTimeout(550);
  await button(page).click();
  await sheet(page).waitFor();
}

/** A text of the drawing. */
export const drawn = async (locator) =>
  (await locator.textContent()).replace(/\s+/g, " ").trim();

export const close = async (page) => {
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
};

/** Picks the time so long after the first one there is in the list. */
export const leaveAt = (page, ms) =>
  sheet(page).locator('[data-do="wind-time"]').selectOption(String(ms));

/** The figures' least room to their left in the legs, px, of all their rows. */
export const roomInLegs = (page) =>
  page.evaluate(() => {
    /** The first line of a cell, as far as its text and its arrow go. */
    const extent = (cell) => {
      const boxes = [...cell.childNodes].flatMap((node) => {
        if (node.nodeName === "SPAN") {
          return [];
        }
        if (node.nodeName === "svg") {
          return node.matches(".tail, .against")
            ? [node.getBoundingClientRect()]
            : [];
        }
        // Of the words, as an element of them is as wide as the cell.
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter(({ width }) => width > 0);
      });
      return {
        left: Math.min(...boxes.map(({ left }) => left)),
        right: Math.max(...boxes.map(({ right }) => right)),
        what: cell.textContent,
      };
    };
    return [...document.querySelectorAll(".legs tr")]
      .flatMap((tr) => {
        const cells = [...tr.children]
          .map(extent)
          .filter(({ right }) => right > 0);
        return cells.slice(1).map((cell, i) => ({
          px: cell.left - cells[i].right,
          what: `${cells[i].what} | ${cell.what}`,
        }));
      })
      .sort((a, b) => a.px - b.px)[0];
  });
