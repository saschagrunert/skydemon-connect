/**
 * The METAR and the TAF at each airfield, with this test in metars.eu's place:
 * what is shown of them, when and of whom it is asked for, what they change,
 * and that nothing else does, and nothing moves. How they are read and counted
 * internal/webplan tests.
 */
import assert from "node:assert/strict";
import { dateIs } from "./date.js";
import { FACTS, withFacts } from "./fields.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  answered,
  becomesTrue,
  changed,
  drop,
  goTo,
  open,
  outlast,
  settled,
  showReports,
  sourcesOf,
  tap,
  tappable,
  textOf,
  whoseOf,
} from "./pilot.js";
import {
  BACK,
  DAY,
  FAILED,
  HOUR,
  NOW,
  THERE,
  addWind,
  close,
  leaveAt,
  openSheet,
  sheet,
  until,
  windTest,
} from "./skies.js";
import {
  REPORTS,
  always,
  asksForReport,
  asksForWind,
  reportsOf,
  windOf,
} from "./weather.js";

/** A TAF with another wind than the one from ahead, and with a storm. */
const STORM = {
  ...REPORTS,
  "taf EDDF":
    "TAF AMD EDDF 201245Z 2013/2118 19014G25KT 9999 SCT045 TEMPO 2014/2018 25025G40KT 3000 TSRA BKN025CB BECMG 2018/2020 25008KT",
};

/** What is asked for the example's flight, where the airports' own have some. */
const ASKED = [
  "metar EDDF",
  "metar EDDK",
  "metar EDFE",
  "metar EDKB",
  "taf EDDF",
  "taf EDDK",
  "taf EDFE",
];

const lane = (page, i) => page.locator(".lane").nth(i);
const reports = (page, i) => lane(page, i).locator(".reports");
const summary = (page, i) => reports(page, i).locator("summary");
const line = (page) => page.locator(".reporting");
const says = async (page, i) =>
  // Its facts are chips, with a comma between them for a screen reader.
  (await textOf(lane(page, i))).replace(/ (?=[,.])/g, "");

/** How long the page waits for an answer, ms, see PATIENCE of reports.js. */
const PATIENCE = 5000;

/** Loads the page again without what came so far, nor what it keeps as last. */
async function reloadWithout(page) {
  await page.evaluate(() => {
    addEventListener("pagehide", () => {
      sessionStorage.removeItem("skydemonconnect.planner.reports");
    });
  });
  await page.reload();
}

/** Counts the forecast, and has what comes with it shown. */
async function addAll(page, texts, sky) {
  sky.report = reportsOf(texts);
  await addWind(page);
  await showReports(page);
}

/** Once nothing is asked for any more. */
const quiet = async (page) => {
  await page.waitForTimeout(300);
  await line(page)
    .getByText("Getting METAR and TAF")
    .waitFor({ state: "detached" });
};

windTest(
  "each airfield has its METAR and TAF in words, or those of the next station",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(290, 5));
    await addAll(page, REPORTS, sky);
    assert.match(
      await says(page, 0),
      / 290° 5 kt ICON-D2 5 kt headwind asphalt, level, 15 °C 0 mm 8 kt 18Z ?00Z ?06Z Cologne Bonn \(EDDK\), 6 NM away METAR 13:20Z: 290° 6 kt, 10 km or more, few clouds 4,200 ft, 15 °C, 1018 hPa TAF: 280° 7 kt, 10 km or more, scattered clouds 4,000 ft As sent$/,
    );
    assert.match(
      await says(page, 1),
      / Frankfurt Main \(EDDF\), 4 NM away METAR 13:20Z: .* TAF: 270° 10 kt, 10 km or more, scattered clouds 4,500 ft As sent$/,
    );
    // The fewest that do: EDKB isn't likely to have any, so it is asked for
    // its METAR alone.
    assert.deepEqual([...sky.reports].sort(), ASKED);
    assert.match(
      await sourcesOf(page),
      / METAR and TAF: clouds above ground\. Low cloud, .* A guide: /,
    );
    assert.match(await whoseOf(page), /METAR and TAF NOAA, by metars\.eu /);

    // With the airfield's own nothing says whose they are, as they do.
    sky.report = reportsOf({
      "metar EDFE": "EDFE 201320Z 29006KT CAVOK 15/08 Q1018",
      "taf EDFE": "TAF EDFE 201100Z 2012/2118 28007KT CAVOK",
    });
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await open(page, THERE);
    await addWind(page);
    await showReports(page);
    assert.match(
      await says(page, 1),
      /°C 0 mm 8 kt 18Z ?00Z ?06Z METAR 13:20Z: 290° 6 kt, CAVOK, 15 °C, 1018 hPa TAF: 280° 7 kt, CAVOK As sent$/,
    );
    assert.equal(await reports(page, 0).count(), 0);
  },
);

