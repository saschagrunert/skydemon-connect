/**
 * Whether the fuel aboard is enough with the reserves: below what is left
 * at the landing, on the fuel's card, with each choice, and for a flight
 * that goes on without refuelling; and the alternate, beside the flight's
 * facts and on the card. What the card says of each line, fuel.test.js tests.
 */
import assert from "node:assert/strict";
import places from "../../cmd/web/jstest/places.js";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  allOf,
  answerOf,
  answers,
  changed,
  exampleFile,
  goTo,
  limitsOf,
  load,
  open,
  row,
  savedBy,
  settled,
  tap,
  textOf,
  unfold,
  visitAnew,
} from "./pilot.js";
import { setAlways } from "./skies.js";
import { WESTERLY, always, windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";
const BACK = "EDFE-EDKB.flightplan";
const NOW = new Date("2026-06-20T13:42:00Z");

/** A flight with changes of its file, and others beside it, near no place. */
async function fly(page, url, changes = [], ...others) {
  await page.route("**/places.bin.gz", (request) =>
    request.fulfill({ body: places.placesFile([]) }),
  );
  await visitAnew(page, url);
  await open(page, await fileWith(THERE, ...changes), ...others);
  await page.locator(".facts").waitFor();
  await settled(page);
}

const fileWith = (name, ...changes) =>
  changed(name, (text) =>
    [(same) => `${same} `, ...changes].reduce((was, one) => one(was), text),
  );

/** What the aircraft has in SkyDemon, e.g. its FinalReserveMinutes. */
const has = (name, value) => (text) =>
  text.replace(new RegExp(` ${name}="[^"]*"`), ` ${name}="${value}"`);

/** An alternate, back at Bonn unless told, which the example has. */
const alternate =
  (to = "N504607.54 E0070950.15") =>
  (text) =>
    text.replace(
      "</PrimaryRoute>",
      `<Alternate To="${to}" ToType="Aerodrome" /></PrimaryRoute>`,
    );

/** So many litres in the main tank, of which 6 can't be used. */
const tank = (litres) => load("Main Fuel Tank", litres);

/** Its fuel shown in another unit than litres. */
const shownIn = (unit) => has("FuelMeasurementVolumeType", unit);

/** Its fuel measured and shown in pounds. */
const IN_POUNDS = [
  has("FuelMeasurementType", "Mass"),
  has("FuelMeasurementMassType", "Pounds"),
];

/** Asks another question of the drawing. */
const ask = (page, question) =>
  page.locator(`.fd-ask [data-question="${question}"]`).click();

/** The aircraft without figures for its climb. */
const noClimb = (text) => text.replace(/<ClimbProfile[^>]*\/>/, "");

const FINAL = has("FinalReserveMinutes", 30);
const card = (page) => page.locator(".card.oil");
const verdict = (page) => textOf(card(page).locator(".verdict"));
const mark = (page) => page.locator(".nums .dot");
/** The colour of each line's key, by the line's name. */
const keys = (page) =>
  card(page)
    .locator(".rows li:not(.how, .none):has(.key)")
    .evaluateAll((all) =>
      Object.fromEntries(
        all.map((line) => [
          line.firstElementChild.textContent,
          [...line.querySelector(".key").classList, ...line.classList]
            .filter((name) => name !== "key")
            .join(" "),
        ]),
      ),
    );

/** Airfields around EDFE in place of those of the test. */
const AROUND = [
  "airports\t2026-06-20",
  "A\tEDFE\tFrankfurt-Egelsbach\t49.972\t8.630\t384\t08 1400 asphalt",
  "M\tEDDF\tFrankfurt Main\t50.027\t8.558\t364\t07 4000 asphalt",
  "A\tDE-0123\tDonaueschingen-Villingen an der langen Lahn\t50.272\t8.630\t384\t08 850 asphalt",
  "A\tEDKB\tBonn-Hangelar\t50.769\t7.164\t197\t11 800 asphalt",
  "",
].join("\n");

for (const [device, settings] of Object.entries({ PC, PHONE })) {
  browserTest(
    `a flight without an alternate has some nearby: ${device}`,
    settings,
    async ({ page, url }) => {
      await page.route("**/airports.txt", (request) =>
        request.fulfill({ body: AROUND, contentType: "text/plain" }),
      );
      const near = card(page).locator(".nearby li");
      const words = async () => {
        await unfold(page, "fuel");
        return Promise.all((await near.all()).map(textOf));
      };

      await fly(page, url);
      const [first, second, ...others] = await words();
      assert.deepEqual(others, []);
      assert.match(
        first,
        /^EDDF Frankfurt Main 4 NM .*29\.5 L above the minimum .*3,\d\d0 m of runway left$/,
      );
      assert.match(
        second,
        /^DE-0123 Donaueschingen.* 18 NM .*26\.\d L above the minimum .* m of runway left, tight$/,
      );
      assert.equal(await near.first().locator(".ok").count(), 1);
      assert.equal(await near.first().locator(".dot").count(), 0);
      assert.equal(await near.last().locator(".dot.amber").count(), 1);

      // Beside each other, each figure as high as its neighbour's.
      for (const width of [settings.viewport.width, 320, 280]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        await unfold(page, "fuel");
        assert.deepEqual(await faults(page, { touch: settings.isMobile }), []);
        const tops = await near.evaluateAll((all) =>
          all.map((one) => one.lastElementChild.getBoundingClientRect().top),
        );
        assert.equal(tops[0], tops[1], `${width} px`);
      }
      await page.setViewportSize(settings.viewport);

      // Enough for the flight, but not for going on as far as that.
      await fly(page, url, [tank(46)]);
      assert.match((await words())[1], /\d\.\d L below the minimum/);
      assert.equal(await near.last().locator(".dot.amber").count(), 2);

      // With one planned, and where the fuel doesn't get there, there are none.
      await fly(page, url, [alternate()]);
      assert.deepEqual(await words(), []);
      await fly(page, url, [tank(20)]);
      assert.deepEqual(await words(), []);
    },
  );
}

browserTest(
  "the fuel needed is the sum of its lines, and what is over the rest",
  PC,
  async ({ page, url }) => {
    const adds = async (what) => {
      const lines = await card(page)
        .locator(".rows li:not(.how, .none)")
        .evaluateAll((all) =>
          all.map(({ firstChild, lastChild }) => [
            firstChild.textContent,
            Math.round(Number.parseFloat(lastChild.textContent) * 10),
          ]),
        );
      const [[, usable], [, minimum]] = [lines.pop(), lines.pop()];
      const sum = lines.reduce((total, [, tenths]) => total + tenths, 0);
      assert.equal(sum, minimum, `${what}: ${JSON.stringify(lines)}`);
      const [, spare] = /(\d+\.\d) L (?:above|below)/.exec(await verdict(page));
      const over = Math.round(Number(spare) * 10);
      assert.equal(Math.abs(usable - minimum), over, what);
      return lines.map(([name]) => name);
    };
    await fly(page, url, [alternate(), FINAL]);
    const altitudes = page.locator(".hero").getByRole("radio", { name: / ft/ });
    const count = await altitudes.count();
    assert.ok(count > 3);
    for (let i = 0; i < count; i++) {
      await altitudes.nth(i).click();
      assert.deepEqual(await adds(String(i)), [
        "Taxi",
        "Trip",
        "Diversion to EDKB",
        "Holding",
        "Landing",
        "Contingency",
        "Final reserve",
      ]);
    }
    await fly(page, url, [tank(24.1), has("TaxiFuel", 0)]);
    assert.equal((await adds("short, without taxiing"))[0], "Trip");
  },
);

browserTest(
  "fuel that isn't enough says so above, on its card and with each choice",
  PC,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL]);
    assert.match(
      await answers(page),
      /landing 46\.9 L for 2 h 49 min 11\.1 L above minimum Takeoff/,
    );
    assert.equal(await mark(page).count(), 0);
    assert.equal(
      await verdict(page),
      "Enough, 11.1 L above the minimum Covers the trip, the way to EDKB " +
        "and the reserves.",
    );
    assert.equal(
      await textOf(card(page).locator(".how")),
      "Bonn-Hangelar, 74 NM at 4,500 ft, with its climb, which SkyDemon leaves out",
    );
    assert.equal(await card(page).locator(".lack").count(), 0);
    const covered = {
      Taxi: "taxi",
      Trip: "used",
      "Diversion to EDKB": "onto",
      Holding: "rest",
      Landing: "rest",
      Contingency: "rest",
      "Final reserve": "rest",
    };
    assert.deepEqual(await keys(page), covered);

    await fly(page, url, [alternate(), FINAL, tank(60.3)]);
    assert.match(await answers(page), /for 1 h 59 min 2\.6 L below minimum/);
    assert.equal(await mark(page).count(), 1);
    assert.equal(
      await verdict(page),
      "2.6 L below the minimum Covers all but part of the final reserve.",
    );
    await act(page, "load-fuel").waitFor();
    // Up to the line the fuel ends in, all are covered.
    assert.deepEqual(await keys(page), {
      ...covered,
      "Final reserve": "rest partly",
    });
    // One altitude takes more of it, another less.
    assert.match(
      await row(page, "7,500 ft").textContent(),
      /6\.1 L below minimum/,
    );
    await row(page, "2,500 ft").click();
    assert.match(await verdict(page), /^0\.8 L below the minimum/);
    // The bar's last part is what is missing.
    const [bar, lack] = await Promise.all(
      [".gauge", ".gauge .lack"].map((one) =>
        card(page).locator(one).boundingBox(),
      ),
    );
    assert.ok(Math.abs(bar.x + bar.width - lack.x - lack.width) < 1);
    assert.ok(lack.width > 2 && lack.width < bar.width / 20);

    await fly(page, url, [alternate(), FINAL, tank(43)]);
    assert.match(await verdict(page), /but not all of the holding\.$/);
    assert.deepEqual(await keys(page), {
      ...covered,
      Holding: "rest partly",
      Landing: "lack",
      Contingency: "lack",
      "Final reserve": "lack",
    });
  },
);

