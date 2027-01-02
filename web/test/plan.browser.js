/**
 * The plan page: a pilot's flight with its figures, what a pick does to
 * them, several flights, what a file lacks, and the ways on to SimBrief
 * and to SkyDemon.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  allOf,
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  answerOf,
  answered,
  answers,
  changed,
  exampleFile,
  goTo,
  headline,
  importAs,
  lastFlights,
  load,
  open,
  row,
  savedBy,
  settled,
  tap,
  textOf,
  visitAnew,
  limitsOf,
  unfold,
} from "./pilot.js";
import { addWind } from "./skies.js";
import { windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";
const RHINE = "EDKB-EDFE Rhine.flightplan";
const BACK = "EDFE-EDKB.flightplan";

/**
 * Opens files, and waits until the flight is there: without those of a call
 * before, which a reload brings back.
 */
async function fly(page, url, ...files) {
  await visitAnew(page, url);
  await open(page, ...files);
  await page.locator(".facts").waitFor();
}

/** Stands in for SimBrief: its latest plan. */
const answer = () => answerOf(PLAN);

/** The same with SimBrief's own time, 45 min, and its trip fuel. */
const answerWithTimes = async () => {
  const { body, status } = await answerOf(PLAN);
  const plan = JSON.parse(body.toString());
  plan.times.est_time_enroute = "2700";
  plan.fuel.enroute_burn = "23";
  return answered(JSON.stringify(plan), status);
};

/** Has no tap on a link leave the page, see SimBrief's below. */
const holdLinks = (page) =>
  page.evaluate(() => {
    document.addEventListener("click", (event) => {
      if (event.target.closest("a")) {
        event.preventDefault();
      }
    });
  });

browserTest(
  "a route has its figures, its legs, its fuel and its weight",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    assert.equal(await headline(page).innerText(), "EDKB-EDFE");
    assert.equal(await page.title(), "EDKB-EDFE: SkyDemonConnect");
    assert.match(
      await textOf(page.locator(".facts")),
      /^Takeoff .*14:00Z ?, landing 14:41Z 74 NM, VFR Add forecast Still air\. Once added, all flights get it$/,
    );
    assert.equal(
      await answers(page),
      "Time 41 min as planned cost 164 Left at landing 46.9 L for 2 h 49 min " +
        "30.9 L above minimum Takeoff weight 1,050 kg 100 kg below the maximum balance inside",
    );
    const legs = page.locator(".legs tbody tr");
    assert.equal(await legs.count(), 5);
    assert.equal(
      await textOf(page.locator(".legs thead")),
      "Point ft NM Over L left",
    );
    await legs.nth(2).locator(".least").waitFor();
    // The time is since the takeoff.
    assert.equal(
      await textOf(legs.nth(1)),
      "1 Reporting point 4,500 1,000 ft above the highest near it is ≥ 2,500 7 +6 min 57.3",
    );
    assert.equal(
      await textOf(legs.nth(2)),
      "2 Radio aid 4,500 1,000 ft above the highest near it is ≥ 2,900 24 +19 min 52.9",
    );
    assert.match(
      await textOf(page.locator(".card.oil")),
      /Taxi 8\.0 L Trip 41 min 13\.1 L .* Minimum 9\.8 gal 37\.1 L Usable 18\.0 gal 68\.0 L/,
    );
    // What the figures leave out is said.
    assert.match(
      await limitsOf(page),
      /Not counted: circuit\. Not checked: (?:terrain|obstacles), airspace\./,
    );
  },
);

browserTest(
  "what is in the tanks may be known to nobody",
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
    assert.equal(
      await answers(page),
      "Time 41 min cost 164 Left at landing not known burns 13.1 L " +
        "Takeoff weight not known not in SkyDemon",
    );
    assert.equal(
      await textOf(page.locator(".tiles")),
      "Fuel 37.1 L Balance – Runways +60 m Weather Add",
    );
    await page.getByText("SkyDemon has no fuel for this aircraft").waitFor();
    // What it needs is known all the same, and so the pilot can say it.
    assert.match(
      await allOf(page.locator(".card.oil")),
      /^Fuel Change the fuel 37\.1 L needed Nobody knows what is in the tanks\. Taxi 8\.0 L .* Minimum 37\.1 L Alternates nearby EDDF /,
    );
    assert.match(
      await textOf(page.locator(".legs tbody tr").last()),
      / \d+ \+41 min$/,
    );
    for (const width of [320, 390, 744, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], String(width));
    }
  },
);

browserTest(
  "each leg has its altitude in the unit planned, a new one stands out",
  PC,
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      text.replace(
        'ToType="RadioAid" Level="MSL"',
        'ToType="RadioAid" Level="FL65"',
      ),
    );
    await fly(page, url, route);
    const legs = page.locator(".legs tbody tr");
    const levels = await legs.locator(".alt").allInnerTexts();
    // Below the last is the elevation.
    assert.deepEqual(
      levels.slice(1).map((text) => text.split("\n")[0]),
      ["4,500 ft", "FL65", "4,500 ft", "4,500 ft"],
    );
    const colors = await legs
      .locator(".alt")
      .evaluateAll((cells) =>
        cells.slice(1).map((cell) => getComputedStyle(cell).color),
      );
    assert.deepEqual(
      colors.map((color) => color === colors[0]),
      [true, true, true, false],
    );
    const drawn = await page.locator(".hero .fd-words").textContent();
    assert.match(drawn, /4,500 ft/);
    assert.match(drawn, /FL65/);
    assert.deepEqual(await faults(page), []);
  },
);

/**
 * The cells of the legs' altitudes, as they are read, but for the least ones by
 * the ground, which come with that.
 */
const altitudes = (page) =>
  page.locator(".legs tbody .alt").evaluateAll((cells) =>
    cells.map((cell) => {
      const own = cell.cloneNode(true);
      own.querySelector(".least")?.remove();
      return own.textContent.replace(/\s/g, " ");
    }),
  );

browserTest(
  "the airfields have their elevations, quieter than an altitude",
  { ...PHONE, answer: windOf() },
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await page.locator(".legs .least").first().waitFor();
    assert.deepEqual(await altitudes(page), [
      "elev. Elevation 197 ft",
      ...Array(3).fill("4,500 ft"),
      "4,500 ftelev. Elevation 384 ft",
    ]);
    const [start, end] = await page
      .locator(".legs .field")
      .evaluateAll((all) => all.map((one) => getComputedStyle(one).color));
    const own = page.locator(".legs .alt:not(.as-before)").nth(1);
    assert.equal(start, end);
    assert.notEqual(
      start,
      await own.evaluate((cell) => getComputedStyle(cell).color),
    );
    // Neither the name nor the wind runs into one, and each is in its line.
    const areClear = () =>
      page.locator(".legs").evaluate((legs) => {
        const boxesOf = (node) => {
          const text = document.createRange();
          text.selectNodeContents(node);
          const heard = node.querySelector(".sr");
          if (heard) {
            text.setStartAfter(heard);
          }
          return [...text.getClientRects()];
        };
        return [...legs.querySelectorAll(".field, .least")].map((field) => {
          const row = field.closest("tr");
          const others = row.querySelectorAll(
            "td:first-child > :not(svg), .blows > span:not(.sr)",
          );
          const { top, bottom } = row.getBoundingClientRect();
          const isIn = boxesOf(field).every(
            (own) => own.top >= top - 1 && own.bottom <= bottom + 1,
          );
          return (
            isIn &&
            [...others]
              .flatMap(boxesOf)
              .every((other) =>
                boxesOf(field).every(
                  (own) =>
                    other.right <= own.left ||
                    other.left >= own.right ||
                    other.bottom <= own.top + 1 ||
                    other.top >= own.bottom - 1,
                ),
              )
          );
        });
      });
    // The two elevations, and the least altitudes of the four legs.
    const allClear = Array(6).fill(true);
    for (const isWindy of [false, true]) {
      if (isWindy) {
        await addWind(page);
      }
      for (const width of [195, 320, 390, 744, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const at = `${width} px, ${isWindy ? "wind" : "no wind"}`;
        assert.deepEqual(await faults(page), [], at);
        assert.deepEqual(await areClear(), allClear, at);
      }
      // As wide as a sheet.
      await page.setViewportSize({ width: 1196, height: 844 });
      await page.emulateMedia({ media: "print" });
      await settled(page);
      assert.deepEqual(await areClear(), allClear, "on paper");
      await page.emulateMedia({ media: "screen" });
    }
  },
);

browserTest(
  "an airfield of no known elevation has none in the legs",
  PC,
  async ({ page, url }) => {
    // Nowhere near any airfield.
    const route = await changed(THERE, (text) =>
      text.replace("N495818.92 E0083749.24", "N495200.00 E0085000.00"),
    );
    await fly(page, url, route);
    assert.deepEqual(await altitudes(page), [
      "elev. Elevation 197 ft",
      ...Array(4).fill("4,500 ft"),
    ]);
  },
);

