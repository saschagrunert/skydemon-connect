/**
 * Fuel, people and baggage entered here instead of in SkyDemon: what they make
 * of the flight follows as they are typed, and the file saved has them. How
 * they are counted, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  changed,
  load,
  open,
  savedBy,
  settled,
  tap,
  textOf,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";

const pane = (page) => page.locator(".pane");
const field = (page, name) => pane(page).getByLabel(name, { exact: true });
const tile = async (page, name) =>
  pane(page)
    .locator(".tile")
    .filter({ hasText: name })
    .getAttribute("aria-label");
const hint = (page) => pane(page).locator(".sums .fine:not(.unseen)");
const chip = (page, name) => pane(page).locator(".chip", { hasText: name });

/** What the loads change on the page. */
const figures = async (page) =>
  (await textOf(page.locator(".nums"))) + (await textOf(page.locator(".side")));

async function fly(page, url, ...files) {
  await page.goto(url);
  await open(page, ...files);
  await page.locator(".facts").waitFor();
}

for (const [where, how] of Object.entries({ PHONE, PC })) {
  browserTest(
    `too heavy, it says how much has to go as the loads are typed: ${where}`,
    how,
    async ({ page, url }) => {
      await fly(page, url, THERE);
      await tap(page, "load-weight");
      assert.match(
        await textOf(pane(page)),
        /^(Close )?Loading of D-EXXX Fuel \+30\.9 L Weight 1,050 kg Balance/,
      );
      assert.equal(await field(page, "Fuel in all tanks").inputValue(), "74");
      assert.equal(await hint(page).count(), 0);

      // The caret stays where it is as the rest follows.
      await field(page, "Row 1 Left").click();
      await field(page, "Row 1 Left").press("ControlOrMeta+a");
      await page.keyboard.type("120");
      assert.equal(await field(page, "Row 1 Left").inputValue(), "120");
      assert.match(
        await tile(page, "Weight"),
        /^Weight: 1,170\skg, 20\skg over the maximum$/,
      );
      assert.equal(
        await textOf(hint(page)),
        "Fits with 50.1 L of fuel, 7.0 L above the minimum.",
      );
      assert.deepEqual(await faults(page, { touch: where === "PHONE" }), []);

      await chip(page, "Up to max. weight").click();
      assert.equal(await field(page, "Fuel in all tanks").inputValue(), "50.1");
      assert.ok(
        await chip(page, "Up to max. weight").locator("input").isChecked(),
      );
      assert.match(await tile(page, "Weight"), /: 1,150\skg, 0\skg below/);
      assert.match(await tile(page, "Fuel"), /Enough, 7\.0\sL above/);
      assert.equal(await hint(page).count(), 0);

      // More people than the least fuel makes up for.
      await field(page, "Row 1 Right").fill("20");
      assert.equal(
        await textOf(hint(page)),
        "15 kg too much, even with the minimum fuel.",
      );
      await field(page, "Row 1 Right").fill("");
      await tap(page, "apply-loads");
      await pane(page).waitFor({ state: "hidden" });

      const weighs = page.locator('[data-part="weight"]');
      assert.match(await textOf(weighs), /Just at the maximum/);
      const { name, text } = await savedBy(page, () => tap(page, "new-file"));
      assert.equal(name, "EDKB-EDFE 50.1 L, 290 kg aboard.flightplan");
      assert.match(text, /Name="Row 1 Left" Weight="120\.00"/);
      assert.match(text, /Name="Main Fuel Tank" Weight="50\.10"/);
      assert.match(text, /PlannedFuel="50\.100000"/);

      // It is kept as all picks are, and there is a way back to the route's.
      await page.reload();
      await page.locator(".facts").waitFor();
      assert.match(await textOf(weighs), /Just at the maximum/);
      await tap(page, "load-fuel");
      assert.equal(await field(page, "Row 1 Left").inputValue(), "120");
      await tap(page, "drop-loads");
      assert.match(await textOf(weighs), /100\skg below the maximum/);
    },
  );
}

