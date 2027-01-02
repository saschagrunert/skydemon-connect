/**
 * The sheet "Where to?" of the start page: what it asks for and when, which
 * airfields come first, and the flights it opens there and back.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { TODAY, dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  answered,
  awake,
  becomesTrue,
  flightsKept,
  headline,
  open,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { asksForRain } from "./rains.js";
import { asksForFields, asksForWind, windOf } from "./weather.js";

const FLIGHT = "EDKB-EDFE.flightplan";

/** Beside Egelsbach and Frankfurt one to the west, one to the south. */
const MORE = [
  "A\tEDQS\tSouthfield\t49.50000\t7.20000\t900\t09 1500 asphalt 0 0\tDE",
  "A\tEBQW\tWestfield\t50.72000\t5.20000\t200\t09 1200 asphalt 0 0\tBE",
];

/** Has the page know these, too. */
const withMore = (page) =>
  page.route("**/airports.txt", async (route) => {
    const text = await (await route.fetch()).text();
    const [head, ...lines] = text.trimEnd().split("\n");
    const latitude = (line) => Number(line.split("\t")[3]);
    const all = [...lines, ...MORE].sort((a, b) => latitude(a) - latitude(b));
    await route.fulfill({ body: [head, ...all, ""].join("\n") });
  });

/** Thunderstorms in the south, rain in the west, and fair in the east. */
const GROUND = {
  weather_code: ({ latitude, longitude }) =>
    latitude < 49.8 ? 95 : longitude < 6 ? 63 : 1,
  precipitation: ({ longitude }) => (longitude < 6 ? 1.5 : 0),
};
const weather = windOf(() => [260, 9], GROUND);

/** What was asked, and the answers of the weather. */
function asking() {
  const urls = [];
  const pictures = [];
  return {
    urls,
    pictures,
    answer: (request) => {
      if (asksForRain(request)) {
        pictures.push(request.url());
      }
      if (asksForWind(request)) {
        urls.push(request.url());
      }
      return weather(request);
    },
  };
}

const rows = (page) => page.locator(".destination");
const pick = (page, name) => act(page, `destination-${name}`);
/** What each of several says. */
const everyText = async (some) => Promise.all((await some.all()).map(textOf));
const from = (page) => page.getByLabel("From", { exact: true });

/** The start page of a pilot who flew before, with the sheet open. */
async function whereTo(page, url, ...more) {
  await withMore(page);
  await page.goto(url);
  await open(page, FLIGHT, ...more);
  await page.locator(".facts").waitFor();
  await flightsKept(page, 1);
  await page.goto(url);
  await awake(page);
  await tap(page, "where-to");
  await page.locator("#from-is").getByText("Bonn-Hangelar").waitFor();
  await settled(page);
}

