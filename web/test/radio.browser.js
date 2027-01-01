/**
 * Whom to call, in the legs: the airfields' frequencies and the stations of the
 * FIS, which are openAIP's. Those here are made up.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import { PC, PHONE, open, settled } from "./pilot.js";
import { addWind, roomInLegs, until, windTest } from "./skies.js";

const THERE = "EDKB-EDFE.flightplan";

/** The frequencies of the test's airfields. */
const RADIO = {
  EDKB: "I129.475",
  EDFE: "A131.330 G118.605 G121.805 T119.055",
};

/** A sector of the FIS between two latitudes, as in airports.txt. */
const sector = (name, mhz, south, north) =>
  `S\t${name}\t${mhz}\t0\t10000\t${south} 6,${north} 6,${north} 10,${south} 10`;

/** Adds these to the airfields of the tests. */
const withRadio = (page) =>
  page.route("**/airports.txt", async (route) => {
    const answer = await route.fetch();
    const lines = (await answer.text()).trimEnd().split("\n");
    const own = lines.map((line) => {
      const fields = line.split("\t");
      const radio = RADIO[fields[1]];
      return radio
        ? [...fields, "", ""].slice(0, 8).concat(radio).join("\t")
        : line;
    });
    await route.fulfill({
      response: answer,
      body: [
        ...own,
        sector("Probe Information", "123.450", 50.3, 52),
        sector("Musterstadt-Süd Information", "124.525 126.350", 49, 50.3),
        "",
      ].join("\n"),
    });
  });

const words = async (rows) =>
  (await rows.allTextContents()).map((text) =>
    text.replaceAll(/\s+/g, " ").trim(),
  );

browserTest(
  "the legs say whom to call, where another one begins",
  PC,
  async ({ page, url }) => {
    await withRadio(page);
    await page.goto(url);
    await open(page, THERE);
    const calls = page.locator(".legs .radio");
    await calls.first().waitFor();
    await settled(page);

    assert.deepEqual(await words(calls), [
      "Information 129.475",
      "Probe Information 123.450",
      "Musterstadt-Süd Information 124.525 / 126.350 after 14 NM",
      "ATIS 131.330 Tower 119.055 Ground 118.605 / 121.805",
    ]);
    // Each between the points it is of: the airfield's own, then the FIS of the
    // first leg, that of the third, and the destination's behind it.
    const order = await page
      .locator(".legs tbody tr")
      .evaluateAll((rows) =>
        rows.map((row) => row.dataset.leg ?? "call").join(" "),
      );
    assert.equal(order, "0 call call 1 2 call 3 4 call");
    await page
      .locator(".log")
      .getByText("On VATSIM the stations online differ.")
      .waitFor();
    const credit = page.locator(".sources").getByText("openAIP");
    assert.equal(await credit.getAttribute("href"), "https://www.openaip.net");

    for (const width of [320, 390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const all = await faults(page, { cuts: true });
      assert.deepEqual(all, [], `at ${width} px`);
    }

    // On paper, too, with whose they are.
    await page.emulateMedia({ media: "print" });
    assert.ok(await calls.last().isVisible());
    assert.ok(await credit.isVisible());
  },
);

windTest(
  "the legs break no name and keep their figures apart on a small phone",
  { ...PHONE, begin: (_, page) => withRadio(page) },
  async ({ page }) => {
    await addWind(page);
    // The frequencies are in the airfields, which were there before.
    await page.reload();
    await until(page, "counted");
    await page.locator(".legs .radio").first().waitFor();
    await page.locator(".legs .least").first().waitFor();
    for (const width of [320, 360, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const { broken, near } = await page.evaluate(() => {
        /** The lines of a part of a text. */
        const linesOf = (node, from, to) => {
          const range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, to);
          return [...range.getClientRects()];
        };
        const names = [
          ...document.querySelectorAll(
            ".legs td:first-child > :is(b, span:not(.sr))",
          ),
        ].map(({ firstChild }) => firstChild);
        return {
          broken: names.flatMap((node) =>
            [...node.data.matchAll(/[^\s-]+/g)]
              .filter(
                ({ 0: word, index }) =>
                  new Set(
                    linesOf(node, index, index + word.length).map(
                      ({ top }) => top,
                    ),
                  ).size > 1,
              )
              .map(([word]) => word),
          ),
          // From each least altitude to what is beside it.
          near: [...document.querySelectorAll(".legs .least")].map((least) => {
            const wind = least
              .closest("tr")
              .querySelector(".blows > span:not(.sr)");
            // Without what is for a screen reader alone.
            const [from, to] = [least, wind].map((cell) =>
              [...cell.childNodes]
                .filter((node) => node.nodeName === "#text")
                .flatMap((node) => linesOf(node, 0, node.length)),
            );
            return (
              Math.min(...to.map(({ left }) => left)) -
              Math.max(...from.map(({ right }) => right))
            );
          }),
        };
      });
      assert.deepEqual(broken, [], `at ${width} px`);
      assert.equal(near.length, 4);
      assert.ok(Math.min(...near) >= 4, `${near} px at ${width} px`);
      const { px, what } = await roomInLegs(page);
      assert.ok(px >= 4, `${px} px in ${what} at ${width} px`);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        `at ${width} px`,
      );
    }
  },
);

browserTest(
  "without frequencies the legs say nothing of them",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE);
    await page.locator(".legs").waitFor();
    await settled(page);
    assert.equal(await page.locator(".legs .radio").count(), 0);
    assert.equal(await page.getByText("VATSIM the stations").count(), 0);
  },
);
