/**
 * The GAFOR on the large map, with this test in the place of the branch it is
 * on: what is asked for, how it is drawn, and what is told of a place.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { FINE, SHUT, asksForGafor, gaforFrom } from "./gafors.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  answered,
  becomesTrue,
  exampleFile,
  open,
  settled,
  tap,
  tappable,
  textOf,
} from "./pilot.js";
import { HOUR, NOW, THERE } from "./skies.js";

const FROM = "2026-06-20T12:00:00Z";
const FAULT = { status: 503, body: "" };
/** Bonn-Hangelar's area, closed from 16Z on, and Egelsbach's. */
const [HANGELAR, EGELSBACH] = ["35", "45"];
const MIST = {
  ...{ class: "D4", ceilingFt: 1200, visibilityM: 6400, weather: "ISOL DZ" },
};
const sent = gaforFrom(FROM, {
  [`DE${HANGELAR}`]: [FINE, MIST, SHUT],
});

const gafor = (page) => act(page, "gafor");
const isPressed = (page) => gafor(page).getAttribute("aria-pressed");
const time = (page) => textOf(page.locator(".gafor-bar .time-shown"));
const label = (page, words) =>
  page.locator(".big-map .fd-gafor-label", { hasText: words });
const told = (page) => page.locator(".big-map .map-station");

/** Tests with the example's flight, its map open large. */
function gaforTest(name, options, fn) {
  const { now = NOW, files = [THERE], comes = sent, ...rest } = options;
  const branch = { asked: 0, answer: null };
  browserTest(
    name,
    {
      ...rest,
      answer: (request) => {
        if (!asksForGafor(request)) {
          return null;
        }
        // Not told the page's address.
        assert.equal(request.headers().referer, undefined);
        branch.asked++;
        return branch.answer ?? FAULT;
      },
    },
    async ({ page, url }) => {
      Object.assign(branch, {
        asked: 0,
        answer: comes && answered(JSON.stringify(comes)),
      });
      await dateIs(page.context(), now);
      await page.goto(url);
      await open(page, ...(await Promise.all(files.map(exampleFile))));
      await openMap(page);
      await fn({ page, branch });
    },
  );
}

async function openMap(page) {
  await tap(page, "map");
  await page.locator(".big-map svg").first().waitFor();
  await settled(page);
}

/** Clicks a label's middle: it lets a tap through to the map. */
async function tapLabel(page, words) {
  await tappable(page);
  const { x, y, width, height } = await label(page, words).boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  const how = { touch: options === PHONE, cuts: true };
  gaforTest(
    `the GAFOR is there, its time is picked, and off it stays, on a ${device}`,
    options,
    async ({ page, branch }) => {
      const bar = page.locator(".gafor-bar");
      // That of the departure, after 14Z.
      await label(page, `${HANGELAR} D4`).waitFor();
      await label(page, `${EGELSBACH} C`).waitFor();
      assert.equal(await time(page), "14–16Z GAFOR");
      assert.match(
        await textOf(bar),
        /Calculated by SkyDemonConnect from DWD's weather model, not an official GAFOR\./,
      );
      assert.deepEqual(await faults(page, how), []);

      await page.getByLabel("Time of the GAFOR").focus();
      await page.keyboard.press("ArrowRight");
      await label(page, `${HANGELAR} X`).waitFor();
      assert.equal(await time(page), "16–18Z GAFOR");

      await tapLabel(page, `${HANGELAR} X`);
      await told(page).getByText("Widespread fog").waitFor();
      const words = await textOf(told(page));
      assert.match(words, /^35 /);
      assert.match(words, /Closed.*Below 1,.*the reference.*0\.9\skm/);
      assert.deepEqual(await faults(page, how), []);
      // The same once more reads it no more.
      await tapLabel(page, `${HANGELAR} X`);
      await told(page).waitFor({ state: "hidden" });

      await tap(page, "gafor-legend");
      await told(page).getByText("GAFOR classes").waitFor();
      assert.equal(await told(page).locator("table").count(), 2);
      assert.deepEqual(await faults(page, how), []);

      // It is asked for once, and off it stays, also as the page is loaded
      // anew.
      await tap(page, "close");
      await openMap(page);
      await label(page, `${HANGELAR} D4`).waitFor();
      await gafor(page).click();
      await bar.waitFor({ state: "hidden" });
      assert.equal(await page.locator(".big-map .fd-gafor-area").count(), 0);
      await page.reload();
      await openMap(page);
      assert.equal(await isPressed(page), "false");
      assert.equal(await bar.isVisible(), false);
      assert.equal(branch.asked, 1);
    },
  );
}

gaforTest(
  "the map stays where no GAFOR comes, and says so",
  { ...PHONE, wrong: /503/, comes: null },
  async ({ page, branch }) => {
    await page.getByText("No GAFOR came.").waitFor();
    assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);
    branch.answer = answered("<html>");
    await tap(page, "gafor-again");
    await becomesTrue(() => branch.asked === 2);
    await page.getByText("No GAFOR came.").waitFor();
    branch.answer = answered(JSON.stringify(sent));
    await tap(page, "gafor-again");
    await label(page, `${HANGELAR} D4`).waitFor();
  },
);

gaforTest(
  "a GAFOR that is over isn't shown",
  { ...PC, now: NOW + 72 * HOUR },
  async ({ page }) => {
    assert.equal(await isPressed(page), "false");
    await gafor(page).click();
    await page.getByText("No GAFOR came.").waitFor();
    assert.equal(await page.locator(".big-map .fd-gafor-area").count(), 0);
  },
);

gaforTest(
  "a newer GAFOR comes by itself, and a time picked stays",
  PC,
  async ({ page, branch }) => {
    await label(page, `${HANGELAR} D4`).waitFor();
    await page.getByLabel("Time of the GAFOR").focus();
    await page.keyboard.press("ArrowRight");
    await label(page, `${HANGELAR} X`).waitFor();
    // One that begins two hours later, without the fog.
    branch.answer = answered(JSON.stringify(gaforFrom("2026-06-20T14:00:00Z")));
    await dateIs(page.context(), NOW + HOUR);
    await page.locator(".big-map .fd-map").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("-");
    await label(page, `${HANGELAR} C`).waitFor();
    assert.equal(await time(page), "16–18Z GAFOR");
    assert.equal(branch.asked, 2);
  },
);

gaforTest(
  "a flight that left has the GAFOR of now, at a tap",
  { ...PC, now: NOW + 4 * HOUR },
  async ({ page }) => {
    assert.equal(await isPressed(page), "false");
    await gafor(page).click();
    await label(page, `${EGELSBACH} C`).waitFor();
    // At 17:42Z.
    assert.equal(await time(page), "16–18Z GAFOR");
  },
);

gaforTest(
  "a flight after the GAFOR's end has its last period, and is told so",
  {
    ...PC,
    now: NOW - 40 * HOUR,
    comes: gaforFrom("2026-06-18T22:00:00Z", {}, 3),
  },
  async ({ page }) => {
    await page.getByText("It doesn't go as far as your departure.").waitFor();
    assert.equal(await time(page), "Fri 02–04Z GAFOR");
  },
);
