/**
 * The weather on the way, with this test in metars.eu's place: the marks on the
 * map, the line below it, the sheet with all of it, and what of it is asked for
 * when. Which airports these are, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  answered,
  outlast,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { FAILED, addWind, close, sheet, until, windTest } from "./skies.js";
import {
  LOW,
  REPORTS,
  asksForReport,
  reportsOf,
  windOf,
  withMore,
} from "./weather.js";

const FINE = {
  ...LOW,
  "metar EDXW": "EDXW 201320Z 29012KT 9999 FEW040 12/05 Q1017",
};

/** windTest with those airports. */
const wayTest = (name, options, fn) =>
  windTest(name, { ...options, begin }, fn);

async function begin(_, page) {
  await withMore(page);
  await page.reload();
}

const line = (page) => page.locator(".way-line");
const ofMap = (page, state) => page.locator(`.map .fd-weather.fd-${state}`);
const says = (page, words) => line(page).getByText(words).waitFor();

wayTest(
  "low clouds on the way are marked on the map, below it, and in the answers",
  PHONE,
  async ({ page, sky }) => {
    sky.report = reportsOf(LOW);
    assert.equal(await line(page).isVisible(), false);
    await addWind(page);
    await says(page, /^EDXW on the way: ceiling 900.ft$/);
    assert.equal(await line(page).locator(".dot.amber").count(), 1);
    assert.equal(await ofMap(page, "look").count(), 1);
    assert.equal(await ofMap(page, "fine").count(), 1);
    const names = await page.locator(".map text").allTextContents();
    assert.ok(names.includes("EDXW") && names.includes("EDRK"), names.join());
    assert.match(
      await act(page, "tile-weather").getAttribute("aria-label"),
      /^Weather: EDXW on the way ceiling 900.ft, \d+ kt/,
    );
    // Each once, and no TAF but for the alternates nearby, which both are, too.
    const way = () => sky.reports.filter((one) => /EDXW|EDRK/.test(one));
    assert.deepEqual(way().sort(), [
      "metar EDRK",
      "metar EDXW",
      "taf EDRK",
      "taf EDXW",
    ]);
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);

    await tap(page, "on-way");
    await sheet(page).waitFor();
    const all = sheet(page).locator(".on-way li");
    assert.equal(await all.count(), 2);
    const low = await textOf(all.filter({ hasText: "EDXW" }));
    assert.match(
      low,
      /^EDXW Westerwald After \d+ NM, about 14:\d\dZ, \d+ NM off your route ceiling 900 ft, below 1,500 ft for VFR visibility 4 km, below 5 km for VFR METAR 13:20Z: 290° 12 kt/,
    );
    assert.match(
      low,
      / EDXW 201320Z AUTO 29012KT 4000 BR BKN009 12\/11 Q1017$/,
    );
    assert.deepEqual(await faults(page, { touch: true }), []);
    await close(page);
    assert.equal(way().length, 4);
  },
);

wayTest(
  "a tap on a mark of the large map tells its weather",
  PC,
  async ({ page, sky }) => {
    sky.report = reportsOf(LOW);
    await addWind(page);
    await says(page, /900/);
    await tap(page, "map");
    const told = page.locator(".map-station");
    const mark = (state) => page.locator(`.big-map .fd-weather.fd-${state}`);
    await mark("look").waitFor();
    assert.equal(await told.isVisible(), false);
    const click = async (state) => {
      const { x, y, width, height } = await mark(state).boundingBox();
      await page.mouse.click(x + width / 2, y + height / 2);
      await settled(page);
    };
    await click("look");
    assert.match(await textOf(told), /^EDXW Westerwald .* ceiling 900 ft/);
    await click("fine");
    assert.match(await textOf(told), /^EDRK Koblenz-Winningen .* CAVOK/);
    // It is never over the mark it is of.
    const [box, at] = await Promise.all([
      told.boundingBox(),
      mark("fine").boundingBox(),
    ]);
    assert.ok(box.y > at.y + at.height || box.y + box.height < at.y);
    await click("fine");
    await told.waitFor({ state: "hidden" });
    await click("look");
    await page.locator(".big-map .fd-map").click({ position: { x: 5, y: 5 } });
    await told.waitFor({ state: "hidden" });
  },
);

