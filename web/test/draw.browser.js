/**
 * The drawing alone, on a page of its own with the policy, the fonts and
 * the scripts of the real one: how it looks, by faults.js, for the flights
 * of flights.js, and how it is used. What it says, draw.test.js tests.
 *
 * DRAW_SWEEP=full looks at every pick, at many widths and text sizes, see
 * docs/development.md.
 */
import assert from "node:assert/strict";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import { browserTest } from "./browsers.js";

const PC = { viewport: { width: 1000, height: 900 }, reducedMotion: "reduce" };
const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  reducedMotion: "reduce",
};
/** The width of the drawing on them. */
const WIDE = 980;
const NARROW = 358;

/** What DRAW_SWEEP=full looks at, and what each run does. */
const SWEEP =
  env.DRAW_SWEEP === "full"
    ? {
        sizes: [16, 20, 24, 32].flatMap((text) =>
          [288, 320, 358, 430, 560, 699, 700, 760, 980, 1296].map((width) => ({
            width,
            text,
          })),
        ),
        every: true,
        // The widest words are those at the ends.
        reads: [0, 0.5, 1],
      }
    : {
        sizes: [
          { width: 288, text: 16 },
          { width: NARROW, text: 16 },
          { width: NARROW, text: 32 },
          { width: WIDE, text: 16 },
        ],
        every: false,
        reads: [0.5],
      };

/**
 * Opens a page with nothing but an element for the drawing, and draws one
 * of flights.js by its name in it. In the page view is the drawing then,
 * and said what it told the page.
 */
async function draw(page, url, name, { width, ...options }) {
  const real = await (await fetch(url)).text();
  const [app] = real.match(/app-[0-9a-f]+\//);
  // The page's own, but that of the aircraft page.
  const sheets = real
    .match(/<link rel="stylesheet"[^>]*>/g)
    .filter((link) => !link.includes("aircraft.css"));
  const [policy] = real.match(/<meta\s+http-equiv="Content-Security[^>]*>/);
  await page.route(url + "drawing.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        `<!doctype html><html lang="en"><head><meta charset="utf-8">${policy}` +
        '<meta name="viewport" content="width=device-width">' +
        `<title>Drawing</title>${sheets.join("")}</head>` +
        '<body><div id="drawing"></div></body></html>',
    }),
  );
  await page.route(url + "test/*.js", (route) =>
    route.fulfill({
      path: fileURLToPath(
        new URL(route.request().url().split("/").pop(), import.meta.url),
      ),
    }),
  );
  await page.goto(url + "drawing.html");
  await page.evaluate(
    async ([scripts, flight, wide, more]) => {
      const { mount } = await import(`${scripts}draw.js`);
      const { FLIGHTS, EXTREMES, WINDY } = await import("./test/flights.js");
      const el = document.getElementById("drawing");
      el.style.width = `${wide}px`;
      await Promise.all(
        ["13px Inter", "700 13px Inter"].map((font) =>
          document.fonts.load(font),
        ),
      );
      Object.assign(window, {
        mount,
        el,
        flights: { ...FLIGHTS, ...EXTREMES, ...WINDY },
        said: [],
      });
      window.view = mount(el, window.flights[flight], {
        ...more,
        onPick: (question, id) => window.said.push(`${question} ${id}`),
        onQuestion: (question) => window.said.push(`asks ${question}`),
        onOpen: () => window.said.push("opens"),
        onProbe: (place) => window.said.push(place ? "reads" : "read"),
        adds: (label) => {
          const field = document.createElement("button");
          Object.assign(field, { className: "adds", ariaLabel: label });
          field.addEventListener("click", () => window.said.push("adds"));
          return field;
        },
      });
      // It draws once more then.
      await document.fonts.ready;
    },
    [`${url}${app}`, name, width, options],
  );
}

const option = (page, id) => page.locator(`.fd-option[data-id="${id}"]`);
const question = (page, name) => page.locator(`[data-question="${name}"]`);
const texts = (page, selector) =>
  page.evaluate(
    (which) => [...document.querySelectorAll(which)].map((e) => e.textContent),
    selector,
  );
/** The name of what is picked, the sentence, and what is read out. */
const picked = async (page) =>
  (await texts(page, ".fd-option[aria-checked=true] .fd-main"))[0];
const sentence = async (page) => (await texts(page, ".fd-say")).join(" ");
const read = async (page) => (await texts(page, ".fd-read")).join(", ");
const said = (page) => page.evaluate(() => window.said.splice(0));

/** Where a minute of the flight is on the page, in the sky. */
const placeAt = (page, share) =>
  page.evaluate((along) => {
    const { left, top, width, height } = document
      .querySelector(".fd-way .fd-line, .fd-line")
      .getBoundingClientRect();
    return { x: left + width * along, y: top + height * 0.7 };
  }, share);

// Each on its own, as they take the most time of all.
for (const { width, text } of SWEEP.sizes) {
  browserTest(
    `no word touches another, at ${width} px and a text of ${text} px`,
    { viewport: { width: 1400, height: 900 }, reducedMotion: "reduce" },
    async ({ page, url }) => {
      await draw(page, url, "vfr", { width: WIDE });
      const { faults, count } = await page.evaluate(sweep, [
        { width, text },
        SWEEP.every,
        SWEEP.reads,
      ]);
      assert.ok(count > 100, `only ${count} pictures`);
      assert.deepEqual(faults, []);
    },
  );
}

