/**
 * The runways of a flight: what is needed on each and what is left, which one
 * is taken and what is on it, and the pilot's own distances and runways. How
 * the figures come about, internal/distances tests.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { arrows, faults, isAlong } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  allOf,
  changed,
  drop,
  exampleFile,
  forgetAll,
  goTo,
  headline,
  kept,
  keptOwn,
  limitsOf,
  load,
  open,
  row,
  runwaysSaid,
  settled,
  sourcesOf,
  startAnew,
  tap,
  tappable,
  textOf,
  visitAnew,
} from "./pilot.js";
import { always, windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";
const NOW = new Date("2026-06-20T13:42:00Z");

/** Along runway 29 of EDKB, on a day with rain. */
const wind = windOf(always(290, 10), { precipitation: 0.5 });

/** Changes of the file: its alternate, by default back at EDKB. */
const alternate =
  (to = "N504607.54 E0070950.15") =>
  (text) =>
    text.replace(
      "</PrimaryRoute>",
      `<Alternate To="${to}" ToType="Aerodrome" /></PrimaryRoute>`,
    );

const lanes = (page) => page.locator(".lane");
const picture = (page, i) =>
  lanes(page).nth(i).locator('[role="img"]:not(.day)');
const says = (page, i) => textOf(lanes(page).nth(i));
const notes = async (page) => {
  const { words } = await runwaysSaid(page);
  return `${words} Runways`;
};
const pane = (page) => page.locator(".pane");
const close = (page) => pane(page).locator("[data-do=close]").click();

/** Opens the example's first flight as a file, maybe changed. */
async function fly(page, url, ...changes) {
  await dateIs(page.context(), NOW);
  await page.goto(url);
  await open(
    page,
    changes.length > 0
      ? await changed(THERE, (text) =>
          changes.reduce((was, one) => one(was), text),
        )
      : await exampleFile(THERE),
  );
  await lanes(page).first().waitFor();
}

/** Counts it in the forecast. */
async function addWind(page) {
  await tap(page, "wind");
  await page.locator('[data-wind="counted"]').waitFor();
}

/** Gives an airfield a runway of the pilot's own. */
async function ownRunway(page, role, length, surface, number = "") {
  await tap(page, "runway-" + role);
  await tap(page, "own-runway");
  await page.locator("#own-length").fill(length);
  await page.locator("#own-name").fill(number);
  await pane(page).getByText(surface, { exact: true }).click();
  await tap(page, "keep-runway");
}

browserTest(
  "each runway says what is needed on it and what is left, in the air there is",
  { ...PC, answer: wind },
  async ({ page, url }) => {
    await fly(page, url);
    // What isn't known counts for the worse, which is said once for all.
    assert.match(
      await textOf(page.locator(".runways")),
      /^Takeoff and landing Your own figures No wind, 15 to 30 °C, 1013 hPa counted\. Add forecast Takeoff EDKB/,
    );
    assert.equal(await lanes(page).count(), 2);
    // From a cooler day's to a hot one's, which what is left goes by.
    const still = await picture(page, 0).getAttribute("aria-label");
    const [, cool, hot] = /^Needs (\d+) to (\d+)\sm of 800\sm$/.exec(still);
    assert.ok(Number(cool) < Number(hot), still);
    assert.match(
      await says(page, 0),
      new RegExp(` ${800 - Number(hot)} m left needs ${cool}–${hot} m `),
    );

    await tap(page, "runway-wind");
    await page.locator('[data-wind="counted"]').waitFor();
    assert.equal(await page.locator(".assumed").count(), 0);
    assert.match(
      await says(page, 0),
      /^Takeoff EDKB Runway 29 \d+ m left needs [\d,]+ m 800 m N 290° 10 kt, gusts 17 ICON-D2 10 kt headwind asphalt, level, 15 °C Rain, counted dry\. Set condition 0\.5 mm 17 kt 18Z ?00Z ?06Z$/,
    );
    const now = await picture(page, 0).getAttribute("aria-label");
    const metres = (label) =>
      Number(/^Needs (\d+)\sm of 800\sm/.exec(label)[1]);
    assert.ok(metres(now) < Number(hot), `${now}, before: ${still}`);
    assert.match(
      await says(page, 1),
      /^Landing EDFE Runway 26 .*1,400 m N 290° 10 kt, gusts 17 ICON-D2 9 kt headwind, 4 from the right, 7 in gusts asphalt, 0\.3 % \w+, 15 °C/,
    );
    // A landing begins at the threshold, which is farther in here.
    assert.match(
      await picture(page, 1).getAttribute("aria-label"),
      /^Needs \d+\sm of 1,160\sm$/,
    );
    assert.equal(await picture(page, 1).locator("u").count(), 1);
    assert.equal(await picture(page, 0).locator("u").count(), 0);
    assert.match(
      await sourcesOf(page),
      /^By the DA40 D's handbook, revision 5\. Low cloud, rain and gusts by the hour: ICON-D2\. .* A guide: your handbook and the AIP decide\.$/,
    );
    // How much is left is that of the lanes below. Rain is forecast.
    const leftAt = async (i) => /([\d,]+) m left/.exec(await says(page, i))[1];
    assert.equal(
      await notes(page),
      `${await leftAt(0)} m left at EDKB, ${await leftAt(1)} m at EDFE, if dry Runways`,
    );
    assert.equal((await runwaysSaid(page)).mark, "open");
  },
);

