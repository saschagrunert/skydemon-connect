/**
 * The rain radar on the large map, with this test in the place of its server:
 * when there is a switch for it, what is asked for, and how its time is picked.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  becomesTrue,
  exampleFile,
  open,
  settled,
  tap,
  textOf,
  whoseOf,
} from "./pilot.js";
import { RAINY, asksForRain } from "./rains.js";
import { HOUR, NOW, THERE } from "./skies.js";

const FAULT = { status: 503, body: "" };
const MINUTE = 60_000;
const rain = (page) => act(page, "rain");
const time = (page) => textOf(page.locator(".time-play ~ .time-shown"));
const slider = (page) => page.getByLabel("Time of the radar");
const timeOf = (url) => new URL(url).searchParams.get("time");

/**
 * Tests with the example's flight, its map open large. The radar is on by
 * itself then, so `first` is what it answers from the start.
 */
function rainTest(name, options, fn) {
  const { now = NOW, first = RAINY, ...rest } = options;
  const radar = { asked: [], answer: first };
  browserTest(
    name,
    {
      ...rest,
      answer: (request) => {
        if (!asksForRain(request)) {
          return null;
        }
        // Not told the page's address.
        assert.equal(request.headers().referer, undefined);
        radar.asked.push(request.url());
        return radar.answer;
      },
    },
    async ({ page, url }) => {
      Object.assign(radar, { asked: [], answer: first });
      await dateIs(page.context(), now);
      await page.goto(url);
      await open(page, await exampleFile(THERE));
      await tap(page, "map");
      await page.locator(".big-map svg").first().waitFor();
      await settled(page);
      await fn({ page, radar });
    },
  );
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  rainTest(
    `the radar is there, its time is picked, and off it stays, on a ${device}`,
    options,
    async ({ page, radar }) => {
      const bar = page.locator(".layer:has(.time-play)");
      await page.locator(".fd-rain .fd-seen").waitFor();
      assert.equal(radar.asked.length, 1);
      const { searchParams: asked } = new URL(radar.asked[0]);
      assert.equal(asked.get("time"), "2026-06-20T13:35:00.000Z");
      assert.equal(asked.get("crs"), "EPSG:3857");
      // All of the map, in its shape.
      const [west, south, east, north] = asked
        .get("bbox")
        .split(",")
        .map(Number);
      assert.ok(west < east && south < north, asked.get("bbox"));
      const shape = (east - west) / (north - south);
      const box = await page.locator(".big-map .fd-map").boundingBox();
      assert.ok(Math.abs(shape / (box.width / box.height) - 1) < 0.05);
      assert.ok(
        Math.abs(asked.get("width") / asked.get("height") / shape - 1) < 0.05,
      );
      assert.equal(await time(page), "13:35Z radar");
      await page
        .locator(".big-map")
        .getByRole("link", { name: "DWD" })
        .waitFor();
      assert.deepEqual(
        await faults(page, { touch: options === PHONE, cuts: true }),
        [],
      );

      // Each once, also as one is looked at again.
      await slider(page).focus();
      await page.keyboard.press("ArrowRight");
      await becomesTrue(async () => (await time(page)) === "13:40Z forecast");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await becomesTrue(async () => (await time(page)) === "13:30Z radar");
      assert.deepEqual(
        radar.asked.map((url) => timeOf(url).slice(11, 16)),
        ["13:35", "13:40", "13:30"],
      );

      await rain(page).click();
      await bar.waitFor({ state: "hidden" });
      assert.equal(await page.locator(".fd-rain img").count(), 0);
      await page.reload();
      await tap(page, "map");
      await page.locator(".big-map svg").first().waitFor();
      await settled(page);
      assert.equal(await rain(page).getAttribute("aria-pressed"), "false");
      assert.equal(radar.asked.length, 3);
      await rain(page).click();
      await page.locator(".fd-rain .fd-seen").waitFor();
    },
  );
}

rainTest(
  "the radar plays from the hour before to two hours ahead",
  PC,
  async ({ page, radar }) => {
    await page.locator(".fd-rain .fd-seen").waitFor();
    await tap(page, "rain-play");
    await becomesTrue(() => radar.asked.length >= 13);
    const times = radar.asked.map(timeOf).sort();
    assert.equal(times[0], "2026-06-20T12:35:00.000Z");
    assert.equal(times.at(-1), "2026-06-20T15:35:00.000Z");
    await becomesTrue(async () => /forecast/.test(await time(page)));
    await tap(page, "rain-play");
    const stopped = await time(page);
    await page.waitForTimeout(1200);
    assert.equal(await time(page), stopped);
    assert.equal(radar.asked.length, 13);
    // It plays no more as the map is closed.
    await tap(page, "rain-play");
    await tap(page, "close");
    await page.locator(".big-map").waitFor({ state: "hidden" });
    assert.match(await whoseOf(page).then(String), /Deutscher Wetterdienst/);
  },
);

rainTest(
  "the map stays where the radar doesn't come, and says so",
  { ...PHONE, first: FAULT, wrong: /503/ },
  async ({ page, radar }) => {
    await page
      .locator(".time-play ~ .time-shown", { hasText: "didn't come" })
      .waitFor();
    radar.answer = RAINY;
    await page
      .locator("body")
      .evaluate((body) =>
        body.ownerDocument.defaultView.dispatchEvent(
          new globalThis.Event("online"),
        ),
      );
    await page
      .locator(".time-play ~ .time-shown", { hasText: "radar" })
      .waitFor();
    assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);
  },
);

for (const [when, now] of [
  ["leaves later", NOW - 3 * HOUR],
  ["has landed", NOW + 5 * HOUR],
]) {
  rainTest(
    `a flight that ${when} has no radar`,
    { ...PC, now },
    async ({ page }) => {
      assert.equal(await rain(page).isVisible(), false);
    },
  );
}

rainTest(
  "the radar goes as the flight has landed meanwhile",
  PC,
  async ({ page }) => {
    await page.locator(".fd-rain .fd-seen").waitFor();
    await dateIs(page.context(), NOW + 300 * MINUTE);
    await page.locator(".big-map .fd-map").focus();
    await page.keyboard.press("+");
    await rain(page).waitFor({ state: "hidden" });
    // Once the map has the room of the bar.
    await page.locator(".fd-rain img").waitFor({ state: "detached" });
  },
);

rainTest(
  "a newer radar comes by itself, and a time picked stays",
  PC,
  async ({ page, radar }) => {
    await page.locator(".fd-rain .fd-seen").waitFor();
    await slider(page).focus();
    await page.keyboard.press("ArrowRight");
    await becomesTrue(async () => (await time(page)) === "13:40Z forecast");
    await becomesTrue(() => radar.asked.length === 2);
    await dateIs(page.context(), NOW + 5 * MINUTE);
    const look = async () => {
      await page.locator(".big-map .fd-map").focus();
      await page.keyboard.press("+");
    };
    await look();
    await becomesTrue(async () => (await time(page)) === "13:40Z radar");
    // Not the forecast of it from before.
    const [first, second] = radar.asked.filter((url) =>
      timeOf(url).includes("13:40"),
    );
    assert.ok(second && first !== second);
    await dateIs(page.context(), NOW + 10 * MINUTE);
    await look();
    await becomesTrue(async () => (await time(page)) === "13:45Z radar");
  },
);
