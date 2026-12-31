/**
 * What an aircraft does at an altitude and a power, on the aircraft page:
 * alone, beside SimBrief's plan and beside another aircraft.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  answer,
  says,
  withDA40,
  withPlan,
  row,
  cell,
  said,
  compareWith,
} from "./crafts.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  changed,
  goTo,
  open,
  settled,
  tap,
  forgetAll,
} from "./pilot.js";

/** The name of each power, with its figures. */
const powers = (page) =>
  page.locator(".pw tbody tr").evaluateAll((all) =>
    all.map((one) =>
      [...one.querySelectorAll("th > span, b, small, td .sr")]
        // As it is seen: what keeps its room isn't.
        .map(({ innerText }) => innerText.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" "),
    ),
  );

/**
 * The figures of the powers that stand too near to the one before them, or go
 * beyond the page's own margin.
 */
const near = (page) =>
  page.locator(".pw tbody tr").evaluateAll((rows) => {
    const end = document.querySelector(".ph").getBoundingClientRect().right;
    return rows.flatMap((row) => {
      const all = [...row.querySelectorAll("b, small")]
        .filter((one) => one.closest("td") && one.checkVisibility())
        .map((one) => {
          const range = document.createRange();
          range.selectNodeContents(one);
          return { ...range.getBoundingClientRect().toJSON(), one };
        });
      return all
        .filter(
          (a) =>
            a.right > end + 0.5 ||
            all.some(
              (b) =>
                b.left > a.left &&
                Math.abs(b.top - a.top) < 4 &&
                b.left - a.right < 6,
            ),
        )
        .map(({ one }) => one.textContent);
    });
  });

/** The altitude the performance is at. */
const altitude = (page) => page.getByRole("group", { name: "Altitude" });

/** Has it at an altitude of the list, in ft. */
const pickAltitude = (page, ft) =>
  act(page, "level").selectOption(ft.toString());

/** All altitudes of the list, in ft. */
const altitudesOf = (page) =>
  act(page, "level")
    .locator("option")
    .evaluateAll((all) => all.map(({ value }) => Number(value)));
browserTest(
  "each power is there with what it gives at the altitude",
  PHONE,
  async ({ page, url }) => {
    await withDA40(page, url);
    // Without a flight nothing is planned.
    await altitude(page).locator("output").getByText("4,500 ft").waitFor();
    assert.equal(await page.locator(".perf").getByText("planned").count(), 0);
    await tap(page, "level-less");
    await tap(page, "level-less");
    await altitude(page).locator("output").getByText("2,500 ft").waitFor();
    assert.equal((await powers(page)).length, 3);
    assert.match(
      (await powers(page))[1],
      /^65 % \d+ kt 16\.7 L\/h [\d.]+ NM\/L/,
    );

    // Of the example's flight it is the planned altitude and power.
    await tap(page, "flights");
    await open(page, "EDKB-EDFE.flightplan");
    await page.locator(".plan .facts").waitFor();
    await goTo(page, "aircraft");
    await altitude(page).locator("output").getByText("4,500 ft").waitFor();
    await altitude(page).locator("output").getByText("planned").waitFor();
    assert.deepEqual(await powers(page), [
      "55 % 110 kt 13.8 L/h 7.9 NM/L 55 min 12.6 L 9 h 59 min 1,089 NM",
      "65 % planned 115 kt 16.7 L/h 6.9 NM/L 52 min 14.6 L 8 h 17 min 944 NM",
      "75 % 123 kt 19.7 L/h 6.2 NM/L 49 min 16.0 L 7 h 04 min 862 NM",
    ]);
    assert.match(
      await said(cell(page, "Climb from sea level to 4,500 ft")),
      /9 min, 4\.4 L, 12 NM/,
    );
  },
);