/** How a part of the compass is turned, in degrees, null for none. */
const turnIn = async (page, part, i = 0) => {
  const one = lanes(page).nth(i).locator(`.compass .${part}`);
  return (await one.count()) === 0
    ? null
    : Number(
        /rotate\((\d+)/.exec(await one.first().getAttribute("transform"))[1],
      );
};
/** From where the runway in the compass begins to its middle, degrees. */
const runwayIn = (page) =>
  page.evaluate(() => {
    const [keys, ring] = [".keys", "circle"].map((part) => {
      const { left, right, top, bottom } = document
        .querySelector(`.compass ${part}`)
        .getBoundingClientRect();
      return [(left + right) / 2, (top + bottom) / 2];
    });
    const up = Math.atan2(ring[0] - keys[0], keys[1] - ring[1]);
    return ((up * 180) / Math.PI + 360) % 360;
  });
/** The first weathers of a sky, one after the other. */
const windsOf = (...all) => {
  const next = all.map(([weather, gusts]) => (request) => {
    const answer = windOf(weather)(request);
    return gusts || !answer
      ? answer
      : { ...answer, body: answer.body.replace(/wind_gusts/g, "none") };
  });
  let i = 0;
  return {
    answer: (request) => next[i](request),
    begin: () => void (i = 0),
    turn: () => void i++,
  };
};
const skies = windsOf(
  [always(320, 12), true],
  [always(100, 12), true],
  [always(320, 12), false],
  [always(320, 0), true],
  [always(20, 12), true],
  [always(292, 12), true],
  [always(20, 5), true],
);

browserTest(
  "a compass has the runway, the aircraft and the wind, and the words the same",
  { ...PC, answer: skies.answer },
  async ({ page, url }) => {
    // The same ones in each browser.
    skies.begin();
    // Without a forecast there is none.
    await fly(page, url);
    assert.equal(await page.locator(".compass").count(), 0);
    const again = async () => {
      skies.turn();
      await tap(page, "wind");
      await tappable(page);
      await tap(page, "wind-get");
      // The one before says so, too, until that is on its way.
      await act(page, "wind-get").getByText("Get the newest").waitFor();
      await pane(page).getByText("got just now").waitFor();
      await close(page);
      await settled(page);
    };
    const told = (i) => textOf(lanes(page).nth(i).locator(".breeze > div"));

    // From 30 degrees to the right of 290.
    await addWind(page);
    for (const [part, degrees] of [
      ["lies", 290],
      ["plane", 290],
      ["gust", 320],
    ]) {
      assert.equal(await turnIn(page, part), degrees, part);
    }
    // So it is seen: the wind blows to the southeast, onto a runway to the
    // west.
    const [blows] = await arrows(page, ".compass .gust");
    assert.ok(isAlong(blows, 140), `the wind blows to ${blows}`);
    const begins = await runwayIn(page);
    assert.ok(isAlong(begins, 290), `the runway goes to ${begins}`);
    assert.equal(
      await told(0),
      "320° 12 kt, gusts 20 ICON-D2 10 kt headwind, 6 from the right, 10 in gusts asphalt, level, 15 °C",
    );
    assert.equal(await turnIn(page, "lies", 1), 264);
    assert.match(
      await told(1),
      / 7 kt headwind, 10 from the right, 17 in gusts asphalt/,
    );
    const compass = lanes(page).first().locator(".compass");
    assert.equal(await compass.getAttribute("aria-hidden"), "true");

    // Which end is taken turns it, and a tailwind has a dot and its word.
    await tap(page, "runway-from");
    const rows = pane(page).locator(".strip-of");
    assert.deepEqual(
      await rows.evaluateAll((all) =>
        all.map((one) => one.querySelector("b").textContent),
      ),
      ["11", "29best in this wind"],
    );
    assert.match(
      await textOf(rows.first()),
      /10 kt tailwind, 6 from the left, 10 in gusts/,
    );
    assert.equal(await rows.first().locator(".made .dot.amber").count(), 1);
    assert.equal(await rows.last().locator(".made .dot").count(), 0);
    assert.match(
      await textOf(pane(page)),
      /Directions are true, not magnetic\./,
    );
    await rows.first().click();
    // It stays the best.
    assert.match(await textOf(rows.last()), /^29 best in this wind /);
    await close(page);
    assert.equal(await turnIn(page, "lies"), 110);
    assert.equal(await turnIn(page, "gust"), 320);
    await tap(page, "runway-from");
    await tap(page, "runway-auto");
    await close(page);
    // Each has its own gusts: those of 26 are 17 kt.
    await tap(page, "runway-to");
    assert.match(
      await textOf(rows.filter({ hasText: "26L" })),
      / 7 kt headwind, 10 from the right, 16 in gusts/,
    );
    await close(page);

    // Of a wind from 100 degrees 11 is the best, and is taken.
    await again();
    assert.equal(await turnIn(page, "lies"), 110);
    assert.equal(await turnIn(page, "gust"), 100);
    assert.match(
      await told(0),
      /^100° 12 kt, gusts 20 ICON-D2 12 kt headwind, 2 from the left, 3 in gusts/,
    );

    // Without its gusts nothing is said of them but that.
    await again();
    assert.match(
      await told(0),
      /^320° 12 kt, gusts not known ICON-D2 10 kt headwind, 6 from the right asphalt/,
    );

    // Nor does a calm blow from anywhere, or favour a runway.
    await again();
    assert.match(await told(0), /^Calm ICON-D2 asphalt/);
    assert.equal(await turnIn(page, "gust"), null);
    await tap(page, "runway-from");
    assert.match(await textOf(rows.first()), /no wind/);
    assert.doesNotMatch(await textOf(pane(page)), /best/);
    await close(page);

    // Only from the side, and from there only in gusts.
    await again();
    assert.match(
      await told(0),
      /^020° 12 kt, gusts 20 ICON-D2 12 kt from the (right|left), 20 in gusts asphalt/,
    );
    await again();
    assert.match(
      await told(0),
      /^290° 12 kt, gusts 20 ICON-D2 12 kt headwind, 1 from the right in gusts asphalt/,
    );
    // Hardly any gusts aren't told, nor what they are from the side.
    await again();
    assert.match(
      await told(0),
      /^020° 5 kt ICON-D2 5 kt from the (right|left) asphalt/,
    );
  },
);

browserTest(
  "the wind is there without a runway, and without its direction",
  { ...PHONE, answer: windOf(always(320, 12)) },
  async ({ page, url }) => {
    // At a place without an airfield, and at one with an own runway.
    await fly(page, url, alternate("N500000.00 E0080000.00"));
    await addWind(page);
    await ownRunway(page, "from", "700", "Grass");
    await close(page);
    for (const [i, words] of [
      [0, /^320° 12 kt, gusts 20 ICON-D2 yours, grass, slope not known/],
      [2, /^320° 12 kt, gusts 20 ICON-D2$/],
    ]) {
      assert.equal(await turnIn(page, "lies", i), null);
      assert.equal(await turnIn(page, "plane", i), null);
      assert.equal(await turnIn(page, "gust", i), 320);
      assert.match(
        await textOf(lanes(page).nth(i).locator(".breeze > div")),
        words,
      );
    }
    for (const width of [320, 375, 430, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

browserTest(
  "the runways fit at every width, move nothing above them, and can be read",
  { ...PC, answer: wind },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    // One of each: too short, tight, and with room.
    await ownRunway(page, "from", "400", "Grass");
    await close(page);
    await ownRunway(page, "to", "1000", "Paved", "26");
    await close(page);
    const boxes = () =>
      page.evaluate(() => {
        document.documentElement.scrollTop = 0;
        // The right column is as high as the page, but what is in it isn't.
        const all =
          ".plan > *:not(.side, .runways, .notams, .sends, .sources), .side > *";
        return [...document.querySelectorAll(all)]
          .map((one) => one.getBoundingClientRect())
          .map(({ x, y, width, height }) =>
            [x, y, width, height].map(Math.round),
          );
      });
    const hide = (hidden) =>
      page
        .locator(".runways")
        .evaluate((one, is) => one.classList.toggle("sr", is), hidden);
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 768, 1180, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        assert.deepEqual(await faults(page), [], `${colorScheme}, ${width} px`);
        assert.match(
          await notes(page),
          /^EDKB is \d+ m too short\. EDFE is tight\. Runways$/,
        );
        const before = await boxes();
        await hide(true);
        assert.deepEqual(await boxes(), before, `${width} px`);
        await hide(false);
        // All of them to one scale: the longest strip is the longest runway.
        const [a, b] = await Promise.all(
          [0, 1].map((i) => lanes(page).nth(i).locator(".strip").boundingBox()),
        );
        assert.ok(
          Math.abs(a.width / b.width - 400 / 1000) < 0.01,
          `${width} px`,
        );
      }
    }
  },
);

browserTest(
  "with a text of twice the size a runway's sheet is no wider than a phone",
  { ...PHONE, viewport: { width: 187, height: 422 }, answer: wind },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    for (const role of ["from", "to", "alternate"]) {
      await tap(page, "runway-" + role);
      await settled(page);
      const [has, needs] = await page
        .locator("dialog[open]")
        .evaluate((one) => [one.clientWidth, one.scrollWidth]);
      assert.ok(needs <= has, `${role}: ${needs} px in ${has}`);
      await close(page);
    }
  },
);

browserTest(
  "one too short or tight is noted, and the note leads to it",
  { ...PC, answer: wind },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    await ownRunway(page, "from", "400", "Grass");
    await close(page);
    assert.match(
      await says(page, 0),
      /^Takeoff EDKB Your runway \d+ m too short needs \d+ m 400 m N 290° 10 kt, gusts 17 ICON-D2 yours, grass, slope not known, 15 °C Direction of the runway not known, no wind counted\. Rain/,
    );
    assert.match(
      await picture(page, 0).getAttribute("aria-label"),
      /^Needs \d+\sm of 400\sm, too short$/,
    );
    assert.match(await notes(page), /EDKB is \d+ m too short\. Runways/);
    // The alternate is the same airfield, so it has it, too.
    assert.match(await says(page, 2), /^Alternate EDKB Your runway/);

    await ownRunway(page, "from", "600", "Paved", "29");
    await close(page);
    assert.match(
      await says(page, 0),
      /^Takeoff EDKB Runway 29 \d+ m left \d+ m advised needs \d+ m 600 m N 290° 10 kt, gusts 17 ICON-D2 10 kt headwind yours, paved, .*15 °C/,
    );
    assert.match(await notes(page), /EDKB is tight\. Runways/);

    await page.setViewportSize({ width: 390, height: 700 });
    await tap(page, "tile-runways");
    const heading = page.locator(".runways h2");
    assert.equal(
      await heading.evaluate((one) => one === document.activeElement),
      true,
    );
    await page.waitForFunction(() => {
      const { top } = document
        .querySelector(".runways")
        .getBoundingClientRect();
      return top >= 0 && top < 100;
    });
  },
);

