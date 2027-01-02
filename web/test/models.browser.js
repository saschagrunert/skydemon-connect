/**
 * What the page has of the weather where no report does, or none yet: the hours
 * at each airfield by the forecast, where its models disagree, and the weather
 * at the alternates nearby. Which of it counts, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  open,
  settled,
  showReports,
  sourcesOf,
  tap,
  textOf,
  unfold,
} from "./pilot.js";
import { THERE, addWind, close, sheet, windTest } from "./skies.js";
import { REPORTS, SHOWERY, always, reportsOf, windOf } from "./weather.js";

const lane = (page, i) => page.locator(".lane").nth(i);
const day = (page, i) => lane(page, i).locator(".day");
const gale = (page, i) => textOf(lane(page, i).locator(".breeze"));

/** Where something is, in px. */
const box = (locator) =>
  locator.evaluate((one) => {
    const { left, right, top, bottom } = one.getBoundingClientRect();
    return { left, right, top, bottom };
  });

/** Each of some widths, without a fault. */
async function fits(page, widths, touch, what = "") {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await settled(page);
    assert.deepEqual(await faults(page, { touch }), [], `${what} ${width} px`);
  }
}

for (const [where, size] of [
  ["a PC", PC],
  ["a phone", PHONE],
]) {
  windTest(
    `each airfield has its hours by the forecast on ${where}`,
    size,
    async ({ page, sky }) => {
      sky.answer = windOf(always(290, 10), SHOWERY);
      assert.equal(await page.locator(".day").count(), 0);
      await addWind(page);
      await settled(page);
      assert.equal(await page.locator(".day").count(), 2);
      assert.match(
        await day(page, 0).getAttribute("aria-label"),
        /^By ICON-D2, 13:00Z to 10:00Z: thunderstorms 18:00Z to 20:00Z; fog .*; low cloud 13:00Z to 17:00Z; rain or snow 16:00Z to 21:00Z, up to 3\.4 mm an hour; gusts up to \d+ kt$/,
      );
      const clouds = day(page, 0).locator(".of-cloud i");
      assert.equal(await clouds.count(), 21);
      assert.equal(await clouds.locator("xpath=self::*[@title]").count(), 21);
      assert.equal(
        await clouds.first().getAttribute("title"),
        "13:00Z low cloud 100 %",
      );
      assert.equal(
        await clouds.nth(6).getAttribute("title"),
        "19:00Z thunderstorms, low cloud 27 %",
      );
      assert.equal(await day(page, 0).locator(".storm").count(), 2);
      assert.equal(await textOf(day(page, 0).locator("b").nth(1)), "3.4 mm");
      assert.deepEqual(
        await day(page, 0).locator(".clocks span").allTextContents(),
        ["18Z", "00Z", "06Z"],
      );

      // The tick is in the hour the flight is there, through all of the lanes:
      // it leaves at 14:00Z and is there some 40 minutes later.
      for (const [i, from, to] of [
        [0, 1, 1.2],
        [1, 1.4, 2],
      ]) {
        const all = await box(day(page, i).locator(".of-cloud"));
        const gusts = await box(day(page, i).locator(".of-gust"));
        const tick = await box(day(page, i).locator(".there"));
        const middle = (tick.left + tick.right) / 2;
        const hour = ((middle - all.left) / (all.right - all.left)) * 21;
        assert.ok(hour > from - 0.01 && hour < to, `${i}: hour ${hour}`);
        assert.ok(tick.top <= all.top && tick.bottom >= gusts.bottom);
        // Below the compass.
        const compass = await box(lane(page, i).locator(".breeze"));
        assert.ok(compass.bottom <= all.top, `${i}`);
      }
      if (size === PC) {
        assert.match(
          await sourcesOf(page),
          / Low cloud, rain and gusts by the hour: ICON-D2\. A model knows no ceiling and misses much of the fog\. /,
        );
      }
      await fits(page, [size.viewport.width, 320, 280], size === PHONE);
    },
  );
}

/** Each model has its own wind: that of GFS is the strongest, across 26. */
const apart = ({ model }) =>
  ({
    dwd_icon_d2_native: [270, 10],
    ecmwf_ifs: [90, 11],
    ncep_gfs_global: [320, 20],
  })[model] ?? [275, 10];

