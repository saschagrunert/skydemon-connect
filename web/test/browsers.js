/**
 * What the tests of the page in a browser share, each a *.browser.js here:
 * make test-web runs them in Playwright's image, on build/web as make web
 * built it, in Chromium and in WebKit, which is the nearest to Safari on
 * an iPhone or iPad there is outside one.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { env } from "node:process";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { TODAY, dateFrom } from "./date.js";
import { answered } from "./pilot.js";
import { serve } from "./serve.js";
import { asksForReport } from "./weather.js";

// Of tools/js, by NODE_PATH, which import doesn't look at.
const { chromium, webkit } = createRequire(import.meta.url)("playwright");

export const DIR = fileURLToPath(new URL("../../build/web", import.meta.url));

/**
 * Where nobody listens, for all but the page: what a browser opens by
 * itself, e.g. the tab of a link, doesn't leave the PC either.
 */
const NOWHERE = { server: "http://127.0.0.1:9", bypass: "127.0.0.1" };

/**
 * WEB_PART=2/4 has each file run one of every four of its tests here, a
 * browser's each: the four parts together run each once. The first four go
 * to the parts from the first on, the next four from the second on, and so
 * on: as the browsers take turns, a part would else get nearly one alone,
 * and WebKit takes longer.
 */
const [PART, PARTS] = (env.WEB_PART || "1/1").split("/").map(Number);
if (!(PART >= 1 && PART <= PARTS)) {
  throw new Error(`WEB_PART=${env.WEB_PART} isn't as 2/4`);
}
let told = 0;

/** Whether the next test, of one browser, is in the part to run. */
const inPart = () => {
  const at = told++;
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
});

/**
 * Tests the page in each browser, as name: fn gets a page of a new
 * context of the options, those of Playwright's newContext, not opened
 * yet, and url, the page's address. After it, the test fails for all that
 * went wrong meanwhile: an error in the page or in its console, e.g. what
 * the page's policy refused, and a file that didn't come.
 *
 * No request leaves the PC, so that no test asks SimBrief: one to another
 * host is answered by options.answer, given Playwright's request, with
 * what its route.fulfill takes, else refused, and counts as wrong: but there
 * is no METAR nor TAF then.
 * options.from gives another server, serve's, for this test alone, which fn
 * gets too. The browser keeps the page, see sw.js, only with
 * options.serviceWorkers "allow": else it would answer in the place of what a
 * test has answer.
 * options.wrong is a RegExp of what may go wrong in this test, options.only
 * the name of the one browser for what takes too long in both.
 */
export function browserTest(name, options, fn) {
  const {
    answer = () => null,
    from = null,
    wrong = null,
    only = "",
    ...settings
  } = options;
  for (const type of [chromium, webkit].filter((one) =>
    one.name().startsWith(only),
  )) {
    if (!inPart()) {
      continue;
    }
    test(`${name}, in ${type.name()}`, async () => {
      const server = await (from ? from() : (served ??= serve(DIR, 0)));
      const { url } = server;
      const context = await (
        await browserOf(type)
      ).newContext({ serviceWorkers: "block", ...settings });
      await dateFrom(context, TODAY);
      const problems = [];
      const page = await context.newPage();
      await context.route(
        (to) => !to.href.startsWith(url),
        async (route) => {
          // No test is about METARs and TAFs but those that answer them.
          const given =
            (await answer(route.request())) ??
            (asksForReport(route.request()) ? answered("[]", 200) : null);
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
        // Playwright's own word of it.
        if (
          ["error", "warning"].includes(message.type()) &&
          !/^Service Worker registration blocked/.test(message.text())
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
      try {
        await fn({ page, url, server });
      } catch (error) {
        // What it waited for in vain says less than what the page threw.
        const [first] = others();
        throw first ? new Error(others().join("\n"), { cause: error }) : error;
      } finally {
        await context.close();
        if (from) {
          server.stop();
        }
      }
      assert.deepEqual(others(), []);
    });
  }
}
