/**
 * The weather at the airfields against the pilot's own minima, with this test
 * in metars.eu's place: what is marked, where the minima are typed in, and for
 * how long they are kept. What counts, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  keptOwn,
  settled,
  showReports,
  tap,
  textOf,
} from "./pilot.js";
import { addWind, close, sheet, windTest } from "./skies.js";
import { REPORTS, reportsOf } from "./weather.js";

/** With low clouds and haze at the destination, and a storm for a time. */
const LOW = {
  ...REPORTS,
  "metar EDFE": "EDFE 201320Z 29006KT 3000 HZ BKN012 15/12 Q1018",
  "taf EDFE":
    "TAF EDFE 201100Z 2012/2118 28007KT 9999 SCT040 TEMPO 2014/2018 TSRA BKN040CB",
};

const lane = (page, i) => page.locator(".lane").nth(i);
const marks = (page, i) => textOf(lane(page, i).locator(".low-sky"));

async function addAll(page, sky, texts) {
  sky.report = reportsOf(texts);
  await addWind(page);
  await showReports(page);
}

/** Types in the minima, and keeps them. */
async function limitTo(page, ceiling, visibility) {
  await tap(page, "own");
  await page.locator("#own-ceiling").fill(ceiling);
  await page.locator("#own-visibility").fill(visibility);
  await tap(page, "keep-own");
}

windTest(
  "weather below the minima for VFR is marked, and nothing above them",
  PHONE,
  async ({ page, sky }) => {
    await addAll(page, sky, LOW);
    assert.equal(
      await marks(page, 1),
      "ceiling 1,200 ft, below 1,500 ft for VFR visibility 3 km, below 5 km for VFR thunderstorm for a time",
    );
    assert.equal(await lane(page, 1).locator(".low-sky .dot.amber").count(), 3);
    assert.equal(await lane(page, 0).locator(".low-sky").count(), 0);
    assert.match(
      await textOf(page.locator(".notes")),
      /EDFE: ceiling 1,200 ft, visibility 3 km, thunderstorm for a time/,
    );
    const tile = act(page, "tile-weather");
    assert.equal(await tile.locator(".dot.amber").count(), 1);
    assert.match(
      await tile.getAttribute("aria-label"),
      /^Weather: EDFE ceiling 1,200.ft, \d+ kt/,
    );
    await settled(page);
    assert.deepEqual(await faults(page), []);
  },
);

windTest(
  "the pilot's own minima count in their place, for as long as they are kept",
  PC,
  async ({ page, sky }) => {
    await addAll(page, sky, LOW);
    const before = await keptOwn(page);

    // What can't be is said, and nothing kept.
    await limitTo(page, "50", "50 km");
    assert.match(
      await textOf(sheet(page)),
      /100 to 10,000 ft, please\. .*0\.1 to 10 km, please\./,
    );
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "own-ceiling",
    );
    assert.deepEqual(await keptOwn(page), before);

    // Exactly at it is not below it.
    await page.locator("#own-ceiling").fill("1,200 ft");
    await page.locator("#own-visibility").fill("4000 m");
    await tap(page, "keep-own");
    const own = "visibility 3 km, below your 4 km thunderstorm for a time";
    assert.equal(await marks(page, 1), own);
    await page.reload();
    await lane(page, 1).locator(".low-sky").waitFor();
    assert.equal(await marks(page, 1), own);

    // They are there to change, and empty fields take them away.
    await tap(page, "own");
    assert.equal(await page.locator("#own-ceiling").inputValue(), "1200");
    assert.equal(await page.locator("#own-visibility").inputValue(), "4");
    await close(page);
    await limitTo(page, "", "");
    assert.match(await marks(page, 1), /below 1,500 ft for VFR/);
    assert.deepEqual(await keptOwn(page), before);

    // The handbook's distances leave them as they are.
    await limitTo(page, "1000", "");
    await tap(page, "own");
    await page.locator("#own-landing").fill("500");
    await tap(page, "keep-own");
    await tap(page, "own");
    await act(page, "drop-own").click();
    assert.match(
      await marks(page, 1),
      /^visibility 3 km, below 5 km for VFR thunderstorm/,
    );
  },
);
