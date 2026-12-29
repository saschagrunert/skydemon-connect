/**
 * What becomes of a forecast that is here, see page/air.js: which flights it
 * counts for and when these leave, as the pilot opens, closes and picks
 * something else, and as the next one comes. The rest is in wind.browser.js.
 */
import assert from "node:assert/strict";
import { dateIs } from "./date.js";
import {
  PC,
  PHONE,
  act,
  answered,
  answers,
  changed,
  drop,
  goOn,
  kept,
  open,
  row,
  settled,
  stopAfter,
  tap,
  textOf,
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
  button,
  close,
  leaveAt,
  openSheet,
  sheet,
  until,
  windTest,
} from "./skies.js";
import { asksForFields, windOf } from "./weather.js";

const MINUTE = 60_000;
/** What the route's times count, 100 ns each. */
const TICKS = 10_000n;

/** A wind that turns with the hours, from behind to against the flight. */
const TURNING = ({ hours }) => [310 + hours * 60, 30];

const flightNamed = (page, name) =>
  page.locator(".leg, .flights button").filter({ hasText: name }).first();
/** What a screen reader was told last. */
const status = async (page) =>
  (await page.locator("p.sr[aria-live]").allTextContents()).join("");
const notice = (page, text) => page.locator("#main").getByText(text);
const LESS = "The forecast doesn't cover all of this flight now.";