browserTest(
  "what is said of the runways moves nothing as it changes",
  { ...PC, answer: windOf(always(290, 10)) },
  async ({ page, url }) => {
    await dateIs(page.context(), NOW);
    await startAnew(page);
    await page.addInitScript(() => localStorage.clear());
    const boxes = () =>
      page
        .locator(".hero, .tiles, .notes .strip-line")
        .evaluateAll((all) =>
          all
            .map((one) => one.getBoundingClientRect())
            .map(({ y }) => Math.round(y + window.scrollY)),
        );
    for (const width of [320, 390, 768, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await open(page, await exampleFile(THERE), await exampleFile(CESSNA));
      await lanes(page).first().waitFor();
      await page.evaluate(() => {
        document.documentElement.scrollTop = 0;
      });
      // Long enough only with a wind from ahead, on a dry one, and for one of
      // the two aircraft.
      await ownRunway(page, "from", "750", "Paved", "29");
      await close(page);
      await settled(page);
      const before = await boxes();
      const said = [await notes(page)];
      const isStill = async (what) => {
        await settled(page);
        assert.deepEqual(await boxes(), before, `${what}, ${width} px`);
        said.push(await notes(page));
      };
      await addWind(page);
      await isStill("wind");
      for (const state of ["Wet snow", "Dry"]) {
        await tap(page, "runway-from");
        await pane(page).getByText(state, { exact: true }).click();
        await close(page);
        await isStill(state);
      }
      await page
        .locator(".hero")
        .getByRole("radio", { name: /^Aircraft/ })
        .dispatchEvent("click");
      await settled(page);
      await row(page, "D-EYYY").dispatchEvent("click");
      await isStill("aircraft");
      assert.deepEqual(
        said.map((text) => /tight|left|No runway/.exec(text)?.[0]),
        ["tight", "left", "tight", "left", "No runway"],
        `${width} px`,
      );
    }
  },
);

browserTest(
  "a runway of snow gets no figure by typing in another length",
  { ...PC },
  async ({ page, url }) => {
    await page.route("**/airports.txt", async (request) => {
      const answer = await request.fetch();
      const body = (await answer.text()).replace(
        "\t11 800 asphalt",
        "\t11 800 snow",
      );
      await request.fulfill({ response: answer, body });
    });
    await fly(page, url);
    const none = /No figure for snow or ice as a surface/;
    assert.match(await says(page, 0), none);
    await tap(page, "runway-from");
    await tap(page, "own-runway");
    await page.locator("#own-length").fill("640");
    await tap(page, "keep-runway");
    await close(page);
    assert.match(await says(page, 0), none);
    // The pilot may say that it is another.
    await ownRunway(page, "from", "640", "Grass");
    await close(page);
    assert.doesNotMatch(await says(page, 0), none);
    // Else it isn't offered.
    await tap(page, "runway-to");
    await tap(page, "own-runway");
    assert.equal(await pane(page).getByText("Snow or ice").count(), 0);
  },
);

browserTest(
  "an own runway has the displaced threshold of the one listed",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url);
    const there = async () =>
      Number(
        /^Needs \d+ to \d+\sm of ([\d,]+)\sm/
          .exec(await picture(page, 1).getAttribute("aria-label"))[1]
          .replace(",", ""),
      );
    assert.equal(await there(), 1160);
    // Kept as the form has it, and then shorter.
    await tap(page, "runway-to");
    await tap(page, "own-runway");
    assert.equal(await page.locator("#own-length").inputValue(), "1400");
    assert.equal(await page.locator("#own-name").inputValue(), "26");
    await tap(page, "keep-runway");
    assert.match(
      await textOf(pane(page)),
      /1,160 of 1,400 m paved, yours .*There is, from the threshold on 1,160 m/,
    );
    await close(page);
    assert.equal(await there(), 1160);
    assert.equal(await picture(page, 1).locator("u").count(), 1);
    await ownRunway(page, "to", "1300", "Paved", "26");
    await close(page);
    assert.equal(await there(), 1060);
  },
);

browserTest(
  "with rain forecast the pilot can say that a runway is dry",
  { ...PHONE, answer: wind },
  async ({ page, url }) => {
    await fly(page, url);
    await addWind(page);
    const asks = /Rain, counted dry\. Set condition/;
    assert.match(await says(page, 0), asks);
    await tap(page, "ground-from");
    const ground = pane(page).getByRole("radiogroup", {
      name: "Runway condition",
    });
    assert.equal(await ground.locator(":checked").count(), 0);
    assert.match(
      await textOf(pane(page)),
      /Rain is forecast, but the figures are for a dry runway\./,
    );
    await ground.getByText("Dry", { exact: true }).click();
    assert.equal(await ground.locator(":checked").inputValue(), "dry");
    assert.doesNotMatch(await textOf(pane(page)), /figures are for/);
    await close(page);
    assert.doesNotMatch(await says(page, 0), /Rain/);
    // Of the other one nobody has said it.
    assert.match(await says(page, 1), asks);
    await page.reload();
    await lanes(page).first().waitFor();
    assert.match(await says(page, 1), asks);
    assert.doesNotMatch(await says(page, 0), /Rain/);
  },
);

