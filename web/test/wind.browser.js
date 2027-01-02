/**
 * The forecast wind, with this test in Open-Meteo's place, whose weather is
 * made up, see weather.js: when it is asked for and when not, what the page
 * shows of it, and what it says when none comes.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { arrows, faults, isAlong } from "./measures.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  answerOf,
  answered,
  answers,
  awake,
  changed,
  forgetAll,
  goTo,
  headline,
  importAs,
  kept,
  open,
  row,
  savedBy,
  settled,
  sourcesOf,
  tap,
  textOf,
  whoseOf,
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
  drawn,
  held,
  leaveAt,
  openSheet,
  roomInLegs,
  sheet,
  until,
  windTest,
} from "./skies.js";
import {
  EASTERLY,
  always,
  asksForFields,
  asksForWind,
  windOf,
  windWithout,
} from "./weather.js";

/** What a runway's line says of its wind, and of whose it is. */
const blows = async (page, i) => textOf(page.locator(".breeze > div").nth(i));
/** Whose forecast counts, at the page's foot. */
const credit = async (page) =>
  /Weather data Open-Meteo\.com(.*?), CC BY 4\.0/.exec(
    (await whoseOf(page)).replaceAll("\u00a0", " "),
  )?.[1];
/** The models in the sheet. */
const models = (page) => textOf(sheet(page).locator(".models"));

windTest(
  "only a tap asks for the wind, once, plainly, and not with the file",
  { ...PC, files: [THERE, NORTH, CESSNA] },
  async ({ page, sky }) => {
    await page.reload();
    await page.locator(".facts").waitFor();
    for (const question of ["Power", "Route", "Aircraft", "Altitude"]) {
      await row(page, question).click();
    }
    await row(page, "6,500 ft").click();
    await goTo(page, "aircraft");
    await headline(page).waitFor();
    await goTo(page, "plan");
    await tap(page, "undo");
    assert.equal(sky.asked.length, 0);
    const still = await answers(page);
    assert.match(
      still,
      /^Time 41 min as planned cost 164 Left at landing 46\.9 L/,
    );

    await addWind(page);
    assert.equal(sky.asked.length, 1);
    const [request] = sky.asked;
    assert.equal(request.method(), "GET");
    const headers = await request.allHeaders();
    assert.equal(headers.accept, "application/json");
    assert.equal(headers.referer, undefined);
    assert.equal(headers.cookie, undefined);
    const { pathname, searchParams, search } = new URL(request.url());
    assert.equal(pathname, "/v1/forecast");
    // Half degrees, and nothing of who flies, from where, and in what.
    for (const name of ["latitude", "longitude"]) {
      for (const degrees of searchParams.get(name).split(",")) {
        assert.equal((Number(degrees) * 2) % 1, 0, `${name} ${degrees}`);
      }
    }
    assert.doesNotMatch(search, /ED[A-Z]{2}|D-E|SGB|N50/i);
    assert.equal(searchParams.get("start_hour"), "2026-06-20T13:00");

    // The airfields themselves to a tenth, for the same hours, right after it.
    const [fields, ...more] = sky.fields;
    assert.equal(more.length, 0);
    const asked = new URL(fields.url());
    assert.equal(asked.searchParams.get("latitude"), "50,50.8");
    assert.equal(asked.searchParams.get("longitude"), "8.6,7.2");
    assert.equal(asked.searchParams.get("start_hour"), "2026-06-20T13:00");
    assert.doesNotMatch(asked.search, /ED[A-Z]{2}|D-E|SGB|N50|elevation/i);
    const others = await fields.allHeaders();
    assert.equal(others.referer, undefined);
    assert.equal(others.cookie, undefined);

    // Quicker with it from behind, and what it is against still air.
    assert.match(
      await answers(page),
      /^Time 3\d min 41 in still air cost 1\d\d Left at landing 4[789]\.\d L/,
    );
    assert.match(
      await drawn(page.locator(".fd-foot").last()),
      /^Wind for 14:00Z/,
    );
    assert.match(await whoseOf(page), /Open-Meteo/);

    // Nothing that is picked then asks again.
    for (const question of ["Power", "Route", "Aircraft", "Altitude"]) {
      await row(page, question).click();
    }
    await row(page, "6,500 ft").click();
    await goTo(page, "aircraft");
    await headline(page).waitFor();
    // But for the switch of it.
    assert.doesNotMatch(
      (await textOf(page.locator("#main"))).replace(
        "Forecasts only as you tap",
        "",
      ),
      /forecast/i,
    );
    await goTo(page, "plan");
    assert.equal(sky.asked.length, 1);
  },
);

/** The line below the points: its words, and how its arrows are turned. */
const legLine = (page) =>
  page.evaluate(() => {
    const all = (what) => [...document.querySelectorAll(`.fd-legs ${what}`)];
    return {
      words: all("text").map((one) => one.textContent),
      turns: all("path.fd-wind").map((one) =>
        Number(/rotate\((\d+)/.exec(one.getAttribute("transform"))[1]),
      ),
    };
  });

windTest(
  "the line below the points has the wind at both airfields and on the legs",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(({ ft }) => (ft < 100 ? [280, 12] : [270, 25]));
    assert.deepEqual(await legLine(page), { words: [], turns: [] });
    await addWind(page);
    await settled(page);
    // Onto tracks of 128 and 130 degrees from behind on the right: to the
    // right and up.
    const line = {
      words: ["280°/12 G20", "280°/12 G20", "270°/25", "270°/25"],
      turns: [322, 320],
    };
    assert.deepEqual(await legLine(page), line);
    // So it is seen: up is 0, the flight's way 90.
    const seen = await arrows(page, ".fd-legs path.fd-wind");
    assert.ok(isAlong(seen[0], 52) && isAlong(seen[1], 50), seen.join());
    // It is there for each question.
    await row(page, "Power").click();
    await settled(page);
    assert.deepEqual(await legLine(page), line);
    // Where there is little room the legs' words give way, the gusts don't.
    await page.setViewportSize({ width: 1100, height: 900 });
    await settled(page);
    const { words, turns } = line;
    assert.deepEqual(await legLine(page), { words: words.slice(0, 2), turns });
  },
);

