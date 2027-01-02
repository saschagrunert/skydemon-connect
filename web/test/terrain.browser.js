/**
 * The ground below the flight, as hills in the drawing: it comes by itself once
 * the flight is drawn, as a file of the part of the world it is in, and without
 * a word where that doesn't come.
 */
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  changed,
  drop,
  exampleFile,
  goOn,
  open,
  settled,
  stopAfter,
  tap,
  textOf,
  limitsOf,
} from "./pilot.js";

/** The folder of the files, and the one with the example's flights. */
const FILES = "**/terrain/*";
const CENTRAL_EUROPE = "N40E000.gz";

const hills = (page) => page.locator(".fd-hills path").first();
/** What of them is near to the altitude, and the words then. */
const steep = (page) => page.locator(".fd-hills .fd-steep").first();
const low = (page) =>
  page
    .locator(".draw .fd-say")
    .filter({ hasText: / the highest ground within 5 NM/ });
const limits = (page) => limitsOf(page);

/** The least altitudes of the legs, and those of them that are higher. */
const leasts = (page) => page.locator(".legs .least");
const tooLow = (page) => page.locator(".legs .least.low");

/** The names of the files asked for, each answered by answer, else as it is. */
async function filesBy(page, answer = (route) => route.continue()) {
  const asked = [];
  await page.route(FILES, async (route) => {
    asked.push(route.request().url().split("/").at(-1));
    await answer(route);
  });
  return asked;
}