browserTest(
  "with a large text an altitude has its unit behind it, not below",
  PHONE,
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      text.replace(
        /(ToType="RadioAid" Level=")MSL(" LevelChange=")[^"]*/,
        "$110500$2F",
      ),
    );
    await fly(page, url, route);
    const alt = page.locator(".legs tbody tr .alt").nth(2);
    await alt.locator(".least").waitFor();
    const least = " 1,000 ft above the highest near it is ≥ 2,900";
    assert.equal(await textOf(alt), `10,500 from its start${least}`);
    for (const width of [195, 300]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.equal(await textOf(alt), `10,500 ft from its start${least} ft`);
      // Nothing is said behind that.
      const behind = await alt.evaluate(
        (cell) => getComputedStyle(cell, "::after").content,
      );
      assert.match(behind, /^(""|none|normal)$/);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

/** The line with the time of departure, as it is seen, and as it is heard. */
const leaving = async (page) => {
  const line = page.locator(".leaves");
  const lands = line.locator(".lands");
  const isSeen =
    (await lands.count()) > 0 &&
    !(await lands.evaluate((one) => one.classList.contains("sr")));
  // What is only heard has a line of its own for innerText.
  return { isSeen, heard: (await textOf(line)).replace(" ,", ",") };
};

browserTest(
  "when the flight lands stands behind its takeoff, by the time shown",
  { ...PC, answer: windOf() },
  async ({ page, url }) => {
    await dateIs(page.context(), Date.parse("2026-06-20T13:42:00Z"));
    await fly(page, url, THERE);
    const time = async () =>
      Number(/^Time (\d+) min/.exec(await answers(page))[1]);
    const check = async () => {
      const lands = `14:${await time()}Z`;
      assert.deepEqual(await leaving(page), {
        isSeen: true,
        heard: `Takeoff 14:00Z, landing ${lands}`,
      });
      return lands;
    };
    const still = await check();
    await row(page, "2,500").click();
    await page.locator('.fd [data-question="power"]').click();
    await row(page, "55 %").click();
    assert.notEqual(await check(), still);
    // The landing's METAR and TAF are of the same time, see TestReportHours.
    await addWind(page);
    assert.notEqual(await check(), still);

    // There is room for it on any screen, and the line stays one.
    for (const width of [320, 390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const { isSeen, heard } = await leaving(page);
      assert.ok(isSeen, `${width} px`);
      assert.match(heard, /landing 14:\d\dZ$/);
      const { height } = await page.locator(".facts .line").boundingBox();
      assert.ok(height < 32, `${width} px: ${height}`);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

browserTest(
  "a landing after midnight has its day where the takeoff has one",
  PHONE,
  async ({ page, url }) => {
    const late = await changed(THERE, (text) =>
      text.replace("134264376000000000", "134264718000000000"),
    );
    await dateIs(page.context(), Date.parse("2026-06-20T13:42:00Z"));
    await fly(page, url, late);
    assert.deepEqual(await leaving(page), {
      isSeen: true,
      heard: "Takeoff 23:30Z, landing 00:11Z the next day",
    });
    await page.setViewportSize({ width: 820, height: 900 });
    await dateIs(page.context(), Date.parse("2026-06-19T13:42:00Z"));
    await fly(page, url, late);
    assert.deepEqual(await leaving(page), {
      isSeen: true,
      heard: "Takeoff Sat 23:30Z, landing Sun 00:11Z",
    });
    // Nobody knows when it lands without a time, or an aircraft's.
    await fly(
      page,
      url,
      await changed(THERE, (text) => text.replace(/ Time="[^"]*"/, "")),
    );
    assert.equal(await page.locator(".leaves").count(), 0);
  },
);

browserTest(
  "a SimBrief plan doesn't say when it lands, as nobody knows how it taxies",
  { ...PC, answer },
  async ({ page, url }) => {
    await dateIs(page.context(), Date.parse("2026-06-20T13:42:00Z"));
    await fly(page, url, DA40, THERE);
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".only").waitFor();
    assert.match(await answers(page), /^Time \d+ min/);
    assert.equal(await textOf(page.locator(".leaves")), "Off blocks 14:00Z");
  },
);

browserTest(
  "a pick changes every figure, and is taken back at once",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await row(page, "6,500 ft").click();
    assert.match(
      await answers(page),
      /^Time 42 min \+1 min cost 168, \+4 Left at landing 45\.8 L for 2 h 45 min/,
    );
    const last = page.locator(".legs tbody tr").last();
    assert.match(await textOf(last), / 6 \+42 min 45\.8$/);
    assert.match(await textOf(page.locator(".legs")), / 6,500 /);
    assert.doesNotMatch(await textOf(page.locator(".legs")), /4,500/);
    await page.locator(".oil").getByText("14.2 L", { exact: true }).waitFor();

    await tap(page, "undo");
    assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
    assert.equal(await act(page, "undo").count(), 0);
  },
);

browserTest(
  "a leg of the table shows its place in the drawing",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    const leg = page.locator(".legs tbody tr").nth(2);
    await leg.hover();
    await page.locator(".legs tr.on").waitFor();
    assert.equal(
      await leg.evaluate((element) => element.classList.contains("on")),
      true,
    );
  },
);

browserTest(
  "routes between the same airfields are compared, there and back are a trip",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE, RHINE);
    assert.match(await textOf(page.locator(".src")), /^2 SkyDemon routes/);
    assert.equal(await page.locator(".trip").count(), 0);

    await tap(page, "flights");
    await open(page, BACK);
    await page.locator(".trip").waitFor();
    assert.equal(await headline(page).innerText(), "EDFE-EDKB");
    assert.match(
      await textOf(page.locator(".both")),
      /^Both: 1 h 2\d min, cost 3\d\d, 4\d\.\d L used, 2\d\.\d L left without refuelling$/,
    );
    await page.locator(".leg").first().click();
    assert.equal(await headline(page).innerText(), "EDKB-EDFE");

    // The start page has the trip as one, and closed there are two.
    await tap(page, "flights");
    const now = lastFlights(page);
    assert.match((await now.allInnerTexts()).join(), /^EDKB-EDFE-EDKB\n/);
    await tap(page, "back");
    await page.getByRole("button", { name: "Close 2 routes" }).click();
    assert.equal(await headline(page).innerText(), "EDFE-EDKB");
    await tap(page, "flights");
    await now.nth(1).waitFor();
    await now.getByRole("button", { name: /^EDKB-EDFE/ }).click();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await page.locator(".trip").count(), 0);
  },
);

browserTest(
  "an aircraft picked for a trip is taken back for all of it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK, CESSNA);
    const both = page.locator(".both");
    const planned = await textOf(both);
    await page.locator('.fd-ask [data-question="aircraft"]').click();
    await row(page, "D-EYYY").click();
    assert.notEqual(await textOf(both), planned);
    await tap(page, "undo");
    assert.equal(await textOf(both), planned);

    // Back to the aircraft of the flight there, what else is picked for the
    // one back stays.
    await row(page, "D-EYYY").click();
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await page.locator('.fd-ask [data-question="altitude"]').click();
    await row(page, "6,500 ft").click();
    await page.locator(".leg").first().click();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await tap(page, "undo");
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await page.locator(".craft").getByText("D-EXXX").waitFor();
    await row(page, "6,500 ft")
      .and(page.locator('[aria-checked="true"]'))
      .waitFor();
  },
);

browserTest(
  "a flight without an aircraft stays in its trip's as another is taken back",
  PC,
  async ({ page, url }) => {
    const bare = await changed(BACK, (text) =>
      text.replace(/<Aircraft [\s\S]*?<\/Aircraft>/, ""),
    );
    await fly(page, url, THERE, bare, CESSNA);
    const both = page.locator(".both");
    // Back to the plan by the button, and by the planned aircraft's row.
    for (const back of [
      () => tap(page, "undo"),
      () => row(page, "D-EXXX").click(),
    ]) {
      await page.locator('.fd-ask [data-question="aircraft"]').click();
      await row(page, "D-EYYY").click();
      assert.match(await textOf(both), /^Both: /);
      await back();
      assert.match(await textOf(both), /^Both: 1 h 23 min, cost 332, 42\.6 L/);
    }
  },
);

