/**
 * What the tests of the page in a browser share, each a *.browser.js here:
 * make test-web runs them in Playwright's image, on build/web as make web
 * built it, in Chromium and in WebKit, which is the nearest to Safari on
 * an iPhone or iPad there is outside one, and a few of them in Firefox.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { argv, env } from "node:process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { count, keep } from "./coverage.js";
import { TODAY, dateFrom } from "./date.js";
import { CLEAR, asksForTile } from "./charts.js";
import { keepFailed, watch } from "./failed.js";
import { ALL_FINE, asksForGafor } from "./gafors.js";
import { leave, nameOf, partToRun, split, timesToSplitBy } from "./parts.js";
import { answered } from "./pilot.js";
import { asksForRain } from "./rains.js";
import { serve } from "./serve.js";
import { asksForReport } from "./weather.js";

// Of tools/js, by NODE_PATH, which import doesn't look at.
const { chromium, webkit, firefox } = createRequire(import.meta.url)(
  "playwright",
);

export const DIR = fileURLToPath(new URL("../../build/web", import.meta.url));

/**
 * Where nobody listens, for all but the page: what a browser opens by
 * itself, e.g. the tab of a link, doesn't leave the PC either.
 */
const NOWHERE = { server: "http://127.0.0.1:9", bypass: "127.0.0.1" };

/** This test file, as the times of the tests name it. */
const FILE = nameOf(argv[1] ?? "tests");

/**
 * WEB_PART=2/4 has each file run only its tests, of one browser each, that
 * are in the second of four parts: the four together run each once. Those that
 * were timed before are in the part of split, see parts.js. Of the others,
 * as of a new test, the first four go to the parts from the first on, the
 * next four from the second on, and so on: as the browsers take turns, a part
 * would else get nearly one alone, and WebKit takes longer.
 */
const [PART, PARTS] = partToRun();
const PART_OF = split(await timesToSplitBy(), PARTS).get(FILE);
let untimed = 0;

/** All tests of the file, and how long those took that ran, in ms. */
const tests = [];
const ran = [];

/** Whether a test, of one browser, is in the part to run. */
const inPart = (name) => {
  tests.push(name);
  const part = PART_OF?.get(name);
  if (part !== undefined) {
    return part === PART;
  }
  const at = untimed++;
  return (at + Math.floor(at / PARTS)) % PARTS === PART - 1;
};

/** One browser of each type and one server for all tests of a file. */
const browsers = new Map();
let served = null;

const browserOf = (type) => {
  if (!browsers.has(type)) {
    browsers.set(type, type.launch({ proxy: NOWHERE }));
  }
  return browsers.get(type);
};

after(async () => {
  for (const browser of browsers.values()) {
    await (await browser).close();
  }
  (await served)?.stop();
  await keep();
  await leave(FILE, tests, ran);
});

/**
 * Whether the lines the page's scripts run are counted, see coverage.js:
 * only Chromium does that, and only of a page that may run scripts.
 */
const counts = (type, settings) =>
  Boolean(env.WEB_COVERAGE) &&
  type === chromium &&
  settings.javaScriptEnabled !== false;

/**
 * How long a page has to follow what a test did to it, ms: on a busy PC it
 * takes up to two seconds at times, and a test that went on before would
 * fail for it, each time another one.
 */
const FOLLOWS = 15_000;

/**
 * Done once a page has followed what a test did to it: a pick is drawn at
 * once, but the rest of the page only once that is painted, see
 * App.drawSoon, and of the browsers only Chromium answers a click that late.
 * The page's own timer of that frame is older than this one. A page that
 * is gone by now has nothing to follow with. One whose time stands still, by
 * the test, would be waited for in vain: it fails after FOLLOWS, which says
 * so.
 */
async function followed(page) {
  let timer;
  const isLate = await Promise.race([
    page
      .evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => setTimeout(() => setTimeout(done))),
          ),
      )
      .catch(() => {}),
    new Promise((done) => {
      timer = setTimeout(done, FOLLOWS, true);
    }),
  ]);
  clearTimeout(timer);
  assert.ok(!isLate, `${page.url()} drew nothing for ${FOLLOWS / 1000} s`);
}

/** What a test does to a page by an element of it, or by its keys. */
const ACTS = ["click", "dblclick", "tap", "press", "check", "dispatchEvent"];

/**
 * Has each of them wait until the page has followed.
 *
 * @param {object} doer a Locator's prototype, or a page's keyboard
 * @param {(doer: object) => import("playwright").Page} pageOf
 */
function waitAfter(doer, pageOf) {
  for (const name of ACTS.filter((one) => typeof doer[one] === "function")) {
    const act = doer[name];
    doer[name] = async function (...given) {
      const done = await act.apply(this, given);
      await followed(pageOf(this));
      return done;
    };
  }
}

/**
 * fn as Playwright sends it to the page, to say null there of an element that
 * isn't in the page any more, else what fn says of it, in an array.
 *
 * @param {(element: Element, given: any) => unknown} fn
 */
const ifThere = (fn) =>
  Object.assign(() => {}, {
    toString: () => `(element, given) => {
      if (!element.isConnected) {
        return null;
      }
      const said = (${fn})(element, given);
      return said instanceof Promise ? said.then((one) => [one]) : [said];
    }`,
  });