browserTest(
  "why a runway has no figure takes no more lines than one with a figure",
  { ...PHONE, answer: windOf(always(110, 20)) },
  async ({ page, url }) => {
    await fly(page, url);
    await addWind(page);
    await tap(page, "runway-from");
    const rows = pane(page).locator(".strip-of");
    const reason = rows.locator(".why");
    assert.equal(await reason.count(), 1);
    assert.equal(await textOf(reason), "Tailwind beyond the handbook");
    const { height } = await reason.boundingBox();
    assert.ok(height < 30, `${height} px`);
    await page.setViewportSize({ width: 390, height: 1500 });
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);

browserTest(
  "a browser without room for the pilot's own says so before the sheet goes",
  { ...PC },
  async ({ page, url }) => {
    // Room for one more there is, but not for all of them.
    await page.addInitScript(() => {
      const all = Object.getPrototypeOf(localStorage);
      const { setItem } = all;
      all.setItem = function (key, value) {
        if (
          this === localStorage &&
          (globalThis.isFull || /\.(distances|runways)$/.test(key))
        ) {
          throw new DOMException("full", "QuotaExceededError");
        }
        setItem.call(this, key, value);
      };
    });
    await fly(page, url);
    const told =
      /Kept only until you close or reload this page: this browser keeps no more\./;
    await tap(page, "own");
    assert.match(await textOf(pane(page)), /Kept in this browser\. Keep$/);
    await page.locator("#own-takeoff").fill("1100");
    await tap(page, "keep-own");
    assert.match(await textOf(pane(page)), told);
    assert.deepEqual(await faults(page), []);
    // Heard, it goes, and counts.
    await tap(page, "keep-own");
    await pane(page).waitFor({ state: "hidden" });
    assert.match(await says(page, 0), /too short/);

    await page.reload();
    await lanes(page).first().waitFor();
    assert.doesNotMatch(await says(page, 0), /too short/);
    await tap(page, "runway-to");
    await tap(page, "own-runway");
    await tap(page, "keep-runway");
    assert.match(await textOf(pane(page)), told);
    await tap(page, "keep-runway");
    assert.match(await textOf(pane(page)), /It is your own\./);
    await close(page);

    // Also after a reload the page knows it without a try.
    await page.reload();
    await lanes(page).first().waitFor();
    await page.evaluate(() => {
      globalThis.isFull = true;
    });
    await tap(page, "own");
    assert.match(await textOf(pane(page)), told);
    await close(page);
    await open(page, await exampleFile(CESSNA));
    await goTo(page, "aircraft");
    assert.match(
      await allOf(page.locator(".stored")),
      /but your distances, minima, runways, rates and powers.* only until you close/,
    );
  },
);

browserTest(
  "a runway and its condition are picked, and stay with the airfield",
  { ...PHONE, answer: wind },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    await tap(page, "runway-to");
    const ends = pane(page).getByRole("radiogroup", {
      name: "Runway",
      exact: true,
    });
    const names = () => ends.locator(".strip-of .end").allInnerTexts();
    assert.deepEqual(await names(), ["08", "08R", "26", "26L"]);
    assert.match(await textOf(pane(page)), /Runway 26\. The wind favours it\./);
    // To land on is what is past the threshold.
    assert.match(await textOf(ends), /1,160 of 1,400 m asphalt/);
    await page.setViewportSize({ width: 390, height: 1500 });
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true, root: ".pane" }), []);
    await page.setViewportSize(PHONE.viewport);

    await ends.locator(".strip-of", { hasText: "26L" }).click();
    // The row stays where it is under the finger.
    assert.deepEqual(await names(), ["08", "08R", "26", "26L"]);
    assert.match(await textOf(pane(page)), /Runway 26L\. You picked it\./);
    await pane(page).getByText("Wet snow", { exact: true }).click();
    assert.match(
      await textOf(pane(page).locator(".tally")),
      /^Handbook, flaps LDG: .* Grass \+\d+ m Wet snow, .* \+\d+ m .*There is, from the threshold on \d+ m$/,
    );
    await close(page);
    assert.equal(
      await act(page, "runway-to").evaluate(
        (one) => one === document.activeElement,
      ),
      true,
    );
    const picked = /^Landing EDFE Runway 26L .*grass, wet snow,/;
    assert.match(await says(page, 1), picked);
    assert.match(
      await says(page, 0),
      /^Takeoff EDKB Runway 29 .*asphalt, level/,
    );

    // It stays with the flight, also with its file opened again.
    await page.reload();
    await lanes(page).first().waitFor();
    assert.match(await says(page, 1), picked);
    await drop(page, await changed(THERE, (text) => alternate()(text) + " "));
    await page.locator(".told").getByText("is the new one now").waitFor();
    await settled(page);
    assert.match(await says(page, 1), picked);

    await tap(page, "runway-to");
    await tap(page, "runway-auto");
    await pane(page).getByText("Dry", { exact: true }).click();
    await close(page);
    assert.match(
      await says(page, 1),
      /^Landing EDFE Runway 26 .*asphalt, 0\.3/,
    );
  },
);

browserTest(
  "no pick in the sheet moves what there is to pick, with a figure or without",
  { ...PHONE, answer: windOf(always(290, 10)) },
  async ({ page, url }) => {
    await fly(page, url);
    await addWind(page);
    const places = () =>
      pane(page).evaluate((sheet) =>
        [...sheet.querySelectorAll(".strip-of, .chip")].map((one) =>
          Math.round(one.getBoundingClientRect().top),
        ),
      );
    const pick = async (words) => {
      await pane(page)
        .locator(".strip-of > b, .chip")
        .getByText(words, { exact: true })
        .click();
      await settled(page);
    };
    for (const [width, height] of [
      [360, 640],
      [390, 844],
      [430, 932],
      [820, 1180],
      [1180, 820],
      [1440, 900],
    ]) {
      const size = `${width} px`;
      await page.setViewportSize({ width, height });
      // From one with a figure to one without, which has no sum, and back,
      // and once more with the one without picked before.
      for (const names of [
        ["08", "26", "26L", "08R"],
        ["26", "08"],
      ]) {
        await tap(page, "runway-to");
        await tappable(page);
        await settled(page);
        const before = await places();
        for (const words of [...names, "Wet", "Water or slush", "Dry"]) {
          await pick(words);
          assert.deepEqual(await places(), before, `${words}, ${size}`);
          const { y, height: high } = await pane(page).boundingBox();
          assert.ok(y >= 0 && y + high <= height + 1, `${words}, ${size}`);
        }
        await pick("08");
        await close(page);
      }
      await tap(page, "runway-to");
      await tap(page, "runway-auto");
      await close(page);
    }
    // One picked with another width has it where that has it.
    await tap(page, "runway-to");
    await pick("08");
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    const { y, height } = await pane(page).boundingBox();
    assert.equal(Math.round(y + height), 844);
  },
);

browserTest(
  "a runway's number has room before what is said of it",
  PC,
  async ({ page, url }) => {
    await fly(page, url);
    await tap(page, "runway-to");
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      // Found and measured at once: the sheet may be drawn anew at any time,
      // and what was in it before has no size.
      const gaps = await pane(page).evaluate((sheet) =>
        [...sheet.querySelectorAll(".strip-of")].map((one) => {
          const range = document.createRange();
          range.selectNodeContents(one.querySelector("b"));
          const { right } = range.getBoundingClientRect();
          const { left } = one.querySelector(".made").getBoundingClientRect();
          return left - right;
        }),
      );
      assert.equal(gaps.length, 4, `${width} px`);
      assert.ok(Math.min(...gaps) >= 12, `${width} px: ${gaps}`);
    }
  },
);