browserTest(
  "a page left open overnight tells the day and the age as it is looked at",
  PC,
  async ({ page, url }) => {
    const look = async (at) => {
      await dateIs(page.context(), new Date(at));
      await page.evaluate(() =>
        document.dispatchEvent(new globalThis.Event("visibilitychange")),
      );
    };
    const facts = page.locator(".facts");
    await dateIs(page.context(), Date.parse("2026-06-20T12:40:00Z"));
    await fly(page, url, THERE);
    assert.match(await textOf(facts), /Takeoff 14:00Z/);
    await look("2026-06-21T08:00:00Z");
    assert.match(await textOf(facts), /Takeoff 20 Jun, 14:00Z/);
    await page.getByText("departure, not 20 Jun, 14:00Z").waitFor();

    // A SimBrief plan, made at 12:30Z, also on the start page.
    await dateIs(page.context(), Date.parse("2026-06-20T12:40:00Z"));
    const { body } = await answerOf(PLAN);
    await open(page, { name: "plan.json", mimeType: "", buffer: body });
    const old = page.getByText("more than 12 hours ago");
    await page.locator(".src").getByText("SimBrief plan, 10 min").waitFor();
    assert.equal(await old.count(), 0);
    await look("2026-06-21T08:00:00Z");
    await page.locator(".src").getByText("SimBrief plan, 19 h").waitFor();
    await old.waitFor();
    await page.locator(".brand").click();
    await look("2026-06-21T09:00:00Z");
    await lastFlights(page).getByText("made yesterday").waitFor();
  },
);

browserTest(
  "a VFR flight to another country says that it needs a flight plan",
  PHONE,
  async ({ page, url }) => {
    await page.route("**/airports.txt", async (route) => {
      const text = await (await route.fetch()).text();
      const body = text.replace(/^(.\tEDFE\t.*\t)DE$/m, "$1AT");
      await route.fulfill({ contentType: "text/plain", body });
    });
    await fly(page, url, THERE);
    const line = page.locator(".notes p").filter({ hasText: "Austria" });
    await line
      .getByText(
        "Crosses into Austria: this needs a flight plan, unless the countries' AIPs say otherwise.",
      )
      .waitFor();
    // It is to know, not to check.
    assert.equal(await line.locator(".dot.open").count(), 1);
    assert.deepEqual(await faults(page), []);
  },
);

/** Flights to places of their own, 5 NM apart, each named by its file. */
const flightsTo = (sea, count) =>
  Promise.all(
    Array.from({ length: count }, async (_, i) => ({
      ...(await changed(THERE, (text) =>
        text.replace(
          "N495818.92 E0083749.24",
          `N52${String(i * 5).padStart(2, "0")}00.00 E0040000.00`,
        ),
      )),
      name: `${sea} ${i + 1}.flightplan`,
    })),
  );

/** Whether all of the picked flight is seen in its row, below no button. */
const isPickedSeen = (page) =>
  page.evaluate(() => {
    const [row, picked, back, on] = [
      ".chips",
      ".leg:has(:checked)",
      ".onward.back",
      ".onward:not(.back)",
    ].map((selector) =>
      document.querySelector(selector).getBoundingClientRect(),
    );
    return (
      picked.left >= (back.width ? back.right : row.left - 1) &&
      picked.right <= (on.width ? on.left : row.right + 1)
    );
  });

/**
 * Where the last of what selector finds is, looked up and measured at once:
 * the page may draw it anew at any time, e.g. as names come.
 */
const boxOf = (page, selector) =>
  page.evaluate(
    (selector) =>
      [...document.querySelectorAll(selector)]
        .at(-1)
        .getBoundingClientRect()
        .toJSON(),
    selector,
  );

// As many as fit two rows, and as don't, however wide a browser's letters
// are: Chromium's are wider by a tenth where it rounds each to full pixels.
for (const [device, settings, sea, few, many] of [
  ["a phone", PHONE, "North Sea", 4, 9],
  ["a PC", PC, "Along the coast of the North Sea", 8, 12],
]) {
  browserTest(
    `many flights take two rows on ${device}, more than that one that scrolls`,
    settings,
    async ({ page, url }) => {
      const files = await flightsTo(sea, many);
      const touch = settings.hasTouch ?? false;
      await fly(page, url, ...files.slice(0, few));
      await settled(page);
      assert.equal(await page.locator(".flights.row").count(), 0);
      const { height } = await boxOf(page, ".chips");
      assert.ok(height > 60 && height < 100, `two rows: ${height} px`);
      assert.equal(await page.locator(".onward:visible").count(), 0);

      // Then there is less above the flight than before.
      if (touch) {
        await tap(page, "flights");
      }
      await open(page, ...files.slice(few));
      await page.locator(".flights.row").waitFor();
      assert.ok((await boxOf(page, ".chips")).height < 60);
      assert.equal(await isPickedSeen(page), true);
      assert.deepEqual(await faults(page, { touch, cuts: true }), []);

      // To the very end and back, by the button at each end.
      const [back, on] = [".onward.back", ".onward:not(.back)"].map((name) =>
        page.locator(name),
      );
      const toEnd = async (button) => {
        while (await button.isVisible()) {
          // The scroll of the click before may end only now, and hide it.
          await button.click({ timeout: 5000 }).catch(async (error) => {
            assert.equal(await button.isVisible(), false, error.message);
          });
          await page.waitForTimeout(100);
        }
      };
      await toEnd(back);
      assert.equal(await on.isVisible(), true);
      await toEnd(on);
      assert.equal(await back.isVisible(), true);
      const last = page.locator(".leg").last();
      const { x } = await boxOf(page, ".leg");
      await last.click();
      await headline(page).getByText(`${sea} ${many}`).waitFor();
      // Nothing moves away from the finger, nor with what is picked next.
      assert.equal((await boxOf(page, ".leg")).x, x);
      await row(page, "3,500 ft").click();
      assert.equal((await boxOf(page, ".leg")).x, x);

      // The keys go through them, and see where they are.
      await page.locator(".leg input:checked").focus();
      for (let i = 1; i < 6; i++) {
        await page.keyboard.press("ArrowLeft");
        await headline(page)
          .getByText(`${sea} ${many - i}`)
          .waitFor();
        assert.equal(await isPickedSeen(page), true);
      }

      await page.reload();
      await headline(page)
        .getByText(`${sea} ${many - 5}`)
        .waitFor();
      assert.equal(await isPickedSeen(page), true);

      // Nor is it cut on a screen that has little more room than it takes.
      await page.setViewportSize({ width: 320, height: 640 });
      await settled(page);
      assert.equal(await isPickedSeen(page), true);
      assert.deepEqual(await faults(page, { touch, cuts: true }), []);
    },
  );
}

browserTest(
  "a long flight's time has room beside the others",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, ...(await flightsTo("North Sea", 1)));
    for (const [width, time] of [
      [320, /^Time \d h \d\d cost/],
      [390, /^Time \d h \d\d cost/],
      [744, /^Time \d h \d\d min cost/],
    ]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.match(await answers(page), time);
      assert.deepEqual(await faults(page, { touch: true }), [], String(width));
    }
  },
);

browserTest(
  "a flight that ends where it starts is a round flight",
  PC,
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      text.replace("N495818.92 E0083749.24", "N504607.55 E0070950.15"),
    );
    await fly(page, url, route);
    assert.equal(await headline(page).innerText(), "EDKB-EDKB");
    assert.match(
      await textOf(page.locator(".src")),
      /^SkyDemon route, round flight from Bonn-Hangelar$/,
    );
  },
);

browserTest(
  "a reload brings back the files, the flight and what was picked",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    // The lowest of its altitudes, which isn't the planned one.
    await page
      .locator(".hero")
      .getByRole("radio", { name: / ft/ })
      .last()
      .click();
    const before = await answers(page);
    await page.reload();
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).innerText(), "EDFE-EDKB");
    assert.equal(await answers(page), before);
    await act(page, "undo").waitFor();

    // Another tab has nothing of it open, but the way there.
    const other = await page.context().newPage();
    await other.goto(url + "#plan");
    await headline(other).getByText("Your flights").waitFor();
    assert.equal(await other.locator(".facts").count(), 0);
    assert.equal(await act(other, "back").count(), 0);
    assert.equal(await other.locator(".told").count(), 0);
  },
);

browserTest(
  "the browser's Back goes through the pages and the flights",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await goTo(page, "aircraft");
    await page.locator(".air-head").waitFor();
    await page.goBack();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await page.goBack();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goBack();
    await page.locator(".now").waitFor();
    await page.goForward();
    await headline(page).getByText("EDKB-EDFE").waitFor();
  },
);