browserTest(
  "fuel that doesn't get there is short of the trip first",
  PC,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL, tank(24)]);
    assert.match(
      await answers(page),
      /landing 0 L 3\.1 L short 38\.9 L below minimum Takeoff/,
    );
    // One dot for one thing.
    assert.equal(await mark(page).count(), 1);
    assert.equal(
      await verdict(page),
      "3.1 L short for the trip Empty after 29 min, 23 NM before EDFE. " +
        "38.9 L below the minimum.",
    );
  },
);

browserTest(
  "a choice with more faults has no other say less of its one",
  { ...PC, viewport: { width: 1280, height: 900 } },
  async ({ page, url }) => {
    const faulty = [tank(24), load("Baggage", 400), load("Pilot", 200)];
    await fly(
      page,
      url,
      [alternate(), tank(24)],
      await fileWith("EDKB-EDFE north.flightplan", alternate(), tank(56)),
      await fileWith("EDKB-EDFE Rhine.flightplan", ...faulty),
    );
    await ask(page, "route");
    const said = (name) => row(page, name).textContent();
    assert.match(await said("EDKB-EDFE"), /3\.1 L short/);
    assert.match(await said("north"), /2\.2 L below min/);
    assert.match(await said("Rhine"), /4\.5 L short, over, aft/);
    // Where that has no room, the others have as much as it takes.
    await page.setViewportSize({ width: 768, height: 1024 });
    await settled(page);
    assert.match(await said("Rhine"), /short, 2 more/);
    assert.match(await said("EDKB-EDFE"), /3\.1 L short/);
    assert.match(await said("north"), /below min\./);
  },
);

browserTest(
  "a name beside figures has the hyphen it has elsewhere",
  PC,
  async ({ page, url }) => {
    const other = (text) => text.replaceAll('"Front Passenger"', '"Co-Pilot"');
    await fly(page, url, [alternate(), other]);
    const names = page.getByText(/^(Bonn-Hangelar|Co-Pilot)$/);
    const wide = await names
      .locator("visible=true")
      .evaluateAll((all) =>
        all.map((one) => [
          one.textContent,
          getComputedStyle(one).fontVariantNumeric,
        ]),
      );
    assert.deepEqual([...new Set(wide.map(String))].sort(), [
      "Bonn-Hangelar,normal",
      "Co-Pilot,normal",
    ]);
  },
);

browserTest(
  "little stands only for fuel that lasts for some minutes",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL, tank(60.3)]);
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const words = await textOf(page.locator(".hero"));
      assert.match(words, /⊗\s*(\d+\.\d L )?below/);
      assert.doesNotMatch(words, /little/);
    }
  },
);

browserTest(
  "less than the rule's final reserve is marked, which is more at night",
  PHONE,
  async ({ page, url }) => {
    const few = [has("HoldingMinutes", 0), tank(37)];
    const rule = page.locator(".rule");
    await fly(page, url, few);
    assert.match(await answers(page), /Left at landing [\d.]+ L for 3\d min/);
    assert.equal(await rule.count(), 0);

    // Its time counts a second in ten millions: seven hours later.
    const night = (text) =>
      text.replace(/Time="134264376\d+"/, 'Time="134264628000000000"');
    await fly(page, url, [...few, night]);
    assert.match(await answers(page), /only for 3\d min/);
    await unfold(page, "fuel");
    assert.match(
      await textOf(rule),
      /^3\d min left at landing: the rule is 45 min at night\.$/,
    );
    await settled(page);
    assert.deepEqual(await faults(page), []);
  },
);