wayTest(
  "nothing to look at is no word to go, and the line stays where it is",
  PC,
  async ({ page, sky }) => {
    const waiting = [];
    const { promise: isSaid, resolve: answerFields } = Promise.withResolvers();
    sky.report = async (request) => {
      if (asksForReport(request)) {
        await (/EDXW|EDRK/.test(request.url())
          ? new Promise((resolve) => waiting.push(resolve))
          : isSaid);
      }
      return reportsOf(FINE)(request);
    };
    // How long the page waits for an answer, see PATIENCE of reports.js.
    await outlast(page, 5000);
    await addWind(page);
    // From the first draw on, before any came.
    await says(page, "Getting METARs on the way");
    answerFields();
    const height = async () => (await line(page).boundingBox()).height;
    const before = await height();
    await page.waitForFunction(
      () => !document.querySelector(".reporting")?.textContent.includes("Get"),
    );
    for (const answer of waiting) {
      answer();
    }
    await says(page, "2 METARs on the way");
    assert.equal(await height(), before);
    assert.equal(await line(page).locator(".dot, .ok").count(), 0);
    assert.equal(await ofMap(page, "fine").count(), 2);
  },
);

wayTest(
  "one that fails on the way doesn't keep the airfields from theirs",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    const { promise: hasFailed, resolve: fail } = Promise.withResolvers();
    sky.report = async (request) => {
      if (/EDXW|EDRK/.test(request.url())) {
        return answered("", 503);
      }
      if (/metar.*EDKB/.test(request.url())) {
        await hasFailed;
      }
      return reportsOf(REPORTS)(request);
    };
    await addWind(page);
    await says(page, "No METAR on the way came");
    assert.ok(!sky.reports.includes("metar EDDK"));
    fail();
    // EDKB has none, so the next station is asked.
    await page.waitForResponse((answer) => /EDDK/.test(answer.url()));
    assert.ok(sky.reports.includes("metar EDDK"));
  },
);

wayTest(
  "what is asked for the alternates nearby is none of the way's",
  PC,
  async ({ page, sky }) => {
    const { promise: isOver, resolve: answerNearby } = Promise.withResolvers();
    let hasEnded = false;
    page.on("requestfailed", () => {
      hasEnded = true;
    });
    sky.report = async (request) => {
      if (/taf.*(EDXW|EDRK)/.test(request.url())) {
        await isOver;
      }
      return reportsOf(REPORTS)(request);
    };
    await addWind(page);
    await says(page, "No METAR on the way came");
    // Not only once it gave those up.
    assert.ok(sky.reports.includes("taf EDXW") && !hasEnded);
    answerNearby();
    await settled(page);
  },
);

wayTest(
  "nothing is said of what wasn't asked for",
  PC,
  async ({ page, sky }) => {
    const answer = windOf();
    sky.answer = async (request) => {
      // The connection is lost right after the forecast.
      await page.evaluate(() =>
        Object.defineProperty(navigator, "onLine", { get: () => false }),
      );
      return answer(request);
    };
    await addWind(page);
    await until(page, "counted");
    await settled(page);
    assert.deepEqual(sky.reports, []);
    assert.equal(await line(page).isVisible(), false);
  },
);

wayTest(
  "where none came the line says so, and nothing is marked",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    sky.report = (request) =>
      asksForReport(request) ? answered("", 503) : null;
    await addWind(page);
    await until(page, "counted");
    await says(page, "No METAR on the way came");
    assert.equal(await page.locator(".map .fd-weather").count(), 0);
  },
);