browserTest(
  "the altitude is stepped and picked, up to the ceiling",
  PC,
  async ({ page, url }) => {
    await withDA40(page, url);
    const more = act(page, "level-more");
    const output = altitude(page).locator("output");
    await more.focus();
    const seen = [await said(output)];
    while ((await more.getAttribute("aria-disabled")) !== "true") {
      await page.keyboard.press("Enter");
      seen.push(await said(output));
      assert.ok(seen.length < 20, seen.join());
    }
    assert.equal(new Set(seen).size, seen.length);
    // Not disabled at the end: the focus would be lost there.
    const focused = () =>
      page.evaluate(() => document.activeElement.dataset.do);
    assert.equal(await focused(), "level-more");
    await page.keyboard.press("Enter");
    assert.equal(await said(output), seen.at(-1));
    await page.keyboard.press("Shift+Tab");
    // Between the two is the list, which has the full 1,000 ft as well: the
    // fastest there is can be looked at.
    assert.equal(await focused(), "level");
    await cell(page, "Fastest").getByText("75 % at 16,000 ft").waitFor();
    await pickAltitude(page, 16000);
    assert.equal(await said(output), "16,000 ft");
    assert.match((await powers(page))[2], /^75 % 133 kt /);
    assert.equal(await focused(), "level");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focused(), "level-less");
    await page.keyboard.press("Enter");
    assert.equal(await said(output), "15,000 ft");
    // The same element is told anew, which is what a screen reader reads.
    assert.equal(await altitude(page).locator("output").count(), 1);
  },
);

