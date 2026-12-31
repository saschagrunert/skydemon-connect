/**
 * The quick flight on the start page: the direct line between two airfields by
 * their codes. It says that nobody looked at the airspace, opens and stays as
 * any flight, and says what is wrong with a code.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  aircraftStored,
  awake,
  drop,
  flightsKept,
  headline,
  lastFlights,
  open,
  savedBy,
  settled,
  tap,
  textOf,
} from "./pilot.js";

const FLIGHT = "EDKB-EDFE.flightplan";
const NOTE = "Direct line: airspace isn't checked.";

const form = (page) => page.getByRole("form", { name: "Quick flight" });
const field = (page, end) => page.locator(`#quick-${end}`);
/** What stands below a field. */
const below = (page, end, text) =>
  page.locator(`#quick-${end}-is`).getByText(text, { exact: true }).waitFor();
const says = (page, text) =>
  headline(page).getByText(text, { exact: true }).waitFor();

/** The start page of a pilot who flew before, in one aircraft or in two. */
async function again(page, url, ...more) {
  await page.goto(url);
  await open(page, FLIGHT);
  await page.locator(".facts").waitFor();
  await aircraftStored(page, "D-EXXX");
  if (more.length > 0) {
    await drop(page, ...more);
    await aircraftStored(page, "D-EYYY");
  }
  await flightsKept(page, 1);
  await page.goto(url);
  await form(page).waitFor();
}

async function type(page, from, to) {
  await field(page, "from").fill(from);
  await field(page, "to").fill(to);
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `two codes make a flight, on a ${device}`,
    options,
    async ({ page, url }) => {
      await again(page, url);
      assert.deepEqual(await faults(page), []);
      const more = page.getByText("Direct line: airspace isn't checked");
      assert.equal(await more.isVisible(), false);

      await type(page, "edkb", "edfe");
      await below(page, "from", "Bonn-Hangelar");
      await below(page, "to", "Frankfurt-Egelsbach");
      assert.ok(await more.isVisible());
      await settled(page);
      assert.deepEqual(await faults(page), []);

      await field(page, "to").press("Enter");
      await page.locator(".facts").waitFor();
      await says(page, "EDKB-EDFE");
      assert.match(await textOf(page.locator(".src")), /^Direct line/);
      await page.locator(".notes").getByText(NOTE).waitFor();
      await settled(page);
      assert.deepEqual(await faults(page), []);

      // It is one of the last flights, beside the pilot's own, and is there
      // after a reload.
      await flightsKept(page, 2);
      await page.reload();
      await page.locator(".notes").getByText(NOTE).waitFor();
      await page.goto(url);
      await lastFlights(page).nth(1).waitFor();
      // The row of what is opened again after a reload says that until then.
      await lastFlights(page).first().getByText("direct line").waitFor();
      const rows = await Promise.all(
        (await lastFlights(page).all()).map(textOf),
      );
      assert.match(rows[0], /^EDKB-EDFE D-EXXX, direct line, 7\d NM/);
      assert.match(rows[1], /^EDKB-EDFE D-EXXX, 74 NM/);
      // The next one is another.
      assert.equal(await field(page, "from").inputValue(), "");
    },
  );
}

browserTest(
  "a first visit has no quick flight, as there is no aircraft",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await settled(page);
    assert.equal(await form(page).count(), 0);
  },
);

browserTest(
  "a code that is no airfield's is said below it, once wanted",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    await tap(page, "quick");
    await below(page, "from", "Which airfield?");
    await below(page, "to", "Which airfield?");

    // The first field's Enter goes to the second.
    await field(page, "from").fill("EDKB");
    await field(page, "from").press("Enter");
    await page.locator("#quick-to:focus").waitFor();

    await type(page, "EDKB", "QQQQ");
    await below(page, "from", "Bonn-Hangelar");
    assert.equal(await textOf(page.locator("#quick-to-is")), "");
    await tap(page, "quick");
    await below(page, "to", "No airfield QQQQ");
    assert.equal(await field(page, "to").getAttribute("aria-invalid"), "true");
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
    assert.ok(
      await field(page, "to").evaluate((one) => one === document.activeElement),
    );

    await field(page, "to").fill("EDKB");
    await tap(page, "quick");
    await below(page, "to", "The same airfield");
    assert.equal(await lastFlights(page).count(), 1);

    // Another start is as good as another end.
    await field(page, "from").fill("EDFE");
    await below(page, "to", "Bonn-Hangelar");
    await tap(page, "quick");
    await says(page, "EDFE-EDKB");
  },
);

browserTest(
  "with two aircraft it is flown in the one picked",
  PHONE,
  async ({ page, url }) => {
    await again(page, url, CESSNA);
    await field(page, "from").focus();
    const pick = act(page, "quick-aircraft");
    await pick.waitFor();
    const shown = () =>
      pick.evaluate((one) => one.selectedOptions[0].textContent);
    // That of the last flight, until another is picked.
    assert.equal(await shown(), "D-EXXX");
    await pick.selectOption({ label: "D-EYYY" });
    await type(page, "EDKB", "EDFE");
    await below(page, "to", "Frankfurt-Egelsbach");
    assert.equal(await shown(), "D-EYYY");
    await tap(page, "quick");
    await page
      .locator("#main")
      .getByText(/Cessna 172 D-EYYY/)
      .first()
      .waitFor();
    await page.locator(".notes").getByText(NOTE).waitFor();
  },
);

browserTest(
  "the file for SkyDemon has a name of its own",
  PC,
  async ({ page, url }) => {
    await again(page, url);
    await type(page, "EDKB", "EDFE");
    await tap(page, "quick");
    await page.locator(".facts").waitFor();
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.equal(name, "EDKB-EDFE direct.flightplan");
    assert.doesNotMatch(text, /SkyDemonConnect/);
  },
);

browserTest(
  "without the airports it says so, and works once they come",
  { ...PHONE, wrong: /ERR_FAILED|Blocked by|airports\.txt/ },
  async ({ page, url }) => {
    await again(page, url);
    const names = "**/airports.txt";
    await page.route(names, (route) => route.abort());
    await page.reload();
    await form(page).waitFor();
    await type(page, "EDKB", "EDFE");
    await tap(page, "quick");
    await page.getByRole("alert").waitFor();
    assert.equal(await lastFlights(page).count(), 1);
    await page.unroute(names);
    await tap(page, "quick");
    await says(page, "EDKB-EDFE");
  },
);