browserTest(
  "a pick is drawn at once, and the figures follow before anything else is done",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    // All in one task of the page's, as nothing is painted meanwhile.
    const click = (/** @type {string} */ id, /** @type {boolean} */ key) =>
      page.evaluate(async ([id, key]) => {
        const figures = () => document.querySelector(".nums")?.textContent;
        const before = figures();
        const row = document.querySelector(`.fd-option[data-id="${id}"]`);
        row?.dispatchEvent(
          new globalThis.MouseEvent("click", { bubbles: true }),
        );
        const at = [row?.getAttribute("aria-checked"), figures() === before];
        if (key) {
          document.dispatchEvent(
            new globalThis.KeyboardEvent("keydown", { key: "F1" }),
          );
        } else {
          await new Promise((done) =>
            requestAnimationFrame(() => setTimeout(done)),
          );
          // After the page's own timer of that frame.
          await new Promise((done) => setTimeout(done));
        }
        return [...at, figures() === before];
      }, /** @type {const} */ ([id, key]));
    const ids = await page
      .locator(".fd-option[aria-checked=false]")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-id")));
    assert.deepEqual(await click(ids[0], false), ["true", true, false]);
    assert.deepEqual(await click(ids[1], true), ["true", true, false]);
  },
);

browserTest(
  "the browser's Back closes a sheet and leaves the plan as it is",
  PC,
  async ({ page, url }) => {
    const pane = page.locator(".pane");
    const steps = () => page.evaluate(() => history.length);
    await fly(page, url, THERE, BACK);
    const before = await steps();
    await tap(page, "rate");
    await pane.getByText("An hour of flight").waitFor();
    await page.goBack();
    await pane.waitFor({ state: "hidden" });
    await headline(page).getByText("EDKB-EDFE").waitFor();
    // Forward leads to no sheet, and leaves the plan, too.
    await page.goForward();
    await page.waitForFunction(() => history.state?.sheet !== true);
    assert.equal(await pane.isVisible(), false);
    await headline(page).getByText("EDKB-EDFE").waitFor();
    // The next sheet takes the same step, however it is closed.
    await tap(page, "own");
    await pane.getByText("Takeoff over 50 ft").waitFor();
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    await tap(page, "rate");
    await pane.getByText("An hour of flight").waitFor();
    assert.equal(await steps(), before + 1);
    await tap(page, "close");
    await pane.waitFor({ state: "hidden" });
    // From the step of a closed sheet, Back leaves the plan with one tap.
    await page.goBack();
    await page.locator(".now").waitFor();
    await page.goForward();
    await headline(page).getByText("EDKB-EDFE").waitFor();
  },
);

browserTest(
  "another page takes the step of a sheet that is closed",
  PC,
  async ({ page, url }) => {
    const pane = page.locator(".pane");
    await fly(page, url, THERE);
    await tap(page, "rate");
    await pane.getByText("An hour of flight").waitFor();
    await tap(page, "close");
    await pane.waitFor({ state: "hidden" });
    await goTo(page, "aircraft");
    await page.locator(".air-head").waitFor();
    await page.goBack();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goBack();
    await page.locator(".now").waitFor();
    // A sheet open through a reload is closed by it: Back leaves the plan.
    await page.goForward();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await tap(page, "rate");
    await pane.getByText("An hour of flight").waitFor();
    await page.reload();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await pane.isVisible(), false);
    await page.goBack();
    await page.locator(".now").waitFor();
  },
);

/** The example's route as a PC saves it: it only names its aircraft. */
const named = (name = "Diamond DA40D", registration = "D-EXXX") =>
  changed(THERE, (text) =>
    text.replace(
      /<Aircraft [\s\S]*?<\/Aircraft>/,
      name &&
        `<AircraftReference Name="${name}" Registration="${registration}" />`,
    ),
  );

/** The box that says what is missing. */
const need = (page) => page.locator(".need");

browserTest(
  "a route without its aircraft says where a PC has its file, and takes it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, await named());
    assert.equal(
      await textOf(need(page).locator("p").first()),
      "The route is for D-EXXX, Diamond DA40D, which isn't here yet. For " +
        "time, fuel and weight, open its file from Documents, SkyDemon, Aircraft.",
    );
    assert.match(await answers(page), /^Time not known/);
    assert.equal(await page.locator(".cards").count(), 0);
    assert.match(
      await limitsOf(page),
      /^Not checked: (?:terrain|obstacles), airspace\.$/,
    );

    const chooser = page.waitForEvent("filechooser");
    await page
      .getByLabel("Open .aircraft file")
      .locator("visible=true")
      .click();
    await (await chooser).setFiles(await exampleFile(DA40));
    await page.locator(".cards").waitFor();
    assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
    assert.equal(await need(page).count(), 0);
  },
);

browserTest(
  "on a phone the aircraft comes with any route that has it",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, await named());
    await need(page)
      .getByText(/share this aircraft or a route of it from SkyDemon/)
      .waitFor();
    // There is no folder with its file there.
    assert.equal(await page.getByText(/\.aircraft file/).count(), 0);
    assert.equal(await page.getByText(/Documents/).count(), 0);
    assert.equal(await page.locator(".nums").count(), 0);

    const chooser = page.waitForEvent("filechooser");
    await tap(page, "craft-file");
    await (await chooser).setFiles(await exampleFile(BACK));
    await page.locator(".nums").waitFor();
    assert.equal(await headline(page).innerText(), "EDKB-EDFE");
    assert.match(await answers(page), /^Time 41 min (as planned|cost 164)/);
  },
);

browserTest(
  "a route that names no aircraft asks for the pilot's own",
  PC,
  async ({ page, url }) => {
    await fly(page, url, await named(""));
    assert.match(
      await textOf(need(page)),
      /^The route doesn't say which aircraft it is for\. .*open your aircraft's file/,
    );
  },
);

browserTest(
  "a flight whose aircraft isn't here is counted with one that is",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, DA40, CESSNA);
    await page.locator(".air-head").waitFor();
    await goTo(page, "");
    await open(page, await named("Robin DR400", "D-EZYX"));
    await need(page).getByText("Or count it with").waitFor();
    const count = (name) => need(page).getByRole("button", { name });
    assert.equal(await count("D-EXXX").count(), 1);
    // The box has the aircraft, so the drawing doesn't ask for it, too.
    assert.equal(await row(page, "D-E").count(), 0);

    await count("D-EYYY").click();
    assert.match(await answers(page), /^Time 4\d min in still air/);
    assert.equal(
      await textOf(page.locator(".craft .other")),
      "Planned for D-EZYX, Robin DR400, which isn't here.",
    );
    // Its filling isn't the route's, which the figures would hide.
    await page.locator(".craft").getByText("D-EYYY, usual fuel").waitFor();
    // Its altitudes are compared with the planned one, in the same aircraft.
    await row(page, "4,500 ft").getByText("planned").waitFor();
    await row(page, "6,500 ft").click();
    await page.getByText(/more than planned/).waitFor();
    for (const width of [1440, 744, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], String(width));
    }

    // What nobody planned isn't said to be: the two only differ.
    await page
      .locator(".fd-questions")
      .getByText("Aircraft", { exact: true })
      .click();
    assert.equal(await row(page, "D-E").count(), 2);
    assert.equal(await row(page, "D-E").getByText("planned").count(), 0);

    // Back to the altitude as planned, then to the plan without aircraft.
    await tap(page, "undo");
    await page.locator(".craft").getByText("D-EYYY").first().waitFor();
    assert.equal(await act(page, "new-file").count(), 1);
    await tap(page, "undo");
    await need(page).waitFor();
    assert.equal(await page.locator(".nums").count(), 0);
  },
);

browserTest(
  "SimBrief gets the flight in the aircraft it is counted with",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, CESSNA, await named("Robin DR400", "D-EZYX"));
    await need(page).getByRole("button", { name: "D-EYYY" }).click();
    const link = act(page, "to-simbrief");
    assert.match(await textOf(link), /4,500 ft, D-EYYY$/);
    const to = new URL(await link.getAttribute("href"));
    assert.match(to.searchParams.get("reg"), /^D-?EYYY$/);
    const { text } = await savedBy(page, () => tap(page, "new-file"));
    assert.match(text, /Registration="D-EYYY"/);

    await page.reload();
    await page.locator(".craft").getByText("D-EYYY").first().waitFor();
    assert.match(await answers(page), /in still air/);
  },
);

browserTest(
  "an aircraft opened for a flight flies it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a route or aircraft" }).click();
    await (await chooser).setFiles(await exampleFile(CESSNA));
    // Its filling isn't the route's, which the figures would hide.
    await page.locator(".craft").getByText("D-EYYY, usual fuel").waitFor();
    await page
      .locator(".cards")
      .getByText("D-EYYY's usual fuel in SkyDemon. 112.5 L in the tanks")
      .waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(await row(page, "D-E").count(), 2);
    assert.match(await answers(page), /^Time 4\d min/);
  },
);