/** In the page: the faults of all flights at one width and text size. */
async function sweep([{ width, text }, every, reads]) {
  const { faultsOf, hasSpareLine, pointNames } =
    await import("./test/faults.js");
  const { mount, el, flights } = window;
  document.documentElement.style.fontSize = `${text}px`;
  el.style.width = `${width}px`;
  window.view.destroy();
  const faults = new Set();
  let count = 0;
  const touch = width < 700;
  const look = (shown, how, where) => {
    count++;
    for (const fault of faultsOf(el, shown, { touch, ...how })) {
      faults.add(`${where}, ${width} px, text of ${text} px: ${fault}`);
    }
  };
  for (const [name, flight] of Object.entries(flights)) {
    const adds = () => document.createElement("span");
    const onOpen = () => {};
    const view = mount(el, flight, { still: true, touch, adds, onOpen });
    // Of the questions with one line of keys.
    const alike = new Set();
    let isSpare = false;
    for (const asked of flight.questions) {
      const heights = new Set();
      let spares = true;
      const names = new Map();
      const all = flight.choices(asked, {});
      // Else the planned one, and those with the most and the least of all.
      const some = all.filter(
        (one, i) => every || one.planned || i === 0 || i === all.length - 1,
      );
      // It is laid out as it is asked, before one is picked.
      view.update({ question: asked, picks: flight.planned });
      for (const choice of some) {
        const picks = { ...flight.planned, [asked]: choice.id };
        const shown = { flight, question: asked, picks };
        const where = `${name}, ${choice.name}`;
        view.update({ question: asked, picks });
        look(shown, {}, where);
        heights.add(Math.round(view.height));
        spares &&= hasSpareLine(el);
        const way = choice.points.map(({ id, nm }) => `${id} ${nm}`).join();
        const named = pointNames(el, choice).join(" ");
        if ((names.get(way) ?? named) !== named) {
          faults.add(`${where}, ${width} px: names of points come or go`);
        }
        names.set(way, named);
        for (const share of reads) {
          view.probe(choice.dist * share);
          look(shown, { reads: true }, `${where} at ${share}`);
        }
        view.probe(null);
        if (el.scrollWidth > width + 1) {
          faults.add(`${where}, ${width} px: wider than its place`);
        }
      }
      if (heights.size > 1) {
        faults.add(`${name}, ${width} px: a pick moves the page`);
      }
      const tops = [...el.querySelectorAll(".fd-option .fd-area")].map((area) =>
        area.getAttribute("y"),
      );
      if (new Set(tops).size === 1) {
        alike.add(Math.round(view.height));
        isSpare ||= spares;
      }
    }
    if (isSpare && alike.size > 1) {
      faults.add(`${name}, ${width} px: a spare line, and the page moves`);
    }
    view.destroy();
  }
  window.view = mount(el, flights.vfr, { still: true });
  return { faults: [...faults], count };
}

browserTest("a mouse picks and compares", PC, async ({ page, url }) => {
  await draw(page, url, "vfr", { width: WIDE });
  await option(page, "6500").click();
  assert.equal(await picked(page), "6,500 ft");
  assert.equal(
    await sentence(page),
    "6,500 ft: 1.1 L and 1 min more than planned",
  );
  assert.deepEqual(await said(page), ["altitude 6500"]);

  // The line of another altitude: shown as the plan's, then picked.
  const line = await page.evaluate(() => {
    const lines = [...document.querySelectorAll(".fd-hair")]
      .map((path) => path.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    return { x: lines[0].left + lines[0].width * 0.6, y: lines[0].top + 0.5 };
  });
  await page.mouse.move(line.x, line.y);
  assert.equal(await page.locator(".fd-peeked").count(), 1);
  await page.mouse.click(line.x, line.y);
  assert.equal(await picked(page), "7,500 ft");

  // Each question keeps its own pick.
  await question(page, "power").click();
  await option(page, "75 %").click();
  await question(page, "altitude").click();
  assert.equal(await picked(page), "7,500 ft");
  assert.equal(
    await question(page, "power").locator("i").textContent(),
    "75 %",
  );
  assert.equal(
    await sentence(page),
    "7,500 ft at 75 %: 2.1 L more than planned, same time",
  );
  const told = (await said(page)).filter((words) => !words.startsWith("read"));
  assert.deepEqual(told, [
    "altitude 7500",
    "asks power",
    "power 75 %",
    "asks altitude",
  ]);

  // A block says its burn while the mouse is on it.
  await page.evaluate(() => window.view.update({ picks: { power: "65 %" } }));
  await option(page, "planned").click();
  await page.locator('[aria-checked="true"] .fd-climb').hover();
  assert.deepEqual(await texts(page, ".fd-foot"), [
    "4,500 ft: climb 4.2 L in 9 min, at 29.1 L/h",
  ]);
  await page.mouse.move(5, 890);
  assert.match((await texts(page, ".fd-foot"))[0], /^Time in still air/);
});

browserTest("a flight alone asks for another", PC, async ({ page, url }) => {
  // Beside the sentence, which says less for it where there is little room.
  await draw(page, url, "steps", { width: 720 });
  const add = page.locator(".fd-add");
  for (const altitude of ["6500", "8500", "planned"]) {
    await page.evaluate(
      (picked) =>
        window.view.update({ picks: { altitude: picked, power: "75 %" } }),
      altitude,
    );
    assert.ok(await add.isVisible(), altitude);
  }
  // By what the page has there, called as it says.
  await add
    .getByRole("button", { name: "Add a route or aircraft" })
    .press("Enter");
  assert.deepEqual(await said(page), ["adds"]);
});

browserTest("keys pick and read out", PC, async ({ page, url }) => {
  await draw(page, url, "vfr", { width: WIDE });
  const focused = () =>
    page.evaluate(() => {
      const { dataset, classList } = document.activeElement;
      return dataset.question ?? dataset.id ?? classList[0];
    });
  const press = async (...keys) => {
    for (const key of keys) {
      await page.keyboard.press(key);
    }
  };
  const first = page.locator('.fd-option[tabindex="0"]');

  // Up and right are higher, and the focus goes along.
  await first.focus();
  await press("ArrowUp", "ArrowRight");
  assert.equal(await picked(page), "6,500 ft");
  await press("ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown");
  assert.equal(await picked(page), "6,500 ft");
  assert.equal(await focused(), "6500");
  // Among rows Home is the topmost one, as Down is the next below.
  await press("Home");
  assert.equal(await picked(page), "7,500 ft");
  await press("End", "ArrowUp");
  assert.equal(await picked(page), "3,500 ft");
  await question(page, "altitude").focus();
  await press("ArrowRight");
  assert.equal(await focused(), "power");
  await page.evaluate(() =>
    window.view.update({
      question: "altitude",
      picks: { altitude: "planned" },
    }),
  );

  // The sky is a slider, by the minute and from point to point.
  const plot = page.locator(".fd-plot");
  const value = () => plot.getAttribute("aria-valuetext");
  const start = "EDKB 0 min, 200 ft, 71.0 L left, 74 NM to go";
  assert.equal(await value(), start);
  await plot.focus();
  await press("ArrowRight", "ArrowUp");
  assert.match(await read(page), /^2 min, /);
  await press("ArrowLeft");
  assert.match(await read(page), /^1 min, /);
  await press("PageUp", "PageUp");
  assert.equal(
    await read(page),
    "SGB 19 min, 4,500 ft, 63.9 L left, 43 NM to go",
  );
  await press("End");
  assert.equal(await plot.getAttribute("aria-valuenow"), "41");
  assert.equal(await plot.getAttribute("aria-valuemax"), "41");
  assert.match(await value(), /^EDFE 41 min, .*57\.9 L left, 0 NM to go$/);
  await press("Escape");
  assert.equal(await read(page), "");
  assert.equal(await value(), start);
});

browserTest(
  "the slider says only what there are words for",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "helped", { width: WIDE });
    const plot = page.locator(".fd-plot");
    const value = () => plot.getAttribute("aria-valuetext");
    const empty = /^, |, ,|, $/;
    // In a climb the wind has no words, at the start and after it.
    const start = await value();
    assert.match(start, /^EDKB 0 min, .* NM to go$/);
    assert.doesNotMatch(start, empty);
    await page.evaluate(() => window.view.probe(2));
    assert.match(await value(), /^\d min, .* NM to go$/);
    assert.doesNotMatch(await value(), empty);
    // In level flight it is said.
    await page.evaluate(() => window.view.probe(40));
    assert.match(await value(), /NM to go, \d+°\/\d+, \d+ kt tail$/);
    assert.doesNotMatch(await value(), empty);
  },
);