windTest(
  "the runways tell where another model would make a difference",
  PHONE,
  async ({ page, sky }) => {
    sky.answer = windOf(apart);
    await addWind(page);
    await settled(page);
    assert.match(
      await gale(page, 1),
      /270° 10 kt.* ICON-D2 10 kt headwind, ?1 from the right, 2 in gusts, ?1 to 17 across by model ECMWF IFS favours 08 asphalt/,
    );
    const ring = lane(page, 1).locator(".says", { hasText: "favours" });
    assert.equal(await ring.locator(".dot.open").count(), 1);

    await tap(page, "own");
    await page.locator("#own-cross").fill("15");
    await tap(page, "keep-own");
    await settled(page);
    assert.match(
      await gale(page, 1),
      / by model GFS: 17 kt from the right.*, over your 15 kt ECMWF IFS favours 08 /,
    );
    // It is only to know, and in no answer.
    assert.equal(await lane(page, 1).locator(".dot.amber").count(), 0);
    await fits(page, [390, 320, 280], true);
    await page.setViewportSize(PHONE.viewport);

    // A METAR knows better.
    sky.report = reportsOf(REPORTS);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await open(page, THERE);
    await addWind(page);
    await showReports(page);
    assert.doesNotMatch(await gale(page, 1), /by model|favours|GFS/);
  },
);

const CLOUDED = {
  ...REPORTS,
  "metar EDDF": "EDDF 201320Z 26008KT 9999 BKN009 17/09 Q1017",
};

for (const [where, size] of [
  ["a PC", PC],
  ["a phone", PHONE],
]) {
  windTest(
    `the alternates nearby have their weather on ${where}`,
    size,
    async ({ page, sky }) => {
      const near = page.locator(".nearby li");
      const weather = near.first().locator(":scope > :last-child");
      await unfold(page, "fuel");
      assert.doesNotMatch(await textOf(near.first()), /weather/);
      assert.equal(await act(page, "nearby-weather").count(), 0);

      let answer = () => {};
      const held = new Promise((resolve) => {
        answer = resolve;
      });
      sky.report = async (request) => {
        await held;
        return reportsOf(CLOUDED)(request);
      };
      await addWind(page);
      await unfold(page, "fuel");
      assert.match(await textOf(weather), /weather not known$/);
      assert.equal(await weather.locator(".dot.open").count(), 1);
      const before = await near.first().evaluate((one) => one.offsetHeight);

      answer();
      await showReports(page);
      await unfold(page, "fuel");
      await weather.locator(".dot.amber").waitFor();
      assert.match(await textOf(near.first()), /^EDDF .* ceiling 900 ft$/);
      assert.equal(
        await near.first().evaluate((one) => one.offsetHeight),
        before,
      );
      assert.match(
        await textOf(page.locator(".near > .fine")),
        / Airspace and permission aren't checked\.$/,
      );
      await fits(page, [size.viewport.width, 320, 280], size === PHONE);
      await page.setViewportSize(size.viewport);

      await tap(page, "nearby-weather");
      assert.match(
        await textOf(sheet(page)),
        /Weather nearby .*EDDF Frankfurt Main About 14:\d\dZ ceiling 900 ft, below 1,500 ft for VFR METAR 13:20Z: 260° 8 kt , .* EDDF 201320Z 26008KT 9999 BKN009 17\/09 Q1017 TAF: .* METARs and TAFs of NOAA, by metars\.eu, clouds above ground\./,
      );
      assert.deepEqual(await faults(page, { touch: size === PHONE }), []);
      await close(page);
      // EDFE has these reports, too: each is asked for once.
      const asked = sky.reports.filter((one) => one.endsWith("EDDF"));
      assert.deepEqual(asked.sort(), ["metar EDDF", "taf EDDF"]);
    },
  );
}

windTest(
  "an hour without a report has the forecast's storm",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(290, 10), SHOWERY);
    await addWind(page);
    await page.locator('[data-question="departure"]').click();
    await settled(page);
    const words = await page
      .locator(".draw .fd-option")
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
    const of = (hour) => words.find((one) => one.startsWith(hour));
    assert.match(of("18:00Z"), /thunderstorms forecast at EDKB and EDFE/);
    assert.doesNotMatch(of("16:00Z"), /forecast/);
    assert.deepEqual(await faults(page), []);
  },
);