windTest(
  "a tap, or a key, opens the texts as sent, with what applies marked",
  PC,
  async ({ page, sky }) => {
    await addAll(page, STORM, sky);
    const sent = reports(page, 1).locator(".sent");
    const key = page.locator(".now-key");
    assert.equal(await sent.isVisible(), false);
    assert.equal(await key.isVisible(), false);
    const tops = () =>
      page.evaluate(() =>
        [...document.querySelectorAll(".lane, .reports summary > span")]
          .map((one) => Math.round(one.getBoundingClientRect().top))
          .join(),
      );
    await summary(page, 1).scrollIntoViewIfNeeded();
    const before = await tops();
    await summary(page, 1).click();
    await sent.waitFor();
    // Only what is below it.
    assert.equal(await tops(), before);
    assert.ok(await key.isVisible());
    assert.deepEqual(await sent.locator("p").count(), 2);
    assert.deepEqual(await sent.locator(".now").allTextContents(), [
      "At 14:36Z: TAF AMD EDDF 201245Z 2013/2118 19014G25KT 9999 SCT045",
      "At 14:36Z: TEMPO 2014/2018 25025G40KT 3000 TSRA BKN025CB",
    ]);
    assert.match(
      await textOf(sent),
      /^METAR EDDF 201320Z 26008KT .*NOSIG .* BECMG 2018\/2020 25008KT$|^EDDF 201320Z 26008KT .*NOSIG .* BECMG 2018\/2020 25008KT$/,
    );
    // Not by its colour alone.
    const widths = await sent
      .locator("p:last-child > span")
      .evaluateAll((all) =>
        all.map((one) => getComputedStyle(one).borderLeftWidth),
      );
    assert.deepEqual(widths, ["3px", "3px", "0px"]);

    // It stays open as the page is drawn anew, and the focus on it.
    await summary(page, 1).focus();
    await tap(page, "runway-to");
    await sheet(page).locator(".strip-of").first().click();
    await sheet(page).locator("[data-do=close]").click();
    assert.ok(await sent.isVisible());
    await summary(page, 1).focus();
    await page.keyboard.press("Enter");
    await sent.waitFor({ state: "hidden" });
    assert.equal(await key.isVisible(), false);
    await page.keyboard.press("Enter");
    await sent.waitFor();
    assert.equal(await reports(page, 0).locator(".sent").isVisible(), false);
  },
);