browserTest(
  "that wet isn't counted for a takeoff is said where its figure stands",
  { ...PC, answer: windOf(always(290, 10)) },
  async ({ page, url }) => {
    await fly(page, url);
    await addWind(page);
    const line = page.locator(".strip-line");
    const [from, to] = [0, 1].map((nth) => page.locator(".lane").nth(nth));
    const NOT = /wet not counted for the takeoff: no figure for it/i;
    const pick = async (role, words) => {
      await tap(page, `runway-${role}`);
      await pane(page).getByText(words, { exact: true }).click();
      await close(page);
      await settled(page);
    };
    const ring = line.locator(".dot.open");
    const ALL = /^\d+ m left at EDKB, [\d,]+ m at EDFE Runways$/;
    assert.match(await textOf(line), ALL);
    // Nothing is taken for granted, so no ring is before it.
    assert.equal(await ring.count(), 0);
    await pick("from", "Wet");
    assert.match(await textOf(from), NOT);
    assert.doesNotMatch(await textOf(to), NOT);
    assert.match(
      await textOf(line),
      /^\d+ m left at EDKB, [\d,]+ m at EDFE, if dry Runways$/,
    );
    assert.equal(await ring.count(), 1);
    // A landing has a figure for it.
    await pick("from", "Dry");
    await pick("to", "Wet");
    assert.doesNotMatch(await textOf(page.locator(".runways")), NOT);
    assert.match(await textOf(line), ALL);
    assert.equal(await ring.count(), 0);
  },
);

browserTest(
  "a later flight counts what it weighs without refuelling, where that is more",
  PC,
  async ({ page, url }) => {
    const little = load("Main Fuel Tank", 30);
    const back = await changed("EDFE-EDKB.flightplan", little);
    const runways = page.locator(".runways");
    const needs = async () =>
      [...(await textOf(runways)).matchAll(/needs (?:\d+–)?(\d+) m/g)].map(
        ([, need]) => Number(need),
      );
    await fly(page, url);
    await open(page, back);
    await page.locator(".both").waitFor();
    const HEAVIER =
      /heavier without refuelling, (1,0\d\d) kg at takeoff counted/gi;
    await page.locator(".leg").nth(0).click();
    await settled(page);
    assert.doesNotMatch(await textOf(runways), HEAVIER);
    await page.locator(".leg").nth(1).click();
    await settled(page);
    const said = [...(await textOf(runways)).matchAll(HEAVIER)];
    // Once, as it is so at both airfields, and the weight the card says.
    assert.equal(said.length, 1);
    const card = await textOf(page.locator(".card.kg"));
    assert.match(
      card,
      new RegExp(`Without refuelling after EDKB-EDFE: ${said[0][1]} kg`),
    );
    const heavy = await needs();
    await tap(page, "runway-from");
    assert.match(await textOf(pane(page)), new RegExp(` ${said[0][1]} kg,`));
    await close(page);
    // Alone it is lighter, and needs less.
    await visitAnew(page, url);
    await open(page, back);
    await page.locator(".runways").waitFor();
    await settled(page);
    assert.doesNotMatch(await textOf(runways), HEAVIER);
    const alone = await needs();
    assert.equal(alone.length, 2);
    alone.forEach((need, i) =>
      assert.ok(need <= heavy[i], `${alone}, ${heavy}`),
    );
    assert.notDeepEqual(alone, heavy);
  },
);

browserTest(
  "what is picked for an alternate isn't another route's",
  { ...PC },
  async ({ page, url }) => {
    // The second route has the destination for its alternate.
    await fly(page, url, alternate());
    await tap(page, "runway-alternate");
    await pane(page).getByText("Wet", { exact: true }).click();
    await close(page);
    assert.match(await says(page, 2), /^Alternate EDKB .*asphalt, wet/);

    await open(
      page,
      await changed(THERE, (text) => alternate("N495736 E0083828")(text)),
    );
    await lanes(page).nth(2).getByText("EDFE").waitFor();
    await settled(page);
    assert.match(await says(page, 2), /^Alternate EDFE .*asphalt, 0\.3/);
  },
);

browserTest(
  "the pilot's own distances and runways stay until they are forgotten",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url);
    const before = await says(page, 0);
    await tap(page, "own");
    assert.match(
      await textOf(pane(page)),
      /Your figures for D-EXXX .*At 1,150 kg, sea level, 15 °C, no wind, paved, dry and level\..*Kept in this browser\. Keep$/,
    );
    const takeoff = page.locator("#own-takeoff");
    const landing = page.locator("#own-landing");
    const book = await landing.inputValue();
    // What can't be is said, and nothing kept.
    await takeoff.fill("20");
    await landing.press("Enter");
    assert.match(await textOf(pane(page)), /50 to 5,000 m, please\./);
    assert.equal(
      await takeoff.evaluate((one) => one === document.activeElement),
      true,
    );
    assert.deepEqual(await keptOwn(page), {});
    await takeoff.fill("1,100 m");
    await takeoff.press("Enter");
    await pane(page).waitFor({ state: "hidden" });
    assert.match(await says(page, 0), /^Takeoff EDKB .*too short/);
    assert.match(
      await textOf(page.locator(".runways")),
      /Takeoff by your own figures and general rules, landing by the DA40 D's handbook, revision 5\./,
    );
    const { browser } = await kept(page);
    // Only what was changed is the pilot's.
    assert.deepEqual(JSON.parse(browser["skydemonconnect.planner.distances"]), [
      {
        name: "Diamond DA40D",
        registration: "D-EXXX",
        takeoffM: 1100,
        landingM: 0,
        crossLimitKt: 0,
      },
    ]);
    await ownRunway(page, "to", "1000", "Not known");
    await close(page);

    await page.reload();
    await lanes(page).first().waitFor();
    assert.match(await says(page, 0), /too short/);
    assert.match(await says(page, 1), /Your runway .*1,000 m yours, surface/);

    await tap(page, "own");
    assert.equal(await landing.inputValue(), book);
    await tap(page, "drop-own");
    assert.equal(await says(page, 0), before);
    await tap(page, "runway-to");
    await tap(page, "own-runway");
    await tap(page, "drop-runway");
    await close(page);
    assert.match(await says(page, 1), /^Landing EDFE Runway 26/);
    assert.deepEqual(await keptOwn(page), {});

    await ownRunway(page, "to", "1000", "Paved");
    await close(page);
    await goTo(page, "aircraft");
    assert.match(
      await allOf(page.locator(".stored")),
      /your distances, minima, runways, rates and powers/,
    );
    await forgetAll(page);
    await pane(page)
      .getByText(
        "your own distances, crosswind limits, weather minima, runways, rates",
      )
      .waitFor();
    await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    await headline(page).getByText("Plan and compare").waitFor();
    assert.deepEqual((await kept(page)).browser, {});
    await fly(page, url);
    assert.match(await says(page, 1), /^Landing EDFE Runway 26/);
  },
);

/** From the right on both runways, more of it in gusts at EDFE. */
const beside = windOf(always(320, 12));
/** Types in the most crosswind the pilot wants. */
async function limitTo(page, knots) {
  await tap(page, "own");
  await page.locator("#own-cross").fill(knots);
  await tap(page, "keep-own");
}
/** The wind at an airfield in words, with a "(!)" for each amber dot. */
const winds = (page, i) =>
  lanes(page)
    .nth(i)
    .locator(".gale")
    .last()
    .evaluate((one) => {
      const copy = /** @type {HTMLElement} */ (one.cloneNode(true));
      for (const dot of copy.querySelectorAll(".dot.amber")) {
        dot.replaceWith("(!)");
      }
      return copy.textContent.replace(/\s+/g, " ");
    });

