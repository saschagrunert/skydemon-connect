/**
 * The towns of a pilot's route, whose names the page loads by themselves:
 * only for a route that has one, or an alternate without a name, once its
 * drawing stands, and without a word where they don't come.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import places from "../../cmd/web/jstest/places.js";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  changed,
  headline,
  open,
  settled,
  textOf,
  unfold,
} from "./pilot.js";

/** A route over two towns, one over a third, and one without any. */
const [OVER_TWO, OVER_ANOTHER, WITHOUT] = await Promise.all(
  [
    "Plauen - Zwickau.flightplan",
    "Meerane - Altenburg.flightplan",
    "Test Airfield - Test Field.flightplan",
  ].map(async (name) => ({
    name,
    mimeType: "",
    buffer: await readFile(
      new URL(
        "../../internal/flightplan/testdata/" + encodeURIComponent(name),
        import.meta.url,
      ),
    ),
  })),
);

/** Made-up names for the two, a few hundred metres off. */
const NAMED = {
  contentType: "application/gzip",
  body: places.placesFile([
    ["Mühlwiese an der Probe", 50.624, 12.301],
    ["Neuau", 50.728, 12.376],
  ]),
};

/**
 * Answers for places.bin.gz with what answers has, one after the other,
 * and says how often it was asked for.
 */
async function townsBy(page, ...answers) {
  const asked = { times: 0 };
  await page.route("**/places.bin.gz", async (route) => {
    await route.fulfill(await answers[asked.times++]);
  });
  return asked;
}

/** What the table calls each point, and what it says below that. */
const points = (page) =>
  page
    .locator(".legs tbody td:first-child")
    .evaluateAll((cells) =>
      cells.map((cell) =>
        [...cell.querySelectorAll("b, span")]
          .map((element) => element.textContent)
          .join(", "),
      ),
    );

/** Whether the drawing has a text. */
const isDrawn = (page, text) =>
  page
    .locator(".draw svg text")
    .getByText(text, { exact: true })
    .count()
    .then((count) => count > 0);

browserTest(
  "towns have their names once these come, and the drawing doesn't wait",
  PC,
  async ({ page, url }) => {
    let come;
    const asked = await townsBy(page, new Promise((done) => (come = done)));
    await page.goto(url);
    await open(page, WITHOUT);
    await headline(page).getByText("Test Airfield - Test Field").waitFor();
    await page.waitForTimeout(300);
    assert.equal(asked.times, 0, "asked for without a town");

    await open(page, OVER_TWO);
    await headline(page).getByText("Plauen - Zwickau").waitFor();
    await page.waitForFunction(() => document.querySelector(".draw svg text"));
    const before = await points(page);
    assert.deepEqual([before[1], before[3]], ["1, Town", "3, Town"]);

    // What the pilot does meanwhile stays.
    const leg = page.locator(".legs tbody tr").nth(2);
    await leg.scrollIntoViewIfNeeded();
    const { y } = await leg.boundingBox();
    come(NAMED);
    await page.locator(".legs").getByText("Mühlwiese an der Probe").waitFor();
    const after = await points(page);
    assert.deepEqual(after, [
      before[0],
      "Mühlwiese an der Probe, Town",
      before[2],
      "Neuau, Town",
      before[4],
    ]);
    assert.equal((await leg.boundingBox()).y, y);
    assert.equal(asked.times, 1);
  },
);

browserTest(
  "a town's name stands in the drawing as the others do",
  PHONE,
  async ({ page, url }) => {
    await townsBy(page, NAMED);
    await page.goto(url);
    await open(page, OVER_TWO);
    await page.locator(".legs").getByText("Neuau").waitFor();
    for (const width of [320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        String(width),
      );
    }
    // It doesn't fit in the row in full.
    assert.equal(await isDrawn(page, "Neuau"), true);
    assert.equal(await isDrawn(page, "Mühlwiese an der Probe"), false);
  },
);

browserTest(
  "an alternate without a name is near a town, as the points of the legs are",
  PHONE,
  async ({ page, url }) => {
    let come;
    await townsBy(page, new Promise((done) => (come = done)));
    await page.goto(url);
    const end = "</PrimaryRoute>";
    const to = '<Alternate To="N500000.00 E0075600.00" ToType="Aerodrome" />';
    await open(
      page,
      await changed("EDKB-EDFE.flightplan", (text) =>
        text.replace(end, to + end),
      ),
    );
    const fact = page.locator(".head .alternate");
    // Its position, while there is nothing else.
    await fact.getByText("N500000.00 E0075600.00").waitFor();
    await settled(page);
    const { y } = await page.locator(".draw").boundingBox();
    const near = ["Neuau an der Probe", 50.01, 7.94];
    come({ ...NAMED, body: places.placesFile([near]) });
    await fact.getByText("near Neuau an der Probe").waitFor();
    await settled(page);
    assert.equal((await page.locator(".draw").boundingBox()).y, y);
    await unfold(page, "fuel");
    assert.match(
      await textOf(page.locator(".rows .how")),
      /^Near Neuau an der Probe, 27 NM at /,
    );
    for (const width of [195, 288, 320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const wrong = await faults(page, { touch: true, cuts: true });
      assert.deepEqual(wrong, [], String(width));
    }
    assert.equal(
      await textOf(fact),
      "Alternate near Neuau an der Probe, 27 NM, 17 min, 6.1 L",
    );
  },
);

browserTest(
  "a browser that ungzips nothing by itself has the names too",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      delete globalThis.DecompressionStream;
    });
    await townsBy(page, NAMED);
    await page.goto(url);
    await open(page, OVER_TWO);
    await page.locator(".legs").getByText("Neuau").waitFor();
  },
);

browserTest(
  "towns whose names are gone tell of a new version of the page",
  { ...PC, wrong: /404/ },
  async ({ page, url }) => {
    await townsBy(page, { status: 404, body: "" });
    await page.goto(url);
    await open(page, OVER_TWO);
    await page.locator(".told").getByText("There is a new version").waitFor();
    await page.getByRole("button", { name: "Reload the page" }).waitFor();
    // It is seen: the page doesn't scroll for it, as it does for a pick.
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    assert.equal((await points(page))[1], "1, Town");
  },
);

browserTest(
  "towns stay numbers where no names come, and another file asks again",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    const asked = await townsBy(
      page,
      { status: 503, body: "" },
      { ...NAMED, body: "no gzip" },
      NAMED,
    );
    const failed = page.waitForResponse("**/places.bin.gz");
    await page.goto(url);
    await open(page, OVER_TWO);
    await (await failed).finished();
    await page.locator(".draw svg text").first().waitFor();
    assert.equal((await points(page))[1], "1, Town");
    assert.equal(await page.locator(".told, .busy").count(), 0);

    // Not once more for the same files.
    await page.locator(".hero").getByRole("radio").last().click();
    await page.waitForTimeout(300);
    assert.equal(asked.times, 1);

    await open(page, OVER_ANOTHER);
    await headline(page).getByText("Meerane - Altenburg").waitFor();
    await page.waitForTimeout(300);
    assert.equal(asked.times, 2);
    assert.equal(await page.locator(".told, .busy").count(), 0);

    await open(page, WITHOUT);
    await headline(page).getByText("Test Airfield - Test Field").waitFor();
    await page.locator(".leg").filter({ hasText: "Plauen - Zwickau" }).click();
    await page.locator(".legs").getByText("Neuau").waitFor();
    assert.equal(asked.times, 3);
  },
);