browserTest(
  "a route less is known of than of the others says so",
  PC,
  async ({ page, url }) => {
    await fly(
      page,
      url,
      [alternate(), tank(45)],
      await fileWith(
        "EDKB-EDFE Rhine.flightplan",
        alternate("nowhere"),
        tank(60),
      ),
      await fileWith(
        "EDKB-EDFE north.flightplan",
        alternate(),
        tank(66),
        has("HoldingMinutes", 0),
      ),
    );
    await ask(page, "route");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const said = (name) => row(page, name).textContent();
      assert.match(await said("EDKB-EDFE"), /⊗\s*(\d+\.\d L )?below/);
      assert.match(await said("Rhine"), /○\s*(without alternate|unclear)/);
      await row(page, "Rhine, .*without alternate").waitFor();
      assert.deepEqual(await faults(page, { touch: width < 700 }), []);
    }
  },
);

browserTest(
  "without a reserve in SkyDemon enough isn't called enough",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, [has("HoldingMinutes", 0)]);
    assert.equal(await fuelTile(page), "Fuel: No reserve is set");
    assert.match(
      await verdict(page),
      /^No reserve is set Covers the trip\. SkyDemon has no holding time/,
    );
  },
);

browserTest(
  "a screen reader hears the units that a phone leaves out",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL, tank(60.3)]);
    const heard = async () => {
      await settled(page);
      const all = await page.locator(".nums .sr:visible").allInnerTexts();
      return all.map((words) => words.replace(/\s+/g, " ").trim());
    };
    // The narrowest have no room for the weight's either.
    for (const [width, ...words] of [
      [390, "2.6 L below minimum"],
      [320, "2.6 L below minimum", "kg"],
    ]) {
      await page.setViewportSize({ width, height: 844 });
      assert.deepEqual(await heard(), words);
    }
    // Nor for the tenths of much, or for the longest unit.
    await page.setViewportSize({ width: 390, height: 844 });
    await fly(page, url, STATES["far below the minimum"]);
    assert.match(await seen(page), /^1\d\d below min\.$/);
    assert.match((await heard()).join(), /^1\d\d\.\d L below minimum$/);
    await fly(page, url, STATES["far short of the trip in imperial gallons"]);
    assert.match(await seen(page), /^1\d\.\d short$/);
    assert.match((await heard()).join(), /^1\d\.\d imp gal short$/);
  },
);

/** What stands below the fuel left on a phone, as it is seen. */
const seen = (page) =>
  page.locator(".nums .num:nth-child(2) .s").evaluateAll((all) =>
    all
      .map(
        (line) => (line.querySelector("span[aria-hidden]") ?? line).textContent,
      )
      .join(" ")
      .replace(/\s+/g, " ")
      .trim(),
  );

/** What a phone's tile says of the fuel aloud, once it has a ring. */
const fuelTile = (page) =>
  page
    .locator('[data-do="tile-fuel"]:has(.dot.open)')
    .getAttribute("aria-label");

const alternateFact = (page) => textOf(page.locator(".head .alternate"));

for (const [device, settings] of [
  ["a phone", PHONE],
  ["a PC", PC],
]) {
  browserTest(
    `the alternate stands beside the flight's facts on ${device}`,
    settings,
    async ({ page, url }) => {
      if (settings.isMobile) {
        await page.setViewportSize({ width: 430, height: 844 });
      }
      await fly(page, url, [alternate()]);
      assert.match(
        await alternateFact(page),
        /^Alternate EDKB Bonn-Hangelar, 74 NM, 41 min, 12\.9 L$/,
      );
      // It is in the first screen, and above what it is weighed with.
      const [fact, hero] = await Promise.all(
        [".head .alternate", ".hero"].map((one) =>
          page.locator(one).boundingBox(),
        ),
      );
      assert.ok(fact.y + fact.height < hero.y);

      // A name that doesn't fit is on the card alone.
      await page.setViewportSize({ width: 320, height: 844 });
      await settled(page);
      assert.equal(
        await alternateFact(page),
        "Alternate EDKB, 74 NM, 41 min, 12.9 L",
      );
      await page.setViewportSize(settings.viewport);

      // One without a code has its position, and the rest where a line has
      // room for it, else on the card.
      await fly(page, url, [alternate("N500000.00 E0075600.00")]);
      for (const [width, more] of [
        [settings.viewport.width, settings.isMobile ? "" : ", 17 min, 6.1 L"],
        [320, ""],
      ]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        assert.equal(
          await alternateFact(page),
          `Alternate N500000.00 E0075600.00, 27 NM${more}`,
        );
      }
      await page.setViewportSize(settings.viewport);

      await fly(page, url);
      assert.equal(await page.locator(".alternate").count(), 0);
      const none = card(page).locator(".none");
      await unfold(page, "fuel");
      assert.equal(await textOf(none), "Diversion no alternate planned");

      // One that can't be read is missing in the verdict, too.
      await fly(page, url, [alternate("nowhere")]);
      await unfold(page, "fuel");
      assert.equal(await textOf(none), "Diversion not counted");
      if (settings.isMobile) {
        assert.match(
          await fuelTile(page),
          /^Fuel: Enough without the alternate/,
        );
      } else {
        assert.match(await answers(page), / without alternate Takeoff/);
      }
      assert.equal(
        await verdict(page),
        "Enough without the alternate, 30.9 L above Covers the trip and the " +
          "reserves, but the way to the alternate isn't counted.",
      );
      assert.match(await limitsOf(page), /\bNot counted: alternate, circuit\./);
    },
  );
}

browserTest(
  "enough without the climb isn't just enough",
  PC,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), noClimb]);
    assert.match(await answers(page), / without climb Takeoff/);
    assert.match(
      await verdict(page),
      /^Enough without its climb, \d+\.\d L above Covers .*, but the climb isn't counted\.$/,
    );
    assert.equal(await card(page).locator(".verdict .dot.open").count(), 1);
    assert.match(await limitsOf(page), /\bNot counted: climb, circuit\./);
    assert.equal(
      await textOf(card(page).locator(".how")),
      "Bonn-Hangelar, 74 NM at 4,500 ft",
    );
    // One without a ceiling, or without the way down, has its climb.
    for (const less of [
      has("ServiceCeiling", 0),
      (text) => text.replace(/<DescentProfile[^>]*\/>/, ""),
    ]) {
      await fly(page, url, [alternate(), less]);
      assert.match(await verdict(page), /^Enough, /);
      assert.match(
        await textOf(card(page).locator(".how")),
        /, with its climb, which SkyDemon leaves out$/,
      );
    }
  },
);

