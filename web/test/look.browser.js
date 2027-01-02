/**
 * What the styles do for a pilot who reads the page otherwise: by the keys,
 * on paper, and in the colours of a contrast theme.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browsers.js";
import { dateIs } from "./date.js";
import { FACTS, withFacts } from "./fields.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  DA40,
  act,
  answerOf,
  awake,
  changed,
  exampleFile,
  goTo,
  open,
  PC,
  PHONE,
  PLAN,
  row,
  savedBy,
  settled,
  showReports,
  tap,
  tappable,
  textOf,
  startAnew,
  limitsOf,
} from "./pilot.js";
import { addWind, setAlways, windTest } from "./skies.js";
import { REPORTS, always, reportsOf, windOf } from "./weather.js";

const ROUTES = ["EDKB-EDFE.flightplan", "EDKB-EDFE north.flightplan"];

/** Opens the page with two routes and both aircraft. */
async function plan(page, url) {
  await page.goto(url);
  await open(page, ...ROUTES, DA40, CESSNA);
  await page.locator(".plan .facts").waitFor();
  await settled(page);
}

/** SimBrief's plan of the example's flight, as a file. */
const planFile = async () => {
  const { body: buffer } = await answerOf(PLAN);
  return { name: "plan.json", mimeType: "", buffer };
};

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
        .filter((element) =>
          element.checkVisibility({ visibilityProperty: true }),
        )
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
  "nothing of the page shows below the bar, where it isn't the end",
  // Playwright brings a style of its own for a picture.
  { ...PHONE, wrong: /Refused to apply a stylesheet/ },
  async ({ page, url }) => {
    await plan(page, url);
    // As an iPhone's Safari has it, which draws the page past its end.
    const { width, height } = page.viewportSize();
    const below = { x: 0, y: height - 16, width, height: 16 };
    const see = () => page.screenshot({ clip: below });
    await page.evaluate(() => {
      document.querySelector(".bar").style.bottom = "16px";
      window.scrollTo(0, 200);
    });
    const seen = await see();
    await page.evaluate(() => {
      document.querySelector("main").style.visibility = "hidden";
    });
    assert.ok(seen.equals(await see()));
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

browserTest(
  "on paper stand the flight's date and the forecast's age, on no screen",
  { ...PHONE, viewport: { width: 320, height: 700 }, answer: windOf() },
  async ({ page, url }) => {
    const paper = page.locator(".paper");
    await dateIs(page.context(), Date.parse("2026-06-20T13:42:00Z"));
    await plan(page, url);
    assert.equal(await paper.isVisible(), false);
    const print = async () => {
      await page.emulateMedia({ media: "print" });
      await settled(page);
      const said = await textOf(paper);
      // It has room for the landing, too.
      const { width } = await page.locator(".lands").boundingBox();
      assert.ok(width > 60, `${width}`);
      await page.emulateMedia({ media: "screen" });
      return said;
    };
    assert.equal(await print(), "20 Jun 2026");
    await tap(page, "wind");
    await page.locator('[data-wind="counted"]').waitFor();
    assert.equal(await print(), "20 Jun 2026, forecast got 13:42Z");
    assert.equal(await paper.isVisible(), false);
  },
);

browserTest(
  "what a phone has no room for beside the takeoff is on paper",
  { ...PHONE, viewport: { width: 360, height: 700 } },
  async ({ page, url }) => {
    await dateIs(page.context(), Date.parse("2026-06-20T13:42:00Z"));
    await page.goto(url);
    await open(
      page,
      // On 30 June, at 23:30Z.
      await changed(ROUTES[0], (text) =>
        text.replace("134264376000000000", "134273358000000000"),
      ),
    );
    await page.locator(".plan .facts").waitFor();
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await settled(page);
    const left = [".leaves .hour", ".facts .rules"];
    assert.notDeepEqual(await shown(page, left), left);
    await page.emulateMedia({ media: "print" });
    assert.deepEqual(await shown(page, left), left);
    assert.match(
      await textOf(page.locator(".facts .line")),
      /^Takeoff 30 Jun, 23:30Z ?, landing 1 Jul, 00:11Z 74 NM, VFR 30 Jun 2026$/,
    );
    // It breaks rather than running into what is beside it.
    const [line, leaves] = await page
      .locator(".facts .line, .leaves")
      .evaluateAll((all) =>
        all.map((one) => one.getBoundingClientRect().right),
      );
    assert.ok(leaves < line + 1, `${leaves} of ${line}`);
  },
);

browserTest(
  "on paper a phone's sentences below the drawing stand apart",
  { ...PHONE, answer: windOf() },
  async ({ page, url }) => {
    await plan(page, url);
    await tap(page, "wind");
    await page.locator('[data-wind="counted"]').waitFor();
    await page.emulateMedia({ media: "print" });
    // As wide as a sheet of A4, where they are one paragraph, and with a
    // text so large that the drawing leaves its words to them.
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await settled(page);
    assert.match(await textOf(page.locator(".limits .reads")), /^Wind for /);
    const joined = await page.locator(".limits").evaluate((limits) => {
      // In one line, where each begins to the right of the one before.
      limits.style.whiteSpace = "nowrap";
      const texts = document.createTreeWalker(
        limits,
        window.NodeFilter.SHOW_TEXT,
      );
      const parts = [];
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const words = node.data.trim();
        const range = document.createRange();
        range.setStart(node, node.data.indexOf(words));
        range.setEnd(node, node.data.indexOf(words) + words.length);
        const boxes = [...range.getClientRects()].filter((box) => box.width);
        if (words && boxes.length > 0) {
          const { top, right } = boxes.at(-1);
          parts.push({ words, left: boxes[0].left, top, right });
        }
      }
      return parts.flatMap(({ words, top, right }, i) => {
        const next = parts[i + 1];
        return words.endsWith(".") &&
          next &&
          Math.abs(next.top - top) < 2 &&
          next.left - right < 1
          ? [`${words.slice(-12)}|${next.words.slice(0, 12)}`]
          : [];
      });
    });
    assert.deepEqual(joined, []);
  },
);