windTest(
  "a leg's wind is that at its own altitude, also with the steps moved",
  { ...PC, files: ["EDKB-EDFE Rhine.flightplan"] },
  async ({ page, sky }) => {
    sky.answer = windOf(({ ft }) => [270, ft / 200]);
    await addWind(page);
    const seen = new Set();
    for (const name of [/^Steps/, /^1,000 ft higher/, /^2,000 ft higher/]) {
      await page.locator(".hero").getByRole("radio", { name }).click();
      await settled(page);
      const { words } = await legLine(page);
      const legs = words.slice(2);
      assert.ok(legs.length >= 2, words.join());
      // As in the table of the legs, each its own.
      const table = await textOf(page.locator(".legs"));
      const places = legs.map((one) => table.indexOf(one));
      assert.ok(
        places.every((at, i) => at > (places[i - 1] ?? -1)),
        `${legs}, not as in ${table}`,
      );
      seen.add(legs.join());
    }
    assert.equal(seen.size, 3);
  },
);

windTest(
  "a double click asks once, and opens nothing",
  PC,
  async ({ page, sky }) => {
    await button(page).dblclick();
    await until(page, "counted");
    await page.waitForTimeout(100);
    assert.equal(sky.asked.length, 1);
    assert.equal(await sheet(page).count(), 0);
    // Nor does it select what stands beside it.
    assert.equal(
      await page.evaluate(() => String(document.getSelection())),
      "",
    );
  },
);

windTest("a wind on its way can be stopped", PC, async ({ page, sky }) => {
  const next = held(sky);
  const still = await answers(page);
  await button(page).click();
  await until(page, "asking");
  assert.equal(await textOf(button(page)), "Getting it");
  // Meanwhile the page is there as ever.
  await row(page, "6,500 ft").click();
  await row(page, "4,500 ft").click();
  await page.waitForTimeout(550);
  await button(page).click();
  await until(page, "still");
  await next();
  await page.waitForTimeout(100);
  assert.equal(await answers(page), still);
  await until(page, "still");
  assert.equal(await sheet(page).count(), 0);
  assert.equal(await page.locator(".told").count(), 0);
});

windTest(
  "each failure says why, and the figures stay in still air",
  { ...PHONE, wrong: FAILED },
  async ({ page, sky }) => {
    const still = await answers(page);
    const refusal = (status, reason) =>
      answered(JSON.stringify({ error: true, reason }), status);
    const cases = [
      [null, /^Open-Meteo can't be reached from this page\./],
      [refusal(429, "Limit exceeded"), /^Open-Meteo takes no more requests/],
      [refusal(400, "No <b>such</b> hour"), /^Open-Meteo refused: No <b>such/],
      [answered("<html>", 502), /^Open-Meteo/],
      [answered("[]", 200), /^Open-Meteo's answer can't be read\./],
      [answered('{"hourly":', 200), /^Open-Meteo's answer can't be read\./],
    ];
    let asked = 0;
    for (const [answer, text] of cases) {
      sky.answer = () => answer;
      await tap(page, asked === 0 ? "wind" : "wind-again");
      // First in a line, and at length by a tap.
      await until(page, "failed");
      assert.equal(await sheet(page).count(), 0);
      assert.deepEqual(await faults(page, { touch: true }), []);
      await openSheet(page);
      await sheet(page).getByText("No forecast came").waitFor();
      const words = await textOf(sheet(page).locator(".failed"));
      assert.match(words, text);
      assert.match(words, / The figures stay in still air\.$/);
      assert.deepEqual(await faults(page, { touch: true }), []);
      assert.equal(sky.asked.length, ++asked);
      await close(page);
      await until(page, "failed");
      assert.equal(await answers(page), still);
    }

    // Tried again from there, on the page: it shows what goes on.
    await openSheet(page);
    sky.answer = windOf();
    await tap(page, "wind-get");
    await until(page, "counted");
    assert.equal(await sheet(page).count(), 0);
  },
);

windTest(
  "an answer from elsewhere isn't fetched, not even from the page's other host",
  // Playwright can't redirect in WebKit.
  { ...PC, wrong: FAILED, only: "chromium" },
  async ({ page, sky }) => {
    const others = [];
    // The page's own files may still come, as the ground does.
    const { origin } = new URL(page.url());
    page.on("request", (request) => {
      if (!asksForWind(request) && !request.url().startsWith(origin + "/")) {
        others.push(request.url());
      }
    });
    sky.answer = () => ({
      ...answered("", 302),
      headers: {
        "access-control-allow-origin": "*",
        location: "https://www.simbrief.com/api/xml.fetcher.php",
      },
    });
    await button(page).click();
    await until(page, "failed");
    await openSheet(page);
    await sheet(page)
      .getByText("Open-Meteo can't be reached from this page.")
      .waitFor();
    assert.deepEqual(others, []);
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "without a connection nothing is asked, and the wind stays that is there",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    await page.context().setOffline(true);
    await button(page).click();
    await until(page, "failed");
    await openSheet(page);
    await sheet(page).getByText("No connection.").waitFor();
    assert.equal(sky.asked.length, 0);
    await page.context().setOffline(false);
    await tap(page, "wind-get");
    await until(page, "counted");
    const windy = await answers(page);

    await openSheet(page);
    await page.context().setOffline(true);
    await tap(page, "wind-get");
    await sheet(page).getByText("No connection.").waitFor();
    await sheet(page).getByText("The forecast got at 13:42Z stays.").waitFor();
    await close(page);
    await until(page, "counted");
    assert.equal(await answers(page), windy);
    await page.context().setOffline(false);
  },
);

windTest(
  "each airfield has the finest model that has its hour there, by its name",
  PC,
  async ({ page, sky }) => {
    // The southern one is EDFE.
    sky.answer = windWithout(
      "dwd_icon_d2_native",
      (i) => i === 0,
      always(290, 20),
    );
    await addWind(page);
    const check = async () => {
      assert.match(
        await blows(page, 0),
        /^290° 20 kt, gusts 33 ICON-D2 20 kt headwind asphalt, .* 15 °C$/,
      );
      assert.match(
        await blows(page, 1),
        /^290° 20 kt, gusts 33 ICON-EU 18 kt headwind, 9 from the right, 14 in gusts asphalt, .* 15 °C$/,
      );
      assert.equal(
        await credit(page),
        ": GFS on the way, ICON-D2 at EDKB, ICON-EU at EDFE",
      );
      await openSheet(page);
      assert.equal(
        await models(page),
        "On the way GFS, 25 km At EDKB ICON-D2, 2 km, by the DWD At EDFE ICON-EU, 6.5 km, by the DWD",
      );
      await close(page);
    };
    await check();
    await page.reload();
    await until(page, "counted");
    await check();
    assert.equal(sky.fields.length, 1);
  },
);

// Two days and two hours ahead: ICON-D2 has values in the answer all the same.
const AHEAD = NOW + 18 * 60_000 - 50 * HOUR;

windTest(
  "no model counts beyond its reach, whatever comes by its name",
  { ...PC, now: AHEAD },
  async ({ page, sky }) => {
    await addWind(page);
    const { searchParams } = new URL(sky.fields[0].url());
    assert.match(searchParams.get("models"), /^dwd_icon_d2_native,/);
    const check = async () => {
      assert.match(await blows(page, 0), / ICON-EU \d+ kt /);
      assert.equal(
        await credit(page),
        ": GFS on the way, ICON-EU at the airfields",
      );
    };
    await check();
    // By now the hour is within it, but what is here is still of before.
    await dateIs(page.context(), AHEAD + 5 * HOUR);
    await page.reload();
    await until(page, "counted");
    await check();
    // What is got now has it.
    await openSheet(page);
    await tap(page, "wind-get");
    await sheet(page).getByText("got just now").waitFor();
    assert.match(await models(page), /At the airfields ICON-D2, 2 km/);
    assert.equal(sky.fields.length, 2);
  },
);

windTest(
  "without the airfields' own forecast the other one counts there, and is named",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    const refusal = (status) =>
      answered(JSON.stringify({ error: true, reason: "No" }), status);
    const cases = [
      () => null,
      () => refusal(400),
      () => refusal(429),
      () => answered("[]", 200),
      () => answered('{"hourly":', 200),
      // It isn't waited for as long as the first one.
      () => new Promise(() => {}),
    ];
    const check = async (/** @type {string} */ i) => {
      assert.match(
        await blows(page, 0),
        /^\d+° \d+ kt, gusts not known GFS \d+ kt headwind(, \d+ from the \w+)? asphalt/,
        i,
      );
      assert.equal(await credit(page), ": GFS", i);
      assert.match(
        await sourcesOf(page),
        /^The wind of GFS is for a place up to 20 NM off\. /,
        i,
      );
    };
    for (const [i, answer] of cases.entries()) {
      sky.answer = (request) =>
        asksForFields(request) ? answer() : windOf()(request);
      await dateIs(page.context(), NOW + i * 60_000);
      if (i === 0) {
        await addWind(page);
      } else {
        await openSheet(page);
        await tap(page, "wind-get");
        await sheet(page).getByText("got just now").waitFor();
        assert.match(
          await models(page),
          /^On the way GFS, 25 km At the airfields GFS, up to 20 NM off$/,
        );
        await sheet(page)
          .getByText("The airfields' own forecast didn't come.")
          .waitFor();
        await close(page);
      }
      await until(page, "counted");
      assert.equal(sky.fields.length, i + 1);
      await check(`case ${i}`);
    }
    await page.reload();
    await until(page, "counted");
    await check("reloaded");
    // That it didn't come is no reason to ask again.
    assert.equal(sky.asked.length, cases.length);
  },
);

