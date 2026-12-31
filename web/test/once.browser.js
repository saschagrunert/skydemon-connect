/**
 * The page Plan says each thing once: what a card, a note or a line above the
 * choices has isn't told by the next.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  answerOf,
  changed,
  exampleFile,
  goTo,
  importAs,
  load,
  open,
  settled,
  startAnew,
  tap,
  textOf,
  visitAnew,
  runwaysSaid,
} from "./pilot.js";
import { always, windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";
const WIDTHS = [320, 390, 820, 1024, 1440];
/** From here on the page is in two columns, and has a line for the runways. */
const BIG = 1024;

/** An alternate where the airfields' list has Mannheim, or none at all. */
const alternate = (at) => (text) =>
  text.replace(
    "</PrimaryRoute>",
    `<Alternate To="${at}" ToType="Aerodrome" /></PrimaryRoute>`,
  );
const MANNHEIM = "N492824.00 E0083050.00";

/** Adds that to the airfields of the tests, which are in order of latitude. */
const withMannheim = (page) =>
  page.route("**/airports.txt", async (route) => {
    const answer = await route.fetch();
    const [first, ...others] = (await answer.text()).split("\n");
    const own =
      "A\tEDFM\tMannheim City\t49.47333\t8.51389\t308\t09 1066 asphalt 4 4";
    await route.fulfill({
      response: answer,
      body: [first, own, ...others].join("\n"),
    });
  });
const NOWHERE = "N494318.92 E0083149.24";

const line = (page) => page.locator(".strip-line");
const main = async (page) => textOf(page.locator("#main"));

/** How often the page has the words. */
const count = async (page, words) => (await main(page)).split(words).length - 1;

/** Opens the flight, changed, and goes on once it stands. */
async function fly(page, url, ...changes) {
  await startAnew(page);
  await page.goto(url);
  await open(
    page,
    changes.length > 0
      ? await changed(THERE, (text) =>
          changes.reduce((all, one) => one(all), text),
        )
      : THERE,
  );
  await page.locator(".lane").first().waitFor();
  await settled(page);
}

browserTest(
  "one card has the weight and the balance, each figure of these once",
  PC,
  async ({ page, url }) => {
    await fly(page, url);
    assert.deepEqual(await page.locator(".cards h2").allInnerTexts(), [
      "Weight and balance",
      "Fuel",
      "Cost",
    ]);
    const card = page.locator(".card.kg");
    // The takeoff's stands above the choices and at its point, no more.
    assert.equal(await count(page, "1,050 kg"), 2);
    assert.equal(await count(page, "1,039 kg"), 1);
    assert.equal(await count(page, "995 kg"), 1);
    // How well it is inside, on the card alone.
    assert.equal(await count(page, "balance inside"), 1);
    assert.equal(
      await textOf(card.locator(".verdict")),
      "100 kg below the maximum Balance inside, 20 mm from the forward limit.",
    );

    // One without limits to draw has them as lines.
    await fly(page, url, (text) =>
      text.replace(/ Envelope="[^"]*"/, ' Envelope=""'),
    );
    assert.equal(await count(page, "Takeoff 1,050 kg"), 1);
    assert.equal(await count(page, "Landing 1,039 kg"), 1);
    assert.equal(await count(page, "Balance not checked."), 1);

    // Of one whose weight nobody knows it has why, with the mark of a doubt.
    await fly(page, url, (text) =>
      text.replace(/ EmptyWeight="[^"]*"/, ' EmptyWeight="0"'),
    );
    assert.equal(
      await textOf(card),
      "Weight and balance Not checked. " +
        "SkyDemon has no empty weight for the aircraft.",
    );
    assert.equal(await card.locator(".dot.open").count(), 1);
  },
);