const FLOWN = "EDKB-EDFE.flightplan";
const diverted = () =>
  changed(FLOWN, (text) =>
    text.replace(
      "</PrimaryRoute>",
      '<Alternate To="N504607.54 E0070950.15" ToType="Aerodrome" /></PrimaryRoute>',
    ),
  );
const back = () => changed("EDFE-EDKB.flightplan", (text) => `${text} `);

// Only Chromium prints for a test. Each a test of its own: all in one come near
// a test's limit on a busy PC.
for (const [name, files, isWindy, formats] of [
  ["without an alternate", [() => FLOWN], false, ["A4", "Letter"]],
  ["with an alternate", [diverted], false, ["A4", "Letter"]],
  ["with an alternate and wind", [diverted], true, ["A4", "Letter"]],
  ["of a trip", [diverted, back], false, ["A4"]],
  ["of a trip with wind", [diverted, back], true, ["A4"]],
]) {
  browserTest(
    `a flight ${name} goes on one sheet, and is printed as it stands`,
    // With all that is told of a wind: from the side, and in gusts.
    { ...PC, only: "chromium", answer: windOf(always(320, 12)) },
    async ({ page, url }) => {
      const margin = Object.fromEntries(
        ["top", "right", "bottom", "left"].map((side) => [side, "10mm"]),
      );
      // And of the airfields.
      await withFacts(page, FACTS);
      await startAnew(page);
      const routes = await Promise.all(files.map((file) => file()));
      for (const width of [390, 768, 820, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(url);
        await setAlways(page, false);
        await open(page, ...routes);
        await page.locator(".plan .facts").waitFor();
        assert.equal(await page.locator(".both").count(), routes.length - 1);
        if (isWindy) {
          await tap(page, "wind");
          await page.locator('[data-wind="counted"]').waitFor();
        }
        await settled(page);
        // Made anew for the width of the sheet, it would lose what has moved
        // to one the browser didn't count.
        const cards = await page.locator(".cards").elementHandle();
        for (const format of formats) {
          const pdf = await page.pdf({ format, margin });
          const sheets = pdf.toString("latin1").match(/\/Type \/Page\b/g);
          assert.equal(sheets.length, 1, `${width} px, ${format}`);
        }
        assert.ok(
          await cards.evaluate((one) => one.isConnected),
          `${width} px`,
        );
      }
    },
  );
}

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
  "a contrast theme frames the four tiles, and shows how full their bars are",
  { ...PHONE, forcedColors: "active" },
  async ({ page, url }) => {
    await plan(page, url);
    const frames = await page
      .locator(".tile")
      .evaluateAll((all) =>
        all.map((one) => getComputedStyle(one).borderTopWidth),
      );
    assert.deepEqual(frames, ["1px", "1px", "1px", "1px"]);
    // Its frame, and in it what is filled and the mark of the limit.
    const bars = await page.locator(".meter").evaluateAll((all) =>
      all.map((bar) => {
        const fill = (one) => getComputedStyle(one).backgroundColor;
        const parts = [...bar.children].map(fill);
        return [
          getComputedStyle(bar).borderTopWidth,
          new Set([fill(bar), ...parts]).size === 1 + parts.length,
        ].join();
      }),
    );
    assert.ok(bars.length > 0);
    assert.deepEqual([...new Set(bars)], ["1px,true"]);
    // The frames take room, and all still fits. How the theme's colours stand
    // out from each other is its own matter: each engine has others for it.
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      const found = await faults(page, { touch: true });
      assert.deepEqual(
        found.filter((fault) => !fault.startsWith("faint, ")),
        [],
        `${width} px`,
      );
    }
  },
);

