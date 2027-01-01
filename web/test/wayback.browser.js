/**
 * The way back a tap adds: what it is, how it stays, is saved, handed over and
 * closed, and that nothing of the way there changes with it.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  answerOf,
  answers,
  changed,
  exampleFile,
  flightsKept,
  headline,
  importAs,
  lastFlights,
  open,
  row,
  savedBy,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { addWind, windTest } from "./skies.js";

const THERE = "EDKB-EDFE.flightplan";
const RHINE = "EDKB-EDFE Rhine.flightplan";
const STEPS = "internal/simbrief/testdata/ofp-steps.json";

const link = (page) => act(page, "way-back");
const says = (page, text) =>
  headline(page).getByText(text, { exact: true }).waitFor();
const source = (page) => textOf(page.locator(".src"));
const facts = (page) => textOf(page.locator(".facts"));
const notes = (page) => textOf(page.locator(".notes"));
/** The flights there are to go to. */
const flights = async (page) =>
  (await Promise.all((await page.locator(".leg").all()).map(textOf))).map(
    // What its mark says aloud is of the flight's state.
    (words) => words.replace(/ , to check$/, ""),
  );
const show = (page, title) =>
  page.locator(".leg").filter({ hasText: title }).click();

async function fly(page, url, ...files) {
  await page.goto(url);
  await open(page, ...files);
  await page.locator(".facts").waitFor();
}

async function add(page, title = "EDFE-EDKB") {
  await link(page).click();
  await says(page, title);
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `the way back is the next flight of the trip, on a ${device}`,
    options,
    async ({ page, url }) => {
      await fly(page, url, THERE);
      const there = await answers(page);
      const { height } = await link(page).boundingBox();
      assert.ok(height >= 44, `${height} px high`);
      // The second tap of two isn't one on what came.
      await page
        .getByRole("button", { name: "Add the way back" })
        .dblclick({ delay: 20 });
      await says(page, "EDFE-EDKB");
      assert.deepEqual(await flights(page), ["1 EDKB-EDFE", "2 EDFE-EDKB"]);
      assert.match(await source(page), /^Way back, added here/);
      assert.match(
        await facts(page),
        /^Takeoff 20 Jun, 15:15Z ?, landing 15:56Z 74 NM, VFR/,
      );
      assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
      assert.match(
        await notes(page),
        /Added at the altitudes of the way there: check that they suit this direction\./,
      );
      assert.equal(await link(page).count(), 0);

      await show(page, "EDKB-EDFE");
      await says(page, "EDKB-EDFE");
      assert.equal(await answers(page), there);
      assert.equal(await link(page).count(), 0);

      // Closed, it leaves nothing, and can be added again as at first.
      await show(page, "EDFE-EDKB");
      await row(page, "6,500").click();
      await page.locator('[data-do="close-flight"]:visible').first().click();
      await says(page, "EDKB-EDFE");
      assert.equal(await answers(page), there);
      await add(page);
      assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
      assert.equal(
        await page.evaluate(() => document.activeElement.textContent),
        "EDFE-EDKB",
      );

      // It stays without the way there, too.
      await show(page, "EDKB-EDFE");
      await page.locator('[data-do="close-flight"]:visible').first().click();
      await says(page, "EDFE-EDKB");
      assert.equal(await page.locator(".leg").count(), 0);
      assert.equal(await link(page).count(), 0);
    },
  );
}

browserTest(
  "the way back is of what is picked, and flown in the aircraft picked",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await row(page, "Aircraft").click();
    await row(page, "D-EYYY").click();
    await row(page, "Power").click();
    await row(page, "75 %").click();
    await row(page, "Altitude").click();
    await row(page, "6,500 ft").click();
    const there = await answers(page);
    await add(page);
    const seen = async () => ({
      craft: await textOf(page.locator(".craft").first()),
      altitude: await row(page, "6,500 ft").getAttribute("aria-checked"),
      power: await textOf(row(page, "Power")),
      answers: await answers(page),
    });
    const back = await seen();
    assert.match(back.craft, /D-EYYY/);
    assert.equal(back.altitude, "true");
    assert.match(back.power, /75 %/);

    await flightsKept(page, 1);
    await page.waitForTimeout(500);
    await page.reload();
    await says(page, "EDFE-EDKB");
    assert.deepEqual(await seen(), back);
    await show(page, "EDKB-EDFE");
    await says(page, "EDKB-EDFE");
    assert.equal(await answers(page), there);
  },
);

browserTest(
  "the way back is a new file for SkyDemon, and one of the pilot's from then on",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await add(page);
    assert.match(
      await textOf(act(page, "new-file")),
      /^Save for SkyDemon as a new file$/,
    );
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.equal(name, "EDFE-EDKB.flightplan");
    assert.match(text, /<PrimaryRoute [^>]*Start="N495818\.92 E0083749\.24"/);
    assert.doesNotMatch(text, /SkyDemonConnect/);
    // The pilot has none of it yet, so it says how to open it.
    await act(page, "new-file").locator(".ok").waitFor();
    await page.getByText("In SkyDemon, open it from Downloads").waitFor();

    await open(page, { name, mimeType: "", buffer: Buffer.from(text) });
    await page
      .locator(".src")
      .getByText(/^2 SkyDemon routes/)
      .waitFor();
    assert.deepEqual(await flights(page), ["1 EDKB-EDFE", "2 EDFE-EDKB"]);
    assert.doesNotMatch(await notes(page), /Added/);
    assert.equal(await link(page).count(), 0);
  },
);