browserTest(
  "keys, rows, clock and readout have their times in one form",
  PC,
  async ({ page, url }) => {
    for (const width of [NARROW, WIDE]) {
      await draw(page, url, "hours", { width });
      for (const asked of ["altitude", "power", "aircraft"]) {
        await page.evaluate(
          (question) => window.view.update({ question }),
          asked,
        );
        await page.locator(".fd-plot").press("End");
        const words = await texts(page, ".fd svg text");
        const times = words.filter((text) => /\d (min|h)\b/.test(text));
        assert.ok(times.length > 3, String(times));
        assert.deepEqual(
          // Less than an hour isn't in hours, e.g. until the top of climb.
          times.filter((text) => /(?<!h )\b([6-9]\d|\d{3}) min/.test(text)),
          [],
          `${asked} at ${width} px`,
        );
      }
    }
  },
);

browserTest(
  "a cost has a place only where one of the choices has it",
  PC,
  async ({ page, url }) => {
    // The plan's aircraft has no rate, the other one has.
    for (const width of [NARROW, WIDE]) {
      await draw(page, url, "unrated", { width });
      const heights = [];
      /** The words of it, once a question is asked, or a pick made. */
      const costs = async (change) => {
        heights.push(
          await page.evaluate((change) => {
            window.view.update(change);
            return Math.round(window.view.height);
          }, change),
        );
        const words = await texts(page, ".fd svg text");
        return words.filter((text) => /cost|€|^\W+$/i.test(text));
      };
      const head = width === WIDE ? ["Cost"] : [];
      const where = `${width} px`;
      const bare = { aircraft: "D-EXXX", altitude: "4500" };
      for (const question of ["altitude", "route"]) {
        assert.deepEqual(await costs({ question, picks: bare }), [], where);
      }
      const other = { aircraft: "D-EYYY" };
      const question = "aircraft";
      for (const picks of [bare, other]) {
        const one = await costs({ question, picks });
        assert.deepEqual(one, ["€113", ...head], where);
      }
      // No pick of one question moves the page.
      assert.equal(heights.at(-1), heights.at(-2), where);
      const all = await costs({ question: "altitude" });
      assert.equal(all.filter((text) => /^€\d+$/.test(text)).length, 6, where);
    }
  },
);

browserTest("keys in several lines", PHONE, async ({ page, url }) => {
  await draw(page, url, "profiles", { width: NARROW, question: "power" });
  const places = await page.evaluate(() =>
    [...document.querySelectorAll(".fd-option")].map(
      (one) => one.getBoundingClientRect().top,
    ),
  );
  const columns = places.filter((top) => top === places[0]).length;
  assert.ok(columns < places.length, "they are in one line");
  const at = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".fd-option")].findIndex((one) =>
        one.matches('[aria-checked="true"]'),
      ),
    );
  // Up from the first line, and down from the last one, there is none.
  await page.locator('.fd-option[tabindex="0"]').focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");
  assert.equal(await at(), 1);
  await page.keyboard.press("ArrowDown");
  assert.equal(await at(), 1 + columns);
  await page.keyboard.press("ArrowUp");
  assert.equal(await at(), 1);
});