browserTest(
  "an answer that takes too long is given up",
  { ...PC, answer: () => new Promise(() => {}) },
  async ({ page, url }) => {
    await page.clock.install({ time: NOW });
    await page.goto(url);
    await open(page, THERE);
    await page.locator(".facts").waitFor();
    await button(page).click();
    await until(page, "asking");
    await page.clock.runFor(21_000);
    await until(page, "failed");
    await button(page).click();
    await sheet(page).getByText("Open-Meteo doesn't answer.").waitFor();
  },
);

windTest(
  "a failure leaves alone what the pilot is at, the button says it",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    const next = held(sky, () => answered("[]", 200));
    await button(page).click();
    await until(page, "asking");
    await tap(page, "import");
    await page.locator("#simbrief-user").waitFor();
    await next();
    await page.locator('[data-wind="failed"]').waitFor({ state: "attached" });
    assert.equal(
      await page.getByText("Open-Meteo's answer can't be read").count(),
      0,
    );
    if ((await sheet(page).count()) > 0) {
      await close(page);
    } else {
      await tap(page, "close");
    }
    assert.equal(await textOf(button(page)), "No forecast");
    await openSheet(page);
    await sheet(page).getByText("answer can't be read").waitFor();
  },
);

windTest(
  "another departure is counted at once, or asked for by a tap",
  PC,
  async ({ page, sky }) => {
    // The wind turns with the hours, from behind to against the flight.
    sky.answer = windOf(({ hours }) => [310 + hours * 60, 30]);
    await addWind(page);
    const before = await answers(page);
    await openSheet(page);
    assert.equal(
      await textOf(sheet(page).locator("h2")),
      "Departure and forecast",
    );
    assert.match(
      await textOf(sheet(page).locator(".models")),
      /^On the way GFS, 25 km At the airfields ICON-D2, 2 km, by the DWD$/,
    );
    await leaveAt(page, NOW + 78 * 60_000);
    assert.equal(sky.asked.length, 1);
    await page.locator(".facts").getByText("15:00Z").waitFor();
    assert.notEqual(await answers(page), before);
    await sheet(page)
      .getByText("SkyDemon's file keeps its own departure, 14:00Z.")
      .waitFor();

    // Beyond what is here: the page stays as it is, until the tap.
    const at15 = await answers(page);
    await sheet(page)
      .locator('[data-do="wind-day"]')
      .selectOption({ label: "Tomorrow" });
    await sheet(page)
      .locator(".note")
      .getByText("The forecast for then isn't here yet.")
      .waitFor();
    assert.equal(sky.asked.length, 1);
    assert.equal(await answers(page), at15);
    await page.locator(".facts").getByText("15:00Z").waitFor();
    await tap(page, "wind-get");
    await page.locator(".facts").getByText("Sun 15:00Z").waitFor();
    assert.equal(sky.asked.length, 2);
    assert.match(
      new URL(sky.asked[1].url()).searchParams.get("start_hour"),
      /^2026-06-21T/,
    );
    await close(page);

    // The way to SimBrief leaves then, too.
    const link = new URL(await act(page, "to-simbrief").getAttribute("href"));
    assert.equal(link.searchParams.get("date"), "21JUN26");
    assert.equal(link.searchParams.get("deph"), "15");
  },
);