browserTest(
  "a notice that only confirms is there at once where nothing is to move",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, DA40, CESSNA);
    await page.locator(".air-head").waitFor();
    await tap(page, "forget");
    await tap(page, "forget-yes");
    const notice = page.locator(".told.brief");
    await notice.waitFor();
    const moves = () =>
      notice.evaluate((one) => getComputedStyle(one).animationName);
    assert.equal(await moves(), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await moves(), "rises");
  },
);

windTest(
  "what marks the part of a TAF that applies isn't the blue of what to press",
  PC,
  async ({ page, sky }) => {
    sky.report = reportsOf(REPORTS);
    await addWind(page);
    await showReports(page);
    await page.locator(".reports summary").last().click();
    await page.locator(".reports[open] .now").first().waitFor();
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      const { press, now, key } = await page.evaluate(() => {
        const of = (selector, name) =>
          getComputedStyle(document.querySelector(selector))[name];
        return {
          press: of(".btn.main", "backgroundColor"),
          now: of(".reports[open] .now", "borderLeftColor"),
          key: of(".now-key i", "backgroundColor"),
        };
      });
      assert.equal(key, now, colorScheme);
      assert.notEqual(now, press, colorScheme);
    }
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
  "the words that open more notes stay with their note's lines on a phone",
  PHONE,
  async ({ page, url }) => {
    // Three notes: SimBrief's plan is old, its aircraft heavier, and its
    // power is the one picked last, see powers.browser.js.
    const { buffer, ...file } = await planFile();
    const later = buffer.toString().replaceAll("100001", "2");
    await page.goto(url);
    await open(page, DA40, { ...file, buffer });
    await page.locator(".plan .facts").waitFor();
    await page.locator('.fd-ask [data-question="power"]').click();
    await row(page, "75 %").click();
    await settled(page);
    // A tab that has only what the browser keeps, as the next visit.
    const next = await page.context().newPage();
    await next.goto(url);
    await open(next, { ...file, name: "2.json", buffer: Buffer.from(later) });
    const more = act(next, "more-notes");
    await more.waitFor();
    // Of two lines and more, and of one.
    for (const width of [320, 390, 700]) {
      await next.setViewportSize({ width, height: 844 });
      await settled(next);
      const { lines, off } = await more.evaluate((link) => {
        const note = link.closest("p");
        const boxOf = (one) => one.getBoundingClientRect();
        const texts = document.createTreeWalker(
          note,
          window.NodeFilter.SHOW_TEXT,
        );
        const tops = new Set();
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const { top, width } of range.getClientRects()) {
            if (width > 0) {
              tops.add(Math.round(top));
            }
          }
        }
        const lines = [...tops].sort((a, b) => a - b);
        const steps = lines.slice(1).map((top, i) => top - lines[i]);
        const high = parseFloat(getComputedStyle(note).lineHeight);
        const mark = boxOf(note.querySelector(".dot"));
        const middle = (mark.top + mark.bottom) / 2;
        const [room, all] = [boxOf(link), boxOf(note)];
        const off = [
          steps.some((step) => Math.abs(step - high) > 1) &&
            `apart: ${steps} of ${high}`,
          (middle < lines[0] || middle > lines[0] + mark.height * 2) &&
            `mark at ${middle}, line at ${lines[0]}`,
          // A finger's room reaches into nothing else there.
          matchMedia("(pointer: coarse)").matches &&
            (room.top < all.top - 0.5 || room.bottom > all.bottom + 0.5) &&
            `reaches ${all.top - room.top}, ${room.bottom - all.bottom}`,
        ];
        return { lines: lines.length, off: off.filter(Boolean) };
      });
      assert.deepEqual(off, [], `${width} px`);
      assert.equal(lines > 1, width < 700, `${width} px: ${lines}`);
      assert.deepEqual(await faults(next, { touch: true }), [], `${width} px`);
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
    await tap(page, "flights");
    await open(page, await changed(DA40, called(long, "")));
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText(long).first().click();
    await fits("the page of an aircraft");
  },
);

