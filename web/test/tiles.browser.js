/**
 * What a phone has instead of a page to read: the tiles below the numbers and
 * the parts they open, the bar with its three tabs, the notices that leave by
 * themselves, and the sheets a finger draws down.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  changed,
  exampleFile,
  goTo,
  load,
  open,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { NOW } from "./skies.js";
import { always, windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";

/** Each tile by the part it leads to. */
const TILES = { fuel: "fuel", balance: "weight", runways: "runways" };

const tile = (page, name) => act(page, "tile-" + name);
const said = async (page, name) =>
  (await tile(page, name).getAttribute("aria-label")).replaceAll("\u00a0", " ");
const tab = (page, name) => page.locator(".bar .tab").filter({ hasText: name });

async function fly(page, url, file = exampleFile(THERE)) {
  await dateIs(page.context(), NOW);
  await page.goto(url);
  await open(page, await file);
  await page.locator(".tiles").waitFor();
}

browserTest(
  "a tile says how its part is, and a tap goes to it and opens it",
  { ...PHONE, reducedMotion: "reduce", answer: windOf() },
  async ({ page, url }) => {
    await fly(page, url);
    assert.match(await said(page, "fuel"), /^Fuel: Enough, \d+\.\d L above/);
    assert.match(
      await said(page, "balance"),
      /^Balance: inside, \d+ mm from the forward limit$/,
    );
    // The air is only assumed, which isn't all right.
    assert.equal(await tile(page, "runways").locator(".dot.open").count(), 1);
    assert.equal(await tile(page, "fuel").locator(".ok").count(), 1);

    for (const [name, part] of Object.entries(TILES)) {
      await page.evaluate(() => window.scrollTo(0, 0));
      const its = page.locator(`[data-part="${part}"]`);
      assert.ok((await its.boundingBox()).y > 500, name);
      await tile(page, name).click();
      await page.waitForFunction((one) => {
        const { top } = document
          .querySelector(`[data-part="${one}"]`)
          .getBoundingClientRect();
        return top > -5 && top < 400;
      }, part);
      assert.equal(await its.evaluate((one) => one.matches(".folded")), false);
      assert.ok(
        await its.evaluate((one) => one.contains(document.activeElement)),
        name,
      );
    }

    // Not what is folded within the runways.
    assert.equal(
      await act(page, "fold-keys").getAttribute("aria-expanded"),
      "false",
    );

    // The part has it folded again, and says so.
    const button = act(page, "fold-fuel");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    const parts = page.locator('[data-part="fuel"] .folds');
    assert.equal((await parts.boundingBox()).height, 0);

    // The last one adds the forecast, then has the wind.
    assert.equal(await said(page, "weather"), "Weather: add forecast");
    await tile(page, "weather").click();
    await page.keyboard.press("Escape");
    await tile(page, "weather").getByText("kt").waitFor();
    assert.match(
      await said(page, "weather"),
      /^Weather: clouds and visibility not known, \d+ kt(, gusts \d+)? at ED(KB|FE)$/,
    );
  },
);

browserTest(
  "a tile has its mark for what is wrong",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, changed(THERE, load("Pilot", 280)));
    assert.match(
      await said(page, "balance"),
      /^Balance: \d+ mm too far forward$/,
    );
    assert.equal(await tile(page, "balance").locator(".dot.red").count(), 1);

    await fly(page, url, changed(THERE, load("Main Fuel Tank", 25)));
    assert.match(
      await said(page, "fuel"),
      /^Fuel: \d+\.\d L short for the trip$/,
    );
    assert.equal(await tile(page, "fuel").locator(".dot.red").count(), 1);
  },
);

browserTest(
  "a tile of what isn't checked leads to why, and is no button without a card",
  { ...PHONE, answer: windOf(always(120, 250)) },
  async ({ page, url }) => {
    const bare = (text) =>
      text.replace(/EmptyWeight="[^"]*"/, 'EmptyWeight="0"');
    await fly(page, url, changed(THERE, bare));
    assert.equal(await said(page, "balance"), "Balance: not checked");
    await tile(page, "balance").click();
    await page.waitForFunction(() => {
      const { top } = document
        .querySelector('[data-part="weight"]')
        .getBoundingClientRect();
      return top > -5 && top < 400;
    });
    const its = page.locator('[data-part="weight"]');
    assert.match(
      await textOf(its),
      /Not checked\. SkyDemon has no empty weight/,
    );
    assert.ok(
      await its.evaluate((one) => one.contains(document.activeElement)),
    );

    // In a wind too strong to fly in the page has no card of the fuel.
    await page.evaluate(() => window.scrollTo(0, 0));
    await tile(page, "fuel").waitFor();
    await tile(page, "weather").click();
    await page.keyboard.press("Escape");
    const plain = page.getByRole("group", { name: "Fuel: not checked" });
    await plain.waitFor();
    assert.equal(await page.locator('[data-part="fuel"]').count(), 0);
    assert.equal(await tile(page, "fuel").count(), 0);

    // Nor does it answer a press as one, which a tile with a card does.
    const pressed = async (one) => {
      const { x, y, width, height } = await one.boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      const shade = await one.evaluate(
        (element) => getComputedStyle(element).backgroundImage,
      );
      await page.mouse.up();
      return shade;
    };
    assert.equal(await pressed(plain), "none");
    assert.notEqual(await pressed(tile(page, "weather")), "none");
    await page.keyboard.press("Escape");
  },
);