browserTest(
  "more crosswind than the pilot wants is marked, and none without a limit",
  { ...PC, answer: beside },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    await page.getByText("Getting METAR").waitFor({ state: "detached" });
    const before = await textOf(page.locator(".plan"));
    const own = await keptOwn(page);
    const [there, dest] = [await winds(page, 0), await winds(page, 1)];
    assert.doesNotMatch(before, /over your|Crosswind/);
    const [, across, most] = /, (\d+) from the right, (\d+) in gusts$/.exec(
      dest,
    );
    assert.ok(Number(across) < Number(most), dest);

    // What can't be is said, and nothing kept.
    await limitTo(page, "100");
    assert.match(await textOf(pane(page)), /1 to 99 kt, please\./);
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "own-cross",
    );
    assert.deepEqual(await keptOwn(page), own);

    // Exactly at it is within it.
    await page.locator("#own-cross").fill(`${most} kt`);
    await tap(page, "keep-own");
    assert.equal(await textOf(page.locator(".plan")), before);

    const limit = Number(most) - 1;
    await limitTo(page, String(limit));
    assert.equal(await winds(page, 0), there);
    assert.equal(
      await winds(page, 1),
      dest.replace(", ", ", (!)") + `, over your ${limit} kt`,
    );
    assert.equal(
      await notes(page),
      `Alternate EDKB is tight. Crosswind at EDFE is over your ${limit} kt. Runways`,
    );
    assert.equal((await runwaysSaid(page)).mark, "amber");

    // It is told of each runway there is to pick, and the one taken stays.
    const taken = await textOf(lanes(page).nth(1).locator(".rwy"));
    await tap(page, "runway-to");
    const rows = pane(page).locator(".strip-of");
    assert.match(
      await textOf(rows.filter({ hasText: "26" }).first()),
      /, over your limit for crosswind/,
    );
    assert.equal(
      await rows.locator(".beside .dot.amber").count(),
      await rows.getByText("over your limit").count(),
    );
    await close(page);
    assert.equal(await textOf(lanes(page).nth(1).locator(".rwy")), taken);

    // At all of them, after a reload, too, and on a phone.
    await limitTo(page, "3");
    await page.reload();
    await lanes(page).first().waitFor();
    assert.match(await winds(page, 0), /over your 3 kt$/);
    assert.match(await winds(page, 2), /over your 3 kt$/);
    assert.match(
      await notes(page),
      /^Alternate EDKB is tight\. Crosswind at EDKB and EDFE is over your 3 kt\. Runways$/,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    assert.match(
      await notes(page),
      /^Alternate EDKB is tight\. Crosswind at EDKB and EDFE is over your 3 kt\. Runways$/,
    );

    // The handbook's distances leave it, and an empty field takes it away.
    await tap(page, "own");
    assert.equal(await page.locator("#own-cross").inputValue(), "3");
    assert.equal(await act(page, "drop-own").count(), 0);
    await page.locator("#own-takeoff").fill("700");
    await tap(page, "keep-own");
    await tap(page, "own");
    await tap(page, "drop-own");
    assert.match(await winds(page, 0), /over your 3 kt$/);
    await limitTo(page, "");
    assert.deepEqual(await keptOwn(page), own);
    assert.equal(await page.getByText("over your").count(), 0);
  },
);

/** Checks that the line of the runways isn't cut. */
async function isWhole(page) {
  const line = page
    .locator('.strip-line > span, [data-do="tile-runways"] > b')
    .first();
  assert.ok(
    await line.evaluate((one) => one.scrollWidth <= one.clientWidth),
    `${page.viewportSize().width} px: ${await notes(page)}`,
  );
}

browserTest(
  "too much crosswind fits beside all else at every width",
  { ...PC, answer: windOf(always(20, 14)) },
  async ({ page, url }) => {
    await fly(page, url, alternate());
    await addWind(page);
    await ownRunway(page, "from", "400", "Grass", "11");
    await close(page);
    await limitTo(page, "8");
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 820, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        assert.deepEqual(await faults(page), [], `${colorScheme}, ${width} px`);
        assert.match(await notes(page), /too short\. Crosswind .*EDFE/);
        if (width >= 1024) {
          await isWhole(page);
        }
        for (const name of ["own", "runway-to"]) {
          await tap(page, name);
          assert.deepEqual(await faults(page), [], `${name}, ${width} px`);
          await close(page);
        }
      }
    }
    // And where both are too short.
    await ownRunway(page, "to", "300", "Grass", "26");
    await close(page);
    await page.setViewportSize({ width: 390, height: 900 });
    await settled(page);
    assert.match(
      await notes(page),
      /^EDKB is \d+ m too short\. EDFE is \d+ m too short\. Crosswind at EDKB and EDFE is over your 8 kt\. Runways/,
    );
    await limitTo(page, "12");
    assert.match(await notes(page), /over your 12 kt\. Runways$/);
  },
);

browserTest(
  "the line of the crosswind is whole, with an alternate, too",
  { ...PC, answer: windOf(always(20, 14)) },
  async ({ page, url }) => {
    // Cologne Bonn, a third airfield.
    await fly(page, url, alternate("N505157.20 E0070833.79"));
    await addWind(page);
    await limitTo(page, "8");
    const lineAt = async (width) => {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      await isWhole(page);
      return (await notes(page)).replace(/ Runways$/, "");
    };
    const all = "Crosswind at EDKB, EDFE and EDDK is over your 8 kt.";
    assert.equal(await lineAt(1440), all);
    assert.equal(await lineAt(1024), all);

    await ownRunway(page, "from", "400", "Grass", "11");
    await close(page);
    const short = /^EDKB is \d+ m too short\. /;
    for (const width of [1024, 1440]) {
      const line = await lineAt(width);
      assert.match(line, short);
      assert.equal(line.replace(short, ""), all);
    }

    await page.setViewportSize(PC.viewport);
    await limitTo(page, "12");
    await ownRunway(page, "to", "300", "Grass", "26");
    await close(page);
    for (const width of [1024, 1440]) {
      assert.match(
        await lineAt(width),
        /^EDKB (is .* EDFE is|and EDFE too short)/,
      );
    }
  },
);

browserTest(
  "a handbook that ends below the maximum weight counts for less",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url, (text) =>
      text
        .replace('Name="Diamond DA40D"', 'Name="Beechcraft Bonanza A36TC"')
        .replace('Type="DA40"', 'Type="BE36"')
        .replace('"MoDiesel" AlternateFuelType="JetA"', '"AvGas100LL"')
        .replace('MaximumWeight="1150.', 'MaximumWeight="1828.'),
    );
    const before = await says(page, 0);
    assert.match(before, /needs \d+–\d+ m/);
    await tap(page, "own");
    const said = () => textOf(pane(page));
    assert.match(
      await said(),
      /By the A36TC's handbook, revision A13, which has none at 1,828 kg\. One of yours counts with general rules for the rest\./,
    );
    assert.doesNotMatch(await said(), /No handbook/);
    assert.equal(await page.locator("#own-takeoff").inputValue(), "");
    await page.locator("#own-takeoff").fill("900");
    await tap(page, "keep-own");
    assert.match(await says(page, 0), /too short/);
    await tap(page, "own");
    assert.match(await said(), /Use the handbook/);
    await tap(page, "drop-own");
    assert.equal(await says(page, 0), before);
  },
);

browserTest(
  "a handbook with only one of the distances says which it lacks",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url, (text) =>
      text
        .replace('Name="Diamond DA40D"', 'Name="Cessna 182T"')
        .replace('Type="DA40"', 'Type="C182"')
        .replace('"MoDiesel" AlternateFuelType="JetA"', '"AvGas100LL"')
        .replace('MaximumWeight="1150.', 'MaximumWeight="1406.'),
    );
    await tap(page, "own");
    const said = await textOf(pane(page));
    assert.match(said, /unless you enter another one/);
    assert.equal(said.match(/The handbook has none at 1,406 kg\./g)?.length, 1);
    assert.notEqual(await page.locator("#own-takeoff").inputValue(), "");
    assert.equal(await page.locator("#own-landing").inputValue(), "");
  },
);