browserTest(
  "steps are moved together, each with its altitudes",
  PHONE,
  async ({ page, url }) => {
    await draw(page, url, "moved", { width: NARROW, touch: true });
    for (const [name, picks, lines] of [
      ["moved", {}, 2],
      ["alone", {}, 2],
      ["beside", { route: "via KOBLN" }, 2],
      ["beside", {}, 1],
      // Its keys have only the names, without the aircraft.
      ["unknownSteps", {}, null],
    ]) {
      // Of a phone 320, 360, 390 and 430 px wide.
      for (const width of [288, 328, NARROW, 398]) {
        const where = `${name} ${JSON.stringify(picks)}, ${width} px`;
        const seen = await page.evaluate(pickEach, [name, picks, width]);
        assert.deepEqual(seen.faults, [], where);
        assert.equal(seen.heights.length, 1, `${where}: ${seen.heights}`);
        if (lines) {
          assert.deepEqual(seen.cut, [], where);
          assert.equal(seen.lines, lines, where);
        }
      }
    }
  },
);

/** In the page: how a flight's altitudes look, each of them picked. */
async function pickEach([name, others, width]) {
  const { faultsOf } = await import("./test/faults.js");
  const { el, flights, mount } = window;
  const flight = flights[name];
  window.view.destroy();
  el.style.width = `${width}px`;
  const adds = () => document.createElement("span");
  window.view = mount(el, flight, { still: true, touch: true, adds });
  const [faults, cut, heights, tops] = [[], [], new Set(), new Set()];
  for (const { id } of flight.choices("altitude", others)) {
    const picks = { ...flight.planned, ...others, altitude: id };
    window.view.update({ question: "altitude", picks });
    heights.add(Math.round(window.view.height));
    const shown = { flight, question: "altitude", picks };
    faults.push(...faultsOf(el, shown, { touch: true }));
    for (const name of el.querySelectorAll(".fd-questions i")) {
      if (name.scrollWidth > name.clientWidth) {
        cut.push(name.textContent);
      }
    }
    for (const choice of flight.choices("altitude", others)) {
      const option = el.querySelector(`.fd-option[data-id="${choice.id}"]`);
      tops.add(Math.round(option.getBoundingClientRect().top));
      const words = [...option.querySelectorAll("text")].map((one) =>
        one.textContent.replaceAll("\u00a0", " "),
      );
      if (choice.sub.length > 0 && !choice.sub.some((s) => words.includes(s))) {
        cut.push(`${choice.name}: ${words}`);
      }
    }
  }
  return { faults, cut, heights: [...heights], lines: tops.size };
}

browserTest(
  "of steps only the plan and the pick have a line in the sky",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "moved", { width: WIDE });
    const tops = await page.locator(".fd-option").evaluateAll((all) =>
      all
        .map((one) => [
          one.getBoundingClientRect().top,
          one.querySelector(".fd-main").textContent,
        ])
        .sort(([a], [b]) => a - b)
        .map(([, name]) => name),
    );
    assert.deepEqual(tops, [
      "+3,000 ft",
      "+2,000 ft",
      "+1,000 ft",
      "Steps",
      "\u22121,000 ft",
      "\u22122,000 ft",
    ]);
    const lines = page.locator("path.fd-was, path.fd-hair");
    assert.equal(await lines.count(), 0);
    await option(page, "3500").click();
    assert.equal(await picked(page), "\u22122,000 ft");
    assert.equal(await lines.count(), 1);

    // Another one's is there while the mouse is on its row, and only then:
    // where it was the mouse finds none.
    await option(page, "8500").hover();
    assert.equal(await lines.count(), 2);
    const { x, y, width } = await lines.last().boundingBox();
    await page.mouse.move(x + width / 2, y + 1);
    assert.equal(await lines.count(), 1);
    assert.equal(await page.locator(".fd-peeked").count(), 0);
  },
);

browserTest("a finger picks and reads out", PHONE, async ({ page, url }) => {
  await draw(page, url, "vfr", { width: NARROW, touch: true });
  await option(page, "6500").tap();
  assert.equal(await picked(page), "6,500");
  await question(page, "route").tap();
  await option(page, "via KOBLN").tap();
  assert.equal(
    await sentence(page),
    "Together: 12 NM, 2.3 L and 7 min more than planned",
  );
  await said(page);

  const { x, y } = await placeAt(page, 0.5);
  await page.touchscreen.tap(x, y);
  assert.match(await read(page), /min.* ft.* L left.* NM to go$/);
  await page.touchscreen.tap(200, 800);
  assert.equal(await read(page), "", "a tap elsewhere ends it");
  assert.deepEqual(await said(page), ["reads", "read"]);

  // One that slides along reads out, one that scrolls doesn't.
  const swipe = (dx, dy, end) =>
    page.locator(".fd-plot").evaluate(
      (plot, [left, top, right, down, last]) => {
        const event = (type, share) =>
          plot.dispatchEvent(
            new window.PointerEvent(type, {
              bubbles: true,
              pointerId: 7,
              pointerType: "touch",
              clientX: left + right * share,
              clientY: top + down * share,
            }),
          );
        // Only a real finger can be held on to.
        plot.setPointerCapture = () => {};
        event("pointerdown", 0);
        [0.2, 0.4, 0.6, 0.8, 1].forEach((at) => event("pointermove", at));
        event(last, 1);
      },
      [x, y, dx, dy, end],
    );
  await swipe(60, 2, "pointerup");
  assert.match(await read(page), /min/);
  assert.ok((await said(page)).length >= 4);
  await page.touchscreen.tap(200, 800);
  await swipe(2, 60, "pointercancel");
  assert.equal(await read(page), "");
});

