/**
 * The whole page as a pilot goes through it: every question, by a finger
 * and by keys alone, and how each page of it looks on the way at every
 * width, with text of twice the size as well.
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
  awake,
  answerOf,
  exampleFile,
  goTo,
  importAs,
  open,
  settled,
  tap,
} from "./pilot.js";
import { windOf } from "./weather.js";

const THERE = "EDKB-EDFE.flightplan";
const NORTH = "EDKB-EDFE north.flightplan";

/** Stands in for SimBrief and Open-Meteo. */
const answer = (request) => windOf()(request) ?? answerOf(PLAN);

/** The page's answers, in one line. */
const answers = async (page) =>
  (await page.locator(".nums").innerText()).replace(/\s+/g, " ").trim();

const flight = (page) => page.locator(".facts").waitFor();

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `each question is compared and picked from, on a ${device}`,
    options,
    async ({ page, url }) => {
      await page.goto(url);
      await open(page, THERE, NORTH, CESSNA);
      await flight(page);
      const hero = page.locator(".hero");
      const picks = {
        Altitude: "6,500",
        Power: "75 %",
        Route: "north",
        Aircraft: "D-EYYY",
      };
      const seen = [await answers(page)];
      for (const [question, choice] of Object.entries(picks)) {
        await hero
          .getByRole("radio", { name: new RegExp("^" + question) })
          .click();
        const option = hero.getByRole("radio", {
          name: new RegExp("^" + choice),
        });
        assert.equal(await option.getAttribute("aria-checked"), "false");
        await option.click();
        assert.equal(await option.getAttribute("aria-checked"), "true");
        const now = await answers(page);
        assert.ok(!seen.includes(now), `${question}: ${now}`);
        seen.push(now);
      }
      // All four go to SimBrief. The north's steps are moved as much as the
      // other route is by 6,500 ft, from 5,500 ft at most to 7,500 ft.
      const to = await act(page, "to-simbrief").getAttribute("href");
      const { searchParams: sent } = new URL(to);
      assert.equal(sent.get("fl"), "7500");
      assert.match(sent.get("route"), /504255N0072806E/);
      assert.equal(sent.get("reg"), "D-EYYY");
      await tap(page, "undo");
      assert.equal(await answers(page), seen[0]);
    },
  );
}

browserTest(
  "a pilot gets all the way by keys alone",
  { ...PC, answer },
  async ({ page, url }) => {
    const { keyboard } = page;
    const at = () =>
      page.evaluate(() => {
        const { activeElement: at } = document;
        // The field for files lies over what shows it, and isn't seen.
        const element = at.closest(".file") ?? at;
        // What is picked has a line of its own, in another colour.
        const isMarked = (one) => {
          const hit = one.matches(".fd-option") && one.querySelector(".fd-hit");
          const { stroke, color } = getComputedStyle(hit || one);
          return hit && stroke === color;
        };
        const { outlineStyle, strokeWidth } = getComputedStyle(element);
        return {
          name: (at.getAttribute("aria-label") ?? at.textContent).trim(),
          isSeen:
            outlineStyle !== "none" ||
            isMarked(element) ||
            parseFloat(strokeWidth) > 1 ||
            getComputedStyle(element.closest("li") ?? element).outlineStyle !==
              "none",
        };
      });
    /** Goes on to what has the name, as far as it is. */
    const goOn = async (name) => {
      for (let i = 0; i < 40; i++) {
        await keyboard.press("Tab");
        const now = await at();
        if (name.test(now.name)) {
          assert.ok(now.isSeen, `nothing shows that keys are at ${now.name}`);
          return;
        }
      }
      assert.fail(`no key gets to ${name}`);
    };

    await page.goto(url);
    await page.waitForFunction(() => "planner" in globalThis);
    const chooser = page.waitForEvent("filechooser");
    await goOn(/^Open SkyDemon files/);
    await keyboard.press("Enter");
    await (await chooser).setFiles([await exampleFile(THERE)]);
    await flight(page);
    // The keys go on from the flight's name, which a screen reader reads.
    assert.equal((await at()).name, "EDKB-EDFE");

    const before = await answers(page);
    await goOn(/^Altitude/);
    await goOn(/^4,500 ft/);
    await keyboard.press("ArrowUp");
    const picked = await answers(page);
    assert.notEqual(picked, before);
    await goOn(/^Back to the plan/);
    await keyboard.press("Enter");
    assert.equal(await answers(page), before);

    // What is open above the page keeps the keys, and gives them back.
    await page.evaluate(() => document.activeElement.blur());
    await goOn(/^Change/);
    await keyboard.press("Enter");
    await page.locator("dialog[open]").waitFor();
    await keyboard.press("Tab");
    assert.ok(
      await page.evaluate(() => !!document.activeElement.closest("dialog")),
    );
    await keyboard.press("Escape");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.match((await at()).name, /^Change/);

    await page.evaluate(() => document.activeElement.blur());
    await goOn(/^Import latest SimBrief plan/);
    await keyboard.press("Enter");
    await page.locator("#simbrief-user").waitFor();
    await keyboard.type("pilot");
    await keyboard.press("Enter");
    await page.locator(".only").waitFor();
    assert.equal((await at()).name, "EDKB-EDFE");
  },
);