/**
 * The bar as it stands, px: the tabs from the window's left edge and foot,
 * the tops and heights of all that is in their row, how high the bar is, and
 * the sizes of the tabs' names. Then those of the buttons, the
 * widths of the tabs and of the buttons, how far the last ends before the bar
 * does, whether what the keys focus stays clear of it, and how much of the
 * buttons' second lines is cut.
 */
const footer = (page) =>
  page.evaluate(() => {
    const [bar, tabs] = [".bar", ".bar .tabs"].map((name) =>
      document.querySelector(name),
    );
    const boxOf = (element) => element.getBoundingClientRect();
    const only = (list) => [...new Set(list)];
    const { left, top, width } = boxOf(tabs);
    const buttons = [...bar.querySelectorAll(".btn")];
    const row = [tabs, ...buttons];
    const padding = getComputedStyle(document.documentElement);
    const sizesOf = (names) =>
      only(
        [...bar.querySelectorAll(names)].map(
          (one) => getComputedStyle(one).fontSize,
        ),
      );
    return {
      tabs: [left, innerHeight - top, width].map(Math.round),
      row: only(
        row.map((one) =>
          [boxOf(one).top - top, boxOf(one).height].map(Math.round).join(),
        ),
      ),
      height: Math.round(boxOf(bar).height),
      sizes: sizesOf(".tab"),
      names: sizesOf(".btn > span:not(.sr)"),
      halves: [...tabs.children].map((one) => Math.round(boxOf(one).width)),
      widths: buttons.map((one) => Math.round(boxOf(one).width)),
      end: Math.round(boxOf(bar).right - boxOf(row.at(-1)).right),
      isClear: parseFloat(padding.scrollPaddingBottom) >= boxOf(bar).height,
      cut: Math.max(
        0,
        ...[...bar.querySelectorAll("small")].map(
          (one) => one.scrollWidth - one.clientWidth,
        ),
      ),
    };
  });

/** Whether the stop or comma behind a file's name is on the name's line. */
const isStopAtName = (page) =>
  page.evaluate(() => {
    const name = document.querySelector(".told .called");
    const next = name?.nextSibling;
    // A word behind it may well begin the next line.
    if (!next || next.data.startsWith(" ")) {
      return true;
    }
    const stop = document.createRange();
    stop.setStart(next, 0);
    stop.setEnd(next, 1);
    const [{ top }] = stop.getClientRects();
    return Math.abs(top - [...name.getClientRects()].at(-1).top) < 8;
  });

/** How far the page's last line reaches below the bar once scrolled to. */
const covered = (page) =>
  page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const [main, bar] = ["#main > :last-child", ".bar"].map((one) =>
      document.querySelector(one).getBoundingClientRect(),
    );
    window.scrollTo(0, 0);
    return Math.max(0, main.bottom - bar.top);
  });

/** Follows no link, as SimBrief isn't there. */
const holdLinks = (page) =>
  page.evaluate(() => {
    document.addEventListener("click", (event) => {
      if (event.target.closest("a[target]")) {
        event.preventDefault();
      }
    });
  });

/** Asks a question of the drawing, by its name. */
const ask = (page, name) =>
  page
    .locator(".fd-questions")
    .getByText(name, { exact: true })
    .dispatchEvent("click");

/** Picks what begins with a name, of the question asked. */
const pick = (page, name) => option(page, name).dispatchEvent("click");