browserTest(
  "a finger on the fuel reads out its block",
  PHONE,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: NARROW, touch: true });
    const bar = page.locator(".fd-strip .fd-fuel");
    const seen = () =>
      page
        .locator(".fd-phase")
        .evaluateAll((all) =>
          all
            .filter((one) => getComputedStyle(one).opacity === "1")
            .map((one) => one.textContent),
        );
    const phases = ["Climb 4.2 L", "Cruise 7.9 L", "Descent 1.0 L"];
    assert.deepEqual(await seen(), phases);

    const words = [
      "Climb 4.2 L in 9 min, at 29.1 L/h",
      "Cruise 7.9 L in 28 min, at 16.7 L/h",
      "Descent 1.0 L in 4 min, at 13.6 L/h",
    ];
    assert.equal(await bar.count(), words.length);
    for (const [i, text] of words.entries()) {
      const { x, y, width, height } = await bar.nth(i).boundingBox();
      await page.touchscreen.tap(x + width / 2, y + height / 2);
      assert.deepEqual(await texts(page, ".fd-burn"), [text]);
      assert.match(await read(page), /min.* ft.* L left.* NM to go$/);
      const here = page.locator(".fd-here");
      assert.equal(await here.getAttribute("data-block"), String(i));
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector(".fd-phase")).opacity === "0",
      );
      // The slider says it, too.
      const value = page.locator(".fd-plot");
      assert.ok((await value.getAttribute("aria-valuetext")).endsWith(text));
    }

    // Also right after a tap on the sky, which takes the focus.
    const { x, y } = await placeAt(page, 0.5);
    await page.touchscreen.tap(x, y);
    const last = await bar.last().boundingBox();
    await page.touchscreen.tap(last.x + 4, last.y + 4);
    assert.deepEqual(await texts(page, ".fd-burn"), words.slice(-1));
    await page.locator(".fd-plot").press("Home");
    assert.deepEqual(await texts(page, ".fd-burn"), words.slice(0, 1));
    await page.locator(".fd-plot").press("End");
    assert.deepEqual(await texts(page, ".fd-burn"), words.slice(-1));
    await page.touchscreen.tap(200, 800);
    assert.deepEqual(await texts(page, ".fd-burn"), []);
    assert.equal(await page.locator(".fd-here").count(), 0);
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector(".fd-phase")).opacity === "1",
    );
    assert.deepEqual(await seen(), phases);

    // The control below keeps its taps.
    await question(page, "power").tap();
    assert.deepEqual(await texts(page, ".fd-burn"), []);
    assert.equal(
      await question(page, "power").getAttribute("aria-checked"),
      "true",
    );
  },
);

browserTest("the sky says what a flight does", PC, async ({ page, url }) => {
  await draw(page, url, "vfr", { width: WIDE });
  /** The words of a drawing, those of its choices, and its line's height. */
  const words = (name, { width = WIDE, ...shown } = {}) =>
    page.evaluate(
      ([which, wide, options]) => {
        const { el, flights, mount } = window;
        window.view.destroy();
        el.style.width = `${wide}px`;
        window.view = mount(el, flights[which], { still: true, ...options });
        const of = (selector) =>
          [...el.querySelectorAll(selector)].map((one) => one.textContent);
        return {
          all: of(".fd-words text"),
          choices: of(".fd-option text"),
          line: el.querySelector(".fd-line").getBBox().height,
        };
      },
      [name, width, shown],
    );
  const spaced = (text) => text.replace(/\s/g, " ");
  const like = (list, pattern) => list.filter((text) => pattern.test(text));

  // The last way down says less where the first one has a flag then, too.
  const { all } = await words("steps");
  assert.deepEqual(like(all, /^(Last|De|Down)/), [
    "Descend 4 NM before EDQN",
    "Down to 3,500 ft at 1 h 10 min",
  ]);
  // Only where a descent is one.
  assert.deepEqual(like((await words("low")).all, /EDFE$/), [
    "EDFE",
    "Level until EDFE",
  ]);

  // Of altitudes either all have their unit or none.
  const feet = /^[\d,]+( ft)?$/;
  const narrow = like((await words("steps", { width: NARROW })).all, feet);
  assert.ok(narrow.length > 3 && narrow.every((text) => !/ft/.test(text)));

  // Where not every point has room for its name, the radio aids keep theirs.
  assert.deepEqual(
    like((await words("long", { width: 288 })).all, /^(BB02|EE05|HH08|KK11)$/),
    ["BB02", "EE05", "HH08", "KK11"],
  );

  // A block too small for its words has them at the foot.
  assert.ok(
    (await words("short")).all.includes(
      "Climb 4.2 L, cruise 7.9 L, descent 1.0 L",
    ),
  );
  // An altitude stands at its own line, not beyond the climb of the others.
  await words("transition", { width: 680, picks: { altitude: "7000" } });
  const [own, between] = await page.evaluate(() => {
    const { el } = window;
    const name = [...el.querySelectorAll(".fd-words text")]
      .find((word) => word.textContent === "FL70")
      .getBBox();
    const places = (path) =>
      Array.from({ length: path.getTotalLength() }, (_, at) =>
        path.getPointAtLength(at),
      ).filter(({ x }) => x > name.x && x < name.x + name.width);
    const line = Math.min(
      ...places(el.querySelector(".fd-line")).map(({ y }) => y),
    );
    const middle = name.y + name.height / 2;
    const others = [...el.querySelectorAll(".fd-hair, path.fd-was")];
    return [
      line - middle,
      others.flatMap(places).filter(({ y }) => y > middle && y < line - 2)
        .length,
    ];
  });
  assert.ok(own > 0 && own < 25, `FL70 stands ${own} px above its line`);
  assert.equal(between, 0, "of the others between FL70 and its line");

  // Between high fields the sky begins below them, not at the sea.
  assert.ok((await words("alps")).line > 70);

  // What is too heavy whichever is picked, the sentence alone says.
  const heavy = await words("loaded");
  assert.deepEqual(like(heavy.all, /over/).map(spaced), [
    "⊗ 12 kg over maximum weight",
  ]);
  assert.deepEqual(like(heavy.choices, /over/), []);
});

