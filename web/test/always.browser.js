/**
 * The forecast that comes by itself, with this test in Open-Meteo's place:
 * from when on it does, for what, how often, and what the page shows
 * meanwhile. That each comes by a tap is wind.browser.js's.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  PLAN,
  act,
  answerOf,
  answered,
  answers,
  awake,
  becomesTrue,
  changed,
  goTo,
  headline,
  open,
  row,
  settled,
  tap,
  textOf,
  forgetAll,
} from "./pilot.js";
import {
  BACK,
  DAY,
  FAILED,
  HOUR,
  NORTH,
  NOW,
  THERE,
  addWind,
  always,
  button,
  close,
  held,
  openSheet,
  setAlways,
  sheet,
  until,
  windTest,
} from "./skies.js";
import { asksForFields, asksForWind, windOf } from "./weather.js";

const ON = { ...PC, always: true };
/** Longer than the page waits before it asks by itself. */
const PASSED = 1500;
const line = (page) => textOf(page.locator(".outlook"));
const theSwitch = (page) => page.getByRole("switch");

/**
 * Has the page be left, or come back to, or, given several, one after the
 * other at once, then what is of a selector clicked.
 */
const leave = (page, isHidden, click = "") =>
  page.evaluate(
    ([all, click]) => {
      for (const isHidden of all) {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          get: () => isHidden,
        });
        document.dispatchEvent(new globalThis.Event("visibilitychange"));
      }
      if (click) {
        document.querySelector(click).click();
      }
    },
    [[isHidden].flat(), click],
  );

/** The sky of a test that opens the page itself. */
const sky = { answer: () => null };

windTest(
  "nothing is asked before the first tap, all flights are after it",
  { ...PC, always: null },
  async ({ page, sky }) => {
    assert.match(
      await line(page),
      /^Add forecast Still air\. Once added, all flights get it$/,
    );
    await open(page, NORTH);
    await page.locator(".src").getByText("2 SkyDemon routes").waitFor();
    await leave(page, true);
    await leave(page, false);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 0);
    assert.equal(await always(page), null);

    await addWind(page);
    assert.equal(sky.asked.length, 1);
    assert.equal(await always(page), true);
    assert.match(
      await line(page),
      /^Forecast \d+ kt tailwind, takeoff at 15 °C, QNH 1018$/,
    );

    // The way back makes a trip of it, which gets one for both: it is higher
    // than the first one is for, with the steps of the north moved up.
    const higher = (text) => text.replace('Level="5500"', 'Level="7500"');
    await open(page, await changed(BACK, higher));
    await page.locator(".leg").nth(1).waitFor();
    await until(page, "counted");
    assert.equal(sky.asked.length, 2);
    await page.locator(".leg").nth(1).click();
    await until(page, "counted");
    await page.reload();
    await until(page, "counted");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
    assert.equal(await page.locator(".told").count(), 0);
  },
);