windTest(
  "the wind stays over a reload, and goes and comes without asking",
  PHONE,
  async ({ page, sky }) => {
    const still = await answers(page);
    await addWind(page);
    const windy = await answers(page);
    assert.notEqual(windy, still);
    await page.reload();
    await until(page, "counted");
    assert.equal(await answers(page), windy);

    await openSheet(page);
    await tap(page, "wind-off");
    await until(page, "still");
    assert.equal(await answers(page), still);
    assert.equal(await sheet(page).count(), 0);
    await addWind(page);
    assert.equal(await answers(page), windy);
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "an old forecast says so, and a newer one is a tap away",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    await dateIs(page.context(), NOW + 7 * HOUR);
    await page.reload();
    await until(page, "old");
    assert.equal(await textOf(button(page)), "7 h old");
    await openSheet(page);
    await sheet(page).getByText("got 7 h ago").waitFor();
    // The route's own departure is past by now, and the wind still for it.
    await page.locator(".facts").getByText("14:00Z").waitFor();
    await tap(page, "wind-get");
    await sheet(page).getByText("got just now").waitFor();
    assert.equal(sky.asked.length, 2);
    await close(page);
    await until(page, "counted");
  },
);

windTest(
  "a flight a week ahead opens the sheet, and asks nothing",
  { ...PHONE, now: NOW - 12 * DAY },
  async ({ page, sky }) => {
    const still = await answers(page);
    await button(page).click();
    await sheet(page)
      .getByText(/^No forecast reaches Sat\s20\sJun yet: look again from/)
      .waitFor();
    assert.equal(sky.asked.length, 0);
    assert.deepEqual(await faults(page, { touch: true }), []);

    // Another day it could leave on is asked for by one more tap.
    await sheet(page)
      .locator('[data-do="wind-day"]')
      .selectOption({ label: "Tomorrow" });
    assert.equal(sky.asked.length, 0);
    await tap(page, "wind-get");
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
    assert.match(await textOf(page.locator(".facts")), /^\S+ Tue \d\d:/);
    assert.notEqual(await answers(page), still);
  },
);

windTest(
  "a flight that is past is counted for now, and says so",
  { ...PC, now: NOW + 26 * HOUR },
  async ({ page }) => {
    await addWind(page);
    await page.locator(".facts").getByText("16:00Z").waitFor();
    await openSheet(page);
    await sheet(page)
      .getByText("The route's own departure, 20 Jun, 14:00Z, is past.")
      .waitFor();
  },
);

windTest(
  "a route the wind isn't for puts the flight back to still air, and says so",
  PC,
  async ({ page, sky }) => {
    const still = await answers(page);
    await addWind(page);
    // An aircraft flies the same way.
    await open(page, CESSNA);
    await page.locator(".air-head").waitFor();
    await goTo(page, "plan");
    await row(page, "Aircraft").waitFor();
    await until(page, "counted");
    assert.equal(await page.getByText("doesn't cover all").count(), 0);

    await open(page, NORTH);
    await page.locator(".src").getByText("2 SkyDemon routes").waitFor();
    await until(page, "still");
    assert.equal(sky.asked.length, 1);
    const notice = page
      .locator("#main")
      .getByText("The forecast doesn't cover all of this flight now.");
    await notice.waitFor();
    assert.equal(await answers(page), still);
    await page
      .getByRole("button", { name: "Add forecast", exact: true })
      .first()
      .click();
    await until(page, "counted");
    assert.equal(sky.asked.length, 2);
    assert.equal(await notice.count(), 0);
  },
);

windTest(
  "a trip flies in one air, both ways",
  { ...PC, files: [THERE, BACK] },
  async ({ page, sky }) => {
    const both = page.locator(".both");
    const still = await textOf(both);
    assert.match(still, /^Both: 1 h 2\d min/);
    await addWind(page);
    assert.equal(sky.asked.length, 1);
    assert.notEqual(await textOf(both), still);
    assert.match(await textOf(both), /^Both: 1 h \d\d min/);
    await page.locator(".leg").nth(1).click();
    await until(page, "counted");
    const windy = await answers(page);
    assert.equal(sky.asked.length, 1);

    // Off for one is off for both: no figure is of two airs.
    await openSheet(page);
    await tap(page, "wind-off");
    await until(page, "still");
    assert.notEqual(await answers(page), windy);
    assert.equal(await textOf(both), still);
    await page.locator(".leg").first().click();
    await until(page, "still");
  },
);

windTest(
  "a trip's flight isn't left on the wind of days before the one ahead of it",
  { ...PC, files: [THERE, BACK] },
  async ({ page }) => {
    const both = page.locator(".both");
    await addWind(page);
    assert.doesNotMatch(await textOf(both), /still air/);
    await openSheet(page);
    // As far ahead as there is a forecast: the way back is beyond it.
    await sheet(page).locator("select").first().selectOption({ index: 7 });
    await tap(page, "wind-get");
    await both.getByText("Both, in still air: ").first().waitFor();
    await close(page);
    assert.doesNotMatch(await textOf(page.locator("#main")), /leaves before/);
    await page.locator(".leg").nth(1).click();
    await until(page, "still");
  },
);