async function find(page) {
  await tap(page, "find");
  await rows(page).first().waitFor();
  await settled(page);
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  const { urls, pictures, answer } = asking();
  browserTest(
    `the best weather comes first, and a tap flies there, on a ${device}`,
    { ...options, answer },
    async ({ page, url }) => {
      urls.length = 0;
      pictures.length = 0;
      const touch = device === "phone";
      await whereTo(page, url);
      assert.equal(await from(page).inputValue(), "EDKB");
      assert.deepEqual(await faults(page, { touch }), []);
      // Nothing is sent before the tap.
      assert.deepEqual([...urls, ...pictures], []);

      await pick(page, "day").selectOption("Tomorrow");
      await pick(page, "time").focus();
      await pick(page, "time").selectOption("10:00Z");
      // An iPhone opens the list that gets the focus, just after one was picked.
      assert.equal(
        await page.evaluate(
          () => document.activeElement?.getAttribute("data-do") ?? "",
        ),
        touch ? "" : "destination-time",
      );
      await find(page);
      assert.equal(urls.length, 2);
      assert.ok(
        urls.every((one) => one.includes("start_hour=2026-12-02T10:00")),
      );
      assert.deepEqual(await faults(page, { touch }), []);
      const all = await everyText(rows(page));
      assert.match(
        all[0],
        /^1\s*clear, EDFE Frankfurt-Egelsbach 4\d min 74 NM/,
      );
      const at = (code) => all.findIndex((text) => text.includes(code));
      assert.match(all[at("EBQW")], /rain, EBQW Westfield, Belgium.* m wet/);
      assert.doesNotMatch(all[0], /wet/);
      assert.match(all[at("EDQS")], /thunderstorms, EDQS .* Thunderstorms/);
      assert.ok(at("EBQW") < at("EDQS"));
      await page.getByText("EDKB, Wed 10:00Z, up to 1 h 00, D-EXXX").waitFor();

      // The ground is below the places, asked for once, and cities are named.
      await page.locator(".around image.there").waitFor();
      await tap(page, "close");
      await tap(page, "where-to");
      await page.locator(".around image.there").waitFor();
      assert.equal(pictures.length, 1);
      assert.match(
        pictures[0],
        /layers=dwd%3ANatural_Earth_Map%2Cdwd%3ALaender&/,
      );
      await page.locator(".around .city", { hasText: "Bonn" }).waitFor();

      // A place on the map leads to its row.
      await page.locator(".around .spot").last().click();
      const first = "destination EDFE";
      assert.ok(
        await act(page, first).evaluate(
          (one) => one === document.activeElement,
        ),
      );
      await tap(page, first);
      await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
      await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
      assert.match(await textOf(page.locator(".facts")), /10:00Z/);
      // It was for this one: the next flight isn't to have one by itself.
      assert.equal(
        await page.evaluate(() =>
          Object.keys(localStorage).some((key) => key.includes("always")),
        ),
        false,
      );
    },
  );
}

browserTest(
  "the flight back is counted when it is flown, and opened with the one there",
  { ...PHONE, answer: weather },
  async ({ page, url }) => {
    await whereTo(page, url);
    await pick(page, "day").selectOption("Tomorrow");
    await pick(page, "time").selectOption("10:00Z");
    assert.equal(await pick(page, "back-time").count(), 0);
    const days = await pick(page, "back").getByRole("option").allInnerTexts();
    // One takes off while the forecast is good, and may be back later.
    const starts = await pick(page, "day").getByRole("option").allInnerTexts();
    assert.equal(starts.length, 4);
    assert.deepEqual(starts.slice(0, 2), ["Today", "Tomorrow"]);
    const unsure = page.getByText("Forecast uncertain by then");
    await pick(page, "back").selectOption(days.at(-1));
    await unsure.waitFor();
    assert.deepEqual(await faults(page, { touch: true }), []);
    await find(page);
    await unsure.waitFor();
    assert.deepEqual(await faults(page, { touch: true }), []);
    await tap(page, "change");

    await pick(page, "back").selectOption(days[3]);
    await pick(page, "back-time").selectOption("09:00Z");
    await find(page);
    assert.equal(await unsure.count(), 0);
    const [best] = await everyText(rows(page));
    assert.match(best, /EDFE .* Back, clear, 09:00Z .* 4\d min/);
    const homes = await everyText(page.locator(".homes li"));
    assert.match(homes[1], /EDKB Back home 09:40Z to 09:4\dZ/);

    await rows(page).first().click();
    await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
    assert.match(await textOf(page.locator(".facts")), /Wed 10:00Z/);
    await page.locator(".leg").filter({ hasText: "EDFE-EDKB" }).click();
    await headline(page).getByText("EDFE-EDKB", { exact: true }).waitFor();
    assert.match(await textOf(page.locator(".facts")), /Fri 09:00Z/);
    await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
  },
);