browserTest(
  "enough of fuel the route doesn't have says of which",
  PC,
  async ({ page, url }) => {
    const none = (text) => text.replace(/PlannedFuel="[^"]*"/, "");
    const empty = [none, tank(0), load("Auxiliary Fuel Tank", 0)];
    const noDefault = (text) =>
      text.replace(/(FuelLoadingPoint[^>]*DefaultValue=")[^"]*/g, "$10");
    for (const [changes, brief, name] of [
      [[], "with usual fuel", "its usual fuel"],
      [[noDefault], "with full tanks", "full tanks"],
    ]) {
      await fly(page, url, [...empty, ...changes], CESSNA);
      assert.ok((await answers(page)).includes(` ${brief} Takeoff`));
      assert.match(
        await verdict(page),
        new RegExp(`^Enough with ${name}, \\d+\\.\\d L above Covers the`),
      );
      assert.equal(await card(page).locator(".verdict .dot.open").count(), 1);
    }
    // Of another aircraft its line says it, above the figure.
    await ask(page, "aircraft");
    await row(page, "D-EYYY").click();
    assert.match(await textOf(page.locator(".craft")), /, usual fuel/);
    assert.match(await answers(page), /\d L above minimum Takeoff/);
    assert.match(await verdict(page), /^Enough with its usual fuel, /);
  },
);

/** SimBrief's plan of the tests as a file, with changes. */
async function planWith(change) {
  const { body } = await answerOf("internal/webplan/testdata/simbrief.json");
  const plan = JSON.parse(body.toString());
  change(plan);
  return {
    name: "plan.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(plan)),
  };
}