browserTest(
  "a route in a power the aircraft doesn't have isn't said to be as planned",
  PC,
  async ({ page, url }) => {
    const power = (name) => (text) =>
      text.replace('CruiseProfile="65 %"', `CruiseProfile="${name}"`);
    await fly(page, url, await changed(THERE, power("Long range")));
    assert.match(await answers(page), /^Time 4\d min at 55 % /);
    await page.locator(".notes").getByText("“Long range”").waitFor();
    // One of the same percentage is the same.
    await fly(page, url, await changed(THERE, power("65% rich")));
    assert.match(await answers(page), /^Time 41 min as planned /);
    assert.match(
      await textOf(page.locator(".notes")),
      /^\d+ m left at EDKB, \d+ m at EDFE Runways$/,
    );
  },
);

/** The parts of a card's bar in percent, each by its colour's name. */
const partsOf = (page, card) =>
  page
    .locator(`${card} .segs i`)
    .evaluateAll((parts) =>
      parts.map((part) => [
        part.className,
        Number.parseFloat(part.style.width),
      ]),
    );

browserTest(
  "the bars of the fuel and the weight are as long as their figures",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    const near = (parts, whole, figures) => {
      assert.deepEqual(
        parts.map(([name]) => name),
        figures.map(([name]) => name),
      );
      for (const [i, [name, figure]] of figures.entries()) {
        // The figures are rounded, the bars aren't.
        const off = (parts[i][1] / 100) * whole - figure;
        assert.ok(Math.abs(off) < 1, `${name}: ${off} off`);
      }
    };
    near(await partsOf(page, ".oil"), 68, [
      ["taxi", 8],
      ["used", 13.1],
      ["rest", 10.3],
      ["rest", 5],
      ["rest", 0.7],
    ]);
    near(await partsOf(page, ".kg"), 1150, [
      ["w1", 825],
      ["w2", 80],
      ["w3", 78],
      ["w4", 12],
      ["rest", 1039 - 825 - 80 - 78 - 12],
      ["used", 1050 - 1039],
    ]);
    // Where the minimum ends is marked, and what is above it.
    assert.deepEqual(await page.locator(".oil .gauge em").allInnerTexts(), [
      "minimum 37.1",
      "30.9 to spare",
    ]);
  },
);

browserTest(
  "the time above the drawing has the form of those in it",
  PC,
  async ({ page, url }) => {
    // From further west.
    const far = (text) => text.replace("E0070950.15", "E0042000.00");
    await fly(page, url, await changed(THERE, far));
    const above = async () =>
      (await textOf(page.locator(".nums .v").first())).trim();
    const picked = page.locator('.hero [aria-checked="true"]').last();
    for (const question of ["Altitude", "Power"]) {
      await page.locator(".fd-questions").getByText(question).click();
      const time = await above();
      assert.match(time, /^1 h 3\d min$/);
      const label = await picked.getAttribute("aria-label");
      assert.ok(label.includes(`, ${time}, `), label);
    }
  },
);

// The page has 41 min for the plan as it is, and more than an hour from
// further west.
for (const [form, west, own, time] of [
  ["minutes", "7.163931", "SimBrief plans 97 min", /^Time 41 min/],
  ["hours", "4.700000", "SimBrief plans 1 h 37 min", /^Time 1 h \d\d min/],
]) {
  browserTest(
    `SimBrief's own time is in ${form} where the page's are`,
    PC,
    async ({ page, url }) => {
      const { body } = await answerOf(PLAN);
      const plan = JSON.parse(body.toString().replace("7.163931", west));
      plan.times.est_time_enroute = String(97 * 60);
      const buffer = Buffer.from(JSON.stringify(plan));
      await page.goto(url);
      await open(page, { name: "plan.json", mimeType: "", buffer }, DA40);
      await page.locator(".only").waitFor();
      assert.match(await answers(page), time);
      assert.ok((await textOf(page.locator(".its"))).startsWith(own), own);
    },
  );
}

browserTest(
  "too much weight and too little fuel are said wherever they count",
  PC,
  async ({ page, url }) => {
    await fly(page, url, await changed(THERE, load("Row 1 Left", 120)));
    assert.match(
      await answers(page),
      /1,170 kg 20 kg over the maximum balance outside$/,
    );
    await page.locator(".cards").getByText("Over the maximum").waitFor();

    // The reserves say more than for how long it lasts.
    const mark = page.locator(".nums .dot.red");
    await fly(page, url, await changed(THERE, load("Main Fuel Tank", 28.5)));
    assert.match(
      await answers(page),
      /landing 1\.4 L only for 5 min 14\.6 L below minimum/,
    );
    assert.equal(await mark.count(), 1);
    await fly(page, url, await changed(THERE, load("Main Fuel Tank", 43.1)));
    assert.match(
      await answers(page),
      /landing 16\.0 L for 58 min at the minimum/,
    );
    assert.equal(await mark.count(), 0);

    await fly(page, url, await changed(THERE, load("Main Fuel Tank", 24.1)));
    assert.match(
      await answers(page),
      /Left at landing 0 L 3\.0 L short 19\.0 L below minimum/,
    );
    await page
      .locator(".cards")
      .getByText(/Empty after 30\smin, 23\sNM before EDFE/)
      .waitFor();

    await fly(page, url, await changed(THERE, load("Main Fuel Tank", 12)));
    await page.locator(".cards").getByText("Empty at the takeoff.").waitFor();
    assert.match(
      await page.locator(".hero .fd-say").first().textContent(),
      /short: empty at the takeoff/,
    );
  },
);

browserTest(
  "what a file says is shown as it is, and does nothing",
  PC,
  async ({ page, url }) => {
    const name = '<img src=x onerror="hit=1"> & Co';
    const written = name
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll('"', "&quot;");
    const route = await changed(THERE, (text) =>
      text
        .replace('Name="Diamond DA40D"', `Name="${written}"`)
        .replaceAll('Name="Pilot"', `Name="${written}"`),
    );
    await fly(page, url, { ...route, name: "<b>a</b>.flightplan" });
    await page.locator(".craft").getByText(name).waitFor();
    await page.locator(".cards").getByText(name).waitFor();
    await goTo(page, "aircraft");
    await page.locator(".air-head").getByText(name).first().waitFor();
    assert.equal(await page.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => "hit" in globalThis), false);
  },
);

browserTest(
  "a flight goes to SimBrief as picked, and its plan comes back beside it",
  { ...PC, answer },
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await row(page, "6,500 ft").click();
    const link = act(page, "to-simbrief");
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
    const to = new URL(await link.getAttribute("href"));
    assert.equal(to.host, "dispatch.simbrief.com");
    assert.equal(to.searchParams.get("orig"), "EDKB");
    assert.equal(to.searchParams.get("dest"), "EDFE");
    assert.equal(to.searchParams.get("fl"), "6500");
    // Not a real tap: with one the browser connects to SimBrief by itself,
    // before the test can answer in its place.
    await holdLinks(page);
    await link.dispatchEvent("click");

    await page.getByText(/^Opened in SimBrief \d\d:\d\dZ$/).waitFor();
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".only").getByText("Simulator only").waitFor();
    assert.match(await textOf(page.locator(".src")), /^SimBrief plan, /);
    await page
      .getByText(/SimBrief's maximum is 1,200.kg, yours 1,150.kg/)
      .waitFor();
    assert.match(await answers(page), /^Time 41 min in still air/);
    // The pilot's own flight is as it was left.
    await page.locator(".leg").first().click();
    assert.equal(await page.locator(".only").count(), 0);
    assert.match(await answers(page), /^Time 42 min/);
  },
);

browserTest(
  "SimBrief's own time and fuel stand above the page's, with their wind",
  { ...PC, answer: answerWithTimes },
  async ({ page, url }) => {
    const facts = page.locator(".facts");
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    // Its fuel is a weight, which takes the aircraft's fuel to be litres.
    await facts.getByText("SimBrief plans 45 min, with its wind").waitFor();
    assert.match(await answers(page), /^Time not known/);

    const chooser = page.waitForEvent("filechooser");
    await tap(page, "craft-file");
    await (await chooser).setFiles(await exampleFile(DA40));
    await facts
      .getByText(/SimBrief plans 45\smin and 27\.4\sL, with its wind/)
      .waitFor();
    assert.match(await answers(page), /^Time 41 min in still air/);
    // The way to its alternate isn't in them.
    assert.match(
      await limitsOf(page),
      /^Not counted: reserve, circuit, alternate EDFM\. Not checked/,
    );
  },
);