windTest(
  "a worse wind of the TAF counts, by its name, and in each figure",
  { ...PC, forcedColors: "none" },
  async ({ page, sky }) => {
    sky.answer = windOf(always(270, 12));
    sky.report = reportsOf({});
    await addWind(page);
    await quiet(page);
    const leftAt = async (i) => /([\d,]+) m left/.exec(await says(page, i))[1];
    const note = () => textOf(page.locator(".strip-line"));
    const [model, legs, facts] = [
      await leftAt(1),
      await textOf(page.locator(".legs")),
      await textOf(page.locator(".facts")),
    ];
    assert.match(await note(), new RegExp(`left at EDKB, ${model} m at EDFE`));

    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await open(page, THERE);
    await addAll(page, STORM, sky);
    assert.match(
      await says(page, 1),
      / 190° 14 kt, gusts 25 TAF EDDF 4 kt headwind, 13 from the left, 24 in gusts Worse than ICON-D2's 270° 12 kt asphalt, .* TAF: wind as above, .* At times 250° 25 kt, gusts 40, 3 km, thunderstorm with rain, broken CB 2,500 ft/,
    );
    assert.equal(
      await lane(page, 1).locator(".breeze .says .dot.amber").count(),
      1,
    );
    const gust = lane(page, 1).locator(".compass .gust");
    assert.match(await gust.getAttribute("transform"), /^rotate\(190 /);
    const left = await leftAt(1);
    assert.ok(Number(left) < Number(model), `${left}, by the model ${model}`);
    assert.match(await note(), new RegExp(`left at EDKB, ${left} m at EDFE`));
    // The rest stays the model's.
    assert.equal(await textOf(page.locator(".legs")), legs);
    assert.equal(
      await textOf(page.locator(".facts")),
      `${facts}, rain at EDFE`,
    );
    assert.match(await whoseOf(page), /ICON-D2 at the airfields, /);

    // The sheet has the same, and names the wind of a runway that has another.
    await tap(page, "runway-to");
    const pane = sheet(page);
    assert.match(
      await textOf(pane),
      new RegExp(` 190° 14 kt, gusts 25 TAF EDDF .* ${left} m left `),
    );
    const rows = pane.locator(".strip-of");
    assert.match(
      await textOf(rows.filter({ hasText: "08" }).first()),
      /12 kt tailwind, .*in 270° 12 kt ICON-D2/,
    );
    assert.doesNotMatch(
      await textOf(rows.filter({ hasText: "26L" })),
      /ICON-D2|TAF/,
    );
    assert.match(
      await textOf(pane),
      /Each runway counts the worst of ICON-D2, the TAF and a METAR of about that time\./,
    );
  },
);

windTest(
  "the runways tell of a wind that turns around meanwhile",
  PHONE,
  async ({ page, sky }) => {
    sky.answer = windOf(always(200, 5));
    await addAll(
      page,
      {
        "taf EDDK":
          "TAF EDDK 201100Z 2012/2118 14014KT CAVOK BECMG 2013/2016 26020G30KT",
      },
      sky,
    );
    await tap(page, "runway-from");
    const pane = sheet(page);
    const row = (name) => pane.locator(`.strip-of:has([value="${name}"])`);
    await row("11").click();
    assert.match(
      await textOf(pane),
      / 260° 20 kt, gusts 30 TAF EDDK Changes from 140° 14 kt to 260° 20 kt by 16:00Z Runway 11\. You picked it\./,
    );
    // WebKit leaves out the space where a line breaks.
    assert.match(
      await textOf(row("11")),
      /17 kt tailwind, ?10 from the right, 15 in gusts(?!, ?in )/,
    );
    assert.match(
      await textOf(row("29")),
      /12 kt tailwind, ?7 from the left, ?in 140° 14 kt(?! TAF)/,
    );

    // The other way round it is the same change.
    await row("29").click();
    assert.match(
      await textOf(pane),
      / 140° 14 kt TAF EDDK Changes from 140° 14 kt to 260° 20 kt by 16:00Z Runway 29\./,
    );
    assert.match(
      await textOf(row("11")),
      /15 in gusts, ?in 260° 20 kt(?! TAF)/,
    );
  },
);

windTest(
  "a crosswind over the pilot's limit is told of each report, also for a time",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(270, 10));
    // At EDKB the METAR has more from ahead, so that it doesn't count for the
    // length, and at EDFE the TAF has its storm only at times.
    const texts = {
      ...STORM,
      "metar EDDK": "EDDK 201320Z 34018G28KT 9999 FEW042 15/08 Q1018",
      "taf EDDF":
        "TAF EDDF 201100Z 2012/2118 27010KT CAVOK TEMPO 2013/2018 01025G40KT",
    };
    await addAll(page, texts, sky);
    assert.doesNotMatch(await textOf(page.locator(".plan")), /over your/);
    await tap(page, "own");
    await page.locator("#own-cross").fill("12");
    await tap(page, "keep-own");

    // Behind what the wind that counts is worse than.
    const over = lane(page, 0).locator(".says", { hasText: "over your" });
    assert.match(
      await says(page, 0),
      /7 kt headwind, 1 from the left Worse than ICON-D2's 270° 10 kt METAR EDDK: 14 kt from the right, 21 in gusts, over your 12 kt/,
    );
    assert.equal(await over.locator(".dot.amber").count(), 1);
    assert.match(
      await says(page, 1),
      / For a time crosswind may be over your 12 kt, by the TAF /,
    );
    assert.doesNotMatch(await says(page, 1), /, over your/);
    assert.match(
      await textOf(page.locator(".strip-line")),
      /^Crosswind at EDKB is over your 12 kt\./,
    );

    await tap(page, "runway-from");
    const rows = sheet(page).locator(".strip-of");
    assert.match(
      await textOf(rows.filter({ hasText: "29" })),
      /1 from the left METAR EDDK: 14 kt from the right, 21 in gusts ?, over your limit for crosswind/,
    );
    assert.equal(await rows.locator(".made .dot.amber").count(), 3);
    for (const width of [320, 390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.deepEqual(await faults(page), [], `the sheet, ${width} px`);
    }
    await close(page);
    for (const width of [320, 390, 820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

windTest(
  "a wind from any side is no headwind, and has no arrow",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(290, 10));
    await addAll(
      page,
      {
        "metar EDDK": "EDDK 201320Z VRB03KT CAVOK 15/08 Q1018",
        "taf EDDK": "TAF EDDK 201100Z 2012/2118 29010KT CAVOK",
      },
      sky,
    );
    assert.match(
      await says(page, 0),
      / N 3 kt from any side METAR EDDK Worse than ICON-D2's 290° 10 kt asphalt.* METAR 13:20Z: wind as above, CAVOK/,
    );
    assert.equal(await lane(page, 0).locator(".compass .gust").count(), 0);
  },
);

windTest(
  "a wind almost straight across warns on no runway, whoever has it from behind",
  PC,
  async ({ page, sky }) => {
    // About ten degrees to either side of straight across.
    sky.answer = windOf(always(30, 8));
    await addAll(
      page,
      { "metar EDDK": "EDDK 201320Z 01008KT CAVOK 15/08 Q1018" },
      sky,
    );
    assert.doesNotMatch(await says(page, 0), /Opposite/);
    assert.equal(await lane(page, 0).locator(".breeze .amber").count(), 0);
    assert.equal(await lane(page, 0).locator(".gust.behind").count(), 0);
    await tap(page, "runway-from");
    const rows = sheet(page).locator(".strip-of");
    for (const row of await rows.all()) {
      assert.match(await textOf(row), / 1 kt tailwind, 8 from the /);
    }
    assert.equal(await rows.count(), 2);
    assert.equal(await rows.locator(".made .dot").count(), 0);
  },
);

windTest(
  "gusts from any side over the pilot's limit are told beside its dot",
  PC,
  async ({ page, sky }) => {
    sky.answer = windOf(always(290, 8));
    const metar = "EDDK 201320Z VRB03G16KT 9999 FEW042 15/08 Q1018";
    await addAll(page, { "metar EDDK": metar }, sky);
    const row = sheet(page).locator(".strip-of:has([value='29'])");
    await tap(page, "runway-from");
    assert.match(await textOf(row), / 3 kt from any side [\d,]+ m left/);
    await close(page);
    await tap(page, "own");
    await page.locator("#own-cross").fill("12");
    await tap(page, "keep-own");
    await tap(page, "runway-from");
    assert.match(
      await textOf(row),
      / 3 kt from any side, 16 in gusts ?, over your limit for crosswind/,
    );
    assert.equal(await row.locator(".dot.amber").count(), 1);
  },
);

windTest(
  "only a flight in the next hours has them, and none in still air",
  { ...PC, now: NOW - 2 * DAY },
  async ({ page, sky }) => {
    sky.report = reportsOf(REPORTS);
    await page.waitForTimeout(500);
    await addWind(page);
    await page.waitForTimeout(500);
    assert.deepEqual(sky.reports, []);
    assert.equal(await line(page).count(), 0);
    await openSheet(page);
    assert.doesNotMatch(await textOf(sheet(page)), /metars/);

    // Some hours before there are only the TAFs that reach it.
    await dateIs(page.context(), NOW - 5 * HOUR);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await open(page, THERE);
    await page.waitForTimeout(500);
    assert.deepEqual(sky.reports, []);
    sky.report = reportsOf({
      "taf EDDK": "TAF EDDK 200800Z 2009/2115 28007KT CAVOK",
      // It ends before.
      "taf EDDF": "TAF EDDF 200800Z 2009/2012 28007KT CAVOK",
    });
    await addWind(page);
    await showReports(page);
    assert.match(await says(page, 0), / away TAF: 280° 7 kt, CAVOK As sent$/);
    assert.equal(await reports(page, 1).count(), 0);
    assert.deepEqual(
      sky.reports.filter((one) => one.startsWith("metar")),
      [],
    );
    await openSheet(page);
    await tap(page, "wind-sent");
    assert.match(
      await textOf(sheet(page)),
      /METAR and TAF are from metars\.eu, which has them from NOAA\. It gets the codes of your airfields and alternates, and of airports near them and your route\./,
    );
  },
);

windTest(
  "another takeoff takes another part of the same TAF",
  PC,
  async ({ page, sky }) => {
    await addAll(page, STORM, sky);
    const asked = sky.reports.length;
    await openSheet(page);
    await leaveAt(page, NOW + 5.3 * HOUR);
    await tappable(page);
    await tap(page, "wind-get");
    await sheet(page).getByText("got just now", { exact: false }).waitFor();
    await close(page);
    assert.match(
      await says(page, 1),
      /TAF: wind as above, .* By 20:00Z 250° 8 kt As sent$/,
    );
    // The METAR is of another time by then.
    assert.doesNotMatch(await says(page, 1), /METAR 13/);
    assert.equal(sky.reports.length, asked);
  },
);

windTest(
  "nothing is asked twice within ten minutes, also after a reload",
  {
    ...PC,
    always: true,
    begin: (sky) => {
      sky.report = reportsOf(REPORTS);
    },
  },
  async ({ page, sky }) => {
    await until(page, "counted");
    await showReports(page);
    assert.deepEqual([...sky.reports].sort(), ASKED);
    const told = await says(page, 0);
    for (const now of [NOW, NOW + 9 * 60_000]) {
      await dateIs(page.context(), now);
      await page.reload();
      await reports(page, 0).waitFor();
      await quiet(page);
      assert.equal(await says(page, 0), told);
      assert.equal(await line(page).count(), 0);
    }
    assert.equal(sky.reports.length, ASKED.length);

    // The way back has the same stations.
    await open(page, BACK);
    await page.locator(".leg").nth(1).click();
    await until(page, "counted");
    await quiet(page);
    assert.equal(sky.reports.length, ASKED.length);

    // Then only the METARs, not the TAFs, nor of the airfields without any.
    await dateIs(page.context(), NOW + 11 * 60_000);
    await page.reload();
    await reports(page, 0).waitFor();
    await quiet(page);
    assert.deepEqual(sky.reports.slice(ASKED.length).sort(), [
      "metar EDDF",
      "metar EDDK",
    ]);
  },
);

windTest(
  "with all of them there nothing is said of asking a station without again",
  {
    ...PC,
    now: NOW - HOUR,
    always: true,
    begin: (sky) => {
      sky.report = reportsOf(REPORTS);
    },
  },
  async ({ page, sky }) => {
    await until(page, "counted");
    await showReports(page);
    const asked = sky.reports.length;
    /** What the line said, as soon as it said it. */
    await page.addInitScript(() => {
      globalThis.lines = [];
      new MutationObserver(() => {
        const line = document.querySelector(".reporting");
        if (line) {
          globalThis.lines.push(line.textContent);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await dateIs(page.context(), NOW + 60_000);
    await page.reload();
    await reports(page, 1).waitFor();
    await quiet(page);
    assert.ok(sky.reports.slice(asked).includes("metar EDKB"));
    assert.deepEqual(await page.evaluate(() => globalThis.lines), []);
  },
);

windTest(
  "what comes only with a tap asks for no newer ones later",
  PC,
  async ({ page, sky }) => {
    await addAll(page, REPORTS, sky);
    await dateIs(page.context(), NOW + 11 * 60_000);
    await page.reload();
    await reports(page, 0).waitFor();
    await quiet(page);
    assert.equal(sky.reports.length, ASKED.length);
  },
);

windTest(
  "without an answer the page is as without them, and asks no more",
  { ...PC, always: true, wrong: FAILED },
  async ({ page, sky }) => {
    const text = (rawText) => JSON.stringify([{ station: "EDDK", rawText }]);
    await until(page, "counted");
    await quiet(page);
    const bare = [await says(page, 0), await says(page, 1)];
    // None anywhere: up to the last of the stations beside each.
    assert.deepEqual([...sky.reports].sort(), ASKED);
    for (const [what, answer] of [
      ["a server that fails", answered("", 503)],
      ["too many requests", answered("[]", 429)],
      ["a page of HTML", answered("<!doctype html><b>Sign in</b>", 200)],
      ["half an answer", answered('[{"station":"EDKB",', 200)],
      ["an object", answered("{}", 200)],
      ["one far too large", answered(`[${"0,".repeat(2 ** 20)}0]`, 200)],
      ["another station's", answered(text("EDDK 201320Z 29006KT"), 200)],
    ]) {
      sky.report = () => answer;
      sky.reports = [];
      await reloadWithout(page);
      await until(page, "counted");
      await quiet(page);
      assert.deepEqual([await says(page, 0), await says(page, 1)], bare, what);
      assert.ok(sky.reports.length > 0, what);
      // With the two of an airport nearby, on their way by then.
      assert.ok(sky.reports.length <= 5, `${what}: ${sky.reports}`);
      const asked = sky.reports.length;
      await tap(page, "runway-from");
      await close(page);
      await page.locator(".fd-option").first().click();
      await page.waitForTimeout(300);
      assert.equal(sky.reports.length, asked, what);
      assert.equal(await page.locator(".told").count(), 0, what);
    }
  },
);

windTest(
  "where none came the page says so, also for a flight opened then, and asks again at a tap",
  {
    ...{ ...PHONE, always: true, wrong: FAILED },
    viewport: { width: 320, height: 700 },
    begin: (sky) => {
      sky.report = () => answered("", 503);
    },
  },
  async ({ page, sky }) => {
    await until(page, "counted");
    await quiet(page);
    const missed = line(page).getByText("No METAR or TAF came");
    await missed.waitFor();
    // In one line on the narrowest phone, also where some came.
    const room = await missed.evaluate((one) => {
      const { firstChild } = one;
      const said = firstChild.data;
      firstChild.data = "No other METAR or TAF came";
      const range = document.createRange();
      range.selectNodeContents(firstChild);
      const lines = range.getClientRects().length;
      const px = one.clientWidth - one.scrollWidth;
      firstChild.data = said;
      return [lines, px];
    });
    assert.deepEqual(room, [1, 0]);
    assert.deepEqual(await faults(page), []);

    const { length } = sky.reports;
    await drop(page, BACK);
    await page.locator(".leg").nth(1).click();
    await until(page, "counted");
    await missed.waitFor();
    assert.equal(sky.reports.length, length);

    sky.report = reportsOf(REPORTS);
    await tap(page, "reports-again");
    await showReports(page);
    assert.ok(sky.reports.length > length);
    assert.equal(await missed.count(), 0);
  },
);

windTest(
  "a page made anew after the first one failed doesn't wait for good",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    const waiting = [];
    sky.report = () =>
      sky.reports.length === 1
        ? answered("", 503)
        : new Promise((resolve) => {
            waiting.push(() => resolve(answered("", 503)));
          });
    await addWind(page);
    await becomesTrue(() => waiting.length > 0);
    await page.waitForTimeout(300);
    await goTo(page, "aircraft");
    await goTo(page, "plan");
    await line(page).getByText("Getting METAR and TAF").waitFor();
    for (const answer of waiting) {
      answer();
    }
    await line(page).getByText("No METAR or TAF came").waitFor();
    await page.locator('[data-do="reports-again"]').waitFor();
  },
);

windTest(
  "an answer from elsewhere isn't fetched",
  // Playwright can't redirect in WebKit.
  { ...PC, wrong: FAILED, only: "chromium" },
  async ({ page, sky }) => {
    const others = [];
    // The page's own files may still come, as the ground does.
    const { origin } = new URL(page.url());
    page.on("request", (request) => {
      if (
        !asksForReport(request) &&
        !asksForWind(request) &&
        !request.url().startsWith(origin + "/")
      ) {
        others.push(request.url());
      }
    });
    sky.report = () => ({
      ...answered("", 302),
      headers: {
        "access-control-allow-origin": "*",
        location: "https://www.simbrief.com/api/xml.fetcher.php",
      },
    });
    await addWind(page);
    await quiet(page);
    assert.ok(sky.reports.length > 0);
    assert.deepEqual(others, []);
    assert.equal(await reports(page, 0).count(), 0);
  },
);

windTest(
  "a slow answer holds nothing up, and has an end",
  { ...PHONE, wrong: FAILED },
  async ({ page, sky }) => {
    sky.report = () => new Promise(() => {});
    await addWind(page);
    await page.locator(".runways").scrollIntoViewIfNeeded();
    assert.equal(await textOf(line(page)), "Getting METAR and TAF");
    assert.match(await says(page, 0), /ICON-D2/);
    await line(page)
      .getByText("No METAR or TAF came")
      .waitFor({ timeout: 8000 });
    assert.equal(await reports(page, 0).count(), 0);
  },
);

windTest(
  "a station without any, by a 404, gives way to the next one",
  { ...PC, wrong: FAILED },
  async ({ page, sky }) => {
    const some = reportsOf(REPORTS);
    sky.report = (request) => {
      const answer = some(request);
      return answer.body === "[]"
        ? answered('{"error":"Not found"}', 404)
        : answer;
    };
    await addWind(page);
    await showReports(page);
    assert.match(await says(page, 0), /Cologne Bonn \(EDDK\)/);
    assert.deepEqual([...sky.reports].sort(), ASKED);
  },
);

/** Where all that is in sight is, by what it says. */
const places = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#main *")]
      .filter((one) => !one.closest(".reporting"))
      .map((one) => ({ one, box: one.getBoundingClientRect() }))
      .filter(
        ({ box }) =>
          box.height > 0 && box.bottom > 0 && box.top < window.innerHeight,
      )
      .map(({ one, box }) => {
        const words = one.children.length === 0 ? one.textContent : "";
        return `${one.localName} ${words} ${Math.round(box.top)}`;
      }),
  );

windTest(
  "nothing in sight moves or changes as they come, but at a tap",
  PHONE,
  async ({ page, sky }) => {
    const waits = [];
    const some = reportsOf(STORM);
    sky.report = (request) =>
      new Promise((resolve) => {
        waits.push(() => resolve(some(request)));
      });
    await outlast(page, PATIENCE);
    /** Answers all that is asked for. */
    const answerAll = async () => {
      for (let asked = 0; asked < ASKED.length; await page.waitForTimeout(50)) {
        asked += waits.length;
        for (const answer of waits.splice(0)) {
          answer();
        }
      }
    };
    await addWind(page);
    await page.evaluate(() =>
      document.querySelector(".lane").scrollIntoView({ block: "center" }),
    );
    await line(page).getByText("Getting METAR and TAF").waitFor();
    // Not settled, which waits for the answers.
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.waitForTimeout(100);
    const before = await places(page);
    await answerAll();
    await page.locator('[data-do="reports"]').waitFor();
    assert.deepEqual(await places(page), before);
    assert.equal(await reports(page, 0).count(), 0);
    assert.equal(await textOf(line(page)), "Show METAR and TAF");
    await tap(page, "reports");
    await reports(page, 1).waitFor();
    assert.equal(await line(page).count(), 0);
    assert.equal(
      await page.evaluate(() => document.activeElement?.localName),
      "summary",
    );

    // Out of sight they are there by themselves, once it is.
    await reloadWithout(page);
    await page.locator(".lane").first().waitFor();
    await page.evaluate(() =>
      document.querySelector(".lane").scrollIntoView({ block: "center" }),
    );
    await line(page).getByText("Getting METAR and TAF").waitFor();
    await answerAll();
    await page.locator('[data-do="reports"]').waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await reports(page, 1).waitFor();
    assert.equal(await line(page).count(), 0);
  },
);

windTest(
  "nor do they by those of an alternate nearby, which an airfield takes, too",
  PHONE,
  async ({ page, sky }) => {
    const { promise: isIn, resolve: answerOwn } = Promise.withResolvers();
    await outlast(page, PATIENCE);
    const some = reportsOf(REPORTS);
    sky.report = async (request) => {
      if (/EDFE|EDKB/.test(request.url())) {
        await isIn;
      }
      return some(request);
    };
    const came = Promise.all(
      ["metars", "tafs"].map((kind) =>
        page.waitForResponse((one) => one.url().endsWith(`${kind}/EDDF`)),
      ),
    );
    await addWind(page);
    await page.evaluate(() =>
      document.querySelector(".lane").scrollIntoView({ block: "center" }),
    );
    await came;
    const before = await places(page);
    answerOwn();
    await page.locator('[data-do="reports"]').waitFor();
    assert.deepEqual(await places(page), before);
    assert.equal(await page.locator(".lane .reports").count(), 0);
    await tap(page, "reports");
    await reports(page, 1).waitFor();
    assert.match(await says(page, 1), /Frankfurt Main \(EDDF\)/);
  },
);

windTest(
  "a newer one takes the old one's place only out of sight",
  {
    ...PHONE,
    always: true,
    begin: (sky) => {
      sky.report = reportsOf(REPORTS);
    },
  },
  async ({ page, sky }) => {
    await until(page, "counted");
    await showReports(page);
    await dateIs(page.context(), NOW + 12 * 60_000);
    sky.report = reportsOf({
      ...REPORTS,
      "metar EDDK": "EDDK 201350Z 30007KT 9999 FEW044 15/08 Q1018",
    });
    await page.reload();
    await page.locator(".lane").first().waitFor();
    await page.evaluate(() =>
      document.querySelector(".lane").scrollIntoView({ block: "center" }),
    );
    await quiet(page);
    // Whether it came before the page was scrolled or not: never a line of it.
    assert.equal(await line(page).count(), 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await summary(page, 0).getByText("METAR 13:50Z").waitFor();
  },
);

windTest("its text is never markup", PC, async ({ page, sky }) => {
  await addAll(
    page,
    {
      "metar EDDK": "EDDK 201320Z 29006KT 9999 <IMG> <B>FEW</B> 15/08 Q1018",
      "taf EDDK": "TAF EDDK 201100Z 2012/2118 28007KT <SCRIPT>",
    },
    sky,
  );
  assert.match(await says(page, 0), /“<IMG>”/);
  assert.equal(await reports(page, 0).locator("b, img, script").count(), 0);
  await summary(page, 0).click();
  assert.match(await says(page, 0), /28007KT <SCRIPT>/);
});

windTest(
  "all of it has room on a phone, also with its text twice as large",
  PHONE,
  async ({ page, sky }) => {
    await addAll(page, STORM, sky);
    await summary(page, 1).click();
    for (const width of [390, 320, 195]) {
      await page.setViewportSize({ width, height: 844 });
      await reports(page, 1).waitFor();
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], `${width} px`);
    }
  },
);

windTest(
  "a flight with them goes on one sheet, decoded",
  { ...PC, only: "chromium", begin: (_, page) => withFacts(page, FACTS) },
  async ({ page, sky }) => {
    const side = "10mm";
    const margin = { top: side, right: side, bottom: side, left: side };
    const diverted = await changed(THERE, (text) =>
      text.replace(
        "</PrimaryRoute>",
        '<Alternate To="N504607.54 E0070950.15" ToType="Aerodrome" /></PrimaryRoute>',
      ),
    );
    for (const route of [THERE, diverted]) {
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await open(page, route);
      await addAll(page, STORM, sky);
      await summary(page, 1).click();
      await page.emulateMedia({ media: "print" });
      assert.equal(await reports(page, 1).locator(".sent").isVisible(), false);
      assert.ok(await summary(page, 1).isVisible());
      await page.emulateMedia({ media: null });
      for (const format of ["A4", "Letter"]) {
        const pdf = await page.pdf({ format, margin });
        const sheets = pdf.toString("latin1").match(/\/Type \/Page\b/g);
        assert.equal(sheets.length, 1, `${format}, ${typeof route}`);
      }
    }
  },
);