browserTest(
  "there and back are one of the last flights, and open again as they were",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await add(page);
    const row = () =>
      lastFlights(page)
        .locator("button.flight")
        .filter({ hasText: "EDKB-EDFE" });
    await flightsKept(page, 1);
    await page.locator(".brand").click();
    await row().getByText("EDKB-EDFE-EDKB", { exact: true }).waitFor();
    await page.waitForTimeout(500);
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("about:blank");
    await page.goto(url);
    await row().click();
    await says(page, "EDFE-EDKB");
    assert.match(await source(page), /^Way back, added here/);
    assert.match(await notes(page), /Added at the altitudes/);

    // Closed, it has no row of its own there.
    await page.locator('[data-do="close-flight"]:visible').first().click();
    await says(page, "EDKB-EDFE");
    await page.locator(".brand").click();
    await row().getByText("EDKB-EDFE", { exact: true }).waitFor();
    assert.equal(await lastFlights(page).count(), 1);
    await page.waitForTimeout(500);
    await page.reload();
    await row().waitFor();
    assert.equal(await lastFlights(page).count(), 1);
  },
);

browserTest(
  "the way back of a SimBrief plan waits for its aircraft, and goes to SimBrief",
  { ...PHONE, answer: () => answerOf(STEPS) },
  async ({ page, url }) => {
    // The page has the codes of airfields from these alone: a file for
    // SkyDemon only has their positions.
    await page.route("**/airports.txt", async (request) => {
      const text = await (await request.fetch()).text();
      const [head, ...fields] = text.trimEnd().split("\n");
      const south = "A\tEDYY\tSouth\t48.50000\t11.80000\t1500";
      const north = "A\tEDXX\tNorth\t51.00000\t12.00000\t500";
      const body = [head, south, ...fields, north, ""].join("\n");
      await request.fulfill({ body });
    });
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await says(page, "EDXX-EDYY");
    assert.equal(await link(page).count(), 0);
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "craft-file");
    await (await chooser).setFiles(await exampleFile(DA40));
    await page.locator(".nums").waitFor();
    await add(page, "EDYY-EDXX");
    assert.deepEqual(await flights(page), [
      "1 EDXX-EDYY SimBrief",
      "2 EDYY-EDXX sim only",
    ]);
    assert.match(
      await notes(page),
      /Added FL10 higher than the way there, for the other direction, without its SID and STAR\./,
    );
    const to = await act(page, "to-simbrief").getAttribute("href");
    const { searchParams: sent } = new URL(to);
    assert.equal(sent.get("orig"), "EDYY");
    assert.equal(sent.get("dest"), "EDXX");
    assert.equal(sent.get("fl"), "9000");
    assert.equal(
      sent.get("route"),
      "UVWXY DCT PQRST/F080 DCT KLMNO DCT FGHIJ/F070 DCT ABCDE",
    );
  },
);

browserTest(
  "the example has its way back, and none is offered",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "example");
    await page.locator(".legs").waitFor();
    assert.equal(await link(page).count(), 0);
  },
);

windTest(
  "the way back gets the forecast the way there has, which stays",
  PC,
  async ({ page, sky }) => {
    await add(page);
    assert.equal(sky.asked.length, 0);
    await page.locator('[data-do="close-flight"]:visible').first().click();
    await says(page, "EDKB-EDFE");

    await addWind(page);
    const there = [await facts(page), await answers(page)];
    const { length } = sky.asked;
    // The way there would leave later by now, had it no forecast yet.
    await add(page);
    await page.locator('[data-wind="counted"]').waitFor();
    assert.ok(sky.asked.length <= length + 1, `asked ${sky.asked.length}`);
    await show(page, "EDKB-EDFE");
    await says(page, "EDKB-EDFE");
    assert.deepEqual([await facts(page), await answers(page)], there);
  },
);

browserTest(
  "with all there may be at the legs, nothing is over another",
  { ...PHONE, viewport: { width: 320, height: 640 } },
  async ({ page, url }) => {
    const other = await changed(THERE, (text) =>
      text.replaceAll(" E00", " E03"),
    );
    await fly(page, url, THERE, RHINE, { ...other, name: "Other.flightplan" });
    const over = page.locator(".over").filter({ has: link(page) });
    assert.equal(await over.locator("button").count(), 4);
    // The narrowest twice more, with text of twice the size: see ways.
    for (const width of [320, 375, 195]) {
      await page.setViewportSize({ width, height: 640 });
      await settled(page);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        `${width} px`,
      );
    }
    await page.emulateMedia({ media: "print" });
    assert.equal(await link(page).isVisible(), false);
    await page.emulateMedia({ media: "screen" });
    await add(page);
    await page.emulateMedia({ media: "print" });
    const note = page.locator(".notes").getByText("Added at the altitudes");
    assert.equal(await note.isVisible(), true);
  },
);