for (const [device, settings] of [
  ["a phone", PHONE],
  ["a PC", PC],
]) {
  browserTest(
    `a SimBrief plan says what its fuel is without on ${device}`,
    settings,
    async ({ page, url }) => {
      await dateIs(page.context(), NOW);
      const show = async (change) => {
        await visitAnew(page, url);
        await open(page, await planWith(change), await exampleFile(DA40));
        await page.locator(".facts").waitFor();
        await settled(page);
      };
      await show(withUntoldSID);
      assert.match(
        await alternateFact(page),
        /^Alternate EDFM, 30 NM, 17 min, 6\.0 L by SimBrief$/,
      );
      if (settings.isMobile) {
        assert.equal(await fuelTile(page), "Fuel: not checked");
      } else {
        assert.match(await answers(page), /3 h 01 min without SID Takeoff/);
      }
      assert.match(
        await allOf(card(page)),
        /The way of the SID isn't counted\./,
      );
      // It stands above, and once.
      assert.doesNotMatch(await allOf(card(page)), /Alternate/);
      assert.match(
        await limitsOf(page),
        /\bNot counted: reserve, SID, circuit, alternate EDFM\./,
      );
      assert.doesNotMatch(await allOf(card(page)), /[Ee]nough/);
      // Beside SimBrief's own figures, too, and beside a smaller title.
      for (const width of settings.isMobile ? [390] : [1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const tops = await page
          .locator(".nums .num:nth-child(2) > *")
          .evaluateAll((all) => all.map((one) => one.getClientRects()[0].top));
        assert.deepEqual(
          tops,
          [...tops].sort((a, b) => a - b),
          `${width} px`,
        );
      }
      assert.deepEqual(await faults(page, { touch: settings.isMobile }), []);

      await show((plan) => {
        delete plan.alternate;
      });
      assert.equal(await page.locator(".alternate").count(), 0);
      assert.doesNotMatch(await answers(page), /SID/);
      assert.match(await allOf(card(page)), /No alternate planned\./);

      // One whose points it has is counted.
      await show(withSID);
      assert.doesNotMatch(await answers(page), /SID/);
      assert.doesNotMatch(await allOf(card(page)), /SID/);
      assert.match(
        await limitsOf(page),
        /\bNot counted: reserve, circuit, alternate EDFM\./,
      );

      // Where the line above has no room for all of it, the card has it.
      const seen = new Set();
      for (const width of [280, 320, 390, 820, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const isCut = await page
          .locator(".head .alternate")
          .evaluate((one) => /short|least/.test(one.className));
        assert.equal(
          / Alternate EDFM.*, 30 NM on: SimBrief plans 17 min and 6\.0 L there\./.test(
            await allOf(card(page)),
          ),
          isCut,
          `${width} px`,
        );
        seen.add(isCut);
      }
      assert.equal(seen.size, 2);
    },
  );
}

/** An IFR plan with a SID. */
const withSID = ({ atc, navlog }) => {
  atc.flight_rules = "I";
  const [, first, second] = navlog.fix;
  for (const fix of [first, second]) {
    Object.assign(fix, { via_airway: "KUMI3G", is_sid_star: "1" });
  }
};

/** The same with a point of too long an ident, so that the SID isn't counted. */
const withUntoldSID = (plan) => {
  withSID(plan);
  plan.navlog.fix[1].ident = "SGBIIIIII";
};

browserTest(
  "the file made of a SimBrief plan isn't enough without its SID and STAR",
  PC,
  async ({ page, url }) => {
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await open(page, await planWith(withSID), await exampleFile(DA40));
    await page.locator(".facts").waitFor();
    const { name, text } = await savedBy(page, () => tap(page, "save-file"));
    assert.match(name, /\(SimBrief, sim only\)/);

    await visitAnew(page, url);
    const buffer = Buffer.from(text);
    await open(page, { name, mimeType: "application/xml", buffer });
    await page.locator(".facts").waitFor();
    await settled(page);
    assert.match(await answers(page), /3 h 01 min without SID\/STAR Takeoff/);
    assert.match(
      await verdict(page),
      /^Enough without SID\/STAR, 2\d\.\d L above Covers .*, but the way of a SID and a STAR isn't counted\.$/,
    );
    assert.equal(await card(page).locator(".verdict .dot.open").count(), 1);
    assert.match(await limitsOf(page), /\bNot counted: SID\/STAR, circuit\./);
    await page
      .getByText(/^This route was made of a SimBrief plan: if that had/)
      .waitFor();
  },
);

browserTest(
  "SimBrief's fuel to the alternate isn't told of another aircraft",
  PC,
  async ({ page, url }) => {
    await dateIs(page.context(), NOW);
    await page.goto(url);
    await open(page, await planWith(withSID), ...[DA40, CESSNA]);
    await page.locator(".facts").waitFor();
    assert.match(await alternateFact(page), /, 17 min, 6\.0 L by SimBrief$/);
    await ask(page, "aircraft");
    await row(page, "D-EYYY").click();
    assert.equal(await alternateFact(page), "Alternate EDFM, 30 NM");
    assert.doesNotMatch(await allOf(card(page)), /Alternate/);
  },
);

/** The states whose words are the longest, or stand closest. */
const STATES = {
  enough: [alternate(), FINAL],
  "short of the holding": [alternate(), FINAL, tank(43)],
  "short of the trip": [alternate(), FINAL, tank(24)],
  "without a reserve": [alternate(), has("HoldingMinutes", 0)],
  "to a position far away": [alternate("N430000.00 E0020000.00")],
  "without the alternate": [alternate("nowhere")],
  "short in US gallons": [alternate(), FINAL, shownIn("USGallons"), tank(60)],
  "far short in US gallons": [
    alternate("N430000.00 E0020000.00"),
    shownIn("USGallons"),
    tank(43),
  ],
  "far short": [alternate("N430000.00 E0020000.00"), tank(40)],
  "far below the minimum": [has("HoldingMinutes", 800)],
  "far below the minimum in pounds": [has("HoldingMinutes", 800), ...IN_POUNDS],
  "a flight of hours": [
    alternate(),
    FINAL,
    tank(60),
    (text) => text.replace(/( Airspeed=")\d+/g, "$125"),
  ],
  "with a figure of three digits": [alternate(), FINAL, tank(116)],
  "in pounds": [alternate(), FINAL, ...IN_POUNDS],
  "a flight of hours in imperial gallons": [
    alternate(),
    FINAL,
    shownIn("ImperialGallons"),
    (text) => text.replace(/( Airspeed=")\d+/g, "$125"),
  ],
  "short in imperial gallons": [
    alternate(),
    FINAL,
    shownIn("ImperialGallons"),
    tank(43),
  ],
  "short of the trip in imperial gallons": [
    shownIn("ImperialGallons"),
    tank(20),
  ],
  "far short of the trip in imperial gallons": [
    shownIn("ImperialGallons"),
    has("TaxiFuel", 60),
    tank(20),
  ],
};

// In tests of their own, each with half of the states: more in one come near a
// test's limit on a busy PC.
for (const [device, settings, widths, half] of [
  ["a small phone", PHONE, [195, 320, 348, 359]],
  ["a phone", PHONE, [360, 390, 430]],
  ["a tablet", PC, [744, 768, 1024]],
  ["a PC", PC, [1160, 1180, 1440]],
].flatMap((one) => [0, 1].map((half) => [...one, half]))) {
  browserTest(
    `every verdict on the fuel has room on ${device}, half ${half + 1} of 2`,
    settings,
    async ({ page, url }) => {
      await dateIs(page.context(), NOW);
      const states = Object.entries(STATES).filter((_, i) => i % 2 === half);
      for (const [state, changes] of states) {
        await page.setViewportSize({ width: widths[0], height: 844 });
        await fly(page, url, changes);
        for (const width of widths) {
          await page.setViewportSize({ width, height: 844 });
          await settled(page);
          const at = `${state}, ${width} px`;
          assert.ok(width < 272 || (await gapOf(page, width < 700)) >= 8, at);
          assert.deepEqual(await brokenIn(page, ".rows.parts li"), [], at);
          for (const colorScheme of ["dark", "light"]) {
            await page.emulateMedia({ colorScheme });
            await settled(page);
            assert.deepEqual(
              await faults(page, { touch: settings.isMobile }),
              [],
              `${state}, ${width} px, ${colorScheme}`,
            );
          }
        }
      }
    },
  );
}

/**
 * How far the words below what is left stand from those below the weight, px:
 * closer, or in lines that wrap on a phone, they would read on in them. All
 * digits are the widest meanwhile, as another flight's may be.
 */
const gapOf = (page, isPhone) =>
  page
    .locator(".nums .num:nth-child(n + 2)")
    .evaluateAll(([left, weight], oneLine) => {
      const texts = [];
      const walker = document.createTreeWalker(left.parentElement, 4);
      while (walker.nextNode()) {
        texts.push([walker.currentNode, walker.currentNode.data]);
      }
      for (const [text, was] of texts) {
        text.data = was.replace(/\d/g, "8");
      }
      const boxes = (answer) =>
        [...answer.querySelectorAll(".s")].map((one) => {
          const range = document.createRange();
          range.selectNodeContents(one);
          const shown = one.querySelector("span[aria-hidden]");
          if (shown) {
            range.setEndAfter(shown);
          }
          const rows = [...range.getClientRects()].filter(
            ({ width }) => width > 1,
          );
          const tops = rows.map(({ top, height }) => top + height / 2);
          const isWrapped = Math.max(...tops) - Math.min(...tops) > 6;
          return isWrapped && oneLine ? null : range.getBoundingClientRect();
        });
      const [mine, others] = [boxes(left), boxes(weight)];
      for (const [text, was] of texts) {
        text.data = was;
      }
      return [...mine, ...others].includes(null)
        ? -1
        : Math.min(...others.map((box) => box.left)) -
            Math.max(...mine.map((box) => box.right));
    }, isPhone);

/** The words that are broken within, of what matches. */
const brokenIn = (page, selector) =>
  page.locator(selector).evaluateAll((all) =>
    all.flatMap((one) => {
      const walker = document.createTreeWalker(one, 4);
      const broken = [];
      while (walker.nextNode()) {
        for (const { index, 0: word } of walker.currentNode.data.matchAll(
          /[\p{L}\d]+/gu,
        )) {
          const range = document.createRange();
          range.setStart(walker.currentNode, index);
          range.setEnd(walker.currentNode, index + word.length);
          const tops = [...range.getClientRects()].map(({ top }) => top);
          if (Math.max(...tops) - Math.min(...tops) > 6) {
            broken.push(word);
          }
        }
      }
      return broken;
    }),
  );

/** What a trip's line says, without the words that only keep its room. */
const both = (page) =>
  page.locator("p.both").evaluate((line) => {
    const said = line.querySelector(".longest")?.previousElementSibling;
    return (said ?? line).textContent.replace(/\s+/g, " ").trim();
  });
/**
 * What that says of single flights, "" for nothing: a phone has it in the place
 * of what is left.
 */
const wrongOf = async (page) => {
  const said = await both(page);
  const long = /without refuelling(?:, (.*))?$/.exec(said);
  return long
    ? (long[1] ?? "")
    : (/ min, (flights? .*)$/.exec(said)?.[1] ?? "");
};
const second = (page) => page.locator(".leg").nth(1).click();
const altitudesOf = (page) =>
  page.locator(".hero").getByRole("radio", { name: / ft/ });

browserTest(
  "a later flight has its own fuel, and beside it that without refuelling",
  PC,
  async ({ page, url }) => {
    const back = await fileWith(BACK, has("FinalReserveMinutes", 45));
    await fly(page, url, [], back);
    const line =
      /25\.4 L left without refuelling, flight 2: 1\.0 L below minimum$/;
    assert.match(await both(page), line);
    // The first goes on with nothing.
    assert.equal(
      await verdict(page),
      "Enough, 30.9 L above the minimum Covers the trip and the reserves.",
    );

    await second(page);
    assert.match(await both(page), line);
    assert.match(
      await answers(page),
      /landing 46\.5 L for 2 h 47 min 20\.1 L above minimum Takeoff/,
    );
    assert.equal(
      await verdict(page),
      "Enough, 20.1 L above the minimum Covers the trip and the reserves. " +
        "Without refuelling after EDKB-EDFE: 1.0 L below the minimum.",
    );
    assert.equal(await card(page).locator(".verdict .dot").count(), 1);
    const all = await allOf(card(page));
    assert.match(all, /Usable 18\.0 gal 68\.0 L/);
    assert.match(all, /74\.0 L in the tanks, 6\.0 L of it unusable\./);
    // Nor are the alternates nearby sure by its own file's fuel.
    assert.equal(await card(page).locator(".nearby .ok").count(), 0);
    assert.equal(await card(page).locator(".nearby .dot.open").count(), 1);
    // Lower it takes less, and is enough.
    await row(page, "3,500 ft").click();
    assert.match(await both(page), /L left without refuelling$/);
    assert.match(
      await verdict(page),
      /Without refuelling after EDKB-EDFE: 0\.\d L above the minimum\.$/,
    );
    assert.equal(await card(page).locator(".verdict .dot").count(), 0);
  },
);

browserTest(
  "a later flight whose own fuel is short is never enough",
  PC,
  async ({ page, url }) => {
    await fly(page, url, [], await fileWith(BACK, tank(20)));
    await second(page);
    assert.match(
      await answers(page),
      /landing 0 L 7\.5 L short 23\.5 L below minimum Takeoff/,
    );
    assert.equal(
      await verdict(page),
      "7.5 L short for the trip Empty after 14 min, 55 NM before EDKB. " +
        "23.5 L below the minimum. Without refuelling after EDKB-EDFE: " +
        "9.4 L above the minimum.",
    );
    await act(page, "load-fuel").waitFor();
    assert.match(await row(page, "5,500 ft").textContent(), /7\.5 L short/);
  },
);

browserTest(
  "a trip's line names every flight that is short, and moves nothing",
  PC,
  async ({ page, url }) => {
    const long = [has("HoldingMinutes", 60), has("FinalReserveMinutes", 45)];
    const far = alternate("N484607.54 E0070950.15");
    await fly(
      page,
      url,
      [...long, far, tank(70)],
      await fileWith(BACK, ...long),
    );
    assert.match(
      await both(page),
      /without refuelling, flights 1 and 2 below minimum$/,
    );
    await fly(
      page,
      url,
      [],
      await fileWith(BACK, has("FinalReserveMinutes", 45)),
    );
    await second(page);
    for (const width of [320, 360, 768, 1024, 1100, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const altitudes = altitudesOf(page);
      const seen = { tops: new Set(), lines: new Set() };
      for (let i = 0; i < (await altitudes.count()); i++) {
        await altitudes.nth(i).click();
        await settled(page);
        const { top } = await page.locator(".hero").evaluate((hero) => ({
          top: hero.getBoundingClientRect().top + window.scrollY,
        }));
        seen.tops.add(Math.round(top));
        seen.lines.add(/flight 2/.test(await both(page)));
      }
      assert.equal(seen.lines.size, 2, `${width} px: the words stay`);
      assert.deepEqual([...seen.tops].length, 1, `${width} px`);
    }
  },
);

browserTest(
  "a trip that is short of fuel names its flights, too, and moves nothing",
  PC,
  async ({ page, url }) => {
    const more = has("FinalReserveMinutes", 45);
    await fly(page, url, [more, tank(48)], await fileWith(BACK, more));
    await second(page);
    const goingOn = async () =>
      /Without refuelling after EDKB-EDFE: (.*)$/.exec(await verdict(page))[1];
    for (const width of [320, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const altitudes = altitudesOf(page);
      const [tops, seen] = [new Set(), new Set()];
      for (let i = 0; i < (await altitudes.count()); i++) {
        await altitudes.nth(i).click();
        await settled(page);
        tops.add(
          await page
            .locator(".hero")
            .evaluate((hero) =>
              Math.round(hero.getBoundingClientRect().top + window.scrollY),
            ),
        );
        const line = await both(page);
        assert.match(line, /, flights 1 and 2 below minimum$/);
        const [, by, how] = /(\d+\.\d) L (short|left) without/.exec(line) ?? [];
        if (!how) {
          assert.equal(width, 320);
          continue;
        }
        seen.add(how);
        // Fuel that doesn't get there is short of the trip on the card.
        if (how === "short") {
          assert.equal(await goingOn(), `${by} L short for the trip.`);
        } else {
          assert.match(await goingOn(), /^\d+\.\d L below the minimum\.$/);
        }
      }
      if (width > 320) {
        assert.deepEqual([...seen].sort(), ["left", "short"], `${width} px`);
      }
      assert.equal(tops.size, 1, `${width} px: ${[...tops]}`);
    }
  },
);

/** All loads of the route, kg, in the order of its places. */
const crew = (...loads) =>
  ["Pilot", "Front Passenger", "Row 1 Left", "Row 1 Right", "Baggage"].map(
    (point, i) => load(point, loads[i]),
  );

/** The arms of the main and of the auxiliary tank, mm. */
const tanksAt =
  (main, aux = main) =>
  (text) => {
    const arms = [main, aux];
    return text.replace(
      /(<FuelLoadingPoint [^>]*LeverArm=")[^"]*/g,
      (_, start) => start + arms.shift(),
    );
  };

/** What its card says of a flight without refuelling, "" for nothing. */
const goesOn = async (page) => {
  const all = await page.locator(".card.kg .fine").allTextContents();
  const start = "Without refuelling after EDKB-EDFE: ";
  const said = all.map((words) => words.replaceAll("\u00a0", " "));
  return (
    said.find((words) => words.startsWith(start))?.slice(start.length) ?? ""
  );
};

/** The dots before that. */
const marksOf = (page) =>
  page
    .locator(".kg .fine", { hasText: "Without refuelling" })
    .locator(".dot")
    .evaluateAll((all) => all.map((one) => one.className));

const FULLER = load("Auxiliary Fuel Tank", 74);
/** Half of the fuel ahead of the people, and half of it behind them. */
const APART = [tank(37), load("Auxiliary Fuel Tank", 37), tanksAt(2200, 3060)];

/** Flights back that are within their limits with the fuel of their file. */
const GOING_ON = {
  "all is well": {
    line: "",
    kg: "1,032 kg, balance inside, 24 mm from the forward limit.",
  },
  // How far that is out of the balance limits, too, isn't told twice.
  "too heavy": {
    there: [FULLER],
    back: crew(90, 85, 40, 40, 12),
    line: "flight 2: 41 kg over maximum",
    kg: "1,191 kg, 41 kg over the maximum.",
    marks: ["dot red"],
  },
  "too far aft at the landing": {
    back: [...crew(75, 0, 80, 83, 0), tanksAt(2300)],
    line: "flight 2: 1 mm too far aft",
    kg: "1,100 kg, balance 1 mm too far aft.",
    marks: ["dot red"],
  },
  "too far aft later": {
    back: [...crew(75, 0, 80, 80, 0), tanksAt(2300)],
    line: "",
    kg: "1,097 kg, balance inside to landing, too far aft once less than 18.3 L are left.",
    marks: ["dot open"],
  },
  "depending on the tanks": {
    there: APART,
    back: [...crew(80, 0, 118, 0, 12), ...APART],
    line: "flight 2: balance unsure",
    kg: "1,072 kg, balance depends on which tank is used first, at worst 3 mm too far aft.",
    marks: ["dot amber"],
  },
  "no fuel left": {
    there: [tank(24)],
    line: "flights 1 and 2 below minimum",
    kg: "no fuel left.",
  },
};

browserTest(
  "a later flight has its weight and balance without refuelling, too",
  PC,
  async ({ page, url }) => {
    for (const [name, one] of Object.entries(GOING_ON)) {
      const { there = [], back = [], line, kg, marks = [] } = one;
      await fly(page, url, there, await fileWith(BACK, ...back));
      assert.equal(await goesOn(page), "", `${name}: the first`);
      await second(page);
      await settled(page);
      assert.match(await answers(page), /balance inside/, name);
      assert.equal(await wrongOf(page), line, name);
      assert.equal(await goesOn(page), kg, name);
      assert.deepEqual(await marksOf(page), marks, name);
    }
  },
);

/** Where the drawing and the figures of the balance are on their card, px. */
const placesOf = (page) =>
  page.locator(".card.kg").evaluate((card) =>
    ["svg", ".rows"]
      .map((one) => card.querySelector(one).getBoundingClientRect().top)
      .map((top) => Math.round(top - card.getBoundingClientRect().top))
      .join(" and "),
  );

browserTest(
  "a trip's line names what is out of balance, and moves nothing",
  PC,
  async ({ page, url }) => {
    const back = [...crew(75, 0, 80, 83, 0), tanksAt(2300)];
    for (const [more, ways] of [
      [[], ["", "flight 2: 1 mm too far aft"]],
      [
        [has("FinalReserveMinutes", 45)],
        ["", "flight 2: 0.4 L below minimum", "flight 2: fuel and balance"],
      ],
    ]) {
      await fly(page, url, [], await fileWith(BACK, ...back, ...more));
      await second(page);
      for (const width of [320, 375, 390, 768, 820, 1180, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const altitudes = altitudesOf(page);
        const [tops, seen, places] = [new Set(), new Set(), new Set()];
        for (let i = 0; i < (await altitudes.count()); i++) {
          await altitudes.nth(i).click();
          await settled(page);
          tops.add(
            await page
              .locator(".hero")
              .evaluate((hero) =>
                Math.round(hero.getBoundingClientRect().top + window.scrollY),
              ),
          );
          seen.add(await wrongOf(page));
          places.add(await placesOf(page));
        }
        assert.deepEqual([...seen].sort(), ways, `${width} px`);
        assert.equal(tops.size, 1, `${width} px: ${[...tops]}`);
        // A smaller screen has them folded away.
        if (width >= 1024) {
          assert.equal(places.size, 1, `${width} px: ${[...places]}`);
        }
      }
    }
  },
);

const NORTH = "EDKB-EDFE north.flightplan";

/** A change of a file that adds the routes of others to it. */
async function withRoutesOf(...names) {
  const end = "</PrimaryRoute>";
  const others = await Promise.all(
    names.map(async (name) => {
      const { buffer } = await fileWith(name);
      const [route] = /<PrimaryRoute[^]*<\/PrimaryRoute>/.exec(buffer);
      return route.replaceAll("PrimaryRoute", "Route");
    }),
  );
  return (text) => text.replace(end, end + others.join(""));
}

/** Trips with more than one fault, and what their line says of them. */
const HEAVY = crew(90, 85, 40, 40, 12);
const AFT = [...crew(75, 0, 80, 100, 0), tanksAt(2300)];
const noLimits = (text) => text.replace(/ Envelope="[^"]*"/, "");
const LONG = has("HoldingMinutes", 600);
const FAULTS = {
  "two too heavy": {
    there: [FULLER, ...HEAVY],
    back: HEAVY,
    line: "flights 1 and 2: check weight",
  },
  "two too heavy, without balance limits": {
    there: [FULLER, ...HEAVY, noLimits],
    back: [...HEAVY, noLimits],
    line: "flights 1 and 2: check weight",
  },
  "too heavy and short of fuel": {
    there: [FULLER, ...HEAVY, noLimits],
    back: [...HEAVY, noLimits, LONG],
    line: "flights 1 and 2: fuel and weight",
  },
  "two out of balance": {
    there: AFT,
    back: AFT,
    line: "flights 1 and 2: check balance",
  },
  "one too heavy, one out of balance": {
    there: crew(110, 90, 50, 45, 12),
    back: AFT,
    line: "flights 1 and 2: check loading",
  },
};

browserTest(
  "a trip's line tells a flight that is too heavy from one out of balance",
  PC,
  async ({ page, url }) => {
    for (const [name, { there, back, line }] of Object.entries(FAULTS)) {
      await fly(page, url, there, await fileWith(BACK, ...back));
      assert.equal(await wrongOf(page), line, name);
    }
  },
);

/** A SimBrief plan of the DA40 with four people of 80 kg, there or back. */
const heavyPlan = (isBack) =>
  planWith((plan) => {
    Object.assign(plan.weights, {
      pax_count: "4",
      pax_weight: "80",
      cargo: "0",
      payload: "320",
    });
    plan.fuel.plan_ramp = "50";
    if (!isBack) {
      return;
    }
    [plan.origin, plan.destination] = [plan.destination, plan.origin];
    plan.params.request_id = "100002";
    Object.assign(plan.times, {
      sched_out: "1781974000",
      sched_off: "1781974600",
    });
    const [climbed, over, descent, end] = plan.navlog.fix;
    const at = ({ pos_lat, pos_long }) => ({ pos_lat, pos_long });
    plan.navlog.fix = [
      { ...climbed, ...at(descent) },
      over,
      { ...descent, ...at(climbed) },
      { ...end, ident: plan.destination.icao_code, ...at(plan.destination) },
    ];
  });

browserTest(
  "a trip of SimBrief plans says which is too heavy, balance checked or not",
  PC,
  async ({ page, url }) => {
    for (const change of [(same) => `${same} `, noLimits]) {
      await visitAnew(page, url);
      const plans = [await heavyPlan(false), await heavyPlan(true)];
      await open(page, await changed(DA40, change), ...plans);
      await page.locator(".facts").waitFor();
      await settled(page);
      assert.match(
        await textOf(page.locator(".card.kg")),
        /Balance not checked\./,
      );
      assert.equal(await wrongOf(page), "flights 1 and 2: check weight");
    }
  },
);

browserTest(
  "a longer trip takes no more room for its faults than for lack of fuel",
  PC,
  async ({ page, url }) => {
    for (const more of [
      [BACK, THERE],
      [BACK, THERE, BACK],
      [BACK, THERE, BACK, THERE, BACK],
    ]) {
      await fly(page, url, [await withRoutesOf(...more)]);
      for (const width of [360, 375, 390, 412, 768, 820, 1180, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        // The first keeps the room of a flight that is short.
        const [all, short] = await page.locator(".both").evaluate((line) => {
          const heights = [line.offsetHeight];
          const rooms = [...line.querySelectorAll(".longest")];
          rooms.slice(1).forEach((room) => (room.style.display = "none"));
          heights.push(line.offsetHeight);
          rooms.forEach((room) => (room.style.display = ""));
          return heights;
        });
        assert.equal(all, short, `${more.length + 1} flights, ${width} px`);
      }
    }
    // More than two are counted, as their numbers would take a line more.
    const less = [has("FinalReserveMinutes", 45), tank(30)];
    await fly(page, url, [...less, await withRoutesOf(BACK, THERE)]);
    assert.equal(await wrongOf(page), "3 flights below minimum");
  },
);

/** The numbers of the flights that are open. */
const numbers = async (page) =>
  (await page.locator(".leg .nr").allTextContents()).map((nr) => nr.trim());

browserTest(
  "a flight by another route than its trip's says nothing of refuelling",
  PC,
  async ({ page, url }) => {
    // A day there, back, and there again by another route, in one file.
    await fly(page, url, [await withRoutesOf(BACK, NORTH)]);
    assert.match(await both(page), /^All 3: .*, flight 3: \d+\.\d L below min/);
    assert.deepEqual(await numbers(page), ["1, 3", "2"]);
    assert.doesNotMatch(await verdict(page), /refuelling/);
    await ask(page, "route");
    await page.locator(".fd-option[aria-checked=false]").click();
    assert.match(
      await verdict(page),
      /Without refuelling after EDFE-EDKB: \d+\.\d L /,
    );
  },
);

browserTest(
  "two routes there and one back in a file are flown once each way",
  PC,
  async ({ page, url }) => {
    // The line as planned, and with the other route there.
    const said = async () => {
      assert.deepEqual(await numbers(page), ["1", "2"]);
      const planned = await both(page);
      await ask(page, "route");
      await page.locator(".fd-option[aria-checked=false]").click();
      return [planned, await both(page)];
    };
    await fly(page, url, [await withRoutesOf(NORTH, BACK)]);
    const inOne = await said();
    assert.match(inOne[0], /^Both: 1 h 2\d min, /);
    assert.notEqual(inOne[1], inOne[0]);
    await fly(page, url, [], await fileWith(NORTH), await fileWith(BACK));
    assert.deepEqual(await said(), inOne);
  },
);

browserTest(
  "without refuelling follows every pick of the trip's flights",
  PC,
  async ({ page, url }) => {
    const more = has("FinalReserveMinutes", 45);
    await fly(page, url, [more], await fileWith(BACK, more), CESSNA);
    await second(page);
    const without = async () =>
      /Without refuelling after EDKB-EDFE: (.*)\.$/.exec(
        await verdict(page),
      )[1];
    const first = await without();
    assert.equal(first, "1.0 L below the minimum");
    await ask(page, "aircraft");
    await row(page, "D-EYYY").click();
    const other = await without();
    assert.notEqual(other, first);
    await row(page, "D-EXXX").click();
    assert.equal(await without(), first);
    // The rows are of the flight's own fuel, whatever was picked before.
    await ask(page, "altitude");
    assert.doesNotMatch(await row(page, "8,500 ft").textContent(), /minimum/);
    assert.match(await answers(page), /20\.1 L above minimum/);
    // Another altitude of the first leaves less for the second.
    await page.locator(".leg").first().click();
    await row(page, "7,500 ft").click();
    await second(page);
    assert.match(await without(), /^2\.\d L below the minimum$/);
  },
);

browserTest(
  "a trip in an aircraft that isn't here has its rows and its card agree",
  PC,
  async ({ page, url }) => {
    // The routes name another one, and one here stands in for it.
    const named = (name) =>
      changed(name, (text) =>
        text.replace(
          /<Aircraft [\s\S]*?<\/Aircraft>/,
          '<AircraftReference Name="Other" Registration="D-EZYX" />',
        ),
      );
    await page.goto(url);
    await open(page, await changed(DA40, has("HoldingMinutes", 510)));
    await page.locator(".air-head").waitFor();
    await goTo(page, "plan");
    await open(page, await named(THERE), await named(BACK));
    const box = page.locator(".need");
    await box.getByRole("button", { name: "D-EXXX" }).click();
    await page.locator(".leg").nth(1).click();
    await settled(page);
    const [below] = /\d+\.\d L below/.exec(await verdict(page));
    assert.ok((await answers(page)).includes(`${below} minimum`));
    assert.match(
      await row(page, "5,500 ft").textContent(),
      new RegExp(`${below.replace(".", "\\.").replace(" ", "\\s")} min`),
    );
    assert.match(await verdict(page), /Without refuelling after EDKB-EDFE: /);
  },
);

/** Adds a made-up forecast. */
async function addWind(page) {
  await tap(page, "wind");
  await page.locator('[data-do="wind"][data-wind="counted"]').waitFor();
  await settled(page);
}

/** Opens the page at a time the forecasts are of. */
const windTest = (name, weather, fn) =>
  browserTest(name, { ...PC, answer: windOf(weather) }, async (given) => {
    await dateIs(given.page.context(), NOW);
    await fn(given);
  });

windTest(
  "the way to the alternate is in the forecast wind, or says it isn't",
  WESTERLY,
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL]);
    await addWind(page);
    assert.match(await answers(page), /10\.5 L above minimum/);
    assert.doesNotMatch(await allOf(card(page)), /still air/);
    assert.match(
      await limitsOf(page),
      /\bNot counted: the last 1,000 ft\. Not checked/,
    );
    // Too far for a forecast. This one is added by a tap, too.
    await setAlways(page, false);
    await fly(page, url, [alternate("N250000.00 W0300000.00")]);
    await addWind(page);
    assert.match(
      await textOf(card(page).locator(".how")),
      /^2,\d+ NM at 4,500 ft, in still air, with its climb/,
    );
  },
);

windTest(
  "an alternate no wind lets it reach leaves what is used and left",
  always(308, 150),
  async ({ page, url }) => {
    await fly(page, url, [alternate(), FINAL]);
    await addWind(page);
    await page
      .getByText(/The wind on the way to the alternate is too strong/)
      .first()
      .waitFor();
    assert.doesNotMatch(await answers(page), /minimum/);
    assert.match(
      await limitsOf(page),
      /\bNot counted: reserve, the last 1,000 ft, alternate EDKB\. Not checked/,
    );
    const all = await allOf(card(page));
    assert.match(all, /At start 68\.0 L 18\.0 gal .* At landing 53\.4 L/);
    // Three hours and more are left, each marked.
    assert.deepEqual(await card(page).locator(".gauge em").allInnerTexts(), [
      "1 h",
      "2 h",
      "3 h",
    ]);
    assert.equal(await act(page, "undo").count(), 0);
  },
);