browserTest(
  "a runway that is much longer is cut, and the others aren't stubs",
  { ...PC },
  async ({ page, url }) => {
    /** The part of the picture each runway fills, and whether it is cut. */
    const drawn = () =>
      lanes(page).evaluateAll((all) =>
        all.map((lane) => {
          const [ground, strip] = [".ground", ".strip"].map((one) =>
            lane.querySelector(one).getBoundingClientRect(),
          );
          const line = getComputedStyle(
            lane.querySelector(".ground"),
            "::after",
          );
          return [
            Math.round((strip.width / ground.width) * 100),
            line.content !== "none",
          ];
        }),
      );
    await fly(page, url);
    assert.deepEqual((await drawn())[1], [100, false]);
    await ownRunway(page, "to", "3600", "Paved");
    await close(page);
    const [[share, isCut], long] = await drawn();
    assert.ok(share > 35, `${share} %`);
    assert.equal(isCut, false);
    assert.deepEqual(long, [100, true]);
    assert.match(await textOf(lanes(page).nth(1)), /3,600 m/);
    assert.deepEqual(await faults(page), []);

    // Also of an aircraft whose distances nobody knows, but not up to 2,000 m.
    const unknown = (text) => text.replace('Type="DA40"', 'Type="ZZZZ"');
    await open(page, await changed(THERE, unknown));
    await page.locator(".lane .bare").first().waitFor();
    await settled(page);
    assert.deepEqual(await drawn(), [
      [50, false],
      [100, true],
    ]);
    await ownRunway(page, "to", "2000", "Paved");
    await close(page);
    assert.deepEqual(await drawn(), [
      [40, false],
      [100, false],
    ]);
  },
);

browserTest(
  "before a displaced threshold are arrows: to take off from, not to land on",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url);
    // EDFE's 26 has one, EDKB's 29 none.
    const arrows = lanes(page).locator(".arrows");
    /** How many px its arrows have, and how far they and the paint begin. */
    const drawn = () =>
      arrows.evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        const seen = el.querySelector("svg").getBoundingClientRect();
        const paint = el.parentElement.querySelector(".paint");
        return {
          whole: seen.width / 24,
          high: seen.height,
          spare: seen.left - left,
          ends: right - seen.right,
          paint: paint.getBoundingClientRect().left - right,
        };
      });
    const checkArrows = async () => {
      const { whole, high, spare, ends, paint } = await drawn();
      assert.ok(whole >= 2, `${whole}`);
      assert.ok(Math.abs(whole - Math.round(whole)) < 0.05, `${whole}`);
      assert.ok(high > 30 && spare >= 0 && spare < 24.1, `${high}, ${spare}`);
      assert.ok(Math.abs(ends) < 0.6 && Math.abs(paint) < 0.6, `${paint}`);
    };
    assert.equal(await arrows.count(), 1);
    await checkArrows();
    // Its landing isn't there: that is darker.
    assert.equal(await lanes(page).locator(".strip u").count(), 1);

    await open(page, await exampleFile("EDFE-EDKB.flightplan"));
    await lanes(page).first().getByText("EDFE").waitFor();
    await settled(page);
    assert.equal(await arrows.count(), 0);
    await tap(page, "runway-from");
    const row = (name) =>
      pane(page).locator(`.strip-of:has([value="${name}"])`);
    const note =
      /The 234 m before the displaced threshold count for a takeoff\. That is right with arrows on them, not with chevrons or crosses\./;
    await row("26").click();
    assert.match(await textOf(pane(page)), note);
    // Drawn as it is, and counted from the runway's end on.
    await checkArrows();
    assert.equal(await lanes(page).locator(".strip u").count(), 0);
    const [ground, roll] = await lanes(page)
      .first()
      .evaluate((el) =>
        [".ground", ".ground > i"].map(
          (at) => el.querySelector(at).getBoundingClientRect().left,
        ),
      );
    assert.ok(Math.abs(ground - roll) < 0.6, `${ground}, ${roll}`);
    await row("08").click();
    assert.doesNotMatch(await textOf(pane(page)), /displaced threshold count/);
    await close(page);
    // The pilot's own length may be without that part.
    await ownRunway(page, "from", "1000", "Paved", "26");
    assert.doesNotMatch(await textOf(pane(page)), /displaced threshold count/);
    assert.equal(await arrows.count(), 0);
  },
);

browserTest(
  "what is painted on a runway stands on no hatching",
  // Playwright brings a style of its own for a picture.
  { ...PC, wrong: /Refused to apply a stylesheet/ },
  async ({ page, url }) => {
    // Of EDFE's 26 a takeoff has 234 m before the threshold: it needs less.
    const file = await exampleFile("EDFE-EDKB.flightplan");
    await fly(page, url);
    await open(page, file);
    await lanes(page).first().getByText("EDFE").waitFor();
    await tap(page, "runway-from");
    await pane(page).locator('.strip-of:has([value="26"])').click();
    await close(page);
    const ground = lanes(page).first().locator(".ground");
    const hide = (selector) =>
      ground.evaluate((one, which) => {
        for (const part of one.querySelectorAll(".paint, .adv, .feet")) {
          part.style.visibility = part.matches(which) ? "hidden" : "";
        }
      }, selector);
    for (const metres of ["190", "210", "240"]) {
      await tap(page, "own");
      await page.locator("#own-takeoff").fill(metres);
      await page.locator("#own-takeoff").press("Enter");
      await pane(page).waitFor({ state: "hidden" });
      for (const [width, colorScheme] of [
        [390, "dark"],
        [1440, "light"],
      ]) {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const number = ground.locator("em").first();
        await number.scrollIntoViewIfNeeded();
        const clip = await number.boundingBox();
        await hide(".paint");
        const hatched = await page.screenshot({ clip });
        await hide(".paint, .adv");
        const bare = await page.screenshot({ clip });
        await hide("none");
        const how = `${metres} m, ${width} px`;
        assert.ok(hatched.equals(bare), how);
        assert.ok(!bare.equals(await page.screenshot({ clip })), how);
      }
    }
  },
);

browserTest(
  "beyond a runway's end the hatching is whole",
  { ...PC, wrong: /Refused to apply a stylesheet/ },
  async ({ page, url }) => {
    // It ends 46 m behind the threshold of EDFE's 26, and 50 m are needed.
    await fly(page, url);
    await ownRunway(page, "to", "280", "Paved", "26");
    await close(page);
    await tap(page, "own");
    await page.locator("#own-landing").fill("50");
    await page.locator("#own-landing").press("Enter");
    await pane(page).waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 390, height: 900 });
    await settled(page);
    const past = lanes(page).nth(1).locator(".adv.past");
    await past.scrollIntoViewIfNeeded();
    const clip = await past.boundingBox();
    const seen = await page.screenshot({ clip });
    await past.evaluate((one) => {
      one.style.mask = "none";
    });
    assert.ok(seen.equals(await page.screenshot({ clip })));
  },
);

browserTest(
  "why it is this runway is true of the only one, too",
  { ...PC, answer: windOf(always(290, 3)) },
  async ({ page, url }) => {
    await fly(page, url);
    const lead = async (role) => {
      await tap(page, "runway-" + role);
      const said = await pane(page).locator(".lead").allTextContents();
      await close(page);
      return said;
    };
    // EDFE has a shorter one of grass, EDKB none: which it is its row says.
    assert.deepEqual(await lead("from"), []);
    assert.deepEqual(await lead("to"), ["Runway 26. It is the longest."]);
    await addWind(page);
    assert.deepEqual(await lead("from"), [
      "Runway 29. It has more of the wind from ahead.",
    ]);
    assert.deepEqual(await lead("to"), ["Runway 26. It is the longest."]);
  },
);