/** The route of a file as it leaves so much later. */
const later = (name, ms) =>
  changed(name, (text) =>
    text.replace(
      /( Time=")(\d+)/,
      (_, before, ticks) => before + (BigInt(ticks) + BigInt(ms) * TICKS),
    ),
  );

/** When the flights of a trip leave, by what the page says of each. */
async function departures(page) {
  const times = [];
  for (const name of ["EDKB-EDFE", "EDFE-EDKB"]) {
    await flightNamed(page, name).click();
    const facts = page.locator(".facts").getByText(/\dZ/);
    times.push(/\d\d:\d\dZ/.exec(await textOf(facts.first()))[0]);
  }
  return times;
}

/** Another flight, from Cologne, which is no trip with the example's. */
async function fromCologne(from = "N505157.00 E0070834.00", name = "EDDK") {
  const file = await changed(THERE, (text) =>
    text.replaceAll("N504607.55 E0070950.15", from),
  );
  return { ...file, name: `${name}-EDFE.flightplan` };
}

/** Gets the newest forecast by the sheet, and closes that. */
async function getNewest(page) {
  await openSheet(page);
  await tap(page, "wind-get");
  await sheet(page).getByText("got just now").waitFor();
  await until(page, "counted");
  await close(page);
}

/** Has the browser have room for so many letters of the tab's alone. */
const fillTab = (page, letters) =>
  page.addInitScript((most) => {
    const { prototype } = globalThis.Storage;
    const { setItem } = prototype;
    prototype.setItem = function (key, value) {
      const all = Object.entries({ ...this, [key]: value });
      const length = all.reduce((sum, [, one]) => sum + one.length, 0);
      if (this === sessionStorage && length > most) {
        throw new DOMException("full", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
  }, letters);

/** Has the answers wait: next answers the last request. */
function heldBack(sky) {
  const waiting = [];
  sky.answer = (request) =>
    asksForFields(request)
      ? windOf()(request)
      : new Promise((resolve) => {
          waiting.push(() => resolve(windOf()(request)));
        });
  return { next: () => waiting.pop()() };
}

windTest(
  "every row is counted for the departure shown",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(TURNING);
    await addWind(page);
    const high = row(page, "6,500 ft");
    const at14 = await high.getAttribute("aria-label");
    await openSheet(page);
    await leaveAt(page, NOW + 3 * HOUR + 18 * MINUTE);
    await page.locator(".facts").getByText("17:00Z").waitFor();
    await close(page);
    const at17 = await high.getAttribute("aria-label");
    assert.notEqual(at17, at14);
    // As it says when picked: the row was of the same air.
    await high.click();
    const [, minutes] = /^Time (\d+) min/.exec(await answers(page));
    assert.match(at17, new RegExp(` ${minutes} min,`));
  },
);

windTest(
  "back to still air the flight leaves as its route does, too",
  PC,
  async ({ page }) => {
    await addWind(page);
    await openSheet(page);
    await leaveAt(page, NOW + 78 * MINUTE);
    await page.locator(".facts").getByText("15:00Z").waitFor();
    await tap(page, "wind-off");
    await until(page, "still");
    await page.locator(".facts").getByText("14:00Z").waitFor();
    // Nor is it for the other time that the wind is added again.
    await addWind(page);
    await page.locator(".facts").getByText("14:00Z").waitFor();
  },
);

windTest(
  "the time picked for one flight of a trip outlasts what the other tries",
  { ...PC, files: [THERE, BACK] },
  async ({ page }) => {
    const at = (hour) => NOW + 18 * MINUTE + (hour - 14) * HOUR;
    /** Has a flight leave at an hour, and says when both do. */
    const leaves = async (name, hour) => {
      await flightNamed(page, name).click();
      await openSheet(page);
      await leaveAt(page, at(hour));
      const words = await textOf(sheet(page));
      await close(page);
      return [
        /EDKB-EDFE leaves at (\S+), not at (\S+) as picked\./.exec(words),
        await departures(page),
      ];
    };
    await addWind(page);
    assert.deepEqual(await leaves("EDKB-EDFE", 15), [
      null,
      ["15:00Z", "16:30Z"],
    ]);
    // Tried before the first one lands: that leaves by its route then.
    const [aside, times] = await leaves("EDFE-EDKB", 15);
    assert.deepEqual(aside?.slice(1), ["14:00Z", "15:00Z"]);
    assert.deepEqual(times, ["14:00Z", "15:00Z"]);
    assert.deepEqual(await leaves("EDFE-EDKB", 18), [
      null,
      ["15:00Z", "18:00Z"],
    ]);

    // The other way round, over a newer forecast, which moves nothing.
    assert.deepEqual((await leaves("EDKB-EDFE", 20))[1], ["20:00Z", "21:15Z"]);
    await dateIs(page.context(), NOW + MINUTE);
    await getNewest(page);
    assert.deepEqual(await departures(page), ["20:00Z", "21:15Z"]);
    assert.deepEqual((await leaves("EDKB-EDFE", 14))[1], ["14:00Z", "18:00Z"]);
  },
);

windTest(
  "the wind is for the route picked of a trip's other flight, too",
  { ...PC, files: [THERE, BACK] },
  async ({ page }) => {
    const late = await later(BACK, 90 * MINUTE);
    await open(page, { ...late, name: "EDFE-EDKB late.flightplan" });
    await page.locator(".src").getByText("3 SkyDemon routes").waitFor();
    await flightNamed(page, "EDFE-EDKB").click();
    await row(page, "Route").click();
    await page.locator(".hero").getByRole("radio").nth(4).click();
    await flightNamed(page, "EDKB-EDFE").click();
    await addWind(page);
    assert.deepEqual(await departures(page), ["14:00Z", "18:00Z"]);
    await flightNamed(page, "EDKB-EDFE").click();
    await openSheet(page);
    await leaveAt(page, NOW + 78 * MINUTE);
    await close(page);
    assert.deepEqual(await departures(page), ["15:00Z", "18:00Z"]);
  },
);

windTest(
  "a trip weeks ahead gets its wind for another day by one tap",
  { ...PC, files: [THERE, BACK], now: NOW - 20 * DAY },
  async ({ page, sky }) => {
    /** Asks for a flight by its button, which has the sheet say why not. */
    const sheetOf = async (name) => {
      await flightNamed(page, name).click();
      await button(page).click();
      await sheet(page).getByText("No forecast reaches").waitFor();
      const time = sheet(page).locator('[data-do="wind-time"]');
      return time.evaluate(({ selectedOptions: [one] }) => one.text);
    };
    assert.match(await sheetOf("EDKB-EDFE"), /14:00Z/);
    await close(page);
    // The way back is offered for once the one there has landed, and with it
    // both get the wind.
    assert.match(await sheetOf("EDFE-EDKB"), /15:15Z/);
    await tap(page, "wind-get");
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
    assert.deepEqual(await departures(page), ["14:00Z", "15:15Z"]);
    await until(page, "counted");
  },
);

windTest(
  "a time that goes by while the sheet is open is asked for as the next one",
  { ...PC, now: NOW - 12 * HOUR },
  async ({ page, sky }) => {
    await addWind(page);
    await openSheet(page);
    await leaveAt(page, NOW + 18 * MINUTE - 11 * HOUR);
    await sheet(page).locator(".note").getByText("isn't here yet").waitFor();
    await dateIs(page.context(), NOW - 10 * HOUR);
    await tap(page, "wind-get");
    await until(page, "counted");
    assert.equal(sky.asked.length, 2);
    // It is 3:42Z by then, and the route's own time is still ahead.
    await page.locator(".facts").getByText("04:00Z").waitFor();
  },
);

windTest(
  "another time that is here stops the request on its way",
  { ...PC, files: [THERE, BACK] },
  async ({ page, sky }) => {
    await addWind(page);
    await dateIs(page.context(), NOW + MINUTE);
    const held = heldBack(sky);
    await openSheet(page);
    // The list was open as the tap came: its pick is still to be heard.
    const time = sheet(page).locator('[data-do="wind-time"]');
    const list = await time.elementHandle();
    await tap(page, "wind-get");
    await until(page, "asking");
    await list.evaluate(
      (select, at) => {
        select.value = String(at);
        select.dispatchEvent(new globalThis.Event("change", { bubbles: true }));
      },
      NOW + 78 * MINUTE,
    );
    await until(page, "counted");
    held.next();
    await page.waitForTimeout(200);
    await sheet(page).getByText("got 1 min ago").waitFor();
    await page.locator(".facts").getByText("15:00Z").waitFor();
  },
);

windTest(
  "a forecast grows old while the page isn't looked at",
  PC,
  async ({ page }) => {
    await addWind(page);
    // The reports that come with it would draw it anew.
    await settled(page);
    await dateIs(page.context(), NOW + 8 * HOUR);
    await until(page, "counted");
    await page.evaluate(() =>
      document.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
    await until(page, "old");
    assert.equal(await textOf(button(page)), "8 h old");
  },
);

windTest(
  "a forecast that the browser spoiled is gone after a reload, and said so",
  PC,
  async ({ page }) => {
    const still = await answers(page);
    await addWind(page);
    const spoiled = await page.evaluate(() => {
      const names = Object.keys(sessionStorage).filter((name) =>
        name.endsWith("planner.winds.0"),
      );
      for (const name of names) {
        sessionStorage.setItem(name, "{");
      }
      return names.length;
    });
    assert.equal(spoiled, 1);
    await page.reload();
    await notice(page, "The forecast isn't here any more.").waitFor();
    await until(page, "still");
    assert.equal(await answers(page), still);
  },
);

windTest(
  "in the sheet a screen reader hears what a pick does",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(TURNING);
    await addWind(page);
    await openSheet(page);
    // The element stays: one that comes with its words says nothing.
    const told = sheet(page).getByRole("status");
    const element = await told.elementHandle();
    const hears = async (words) => {
      await sheet(page).getByRole("status").getByText(words).waitFor();
      assert.ok(await element.evaluate((one) => one.isConnected));
    };
    await leaveAt(page, NOW + 78 * MINUTE);
    await hears("Forecast counted for 15:00Z");
    await sheet(page)
      .locator('[data-do="wind-day"]')
      .selectOption({ label: "Tomorrow" });
    await hears("The forecast for then isn't here yet.");
    await tap(page, "wind-get");
    await hears(/^Forecast counted for Sun\s15:00Z$/);
  },
);

windTest(
  "a flight sent to SimBrief is done until it leaves at another time",
  PC,
  async ({ page }) => {
    await addWind(page);
    // The link isn't followed, which would be a request.
    await page.evaluate(() =>
      document.addEventListener("click", (event) => event.preventDefault()),
    );
    await act(page, "to-simbrief").click();
    const done = page.getByText("Opened in SimBrief");
    await done.waitFor();
    await openSheet(page);
    await leaveAt(page, NOW + 78 * MINUTE);
    await page.locator(".facts").getByText("15:00Z").waitFor();
    assert.equal(await done.count(), 0);
  },
);

windTest(
  "the next forecast replaces an old one only by a tap, as does Add forecast",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await openSheet(page);
    await tap(page, "wind-off");
    await until(page, "still");
    // One of six hours ago isn't what the button adds.
    await dateIs(page.context(), NOW + 6 * HOUR);
    await addWind(page);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "a double click on the way to the newest asks once, and gets it",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await dateIs(page.context(), NOW + HOUR);
    const held = heldBack(sky);
    await openSheet(page);
    await act(page, "wind-get").dblclick();
    await until(page, "asking");
    assert.equal(sky.asked.length, 2);
    held.next();
    await sheet(page).getByText("got just now").waitFor();
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "a forecast that others took the place of puts its flight to still air",
  PC,
  async ({ page, sky }) => {
    const still = await answers(page);
    await addWind(page);
    await open(page, await fromCologne());
    await flightNamed(page, "EDDK").waitFor();
    await flightNamed(page, "EDDK").click();
    await addWind(page);
    for (let i = 1; i <= 12; i++) {
      await dateIs(page.context(), NOW + i * MINUTE);
      await getNewest(page);
    }
    // The first tap here asks too: what is here lacks EDDK's own air.
    assert.equal(sky.asked.length, 14);
    await flightNamed(page, "EDKB").click();
    await notice(page, "The forecast isn't here any more.").waitFor();
    await until(page, "still");
    assert.equal(await answers(page), still);
  },
);

for (const always of [false, true]) {
  windTest(
    `a flight whose airfields can't be asked for has what is here${always ? ", by itself" : ""}`,
    { ...PC, always, wrong: FAILED },
    async ({ page, sky }) => {
      if (!always) {
        await addWind(page);
      }
      await until(page, "counted");
      await dateIs(page.context(), NOW + MINUTE);
      sky.answer = () => answered('{"error":true,"reason":"Limit"}', 429);
      const check = async () => {
        await until(page, "counted");
        assert.match(
          await textOf(page.locator(".limits")),
          /: GFS on the way, GFS at .*, ICON-D2 at EDFE\./,
        );
        assert.equal(await notice(page, "No forecast").count(), 0);
        await openSheet(page);
        await sheet(page).getByText("got 1 min ago").waitFor();
        await close(page);
      };
      await open(page, await fromCologne());
      await flightNamed(page, "EDDK").click();
      if (!always) {
        await button(page).click();
      }
      await check();
      assert.equal(sky.asked.length, 2);

      // Now that no more is taken, by itself the next one doesn't ask at all.
      await open(page, await fromCologne("N504300.00 E0071000.00", "EDKN"));
      await page.locator(".leg, .flights button").nth(2).click();
      if (!always) {
        await button(page).click();
      }
      await check();
      assert.equal(sky.asked.length, always ? 2 : 3);
      assert.equal(sky.fields.length, 1);
    },
  );
}

windTest(
  "a request stopped once its answer is read leaves no flight in no air",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await open(page, await fromCologne());
    await flightNamed(page, "EDDK").click();
    // Asked for too, as what is here lacks EDDK's own air.
    await addWind(page);
    for (let i = 1; i <= 10; i++) {
      await dateIs(page.context(), NOW + i * MINUTE);
      await getNewest(page);
    }
    // The first flight's is the oldest of twelve by now.
    await flightNamed(page, "EDKB").click();
    await until(page, "counted");
    const held = heldBack(sky);
    await openSheet(page);
    await tap(page, "wind-get");
    await until(page, "asking");
    // Until a tap isn't the second of a double click.
    await page.waitForTimeout(700);
    const { x, y, width, height } = await act(page, "wind-get").boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    held.next();
    await page.waitForTimeout(400);
    await page.mouse.up();
    await page.waitForTimeout(100);
    // Stopped, with the forecast before gone: still air, and it says so.
    await until(page, "still");
    await page.keyboard.press("Escape");
    await notice(page, "The forecast isn't here any more.").waitFor();
    sky.answer = windOf();
    await page.waitForTimeout(550);
    await addWind(page);
  },
);

windTest(
  "back to still air stops no request of another flight's",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await open(page, await fromCologne());
    await flightNamed(page, "EDDK").click();
    // This is asked for too, as what is here lacks EDDK's own air.
    await addWind(page);
    await dateIs(page.context(), NOW + HOUR);
    const held = heldBack(sky);
    await openSheet(page);
    await tap(page, "wind-get");
    await until(page, "asking");
    await close(page);
    await flightNamed(page, "EDKB").click();
    await until(page, "counted");
    await openSheet(page);
    await tap(page, "wind-off");
    await until(page, "still");
    held.next();
    await flightNamed(page, "EDDK").click();
    await until(page, "counted");
    await openSheet(page);
    await sheet(page).getByText("got just now").waitFor();
    assert.equal(sky.asked.length, 3);
  },
);

windTest(
  "a wind that came as the pilot pressed isn't for a route opened meanwhile",
  PC,
  async ({ page, sky }) => {
    const still = await answers(page);
    const held = heldBack(sky);
    await button(page).click();
    await until(page, "asking");
    // Beside all there is to press. A file can be dropped meanwhile.
    await page.mouse.move(2, 2);
    await page.mouse.down();
    held.next();
    await page.waitForTimeout(300);
    await drop(page, NORTH);
    await page.locator(".src").getByText("2 SkyDemon routes").waitFor();
    await page.mouse.up();
    await notice(page, LESS).waitFor();
    await until(page, "still");
    assert.equal(await answers(page), still);
    // What is picked still counts, in still air.
    await row(page, "Altitude").click();
    await row(page, "6,500 ft").click();
    await until(page, "still");
  },
);

windTest(
  "closing the flight that is asked for stops its request",
  PC,
  async ({ page, sky }) => {
    const cologne = await fromCologne();
    await open(page, cologne);
    await flightNamed(page, "EDDK").waitFor();
    const held = heldBack(sky);
    await button(page).click();
    await until(page, "asking");
    await tap(page, "close-flight");
    await flightNamed(page, "EDDK").waitFor({ state: "detached" });
    // Its answer isn't for the same flight opened again.
    await open(page, cologne);
    await flightNamed(page, "EDDK").waitFor();
    held.next();
    await page.waitForTimeout(200);
    await until(page, "still");
    assert.equal(await status(page), "");
  },
);

windTest(
  "a trip goes back to still air as a whole, and says all it has to",
  { ...PC, files: [THERE, BACK] },
  async ({ page }) => {
    const both = page.locator(".both");
    const still = await textOf(both);
    await addWind(page);
    await open(page, NORTH);
    await page.locator(".src").getByText("3 SkyDemon routes").waitFor();
    await until(page, "still");
    await notice(page, LESS).waitFor();
    assert.match(still, /^Both: /);
    // Added again, there is nothing left to say of the other one.
    await addWind(page);
    await flightNamed(page, "EDFE-EDKB").click();
    await until(page, "counted");
    assert.equal(await notice(page, LESS).count(), 0);
  },
);

windTest(
  "a new version that leaves the wind's area says so",
  PC,
  async ({ page }) => {
    const away = await changed(THERE, (text) =>
      text.replace("N502703.19 E0074818.25", "N530000.00 E0140000.00"),
    );
    const isSaid = async () => {
      await until(page, "still");
      await notice(page, LESS).waitFor();
      await notice(page, THERE + " is the new one now.").waitFor();
    };
    await addWind(page);
    await drop(page, away);
    await isSaid();

    // Also where the page is drawn before all files are open.
    await drop(page, THERE);
    await notice(page, LESS).waitFor({ state: "detached" });
    await addWind(page);
    await stopAfter(page, 1);
    await drop(page, away, BACK);
    await until(page, "still");
    await goOn(page);
    await isSaid();
  },
);

windTest(
  "the wind counted, the notice before is there again",
  PC,
  async ({ page }) => {
    await addWind(page);
    // Opened again it is another one, whose notice has a way back.
    const fuller = await changed(THERE, (text) =>
      text.replace(/(Name="Row 1 Left" Weight=")[^"]*/, "$1" + 60),
    );
    await open(page, fuller, NORTH);
    await notice(page, LESS).waitFor();
    const isNew = notice(page, "is the new one now.");
    await isNew.waitFor();
    await addWind(page);
    assert.equal(await notice(page, LESS).count(), 0);
    await isNew.waitFor();
  },
);

windTest(
  "a double click on the notice's Add forecast asks once",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await open(page, NORTH);
    await notice(page, LESS).waitFor();
    const held = heldBack(sky);
    await page
      .locator(".told")
      .getByRole("button", { name: "Add forecast", exact: true })
      .dblclick();
    await until(page, "asking");
    await page.waitForTimeout(100);
    assert.equal(sky.asked.length, 2);
    held.next();
    await until(page, "counted");
    assert.equal(await sheet(page).count(), 0);
  },
);

