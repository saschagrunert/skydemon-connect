/**
 * What is known of the airfields of a flight and of those near its end: whether
 * they are open then, fuel, circuit and lights, as marks and in a sheet, and the
 * page of the AIP. The data here is made up.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import { withFacts } from "./fields.js";
import { PC, PHONE, act, open, settled, tap } from "./pilot.js";
import { addWind, windTest } from "./skies.js";

const THERE = "EDKB-EDFE.flightplan";

/** The facts, the hours and the page of the test's airfields. */
const KNOWN = {
  EDKB: "F136 L P R11\t- * 0600/1830;?\tC0FFEE",
  // Less than there is from its threshold on.
  EDFE: "F1 N26:900 R26 S W\t- * 0600/1200;?+\tC0FFE1",
  EDDF: "F3 R07C S\t- * 0600/2200\tC0FFE2",
};

const line = (text) => text.replaceAll(/\s+/g, " ").trim();

/** What is heard of the marks of each airfield. */
const marks = async (page, where = ".lane") =>
  (
    await page
      .locator(`${where} .marks`)
      .evaluateAll((all) =>
        all.map((one) =>
          [...one.querySelectorAll(".sr")]
            .map(({ textContent }) => textContent)
            .join(" "),
        ),
      )
  ).map(line);

const opens = async (page, link) => ({
  href: await link.getAttribute("href"),
  rel: await link.getAttribute("rel"),
  target: await link.getAttribute("target"),
});

const aip = (page) => ({
  href: `https://aip.dfs.de/BasicVFR/pages/${page}.html`,
  rel: "noopener noreferrer",
  target: "_blank",
});

browserTest(
  "marks tell of each airfield what there is, and lead to its page of the AIP",
  PC,
  async ({ page, url }) => {
    await withFacts(page, KNOWN);
    await page.goto(url);
    await open(page, THERE);
    await page.locator(".lane .marks").first().waitFor();

    const all = await marks(page);
    assert.match(all[0], /^EDKB: .*Jet A-1 right-hand circuit$/);
    assert.match(
      all[1],
      /^EDFE: .*no Jet A-1 right-hand circuit parachutes winch launches$/,
    );
    const links = page.locator(".lane .aip");
    assert.deepEqual(await opens(page, links.first()), aip("C0FFEE"));
    assert.deepEqual(await opens(page, links.last()), aip("C0FFE1"));

    // What is declared is all there is of a runway.
    const landing = page.locator(".lane").last();
    assert.match(line(await landing.innerText()), /900\sm declared/);
    await landing.locator(".strip .off").waitFor();
    await landing.getByRole("img", { name: /of 900 m/ }).waitFor();

    // The alternates nearby have theirs, too.
    assert.match((await marks(page, ".nearby")).join(), /^EDDF: .*Jet A-1/);
    const near = page.locator(".nearby .aip");
    assert.deepEqual(await opens(page, near), aip("C0FFE2"));
    await tap(page, "facts-EDDF");
    const sheet = page.locator(".panel.airfield");
    await sheet.getByText("07C").waitFor();
    await sheet.getByText("parachutes").waitFor();
  },
);

windTest(
  "an airfield tells whether it is open when the flight is there",
  { ...PHONE, begin: (_, page) => withFacts(page, KNOWN) },
  async ({ page }) => {
    await addWind(page);
    await page.reload();
    await page.locator(".lane .marks").first().waitFor();
    await settled(page);

    const [from, to] = await marks(page);
    assert.match(from, /^EDKB: Open to 18:30Z /);
    assert.match(to, /^EDFE: PPR from 12:00Z /);
    await page.locator(".lane .marks .amber").waitFor();

    await tap(page, "facts-to");
    const sheet = page.locator(".panel.airfield");
    await sheet
      .getByText(/^PPR from 12:00Z, you are there at 1\d:\d\dZ$/)
      .waitFor();
    assert.deepEqual((await sheet.locator("li").allTextContents()).map(line), [
      "Open 06:00 to 12:00Z",
      "PPR 00:00 to 06:00Z, 12:00 to 24:00Z",
    ]);
    assert.deepEqual((await sheet.locator("dd").allTextContents()).map(line), [
      "No Jet A-1: only Avgas",
      "26",
      "parachutes and winch launches",
    ]);
    const link = sheet.getByRole("link", { name: "Open the AIP" });
    assert.deepEqual(await opens(page, link), aip("C0FFE1"));

    for (const width of [320, 375, 430, 820]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(
        await faults(page, { cuts: true }),
        [],
        `sheet, ${width}`,
      );
    }
    await page.getByRole("button", { name: "Close" }).click();
    await act(page, "facts-to").and(page.locator(":focus")).waitFor();
    for (const width of [320, 375, 390, 430, 820, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(await faults(page, { cuts: true }), [], `at ${width}`);
    }
    // On paper the marks, but nothing to press.
    await page.emulateMedia({ media: "print" });
    assert.ok(await page.locator(".lane .marks").first().isVisible());
    assert.ok(!(await page.locator(".lane .aip").first().isVisible()));
  },
);

windTest(
  "an airfield whose lights nobody knows of is one to look at in the dark",
  {
    ...PHONE,
    now: Date.parse("2026-06-20T20:42:00Z"),
    begin: (_, page) => withFacts(page, KNOWN),
  },
  async ({ page }) => {
    await addWind(page);
    await page.locator(".lane .marks .amber").first().waitFor();
    assert.match(
      (await marks(page))[1],
      /^EDFE: dark then, no runway lights known /,
    );
    await tap(page, "facts-to");
    await page.getByText("None known, and it is dark then").waitFor();
  },
);