for (const [against, from, kt, words] of [
  ["the way back", 310, 75, /^No total: too strong a wind for flight\s2$/],
  ["the way there", 130, 75, /^No total: too strong a wind for flight\s1$/],
  ["both ways", 220, 140, /^No total: .* a wind for flights\s1 and 2$/],
]) {
  windTest(
    `a trip says that the wind is too strong for ${against}, and moves nothing`,
    { ...PHONE, files: [THERE, BACK] },
    async ({ page, sky }) => {
      sky.answer = windOf(always(from, kt));
      const line = page.locator(".both > :first-child");
      const top = async () => (await page.locator(".draw").boundingBox()).y;
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const before = await top();
        await addWind(page);
        await settled(page);
        assert.match(await line.textContent(), words);
        assert.equal(await line.locator(".dot").count(), 1);
        // The mark's line may be higher by a part of a px.
        assert.ok(Math.abs((await top()) - before) < 0.5, `${width} px`);
        assert.deepEqual(await faults(page, { cuts: true }), []);
        await openSheet(page);
        await tap(page, "wind-off");
        await until(page, "still");
        assert.match(await line.textContent(), /^Both: /);
      }
    },
  );
}

windTest(
  "a trip that can't be added up blames no wind for it",
  {
    ...PC,
    files: [
      THERE,
      await changed(BACK, (text) =>
        text
          .replace('Registration="D-EXXX"', 'Registration="D-EYYY"')
          .replace('FuelType="MoDiesel"', 'FuelType="Other"')
          .replace('Type="Volume"', 'Type="Mass"'),
      ),
    ],
  },
  async ({ page, sky }) => {
    sky.answer = windOf(always(130, 10));
    const line = page.locator(".both");
    const words = /No total: flight\s2 can't be added up$/;
    assert.match(await line.textContent(), words);
    await addWind(page);
    await settled(page);
    assert.match(await line.textContent(), words);
  },
);

for (const [device, settings, widths] of [
  ["a phone", PHONE, [320, 360, 390, 430, 744]],
  ["a PC", PC, [1024, 1440]],
  // Without a wind it is the route's own time, with its day, and then today's.
  ["a phone a month later", { ...PHONE, now: NOW + 30 * DAY }, [320, 360, 390]],
  ["a phone the days before", { ...PHONE, now: NOW - 3 * DAY }, [320, 360]],
]) {
  windTest(
    `nothing moves as the wind comes and goes, on ${device}`,
    settings,
    async ({ page }) => {
      const isToday = Math.abs((settings.now ?? NOW) - NOW) < DAY;
      // The words of a day are of another length: then only what is below.
      const places = () =>
        page.evaluate(
          (isToday) =>
            Object.fromEntries(
              ["#main h1", '[data-do="wind"]', ".fd-ask", ".fd svg", ".fd"].map(
                (selector) => {
                  const { left, top, bottom } = document
                    .querySelector(selector)
                    .getBoundingClientRect();
                  const isWords = !isToday && selector === '[data-do="wind"]';
                  return [
                    selector,
                    [
                      isWords ? 0 : left,
                      top,
                      ...(selector === ".fd" && isToday ? [bottom] : []),
                    ].map(Math.round),
                  ];
                },
              ),
            ),
          isToday,
        );
      for (const width of widths) {
        await page.setViewportSize({ width, height: 844 });
        // WebKit tells the drawing of its new width a while later.
        await page.waitForTimeout(400);
        await settled(page);
        const before = await places();
        await addWind(page);
        await settled(page);
        assert.deepEqual(await places(), before, `${width} px`);
        await openSheet(page);
        await tap(page, "wind-off");
        await until(page, "still");
        await settled(page);
        assert.deepEqual(await places(), before, `${width} px, back`);
      }
    },
  );
}

windTest(
  "too strong a wind has no figures, and says so",
  { ...PC, files: [THERE, NORTH, CESSNA] },
  async ({ page, sky }) => {
    // From where the flight goes, and as fast as it flies, up there.
    sky.answer = windOf(({ ft }) => [130, ft > 5000 ? 130 : 30]);
    await addWind(page);
    assert.match(
      await drawn(page.locator(".fd-say").first()),
      /: too strong a wind$/,
    );
    const high = row(page, "6,500 ft");
    assert.match(await high.getAttribute("aria-label"), /too strong a wind$/);
    await high.click();
    // It weighs what it does in any air.
    assert.match(
      await answers(page),
      /^Time none .*too strong a wind Left at landing not known Takeoff weight 1,0\d\d kg .* balance not checked$/,
    );
    const cards = page.locator(".cards");
    assert.match(await textOf(cards), /Takeoff 1,0\d\d kg/);
    assert.doesNotMatch(await textOf(cards), /landing|NaN|null/);
    assert.match(
      await textOf(page.locator("#main")),
      /Not checked: balance, (?:terrain|obstacles), airspace\./,
    );
    // Why is said once, also with what an aircraft leaves in its tanks.
    await row(page, "Aircraft").click();
    for (const one of await page.locator(".hero [role=radio][data-id]").all()) {
      const label = await one.getAttribute("aria-label");
      assert.equal(label.match(/strong/g)?.length, 1, label);
    }
    await row(page, "Altitude").click();
    assert.doesNotMatch(await textOf(page.locator("#main")), /too high|NaN/);
    assert.deepEqual(await faults(page, {}), []);
    await tap(page, "undo");
    assert.match(await answers(page), /^Time \d\d min/);
  },
);

windTest(
  "the drawing says the wind to the mouse, and to who hears it",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(EASTERLY);
    await addWind(page);
    assert.match(
      await row(page, "6,500 ft").getAttribute("aria-label"),
      /^6,500 ft, \d+ kt headwind, \d+ min, \d+\.\d L, /,
    );
    assert.ok((await page.locator(".fd-late .fd-headwind").count()) > 20);
    // The drawing is made once more after that, which ends what is read out.
    await settled(page);
    const { x, y, width, height } = await page
      .locator(".fd-plot")
      .boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    assert.match(
      (await page.locator(".fd-read").allTextContents()).join(", "),
      /1\d\d°\/\d+, \d+ kt head/,
    );
  },
);

