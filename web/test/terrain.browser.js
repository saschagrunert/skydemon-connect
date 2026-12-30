/**
 * The highest ground near the route, below the altitudes: it comes by itself
 * once the flight is drawn, as a file of the part of the world it is in, and
 * without a word where that doesn't come.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  drop,
  exampleFile,
  goOn,
  open,
  settled,
  stopAfter,
  tap,
  textOf,
} from "./pilot.js";

/** The folder of the files, and the one with the example's flights. */
const FILES = "**/terrain/*";
const CENTRAL_EUROPE = "N40E000.gz";

const ground = (page) => page.locator(".terrain");
const limits = (page) => textOf(page.locator(".limits"));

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
  "the highest ground comes by itself, and a low altitude is marked",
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
    assert.equal(await ground(page).count(), 0);
    const { y } = await page.locator(".draw").boundingBox();

    come();
    await ground(page).waitFor();
    assert.equal((await page.locator(".draw").boundingBox()).y, y);
    assert.match(
      await textOf(ground(page)),
      /^Highest ground within 5 NM: 2,\d00 ft, on the leg to \S.*\. 4,500 ft is [12],\d00 ft above it\. Less than 1,000 ft above it: 2,500 ft.*\. Masts, cables, the climb and the descent aren't looked at\.$/,
    );
    assert.equal(await ground(page).locator(".dot").count(), 0);
    // It is no check.
    assert.match(await limits(page), /Not checked: .*terrain, airspace\./);

    await page
      .locator(".draw")
      .getByRole("radio", { name: /2,500 ft/ })
      .click();
    await ground(page).locator(".dot.amber").waitFor();
    assert.match(
      await textOf(ground(page)),
      / 2,500 ft is (only \d00 ft above|\d00 ft below|no higher than) it\. /,
    );
    assert.deepEqual(asked, [CENTRAL_EUROPE]);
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
    assert.equal(await ground(page).count(), 0);

    await goOn(page);
    await page.locator(".src").getByText("SkyDemon route").waitFor();
    await ground(page).waitFor();
  },
);

browserTest(
  "the line of the ground fits on any screen",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await ground(page).waitFor();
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
    assert.equal(await ground(page).count(), 0);
    assert.equal(await page.locator(".told, .busy").count(), 0);
    assert.match(await limits(page), /Not checked: .*terrain, airspace\./);
    assert.deepEqual(asked, [CENTRAL_EUROPE]);
  },
);
