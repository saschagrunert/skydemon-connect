/**
 * What changed in a flight since the pilot looked at it before, see
 * page/since.js: as its file is opened again, as it is opened from the last
 * flights, and as a newer forecast comes.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  NOW,
  HOUR,
  THERE,
  addWind,
  openSheet,
  until,
  windTest,
} from "./skies.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  changed,
  flightsKept,
  lastFlights,
  goTo,
  load,
  open,
  row,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { REPORTS, always, reportsOf, windOf } from "./weather.js";

const since = (page) => page.locator(".differs");
const facts = (page) => page.locator(".facts");
/** With somebody more, of 60 kg. */
const fuller = () => changed(THERE, load("Row 1 Left", 60));

browserTest(
  "a route opened again says what is different, until that is read",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE);
    await facts(page).waitFor();
    assert.equal(await since(page).count(), 0);

    await goTo(page, "");
    await open(page, await fuller());
    await since(page).waitFor();
    assert.match(
      await textOf(since(page)),
      /^Since \d\d:\d\dZ \+60 kg load OK$/,
    );
    // What confirms that lies over the page, until it leaves.
    await tap(page, "close-notice");
    await settled(page);
    assert.deepEqual(await faults(page), []);

    // It isn't of what is tried, and is there again with the plan.
    await row(page, "6,500 ft").click();
    assert.equal(await since(page).isVisible(), false);
    await tap(page, "undo");
    assert.equal(await since(page).isVisible(), true);

    // A reload has it, too. Once read it is gone for good.
    await page.reload();
    await since(page).waitFor();
    await tap(page, "since-read");
    assert.equal(await since(page).count(), 0);
    await page.reload();
    await facts(page).waitFor();
    assert.equal(await since(page).count(), 0);

    // The same once more: nothing is different.
    await goTo(page, "");
    await open(page, await fuller());
    await facts(page).waitFor();
    assert.equal(await since(page).count(), 0);
  },
);

/** Gets the newest forecast so long after the first, with another weather. */
async function newest(page, sky, hours, weather) {
  await dateIs(page.context(), NOW + hours * HOUR);
  sky.answer = windOf(weather);
  await openSheet(page);
  await tap(page, "wind-get");
  await until(page, "counted");
  await page.keyboard.press("Escape");
  await settled(page);
}

windTest(
  "a newer forecast says what it changes, and little isn't said",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(120, 5));
    await addWind(page);
    await settled(page);
    assert.equal(await since(page).count(), 0);

    await newest(page, sky, 0.2, always(120, 6));
    assert.equal(await since(page).count(), 0);
    // Since the one before it, which had nothing to say.
    await newest(page, sky, 0.4, always(120, 35));
    assert.match(
      await textOf(since(page)),
      /^Since 13:54Z \+\d+ min −\d+(\.\d)? L left OK$/,
    );
  },
);

windTest(
  "the first newer forecast says so too once the departure is past",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(120, 5));
    await addWind(page);
    await settled(page);

    // The flight was to leave at 14:00Z, and is counted for a later time.
    await newest(page, sky, 0.4, always(120, 35));
    assert.match(
      await textOf(since(page)),
      /^Since 13:42Z \+\d+ min −\d+(\.\d)? L left OK$/,
    );
  },
);

windTest(
  "one of the last flights says what is different since that day",
  {
    ...{ ...PC, always: true },
    begin: (sky) => {
      sky.report = reportsOf(REPORTS);
      sky.answer = windOf(always(120, 5));
    },
  },
  async ({ page, url, sky }) => {
    await until(page, "counted");
    await settled(page);
    await flightsKept(page, 1);
    await page.waitForTimeout(500);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("about:blank");

    sky.answer = windOf(always(120, 40));
    await dateIs(page.context(), NOW + 0.25 * HOUR);
    await page.goto(url);
    await lastFlights(page).first().locator("button.flight").click();
    await facts(page).waitFor();
    await settled(page);
    await since(page).waitFor();
    assert.match(
      await textOf(since(page)),
      /^Since 13:42Z \+\d+ min −\d+(\.\d)? L left( ED\w{2} runway \d\d, was \d\d)* OK$/,
    );
  },
);