browserTest(
  "what can't be typed is said, and closing the sheet changes nothing",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    const before = await figures(page);
    await tap(page, "load-fuel");
    await field(page, "Fuel in all tanks").fill("200");
    await field(page, "Pilot").fill("a lot");
    await tap(page, "apply-loads");
    assert.match(
      await textOf(pane(page)),
      /0 to 154\.0 L, please\..*A weight in kg, please\./,
    );
    await field(page, "Fuel in all tanks").fill("20 quarts");
    await field(page, "Pilot").fill("180 stone");
    await tap(page, "apply-loads");
    assert.match(
      await textOf(pane(page)),
      /0 to 154\.0 L, please\..*A weight in kg, please\./,
    );
    // 75.7 L.
    await field(page, "Fuel in all tanks").fill("20 gal");
    await field(page, "Pilot").fill("176 lb");
    assert.match(await tile(page, "Fuel"), /32\.6\sL above/);
    await field(page, "Fuel in all tanks").fill("95,5 L");
    assert.match(await tile(page, "Fuel"), /52\.4\sL above/);
    await page.keyboard.press("Escape");
    await pane(page).waitFor({ state: "hidden" });
    assert.equal(await figures(page), before);

    // What was typed is there again, until it is undone.
    await tap(page, "load-fuel");
    assert.match(await textOf(pane(page)), /Not applied yet\. Undo/);
    assert.equal(await field(page, "Fuel in all tanks").inputValue(), "95,5 L");
    assert.equal(await field(page, "Pilot").inputValue(), "176 lb");
    await tap(page, "undo-typed");
    assert.equal(await field(page, "Pilot").inputValue(), "80");
    assert.equal(await act(page, "undo-typed").count(), 0);
    await chip(page, "Full tanks").click();
    await tap(page, "apply-loads");
    await settled(page);
    await act(page, "load-fuel").waitFor();
    assert.match(
      await textOf(page.locator('[data-part="fuel"]')),
      /Enough, 110\.9 L above the minimum/,
    );
    await tap(page, "undo");
    assert.equal(await figures(page), before);
  },
);

browserTest(
  "a route without fuel or people gets them here",
  PC,
  async ({ page, url }) => {
    const empty = await changed(THERE, (text) =>
      load("Main Fuel Tank", "0.00")(text),
    );
    await fly(page, url, empty);
    const fuel = page.locator('[data-part="fuel"]');
    assert.match(await textOf(fuel), /Enough with its usual fuel/);
    await tap(page, "load-fuel");
    await tap(page, "apply-loads");
    assert.match(await textOf(fuel), /Enough, 104\.9 L above/);
  },
);

browserTest(
  "the way back takes the people and the fuel along, and says what tilts it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await tap(page, "load-weight");
    await field(page, "Front Passenger").fill("0");
    await field(page, "Row 1 Left").fill("95");
    await field(page, "Row 1 Right").fill("90");
    await field(page, "Fuel in all tanks").fill("50");
    assert.match(await textOf(hint(page)), /^Balance \d+ mm too far aft$/);
    await field(page, "Front Passenger").fill("78");
    await field(page, "Row 1 Left").fill("60");
    await field(page, "Row 1 Right").fill("");
    assert.equal(await hint(page).count(), 0);
    await tap(page, "apply-loads");
    await tap(page, "way-back");
    await page.locator("#main h1", { hasText: "EDFE-EDKB" }).waitFor();
    await tap(page, "load-weight");
    assert.equal(await field(page, "Row 1 Left").inputValue(), "60");
    assert.equal(await field(page, "Fuel in all tanks").inputValue(), "50");
  },
);

browserTest(
  "fuel that nobody knows stays so until the pilot says what it is",
  PHONE,
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      load(
        "Main Fuel Tank",
        0,
      )(text)
        .replaceAll(/ DefaultValue="[^"]*" Capacity="[^"]*"/g, "")
        .replace(/ PlannedFuel="[^"]*"/, ""),
    );
    await fly(page, url, route);
    await tap(page, "load-fuel");
    await field(page, "Pilot").fill("90");
    assert.equal(await tile(page, "Fuel"), "Fuel: minimum 37.1");
    await tap(page, "apply-loads");
    const fuel = page.locator('[data-part="fuel"]');
    assert.match(await textOf(fuel), /Nobody knows what is in the tanks/);

    await tap(page, "load-fuel");
    await chip(page, "Minimum needed").click();
    await tap(page, "apply-loads");
    assert.match(await textOf(fuel), /Just enough, at the minimum/);
  },
);

browserTest(
  "on the smallest phone what a sheet is for stays in sight",
  { ...PHONE, viewport: { width: 320, height: 568 } },
  async ({ page, url }) => {
    await fly(page, url, THERE);
    for (const [opener, button] of [
      ["load-fuel", "apply-loads"],
      ["own", "keep-own"],
      ["rate", "keep-rate"],
    ]) {
      await tap(page, opener);
      const { y, height } = await act(page, button).boundingBox();
      assert.ok(y + height <= 568, `${button} ends at ${y + height}`);
      await page.keyboard.press("Escape");
      await pane(page).waitFor({ state: "hidden" });
    }
  },
);