browserTest(
  "too much weight and a balance outside are first on the card, in red",
  PHONE,
  async ({ page, url }) => {
    const seats = ["Pilot", "Front Passenger", "Row 1 Left", "Row 1 Right"];
    const crew = [80, 0, 95, 90].map((kg, i) => load(seats[i], kg));
    await fly(page, url, ...crew, load("Baggage", 10));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const said = page.locator(".card.kg .verdict");
      assert.deepEqual(
        await said.evaluateAll((all) =>
          all.map((one) => one.querySelectorAll(".dot.red").length),
        ),
        [1, 1],
      );
      const first = await said.first().boundingBox();
      const bar = await page.locator(".card.kg .gauge").boundingBox();
      assert.ok(first.y < bar.y, `${width} px`);
      assert.match(await textOf(said.first()), /^5 kg over the maximum/);
      assert.match(await textOf(said.last()), /^Outside, 32 mm too far aft/);
      assert.deepEqual(await faults(page, { cuts: true }), [], `${width} px`);
    }
  },
);

browserTest(
  "the line of the runways has what is left at each, also the alternate's",
  { ...PC, answer: windOf(always(290, 10)) },
  async ({ page, url }) => {
    await withMannheim(page);
    const markOf = async () => (await runwaysSaid(page)).mark;
    await fly(page, url, alternate(MANNHEIM));
    // The wind and the temperature are taken for granted.
    assert.equal(await markOf(), "open");
    await tap(page, "wind");
    await page.locator('[data-wind="counted"]').waitFor();
    await settled(page);
    assert.equal(await markOf(), "");
    const tile = page.locator('[data-do="tile-runways"]');
    const lanes = page.locator(".lane");
    const [from, to, on] = await Promise.all(
      [0, 1, 2].map(
        async (i) => /([\d,]+) m left/.exec(await textOf(lanes.nth(i)))[1],
      ),
    );
    const full = `${from} m left at EDKB, ${to} m at EDFE, ${on} m at EDFM`;
    const less = `EDKB ${from}, EDFE ${to}, EDFM ${on} m left`;
    const least = Math.min(...[from, to, on].map((one) => Number(one)));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const { words: said } = await runwaysSaid(page);
      assert.ok(
        [full, less, `At least ${least} m left`].includes(said),
        `${width} px: ${said}`,
      );
      if (width < BIG) {
        // The tile has the least of them, and a tick as all are long enough.
        assert.equal(said, full);
        assert.equal(await textOf(tile), `Runways +${least} m`);
        assert.equal(await tile.locator(".ok").count(), 1);
      } else {
        const { height } = await line(page).boundingBox();
        assert.ok(height < 50, `${width} px: ${height} px high`);
      }
      assert.deepEqual(await faults(page, { cuts: true }), [], `${width} px`);
    }

    // One nobody knows the runways of is told as such.
    await fly(page, url, alternate(NOWHERE));
    await tap(page, "wind");
    await page.locator('[data-wind="counted"]').waitFor();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.match(
        (await runwaysSaid(page)).words,
        /^([\d,]+ m left at EDKB, [\d,]+ m at EDFE, the alternate not checked|EDKB [\d,]+, EDFE [\d,]+ m left, ALTN \?|At least [\d,]+ m left, ALTN \?)$/,
        `${width} px`,
      );
      assert.equal(await markOf(), "open");
      assert.deepEqual(await faults(page, { cuts: true }), [], `${width} px`);
    }

    // Nor is one without a name told by its position, on any screen.
    await fly(page, url, alternate(NOWHERE), (text) =>
      text.replace("N504607.55 E0070950.15", "N504207.55 E0073950.15"),
    );
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.match(
        (await runwaysSaid(page)).words,
        /^([\d,]+ m left at EDFE, the departure and the alternate not checked|EDFE [\d,]+ m left, takeoff \?, ALTN \?|At least [\d,]+ m left, takeoff \?, ALTN \?)$/,
        `${width} px`,
      );
      assert.deepEqual(await faults(page, { cuts: true }), [], `${width} px`);
    }

    // At one that is start and alternate the least is left.
    await fly(page, url, alternate("N504607.54 E0070950.15"));
    assert.doesNotMatch(await textOf(line(page)), /EDKB.*EDKB/);
  },
);

/** From the end of a leg's length to the time beside it, the least, px. */
const besideTime = (page) =>
  page.locator(".legs tbody tr:has(.nm:not(:empty))").evaluateAll((rows) => {
    const boxOf = (row, name) => {
      const range = document.createRange();
      range.selectNodeContents(row.querySelector(name));
      return range.getBoundingClientRect();
    };
    return Math.min(
      ...rows.map((row) => boxOf(row, ".since").left - boxOf(row, ".nm").right),
    );
  });