browserTest(
  "the words of the sentence stand as far apart before a figure as after",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    for (const fuelUnit of ["L", "USG", "IG", "lb"]) {
      const { text, gaps } = await page.evaluate(async (unit) => {
        const { flightOf } = await import("./test/flights.js");
        const routes = { "via SGB": ["EDKB:A:0 SGB:V:31 EDFE:A:43", 4500] };
        const flight = flightOf({ fuelUnit: unit, routes });
        window.view.update({ flight, question: "altitude", picks: {} });
        const words = document.querySelector(".fd-say");
        const text = words.textContent;
        // Of "7.6 to 8.3 gal", without what each letter leaves beside it.
        const at = /[\d,.]+ to [\d,.]+ [a-z]/i.exec(text);
        const to = at.index + at[0].indexOf(" to ");
        const box = (i) => words.getExtentOfChar(i);
        return {
          text,
          gaps: [to, to + 3].map((i) => {
            const before = box(i - 1);
            return box(i + 1).x - before.x - before.width;
          }),
        };
      }, fuelUnit);
      assert.doesNotMatch(text, /\s\s/);
      assert.ok(Math.abs(gaps[0] - gaps[1]) < 1.2, `${text}: ${gaps}`);
      assert.ok(gaps[0] < 6, `${text}: ${gaps}`);
    }
  },
);

browserTest(
  "a name of a pilot's file is only ever a text",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    const found = await page.evaluate(async () => {
      const { flightOf, AIRCRAFT } = await import("./test/flights.js");
      const bad = '<img src=x onerror="window.bad=1"></text><script>';
      const flight = flightOf({
        title: bad,
        routes: {
          [`${bad}1`]: [`EDKB:A:0 <b>SGB</b>:V:31 EDFE:A:43`, 4500],
          [`${bad}2`]: ["EDKB:A:0 &lt;:V:41 EDFE:A:43", 3500],
        },
        aircraft: ["D-EXXX", bad],
        hangar: { [bad]: { ...AIRCRAFT["D-EYYY"], type: bad, code: "<i>" } },
      });
      const { view, el } = window;
      const texts = [];
      for (const width of [980, 358]) {
        el.style.width = `${width}px`;
        for (const question of ["route", "aircraft"]) {
          view.update({ flight, question, picks: { route: `${bad}2` } });
          view.probe(31);
          texts.push(el.textContent);
        }
      }
      return {
        elements: el.querySelectorAll("img, script, b, foreignObject").length,
        ran: window.bad ?? 0,
        texts,
      };
    });
    assert.equal(found.elements, 0);
    assert.equal(found.ran, 0);
    for (const text of found.texts) {
      assert.match(text, /<img src/);
      assert.match(text, /&lt;/);
    }
  },
);

browserTest(
  "it follows its width and the reader's text size",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    const shown = () =>
      page.evaluate(async () => {
        // Its observer is called before the second frame.
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        const { el, view } = window;
        const { height, width, right } = el
          .querySelector("svg")
          .getBoundingClientRect();
        const lines = [...el.querySelectorAll("path.fd-was, path.fd-hair")];
        return {
          rows: el.matches(".fd-rows"),
          width,
          fits:
            Math.abs(height - view.height) < 1 &&
            lines.every((line) => line.getBoundingClientRect().right <= right),
        };
      });
    const set = (width, size) =>
      page.evaluate(
        ([wide, text]) => {
          window.el.style.width = `${wide}px`;
          document.documentElement.style.fontSize = text;
        },
        [width, size],
      );
    assert.deepEqual(await shown(), { rows: true, width: WIDE, fits: true });
    // The line of a choice the mouse is at isn't left behind. Told by an
    // event, as some browsers move a mouse on by themselves, others late.
    await page.getByRole("radio", { name: /^7,500/ }).evaluate((option) => {
      const how = { bubbles: true, pointerType: "mouse" };
      option.dispatchEvent(new window.PointerEvent("pointerover", how));
    });
    assert.equal(await page.locator(".fd-peeked").count(), 1);
    await set(NARROW, "");
    assert.deepEqual(await shown(), { rows: false, width: NARROW, fits: true });
    await set(WIDE, "200%");
    assert.deepEqual(await shown(), { rows: false, width: WIDE, fits: true });
    const size = await page.evaluate(
      () => document.querySelector(".fd-say").getBoundingClientRect().height,
    );
    assert.ok(size > 24, `the sentence is ${size} px high`);
    await set(WIDE, "");
    assert.deepEqual(await shown(), { rows: true, width: WIDE, fits: true });

    // Six choices side by side with larger text, each with a warning.
    await set(NARROW, "125%");
    const faults = await page.evaluate(async () => {
      const { faultsOf } = await import("./test/faults.js");
      const { el, view, flights } = window;
      const flight = flights.heavy;
      const picks = flight.planned;
      view.update({ flight, question: "altitude", picks });
      return faultsOf(el, { flight, question: "altitude", picks }, {});
    });
    assert.deepEqual(faults, []);
    await set(WIDE, "");

    // Another flight, then none: nothing is left behind.
    const left = await page.evaluate(() => {
      const { el, view, flights } = window;
      view.update({ flight: flights.missing });
      const unknown = el.matches(".fd-unknown");
      view.update({ flight: flights.long, question: "power" });
      const known = !el.matches(".fd-unknown");
      view.probe(100);
      view.destroy();
      return { unknown, known, html: el.innerHTML, name: el.className };
    });
    assert.deepEqual(left, { unknown: true, known: true, html: "", name: "" });
  },
);

browserTest(
  "a figure and its unit stay in one line, however narrow that is",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    const starts = await page.evaluate(async () => {
      const script = document.querySelector('link[href$="draw.css"]').href;
      const { fittingLines } = await import(
        new URL("draw/svg.js", script).toString()
      );
      const { plain } = await import(
        new URL("draw/words.js", script).toString()
      );
      const words = "Too far by 1,116 mm, 28 kg over, 4.2 L short in 12 min";
      const all = Array.from({ length: 60 }, (_, i) =>
        fittingLines([words], 70 + i * 6, 13, 99),
      );
      return all.flat().map((line) => plain(line).split(/[ ,]/)[0]);
    });
    assert.ok(new Set(starts).size > 3, starts.join());
    assert.deepEqual(
      starts.filter((word) => ["mm", "kg", "L", "min"].includes(word)),
      [],
    );
  },
);

