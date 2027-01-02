/**
 * When the flight leaves, as it is compared and picked on the page: the hours
 * of the forecast beside each other, see page/hours.js, and any time in the
 * sheet. What a forecast counts for then is in forecast.browser.js.
 */
import assert from "node:assert/strict";
import { faults } from "./measures.js";
import { PC, PHONE, answers, settled, tap, tappable, textOf } from "./pilot.js";
import {
  BACK,
  HOUR,
  THERE,
  addWind,
  close,
  leaveAt,
  openSheet,
  sheet,
  windTest,
} from "./skies.js";
import { windOf } from "./weather.js";

const START = Date.parse("2026-06-20T14:00:00Z");

/** From the west, and stronger by the hour. */
const RISING = windOf(({ hours }) => [280, 10 + hours]);

const question = (page, name) => page.locator(`[data-question="${name}"]`);
const hours = (page) => page.locator(".draw .fd-option");
/** What the page says of when the flight leaves. */
const leaves = (page) => textOf(page.locator('[data-do="leaves"]'));
const spoken = (page) =>
  hours(page).evaluateAll((all) =>
    all.map((one) => one.getAttribute("aria-label")),
  );

/**
 * Asks when to leave, once all has come: Playwright stops its own tap where
 * the page moves below it, and taps again, but the page tells of the first.
 */
async function compare(page) {
  await settled(page);
  await question(page, "departure").click();
  await settled(page);
}

for (const [where, size] of [
  ["a PC", PC],
  ["a phone", PHONE],
]) {
  windTest(
    `another hour is a pick like any other on ${where}`,
    size,
    async ({ page, sky }) => {
      sky.answer = RISING;
      assert.equal(await question(page, "departure").count(), 0);
      await addWind(page);
      await compare(page);
      const before = await spoken(page);
      assert.match(before[0], /^14:00Z, planned, /);
      assert.deepEqual(
        before.map((words) => words.slice(0, 6)),
        before.map((_, i) => `${14 + i}:00Z`),
      );
      const asked = sky.asked.length + sky.fields.length;
      const top = () =>
        page
          .locator(".draw")
          .evaluate((one) => one.getBoundingClientRect().top);
      const at = await top();

      await hours(page).nth(3).click();
      await page.locator(".leaves").getByText("17:00Z").waitFor();
      await settled(page);
      assert.equal(await top(), at);
      // The same hours, each with what it had, and the page's own figures.
      assert.deepEqual(await spoken(page), before);
      const [, minutes] = /, (\d+) min,/.exec(before[3]);
      assert.match(await answers(page), new RegExp(`^Time ${minutes} min`));
      assert.match(await textOf(question(page, "departure")), /17:00Z$/);
      assert.equal(sky.asked.length + sky.fields.length, asked);

      // It stays as another question is asked, whose choices leave then, too.
      await question(page, "altitude").click();
      await settled(page);
      const pick = page.locator('.draw .fd-option[aria-checked="true"]');
      assert.match(
        await pick.getAttribute("aria-label"),
        new RegExp(`, ${minutes} min,`),
      );
      assert.deepEqual(await faults(page, { touch: size === PHONE }), []);
    },
  );
}

windTest(
  "the way back leaves later with the way there",
  { ...PC, files: [THERE, BACK] },
  async ({ page, sky }) => {
    sky.answer = RISING;
    const flight = (name) =>
      page
        .locator(".leg, .flights button")
        .filter({ hasText: name })
        .first()
        .click();
    const zulu = async () => /\d\d:\d\d/.exec(await leaves(page))[0];
    await flight("EDKB-EDFE");
    await addWind(page);
    await flight("EDFE-EDKB");
    const before = await zulu();
    await flight("EDKB-EDFE");
    await compare(page);
    await hours(page).nth(2).click();
    await page.locator(".leaves").getByText("16:00Z").waitFor();
    await flight("EDFE-EDKB");
    const after = await zulu();
    const late = (words) => Date.parse(`2026-06-20T${words}:00Z`);
    assert.ok(late(after) >= late("16:00"), `${before}, then ${after}`);
  },
);

windTest(
  "an hour says what is wrong at the airfields, and a past flight has now",
  { ...PC, now: Date.parse("2026-06-20T17:40:00Z") },
  async ({ page, sky }) => {
    sky.answer = windOf(() => [340, 12]);
    await addWind(page);
    await compare(page);
    const before = await spoken(page);
    assert.match(before[0], /^17:55Z, /);
    assert.ok(before.every((words) => !words.includes("crosswind")));
    const dark = before.map((words) => words.includes("sunset"));
    assert.deepEqual([dark[0], dark.at(-1)], [false, true], before.join("\n"));

    await tap(page, "own");
    await page.locator("#own-cross").fill("5");
    await tap(page, "keep-own");
    await settled(page);
    for (const words of await spoken(page)) {
      assert.match(words, /crosswind at ED/);
    }
  },
);

windTest(
  "any time is set from the one the page says, in steps of 5 minutes",
  PHONE,
  async ({ page, sky }) => {
    sky.answer = RISING;
    await addWind(page);
    const asked = sky.asked.length;
    await tappable(page);
    await page.locator('[data-do="leaves"]').click();
    await sheet(page).waitFor();
    const time = sheet(page).locator('[data-do="wind-time"]');
    const [earlier, later] = ["earlier", "later"].map((way) =>
      sheet(page).locator(`[data-do="wind-${way}"]`),
    );
    // None leaves before the time it takes to get ready.
    assert.equal(await earlier.getAttribute("aria-disabled"), "true");
    await earlier.dispatchEvent("click");
    assert.equal(await time.inputValue(), String(START));
    for (let i = 1; i <= 3; i++) {
      await later.click();
      assert.equal(await time.inputValue(), String(START + (i * HOUR) / 12));
    }
    await earlier.click();
    assert.equal(await time.inputValue(), String(START + HOUR / 6));
    assert.deepEqual(await faults(page, { touch: true }), []);
    await close(page);
    assert.match(await leaves(page), /14:10Z/);
    assert.equal(sky.asked.length, asked);
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.do),
      "leaves",
    );

    // That time is among the hours then, which are around it.
    await compare(page);
    const all = await spoken(page);
    assert.ok(
      all.some((words) => words.startsWith("14:10Z")),
      all.join("\n"),
    );
    await openSheet(page);
    await leaveAt(page, START + HOUR);
    await close(page);
    assert.match(await leaves(page), /15:00Z/);
  },
);
