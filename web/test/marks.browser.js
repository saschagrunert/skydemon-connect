/**
 * What the forecast's weather, its pressure and the mountains add to the profile:
 * signs on the altitudes and at the line, flight levels where they really are,
 * and the names of passes and peaks in the large one.
 */
import assert from "node:assert/strict";
import {
  PC,
  PHONE,
  becomesTrue,
  exampleFile,
  settled,
  tap,
  tappable,
} from "./pilot.js";
import { THERE, addWind, windTest } from "./skies.js";
import { always, windOf } from "./weather.js";

/** From south of Innsbruck by the Silvretta to the Gotthard. */
const ALPS =
  '<PrimaryRoute Start="N470000.00 E0113000.00" Level="FL105">' +
  '<RhumbLineRoute To="N465000.00 E0100700.00" Level="FL105" />' +
  '<RhumbLineRoute To="N463000.00 E0083000.00" Level="FL105" /></PrimaryRoute>';

/** The example's flight with another route. */
async function overAlps() {
  const { buffer, ...file } = await exampleFile(THERE);
  const text = buffer
    .toString()
    .replace(/<PrimaryRoute[^]*<\/PrimaryRoute>/, ALPS);
  return { ...file, name: "Alps.flightplan", buffer: Buffer.from(text) };
}

const ALPINE = {
  files: [await overAlps()],
  now: Date.parse("2026-06-20T09:45:00Z"),
};

/** Low pressure, clouds up to where it is freezing, and storms in the west. */
const STORMY = windOf(always(250, 12), {
  pressure_msl: 992.4,
  freezing_level_height: 2600,
  cloud_cover: ({ ft, longitude }) =>
    ft > 6000 && ft < 12_000 && longitude > 9.6 ? 95 : 5,
  weather_code: ({ longitude }) => (longitude < 9.3 ? 95 : 3),
});

const drawing = (page) => page.locator(".draw");
const option = (page, name) =>
  drawing(page).getByRole("radio", { name: new RegExp("^" + name) });
const large = (page) => page.locator(".fd-profile");
const wordsIn = async (page) =>
  (await large(page).locator("text").allTextContents()).join(" | ");

for (const [on, options] of Object.entries({ "a phone": PHONE, "a PC": PC })) {
  windTest(
    `the weather and the mountains are in the profile on ${on}`,
    { ...options, ...ALPINE },
    async ({ page, sky }) => {
      assert.equal(await drawing(page).locator(".fd-weather").count(), 0);
      sky.answer = STORMY;
      await addWind(page);
      await settled(page);

      const planned = await option(page, "FL105").getAttribute("aria-label");
      assert.match(
        planned,
        /through thunderstorms and clouds with ice by the forecast/,
      );
      // One sign on each, the worst, and both of them at the line.
      assert.equal(
        await option(page, "FL105").locator(".fd-weather").count(),
        1,
      );
      assert.ok(
        (await drawing(page).locator(".fd-words .fd-weather").count()) >= 2,
      );

      await tap(page, "profile");
      await large(page).locator("svg").first().waitFor();
      await tappable(page);
      // The names come once the large profile is open.
      await becomesTrue(async () =>
        /▲ \D+, [\d,]+ ft/.test(await wordsIn(page)),
      );
      await settled(page);
      const words = await wordsIn(page);
      for (const one of [
        /FL105 is 9,900 ft at QNH 992/,
        /Ice/,
        /Thunderstorms/,
      ]) {
        assert.match(words, one);
      }
      // The closer one looks, the more of them have room.
      const passes = large(page).locator(".fd-pass");
      const closer = page.getByRole("button", { name: "Look closer" });
      await closer.click();
      await closer.click();
      await becomesTrue(async () => (await passes.count()) > 0);
    },
  );
}