browserTest(
  "a flight back days later has a forecast of its own",
  { ...PC, answer: weather },
  async ({ page, url }) => {
    await whereTo(page, url);
    const days = await pick(page, "back").getByRole("option").allInnerTexts();
    await pick(page, "back").selectOption(days.at(-2));
    await find(page);
    await rows(page).first().click();
    await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
    await page.locator(".leg").filter({ hasText: "EDFE-EDKB" }).click();
    await headline(page).getByText("EDFE-EDKB", { exact: true }).waitFor();
    await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
    // And the one there keeps its own.
    await page.locator(".leg").filter({ hasText: "EDKB-EDFE" }).click();
    await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
    await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
  },
);

browserTest(
  "what was found is in the aircraft it was looked for in, until it is old",
  { ...PC, answer: weather },
  async ({ page, url }) => {
    await whereTo(page, url, CESSNA);
    await find(page);
    const line = page.locator(".asked");
    await line.getByText(/, D-EXXX$/).waitFor();
    await tap(page, "close");
    await page.locator("#paste-text").fill("EDKB EDFE");
    await act(page, "paste-aircraft").selectOption({ label: "D-EYYY" });
    await tap(page, "where-to");
    await line.getByText(/, D-EXXX$/).waitFor();
    await rows(page).first().click();
    await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
    assert.match(await textOf(page.locator("#main")), /D-EXXX/);

    await page.locator("a.brand").click();
    await tap(page, "where-to");
    await rows(page).first().waitFor();
    await tap(page, "close");
    await dateIs(page.context(), TODAY + 26 * 3600_000);
    await tap(page, "where-to");
    await act(page, "find").waitFor();
    assert.equal(await rows(page).count(), 0);
  },
);

browserTest(
  "without the wind on the way in time the flights are counted in still air",
  {
    ...PC,
    answer: (request) =>
      asksForWind(request) && !asksForFields(request)
        ? new Promise(() => {})
        : weather(request),
  },
  async ({ page, url }) => {
    await whereTo(page, url);
    await find(page);
    await page.getByText(/, the flights in still air\./).waitFor();
  },
);

browserTest(
  "that the airfields don't come is told as such",
  { ...PC, wrong: /airports|Failed to load|ERR_FAILED|access control|load/ },
  async ({ page, url }) => {
    await page.route("**/airports.txt", (route) => route.abort());
    await page.goto(url);
    await awake(page);
    await tap(page, "where-to");
    await from(page).fill("EDKB");
    await tap(page, "find");
    await page
      .getByRole("alert")
      .getByText("The names and elevations of airfields are missing.")
      .waitFor();
  },
);

let limited = true;
browserTest(
  "what is wrong is said, and the search goes on after it",
  {
    ...PC,
    wrong: /429/,
    answer: (request) =>
      limited && asksForWind(request) ? answered("{}", 429) : weather(request),
  },
  async ({ page, url }) => {
    limited = true;
    await withMore(page);
    await page.goto(url);
    await awake(page);
    await tap(page, "where-to");
    await tap(page, "find");
    await page.getByText("Type the airfield you leave from").waitFor();
    await from(page).fill("EDQQ");
    await from(page).press("Enter");
    await page.getByText("No airfield here is called EDQQ").waitFor();
    await settled(page);
    assert.deepEqual(await faults(page), []);

    // Typed, it is found by its name, in a ready-made aircraft.
    await from(page).fill("");
    await from(page).pressSequentially("hangel");
    await page.getByRole("option", { name: /EDKB/ }).click();
    await page.locator("#from-is").getByText("Bonn-Hangelar").waitFor();
    await tap(page, "find");
    await page.getByText(/takes no more requests from this/).waitFor();
    limited = false;
    await find(page);
    await becomesTrue(async () => (await rows(page).count()) > 1);

    // Closed and opened again it is still there, to change.
    await tap(page, "close");
    await tap(page, "where-to");
    await rows(page).first().waitFor();
    await tap(page, "change");
    assert.equal((await from(page).inputValue()).trim(), "EDKB");
    await page.locator("#from-is").getByText("Bonn-Hangelar").waitFor();
  },
);
