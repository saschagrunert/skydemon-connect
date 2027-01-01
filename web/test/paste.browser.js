/**
 * The pasted route on the start page: it says what it read and which words it
 * left out before it opens the flight, which stays as any.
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
const NOTE = "Pasted here: check its airspace.";

const form = (page) => page.getByRole("form", { name: "Pasted route" });
const field = (page) => page.locator("#paste-text");
/** What stands below the field. */
const says = (page, text) =>
  form(page).getByText(text, { exact: true }).waitFor();

/** The start page of a pilot who flew before. */
async function again(page, url) {
  await page.goto(url);
  await open(page, FLIGHT);
  await page.locator(".facts").waitFor();
  await aircraftStored(page, "D-EXXX");
  await drop(page, CESSNA);
  await aircraftStored(page, "D-EYYY");
  await flightsKept(page, 1);
  await page.goto(url);
  await form(page).waitFor();
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `a pasted route makes a flight, on a ${device}`,
    options,
    async ({ page, url }) => {
      await again(page, url);
      assert.deepEqual(await faults(page), []);
      const more = form(page).getByText("check its airspace");
      assert.equal(await more.isVisible(), false);

      // As Navigraph Charts has it, in two lines.
      await field(page).fill(
        "EDKB/29 N0110A045 DCT 503338N0071029E\nDCT KUMIK Z850 EDDF EDFE",
      );
      await says(page, "EDKB → 503338N0071029E → EDDF → EDFE, 79\u00a0NM");
      await says(page, "Not known, left out: KUMIK and Z850");
      assert.ok(await more.isVisible());
      await settled(page);
      assert.deepEqual(await faults(page, { touch: device === "phone" }), []);
      await form(page).getByRole("combobox").selectOption("D-EYYY");

      await field(page).press("Enter");
      await page.locator(".facts").waitFor();
      await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
      await page.locator(".notes").getByText(NOTE).waitFor();
      assert.match(await textOf(page.locator(".src")), /^Pasted route/);
      assert.match(
        await textOf(page.locator(".legs")),
        /EDDF Frankfurt Main 4,500 /,
      );
      await settled(page);
      assert.deepEqual(await faults(page), []);

      // It stays as one of the last flights, and the field is free again.
      await flightsKept(page, 2);
      await page.goto(url);
      await lastFlights(page).nth(1).waitFor();
      assert.match(
        await textOf(lastFlights(page).first()),
        /^EDKB-EDFE D-EYYY, pasted route, 79 NM/,
      );
      assert.equal(await field(page).inputValue(), "");
    },
  );
}

browserTest(
  "words nobody has read yet stop a pasted route once",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    // At once, before the page has read it: in one go, as a busy machine takes
    // longer than the page waits from one call to the next.
    await field(page).evaluate((element, text) => {
      element.value = text;
      for (const event of [
        new globalThis.Event("input", { bubbles: true }),
        new globalThis.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ]) {
        element.dispatchEvent(event);
      }
    }, "EDKB Z850 EDDF EDFE");
    await says(page, "Not known, left out: Z850");
    await settled(page);
    assert.ok(await form(page).isVisible());
    await tap(page, "paste");
    await page.locator(".notes").getByText(NOTE).waitFor();
  },
);

browserTest(
  "a text that is no flight says why, once wanted",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    await tap(page, "paste");
    await says(page, "Which route?");
    for (const [text, why] of [
      ["EDKB EDDF QQQQ", "It has to start and end at a place known here."],
      ["EDKB", "A route needs two places."],
      ["EDKB EDKB", "A route needs two places."],
    ]) {
      await field(page).fill(text);
      await tap(page, "paste");
      await says(page, why);
      assert.equal(await field(page).getAttribute("aria-invalid"), "true");
    }
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
    assert.equal(await lastFlights(page).count(), 1);
  },
);

browserTest(
  "two places alone are a quick flight, and a pasted one goes to SkyDemon",
  PC,
  async ({ page, url }) => {
    await again(page, url);
    await field(page).fill("EDKB DCT EDFE");
    await says(page, "EDKB → EDFE, 74\u00a0NM");
    await tap(page, "paste");
    await page
      .locator(".notes")
      .getByText("Direct line: not planned around airspace.")
      .waitFor();

    await page.goto(url);
    await field(page).fill("EDKB EDDF EDFE");
    await tap(page, "paste");
    await page.locator(".notes").getByText(NOTE).waitFor();
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.equal(name, "EDKB-EDFE pasted.flightplan");
    assert.doesNotMatch(text, /SkyDemonConnect/);
  },
);

browserTest(
  "reporting points are found by their letters, pasted or typed",
  PHONE,
  async ({ page, url }) => {
    const points = [
      "R\tE\t\t49.9800\t8.7600\t\tEDFE",
      "R\tE\t\t50.7600\t7.3000\t\tEDKB",
    ];
    await page.route("**/airports.txt", async (route) => {
      const text = await (await route.fetch()).text();
      const [head, ...lines] = text.trimEnd().split("\n");
      const latitude = (line) => Number(line.split("\t")[3]);
      lines.push(...points);
      lines.sort((a, b) => latitude(a) - latitude(b));
      const body = [head, ...lines, ""].join("\n");
      await route.fulfill({ contentType: "text/plain", body });
    });
    await again(page, url);
    await field(page).fill("EDKB EDDF E EDFE");
    await form(page)
      .getByText(/^EDKB → EDDF → E \(EDFE\) → EDFE, \d+\u00a0NM$/)
      .waitFor();
    await tap(page, "paste");
    await page.locator(".notes").getByText(NOTE).waitFor();
    const legs = page.locator(".legs");
    assert.match(await textOf(legs), / E EDFE .* EDFE Frankfurt-Egelsbach /);

    await tap(page, "change-route");
    await page.locator("#add-point").fill("e");
    await act(page, "put-point 0").getByText("EDKB").waitFor();
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);