windTest(
  "one that failed at the first tap turns nothing on",
  { ...PC, always: null, wrong: FAILED },
  async ({ page, sky }) => {
    sky.answer = () => answered("[]", 200);
    await button(page).click();
    await until(page, "failed");
    assert.equal(await always(page), null);
    await open(page, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a flight opened later gets its forecast, and nothing moves for it",
  { ...PHONE, always: true, begin: (sky) => void (sky.next = held(sky)) },
  async ({ page, sky }) => {
    await until(page, "asking");
    const placesNow = () =>
      page.evaluate(() =>
        [
          "#main h1",
          ".facts",
          ".outlook",
          ".sky",
          ".craft",
          ".nums",
          ".draw",
          ".limits",
          ".log",
        ].map((name) => {
          const at = document.querySelector(name).getBoundingClientRect();
          return [name, at.left, at.top];
        }),
      );
    // Its words break elsewhere on each phone. The last one is this one's.
    const places = async () => {
      const all = {};
      for (const width of [320, 375, 412, 440, PHONE.viewport.width]) {
        await page.setViewportSize({ ...PHONE.viewport, width });
        // WebKit tells the drawing of its new width a while later.
        await page.waitForTimeout(400);
        await settled(page);
        all[width] = await placesNow();
      }
      return all;
    };
    const before = await places();
    assert.equal(await line(page), "Getting it Still air until it is here");
    assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
    // Paler as long as they are for the moment, but to be read.
    assert.equal(await page.locator(".nums.waits").count(), 1);
    assert.deepEqual(await faults(page, { touch: true }), []);
    await page.waitForTimeout(500);
    assert.equal(sky.asked.length, 1);

    await sky.next();
    await until(page, "counted");
    await settled(page);
    assert.deepEqual(await places(), before);
    assert.match(await answers(page), /^Time 3\d min 41 in still air/);
    assert.equal(await page.locator(".nums.waits").count(), 0);
    assert.equal(await sheet(page).count(), 0);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);

windTest(
  "a forecast that is here is in the first figures drawn",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    await open(page, CESSNA);
    await page.locator(".air-head").waitFor();
    await page.evaluate(() => {
      const { seen } = (globalThis.shown = { seen: new Set() });
      new MutationObserver(() => {
        const state = document.querySelector("[data-wind]")?.dataset.wind;
        if (state) {
          seen.add(state);
        }
      }).observe(document.body, { subtree: true, childList: true });
    });
    await goTo(page, "plan");
    await until(page, "counted");
    for (const question of ["Power", "Altitude"]) {
      await row(page, question).click();
    }
    await row(page, "6,500 ft").click();
    await settled(page);
    assert.deepEqual(await page.evaluate(() => [...globalThis.shown.seen]), [
      "counted",
    ]);
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a failure is one quiet line, and asked again by a tap alone",
  {
    ...{ ...PHONE, always: true, wrong: FAILED },
    begin: (sky) => void (sky.answer = () => null),
  },
  async ({ page, sky }) => {
    await until(page, "failed");
    assert.equal(await line(page), "No forecast can't be reached Try again");
    assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
    assert.equal(await page.locator(".nums.waits").count(), 0);
    assert.equal(await sheet(page).count(), 0);
    assert.equal(await page.locator(".told").count(), 0);
    assert.deepEqual(await faults(page, { touch: true }), []);

    // Nothing the pilot does meanwhile, nor coming back, asks again.
    await row(page, "6,500 ft").click();
    await goTo(page, "aircraft");
    await headline(page).waitFor();
    await goTo(page, "plan");
    await leave(page, true);
    await dateIs(page.context(), NOW + HOUR / 10);
    await leave(page, false);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    await until(page, "failed");

    // Why, at length, is a tap away.
    await openSheet(page);
    await sheet(page).getByText("No forecast came").waitFor();
    await close(page);
    await until(page, "failed");

    sky.answer = windOf();
    await tap(page, "wind-again");
    await until(page, "counted");
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "without a connection it is asked for once that is there again",
  {
    ...{ ...ON, wrong: FAILED },
    begin: (_, page) => page.context().setOffline(true),
  },
  async ({ page, sky }) => {
    await until(page, "failed");
    assert.equal(await line(page), "No forecast No connection Try again");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 0);
    await page.context().setOffline(false);
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "Open-Meteo's own limit ends it for an hour, but not a tap",
  { ...ON, wrong: FAILED },
  async ({ page, sky }) => {
    await until(page, "counted");
    sky.answer = () => answered('{"error":true,"reason":"Limit"}', 429);
    await openSheet(page);
    await tap(page, "wind-get");
    await sheet(page).getByText("takes no more requests").waitFor();
    await close(page);
    assert.equal(sky.asked.length, 2);
    // Another flight isn't asked for.
    await open(page, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await until(page, "failed");
    assert.match(await line(page), /limit is reached Try again$/);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
    sky.answer = windOf();
    await tap(page, "wind-again");
    await until(page, "counted");
    assert.equal(sky.asked.length, 3);
  },
);

windTest(
  "coming back after 6 hours renews it, once, and not while hidden",
  { ...ON, now: NOW - 7 * HOUR },
  async ({ page, sky }) => {
    await until(page, "counted");
    const before = await line(page);
    await leave(page, true);
    await dateIs(page.context(), NOW - HOUR - 60_000);
    await leave(page, false);
    await page.waitForTimeout(PASSED);
    // Not quite 6 hours.
    assert.equal(sky.asked.length, 1);

    await leave(page, true);
    await dateIs(page.context(), NOW - HOUR + 60_000);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    const next = held(sky);
    await leave(page, false);
    await until(page, "asking");
    // What was counted stays meanwhile, as it is.
    assert.equal(await line(page), before.replace("Forecast", "Getting it"));
    assert.equal(await page.locator(".nums.waits").count(), 0);
    await page.waitForTimeout(600);
    await next();
    await until(page, "counted");
    await leave(page, true);
    await leave(page, false);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "a page that stays in front says by itself that its forecast is old, and renews it",
  { ...PC, now: NOW - 7 * HOUR },
  async ({ page, sky }) => {
    await addWind(page);
    const got = NOW - 7 * HOUR;
    // The timer is set by what the clock says as the page is drawn last.
    const turns = async (before, after) => {
      await dateIs(page.context(), before);
      await leave(page, true);
      await leave(page, false);
      await settled(page);
      await dateIs(page.context(), after);
    };
    await turns(got + 6 * HOUR - 1, got + 6 * HOUR);
    await becomesTrue(async () => /6 h old/.test(await line(page)));
    await turns(got + 7 * HOUR - 1, got + 7 * HOUR);
    await becomesTrue(async () => /7 h old/.test(await line(page)));
    assert.equal(sky.asked.length, 1);

    // For who has it come by itself a new one does, once.
    await setAlways(page, true);
    await turns(got + 7 * HOUR + 1000, got + 7 * HOUR + 2000);
    await becomesTrue(() => sky.asked.length === 2);
    await until(page, "counted");
    assert.doesNotMatch(await line(page), /old/);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "a narrow phone says it in one line, also where no newer one came",
  {
    ...{ ...PHONE, always: null, wrong: FAILED },
    viewport: { width: 320, height: 700 },
  },
  async ({ page, sky }) => {
    const below = () =>
      page.locator(".craft").evaluate((one) => one.getBoundingClientRect().y);
    await settled(page);
    const top = await below();
    assert.equal(await line(page), "Add forecast Once added, all get it");
    sky.answer = windOf(undefined, { precipitation: 1 });
    await addWind(page);
    await settled(page);
    assert.equal(await line(page), "Forecast 20 kt tail, 15 °C, rain");
    assert.equal(await below(), top);

    sky.answer = () => null;
    await leave(page, true);
    await dateIs(page.context(), NOW + 20 * HOUR);
    await leave(page, false);
    await act(page, "wind-again").waitFor();
    await until(page, "old");
    await settled(page);
    assert.equal(await line(page), "20 h old 20 kt tail Try again");
    assert.equal(await below(), top);
    assert.deepEqual(await faults(page, { touch: true }), []);
    assert.equal(sky.asked.length, 2);

    sky.answer = windOf();
    await tap(page, "wind-again");
    await until(page, "counted");
    assert.equal(await act(page, "wind-again").count(), 0);
  },
);

windTest(
  "a flight on its way keeps the forecast it is flown by, till it is over",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    const windy = await answers(page);
    await leave(page, true);
    // It left at 14:00Z.
    await dateIs(page.context(), NOW + 6.1 * HOUR);
    await leave(page, false);
    await until(page, "old");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    assert.equal(await answers(page), windy);
    assert.match(await line(page), /^6 h old \d+ kt tailwind/);

    // The next day it is to be flown anew.
    await leave(page, true);
    await dateIs(page.context(), NOW + 18 * HOUR);
    await leave(page, false);
    await until(page, "counted");
    await page.locator(".leaves").getByText("08:00Z").waitFor();
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "one that is only passed by isn't asked for until it is looked at",
  { ...ON, begin: (_, page) => leave(page, true) },
  async ({ page, sky }) => {
    await leave(page, false, 'a[href="#aircraft"]');
    await headline(page).waitFor();
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 0);
    await goTo(page, "plan");
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "turned off on its way, and on again, it is asked for anew",
  { ...ON, begin: (sky) => void held(sky) },
  async ({ page, sky }) => {
    await until(page, "asking");
    const { length: first } = sky.asked;
    await goTo(page, "aircraft");
    await tap(page, "wind-never");
    await goTo(page, "plan");
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    const { length } = sky.asked;
    assert.ok(length <= first + 1, String(length));
    sky.answer = windOf();
    await setAlways(page, true);
    await leave(page, true);
    await leave(page, false);
    await until(page, "counted");
    assert.equal(sky.asked.length, length + 1);
  },
);

windTest(
  "a trip whose other flight no forecast reaches yet asks once",
  {
    ...{ ...ON, files: [THERE, BACK], wrong: FAILED },
    now: NOW - 7 * DAY + HOUR,
  },
  async ({ page, sky }) => {
    await until(page, "counted");
    await goTo(page, "aircraft");
    await headline(page).waitFor();
    await goTo(page, "plan");
    await until(page, "counted");
    await page.locator(".leg").nth(1).click();
    await until(page, "ahead");
    await page.locator(".leg").nth(0).click();
    await until(page, "counted");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    // Why no newer one came stays to be read.
    sky.answer = () => null;
    await openSheet(page);
    await tap(page, "wind-get");
    await sheet(page).getByText("No forecast came").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await sheet(page).getByText("No forecast came").count(), 1);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "the soonest departure picked is counted, and not to be asked for again",
  { ...ON, now: NOW - 3 * DAY },
  async ({ page, sky }) => {
    await until(page, "counted");
    await openSheet(page);
    await sheet(page)
      .locator('[data-do="wind-day"]')
      .selectOption({ label: "Today" });
    await act(page, "wind-get").getByText("Get the newest").waitFor();
    assert.equal(await sheet(page).getByText("isn't here yet").count(), 0);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "all is forgotten also while the first forecast is on its way",
  { ...PC, always: null, wrong: FAILED },
  async ({ page, sky }) => {
    const next = held(sky);
    await button(page).click();
    await until(page, "asking");
    await goTo(page, "aircraft");
    // A database that is slow to go.
    await page.evaluate(() => {
      const { deleteDatabase } = indexedDB;
      indexedDB.deleteDatabase = (name) => {
        const slow = {};
        setTimeout(() => {
          const real = deleteDatabase.call(indexedDB, name);
          real.onsuccess = (event) => slow.onsuccess?.(event);
        }, 1000);
        return slow;
      };
    });
    await forgetAll(page);
    await act(page, "forget-yes").click();
    await next();
    await page.waitForTimeout(PASSED);
    await awake(page);
    assert.equal(await always(page), null);
  },
);

windTest(
  "one the page was left for is asked for as it is looked at again",
  { ...ON, begin: (_, page) => leave(page, true) },
  async ({ page, sky }) => {
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 0);
    // Left again before it was sent.
    await leave(page, [false, true]);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 0);
    await leave(page, false);
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a flight put back to still air stays so, also over a reload",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    await openSheet(page);
    await tap(page, "wind-off");
    await until(page, "still");
    assert.equal(await line(page), "Add forecast Still air");
    await page.reload();
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    assert.equal(await always(page), true);
    // The next one is another one's, by the pilot's tap.
    await addWind(page);
    await page.reload();
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "one stopped on its way isn't asked for again",
  {
    ...ON,
    begin: async (sky, page) => {
      held(sky);
      await leave(page, true);
    },
  },
  async ({ page, sky }) => {
    // A tap to add it that comes a moment after the page began to is no stop.
    await leave(page, false, '[data-wind="asking"]');
    await until(page, "asking");
    await page.waitForTimeout(1000);
    await becomesTrue(() => sky.asked.length > 0);
    await button(page).click();
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    await leave(page, true);
    await leave(page, false);
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    await until(page, "still");
  },
);

windTest(
  "the switch turns it off at once, for good",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    await openSheet(page);
    assert.equal(await theSwitch(page).isChecked(), true);
    await sheet(page).getByText("Always add the forecast").click();
    assert.equal(await theSwitch(page).isChecked(), false);
    assert.equal(await always(page), false);
    assert.deepEqual(await faults(page, {}), []);
    await close(page);
    // This flight keeps what it has, the next one gets none.
    await until(page, "counted");
    await open(page, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
    // Nor does a forecast by hand turn it on again.
    await addWind(page);
    assert.equal(await always(page), false);
    await page.reload();
    await until(page, "counted");
    assert.equal(await always(page), false);

    // On again it is for the flight shown at once.
    await openSheet(page);
    await tap(page, "wind-off");
    await addWind(page);
    await openSheet(page);
    await theSwitch(page).focus();
    await page.keyboard.press("Space");
    assert.equal(await always(page), true);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "another departure is asked for by itself, the last one picked alone",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    await openSheet(page);
    const day = sheet(page).locator('[data-do="wind-day"]');
    await day.selectOption({ label: "Tomorrow" });
    await page.waitForTimeout(100);
    await day.selectOption({ index: 2 });
    await page
      .locator(".facts")
      .getByText(/Mon.*14:00Z/)
      .waitFor();
    assert.equal(sky.asked.length, 2);
    assert.match(
      new URL(sky.asked[1].url()).searchParams.get("start_hour"),
      /^2026-06-22T/,
    );
    await close(page);
    await until(page, "counted");
  },
);

windTest(
  "a flight too far ahead asks nothing, and opens nothing",
  { ...ON, now: NOW - 12 * DAY },
  async ({ page, sky }) => {
    await until(page, "ahead");
    await page.waitForTimeout(PASSED);
    assert.equal(
      (await line(page)).replace(/\s/g, " "),
      "No forecast yet for Sat 20 Jun",
    );
    assert.equal(sky.asked.length, 0);
    assert.equal(await sheet(page).count(), 0);
  },
);

browserTest(
  "the example gets none by itself, nor does one tried there turn it on",
  { ...PC, answer: (request) => windOf()(request) },
  async ({ page, url }) => {
    let asked = 0;
    page.on("request", (request) => {
      asked += asksForWind(request) && !asksForFields(request) ? 1 : 0;
    });
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    assert.equal(await line(page), "Add forecast Still air");
    await addWind(page);
    assert.equal(await always(page), null);
    await openSheet(page);
    assert.equal(await theSwitch(page).count(), 0);
    await close(page);
    assert.equal(asked, 1);

    // Nor where the pilot's own flights get theirs.
    await setAlways(page, true);
    const other = await page.context().newPage();
    other.on("request", (request) => {
      asked += asksForWind(request) && !asksForFields(request) ? 1 : 0;
    });
    await other.goto(url);
    await awake(other);
    await tap(other, "example");
    await until(other, "still");
    await other.waitForTimeout(PASSED);
    assert.equal(asked, 1);
  },
);

browserTest(
  "one of the example that comes on the start page turns nothing on",
  { ...PC, answer: (request) => sky.answer(request) },
  async ({ page, url }) => {
    const next = held(sky);
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await button(page).click();
    await until(page, "asking");
    await page.goBack();
    await act(page, "example").waitFor();
    await next();
    await page.waitForTimeout(PASSED);
    assert.equal(await always(page), null);
  },
);

windTest(
  "two tabs share the switch, and each asks for its own flight",
  ON,
  async ({ page, sky, url }) => {
    await until(page, "counted");
    const other = await page.context().newPage();
    await other.goto(url);
    await open(other, THERE);
    await until(other, "counted");
    assert.equal(sky.asked.length, 2);
    // Off in one is off in both.
    await openSheet(other);
    await theSwitch(other).click();
    await open(page, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 2);
    await addWind(page);
    await openSheet(page);
    assert.equal(await theSwitch(page).isChecked(), false);
    await other.close();
  },
);

browserTest(
  "a browser that keeps nothing has it until the page is closed, and says so",
  { ...PC, answer: (request) => windOf()(request) },
  async ({ page, url }) => {
    let asked = 0;
    page.on("request", (request) => {
      asked += asksForWind(request) && !asksForFields(request) ? 1 : 0;
    });
    await dateIs(page.context(), NOW);
    await page.addInitScript(() => {
      Object.defineProperty(globalThis, "localStorage", {
        get: () => {
          throw new Error("SecurityError");
        },
      });
    });
    await page.goto(url);
    await open(page, THERE);
    await page.locator(".facts").waitFor();
    await addWind(page);
    await openSheet(page);
    assert.equal(await theSwitch(page).isChecked(), true);
    await sheet(page)
      .getByText("This browser keeps that only until you close or reload")
      .waitFor();
    await close(page);
    await open(page, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await until(page, "counted");
    assert.equal(asked, 2);
    await openSheet(page);
    await theSwitch(page).click();
    assert.equal(await theSwitch(page).isChecked(), false);
    await page.reload();
    await page.locator(".facts").waitFor();
    await page.waitForTimeout(PASSED);
    assert.equal(asked, 2);
  },
);

windTest(
  "the Aircraft page turns it off and on, and all of it is forgotten there",
  ON,
  async ({ page, sky }) => {
    await until(page, "counted");
    await goTo(page, "aircraft");
    const words = page.getByText("Every flight gets its forecast");
    await words.waitFor();
    await tap(page, "wind-never");
    assert.equal(await words.count(), 0);
    assert.equal(await always(page), false);
    await page.getByText("Forecasts only as you tap").waitFor();
    await tap(page, "wind-ever");
    await words.waitFor();
    assert.equal(await always(page), true);

    await forgetAll(page);
    await sheet(page).getByText("the switch of the forecast").waitFor();
    await tap(page, "forget-yes");
    await awake(page);
    assert.equal(await always(page), null);
    assert.equal(await page.getByText("Forecasts only as you tap").count(), 0);
    await open(page, THERE);
    await until(page, "still");
    await page.waitForTimeout(PASSED);
    assert.equal(sky.asked.length, 1);
  },
);

browserTest(
  "a plan from SimBrief gets its forecast, too",
  {
    ...PC,
    answer: (request) => windOf()(request) ?? answerOf(PLAN),
  },
  async ({ page, url }) => {
    let asked = 0;
    page.on("request", (request) => {
      asked += asksForWind(request) && !asksForFields(request) ? 1 : 0;
    });
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await setAlways(page, true);
    await open(page, THERE);
    await until(page, "counted");
    await tap(page, "import");
    await page.locator("#simbrief-user").fill("pilot");
    await tap(page, "import-go");
    await page.locator(".its").first().waitFor();
    await until(page, "counted");
    await page.waitForTimeout(PASSED);
    assert.ok(asked <= 2, String(asked));
  },
);