browserTest(
  "a big screen has all of it open, without tiles",
  PC,
  async ({ page, url }) => {
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await open(page, await exampleFile(THERE));
    await page.locator(".facts").waitFor();
    // But whose the data is.
    const closed = ":is(.tiles, .unfold, .folded):not(.sources *)";
    assert.equal(await page.locator(closed).count(), 0);
    assert.ok(await page.locator('.oil[data-part="fuel"] .parts').isVisible());
  },
);

browserTest(
  "the bar leads to all three pages, and to no plan without a flight",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await settled(page);
    assert.equal(await tab(page, "Plan").getAttribute("aria-disabled"), "true");
    await tab(page, "Plan").click({ force: true });
    await settled(page);
    assert.equal(new URL(page.url()).hash, "");

    await fly(page, url);
    assert.equal(await tab(page, "Plan").getAttribute("aria-disabled"), null);
    const now = () =>
      page.locator('.bar .tab[aria-current="page"]').allInnerTexts();
    for (const name of ["Aircraft", "Flights", "Plan"]) {
      await tab(page, name).click();
      await settled(page);
      assert.deepEqual(await now(), [name]);
    }
  },
);

browserTest(
  "a page is where it was left, once a tab leads back to it",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url);
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    // Not Playwright's click, which may scroll to what it clicks first.
    const go = (name) => tab(page, name).evaluate((one) => one.click());
    await go("Aircraft");
    await settled(page);
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await go("Plan");
    await settled(page);
    assert.equal(await page.evaluate(() => window.scrollY), 600);

    // Another flight begins at its top.
    await tab(page, "Flights").click();
    await open(page, await exampleFile("EDFE-EDKB.flightplan"));
    await goTo(page, "plan");
    await settled(page);
    assert.equal(await page.evaluate(() => window.scrollY), 0);
  },
);

/** The notice that only confirms. */
const brief = (page) => page.locator(".told.brief");

browserTest(
  "a notice that only confirms leaves, by itself or with the next tap",
  PHONE,
  async ({ page, url }) => {
    await page.clock.install({ time: NOW });
    await fly(page, url);
    const openAll = async (...names) => {
      await goTo(page, "");
      await open(page, ...(await Promise.all(names.map(exampleFile))));
    };
    await openAll(DA40, CESSNA);
    const forget = async () => {
      await goTo(page, "aircraft");
      await tap(page, "forget");
      await tap(page, "forget-yes");
      await brief(page).waitFor();
    };
    await forget();
    await page.clock.runFor(7000);
    assert.equal(await brief(page).count(), 1);
    await page.clock.runFor(2000);
    assert.equal(await brief(page).count(), 0);

    await openAll(CESSNA);
    await forget();
    await page.locator("h1").first().click();
    await page.clock.runFor(100);
    assert.equal(await brief(page).count(), 0);
  },
);

browserTest(
  "a finger draws a sheet down to close it, but not by a little",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await exampleFile(DA40));
    await tap(page, "own");
    const box = page.locator("dialog[open]");
    await box.waitFor();
    const draw = (px, last = "pointerup") =>
      box.locator(".grip").evaluate(
        (grip, [by, end]) => {
          // No finger is there to capture.
          grip.setPointerCapture = () => {};
          const send = (name, clientY) =>
            grip.dispatchEvent(
              new window.PointerEvent(name, {
                bubbles: true,
                pointerId: 7,
                pointerType: "touch",
                clientY,
              }),
            );
          send("pointerdown", 300);
          send("pointermove", 300 + by);
          const moved = grip.closest("dialog").style.translate;
          send(end, 300 + by);
          return moved;
        },
        [px, last],
      );
    assert.equal(await draw(60), "0px 60px");
    assert.equal(await box.evaluate((one) => one.style.translate), "");
    assert.equal(await box.count(), 1);
    // Taken away by the browser, it stays.
    await draw(200, "pointercancel");
    assert.equal(await box.count(), 1);
    // Upwards there is nowhere to go.
    assert.equal(await draw(-60), "0px");
    await draw(200);
    await box.waitFor({ state: "detached" });
  },
);