for (const ft of [4500, 10_500]) {
  browserTest(
    `an altitude of ${ft} ft stays clear of what is beside it on a phone`,
    { ...PHONE, answer: windOf() },
    async ({ page, url }) => {
      // Bad Ems just fits, the others don't, and the last is far.
      const towns = [
        "N504113.00 E0073842.00",
        "N502017.00 E0074236.00",
        "N484400.00 E0111100.00",
      ];
      const route = await changed(THERE, (text) =>
        text
          .replaceAll(
            /To="[^"]*" ToType="(?:ReportingPoint|RadioAid)"/g,
            () => `To="${towns.shift()}" ToType="Town"`,
          )
          .replace('Level="4500"', `Level="${ft}"`),
      );
      await fly(page, url, route);
      await page.locator(".legs b").getByText("Bad Ems").waitFor();
      const names = page.locator(".legs td:first-child > b");
      for (const isWindy of [false, true]) {
        if (isWindy) {
          await addWind(page);
        }
        for (const width of [320, 360, 390, 430]) {
          await page.setViewportSize({ width, height: 844 });
          await settled(page);
          const gaps = await names.evaluateAll((all) =>
            all.slice(1).flatMap((name) => {
              const boxOf = (node) => {
                const text = document.createRange();
                text.selectNodeContents(node);
                // Below an altitude, see the test of the elevations.
                const field = node.querySelector(".least, .field");
                if (field) {
                  text.setEndBefore(field);
                }
                return text.getBoundingClientRect();
              };
              const line = name.closest("tr");
              const figure = boxOf(line.querySelector(".alt"));
              // The wind's arrow: what is below goes on to its left.
              const arrow = line.querySelector(".blows svg");
              const next = arrow
                ? arrow.getBoundingClientRect()
                : boxOf(line.querySelector(".nm"));
              // What is cut ends where its place does.
              const end = Math.min(
                boxOf(name).right,
                name.getBoundingClientRect().right,
              );
              return [figure.left - end, next.left - figure.right].map(
                Math.round,
              );
            }),
          );
          const at = `${width} px, ${isWindy ? "wind" : "no wind"}: ${gaps}`;
          assert.ok(Math.min(...gaps) >= 2, at);
        }
      }
    },
  );
}

/** SimBrief's plan of a flight that climbs on the way, twice. */
const answerWithSteps = async () => {
  const { body, status } = await answerOf(
    "internal/simbrief/testdata/ofp-steps.json",
  );
  const plan = JSON.parse(body.toString());
  plan.times = { est_time_enroute: "4800" };
  return answered(JSON.stringify(plan), status);
};

browserTest(
  "a phone has room for a point's five letters beside its wind",
  {
    ...PHONE,
    answer: (request) => windOf()(request) ?? answerWithSteps(),
  },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "craft-file");
    await (await chooser).setFiles(await exampleFile(DA40));
    await page.locator(".legs.full").waitFor();
    await addWind(page);
    await page.locator(".legs.windy.low-levels.long-left").waitFor();
    for (const width of [320, 360, 390, 402, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const cut = page.locator(".legs .clipped td:first-child > b");
      assert.deepEqual(await cut.allTextContents(), [], `${width} px`);
      assert.deepEqual(await faults(page, { touch: true }), [], `${width} px`);
    }
  },
);