/** Another route of the example, by a name longer than a button. */
const longRoute = async () => ({
  ...(await exampleFile("EDKB-EDFE Rhine.flightplan")),
  name: "EDKB-EDFE over the Rhine and the Mosel.flightplan",
});

const BARE = (text) => text.replace(/<Aircraft [\s\S]*?<\/Aircraft>/, "");

/** What a pilot does one after the other, for all that the bar shows. */
const STATES = {
  "the start page": holdLinks,
  "no aircraft": (page) => goTo(page, "aircraft"),
  "a route without its aircraft": async (page) => {
    await tap(page, "flights");
    await open(page, await changed(ROUTES[0], BARE));
    await act(page, "craft-file").waitFor();
  },
  "that in SimBrief": (page) => act(page, "to-simbrief").dispatchEvent("click"),
  "a SimBrief plan without aircraft": async (page) => {
    await tap(page, "flights");
    await open(page, await planFile());
    await page.locator(".only").waitFor();
  },
  "that in SkyDemon": async (page) => {
    await tap(page, "save-file");
    await act(page, "save-file").locator("small .ok").waitFor();
  },
  "SimBrief's aircraft": async (page) => {
    await goTo(page, "aircraft");
    await page.locator(".air-head").waitFor();
  },
  "a trip as planned": async (page) => {
    await goTo(page, "plan");
    await tap(page, "flights");
    await open(page, ROUTES[0], "EDFE-EDKB.flightplan", CESSNA);
    await page.locator(".leg").nth(1).waitFor();
    await page.locator(".leg").first().click();
    await act(page, "to-simbrief").waitFor();
  },
  "a pick": (page) => pick(page, "6,500"),
  "two picks": async (page) => {
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
  },
  "the picks in SkyDemon": async (page) => {
    await tap(page, "new-file");
    await act(page, "new-file").locator(".ok").waitFor();
  },
  "the picks in SimBrief": (page) =>
    act(page, "to-simbrief").dispatchEvent("click"),
  "an aircraft of both": async (page) => {
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EXXX").click();
    await act(page, "to-skydemon").waitFor();
  },
  "a SimBrief plan": async (page) => {
    await goTo(page, "plan");
    await tap(page, "flights");
    await open(page, await planFile());
    await page.locator(".only").waitFor();
    await act(page, "save-file").waitFor();
  },
  "that plan in SkyDemon": async (page) => {
    await tap(page, "save-file");
    await act(page, "save-file").locator("small .ok").waitFor();
  },
  "a route picked": async (page) => {
    await tap(page, "flights");
    await open(page, ...ROUTES, await longRoute());
    await page.locator(".plan .facts").waitFor();
    await ask(page, "Route");
    await pick(page, "north");
  },
  "a route and a power picked": async (page) => {
    await ask(page, "Power");
    await pick(page, "75 %");
  },
  "a route and all else picked": async (page) => {
    await ask(page, "Altitude");
    await pick(page, "2,000 ft higher");
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
  },
  "a route with a long name": async (page) => {
    await tap(page, "undo");
    await ask(page, "Route");
    await pick(page, "over");
  },
  "a route with a long name, saved": async (page) => {
    await ask(page, "Altitude");
    await pick(page, "2,000 ft higher");
    await tap(page, "new-file");
    await act(page, "new-file").locator(".ok").waitFor();
  },
};

browserTest(
  "the tabs and the buttons have one place in the bar",
  PHONE,
  async ({ page, url }) => {
    // The buttons say when: in wide digits.
    await dateIs(page.context(), Date.parse("2026-06-20T20:48:00Z"));
    await page.goto(url);
    await awake(page);
    const first = new Map();
    for (const [state, go] of Object.entries(STATES)) {
      await go(page);
      await tappable(page);
      for (const width of [320, 360, 380, 384, 390, 420, 450, 720, 820]) {
        // Low as in a phone's browser, and high.
        for (const height of width === 390 ? [664, 844] : [664]) {
          await page.setViewportSize({ width, height });
          await settled(page);
          const where = `${state} at ${width} px`;
          const { names, halves, widths, end, isClear, cut, ...bar } =
            await footer(page);
          first.set(width, first.get(width) ?? bar);
          assert.deepEqual(bar, first.get(width), where);
          assert.deepEqual(bar.row, ["0,48"], where);
          assert.equal(bar.sizes.length, 1, where);
          assert.ok(names.length <= 1, `${where}: ${names}`);
          assert.equal(bar.height, 64, where);
          assert.ok(isClear, where);
          assert.ok(await isStopAtName(page), where);
          // Two are alike on a phone, and stand at the end on a tablet.
          const [one = 0, two = one] = widths;
          assert.ok(width >= 720 || Math.abs(one - two) <= 1, where);
          assert.ok(width < 720 || halves[0] === halves[1], where);
          assert.ok(widths.length === 0 || end === (width < 720 ? 16 : 32));
          // A route's name is the pilot's own, and above the drawing.
          const isLong = state.startsWith("a route with a long name");
          assert.ok(isLong || cut === 0, `${where}: ${cut} px cut`);
          const cuts = /^a route (picked|and|with a) /.test(`${state} `);
          const how = { touch: true, cuts };
          assert.deepEqual(await faults(page, how), [], where);
          assert.equal(await covered(page), 0, where);
        }
      }
    }
  },
);

