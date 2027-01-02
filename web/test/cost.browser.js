/**
 * What the flights cost: beside their time and fuel, by SkyDemon's rate and
 * by the pilot's own, which is entered here and stays in this browser. How it
 * is counted, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  answers,
  changed,
  goTo,
  kept,
  load,
  open,
  row,
  savedBy,
  settled,
  tap,
  textOf,
  keptOwn,
  forgetAll,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";
const PREFIX = "skydemonconnect.planner.";
/** Where the currency is known, and a zone of none. */
const AT_HOME = { timezoneId: "Europe/Berlin" };
const NOWHERE = { timezoneId: "UTC" };

/** A file without its rate, or with another one. */
const rated = (name, hourly, withFuel = "True") =>
  changed(name, (text) =>
    text.replace(
      /HourlyCost="\d+" HourlyCostIncludesFuel="True"/,
      `HourlyCost="${hourly}" HourlyCostIncludesFuel="${withFuel}"`,
    ),
  );

const card = (page) => page.locator(".card.cost");
const pane = (page) => page.locator(".pane");
const heard = (page, name) => row(page, name).getAttribute("aria-label");

async function fly(page, url, ...files) {
  await page.goto(url);
  await open(page, ...files);
  await page.locator(".facts").waitFor();
}

async function example(page, url) {
  await page.goto(url);
  await tap(page, "example");
  await page.locator(".facts").waitFor();
}

browserTest(
  "a cost stands beside time and fuel, with what it is more than planned",
  { ...PC, ...AT_HOME },
  async ({ page, url }) => {
    await example(page, url);
    assert.match(await answers(page), /^Time 41 min as planned €164 Left/);
    assert.match(
      await textOf(page.locator(".both")),
      /^Both: 1 h 23 min, €332, 42\.6 L used with taxi/,
    );
    assert.equal(
      await textOf(card(page)),
      "Cost Change €164 41 min at €240 an hour, fuel included",
    );
    await page.locator(".hero").getByText("Cost", { exact: true }).waitFor();
    await row(page, "Aircraft").click();
    assert.match(
      await heard(page, "D-EYYY"),
      /, 8\.1 L more than planned, cost €137, €27 less, /,
    );
    await row(page, "D-EYYY").click();
    assert.match(await answers(page), /^Time 42 min \+1 min €137, −€27 Left/);
    assert.match(await textOf(card(page)), /€137 42 min at €195 an hour/);
    assert.deepEqual(await faults(page), []);
  },
);

browserTest(
  "without a rate there is no cost, nor a word of it beside another",
  { ...PC, ...AT_HOME },
  async ({ page, url }) => {
    await fly(page, url, await rated(THERE, 0), await rated(CESSNA, 0));
    assert.match(await answers(page), /^Time 41 min as planned Left/);
    assert.equal(await card(page).count(), 0);
    assert.doesNotMatch(await textOf(page.locator("#main")), /Cost|€/);
    // Its place to enter one is the aircraft's page.
    await goTo(page, "aircraft");
    assert.match(
      await textOf(page.locator("#main")),
      / Cost An hour not filled in Enter it /,
    );
    await tap(page, "rate");
    await page.locator("#rate-hourly").fill("180");
    await tap(page, "keep-rate");
    await pane(page).waitFor({ state: "hidden" });
    assert.match(
      await textOf(page.locator("#main")),
      / Cost An hour €180 fuel included Change /,
    );
    await goTo(page, "plan");
    assert.match(await answers(page), /^Time 41 min as planned €123 Left/);
    await row(page, "Aircraft").click();
    // One has a cost, so that it has a place: the other's stays empty.
    const drawing = page.locator(".hero svg text");
    const costs = async () =>
      (await drawing.allTextContents()).filter((text) =>
        /Cost|€|^–$/.test(text),
      );
    assert.deepEqual(await costs(), ["€123", "Cost"]);
    assert.doesNotMatch(await heard(page, "D-EYYY"), /cost/);
    await row(page, "D-EYYY").click();
    assert.equal(await textOf(card(page)), "Cost Enter it No rate for D-EYYY");
    await row(page, "Altitude").click();
    assert.deepEqual(await costs(), []);
    assert.deepEqual(await faults(page), []);
  },
);

