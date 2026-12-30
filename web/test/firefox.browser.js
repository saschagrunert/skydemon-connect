/**
 * The page in Firefox, whose engine is neither Chromium's nor WebKit's: that
 * it starts there, opens files, plans, draws and saves a file. The
 * other tests are about what the page does, in the two browsers pilots use
 * most: all of them a third time would say little more than these.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  DA40,
  PC,
  act,
  answers,
  awake,
  headline,
  open,
  row,
  savedBy,
  tap,
} from "./pilot.js";

const FIREFOX = {
  ...PC,
  only: "firefox",
  // Firefox remarks so on the plan's page, on when it runs what waits for a
  // promise: a warning of its own, of which it doesn't say what for, and
  // the page shows what it should, as these tests see.
  wrong: /execution of microtasks on this page was reordered/,
};

browserTest(
  "the example is planned, and a pick is drawn and counted",
  FIREFOX,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.match(await answers(page), /41 min.*46\.9 L.*1,050 kg/);
    assert.ok((await page.locator(".hero svg path").count()) > 0);
    await row(page, "7,500 ft").click();
    await act(page, "undo").waitFor();
    assert.match(await answers(page), /43 min/);

    // Back closes a sheet, and the next one leaves the flight.
    await tap(page, "rate");
    await page.locator("dialog[open]").waitFor();
    await page.goBack();
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
  },
);

browserTest(
  "a pilot's own files open, and what is picked is saved for SkyDemon",
  FIREFOX,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, "EDKB-EDFE.flightplan", DA40);
    await page.locator(".facts").waitFor();
    await row(page, "6,500 ft").click();
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.match(name, /\.flightplan$/);
    assert.match(text, /6500/);
  },
);