/** The lines of each button of the bar as they are seen, from above. */
const words = (page) =>
  page.locator(".bar .btn").evaluateAll((all) =>
    all.map((one) => {
      const unseen = [...one.querySelectorAll(".sr")];
      unseen.forEach((words) => (words.hidden = true));
      const lines = one.innerText.split(/\n+/);
      unseen.forEach((words) => (words.hidden = false));
      return lines;
    }),
  );

/** Asserts what a screen reader says for each button of the bar. */
async function assertHeard(page, ...names) {
  for (const name of names) {
    const found = page
      .locator(".bar .btn")
      .and(
        page
          .getByRole("link", { name, exact: true })
          .or(page.getByRole("button", { name, exact: true })),
      );
    const heard = await page.locator(".bar").ariaSnapshot();
    assert.equal(await found.count(), 1, `${name}, not ${heard}`);
  }
}

browserTest(
  "of two buttons the one for a file says what was picked, both to a screen reader",
  PHONE,
  async ({ page, url }) => {
    await plan(page, url);
    const says = async (toSkyDemon, heard, file) => {
      await settled(page);
      assert.deepEqual(await words(page), [
        ["To SimBrief"],
        ["Save file", toSkyDemon],
      ]);
      // On a smaller phone, too, whose buttons have fewer words.
      for (const width of [360, 390]) {
        await page.setViewportSize({ width, height: 664 });
        await assertHeard(
          page,
          `To SimBrief ${heard}`,
          `Save file for SkyDemon with ${file}, as a new file`,
        );
      }
    };
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
    await says("D-EYYY", "EDKB-EDFE, 4,500 ft, D-EYYY", "D-EYYY");
    await ask(page, "Altitude");
    await pick(page, "6,500");
    const both = "6,500 ft, D-EYYY";
    await says("as picked", `EDKB-EDFE, ${both}`, both);
    // SimBrief plans with a power of its own.
    await ask(page, "Power");
    await pick(page, "75 %");
    const less = `EDKB-EDFE, ${both}, not 75 %`;
    await says("as picked", less, "6,500 ft, 75 %, D-EYYY");
    await tap(page, "undo");
    await ask(page, "Power");
    await pick(page, "75 %");
    const own = "EDKB-EDFE, 4,500 ft, D-EXXX, not 75 %";
    await says("75 %", own, "75 %");
    // It gets one altitude of a route of several, which is said afterwards.
    await ask(page, "Route");
    await pick(page, "north");
    const north = "north, D-EXXX, not 75 %";
    await says("75 %", north, "75 %");
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
    const other = "north, D-EYYY, not 75 %";
    await says("as picked", other, "75 %, D-EYYY");
  },
);

browserTest(
  "each of two buttons says what a tap does, on the smallest phone in full",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await planFile());
    await page.locator(".only").waitFor();
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 664 });
      await assertHeard(page, "Save file for SkyDemon without aircraft");
    }
    await tap(page, "flights");
    await open(page, DA40);
    await goTo(page, "aircraft");
    await act(page, "to-skydemon").waitFor();
    for (const [width, ...seen] of [
      [360, ["SimBrief", "7 to copy"], ["SkyDemon", "new aircraft"]],
      [390, ["SimBrief", "7 to copy"], ["SkyDemon", "starter aircraft"]],
      [430, ["To SimBrief", "7 to copy"], ["To SkyDemon", "starter aircraft"]],
    ]) {
      await page.setViewportSize({ width, height: 664 });
      await settled(page);
      assert.deepEqual(await words(page), seen);
      await assertHeard(
        page,
        "To SimBrief 7 values to copy",
        "To SkyDemon a starter aircraft",
      );
    }
  },
);