for (const [device, settings] of [
  ["a phone", PHONE],
  ["a PC", PC],
]) {
  browserTest(
    `a plan of SimBrief's climbs where it does on ${device}`,
    { ...settings, answer: answerWithSteps },
    async ({ page, url }) => {
      await page.goto(url);
      await tap(page, "import");
      await importAs(page, "pilot");
      assert.match(
        await textOf(page.locator(".facts")),
        /\b155\sNM, .*SimBrief plans 176\sNM and 1\sh\s20\smin, with its wind$/,
      );

      // SimBrief has no aircraft of the pilot's, for the figures.
      const chooser = page.waitForEvent("filechooser");
      await tap(page, "craft-file");
      await (await chooser).setFiles(await exampleFile(DA40));
      await page.locator(".legs.full").waitFor();

      // Only a new altitude says where it begins.
      const legs = page.locator(".legs tr[data-leg]");
      const levels = await legs.locator(".alt").evaluateAll((cells) =>
        cells.slice(1).map((cell) => {
          const own = cell.cloneNode(true);
          own.querySelector(".least")?.remove();
          return own.textContent.replace(/\s+/g, " ");
        }),
      );
      assert.deepEqual(levels, [
        "FL60",
        "FL60",
        "FL60",
        "FL70 from its start",
        "FL70",
        "FL80 from its start",
        "FL80",
        "FL80",
      ]);
      assert.equal(await legs.locator(".slope").count(), 2);

      // The points of the SID and the STAR, which only the plan has, stand
      // below what these are.
      const lines = await page.locator(".legs tbody tr").evaluateAll((rows) =>
        rows.map((row) => {
          const words = row.querySelector("td > b, th").textContent;
          return `${words.replace(/\s/g, " ")}: ${row.className}`;
        }),
      );
      assert.deepEqual(lines, [
        "EDXX: dashed",
        "SID ABCDE3N to ABCDE, runway 26R: by dashed",
        "XX261: extra dashed",
        "ABCDE: ",
        "FGHIJ: ",
        "KLMNO: ",
        "PQRST: ",
        "UVWXY: dashed",
        "STAR UVWXY2B via UVWXY, runway 26R: by dashed",
        "YY401: extra dashed",
        "EDYY: end",
      ]);
      assert.equal(await page.locator(".fd .fd-extra").count(), 2);
      // Their names leave first, so the route's own stay.
      const drawn = await page.locator(".fd").first().textContent();
      for (const id of ["ABCDE", "FGHIJ", "KLMNO", "PQRST", "UVWXY"]) {
        assert.ok(drawn.includes(id), id);
      }

      // What a point with a code is only a screen reader says beside its
      // symbol, and all lines are in line with those that have two.
      const kinds = page.locator(".legs td:first-child > span");
      assert.deepEqual(
        await kinds.evaluateAll((all) =>
          all.map((one) => `${one.textContent} ${one.offsetHeight > 1}`),
        ),
        [
          "Aerodrome false",
          ...Array.from({ length: 7 }, () => "Waypoint false"),
          "Aerodrome false",
        ],
      );
      assert.match(
        await page.locator(".legs").ariaSnapshot(),
        /FGHIJ Waypoint/,
      );
      const offsets = await legs.evaluateAll((rows) =>
        rows.map((row) => {
          const top = row.getBoundingClientRect().top;
          return ["b", ".ic", "td:last-child"].map((part) => {
            const at = row.querySelector(part).getBoundingClientRect().top;
            return Math.round(at - top);
          });
        }),
      );
      assert.equal(new Set(offsets.map(String)).size, 1, String(offsets));

      // They are counted, and for the avionics.
      if (await act(page, "more-notes").count()) {
        await tap(page, "more-notes");
      }
      await page
        .getByText(
          "SimBrief's SID ABCDE3N and STAR UVWXY2B are counted here. Load " +
            "them in the avionics: SkyDemon's route is without them, so 4 NM " +
            "shorter.",
        )
        .waitFor();

      assert.deepEqual(await faults(page, { touch: settings.isMobile }), []);

      // Moved together, they are what the page shows and SkyDemon gets.
      await row(page, "2,000 ft higher").click();
      for (const again of [false, true]) {
        if (again) {
          await page.reload();
        }
        await legs.locator(".alt:not(.as-before)").getByText("FL100").waitFor();
        const shown = await legs
          .locator(".alt:not(.as-before)")
          .allInnerTexts();
        const higher = ["FL80", "FL90", "FL100"];
        assert.deepEqual(shown.join(" ").match(/FL\d+/g), higher);
        const save = () => tap(page, "save-file");
        const { name, text } = await savedBy(page, save);
        assert.match(
          name,
          /2,000 ft higher \(SimBrief, sim only\)\.flightplan$/,
        );
        assert.deepEqual(
          [...new Set(text.match(/(?<= Level=")FL\d+/g))],
          higher,
        );
      }
    },
  );

  browserTest(
    `what SimBrief gets otherwise than planned is said on ${device}`,
    settings,
    async ({ page, url }) => {
      const said = page.locator(settings.isMobile ? ".limits" : ".slot");
      const link = act(page, "to-simbrief");
      // Each of its legs has an altitude of its own.
      await fly(page, url, RHINE);
      const to = new URL(await link.getAttribute("href"));
      const level = Number(to.searchParams.get("fl")).toLocaleString("en");
      const [hour, minute] = ["deph", "depm"].map((name) =>
        to.searchParams.get(name).padStart(2, "0"),
      );
      assert.match(await textOf(link), /EDKB-EDFE, D-EXXX$/);
      await said.waitFor();
      const words = await allOf(said);
      assert.ok(
        words.includes(`SimBrief gets ${hour}:${minute}Z as departure, not `),
        words,
      );
      assert.match(words, /not .*14:00Z\. It plans with its own DA40, so /);

      // As much later as the page was left open, SimBrief gets a later one.
      const then = Date.parse("2030-01-02T10:00:00Z");
      await dateIs(page.context(), then);
      await holdLinks(page);
      await link.dispatchEvent("click");
      await page
        .locator(settings.isMobile ? ".told" : ".done .next")
        .getByText(`It got only one altitude: ${level} ft.`)
        .waitFor();
      const again = new URL(await link.getAttribute("href"));
      assert.equal(again.searchParams.get("date"), "02JAN30");
    },
  );
}

browserTest(
  "a phone says after SimBrief was opened only what that wasn't told",
  PHONE,
  async ({ page, url }) => {
    await fly(
      page,
      url,
      await changed(THERE, (text) =>
        text.replace(/<Aircraft [^]*<\/Aircraft>/, ""),
      ),
    );
    await holdLinks(page);
    await act(page, "to-simbrief").click();
    const next = page.locator(".told");
    await next.waitFor();
    assert.match(
      await textOf(next),
      /^In SimBrief: Pick the aircraft's type there\./,
    );
  },
);

browserTest(
  "a route too long for SimBrief's link says so, and can still be saved",
  PC,
  async ({ page, url }) => {
    const leg = /\s*<RhumbLineRoute [^>]*ToType="RadioAid"[^>]*>/;
    const route = await changed(THERE, (text) =>
      text.replace(leg, (one) =>
        Array.from({ length: 600 }, (_, i) =>
          one.replace(/N50\d\d/, `N50${10 + (i % 50)}`),
        ).join(""),
      ),
    );
    await fly(page, url, route);
    await page
      .getByText("This route is too long for a link to SimBrief.")
      .waitFor();
    assert.equal(await act(page, "to-simbrief").count(), 0);
    await row(page, "6,500 ft").click();
    const { text } = await savedBy(page, () => tap(page, "new-file"));
    assert.match(text, /<PrimaryRoute /);
  },
);

browserTest(
  "a file for SkyDemon without the aircraft says so, until that is here",
  { ...PC, answer },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    const save = act(page, "save-file");
    await save.getByText("without aircraft, fuel and people").waitFor();
    const { text } = await savedBy(page, () => save.click());
    assert.doesNotMatch(text, /<Aircraft /);
    await page
      .locator(".done")
      .getByText("Without aircraft, fuel and people: set them in SkyDemon.")
      .waitFor();

    // With the aircraft that file isn't the one any more.
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "craft-file");
    await (await chooser).setFiles(await exampleFile(DA40));
    await save.getByText("D-EXXX", { exact: true }).waitFor();
    assert.equal(await page.locator(".done").count(), 0);
    const whole = await savedBy(page, () => save.click());
    assert.match(whole.text, /<Aircraft /);
    const done = page.locator(".done");
    assert.match(
      await textOf(done),
      /In SkyDemon, open EDKB-EDFE.* from Downloads$/,
    );
  },
);

browserTest(
  "what is picked is saved as a new file, the pilot's own stays as it is",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    // As planned there is nothing to save.
    assert.equal(await act(page, "new-file").count(), 0);
    await row(page, "6,500 ft").click();
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.match(name, /6,?500.*\.flightplan$/);
    assert.match(text, /<PrimaryRoute [^>]*Level="6500"/);
    await act(page, "new-file")
      .getByText(/Saved \d\d:\d\dZ/)
      .waitFor();
    await page
      .locator(".slot")
      .getByText("In SkyDemon, open it from Downloads.")
      .waitFor();

    // It opens as another route of the same flight would.
    await open(page, {
      name,
      mimeType: "",
      buffer: Buffer.from(text),
    });
    await page.locator(".src").getByText("2 SkyDemon routes").waitFor();
  },
);

browserTest(
  "a phone says how a saved file gets into SkyDemon",
  { ...PHONE, answer },
  async ({ page, url }) => {
    // As Playwright's WebKit is Safari, and its Chromium none of Apple's.
    const isSafari = page.context().browser().browserType().name() === "webkit";
    const then = isSafari
      ? ", then the share icon, and choose SkyDemon"
      : " to open it in SkyDemon";
    const done = page.locator(".bar .btn .ok");
    const next = page.locator(".told p").first();
    await fly(page, url, THERE);
    await row(page, "6,500 ft").click();
    const { name } = await savedBy(page, () => tap(page, "new-file"));
    const file = name.replace(".flightplan", "");
    const words = `In Downloads, tap ${file}${then}`;
    assert.equal(await textOf(next), words);

    // Then the bar leads on from what was done last, and what is saved has
    // no button any more, but stays said.
    await holdLinks(page);
    await act(page, "to-simbrief").click();
    await act(page, "import").waitFor();
    assert.equal(await textOf(next), words);
    assert.equal(await done.count(), 1);
    assert.equal(await act(page, "new-file").count(), 0);

    await tap(page, "flights");
    await tap(page, "import");
    await importAs(page, "pilot");
    await savedBy(page, () => tap(page, "save-file"));
    const said = await textOf(next);
    assert.ok(said.startsWith("In Downloads, tap ") && said.endsWith(then));
    assert.equal(await act(page, "save-file").count(), 1);
    // Its name can be copied, other than the words of a button for files.
    const selects = await page
      .locator(".told .called")
      .evaluate((name) => getComputedStyle(name).webkitUserSelect);
    assert.notEqual(selects, "none");
  },
);

// What each says of itself, with a finger on it.
const ON_IPHONE = "(iPhone; CPU iPhone OS 18_7 like Mac OS X)";
const AS_PC = "(Macintosh; Intel Mac OS X 10_15_7)";
const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const SHARED = "tap it, then the share icon, and choose SkyDemon.";
const IN_SAFARI = `In Downloads, ${SHARED}`;
const ELSEWHERE = `Where it was saved, ${SHARED}`;
for (const [name, agent, words] of [
  [
    "Safari on an iPhone",
    `${ON_IPHONE} ${WEBKIT} Version/26.1 Mobile/15E148 Safari/604.1`,
    IN_SAFARI,
  ],
  [
    "Safari on an iPad",
    `${AS_PC} ${WEBKIT} Version/18.1 Safari/605.1.15`,
    IN_SAFARI,
  ],
  [
    "Chrome on an iPhone",
    `${ON_IPHONE} ${WEBKIT} CriOS/140.0 Mobile/15E148 Safari/604.1`,
    ELSEWHERE,
  ],
  [
    "Chrome on an iPad that asks for a PC's page",
    `${AS_PC} ${WEBKIT} CriOS/140 Version/11.1.1 Safari/605.1.15`,
    ELSEWHERE,
  ],
  [
    "the page on an iPhone's Home Screen",
    `${ON_IPHONE} ${WEBKIT} Mobile/15E148`,
    ELSEWHERE,
  ],
  [
    "Chrome on Android",
    "(Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
    "In Downloads, tap it to open it in SkyDemon.",
  ],
]) {
  browserTest(
    `${name} says where a saved file is only as far as it is certain`,
    {
      ...PHONE,
      viewport: { width: 1180, height: 820 },
      userAgent: `Mozilla/5.0 ${agent}`,
      only: "chromium",
    },
    async ({ page, url }) => {
      await fly(page, url, THERE);
      await row(page, "6,500 ft").click();
      await savedBy(page, () => tap(page, "new-file"));
      const said = await textOf(page.locator(".slot"));
      assert.ok(said.startsWith(words), said);
    },
  );
}

browserTest(
  "an iPad that shares files hands the new one to its share sheet, and has saved none once that is closed",
  {
    ...PHONE,
    viewport: { width: 1180, height: 820 },
    userAgent: `Mozilla/5.0 ${AS_PC} ${WEBKIT} Version/18.1 Safari/605.1.15`,
  },
  async ({ page, url }) => {
    await page.addInitScript(() => {
      globalThis.sent = [];
      navigator.canShare = (data) => data?.files?.length === 1;
      navigator.share = async ({ files: [file] }) => {
        if (globalThis.closes) {
          throw new DOMException("closed", "AbortError");
        }
        globalThis.sent.push([file.name, file.type, await file.text()]);
      };
    });
    await fly(page, url, THERE);
    await row(page, "6,500 ft").click();
    await page.evaluate(() => {
      globalThis.closes = true;
    });
    await tap(page, "new-file");
    await page.evaluate(() => {
      globalThis.closes = false;
    });
    // Nothing is said to be saved, and the same button is there still.
    assert.equal(await page.getByText("Shared").count(), 0);
    await tap(page, "new-file");
    await act(page, "new-file").getByText("Shared").waitFor();
    const said = page.locator(".slot");
    assert.ok(
      (await textOf(said)).startsWith(
        "SkyDemon has it, if you chose it (not listed?).",
      ),
      await textOf(said),
    );
    // To the steps of the shortcut, as the sheet has no SkyDemon by itself.
    assert.match(
      await said.getByText("not listed?").getAttribute("href"),
      /\/docs\/web\.md#open-in-skydemon$/,
    );
    const [[name, type, text], ...more] = await page.evaluate(
      () => globalThis.sent,
    );
    assert.deepEqual(
      [name.endsWith(".flightplan"), type, text.includes("6500"), more],
      [true, "application/octet-stream", true, []],
    );
  },
);

browserTest(
  "a long name takes the smaller letters of the headline",
  PHONE,
  async ({ page, url }) => {
    const size = async () => {
      await settled(page);
      return headline(page).evaluate((title) =>
        Number.parseFloat(getComputedStyle(title).fontSize),
      );
    };
    const [there, long] = await flightsTo("Along the coast of the sea", 2);
    await fly(page, url, THERE);
    const large = await size();
    await tap(page, "flights");
    await open(page, there, long);
    await page.locator(".facts").waitFor();
    await headline(page).getByText("Along the coast").waitFor();
    const small = await size();
    // Said in full, as it failed once in WebKit, and never again to look at.
    const html = await headline(page).evaluate((title) => title.outerHTML);
    assert.ok(small < large, `${small} px, not less than ${large}: ${html}`);
    await page.locator(".leg").first().click();
    assert.equal(await size(), large);
  },
);

browserTest(
  "what is clicked right after a pick isn't lost as the page is drawn anew",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE, BACK);
    await page.locator(".facts").waitFor();
    await settled(page);
    // The rest of the page follows a pick only at the next press.
    await page.evaluate(() => {
      globalThis.requestAnimationFrame = () => 0;
      // It would lead to SimBrief.
      globalThis.addEventListener("click", (event) => {
        const link = event.target.closest("a");
        if (link) {
          event.preventDefault();
          globalThis.clicked = link.dataset.do;
        }
      });
    });
    const middle = async (locator) => {
      const { x, y, width, height } = await locator.boundingBox();
      return [x + width / 2, y + height / 2];
    };
    const onRow = await middle(row(page, "7,500 ft"));
    const onLeg = await middle(page.locator(".leg").nth(1));
    const link = act(page, "to-simbrief");
    const onLink = await middle(link);
    const said = await textOf(link);
    // Its text is another one by the pick.
    await page.mouse.click(...onRow);
    await page.mouse.click(...onLink);
    await page.waitForFunction(() => globalThis.clicked === "to-simbrief");
    assert.notEqual(await textOf(link), said);
    const [before] = await page.locator(".leg").nth(1).elementHandles();
    const onOther = await middle(row(page, "5,500 ft"));
    await page.mouse.click(...onOther);
    await page.mouse.click(...onLeg);
    await headline(page).getByText("EDFE-EDKB").waitFor();
    assert.equal(await before.evaluate((leg) => leg.isConnected), false);
  },
);