windTest(
  "with a large text and in a contrast theme it is there as well",
  { ...PC, forcedColors: "active", only: "chromium" },
  async ({ page }) => {
    await addWind(page);
    const colours = await page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "CanvasText";
      document.body.append(probe);
      const words = getComputedStyle(probe).color;
      probe.remove();
      const arrows = [...document.querySelectorAll(".fd-late .fd-wind")];
      return arrows
        .map((arrow) => getComputedStyle(arrow).fill)
        .filter((fill) => fill !== words);
    });
    assert.deepEqual(colours, []);
    // Half of a width is as twice the text, as all of them are in em.
    for (const width of [195, 410, 720]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      await until(page, "counted");
      assert.ok(await button(page).isVisible(), `${width} px`);
      const { scrollWidth } = await page.evaluate(
        () => document.documentElement,
      );
      assert.ok(!(scrollWidth > width), `${width} px`);
    }
  },
);

windTest(
  "the file for SkyDemon is the same with the wind and without",
  PC,
  async ({ page }) => {
    await row(page, "6,500 ft").click();
    const still = await savedBy(page, () => tap(page, "new-file"));
    await addWind(page);
    const windy = await savedBy(page, () => tap(page, "new-file"));
    assert.equal(windy.text, still.text);
    assert.equal(windy.name, still.name);
  },
);

/** What is said of a takeoff or a landing in the dark. */
const dark = async (lines) =>
  (await lines.allTextContents())
    .filter((text) => /sunset|sunrise/.test(text))
    .map((text) => text.replace(/\s+/g, " "));

windTest(
  "a VFR flight in the dark says so, as its hour is picked, too",
  PC,
  async ({ page, sky }) => {
    const notes = page.locator(".notes p");
    sky.answer = windOf(always(120, 30));
    await addWind(page);
    assert.deepEqual(await dark(notes), []);
    await openSheet(page);
    assert.deepEqual(await dark(sheet(page).locator(".note")), []);
    await leaveAt(page, NOW + 5.3 * HOUR);
    await page.locator(".facts").getByText("19:00Z").waitFor();
    const [late] = await dark(notes);
    assert.match(late, /^Lands \d+ min after sunset at EDFE \(19:38Z\)\.$/);
    assert.deepEqual(await dark(sheet(page).locator(".note")), [late]);
    await sheet(page)
      .getByText(`Forecast counted for 19:00Z. ${late}`)
      .waitFor({ state: "attached" });
    // It is to know, not to check.
    const line = notes.filter({ hasText: "sunset" });
    assert.equal(await line.locator(".dot.open").count(), 1);
    assert.equal(await line.locator(".dot.amber").count(), 0);

    await leaveAt(page, NOW + 6.3 * HOUR);
    await page.locator(".facts").getByText("20:00Z").waitFor();
    const [both] = await dark(notes);
    assert.match(
      both,
      /^Takes off 12 min and lands (1 h )?\d+ min after sunset \(EDKB 19:48Z, EDFE 19:38Z\)\. In Europe, VFR at night needs a flight plan\.$/,
    );
    await close(page);
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 820, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        assert.deepEqual(await faults(page), [], `${colorScheme}, ${width} px`);
        assert.deepEqual(await dark(notes), [both]);
      }
    }
  },
);

windTest(
  "a SimBrief plan leaves off blocks, and says whose wind is whose",
  PC,
  async ({ page, sky }) => {
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".only").waitFor();
    await page
      .locator(".facts")
      .getByText(/^Off blocks/)
      .first()
      .waitFor();
    // It joins the flight that is open, and is asked for with it.
    await button(page).click();
    await until(page, "counted");
    assert.equal(sky.asked.length, 1);
    await openSheet(page);
    assert.match(await textOf(sheet(page)), /winds of their own/);
  },
);

browserTest(
  "without the aircraft there is no time, and so no wind to add",
  { ...PC, answer: () => answerOf(PLAN) },
  async ({ page, url }) => {
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".facts").waitFor();
    assert.match(await answers(page), /^Time not known/);
    assert.equal(await button(page).count(), 0);
    // It is there with the aircraft.
    await open(page, DA40);
    await button(page).waitFor();
  },
);

windTest(
  "Forget everything takes the forecasts, too",
  PC,
  async ({ page, sky }) => {
    await addWind(page);
    const { tab } = await kept(page);
    assert.ok(Object.keys(tab).some((key) => /wind/i.test(key)));
    await goTo(page, "aircraft");
    await forgetAll(page);
    await tap(page, "forget-yes");
    // Before that it is made anew, and a tap may be lost in between.
    await awake(page);
    const { tab: after, browser } = await kept(page);
    assert.ok(![after, browser].some((one) => /wind/i.test(Object.keys(one))));
    await open(page, THERE);
    await page.locator(".facts").waitFor();
    await until(page, "still");
    await addWind(page);
    assert.equal(sky.asked.length, 2);
  },
);

windTest(
  "calm air is no wind with or against",
  PHONE,
  async ({ page, sky }) => {
    sky.answer = windOf(always(310, 0));
    const still = await answers(page);
    await addWind(page);
    const time = /^Time (\d+ min)/;
    assert.equal(time.exec(await answers(page))[1], time.exec(still)[1]);
    assert.match(
      await row(page, "6,500").getAttribute("aria-label"),
      /no head or tail wind/,
    );
  },
);

for (const [weather, kt] of [
  ["a headwind", 30],
  ["a storm", 64],
]) {
  windTest(
    `the figures of the legs keep apart on a phone, in ${weather}`,
    { ...PHONE, files: [THERE, CESSNA] },
    async ({ page, sky }) => {
      // With more than 100 L in the tanks, and in a storm over 100 min.
      sky.answer = windOf(always(130, kt));
      await goTo(page, "plan");
      await addWind(page);
      await row(page, "Aircraft").click();
      await row(page, "D-EYYY").click();
      const legs = page.locator(".legs");
      assert.match(await textOf(legs), kt > 60 ? / \+1 h 41 / : / 105\.0/);
      for (const width of [320, 360, 390, 430, 744]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const { px, what } = await roomInLegs(page);
        const least = width < 360 ? 4 : width < 390 ? 4.5 : 6;
        assert.ok(px >= least, `${px} px in ${what} at ${width} px`);
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth,
        );
        assert.ok(!(wide > width), `${wide} px at ${width} px`);
      }
    },
  );
}

