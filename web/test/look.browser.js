/**
 * What the styles do for a pilot who reads the page otherwise: by the keys,
 * on paper, and in the colours of a contrast theme.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  answerOf,
  changed,
  exampleFile,
  goTo,
  open,
  PC,
  PHONE,
  PLAN,
  settled,
  tap,
  textOf,
} from "./pilot.js";

const ROUTES = ["EDKB-EDFE.flightplan", "EDKB-EDFE north.flightplan"];

/** Opens the page with two routes and both aircraft. */
async function plan(page, url) {
  await page.goto(url);
  await open(page, ...ROUTES, DA40, CESSNA);
  await page.locator(".plan .facts").waitFor();
  await settled(page);
}

/** Whether something of a selector is shown, for each selector. */
const shown = (page, selectors) =>
  page.evaluate(
    (all) =>
      all.filter((one) =>
        [...document.querySelectorAll(one)].some((element) =>
          element.checkVisibility({ visibilityProperty: true }),
        ),
      ),
    selectors,
  );

browserTest(
  "the bar covers nothing the keys come to, nor moves the page itself",
  { ...PHONE, viewport: { width: 390, height: 520 } },
  async ({ page, url }) => {
    await plan(page, url);
    // From here on it is the keys that move the focus.
    await page.keyboard.press("Tab");
    const covered = await page.evaluate(() => {
      const bar = document.querySelector(".bar");
      const bottomOf = (element) => element.getBoundingClientRect().bottom;
      return [...document.querySelectorAll("main [data-do], main [tabindex]")]
        .filter((element) => element.checkVisibility())
        .flatMap((element) => {
          // Where the bar is, so that the browser sees it on the page.
          window.scrollBy(0, bottomOf(element) - window.innerHeight);
          element.focus();
          const under = bottomOf(element) - bar.getBoundingClientRect().top;
          return under > 0 ? [`${element.textContent}: ${under} px`] : [];
        });
    });
    assert.deepEqual(covered, []);
    const moved = await page.evaluate(() => {
      window.scrollTo(0, 200);
      for (const element of document.querySelectorAll(".bar a, .bar button")) {
        element.focus();
      }
      return window.scrollY - 200;
    });
    assert.equal(moved, 0);
  },
);

browserTest(
  "on paper are the figures, and nothing to press",
  PC,
  async ({ page, url }) => {
    await plan(page, url);
    const press = [".btn", ".go", ".top .tabs"];
    assert.deepEqual(await shown(page, press), press);
    await page.emulateMedia({ media: "print" });
    assert.deepEqual(await shown(page, press), []);
    const read = [".nums .v", ".fd-axis", ".legs", ".gauge"];
    assert.deepEqual(await shown(page, read), read);
    // A browser leaves out what lies behind the words, unless told so.
    const inks = await page
      .locator(".segs i")
      .evaluateAll((parts) =>
        parts.map(
          (part) =>
            getComputedStyle(part).printColorAdjust ??
            getComputedStyle(part).webkitPrintColorAdjust,
        ),
      );
    assert.deepEqual([...new Set(inks)], ["exact"]);
  },
);

// Only Chromium prints for a test.
browserTest(
  "a flight goes on one sheet, and is printed as it stands",
  { ...PC, only: "chromium" },
  async ({ page, url }) => {
    const margin = Object.fromEntries(
      ["top", "right", "bottom", "left"].map((side) => [side, "10mm"]),
    );
    await page.addInitScript(() => sessionStorage.clear());
    for (const width of [390, 800, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await open(page, "EDKB-EDFE.flightplan");
      await page.locator(".plan .facts").waitFor();
      await settled(page);
      // Made anew for the width of the sheet, it would lose what has moved to
      // one the browser didn't count.
      const cards = await page.locator(".cards").elementHandle();
      const pdf = await page.pdf({ format: "A4", margin });
      const sheets = pdf.toString("latin1").match(/\/Type \/Page\b/g);
      assert.equal(sheets.length, 1, `${width} px`);
      assert.ok(await cards.evaluate((one) => one.isConnected), `${width} px`);
    }
  },
);

browserTest(
  "a contrast theme shows what is picked, and the parts of a bar",
  { ...PC, forcedColors: "active" },
  async ({ page, url }) => {
    await plan(page, url);
    const fills = (selector, of = "backgroundColor") =>
      page
        .locator(selector)
        .locator("visible=true")
        .evaluateAll(
          (all, name) => all.map((one) => getComputedStyle(one)[name]),
          of,
        );
    const [tab, otherTab] = await fills(".top .tab");
    assert.notEqual(tab, otherTab);
    const [question, otherQuestion] = await fills(".fd-questions button");
    assert.notEqual(question, otherQuestion);
    const options = await fills(".fd-option .fd-hit", "stroke");
    assert.equal(options.filter((stroke) => stroke !== options[0]).length, 1);
    const parts = await fills(".gauge.w .segs i");
    assert.ok(new Set(parts).size > 1, String(parts));
  },
);

browserTest(
  "the leg the mouse is at can be read as well as the others",
  PC,
  async ({ page, url }) => {
    await plan(page, url);
    await page.locator(".legs tbody tr").last().hover();
    await page.locator(".legs tr.on").waitFor();
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await settled(page);
      assert.deepEqual(await faults(page), [], colorScheme);
    }
  },
);