browserTest(
  "the performance starts at what Plan has, by its own words",
  { ...PC, answer },
  async ({ page, url }) => {
    const output = altitude(page).locator("output");
    const toPlan = async (pick) => {
      await goTo(page, "plan");
      await pick();
      await goTo(page, "aircraft");
    };
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await open(page, DA40, CESSNA, "EDKB-EDFE.flightplan");
    await page.locator(".plan .facts").waitFor();
    await toPlan(async () => {
      await page.getByRole("radio", { name: /^6,500 ft/ }).click();
      await page.getByText("Back to the plan").waitFor();
    });
    await page.locator(".chip").getByText("D-EXXX").click();
    assert.equal(await said(output), "6,500 ft as on Plan");
    assert.match((await powers(page))[1], /^65 % planned /);
    await toPlan(() => tap(page, "undo"));
    assert.equal(await said(output), "4,500 ft planned");

    // One stepped to stays, until the flight is picked otherwise.
    await page.locator(".chip").getByText("D-EYYY").click();
    assert.equal(await said(output), "4,500 ft");
    await tap(page, "level-more");
    await toPlan(async () => {});
    assert.equal(await said(output), "5,500 ft");
    await toPlan(async () => {
      await page.locator('.fd-ask [data-question="aircraft"]').click();
      await page.getByRole("radio", { name: /D-EYYY/ }).click();
    });
    assert.equal(await said(output), "4,500 ft planned");

    // SimBrief's plan has its own.
    await page.locator(".chip").getByText("D-EXXX").click();
    await withPlan(page);
    assert.equal(await said(output), "4,500 ft SimBrief's");
    assert.match((await powers(page))[1], /^65 % like SimBrief's /);
  },
);

browserTest(
  "the altitude and the comparison stay through a reload and a new version",
  PC,
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await open(page, "EDKB-EDFE.flightplan", CESSNA, DA40);
    await page.locator(".plan .facts").waitFor();
    // Picked, so that the flight, too, is in another version of it.
    await page.locator('.fd-ask [data-question="aircraft"]').click();
    await page.getByRole("radio", { name: /D-EYYY/ }).click();
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EYYY").click();
    await compareWith(page, "D-EXXX");
    await pickAltitude(page, 7500);
    const output = altitude(page).locator("output");
    const stands = async () => {
      await output.getByText("7,500 ft").waitFor();
      const beside = act(page, "beside").locator("option:checked");
      assert.match(await beside.textContent(), /^D-EXXX/);
      const shown = page.locator(".chip:has(:checked)");
      assert.match(await shown.textContent(), /^D-EYYY/);
    };
    await stands();
    await page.reload();
    await stands();

    for (const [name, change] of [
      [CESSNA, (text) => text.replace(/EmptyWeight="779/, 'EmptyWeight="789')],
      [DA40, (text) => text.replace(/EmptyWeight="824/, 'EmptyWeight="834')],
    ]) {
      await open(page, await changed(name, change));
      await page.locator(".told").getByText("is the new one now").waitFor();
      await page.locator(".chip").getByText("D-EYYY").click();
      await stands();
    }
  },
);

browserTest(
  "a version of an aircraft that goes leaves the comparison of the other",
  PC,
  async ({ page, url }) => {
    const heavier = (text) =>
      text.replace(/EmptyWeight="824/, 'EmptyWeight="834');
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await open(page, "EDKB-EDFE.flightplan", CESSNA);
    await page.locator(".plan .facts").waitFor();
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EXXX").click();
    await open(page, await changed(DA40, heavier));
    await page.locator(".chip").nth(2).waitFor();
    await compareWith(page, "D-EYYY");
    await pickAltitude(page, 7500);

    // The route put right has that version, too: the other one goes.
    await open(page, await changed("EDKB-EDFE.flightplan", heavier));
    await page.locator(".told").getByText("is the new one now").waitFor();
    await goTo(page, "aircraft");
    assert.equal(await page.locator(".chip:not(.add)").count(), 2);
    await page.locator(".chip").getByText("D-EXXX").click();
    await altitude(page).locator("output").getByText("7,500 ft").waitFor();
    const beside = act(page, "beside").locator("option:checked");
    assert.match(await beside.textContent(), /^D-EYYY/);
  },
);

browserTest(
  "an altitude changes nothing of what SimBrief's plan differs by",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await withPlan(page);
    await says(page, "5 values differ");
    const comparison = page.locator(".cmp");
    const before = await said(comparison);
    await tap(page, "level-more");
    assert.equal(await said(comparison), before);
    await compareWith(page, "nothing");
    await says(page, "Diamond DA40D");
    assert.equal(await comparison.count(), 0);
    await cell(page, "Registration").getByText("D-EXXX").waitFor();
    await compareWith(page, "SimBrief");
    await says(page, "5 values differ");
  },
);

browserTest(
  "two aircraft stand beside each other, at one altitude",
  PC,
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await open(page, DA40, CESSNA, "EDKB-EDFE.flightplan");
    // Opened, a route has the page Plan shown.
    await page.locator(".plan .facts").waitFor();
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EXXX").click();
    await compareWith(page, "D-EYYY");
    await says(page, "Diamond DA40D");
    assert.deepEqual(await page.locator(".duo h3").allInnerTexts(), [
      "D-EXXX",
      "D-EYYY",
    ]);
    // The blocks are as long as the times, however wide the columns are.
    const [one, two] = await page
      .locator(".duo .r")
      .filter({ hasText: "100 NM take" })
      .locator(".cv .ln:not(.less) > span:first-child")
      .evaluateAll((all) =>
        all.map(({ textContent }) => parseInt(textContent)),
      );
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const [first, second] = await page
        .locator(".duo .blk")
        .evaluateAll((all) =>
          all.map((block) => block.getBoundingClientRect().width),
        );
      const off = first / second - one / two;
      assert.ok(Math.abs(off) < 0.02, `${off.toFixed(3)} at ${width} px`);
    }
    const power = page.getByRole("group", { name: "Power" });
    const altitudes = altitude(page).locator("output");
    assert.equal(await said(altitudes), "4,500 ft planned");
    // Each value says whose it is, and by how much the second differs.
    const airspeed = [
      "True airspeed",
      "D-EXXX: 115 kt 65 %",
      "D-EYYY: 110 kt 65 % −5 kt",
    ].join(" ");
    const snapshot = await row(page, "True airspeed").ariaSnapshot();
    assert.equal(
      snapshot
        .replace(/^- text: |"/g, "")
        .replace(/\s+/g, " ")
        .trim(),
      airspeed,
    );
    await act(page, "power-more").focus();
    const first = await said(power.locator("output"));
    await tap(page, "power-less");
    assert.notEqual(await said(power.locator("output")), first);

    // Above the ceiling of one of them the page has the way back.
    while (!(await act(page, "reachable").isVisible())) {
      await tap(page, "level-more");
    }
    assert.match(
      await said(row(page, "True airspeed")),
      /D-EYYY: *climbs to 14,000 ft/,
    );
    assert.match(await said(row(page, "Burn")), /above its ceiling/);
    await tap(page, "reachable");
    assert.equal(await said(altitudes), "13,500 ft");
    assert.doesNotMatch(await said(row(page, "Burn")), /above its ceiling/);

    // With more of them, the list to pick from stays beside their chips.
    const third = (text) =>
      text
        .replace(/Registration="[^"]*"/, 'Registration="D-EZZZ"')
        .replace(
          / Name="[^"]*" Registration/,
          ' Name="Diamond DA40 NG" Registration',
        );
    await open(page, await changed(DA40, third));
    await page.locator(".chip").getByText("D-EZZZ").waitFor();
    await page.locator(".chip").getByText("D-EXXX").click();
    await page.setViewportSize({ width: 1024, height: 900 });
    await settled(page);
    const [list, ...chips] = await page
      .locator(".pick, .chip:not(.add)")
      .evaluateAll((all) =>
        all
          .map((one) => one.getBoundingClientRect())
          .sort((a, b) => a.left - b.left)
          .map(({ left, right }) => ({ left, right })),
      );
    assert.equal(chips.length, 3);
    assert.ok(chips.every(({ left }) => left > list.right));
    await compareWith(page, "D-EYYY");

    await tap(page, "fly-both");
    await page.locator('.fd-ask [data-question="aircraft"]').waitFor();
    assert.equal(new URL(page.url()).hash, "#plan");
  },
);

/** Has the profiles take the place of the aircraft's own. */
const cruising = (profiles) => (text) =>
  text.replace(/(<CruiseProfiles>)[^]*(?=<\/CruiseProfiles>)/, "$1" + profiles);

/** A cruise profile, up to an altitude, or the same at each without one. */
const profile = (name, kt, burn, top) =>
  `<CruiseProfile Name="${name}" AirspeedType="True" Airspeed="${kt}" ` +
  `IndicatedAirspeed="${kt}" FuelBurn="${burn}">` +
  [1000, top]
    .filter(() => top)
    .map(
      (level) =>
        `<Entry Level="${level}" Airspeed="${kt}" FuelBurn="${burn}"/>`,
    )
    .join("") +
  "</CruiseProfile>";

/** Several changes of a file, one after the other. */
const all =
  (...changes) =>
  (text) =>
    changes.reduce((before, change) => change(before), text);

const without = {
  ceiling: (text) => text.replace(/ServiceCeiling="\d+"/, ""),
  descent: (text) => text.replace(/<DescentProfile[^>]*>/, ""),
  taxi: (text) => text.replace(/TaxiFuel="[^"]*"/, ""),
  tanks: (text) => text.replace(/ Capacity="[^"]*"/g, ""),
};

const LONG_NAMES = cruising(
  [
    ["Economy 55 % (2100/23)", 135, 44],
    ["Normal 75 % (2400/26)", 160, 53],
    ["High speed 85 % (2500/29)", 172, 62],
    ["Maximum continuous", 178, 70],
  ]
    .map(([name, kt, burn]) => profile(name, kt, burn, 16000))
    .join(""),
);

/** Another airspeed or burn at one of the example's altitudes. */
const valueAt = (level, name, value) => (text) => {
  const entry = new RegExp(
    `(Name="75 %"[^]*?Level="${level}"[^>]*? ${name}=")[^"]*`,
  );
  assert.match(text, entry);
  return text.replace(entry, `$1${value}`);
};

/** A power up to an altitude alone, and one from another one on. */
const PARTS = cruising(
  profile("Economy 55 % (2100/23)", 105, 13, 8000) +
    `<CruiseProfile Name="High speed 85 % (2500/29)" AirspeedType="True" ` +
    `Airspeed="150" IndicatedAirspeed="150" FuelBurn="25">` +
    `<Entry Level="9000" Airspeed="150" FuelBurn="25"/>` +
    `<Entry Level="16000" Airspeed="160" FuelBurn="25"/></CruiseProfile>`,
);

/** Where an element's edges are, to a tenth of a px. */
const edges = (locator) =>
  locator.evaluateAll((elements) =>
    elements.map((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return [left, right, top, bottom]
        .map((edge) => edge.toFixed(1))
        .join(" ");
    }),
  );

browserTest(
  "no step moves what a pilot looks at",
  PC,
  async ({ page, url }) => {
    /** Has all altitudes and powers: where the parts are at each. */
    const stays = async (parts, of) => {
      const before = await edges(parts);
      assert.ok(before.length > 0);
      const same = async (at) =>
        assert.deepEqual(await edges(parts), before, `${of}, ${at}`);
      const levels = await altitudesOf(page);
      for (const ft of levels.filter((one) => one % 2500 === 0)) {
        await pickAltitude(page, ft);
        await same(`${ft} ft`);
      }
      for (const ft of [levels[0], levels.at(-1)]) {
        await pickAltitude(page, ft);
        await same(`${ft} ft`);
        for (const name of ["power-less", "power-more"]) {
          const button = act(page, name);
          while (
            (await button.isVisible()) &&
            (await button.getAttribute("aria-disabled")) !== "true"
          ) {
            await button.click();
            await same(`${ft} ft, ${name}`);
          }
        }
      }
    };
    const files = {
      "long names": [await changed(DA40, LONG_NAMES), CESSNA],
      "from and up to an altitude": [
        await changed(DA40, PARTS),
        await changed(CESSNA, all(without.descent, without.tanks)),
      ],
    };
    for (const [name, both] of Object.entries(files)) {
      await page.goto(url + "#aircraft");
      await says(page, "No aircraft yet");
      await open(page, ...both);
      await page.locator(".chip").first().waitFor();
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        await page.locator(".chip").getByText("D-EXXX").click();
        await compareWith(page, "D-EYYY");
        const of = `${name}, ${width} px`;
        await stays(page.locator(".step button, .duo .r, .duo .fine"), of);
        // One alone, also the columns of its powers.
        await compareWith(page, "nothing");
        await stays(
          page.locator(".step button, .pw tr, .pw thead th, .perf .cells > *"),
          of,
        );
      }
      await forgetAll(page);
      await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    }
  },
);

browserTest(
  "what one of two aircraft has no value for is said of that one",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    const poor = all(
      without.ceiling,
      without.descent,
      without.taxi,
      cruising(profile("55 %", 90, 20) + profile("75 %", 100, 25, 8000)),
    );
    await open(page, DA40, await changed(CESSNA, poor));
    await page.locator(".chip").getByText("D-EXXX").click();
    await compareWith(page, "D-EYYY");
    const part = page.locator(".duo");
    const has = async (text) =>
      assert.ok((await said(part)).includes(text), text);
    await has(
      "D-EYYY has no ceiling in SkyDemon, so its climb rate at sea level is",
    );
    await has(
      "D-EXXX's with the climb from sea level and the descent to it, after taxiing.",
    );
    await has(
      "D-EYYY's with the climb from sea level, without descent and taxi fuel",
    );
    // At its place in the order from the slowest on, 65 % goes with 55 %.
    await has("SkyDemon has no altitudes for D-EYYY's 55 %: the same at each.");
    await tap(page, "power-more");
    const airspeed = row(page, "True airspeed");
    assert.doesNotMatch(await said(airspeed), /values/);
    for (let i = 0; i < 4; i++) {
      await tap(page, "level-more");
    }
    assert.match(await said(airspeed), /75 % *values up to 8,000 ft/);
    await has("Beyond the altitudes SkyDemon has for a power, the nearest");
  },
);