browserTest(
  "that SimBrief got one altitude of several is said once it has it",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTES[0], ROUTES[1], await longRoute());
    await page.locator(".plan .facts").waitFor();
    await ask(page, "Route");
    await holdLinks(page);
    for (const [name, line, level] of [
      ["north", /^north, D-EXXX$/, "5,500 ft"],
      ["over", /^over the/, "3,500 ft"],
    ]) {
      await pick(page, name);
      const [[main, small]] = await words(page);
      assert.equal(main, "Plan in SimBrief");
      assert.match(small, line);
      const fine = await limitsOf(page);
      assert.doesNotMatch(fine, /altitude/);
      await act(page, "to-simbrief").dispatchEvent("click");
      const next = page.locator(".told");
      await next.waitFor();
      const got = `In SimBrief: It got only one altitude: ${level}. Close`;
      assert.equal(await textOf(next), got);
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 664 });
        await settled(page);
        assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);
      }
    }
  },
);

browserTest(
  "a large text has all that is in the bar, in the order of the keys",
  PHONE,
  async ({ page, url }) => {
    await plan(page, url);
    await pick(page, "6,500");
    // As wide as 390 px are with a text of 125 % to 200 %.
    for (const width of [312, 290, 260, 195]) {
      await page.setViewportSize({ width, height: 664 });
      await settled(page);
      const where = `${width} px`;
      assert.deepEqual(await faults(page, { touch: true }), [], where);
      const { row, halves, widths } = await footer(page);
      // From the top of the tabs, which stay at the foot with the bar.
      const tops = row.map((one) => parseInt(one, 10));
      assert.ok(Math.max(...tops) === 0 || width < 272, where);
      if (width < 272) {
        assert.ok(tops[1] > 0 && tops[2] > tops[1], where);
        assert.equal(halves[0], halves[1], where);
        assert.deepEqual(widths, [width - 24, width - 24], where);
        assert.deepEqual(
          (await words(page)).map(([name]) => name),
          ["Plan in SimBrief", "Save for SkyDemon"],
          where,
        );
        await assertHeard(
          page,
          "Plan in SimBrief 6,500 ft, D-EXXX",
          /^Save for SkyDemon with 6,500 ft ?, as a new file$/,
        );
      }
    }
    // What was done is on its button, which is one to do it again.
    await holdLinks(page);
    await act(page, "to-simbrief").dispatchEvent("click");
    // There is room for two: first for the file, as long as it isn't saved.
    await page.locator('.bar [data-do="import"]').waitFor();
    assert.equal(await page.locator(".bar .opened").count(), 0);
    await tap(page, "new-file");
    await page.locator(".bar .opened").waitFor();
    const tops = await page
      .locator(".bar :is(.btn, .tabs)")
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top));
    const [tabs, main, second] = tops;
    assert.ok(tabs < main && main < second, String(tops));
    const [[name, when]] = await words(page);
    assert.equal(name, "SimBrief");
    assert.match(when, /^\d\d:\d\dZ$/);
    await assertHeard(page, /^Opened in SimBrief \d\d:\d\dZ\. Again$/);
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

// Before the departure, and after it, as one that is past is told, too.
const [BEFORE, AFTER] = ["2026-06-20T12:00:00Z", "2026-06-28T12:00:00Z"];
const LYING = { ...PHONE, viewport: { width: 1180, height: 820 } };
const SMALL = { ...PHONE, viewport: { width: 1024, height: 768 } };