windTest(
  "with a larger text or the page made larger no code of the legs is cut",
  PHONE,
  async ({ page }) => {
    const wrong = async (when) => {
      // The next is the width of a phone's page at 125 %.
      for (const width of [272, 276, 288, 312, 318, 320]) {
        await page.setViewportSize({ width, height: 844 });
        // WebKit's first resize takes it more frames than settled has.
        await page.waitForFunction(
          () => document.documentElement.scrollWidth <= innerWidth,
        );
        await settled(page);
        const all = await faults(page, { touch: true });
        assert.deepEqual(all, [], `${when} at ${width} px`);
      }
    };
    await wrong("in still air");
    await addWind(page);
    await wrong("in the wind");
    // Each figure is of a point, for who hears the table.
    const point = page.getByRole("rowheader", { name: /^EDFE / });
    assert.equal(await point.count(), 1);
  },
);

/** The example's flight with a leg in a flight level, the others in feet. */
const mixed = changed(THERE, (text) =>
  text.replace(
    'ToType="RadioAid" Level="MSL"',
    'ToType="RadioAid" Level="FL65"',
  ),
);

windTest(
  "feet among flight levels have room in the legs, with their unit or without",
  { ...PHONE, files: [mixed] },
  async ({ page }) => {
    const legs = page.locator(".legs tbody");
    await legs.getByText("FL65").waitFor();
    for (const isWindy of [false, true]) {
      if (isWindy) {
        await addWind(page);
      }
      for (const width of [320, 360, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const { px, what } = await roomInLegs(page);
        assert.ok(px >= 4, `${px} px in ${what} at ${width} px`);
        const hasUnit = await legs.locator(".unit").first().isVisible();
        assert.equal(hasUnit, width === 430);
      }
    }
  },
);

windTest(
  "the time and the day of the departure are to be read whole",
  { ...PHONE, now: NOW - 12 * HOUR },
  async ({ page, sky }) => {
    await addWind(page);
    await openSheet(page);
    // "14:00Z, planned" is the longest.
    for (const width of [195, 260, 320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll(".windy select")].flatMap((select) => {
          const style = getComputedStyle(select);
          const pen = document.createElement("canvas").getContext("2d");
          pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const words = select.selectedOptions[0].text;
          const room =
            select.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);
          // Its arrow has some 20 px.
          return pen.measureText(words).width + 20 > room ? [words] : [];
        }),
      );
      assert.deepEqual(cut, [], `${width} px`);
      const wide = await page.evaluate(
        () => document.querySelector("dialog[open]").scrollWidth,
      );
      assert.ok(!(wide > width), `${width} px`);
    }
    assert.equal(sky.asked.length, 1);
  },
);

windTest(
  "a note stays beside its dot, on as many lines as it takes",
  { ...PHONE, viewport: { width: 320, height: 844 } },
  async ({ page }) => {
    await addWind(page);
    await openSheet(page);
    await leaveAt(page, NOW + 78 * 60_000);
    const note = sheet(page).locator(".note").first();
    await note.waitFor();
    const [dot, lines] = await note.evaluate((each) => {
      const range = document.createRange();
      const dot = each.querySelector(".dot");
      range.setStartAfter(dot);
      range.setEndAfter(each.lastChild);
      return [
        dot.getBoundingClientRect().right,
        [...range.getClientRects()].map(({ left }) => left),
      ];
    });
    assert.ok(Math.min(...lines) >= dot, `${lines} beside ${dot}`);
  },
);

windTest(
  "where some routes and altitudes are blown away the others are drawn",
  {
    ...PC,
    files: [THERE, NORTH, "EDKB-EDFE Rhine.flightplan"],
  },
  async ({ page, sky }) => {
    sky.answer = windOf(({ ft }) => [130, ft > 5000 ? 130 : 30]);
    await addWind(page);
    // The low one gets there alone, and one of a blown one has no line.
    await row(page, "Route").click();
    const labels = await page
      .locator(".hero")
      .getByRole("radio")
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
    const blown = labels.filter((one) => /too strong/.test(one ?? ""));
    assert.ok(blown.length > 0);
    for (const label of blown) {
      // Why is said once.
      assert.equal(label.match(/strong/g).length, 1, label);
    }
    // No heading without a figure below it.
    const heads = await page.locator(".legs th").allInnerTexts();
    assert.ok(heads.length > 3 && heads.every(Boolean), `${heads}`);
    for (const [i, head] of heads.entries()) {
      const cells = page.locator(`.legs tbody td:nth-child(${i + 1})`);
      const texts = await cells.allInnerTexts();
      assert.ok(texts.some(Boolean), head);
    }
    for (const question of ["Altitude", "Power", "Route"]) {
      await row(page, question).click();
      await settled(page);
    }
    assert.deepEqual(await faults(page, {}), []);
  },
);