browserTest(
  "a leg's length and the time since the takeoff don't read as one sum",
  { ...PHONE, answer: windOf(always(290, 10)) },
  async ({ page, url }) => {
    await fly(page, url);
    for (const isWindy of [false, true]) {
      if (isWindy) {
        await tap(page, "wind");
        await page.locator('[data-wind="counted"]').waitFor();
      }
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        const gap = await besideTime(page);
        const least = isWindy ? 6.5 : 13;
        assert.ok(gap >= least, `${width} px, ${isWindy}: ${gap} px`);
      }
    }
  },
);

browserTest(
  "an aircraft alone has nothing to change, and what is added has one button",
  PC,
  async ({ page, url }) => {
    await fly(page, url);
    assert.equal(await page.locator(".craft button").count(), 0);
    assert.equal(
      await page
        .getByRole("button", { name: "Add a route or aircraft" })
        .count(),
      1,
    );
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "add-file");
    await (await chooser).setFiles(await exampleFile(CESSNA));
    await page.locator('.fd-ask [data-question="aircraft"]').waitFor();
    assert.equal(await act(page, "change").count(), 0);
  },
);

browserTest(
  "of a SimBrief plan only what is to be checked or stands nowhere else is noted",
  { ...PC, answer: () => answerOf(PLAN) },
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, DA40);
    await page.locator(".air-head").waitFor();
    await tap(page, "import");
    await importAs(page, "pilot");
    await goTo(page, "plan");
    await page.locator(".facts").waitFor();
    const more = act(page, "more-notes");
    if (await more.count()) {
      await more.click();
    }
    const notes = page.locator(".notes p:not(.strip-line)");
    assert.deepEqual(
      (await notes.allInnerTexts()).map((text) => text.replace(/\s+/g, " ")),
      [
        "SimBrief's maximum is 1,200 kg, yours 1,150 kg",
        "SimBrief made this plan more than 12 hours ago: check that it is the one you fly.",
      ],
    );
  },
);

/** The flight's file with a second route in it, that of another one. */
const twoRoutes = async () => {
  const { buffer } = await exampleFile("EDKB-EDFE north.flightplan");
  const [other] = /<PrimaryRoute[^]*<\/PrimaryRoute>/.exec(buffer);
  const end = "</PrimaryRoute>";
  return changed(THERE, (text) =>
    text.replace(end, end + other.replaceAll("PrimaryRoute", "Route")),
  );
};

browserTest(
  "how waypoints get their names has its own button for the file",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await page.route("**/places.bin.gz", (request) =>
      request.fulfill({ status: 503, body: "" }),
    );
    const hint = page.locator(".nameless");
    await page.goto(url);
    await open(page, THERE);
    assert.equal(
      await textOf(hint),
      "SkyDemon's .flightplan has no names for its waypoints. " +
        "Export the route as GPX, too. Open the .gpx",
    );
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "open-names");
    await (
      await chooser
    ).setFiles({
      name: "EDKB-EDFE.gpx",
      mimeType: "",
      buffer: Buffer.from(
        '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><rte>' +
          [
            [50.69699, 7.30908, "Rheinbogen Unkel"],
            [50.45089, 7.80507, "Probe VOR"],
            [50.05477, 8.54338, "Waldrand"],
          ]
            .map(
              ([lat, lon, name]) =>
                `<rtept lat="${lat}" lon="${lon}"><name>${name}</name></rtept>`,
            )
            .join("") +
          "</rte></gpx>",
      ),
    });
    await page.locator(".legs").getByText("Rheinbogen Unkel").waitFor();
    assert.equal(await hint.count(), 0);

    await page.evaluate(() => localStorage.clear());
    await visitAnew(page, url);
    await open(page, await twoRoutes());
    // SkyDemon exports only the route that is selected there.
    assert.equal(
      await textOf(hint),
      "SkyDemon's .flightplan has no names for its waypoints. " +
        "Export each of its routes as GPX, too: SkyDemon exports only the " +
        "one selected. Open the .gpx files",
    );
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.deepEqual(await faults(page, { cuts: true }), [], `${width} px`);
    }
  },
);