for (const forcedColors of ["none", "active"]) {
  browserTest(
    `the keys are seen on the choice picked, with forced colors ${forcedColors}`,
    { ...PHONE, answer },
    async ({ page, url }) => {
      await page.emulateMedia({ forcedColors });
      await page.goto(url);
      await open(page, THERE);
      await flight(page);
      const picked = page.locator('.fd-option[aria-checked="true"]');
      const line = () =>
        picked.locator(".fd-hit").evaluate((one) => {
          const { stroke, strokeWidth } = getComputedStyle(one);
          return { stroke, width: parseFloat(strokeWidth) };
        });
      const before = await line();
      await page.keyboard.press("Tab");
      await picked.evaluate((one) => one.focus());
      const now = await line();
      assert.notEqual(now.stroke, before.stroke);
      assert.ok(now.width > before.width, `${before.width}, ${now.width} px`);
    },
  );
}

browserTest(
  "with a reader's own spacing nothing is wider than a phone",
  { ...PHONE, answer },
  async ({ page, url }) => {
    await page.goto(url);
    await page.evaluate(() => {
      const sheet = new globalThis.CSSStyleSheet();
      sheet.replaceSync(
        "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important }",
      );
      document.adoptedStyleSheets = [sheet];
    });
    await open(page, THERE);
    await flight(page);
    await settled(page);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    assert.equal(wide, 390);
  },
);

/** A plan of SimBrief with an aircraft that isn't here, or is another. */
const PLANS = "internal/simbrief/testdata/";

browserTest(
  "of many notes a few are shown first, those to check before others",
  { ...PC, answer: () => answerOf(PLANS + "ofp-airframe.json") },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    // What is missing is said once, where the way on is.
    const need = /^DEXXX.* isn't here: its file brings/;
    await page.locator(".need").getByText(need).waitFor();
    assert.equal(await page.getByText(need).count(), 1);

    await open(page, DA40);
    await page.locator(".nums").waitFor();
    const notes = page.locator(".notes p:not(.strip-line)");
    await notes.nth(1).waitFor();
    assert.equal(await notes.count(), 2);
    await notes.first().getByText("is of type DA40, not C182").waitFor();
    await page.getByRole("button", { name: /^\d more$/ }).click();
    assert.ok((await notes.count()) > 2);
    assert.equal(await act(page, "more-notes").count(), 0);
  },
);

/**
 * The page's stages, each from the one before it. The files are the
 * example's, so that every kind of thing is there: several routes and
 * aircraft, a plan of SimBrief, and more than fits a line.
 */
const STAGES = {
  start: async (page) => {
    await awake(page);
    // All that a start keeps a busy PC with is done by then.
    await page.waitForFunction(() => "planner" in globalThis);
  },
  flight: async (page) => {
    const long = await exampleFile(THERE);
    await open(page, NORTH, CESSNA, {
      ...long,
      name: "Our Sunday trip along the river to the grass strip.flightplan",
      buffer: Buffer.from(
        long.buffer
          .toString()
          // An airfield nobody has a code for, so that the file names it.
          .replace("N495818.92 E0083749.24", "N494318.92 E0083149.24"),
      ),
    });
    await flight(page);
  },
  "flight in the wind": async (page) => {
    await tap(page, "wind");
    await page.locator('[data-wind="counted"]').waitFor();
    // A tap at once would be the second of a double click.
    await page.waitForTimeout(550);
  },
  "SimBrief's plan": async (page) => {
    await tap(page, "flights");
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".only").waitFor();
  },
  aircraft: async (page) => {
    await goTo(page, "aircraft");
    await page.locator(".cmp").waitFor();
  },
};

/** The sheets of a page, opened by what does their name, where it is. */
const SHEETS = {
  flight: ["rate", "load-fuel"],
  "flight in the wind": ["wind"],
  aircraft: ["to-simbrief", "to-skydemon"],
};

/** Phones, a tablet both ways and a PC, and with text of twice the size. */
const WIDTHS = {
  "a finger's": [320, 390, 744, 820, 1180],
  "a mouse's": [1024, 1440, 1920],
  // The page's widths are all in em, so half of one is as twice the text:
  // a phone's, a tablet's both ways and a PC's.
  "large text's": [195, 410, 590, 720],
};

for (const [kind, widths] of Object.entries(WIDTHS)) {
  const touch = kind !== "a mouse's";
  browserTest(
    `nothing overlaps, is cut, too small or faint at ${kind} widths`,
    { ...(touch ? PHONE : PC), answer },
    async ({ page, url }) => {
      const wrong = [];
      const look = async (stage, width) => {
        for (const text of await faults(page, { touch, cuts: true })) {
          wrong.push(`${stage}, ${width} px: ${text}`);
        }
      };
      await page.goto(url);
      for (const [stage, reach] of Object.entries(STAGES)) {
        await reach(page);
        // Only the colours differ from one look to the other: each look is
        // measured at every second width.
        for (const [i, width] of widths.entries()) {
          await page.setViewportSize({
            width,
            height: width > 900 ? 820 : 844,
          });
          await page.emulateMedia({ colorScheme: i % 2 ? "dark" : "light" });
          // The drawing follows its width, on a busy PC not at once.
          await settled(page);
          await look(stage, width);
          for (const sheet of SHEETS[stage] ?? []) {
            if (await act(page, sheet).isVisible()) {
              await tap(page, sheet);
              await look(sheet, width);
              await page.keyboard.press("Escape");
            }
          }
        }
        await page.setViewportSize({ width: 820, height: 844 });
      }
      assert.deepEqual([...new Set(wrong)], []);
    },
  );
}