windTest(
  "the arrows keep off the words' gaps, and leave no crumbs of the line",
  { ...PC, files: [THERE, NORTH, CESSNA] },
  async ({ page }) => {
    await goTo(page, "plan");
    await addWind(page);
    for (const width of [320, 360, 390, 430, 600, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await settled(page);
      for (const altitude of ["7,500", "3,500", "4,500", "6,500"]) {
        await row(page, altitude).click();
        await settled(page);
        const wrong = await page.evaluate(() => {
          const boxes = (selector) =>
            [...document.querySelectorAll(selector)].map((one) =>
              one.getBoundingClientRect(),
            );
          const meets = (a, b, by) =>
            a.left < b.right - by &&
            a.right > b.left + by &&
            a.top < b.bottom - by &&
            a.bottom > b.top + by;
          const own = boxes(".fd-own");
          const others = boxes(".fd-wind:not(.fd-own)");
          const cuts = boxes(".fd-gap");
          // What is taken from the line is in a mask, and so without a box.
          const { left, top } = document
            .querySelector(".fd-line")
            .ownerSVGElement.getBoundingClientRect();
          const closing = [...document.querySelectorAll(".fd-crumb")].map(
            (one) => {
              const at = (name) => Number(one.getAttribute(name));
              const [x, y] = [left + at("x"), top + at("y")];
              return globalThis.DOMRect.fromRect({
                x,
                y,
                width: at("width"),
                height: at("height"),
              });
            },
          );
          // A line one can hardly see, between an arrow and a symbol.
          const crumbs = own.flatMap((arrow) =>
            boxes(".fd-symbol").filter((symbol) => {
              const px = Math.max(
                symbol.left - arrow.right,
                arrow.left - symbol.right,
              );
              return (
                symbol.top < arrow.bottom &&
                symbol.bottom > arrow.top &&
                px > 3.5 &&
                px < 6 &&
                !closing.some((gap) => meets(gap, symbol, 0.5))
              );
            }),
          );
          return {
            arrows: others.length,
            cut: others.filter((arrow) =>
              cuts.some((gap) => meets(gap, arrow, 0.5)),
            ).length,
            crumbs: crumbs.length,
          };
        });
        assert.ok(wrong.arrows > 0);
        assert.equal(wrong.cut, 0, `${altitude} at ${width} px`);
        assert.equal(wrong.crumbs, 0, `${altitude} at ${width} px`);
      }
    }
  },
);

/** The example's flight with its first legs at altitudes of their own. */
const stepped = (...levels) =>
  changed(THERE, (text) =>
    text.replace(/Level="MSL"/g, (own) => {
      const level = levels.shift();
      return level ? `Level="${level}"` : own;
    }),
  );

windTest(
  "each level part has its arrow, also between two columns",
  { ...PC, files: [stepped("2500", "5500", "6500")] },
  async ({ page, sky }) => {
    sky.answer = windOf(EASTERLY);
    await addWind(page);
    // A phone has none but below the names.
    for (const [width, parts] of [
      [320, 0],
      [768, 2],
      [1440, 2],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await settled(page);
      const heights = await page
        .locator(".fd-own")
        .evaluateAll((all) =>
          all.map((one) => Math.round(one.getBoundingClientRect().top)),
        );
      // Without one it would seem calm there.
      assert.equal(new Set(heights).size, parts, `${width} px: ${heights}`);
    }
  },
);

windTest(
  "no pole of a flag goes through an arrow",
  { ...PC, files: [stepped("2500", "6500", "4500")] },
  async ({ page, sky }) => {
    sky.answer = windOf(EASTERLY);
    await addWind(page);
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      await settled(page);
      const { poles, struck } = await page.evaluate(() => {
        const boxes = (selector) =>
          [...document.querySelectorAll(selector)].map((one) =>
            one.getBoundingClientRect(),
          );
        const poles = boxes(".fd-top .fd-lead");
        const struck = boxes(".fd-other").filter((arrow) =>
          poles.some(
            (pole) =>
              arrow.left < pole.right + 1 &&
              arrow.right > pole.left - 1 &&
              arrow.top < pole.bottom &&
              arrow.bottom > pole.top,
          ),
        );
        return { poles: poles.length, struck: struck.length };
      });
      assert.ok(poles > 0);
      assert.equal(struck, 0, `${width} px`);
    }
  },
);

windTest(
  "a long flight stays where it is on a small phone, a storm or not",
  { ...PHONE, viewport: { width: 320, height: 844 }, files: [THERE, CESSNA] },
  async ({ page, sky }) => {
    await goTo(page, "plan");
    await row(page, "Aircraft").click();
    await row(page, "D-EYYY").click();
    /** Where the drawing and each figure stand. */
    const places = async () => {
      await settled(page);
      return page.evaluate(() => {
        const all = [...document.querySelectorAll(".nums .v, .draw")];
        return all.map((one) => {
          const { left, top } = one.getBoundingClientRect();
          return [left, top].map(Math.round);
        });
      });
    };
    const still = await places();
    // Over 100 min, whose clock is in hours and minutes.
    sky.answer = windOf(always(130, 64));
    await addWind(page);
    assert.match(await answers(page), /^Time 1 h 4\d/);
    assert.deepEqual(await places(), still);
    await openSheet(page);
    await tap(page, "wind-off");
    // A day later, in daylight as well: a flight in the dark has one note more.
    await dateIs(page.context(), NOW + 24 * HOUR);
    sky.answer = windOf(always(130, 130));
    await addWind(page);
    assert.match(await answers(page), /^Time none/);
    // Why is on one line, over the place beside it.
    const why = page.locator(".nums .s").first();
    assert.ok((await why.boundingBox()).height < 30);
    assert.deepEqual(await places(), still);
  },
);

windTest(
  "all there is to see of the button is the button's",
  PC,
  async ({ page }) => {
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(400);
      await settled(page);
      const missed = await button(page).evaluate((one) => {
        const { left, top, right, bottom } = one
          .querySelector("span")
          .getBoundingClientRect();
        const places = [0.15, 0.3, 0.5, 0.7, 0.85].map((share) => [
          left + (right - left) * share,
          bottom - 2,
        ]);
        places.push([(left + right) / 2, top + 2]);
        return places.filter(
          ([x, y]) => !one.contains(document.elementFromPoint(x, y)),
        );
      });
      assert.deepEqual(missed, [], `${width} px`);
    }
  },
);

windTest(
  "the button's ring is around what there is to see of it",
  PC,
  async ({ page }) => {
    await row(page, "Altitude").focus();
    await page.keyboard.press("Shift+Tab");
    for (let i = 0; i < 5; i++) {
      if (await button(page).evaluate((one) => one.matches(":focus"))) {
        break;
      }
      await page.keyboard.press("Shift+Tab");
    }
    const [whole, seen] = await button(page).evaluate((one) =>
      [one, one.querySelector("span")].map(
        (each) => getComputedStyle(each).outlineStyle,
      ),
    );
    assert.deepEqual([whole, seen], ["none", "solid"]);
  },
);

windTest(
  "in the wind a small phone still names the points there is room for",
  { ...PHONE, viewport: { width: 320, height: 844 } },
  async ({ page, sky }) => {
    sky.answer = windOf(EASTERLY);
    await addWind(page);
    await settled(page);
    const words = await page.locator(".fd-words text").allTextContents();
    assert.ok(
      words.includes("1") && words.includes("2"),
      JSON.stringify(words),
    );
  },
);