browserTest(
  "the ground comes by itself, and what is near to the altitude is marked",
  PC,
  async ({ page, url }) => {
    let come;
    const held = new Promise((done) => (come = done));
    const asked = await filesBy(page, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await page.locator(".draw svg text").first().waitFor();
    await settled(page);
    assert.equal(await hills(page).count(), 0);
    assert.equal(await leasts(page).count(), 0);
    await page.locator('[data-leg="2"]').click();
    const drawing = await page.locator(".draw").boundingBox();

    come();
    await hills(page).waitFor();
    assert.deepEqual(await page.locator(".draw").boundingBox(), drawing);
    const peak = page.locator(".fd-words").getByText(/^▲ 2,\d00 ft$/);
    assert.equal(await peak.count(), 1);
    // The words are for who doesn't see it.
    assert.equal(await steep(page).count(), 0);
    assert.equal(await low(page).count(), 0);
    assert.match(
      await textOf(page.locator(".over-ground")),
      /^Highest ground within 5 NM: 2,\d00 ft\. [12],\d00 ft above the /,
    );
    // Each leg has its own, and the one that was tapped stays so.
    assert.equal(await leasts(page).count(), 4);
    assert.match(
      await textOf(leasts(page).nth(2)),
      /^1,000 ft above the highest near it is ≥ 3,\d00( ft)?$/,
    );
    assert.equal(await tooLow(page).count(), 0);
    assert.equal(await page.locator('[data-leg="2"].on').count(), 1);
    // It is no check.
    assert.match(await limits(page), /Not checked: .*obstacles, airspace\./);

    await page
      .locator(".draw")
      .getByRole("radio", { name: /2,500 ft/ })
      .click();
    // The drawing says it, and only it.
    assert.match(
      (await low(page).textContent()).replace(/\s/g, " "),
      /^(⊗ \d00 ft below|⊗ As low as|▲ Only \d00 ft above) the highest ground within 5 NM$/,
    );
    assert.equal(await page.locator(".terrain").count(), 0);
    await steep(page).waitFor();
    assert.ok((await tooLow(page).count()) > 0);
    assert.deepEqual(asked, [CENTRAL_EUROPE]);
  },
);

browserTest(
  "a flight below the ground is told first of the notes on a phone",
  PHONE,
  async ({ page, url }) => {
    let come;
    const held = new Promise((done) => (come = done));
    await filesBy(page, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(url);
    // With a note of its own.
    await open(
      page,
      await changed("EDKB-EDFE.flightplan", (text) =>
        text.replace(/ServiceCeiling="\d+"/, ""),
      ),
    );
    await page.locator(".draw svg text").first().waitFor();
    const pick = (name) =>
      page.locator(".draw").getByRole("radio", { name }).click();
    await pick(/2,500 ft/);
    await settled(page);
    const notes = page.locator(".notes p");
    assert.match(await textOf(notes), /^This aircraft has no ceiling/);
    const note = page.locator(".notes p", { hasText: "the highest ground" });
    assert.equal(await note.count(), 0);
    // As soon as the ground is there.
    come();
    await note.waitFor();
    assert.equal(await textOf(note), "Below the highest ground 1 more");
    assert.equal(await note.locator(".dot.red").count(), 1);
    // In its place, as no pick may move the page.
    assert.equal(await notes.count(), 1);
    await tap(page, "more-notes");
    assert.equal(await notes.count(), 2);
    await pick(/4,500 ft/);
    await note.waitFor({ state: "detached" });
    assert.equal(await notes.count(), 1);
  },
);

/** Where wind turbines stand near the example's second leg, and how high. */
const TURBINES = { lat: 50.6, lon: 7.58, units: 38 };

/** A file of the ground with them in it, as genobstacles puts them there. */
function withTurbines(file) {
  const cell =
    Math.round((TURBINES.lat - 40) * 100) * 2000 +
    Math.round(TURBINES.lon * 100);
  const bytes = [];
  let rest = cell + 1;
  for (; rest > 127; rest >>= 7) {
    bytes.push((rest & 127) | 128);
  }
  const added = Buffer.from([...bytes, rest, TURBINES.units]);
  return gzipSync(Buffer.concat([gunzipSync(file), added]));
}

browserTest(
  "obstacles count like the ground, and are drawn and told as such",
  PC,
  async ({ page, url }) => {
    await page.route(FILES, async (route) => {
      const response = await route.fetch();
      const body = withTurbines(await response.body());
      await route.fulfill({ body, contentType: "application/gzip" });
    });
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await hills(page).waitFor();
    assert.equal(await page.locator(".fd-hills .fd-masts").count(), 1);
    const peak = page.locator(".fd-words").getByText("Λ 3,800 ft");
    assert.equal(await peak.count(), 1);
    assert.match(
      (await page.locator(".draw .fd-say").textContent()).replace(/\s/g, " "),
      /^▲ Only \d00 ft above the highest obstacle within 5 NM$/,
    );
    assert.match(
      await textOf(page.locator(".over-ground")),
      /^Highest obstacle within 5 NM: 3,800 ft\.( |$)/,
    );
    const all = await leasts(page).allTextContents();
    assert.match(all.join(" "), /≥\s4,800/);
    assert.ok((await tooLow(page).count()) > 0);
  },
);

browserTest(
  "ground that comes while other files are being opened is for those",
  PC,
  async ({ page, url }) => {
    let come;
    const held = new Promise((done) => (come = done));
    await filesBy(page, async (route) => {
      await held;
      await route.continue();
    });
    const asked = page.waitForRequest(FILES);
    await page.goto(url);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    await asked;
    // The example is closed by then, but still shown.
    await stopAfter(page, 0);
    await drop(page, "EDFE-EDKB.flightplan");
    await page.waitForFunction(() => "goOn" in globalThis);
    const loaded = page.waitForResponse(FILES);
    come();
    await (await loaded).finished();
    await page.waitForTimeout(300);
    assert.equal(await hills(page).count(), 0);

    await goOn(page);
    await page.locator(".src").getByText("SkyDemon route").waitFor();
    await hills(page).waitFor();
  },
);

browserTest(
  "ground that is gone tells of a new version of the page",
  { ...PC, wrong: /404/ },
  async ({ page, url }) => {
    const asked = await filesBy(page, (route) =>
      route.fulfill({ status: 404, body: "" }),
    );
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await page.locator(".told").getByText("There is a new version").waitFor();
    await page.getByRole("button", { name: "Reload the page" }).waitFor();
    assert.equal(asked.length, 1);
    assert.equal(await hills(page).count(), 0);
  },
);

browserTest(
  "the words of a low flight fit on any screen",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await hills(page).waitFor();
    await page
      .locator(".draw")
      .getByRole("radio", { name: /2,500 ft/ })
      .click();
    await low(page).waitFor();
    for (const width of [195, 320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        String(width),
      );
    }
  },
);

browserTest(
  "ground that doesn't come is left out, and isn't asked for with each pick",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    const asked = await filesBy(page, (route) =>
      route.fulfill({ status: 503, body: "" }),
    );
    const failed = page.waitForResponse(FILES);
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await (await failed).finished();
    await page
      .locator(".draw")
      .getByRole("radio", { name: /2,500 ft/ })
      .click();
    await page.waitForTimeout(300);
    assert.equal(await hills(page).count(), 0);
    assert.equal(await page.locator(".told, .busy").count(), 0);
    assert.match(await limits(page), /Not checked: .*terrain, airspace\./);
    assert.deepEqual(asked, [CENTRAL_EUROPE]);
    // Once there is a connection again it is.
    await page.unroute(FILES);
    await page.evaluate(() =>
      globalThis.dispatchEvent(new globalThis.Event("online")),
    );
    await hills(page).waitFor();
  },
);