browserTest(
  "the pilot's own rate, its fuel and the currency stay in this browser",
  { ...PC, ...AT_HOME },
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await tap(page, "rate");
    const hourly = page.locator("#rate-hourly");
    assert.match(
      await textOf(pane(page)),
      /^Close Cost of D-EXXX It counts for the flight time alone, without taxi\..*Kept in this browser\./,
    );
    assert.equal(await hourly.inputValue(), "240");
    // What can't be is said, and nothing kept.
    await hourly.fill("dear");
    await hourly.press("Enter");
    assert.match(await textOf(pane(page)), /An amount, please\./);
    assert.deepEqual(await keptOwn(page), {});

    await hourly.fill("120");
    await pane(page).getByText("Fuel extra").click();
    await tap(page, "keep-rate");
    // Without the price of the fuel nobody knows what it costs.
    assert.equal(
      await textOf(card(page)),
      "Cost Enter it No fuel price €120 an hour without fuel.",
    );
    assert.match(await answers(page), /^Time 41 min as planned Left/);
    await tap(page, "rate");
    await page.locator("#rate-price").fill("2,00");
    await page.locator("#rate-currency").selectOption("CHF");
    assert.deepEqual(await faults(page), []);
    await page.locator("#rate-price").press("Enter");
    await pane(page).waitFor({ state: "hidden" });
    const own =
      /^Cost Change CHF 124 41 min at CHF 120 an hour, and 21\.1 L of diesel with taxi at CHF 2 a litre$/;
    assert.match(await textOf(card(page)), own);
    const { browser } = await kept(page);
    const of = (key) => JSON.parse(browser[PREFIX + key]);
    const craft = { name: "Diamond DA40D", registration: "D-EXXX" };
    assert.deepEqual(
      [of("rates"), of("prices"), of("currency")],
      [
        [{ ...craft, hourly: 120, withFuel: false }],
        [{ fuel: "diesel", price: 2, per: "L" }],
        "CHF",
      ],
    );
    // A file for SkyDemon has SkyDemon's own.
    await row(page, "6,500 ft").click();
    const saved = await savedBy(page, () => tap(page, "new-file"));
    assert.match(saved.text, /HourlyCost="240"/);
    await tap(page, "undo");

    await page.reload();
    await card(page).waitFor();
    assert.match(await textOf(card(page)), own);
    await tap(page, "rate");
    assert.match(await textOf(pane(page)), /Yours\. SkyDemon has CHF 240\./);
    await tap(page, "drop-rate");
    assert.match(await textOf(card(page)), /^Cost Change CHF 164 41 min/);
    assert.equal((await kept(page)).browser[PREFIX + "rates"], undefined);

    await goTo(page, "aircraft");
    await forgetAll(page);
    await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    assert.deepEqual((await kept(page)).browser, {});
  },
);

browserTest(
  "a rate nobody changed stays, and the taxi fuel counts without known tanks",
  { ...PC, ...AT_HOME },
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      load(
        "Main Fuel Tank",
        0,
      )(text)
        .replaceAll(/ DefaultValue="[^"]*" Capacity="[^"]*"/g, "")
        .replace(/ PlannedFuel="[^"]*"/, "")
        .replace(
          /HourlyCost="\d+" HourlyCostIncludesFuel="True"/,
          'HourlyCost="120.125" HourlyCostIncludesFuel="False"',
        ),
    );
    await fly(page, url, route);
    await tap(page, "rate");
    assert.equal(await page.locator("#rate-hourly").inputValue(), "120.125");
    await page.locator("#rate-price").fill("2");
    await page.locator("#rate-price").press("Enter");
    await pane(page).waitFor({ state: "hidden" });
    assert.equal(
      await textOf(card(page)),
      "Cost Change €124 41 min at €120.125 an hour, and 21.1 L of diesel with taxi at €2 a litre",
    );
    // The currency is, as the price is in it wherever the browser is next.
    const { browser } = await kept(page);
    assert.equal(browser[PREFIX + "rates"], undefined);
    assert.equal(browser[PREFIX + "currency"], '"EUR"');
  },
);

browserTest(
  "in the example a rate is only tried",
  { ...PHONE, ...NOWHERE },
  async ({ page, url }) => {
    await example(page, url);
    // Nobody knows the currency here, so a word says what it is.
    assert.match(await answers(page), /^Time 41 min cost 164 /);
    await tap(page, "rate");
    await page.locator("#rate-hourly").fill("300");
    await page.locator("#rate-currency").selectOption("GBP");
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
    await tap(page, "keep-rate");
    await pane(page).waitFor({ state: "hidden" });
    assert.match(await answers(page), /^Time 41 min £205 /);
    assert.deepEqual((await kept(page)).browser, {});
    await row(page, "Aircraft").click();
    await row(page, "D-EYYY").click();
    // The choice itself has what it costs, and has it once.
    assert.match(await answers(page), /^Time 42 min \+1 min Left at /);
    assert.match(await row(page, "D-EYYY").textContent(), /£137\s?−£68/);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);

browserTest(
  "what is typed in a sheet is there again until it is kept",
  { ...PC, ...AT_HOME },
  async ({ page, url }) => {
    await fly(page, url, THERE);
    for (const [opener, id, keep] of [
      ["rate", "#rate-hourly", "keep-rate"],
      ["own", "#own-cross", "keep-own"],
    ]) {
      const back = act(page, "undo-typed");
      await tap(page, opener);
      const before = await page.locator(id).inputValue();
      assert.equal(await back.count(), 0);
      await page.locator(id).fill("12");
      await page.keyboard.press("Escape");
      await pane(page).waitFor({ state: "hidden" });
      await tap(page, opener);
      assert.equal(await page.locator(id).inputValue(), "12");
      await back.click();
      assert.equal(await page.locator(id).inputValue(), before);
      // Kept it counts, and nothing is left to undo.
      await page.locator(id).fill("13");
      await tap(page, keep);
      await pane(page).waitFor({ state: "hidden" });
      await tap(page, opener);
      assert.equal(await page.locator(id).inputValue(), "13");
      assert.equal(await back.count(), 0);
      await page.keyboard.press("Escape");
      await pane(page).waitFor({ state: "hidden" });
    }
  },
);
