/**
 * The sky of the drawing on the page: the night, and with a forecast the
 * clouds and 0 °C, of what the Go part makes of them. How they look among the
 * rest, draw.browser.js tests.
 */
import assert from "node:assert/strict";
import { PC, settled, showReports } from "./pilot.js";
import {
  HOUR,
  NOW,
  addWind,
  close,
  leaveAt,
  openSheet,
  windTest,
} from "./skies.js";
import { REPORTS, always, reportsOf, windOf } from "./weather.js";

/** Clouds in the west alone, over the start of the example's flight. */
const WEST = ({ ft, longitude }) =>
  longitude < 7.9 && ft > 3000 && ft < 5000 ? 90 : 10;

/** What the drawing has of the sky. */
const skyOf = (page) =>
  page.evaluate(() => {
    const all = (selector) => [
      ...document.querySelectorAll(`.draw svg ${selector}`),
    ];
    const line = document.querySelector(".draw .fd-line").getBBox();
    const [cloud] = all(".fd-cloud").map((one) => one.getBBox());
    return {
      dark: all(".fd-dusk, .fd-night").length,
      turns: all(".fd-turn").length,
      zero: all(".fd-zero").length,
      // By how much of the flight.
      cloud: cloud && [
        (cloud.x - line.x) / line.width,
        (cloud.x + cloud.width - line.x) / line.width,
      ],
      words: all(".fd-words text")
        .map((one) => one.textContent.replace(/\s/g, " "))
        .filter((text) => /^(Sun|0 °C)/.test(text)),
    };
  });

windTest(
  "the drawing has the clouds of the forecast, and the night",
  PC,
  async ({ page, sky }) => {
    const none = { dark: 0, turns: 0, zero: 0, cloud: undefined, words: [] };
    assert.deepEqual(await skyOf(page), none);

    // Against the flight, so that it takes until the evening.
    sky.answer = windOf(always(150, 30), {
      cloud_cover: WEST,
      freezing_level_height: 1700,
    });
    await addWind(page);
    await settled(page);
    const day = await skyOf(page);
    assert.deepEqual(
      { ...day, cloud: undefined },
      {
        ...none,
        zero: 1,
        words: ["0 °C"],
      },
    );
    const [from, to] = day.cloud;
    assert.ok(Math.abs(from) < 0.02 && to > 0.3 && to < 0.9, `${from}, ${to}`);

    // From 19:00Z on, with the sunset before the landing.
    await openSheet(page);
    await leaveAt(page, NOW + 5.3 * HOUR);
    await close(page);
    await settled(page);
    const evening = await skyOf(page);
    assert.deepEqual([evening.dark, evening.turns], [1, 1]);
    assert.match(evening.words.join(), /Sunset 19:(3|4)\dZ/);

    // What is read out says it, too.
    const plot = page.locator(".draw [role=slider]");
    await plot.focus();
    await page.keyboard.press("End");
    assert.match(await plot.getAttribute("aria-valuetext"), /in the twilight$/);
  },
);

windTest(
  "a ceiling of a METAR or a TAF is a small cloud at its airfield",
  PC,
  async ({ page, sky }) => {
    const clouds = page.locator(".draw .fd-ceiling");
    /** How high they are, by the drawing's own line, ft. */
    const heights = () =>
      clouds.evaluateAll((all) => {
        const line = document.querySelector(".draw .fd-line").getBBox();
        return all.map((one) => {
          const [, y] = one.getAttribute("transform").match(/[\d.]+/g);
          return (line.y + line.height - y) / line.height;
        });
      });
    sky.report = reportsOf({
      ...REPORTS,
      "metar EDDK": REPORTS["metar EDDK"].replace("FEW042", "BKN022"),
      "taf EDDK": REPORTS["taf EDDK"].replace("SCT040", "OVC030"),
    });
    await addWind(page);
    await showReports(page);
    await clouds.first().waitFor();
    // At EDKB alone, half as high above it as the flight gets at 4,500 ft.
    const [height, ...more] = await heights();
    assert.ok(Math.abs(height - 0.51) < 0.05, String(height));
    assert.deepEqual(more, []);
  },
);