const TURBO = [45, 50, 55, 60, 65, 70, 75, 80, 85]
  .map(
    (percent, i) =>
      `<CruiseProfile Name="${percent} % (${22 + i}/2400)" ` +
      `AirspeedType="True" Airspeed="${140 + 5 * i}" ` +
      `IndicatedAirspeed="${140 + 5 * i}" FuelBurn="${40 + 4 * i}"/>`,
  )
  .join("");

/** What stands in SkyDemon more or less than in the example's. */
const FILES = {
  "nine powers, with long names": cruising(TURBO),
  "no climb and no descent": (text) =>
    text.replace(/<(Climb|Descent)Profile[^>]*>/g, ""),
  "no cruise": cruising(""),
  "no altitudes": cruising(profile("55 %", 90, 14) + profile("75 %", 104, 19)),
  "a power up to 8,000 ft": cruising(
    profile("55 %", 105, 13, 16000) + profile("75 %", 123, 19.7, 8000),
  ),
  "powers from and up to an altitude": PARTS,
  "no burn at 8,000 ft": valueAt(8000, "FuelBurn", 0),
  "another burn at the ceiling": (text) =>
    text.replace(/FuelBurnSC="[^"]*"/, 'FuelBurnSC="19"'),
  "no ceiling and no taxi fuel": all(without.ceiling, without.taxi),
  "no climb rate at the ceiling": (text) =>
    text.replace(/FpmSC="[^"]*"/, 'FpmSC="0"'),
  "small tanks": (text) => text.replace(/ Capacity="[^"]*"/g, ' Capacity="17"'),
  "imperial gallons, and contingency to a tenth": (text) =>
    text
      .replace('VolumeType="Litres"', 'VolumeType="ImperialGallons"')
      .replace(/FuelContingency="[^"]*"/, 'FuelContingency="0.075"'),
  "a flight above the ceiling": (text) =>
    text.replace('Level="4500"', 'Level="17500"'),
  "too heavy with full tanks": (text) =>
    text.replace(/MaximumWeight="\d+/, 'MaximumWeight="938'),
};

browserTest(
  "what SkyDemon doesn't have is said, and what is too much folded",
  PHONE,
  async ({ page, url }) => {
    const show = async (name, file = DA40) => {
      await page.goto(url);
      await open(page, await changed(file, FILES[name]));
      if (file !== DA40) {
        await page.locator(".plan .facts").waitFor();
        await goTo(page, "aircraft");
      }
      await page.locator(".perf").waitFor();
      for (const width of [195, 320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const how = { touch: true };
        assert.deepEqual(await faults(page, how), [], `${name}, ${width} px`);
        assert.deepEqual(await near(page), [], `${name}, ${width} px`);
        const lines = await altitude(page)
          .locator("output")
          .evaluateAll((all) =>
            all.map(({ firstChild }) => {
              const range = document.createRange();
              range.selectNode(firstChild);
              return range.getClientRects().length;
            }),
          );
        assert.ok(
          lines.every((count) => count === 1),
          `${name}: the altitude breaks at ${width} px`,
        );
      }
      await page.setViewportSize(PHONE.viewport);
      await settled(page);
    };
    const forget = async () => {
      await forgetAll(page);
      await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    };
    await show("nine powers, with long names");
    assert.equal((await powers(page)).length, 6);
    await act(page, "powers").getByText("All 9 powers").click();
    assert.equal((await powers(page)).length, 9);
    await act(page, "powers").getByText("Only 6 powers").waitFor();
    await forget();

    await show("no climb and no descent");
    await cell(page, "Climb and descent")
      .getByText("The planner counts neither.")
      .waitFor();
    await forget();

    await show("no cruise");
    await page.getByText("SkyDemon has no cruise with a speed").waitFor();
    assert.equal(await page.locator(".step").count(), 0);
    await forget();

    await show("no altitudes");
    await page
      .getByText("SkyDemon has no altitudes for these: the same at each.")
      .waitFor();
    await forget();

    await show("a power up to 8,000 ft");
    const [, last] = await powers(page);
    assert.match(last, /^75 % \d/);
    for (let i = 0; i < 4; i++) {
      await tap(page, "level-more");
    }
    const marked = await powers(page);
    assert.match(marked[0], /^55 % \d/);
    assert.match(marked[1], /^75 % values up to 8,000 ft \d/);
    await page.getByText("the nearest of them counts").waitFor();
    await forget();

    // 1,000 ft below the lowest there is nothing to say yet.
    await show("powers from and up to an altitude");
    assert.match((await powers(page))[1], /values from 9,000 ft/);
    await pickAltitude(page, 8000);
    assert.doesNotMatch((await powers(page)).join(), /values/);
    await pickAltitude(page, 7500);
    assert.match((await powers(page))[1], /values from 9,000 ft/);
    await forget();

    // Its airspeed is the highest all the same.
    await show("no burn at 8,000 ft");
    assert.equal((await powers(page)).length, 2);
    await page
      .getByText("75 % isn't here: it has no burn at 8,000 ft in SkyDemon.")
      .waitFor();
    await cell(page, "Fastest").getByText("75 % at 16,000 ft").waitFor();
    await tap(page, "flights");
    await open(page, CESSNA);
    await page.locator(".chip").getByText("D-EYYY").click();
    await compareWith(page, "D-EXXX");
    await page.getByText("D-EXXX's 75 % isn't here: it has no").waitFor();
    await forget();

    await show("another burn at the ceiling");
    assert.match(
      await said(cell(page, "Climb from sea level to 4,500 ft")),
      /indicated, 29\.1 to 19\.0 L\/h/,
    );
    await forget();

    await show("no ceiling and no taxi fuel");
    assert.equal(await said(cell(page, "Ceiling")), "Ceiling not filled in");
    assert.match(
      await said(cell(page, "Climb from sea level to 4,500 ft")),
      /ft\/min all the way up.*SkyDemon has no ceiling for it/,
    );
    const tanks = page.locator(".perf").getByText("Full tanks:");
    assert.match(await said(tanks), /without taxi fuel, which SkyDemon/);
    assert.doesNotMatch(await said(tanks), /after taxiing/);
    await forget();

    await show("no climb rate at the ceiling");
    assert.match(
      await said(cell(page, "Climb from sea level to 4,500 ft")),
      /0 at the ceiling \(not filled in\)/,
    );
    await forget();

    // The column stays, with why nothing is in it.
    await show("small tanks");
    const heads = await page.locator(".pw thead th").count();
    assert.doesNotMatch((await powers(page))[0], /not enough/);
    await pickAltitude(page, 12500);
    assert.equal(await page.locator(".pw thead th").count(), heads);
    assert.match((await powers(page))[0], /not enough for the climb/);
    await forget();

    await show("imperial gallons, and contingency to a tenth");
    assert.match(await said(cell(page, "Contingency")), / 7\.5 % of the trip$/);
    await forget();

    await show("a flight above the ceiling", "EDKB-EDFE.flightplan");
    await page
      .getByText("The flight's 17,500 ft is above its ceiling.")
      .waitFor();
    await tap(page, "flights");
    await open(page, CESSNA);
    await page.locator(".chip").getByText("D-EXXX").click();
    await compareWith(page, "D-EYYY");
    await page
      .getByText("The flight's 17,500 ft is above the ceiling of both.")
      .waitFor();
    await forget();

    await show("too heavy with full tanks");
    await cell(page, "Payload").getByText("too heavy").waitFor();
    // Said where the figure is that nobody can fly.
    const heavy = "full tanks are 9 kg too heavy, even with nobody aboard.";
    await page.locator(".perf").getByText(heavy).waitFor();
    await tap(page, "flights");
    await open(page, CESSNA);
    await page.locator(".chip").getByText("D-EXXX").click();
    await compareWith(page, "D-EYYY");
    await row(page, "Full tanks last").getByText(`D-EXXX's ${heavy}`).waitFor();
  },
);

browserTest(
  "the page fits every width",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await open(page, CESSNA);
    await page.locator(".chip").getByText("D-EXXX").click();
    await withPlan(page);
    await tap(page, "same");
    // The narrowest are a phone's with text of twice the size: the page's
    // widths are all in em.
    for (const width of [160, 195, 320, 390, 768, 1024, 1180, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      for (const beside of ["nothing", "D-EYYY", "SimBrief"]) {
        await compareWith(page, beside);
        const of = `beside ${beside}, ${width} px wide`;
        // Full tanks last longest there.
        await pickAltitude(page, 500);
        assert.deepEqual(await near(page), [], of);
        assert.deepEqual(await faults(page, { cuts: true }), [], of);
      }
      for (const sheet of width < 1024 ? ["to-simbrief", "to-skydemon"] : []) {
        await tap(page, sheet);
        assert.deepEqual(await faults(page), [], `${sheet} at ${width} px`);
        await tap(page, "close");
      }
    }
  },
);