browserTest(
  "how little fuel is left has room beside the weight",
  PHONE,
  async ({ page, url }) => {
    const route = await exampleFile(ROUTES[0]);
    const text = route.buffer.toString();
    const little = text.replace(
      /(?<start>"Main Fuel Tank" Weight=")[^"]*/,
      "$<start>33.5",
    );
    assert.notEqual(little, text);
    await page.goto(url);
    await open(page, { ...route, buffer: Buffer.from(little) }, DA40);
    await page.locator(".nums .dot").waitFor();
    for (const width of [320, 360, 390, 430, 744]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], `${width} px`);
    }
  },
);

browserTest(
  "a long name makes the page no wider than a phone",
  PHONE,
  async ({ page, url }) => {
    const fits = async (what) => {
      // The first is a phone's with its text twice as large.
      for (const width of [195, 360, 390]) {
        await page.setViewportSize({ width, height: 740 });
        await settled(page);
        const wrong = await faults(page, { touch: true });
        assert.deepEqual(wrong, [], `${what} at ${width} px`);
      }
    };
    const photo = (name) => ({
      name,
      mimeType: "image/jpeg",
      buffer: Buffer.from("no route"),
    });
    await page.goto(url);
    await open(
      page,
      photo("EDKB-EDFE_flightplan.jpg"),
      photo("Screenshot_20261225-101112_Some_Flight_Planner.jpg"),
    );
    await page.locator(".told").waitFor();
    await fits("a notice");

    const called = (name, registration) => (text) =>
      text.replace(
        /(?<start><Aircraft [^>]*Name=")[^"]*" Registration="[^"]*/,
        `$<start>${name}" Registration="${registration}`,
      );
    const long = "Cessna_172S_Skyhawk_G1000_NXi_WorkingTitle_v2.1_Asobo";
    await open(page, await changed(ROUTES[0], called(long, "D-EXXX")));
    await page.locator(".plan .facts").waitFor();
    await fits("the aircraft of a route");

    // One without a registration goes by its name everywhere.
    await tap(page, "another");
    await open(page, await changed(DA40, called(long, "")));
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText(long).first().click();
    await fits("the page of an aircraft");
  },
);

browserTest(
  "the names of the bar's two buttons don't break on a tablet",
  { ...PHONE, viewport: { width: 744, height: 1133 } },
  async ({ page, url }) => {
    const route = await exampleFile(ROUTES[0]);
    // Without its aircraft the route asks for a file, as wide as it can.
    const text = route.buffer
      .toString()
      .replace(/<Aircraft [\s\S]*?<\/Aircraft>/, "");
    await page.goto(url);
    await open(page, { ...route, buffer: Buffer.from(text) });
    await page.locator(".plan .facts").waitFor();
    await settled(page);
    const heights = await page
      .locator(".bar .btn")
      .evaluateAll((all) =>
        all.map((one) => Math.round(one.getBoundingClientRect().height)),
      );
    assert.deepEqual(heights, [48, 48]);
  },
);

browserTest(
  "a phone's bar has equal buttons for a SimBrief plan without its aircraft",
  { ...PHONE, viewport: { width: 390, height: 664 } },
  async ({ page, url }) => {
    // As on an iPhone, which shares SkyDemon's files.
    await page.addInitScript(() => {
      navigator.canShare = () => true;
    });
    const { body: buffer } = await answerOf(PLAN);
    await page.goto(url);
    await open(page, { name: "plan.json", mimeType: "", buffer });
    await page.locator(".plan .facts").waitFor();
    for (const width of [390, 412, 430]) {
      await page.setViewportSize({ width, height: 664 });
      await settled(page);
      const boxes = await page.locator(".bar .btn").evaluateAll((all) =>
        all.map((one) => {
          const { width, height } = one.getBoundingClientRect();
          return [Math.round(width), Math.round(height)];
        }),
      );
      const [[wide]] = boxes;
      assert.deepEqual(
        boxes,
        [
          [wide, 48],
          [wide, 48],
        ],
        `at ${width} px`,
      );
    }
  },
);

/** Where on the page the drawing begins, and beside it the cards, px. */
const topsOf = (page) =>
  page.evaluate(() => {
    const [drawing, cards] = [".hero svg", ".cards"].map((one) =>
      Math.round(
        document.querySelector(one).getBoundingClientRect().top +
          window.scrollY,
      ),
    );
    return { drawing, beside: cards < drawing + 300 ? cards : null };
  });

/** The option of a question by the start of its name. */
const option = (page, name) =>
  page.locator(".hero").getByRole("radio", { name: new RegExp("^" + name) });

// The first pick brings the way back to the plan, and on a PC a second button
// above the cards: both have their place before.
for (const [where, device, craft] of [
  ["PC", { ...PC, viewport: { width: 1180, height: 820 } }, [DA40, CESSNA]],
  ["phone", PHONE, [DA40]],
  ["narrow phone", { ...PHONE, viewport: { width: 360, height: 640 } }, [DA40]],
  ["tablet", { ...PHONE, viewport: { width: 744, height: 1133 } }, [DA40]],
]) {
  browserTest(
    `on a ${where} the page stays as it is with every pick`,
    device,
    async ({ page, url }) => {
      // Before the departure, as one that is past is told, too.
      await page.clock.setFixedTime(new Date("2026-06-20T12:00:00Z"));
      await page.goto(url);
      await open(page, ROUTES[0], ...craft);
      await page.locator(".plan .facts").waitFor();
      await settled(page);
      const tops = await topsOf(page);
      for (const start of [0, 30]) {
        await page.evaluate((y) => window.scrollTo(0, y), start);
        for (const altitude of ["6,500", "5,500", "4,500", "2,500"]) {
          // Without Playwright's own scrolling to it.
          await option(page, altitude).dispatchEvent("click");
          await settled(page);
          assert.deepEqual(await topsOf(page), tops, `with ${altitude} ft`);
          const scrolled = await page.evaluate(() => window.scrollY);
          assert.equal(scrolled, start, `with ${altitude} ft`);
        }
        await tap(page, "undo");
        await settled(page);
      }
      assert.ok((await page.evaluate(() => window.scrollY)) <= 30);
    },
  );
}

browserTest(
  "on a phone the title of a SimBrief plan and its facts have a line each",
  PHONE,
  async ({ page, url }) => {
    // Another day than the plan's, which is told, too.
    await page.clock.setFixedTime(new Date("2026-06-28T12:00:00Z"));
    await page.goto(url);
    const buffer = await readFile(new URL("../../" + PLAN, import.meta.url));
    await open(page, DA40, { ...(await exampleFile(DA40)), buffer });
    await goTo(page, "plan");
    await page.locator(".facts .only").getByText("Sim only").waitFor();
    await settled(page);
    const lines = await page.locator("h1.route").evaluate((title) => {
      const range = document.createRange();
      range.selectNodeContents(title);
      return new Set([...range.getClientRects()].map(({ top }) => top)).size;
    });
    assert.equal(lines, 1);
    const facts = page.locator(".facts");
    assert.match(await textOf(facts), /Off (blocks )?20 Jun, 14:00Z/);
    const cut = await facts.evaluate(
      (line) => line.scrollWidth - line.clientWidth,
    );
    assert.equal(cut, 0);
  },
);
