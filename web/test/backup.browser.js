/**
 * A backup of the aircraft and of the pilot's own figures: made on one device,
 * and restored on one that has none, or others.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browsers.js";
import { BACK, ROUTE, follow } from "./linked.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  aircraftStored,
  drop,
  exampleFile,
  headline,
  open,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { linkTo, zipOf } from "./zip.js";

const KEY = "skydemonconnect.planner.";
const PRICES = [{ fuel: "avgas", price: 2.9, per: "L" }];
const MINIMA = [{ ceilingFt: 2000, visibilityM: 8000 }];

/** Has the browser keep figures as the page does. */
const keep = (page, figures) =>
  page.evaluate(
    ([key, all]) => {
      for (const [name, value] of Object.entries(all)) {
        localStorage.setItem(key + name, JSON.stringify(value));
      }
    },
    [KEY, figures],
  );
const kept = (page, name) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY + name);

/** Goes to the aircraft page of a pilot with two aircraft and two figures. */
async function withFigures(page, url) {
  await page.goto(url);
  await keep(page, { prices: PRICES, minima: MINIMA, currency: "CHF" });
  await open(page, ROUTE);
  await aircraftStored(page, "D-EXXX");
  await drop(page, CESSNA);
  await aircraftStored(page, "D-EYYY");
  await page.goto(url + "#aircraft");
  await act(page, "back-up").waitFor();
}

/** The backup that the page saves, as a file to open. */
async function backedUp(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    tap(page, "back-up"),
  ]);
  return {
    name: download.suggestedFilename(),
    mimeType: "application/zip",
    buffer: await readFile(await download.path()),
  };
}

/** Picks a backup by the button for it. */
async function restore(page, file) {
  const chooser = page.waitForEvent("filechooser");
  await tap(page, "restore");
  await (await chooser).setFiles(file);
}

const told = (page, text) => page.getByText(text, { exact: true }).waitFor();

/** Either of the two: which a browser names first is not the same in all. */
const RESTORED = /^(Diamond DA40D|Cessna 172)$/;

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `a backup brings back what a browser forgot, on a ${device}`,
    options,
    async ({ page, url }) => {
      await page.addInitScript(() => {
        globalThis.asks = 0;
        globalThis.StorageManager.prototype.persist = async () =>
          ++globalThis.asks > 0;
      });
      const asks = () => page.evaluate(() => globalThis.asks);
      await withFigures(page, url);
      await settled(page);
      assert.deepEqual(await faults(page), []);
      assert.equal(await asks(), 0);
      const file = await backedUp(page);
      assert.match(file.name, /^SkyDemonConnect backup \d{4}-\d\d-\d\d\.zip$/);
      await act(page, "back-up").getByText("Backed up").waitFor();
      assert.equal(await asks(), 1);

      if (await act(page, "fold-stored").count()) {
        await tap(page, "fold-stored");
      }
      await tap(page, "forget-all");
      await tap(page, "forget-yes");
      await page.locator("[data-do=example]").waitFor();
      assert.equal(await kept(page, "prices"), null);
      await page.goto(url + "#aircraft");
      await headline(page).getByText("No aircraft yet").waitFor();
      assert.equal(await act(page, "back-up").count(), 0);
      await settled(page);
      assert.deepEqual(await faults(page), []);

      await restore(page, file);
      await page
        .getByText(/^Restored from .*: 2 aircraft and 2 figures of your own\.$/)
        .waitFor();
      await headline(page).getByText(RESTORED).waitFor();
      await aircraftStored(page, "D-EXXX");
      await aircraftStored(page, "D-EYYY");
      assert.deepEqual(await kept(page, "prices"), PRICES);
      assert.deepEqual(await kept(page, "minima"), MINIMA);
      assert.equal(await kept(page, "currency"), "CHF");

      await page.reload();
      await headline(page).getByText(RESTORED).waitFor();
      await settled(page);
      assert.deepEqual(await faults(page), []);
    },
  );
}

browserTest(
  "a backup that changes what is here asks first, and leaves the rest",
  PHONE,
  async ({ page, url }) => {
    await withFigures(page, url);
    const file = await backedUp(page);
    const mine = [{ ceilingFt: 1000, visibilityM: 5000 }];
    const rates = [
      {
        ...{ name: "Cessna 172", registration: "D-EYYY" },
        ...{ hourly: 180, withFuel: true },
      },
    ];
    await keep(page, { minima: mine, rates });
    await page.reload();

    const question = page.locator(".question");
    for (const [answer, minima] of [
      ["restore-no", mine],
      ["restore-yes", MINIMA],
    ]) {
      await restore(page, file);
      await question.waitFor();
      assert.match(
        await textOf(question.locator(".lead")),
        /^It is of \d+ \w+ \d{4}, and replaces what is different here: 1 figure of your own\.$/,
      );
      await settled(page);
      assert.deepEqual(await faults(page), []);
      await tap(page, answer);
      await question.waitFor({ state: "detached" });
      if (answer === "restore-yes") {
        await page.getByText(/^Restored from/).waitFor();
      }
      assert.deepEqual(await kept(page, "minima"), minima);
      assert.deepEqual(await kept(page, "rates"), rates);
    }
  },
);

browserTest(
  "a zip that is no backup says so, and a link's tab restores none",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const buffer = zipOf([await exampleFile(ROUTE)]);
    await open(page, { name: "routes.zip", buffer });
    await told(page, "No backup of this page is in routes.zip.");

    await follow(page, linkTo([await exampleFile(BACK)]));
    await headline(page).getByText("EDFE-EDKB", { exact: true }).waitFor();
    await drop(page, { name: "routes.zip", buffer });
    await told(page, "A backup can't be restored in the tab of a link.");
    await page.goto(url + "#aircraft");
    await headline(page).getByText(RESTORED).waitFor();
    assert.equal(await page.locator(".backup").count(), 0);
  },
);