// The first pick brings the way back to the plan, and on a PC a second button
// above the cards: both have their place before, as has what is said there of
// a pick that was saved.
for (const [where, device, craft, now = BEFORE] of [
  ["PC", { ...PC, viewport: { width: 1180, height: 820 } }, [DA40, CESSNA]],
  ["phone", PHONE, [DA40]],
  ["narrow phone", { ...PHONE, viewport: { width: 360, height: 640 } }, [DA40]],
  ["tablet", { ...PHONE, viewport: { width: 744, height: 1133 } }, [DA40]],
  ["tablet lying down", LYING, [DA40, CESSNA]],
  ["tablet lying down, too late", LYING, [DA40, CESSNA], AFTER],
  ["small tablet lying down", SMALL, [DA40, CESSNA]],
  ["small tablet lying down, too late", SMALL, [DA40, CESSNA], AFTER],
]) {
  browserTest(
    `on a ${where} the page stays as it is with every pick`,
    device,
    async ({ page, url }) => {
      await dateIs(page.context(), new Date(now));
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
      if (tops.beside === null) {
        return;
      }
      await option(page, "6,500").dispatchEvent("click");
      await savedBy(page, () => tap(page, "new-file"));
      for (const altitude of ["6,500", "5,500", "6,500"]) {
        await option(page, altitude).dispatchEvent("click");
        await settled(page);
        assert.deepEqual(await topsOf(page), tops, `${altitude} ft, saved`);
      }
    },
  );
}

/**
 * How far the forecast's button is from the letters above and below it, px,
 * or from the badge's edge, and where the drawing begins.
 */
const aroundForecast = (page) =>
  page.evaluate(() => {
    const pen = document.createElement("canvas").getContext("2d");
    const pill = document.querySelector(".wind > span").getBoundingClientRect();
    const edges = [];
    const walker = document.createTreeWalker(
      document.querySelector(".head"),
      globalThis.window.NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const { currentNode: node } = walker;
      const element = node.parentElement;
      if (
        !node.data.trim() ||
        element.closest(".outlook, .nums") ||
        !element.checkVisibility()
      ) {
        continue;
      }
      // Capitals reach from the line of the letters up to their height.
      const { fontWeight, fontSize, fontFamily } = getComputedStyle(element);
      pen.font = `${fontWeight} ${fontSize} ${fontFamily}`;
      const {
        fontBoundingBoxAscent: up,
        fontBoundingBoxDescent: down,
        actualBoundingBoxAscent: high,
      } = pen.measureText("H");
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const { top, height } of range.getClientRects()) {
        const base = top + (height - up - down) / 2 + up;
        edges.push([base - high, base]);
      }
    }
    const badge = document.querySelector(".facts .only");
    if (badge) {
      const { top, bottom } = badge.getBoundingClientRect();
      edges.push([top, bottom]);
    }
    const above = edges.filter(([top]) => top < pill.top);
    const below = edges.filter(([top]) => top >= pill.top);
    return {
      above: pill.top - Math.max(...above.map(([, bottom]) => bottom)),
      below: Math.min(...below.map(([top]) => top)) - pill.bottom,
      hero:
        document.querySelector(".hero").getBoundingClientRect().top +
        window.scrollY,
    };
  });

for (const [name, files] of [
  // With the badge on a phone, and SimBrief's own figures and alternate below.
  ["a SimBrief plan", async () => [await planFile(), DA40]],
  ["a SkyDemon route", () => [ROUTES[0]]],
]) {
  browserTest(
    `the forecast's button stands as clear of what is above as below, for ${name}`,
    { ...PHONE, answer: windOf(undefined, { precipitation: 1 }) },
    async ({ page, url }) => {
      await dateIs(page.context(), new Date(BEFORE));
      await page.goto(url);
      await setAlways(page, false);
      await open(page, ...(await files()));
      await goTo(page, "plan");
      await page.locator(".outlook").waitFor();
      const heights = [];
      for (const state of ["still", "counted"]) {
        if (state === "counted") {
          await tap(page, "wind");
        }
        await page.locator(`[data-wind="${state}"]`).waitFor();
        for (const [i, width] of [320, 390, 820, 1024, 1440].entries()) {
          await page.setViewportSize({ width, height: 844 });
          await settled(page);
          const { above, below, hero } = await aroundForecast(page);
          const where = `${state} at ${width} px: ${above}, ${below}`;
          assert.ok(Math.min(above, below) >= 8.5, where);
          assert.ok(Math.abs(above - below) <= 1.5, where);
          // Nor does the drawing move as it comes.
          assert.equal((heights[i] ??= hero), hero, where);
        }
      }
    },
  );
}

browserTest(
  "on a phone the title of a SimBrief plan and its facts have a line each",
  PHONE,
  async ({ page, url }) => {
    // Another day than the plan's, which is told, too.
    await dateIs(page.context(), Date.parse("2026-06-28T12:00:00Z"));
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