browserTest(
  "above keys each pick goes from end to end, and no other beyond the edge",
  PHONE,
  async ({ page, url }) => {
    for (const name of ["vfr", "hindered"]) {
      await draw(page, url, name, { width: NARROW });
      const ends = await page.evaluate((of) => {
        const { el, view, flights } = window;
        const flight = flights[of];
        const { left } = el.getBoundingClientRect();
        const end = (one) => one.getBoundingClientRect().right - left;
        const lines = ".fd-hair, .fd-was, .fd-point, .fd-other";
        return flight.questions.flatMap((question) =>
          flight.choices(question, {}).map(({ id }) => {
            const picks = { ...flight.planned, [question]: id };
            view.update({ question, picks });
            return {
              pick: end(el.querySelector(".fd-line")),
              others: Math.max(...[...el.querySelectorAll(lines)].map(end)),
            };
          }),
        );
      }, name);
      for (const { pick } of ends) {
        assert.ok(Math.abs(pick - (NARROW - 9.5)) < 3, `${name}: ${pick}`);
      }
      const farthest = Math.max(...ends.map(({ others }) => others));
      assert.ok(Math.abs(farthest - NARROW) < 2, `${name}: ${farthest}`);
    }
  },
);

browserTest(
  "the line moves to another pick, its figures don't",
  { ...PC, reducedMotion: "no-preference" },
  async ({ page, url }) => {
    // The page's time goes on only where the test says so.
    await page.clock.install({ time: 0 });
    await draw(page, url, "vfr", { width: WIDE });
    await page.clock.pauseAt(60_000);
    const shown = () =>
      page.evaluate(() => ({
        line: document.querySelector(".fd-line").getAttribute("d"),
        moves: window.el.matches(".fd-moving"),
        figures: document.querySelector(".fd-options").textContent,
      }));
    const update = (change) =>
      page.evaluate((what) => window.view.update(what), change);

    const start = await shown();
    await update({ picks: { altitude: "7500" } });
    await page.clock.runFor(100);
    const half = await shown();
    await page.clock.runFor(200);
    const end = await shown();
    assert.deepEqual([half.moves, end.moves], [true, false]);
    assert.equal(new Set([start.line, half.line, end.line]).size, 3);
    assert.equal(half.figures, start.figures);
    assert.equal(end.figures, start.figures);

    // Picks while it moves end at the last one.
    await update({ picks: { altitude: "2500" } });
    await page.clock.runFor(60);
    await update({ question: "route" });
    await page.clock.runFor(60);
    await update({ picks: { route: "via GIESN" } });
    await page.clock.runFor(300);
    const last = await shown();
    await update({});
    assert.equal(last.line, (await shown()).line);
  },
);

browserTest(
  "a ceiling that comes leaves what is read out",
  PC,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    await page.evaluate(() => {
      const { el, flights, mount } = window;
      window.view.destroy();
      window.ceilings = [null, null];
      const flight = { ...flights.vfr, ceilings: () => window.ceilings };
      window.view = mount(el, flight, { still: true });
    });
    // Once it has heard of its width.
    await page.waitForTimeout(100);
    await page.evaluate(() => window.view.probe(40));
    const readout = page.locator(".fd-readout");
    const before = await readout.innerHTML();
    assert.match(before, /<path/);
    assert.equal(await page.locator(".fd-ceiling").count(), 0);
    await page.evaluate(() => {
      window.ceilings = [null, 1500];
      window.view.updateGround();
    });
    assert.equal(await page.locator(".fd-ceiling").count(), 1);
    assert.equal(await readout.innerHTML(), before);
  },
);

browserTest(
  "a key that turns out to be low isn't the best one any more",
  PHONE,
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: NARROW });
    // A wind that is the weaker the lower, and a hill nobody knows of yet.
    await page.evaluate(async () => {
      const { flightOf } = await import("./test/flights.js");
      const { el, mount } = window;
      window.view.destroy();
      const known = flightOf({
        hills: [
          [0, 197],
          [0.6, 1600],
          [1, 384],
        ],
        wind: (ft) => Math.round(-6 - ft / 250),
        routes: { direct: ["EDKB:A:0 EDFE:A:74", 4500] },
      });
      window.isKnown = false;
      window.flight = {
        ...known,
        ground: (picks) =>
          window.isKnown ? known.ground(picks) : { nm: [], ft: [], hills: [] },
      };
      window.view = mount(el, window.flight, { still: true, touch: true });
    });
    // Once it has heard of its width.
    await page.waitForTimeout(100);
    /** The altitudes of the keys that say they are the best, and the low. */
    const keys = () =>
      page.evaluate(() => {
        const all = [...document.querySelectorAll(".fd-option")];
        const of = (some) => some.map((one) => one.dataset.id).join();
        return {
          best: of(
            all.filter((one) =>
              [...one.querySelectorAll("text")].some((words) =>
                /^(least|quickest|fastest)/.test(words.textContent),
              ),
            ),
          ),
          low: of(all.filter((one) => one.matches(".fd-is-low, .fd-is-under"))),
        };
      });
    assert.deepEqual(await keys(), { best: "2500", low: "" });
    assert.match(await sentence(page), /^2,500 ft is quickest and burns least/);

    // A ground that says nothing new leaves the keys as they are.
    const isSame = () =>
      page.evaluate(
        () => document.querySelector(".fd-option") === window.first,
      );
    await page.evaluate(() => {
      window.first = document.querySelector(".fd-option");
      window.view.updateGround();
    });
    assert.ok(await isSame());

    await page.evaluate(() => {
      window.isKnown = true;
      window.view.updateGround();
    });
    assert.deepEqual(await keys(), { best: "3500", low: "2500" });
    // The low one saves the most, as its key still says: no best in words.
    assert.equal(
      await sentence(page),
      "2,500 to 7,500 ft: 14.3 to 20.8 L, 48 to 59 min",
    );
    assert.match(
      await option(page, "2500").getAttribute("aria-label"),
      /Only 900 ft above the highest ground/,
    );
    const faults = await page.evaluate(async () => {
      const { faultsOf } = await import("./test/faults.js");
      const shown = { flight: window.flight, question: "altitude", picks: {} };
      return faultsOf(window.el, shown, { touch: true });
    });
    assert.deepEqual(faults, []);

    // Nor does a pick lay them out anew, with which another question's
    // choices are low.
    await page.evaluate(() => {
      window.first = document.querySelector(".fd-option");
      window.view.update({ picks: { altitude: "2500" } });
      window.view.updateGround();
    });
    assert.ok(await isSame());
  },
);