windTest(
  "a screen reader hears of the wind of the flight shown, while it has it",
  PC,
  async ({ page }) => {
    await addWind(page);
    assert.equal(await status(page), "Forecast counted");
    await open(page, await fromCologne());
    await flightNamed(page, "EDDK").click();
    await until(page, "still");
    assert.equal(await status(page), "");
    await flightNamed(page, "EDKB").click();
    await until(page, "counted");
    await open(page, NORTH);
    await until(page, "still");
    assert.equal(await status(page), "");
  },
);

windTest(
  "a route opened again with another time has its wind follow",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(TURNING);
    await addWind(page);
    const at14 = await answers(page);
    await open(page, await later(THERE, 2 * HOUR));
    await page.locator(".facts").getByText("16:00Z").waitFor();
    await until(page, "counted");
    assert.notEqual(await answers(page), at14);
    assert.equal(sky.asked.length, 1);

    // Beyond the forecast it can't: still air, and it says so.
    await open(page, await later(THERE, 48 * HOUR));
    await notice(page, LESS).waitFor();
    await until(page, "still");
    await page.locator(".facts").getByText("Mon 14:00Z").waitFor();
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a departure the pilot picked stays as the file changes",
  PC,
  async ({ page }) => {
    await addWind(page);
    await openSheet(page);
    await leaveAt(page, NOW + 78 * MINUTE);
    await close(page);
    // Also once it is past.
    await dateIs(page.context(), NOW + 2 * HOUR);
    await open(page, await later(THERE, 2 * HOUR));
    await notice(page, "is the new one now.").waitFor();
    await page.locator(".facts").getByText("15:00Z").waitFor();
    await until(page, "counted");
  },
);