browserTest(
  "each part of the page has a name of its own",
  { ...PC },
  async ({ page, url }) => {
    // The alternate has the displaced threshold of the destination.
    await fly(page, url, alternate("N495818.91 E0083749.22"));
    assert.equal(await lanes(page).locator(".arrows").count(), 2);
    const ids = await page
      .locator("[id]")
      .evaluateAll((all) => all.map(({ id }) => id));
    assert.deepEqual(ids, [...new Set(ids)]);
  },
);

browserTest(
  "with a large text what is left stands clear of the runway's button",
  { ...PHONE, viewport: { width: 320, height: 700 } },
  async ({ page, url }) => {
    await fly(page, url);
    await ownRunway(page, "to", "3600", "Paved");
    await close(page);
    for (const size of ["16px", "20px", "24px", "32px"]) {
      await page.evaluate((px) => {
        document.documentElement.style.fontSize = px;
      }, size);
      await settled(page);
      const over = await lanes(page).evaluateAll((all) =>
        all.map((lane) => {
          const [button, left] = [".rwy > span", ".spare"].map((one) =>
            lane.querySelector(one).getBoundingClientRect(),
          );
          // Half a pixel is rounding.
          const isBeside = left.left > button.right - 0.5;
          const isBelow = left.top > button.bottom - 0.5;
          return isBeside || isBelow
            ? []
            : [button, left].map((one) => JSON.stringify(one));
        }),
      );
      assert.deepEqual(over, [[], []], size);
    }
  },
);

browserTest(
  "with a large text a runway's number still fits on it",
  { ...PHONE },
  async ({ page, url }) => {
    await fly(page, url);
    const textSize = (px) =>
      page.evaluate((size) => {
        document.documentElement.style.fontSize = size;
      }, px);
    for (const surface of ["Paved", "Grass", "Not known"]) {
      await textSize("");
      await ownRunway(page, "to", "900", surface, "26L");
      await close(page);
      await textSize("32px");
      await settled(page);
      const [ground, number] = await lanes(page)
        .nth(1)
        .locator(".ground, .paint em")
        .evaluateAll((all) =>
          all.map((one) => {
            const { top, bottom } = one.getBoundingClientRect();
            return { top, bottom };
          }),
        );
      const how = `${surface}: ${JSON.stringify([ground, number])}`;
      assert.ok(number.bottom - number.top > 15, how);
      assert.ok(number.top >= ground.top, how);
      assert.ok(number.bottom <= ground.bottom, how);
    }
  },
);

browserTest(
  "in the example they are only tried, and an own one stays as it was",
  { ...PC },
  async ({ page, url }) => {
    await fly(page, url);
    await ownRunway(page, "to", "1000", "Paved");
    await close(page);
    const own = await keptOwn(page);
    const other = await page.context().newPage();
    // The example is for whoever has no flight.
    await visitAnew(other, url);
    await tap(other, "example");
    await lanes(other).first().waitFor();
    assert.match(await says(other, 1), /^Landing EDFE Runway 26/);
    await tap(other, "own");
    assert.match(await textOf(pane(other)), /In the example it counts until/);
    await other.locator("#own-takeoff").fill("1100");
    await tap(other, "keep-own");
    assert.match(await says(other, 0), /too short/);
    assert.deepEqual(await keptOwn(other), own);
    await other.close();
  },
);

browserTest(
  "an aircraft without figures says so once, and takes the pilot's",
  { ...PC },
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await exampleFile(THERE), await exampleFile(CESSNA));
    await lanes(page).first().waitFor();
    await page
      .locator(".hero")
      .getByRole("radio", { name: /^Aircraft/ })
      .click({ force: true });
    await row(page, "D-EYYY").click({ force: true });
    const said = await textOf(page.locator(".runways"));
    assert.match(
      said,
      /^Takeoff and landing No distances known for a Cessna 172: enter your own\. Enter your own distances Takeoff/,
    );
    assert.equal(said.match(/No distances known/g).length, 1);
    assert.doesNotMatch(said, /needs|left/);
    assert.equal(
      await picture(page, 0).getAttribute("aria-label"),
      "800\u00a0m long",
    );
    assert.match(
      await limitsOf(page),
      /Not checked: .*runways, (?:terrain|obstacles), airspace\./,
    );
    assert.deepEqual(await faults(page), []);

    await tap(page, "own");
    await page.locator("#own-takeoff").fill("450");
    await tap(page, "keep-own");
    assert.match(await says(page, 0), /needs \d+–\d+ m/);
    // The other one is still to be entered.
    assert.match(
      await says(page, 1),
      /No distances known for a Cessna 172: enter your own\. Enter it/,
    );
    await tap(page, "own-to");
    await page.locator("#own-landing").fill("400");
    await tap(page, "keep-own");
    assert.match(await says(page, 1), /needs \d+–\d+ m/);
    assert.match(
      await textOf(page.locator(".runways")),
      /ground and air: how much of each isn't known .*By your own figures and general rules\./,
    );
    assert.doesNotMatch(await limitsOf(page), /runways/);
  },
);

browserTest(
  "a route that names no aircraft asks for no figures nobody could keep",
  { ...PHONE },
  async ({ page, url }) => {
    await fly(page, url, (text) =>
      text.replace(/<Aircraft [\s\S]*?<\/Aircraft>/, ""),
    );
    const said = await textOf(page.locator(".runways"));
    assert.match(
      said,
      /^Takeoff and landing No distances known: nothing here names the aircraft\. Takeoff/,
    );
    assert.doesNotMatch(said, /\bown\b|[Ee]nter/);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);

browserTest(
  "an airfield without a runway says so, and with a code it can get one",
  { ...PHONE },
  async ({ page, url }) => {
    await page.route("**/airports.txt", async (request) => {
      const text = await (await request.fetch()).text();
      // Its places are by their latitude.
      const body = text.replace(
        "M\tEDDF",
        "A\tEDXX\tNowhere\t50.000\t7.933\t500\n$&",
      );
      await request.fulfill({ body });
    });
    // Near none.
    await fly(page, url, alternate("N510000.00 E0060000.00"));
    assert.match(await says(page, 2), /No runway known here\.$/);
    assert.equal(await act(page, "runway-alternate").count(), 0);
    assert.deepEqual(await faults(page, { touch: true }), []);

    await fly(page, url, alternate("N500000.00 E0075558.80"));
    // It says that the file is a new one, over the page.
    await tap(page, "close-notice");
    assert.match(
      await says(page, 2),
      /^Alternate EDXX Set runway No runway known here\. Set its length to see what is left\.$/,
    );
    assert.deepEqual(await faults(page, { touch: true }), []);
    // There is nothing to pick from yet, so the form is there at once.
    await tap(page, "runway-alternate");
    await page.locator("#own-length").fill("640");
    await tap(page, "keep-runway");
    assert.match(
      await textOf(pane(page)),
      /^.*Runway at EDXX Your runway\. It is your own\./,
    );
    await close(page);
    assert.match(
      await says(page, 2),
      /^Alternate EDXX Your runway .* 640 m yours, surface not known, as grass/,
    );
  },
);