browserTest(
  "what the figures leave out stands right below the drawing",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    // However high the window is: the bar at its foot may cut the words.
    for (let height = 560; height <= 900; height += 34) {
      await page.setViewportSize({ width: 390, height });
      await settled(page);
      const gap = await page.evaluate(() => {
        const [keys, words] = [".draw", ".limits .unfold > span"].map((name) =>
          document.querySelector(name).getBoundingClientRect(),
        );
        return words.top - keys.bottom;
      });
      assert.ok(gap >= 0 && gap < 16, `${height}: ${gap} px`);
    }
    // What the drawing has no room for is there, too, once it is opened.
    const more = page.locator(".limits .folds");
    assert.equal(await more.isVisible(), false);
    await unfold(page, "limits");
    await more.getByText("Not counted: circuit.").waitFor();
    assert.match(await textOf(more), /^Time in still air, /);
  },
);

browserTest(
  "an upright tablet shows that the cards follow the legs, without a hole",
  { ...PHONE, viewport: { width: 744, height: 1133 } },
  async ({ page, url }) => {
    for (const files of [[THERE], [THERE, BACK]]) {
      await fly(page, url, ...files);
      await settled(page);
      const [bar, legs, cards] = await page.evaluate(() =>
        // Of the legs with what stands below their table.
        [".bar", ".log", ".cards"].map((name) => {
          const { top, bottom } = document
            .querySelector(name)
            .getBoundingClientRect();
          return { top, bottom };
        }),
      );
      const hole = cards.top - legs.bottom;
      assert.ok(hole < 110, `${hole} px after the legs`);
      const seen = bar.top - cards.top;
      assert.ok(seen <= 0 || seen > 60, `a strip of ${seen} px of the cards`);
    }
  },
);

browserTest(
  "the start page says where the files are, and what goes to whom",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const words = async () =>
      (
        await page
          .locator(".steps li:visible, .fine-print p:visible")
          .evaluateAll((all) => all.map((one) => one.innerText))
      )
        .join(" ")
        .replace(/\s+/g, " ");
    assert.match(await words(), /drop your files, from Documents, SkyDemon /);
    // Folded, until it is asked for.
    const sent = page.locator(".who-sees");
    assert.equal(await textOf(sent), "Files stay on this device What is sent");
    await sent.getByText("What is sent").click();
    const gets = await sent
      .locator("h2, dt, dd")
      .evaluateAll((all) =>
        all.map((one) => one.innerText.replace(/\s+/g, " ").trim()),
      );
    assert.deepEqual(gets, [
      "Only when you click",
      "SimBrief",
      "your user name, or the flight with its aircraft, load and time",
      "VATSIM",
      "the flight plan, not who is aboard",
      "Navigraph Charts",
      "the route",
      "DFS",
      "for the AIP: which airfield's page you open",
      "Open-Meteo",
      "to find a destination: where you leave from, up to 39 airfields in reach, places on the ways there, and the time",
      "Deutscher Wetterdienst",
      "for the map of those found: the part of the map, so about where you leave from",
      "As you open the large map",
      "Deutscher Wetterdienst",
      "for the rain radar, until you switch that off there: the part of the map, so about where the flight goes",
      "GitHub",
      "for the GAFOR, until you switch that off there: nothing of the flight",
      "For each flight you open",
      "open flightmaps",
      "by itself, for the chart: the part you see, so about where the flight goes",
      "Open-Meteo",
      "for the forecast, from the first you add until you turn that off: your airfields and alternates, places near the route, the altitudes and the time",
      "metars.eu",
      "with the forecast, for a flight within 30 hours: the codes of your airfields and alternates, and of airports near them and your route",
      "EasyVFR",
      "for NOTAMs, from your sign-in there until you sign out: the route, the alternate and the day, with your account",
      "Kept and shared",
      "This browser",
      "your last five flights, as whole files with names and weights of people, until you forget them",
      "A link you send",
      "the flight's file, with those names and weights, or the route alone",
      "A backup you save",
      "your aircraft and figures, with names and weights",
    ]);
    assert.doesNotMatch(await words(), /Share/);
    assert.equal(
      await page
        .getByRole("link", { name: "How it works" })
        .getAttribute("href"),
      "https://github.com/saschagrunert/skydemon-connect/blob/main/docs/web.md",
    );

    const phone = await page.context().browser().newContext(PHONE);
    try {
      page = await phone.newPage();
      await page.goto(url);
      assert.match(await words(), /Share the route in SkyDemon, save it, open/);
      // Folded, as it is only for whom that isn't enough.
      await page.locator(".once summary").click();
      assert.match(await words(), /In SkyDemon: Route, Share, /);
      assert.match(await words(), /An aircraft can be shared by itself, too\./);
      assert.doesNotMatch(await words(), /Documents|drop/);
      await goTo(page, "aircraft");
      await page.getByText("Share a route or the aircraft itself").waitFor();
    } finally {
      await phone.close();
    }
  },
);

browserTest(
  "long names of the pilot's own push nothing away",
  PHONE,
  async ({ page, url }) => {
    const route = await changed(THERE, (text) =>
      text
        // An airfield nobody has a code for, so that the file names it.
        .replace("N495818.92 E0083749.24", "N494318.92 E0083149.24")
        .replace(
          'Name="Diamond DA40D"',
          'Name="Diamond DA40D of the flying club, the white one"',
        ),
    );
    const title = "Our Sunday trip along the river to the grass strip";
    await fly(page, url, { ...route, name: title + ".flightplan" }, BACK);
    await headline(page).getByText(title).waitFor();
    await row(page, "6,500 ft").click();
    await savedBy(page, () => tap(page, "new-file"));
    for (const width of [320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 664 });
      await page.waitForTimeout(100);
      assert.deepEqual(
        await faults(page, { touch: true, cuts: true }),
        [],
        String(width),
      );
      const box = await act(page, "to-simbrief").boundingBox();
      assert.ok(box.height < 80, `${width}: a button ${box.height} px high`);
    }
  },
);