windTest(
  "the newest forecast is for the departure shown, whatever route is picked",
  PC,
  async ({ page }) => {
    await open(page, await later(NORTH, 3 * HOUR));
    // The wind of the route picked is for its own time.
    await row(page, "Route").click();
    await page.locator(".hero").getByRole("radio").nth(4).click();
    await page.locator(".facts").getByText("17:00Z").waitFor();
    await addWind(page);
    await page.locator(".facts").getByText("17:00Z").waitFor();
    // All routes are compared for one departure.
    await tap(page, "undo");
    await page.locator(".facts").getByText("17:00Z").waitFor();
    await dateIs(page.context(), NOW + MINUTE);
    await getNewest(page);
    await page.locator(".facts").getByText("17:00Z").waitFor();
  },
);

windTest(
  "a flight that leaves before the one ahead of it lands is told",
  { ...PHONE, files: [THERE, BACK] },
  async ({ page }) => {
    const both = page.locator(".both");
    await addWind(page);
    assert.doesNotMatch(await textOf(both), /before/);
    await flightNamed(page, "EDFE-EDKB").click();
    await until(page, "counted");
    await openSheet(page);
    await leaveAt(page, NOW + 18 * MINUTE);
    const early = "EDFE-EDKB leaves before EDKB-EDFE lands.";
    await sheet(page).getByText(early).waitFor();
    await close(page);
    await settled(page);
    assert.ok((await textOf(both)).endsWith(early), await textOf(both));
    // Its flight there goes first where that is asked for.
    await flightNamed(page, "EDKB-EDFE").click();
    await openSheet(page);
    await leaveAt(page, NOW + 78 * MINUTE);
    await close(page);
    assert.doesNotMatch(await textOf(both), /before/);
    await flightNamed(page, "EDFE-EDKB").click();
    await page.locator(".facts").getByText("16:30Z").waitFor();
  },
);

windTest(
  "forecasts give way to a file that has no room",
  PC,
  async ({ page, sky }) => {
    // As a browser with little room for a tab: less than its forecasts take.
    await addWind(page);
    const { tab } = await kept(page);
    const size = Object.values(tab).join("").length;
    await fillTab(page, size + 52_000);
    await page.reload();
    await until(page, "counted");
    await open(page, await fromCologne());
    await flightNamed(page, "EDDK").waitFor();
    const names = Object.entries((await kept(page)).tab).filter(([key]) =>
      /file\.\d/.test(key),
    );
    assert.equal(names.length, 2);
    assert.ok(names.every(([, value]) => value.includes("content")));
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a forecast that went is told with what else is to be known, in amber",
  { ...PC, files: [THERE] },
  async ({ page }) => {
    // Room for one of two files, and for no forecast.
    await fillTab(page, 65_000);
    await page.reload();
    await open(page, BACK);
    await flightNamed(page, "EDFE-EDKB").click();
    await addWind(page);
    await page.reload();
    await notice(page, "The forecast isn't here any more.").waitFor();
    await notice(page, "isn't open any more.").waitFor();
    assert.equal(await page.locator(".told").getAttribute("role"), "alert");
  },
);