/**
 * Has boundingBox and evaluate ask again where the page drew the element anew
 * between the two steps they take, to find it and to look at it: the old one
 * has no box then, or its measures are all wrong.
 *
 * @param {object} doer a Locator's prototype
 */
function askAgain(doer) {
  const { boundingBox, evaluate } = doer;
  doer.boundingBox = async function (...given) {
    for (;;) {
      const box = await boundingBox.apply(this, given);
      if (box || !(await this.isVisible())) {
        return box;
      }
    }
  };
  doer.evaluate = async function (fn, ...given) {
    for (;;) {
      const said = await evaluate.call(this, ifThere(fn), ...given);
      if (said) {
        return said[0];
      }
    }
  };
}

/**
 * What the browsers say of Playwright's own doing, not of the page's: that it
 * blocks the service worker, and in Firefox that its trace, see failed.js,
 * measures a page whose styles haven't come. Of a page that does so itself
 * Firefox names the script.
 */
const PLAYWRIGHTS =
  /^Service Worker registration blocked|"Layout was forced .*\{file: "debugger eval code"/;

/** Whether Playwright's elements wait so by now: they are of one kind. */
let waits = false;

/** Has what a test does to a page, and to those it opens, wait so. */
function patient(page) {
  if (!waits) {
    waits = true;
    const locator = Object.getPrototypeOf(page.locator("html"));
    waitAfter(locator, (one) => one.page());
    askAgain(locator);
  }
  waitAfter(page.keyboard, () => page);
}

/**
 * Tests the page in each browser, as name: fn gets a page of a new
 * context of the options, those of Playwright's newContext, not opened
 * yet, and url, the page's address. After it, the test fails for all that
 * went wrong meanwhile: an error in the page or in its console, e.g. what
 * the page's policy refused, and a file that didn't come. What there is of a
 * test that failed is kept, see failed.js.
 *
 * No request leaves the PC, so that no test asks SimBrief: one to another
 * host is answered by options.answer, given Playwright's request, with
 * what its route.fulfill takes, else refused, and counts as wrong: but there
 * is no METAR nor TAF then, no rain, and a GAFOR that is fine everywhere.
 * options.from gives another server, serve's, for this test alone, which fn
 * gets too. The browser keeps the page, see sw.js, only with
 * options.serviceWorkers "allow": else it would answer in the place of what a
 * test has answer.
 * options.wrong is a RegExp of what may go wrong in this test, options.only
 * the name of the one browser for what takes too long in both, or
 * "firefox", which is asked only so, see firefox.browser.js.
 */
export function browserTest(name, options, fn) {
  const {
    answer = () => null,
    from = null,
    wrong = null,
    only = "",
    ...settings
  } = options;
  for (const type of [chromium, webkit, firefox].filter((one) =>
    only ? one.name() === only : one !== firefox,
  )) {
    const title = `${name}, in ${type.name()}`;
    if (!inPart(title)) {
      continue;
    }
    test(title, async () => {
      const start = performance.now();
      const server = await (from ? from() : (served ??= serve(DIR, 0)));
      const { url } = server;
      const context = await (
        await browserOf(type)
      ).newContext({ serviceWorkers: "block", ...settings });
      await dateFrom(context, TODAY);
      const problems = [];
      context.on("page", patient);
      await watch(context);
      const page = await context.newPage();
      await context.route(
        (to) => !to.href.startsWith(url),
        async (route) => {
          // No test is about METARs, TAFs, the chart, the GAFOR and the rain but
          // those that answer them.
          const given =
            (await answer(route.request())) ??
            (asksForReport(route.request()) ? answered("[]", 200) : null) ??
            (asksForTile(route.request()) || asksForRain(route.request())
              ? CLEAR
              : null) ??
            (asksForGafor(route.request()) ? ALL_FINE : null);
          if (given) {
            await route.fulfill(given);
            return;
          }
          problems.push("asked " + route.request().url());
          await route.abort();
        },
      );
      page.on("pageerror", (e) => problems.push(String(e)));
      page.on("console", (message) => {
        if (
          ["error", "warning"].includes(message.type()) &&
          !PLAYWRIGHTS.test(message.text())
        ) {
          problems.push(message.text());
        }
      });
      page.on("response", (response) => {
        if (!response.ok()) {
          problems.push(response.status() + " for " + response.url());
        }
      });
      const others = () => problems.filter((text) => !wrong?.test(text));
      if (counts(type, settings)) {
        await page.coverage.startJSCoverage({ resetOnNavigation: false });
      }
      try {
        await fn({ page, url, server });
        if (counts(type, settings) && !page.isClosed()) {
          count(await page.coverage.stopJSCoverage(), url);
        }
        assert.deepEqual(others(), []);
      } catch (error) {
        // What it waited for in vain says less than what the page threw.
        const [first] = others();
        const why = first
          ? new Error(others().join("\n"), { cause: error })
          : error;
        await keepFailed(title, context, why);
        throw why;
      } finally {
        await context.close();
        if (from) {
          server.stop();
        }
        ran.push([title, Math.round(performance.now() - start)]);
      }
      // And what went wrong as it was closed.
      assert.deepEqual(others(), []);
    });
  }
}