browserTest(
  "a climb by the hills is amber, and red below them",
  { ...PC, colorScheme: "dark" },
  async ({ page, url }) => {
    await draw(page, url, "morning", { width: WIDE });
    const [clear, near, under] = await page.evaluate(() =>
      ["fd-line", "fd-near", "fd-under"].map(
        (name) =>
          getComputedStyle(document.querySelector(`.fd-line.${name}`)).stroke,
      ),
    );
    assert.equal(near, "rgb(255, 194, 74)");
    assert.equal(under, "rgb(255, 107, 112)");
    assert.notEqual(clear, near);
  },
);

browserTest(
  "the look of the highest hill's height across a line to a word is a fault",
  { viewport: { width: 1400, height: 900 }, reducedMotion: "reduce" },
  async ({ page, url }) => {
    await draw(page, url, "vfr", { width: WIDE });
    /** The faults of a line to a word drawn through the hill's height. */
    const crossed = (width, text) =>
      page.evaluate(
        async ([wide, size]) => {
          const { faultsOf } = await import("./test/faults.js");
          const { el, flights, mount } = window;
          const touch = wide < 700;
          document.documentElement.style.fontSize = `${size}px`;
          el.style.width = `${wide}px`;
          window.view.destroy();
          window.view = mount(el, flights.vfr, { still: true, touch });
          const peak = el.querySelector(".fd-peak");
          const { x, y, width: across, height } = peak.getBBox();
          const lead = document.createElementNS(peak.namespaceURI, "path");
          lead.setAttribute("class", "fd-lead");
          lead.setAttribute(
            "d",
            `M${x + across / 2} ${y - 10}V${y + height + 10}`,
          );
          peak.parentNode.append(lead);
          const shown = {
            flight: flights.vfr,
            question: "altitude",
            picks: {},
          };
          return faultsOf(el, shown, { touch }).filter((fault) =>
            fault.includes("▲"),
          );
        },
        [width, text],
      );
    const fault = ["on a leader: ▲ 2,900 ft"];
    assert.deepEqual(await crossed(WIDE, 16), fault);
    assert.deepEqual(await crossed(NARROW, 16), fault);
    assert.deepEqual(await crossed(1296, 32), fault);
    assert.deepEqual(await crossed(2 * 288, 32), fault);
    // Only a large text on a phone may have it so, see faults.js.
    assert.deepEqual(await crossed(NARROW, 32), []);
  },
);

for (const colorScheme of ["dark", "light"]) {
  browserTest(
    `what is written stands out, ${colorScheme}`,
    { ...PC, colorScheme },
    async ({ page, url }) => {
      await draw(page, url, "short", { width: WIDE });
      const faint = await page.evaluate(contrast, [
        ["text", "page", 4.5],
        ["pale", "page", 4.5],
        ["dim", "page", 4.5],
        // Only the dot of a warning has its colour.
        ["warning", "page", 3],
        ["text", "picked", 4.5],
        ["warning", "picked", 3],
        ["pale", "key", 4.5],
        ["dim", "key", 4.5],
        ["warning", "key", 3],
        ["dim", "questions", 4.5],
        ["pale", "questions", 4.5],
        ["text", "asked", 4.5],
        ["on", "sky", 4.5],
        ["on", "climb", 4.5],
        ["sky", "page", 3],
        ["climb", "page", 3],
        ["sky", "picked", 3],
        ["climb", "picked", 3],
        ["was", "page", 3],
        ["tailwind", "page", 3],
        ["headwind", "page", 3],
        ["tailwind", "picked", 3],
        ["headwind", "picked", 3],
        ["axis", "page", 3],
        ["ceiling", "page", 3],
        ["pale", "night", 4.5],
        ["dim", "night", 4.5],
        ["sky", "night", 3],
        ["bad", "page", 3],
        ["bad", "night", 3],
        ["warning", "night", 3],
        ["pale", "cloud", 4.5],
        ["dim", "cloud", 4.5],
        ["sky", "cloud", 3],
      ]);
      assert.deepEqual(faint, []);
    },
  );
}

/** In the page: which pairs of the drawing's colours are too much alike. */
function contrast(pairs) {
  const style = getComputedStyle(window.el);
  const pen = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  const light = (name) => {
    const colour = style.getPropertyValue(`--fd-${name}`).trim();
    if (!colour) {
      throw new Error(`no colour --fd-${name}`);
    }
    pen.fillStyle = style.getPropertyValue("--fd-page");
    pen.fillRect(0, 0, 1, 1);
    pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return pairs.flatMap(([on, below, least]) => {
    const [a, b] = [light(on), light(below)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    return ratio < least ? [`${on} on ${below}: ${ratio.toFixed(2)}`] : [];
  });
}
