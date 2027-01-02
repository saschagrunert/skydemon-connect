/**
 * Whose the data of a flight is: one line at the foot of the plan page, which a
 * tap opens, and paper has of what it shows.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import { PC, PHONE, act, open, settled, whoseOf } from "./pilot.js";
import { THERE, addWind, windTest } from "./skies.js";

const part = (page) => page.locator(".sources");

for (const [on, options] of Object.entries({ "a phone": PHONE, "a PC": PC })) {
  browserTest(
    `whose the data is stands in one line at the foot, on ${on}`,
    options,
    async ({ page, url }) => {
      await page.goto(url);
      await open(page, THERE);
      await settled(page);
      const isLast = await page.evaluate(() => {
        const bottom = (name) =>
          document.querySelector(name).getBoundingClientRect().bottom;
        return [".side", ".notams", ".sends"].every(
          (name) => bottom(name) <= bottom(".sources"),
        );
      });
      assert.ok(isLast);
      const rows = part(page).locator("dt");
      assert.equal(await rows.first().isVisible(), false);
      await act(page, "fold-sources").click();
      assert.deepEqual(await rows.allTextContents(), [
        "Airspace, frequencies, reporting points, airfield facts",
        "Obstacles, IFR waypoints, airfield hours, runways",
        "Chart",
        "Rain radar",
        "GAFOR",
        "Airfields, runways",
        "Mountains, passes",
        "Ground",
      ]);
      // Not that of the page's address, but of the folder of its files.
      const notice = part(page).getByRole("link", { name: "its notice" });
      assert.match(
        await notice.getAttribute("href"),
        /\/app-\w+\/notice\.txt$/,
      );
      for (const width of [320, 390, 820, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const all = await faults(page, { cuts: true });
        assert.deepEqual(all, [], `at ${width} px`);
        // Opened, it stays so as the page is made anew for another width.
        assert.ok(await rows.first().isVisible(), `at ${width} px`);
      }
    },
  );
}

windTest(
  "with a forecast its models are among them, and paper names whose data it has",
  PC,
  async ({ page }) => {
    await open(page, THERE);
    assert.doesNotMatch(await whoseOf(page), /Open-Meteo/);
    await addWind(page);
    await settled(page);
    assert.match(
      await whoseOf(page),
      /^Sources Weather data Open-Meteo\.com: GFS on the way, .*, CC.BY.4\.0 /,
    );
    await page.emulateMedia({ media: "print" });
    for (const [name, isThere] of [
      ["Open-Meteo.com", true],
      ["openAIP", true],
      ["DFS", true],
      ["open flightmaps", false],
    ]) {
      const link = part(page).getByText(name, { exact: true });
      assert.equal(await link.isVisible(), isThere, name);
    }
  },
);
