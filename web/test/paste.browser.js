/**
 * The route as text on the start page, two airfields or more: it says what it
 * read and which words it left out before it opens the flight, which stays as
 * any, and to check its airspace.
 */
import assert from "node:assert/strict";
import { READY, shortOf } from "../page/ready.js";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  aircraftStored,
  awake,
  becomesTrue,
  drop,
  flightsKept,
  headline,
  lastFlights,
  open,
  savedBy,
  settled,
  tap,
  textOf,
} from "./pilot.js";

const FLIGHT = "EDKB-EDFE.flightplan";
const DIRECT = "Direct line: not planned around airspace.";
const NOTE = "Text route: check its airspace.";

const form = (page) => page.getByRole("form", { name: "Route as text" });
const field = (page) => page.locator("#paste-text");
/** What stands below the field. */
const says = (page, text) =>
  form(page).getByText(text, { exact: true }).waitFor();

/** The start page of a pilot who flew before. */
async function again(page, url) {
  await page.goto(url);
  await open(page, FLIGHT);
  await page.locator(".facts").waitFor();
  await aircraftStored(page, "D-EXXX");
  await drop(page, CESSNA);
  await aircraftStored(page, "D-EYYY");
  await flightsKept(page, 1);
  await page.goto(url);
  await form(page).waitFor();
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `a pilot without an aircraft flies a ready-made one, on a ${device}`,
    options,
    async ({ page, url }) => {
      await page.goto(url);
      const crafts = form(page).getByRole("combobox");
      await crafts.waitFor();
      await awake(page);
      await settled(page);
      assert.deepEqual(await faults(page, { touch: device === "phone" }), []);
      await form(page).getByText("No SkyDemon? Type a route").waitFor();
      await form(page).getByText("Sim only").waitFor();
      assert.deepEqual(
        await crafts.getByRole("option").allInnerTexts(),
        READY.map(shortOf),
      );

      await crafts.selectOption("Cessna 182T");
      await field(page).fill("EDKB EDFE");
      await field(page).press("Enter");
      await page.locator(".facts").waitFor();
      await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
      await page.locator(".head .only").getByText(/^Sim/).waitFor();
      await page
        .locator(".craft")
        .getByText("Cessna 182T", { exact: true })
        .waitFor();
      await page
        .locator(".notes")
        .getByText("Counted with full tanks, 87.0 gal, and its usual loads.")
        .waitFor();
      await settled(page);
      assert.deepEqual(await faults(page), []);
      assert.match(
        await page.locator(".sources").textContent(),
        /Ready-made by a handbook, not a real one/,
      );

      // The next flight is in the same one, which its row names once.
      await flightsKept(page, 1);
      await page.goto(url);
      await lastFlights(page)
        .getByText(/Cessna 182T, direct\sline/)
        .waitFor();
      assert.equal(await crafts.inputValue(), "Cessna 182T (sim only)");
      assert.equal(
        await form(page).getByText("No SkyDemon?").isVisible(),
        false,
      );
      await settled(page);
      assert.deepEqual(await faults(page), []);

      // Its page names it once, too.
      await page.goto(url + "#aircraft");
      await page.locator("h1", { hasText: /^Cessna 182T$/ }).waitFor();
      await page.getByText("Simulator only", { exact: true }).waitFor();
      await settled(page);
      assert.deepEqual(await faults(page), []);
    },
  );
}

browserTest(
  "the ready-made aircraft go once the pilot has one",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await form(page).getByText("Sim only").waitFor();
    await drop(page, CESSNA);
    await aircraftStored(page, "D-EYYY");
    await page.goto(url);
    await field(page).focus();
    await form(page).getByText("In D-EYYY").waitFor();
    assert.equal(await form(page).getByRole("combobox").count(), 0);
    assert.equal(await form(page).getByText("Sim only").isVisible(), false);
  },
);

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `two codes make a flight, on a ${device}`,
    options,
    async ({ page, url }) => {
      await again(page, url);
      assert.deepEqual(await faults(page), []);
      const more = form(page).getByText("Check its airspace");
      assert.equal(await more.isVisible(), false);

      await field(page).fill("edkb edfe");
      await says(page, "Bonn-Hangelar → Frankfurt-Egelsbach, 74\u00a0NM");
      assert.ok(await more.isVisible());
      await settled(page);
      assert.deepEqual(await faults(page), []);

      await field(page).press("Enter");
      await page.locator(".facts").waitFor();
      await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
      assert.match(await textOf(page.locator(".src")), /^Direct line/);
      await page.locator(".notes").getByText(DIRECT).waitFor();
      await settled(page);
      assert.deepEqual(await faults(page), []);

      // It is one of the last flights, beside the pilot's own, and is there
      // after a reload.
      await flightsKept(page, 2);
      await page.reload();
      await page.locator(".notes").getByText(DIRECT).waitFor();
      await page.goto(url);
      await lastFlights(page).nth(1).waitFor();
      // The row of what is opened again after a reload says that until then.
      await lastFlights(page).first().getByText("direct line").waitFor();
      const rows = await Promise.all(
        (await lastFlights(page).all()).map(textOf),
      );
      assert.match(rows[0], /^EDKB-EDFE D-EXXX, direct line, 7\d NM/);
      assert.match(rows[1], /^EDKB-EDFE D-EXXX, 74 NM/);
      // The next one is another.
      assert.equal(await field(page).inputValue(), "");
    },
  );
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `a pasted route makes a flight, on a ${device}`,
    options,
    async ({ page, url }) => {
      await again(page, url);
      assert.deepEqual(await faults(page), []);
      const more = form(page).getByText("Check its airspace");
      assert.equal(await more.isVisible(), false);

      // As Navigraph Charts has it, in two lines.
      await field(page).fill(
        "EDKB/29 N0110A045 DCT 503338N0071029E\nDCT KUMIK Z850 EDDF EDFE",
      );
      await says(page, "EDKB → 503338N0071029E → EDDF → EDFE, 79\u00a0NM");
      await says(page, "Not known, left out: KUMIK and Z850");
      assert.ok(await more.isVisible());
      await settled(page);
      assert.deepEqual(await faults(page, { touch: device === "phone" }), []);
      await form(page).getByRole("combobox").selectOption("D-EYYY");

      await field(page).press("Enter");
      await page.locator(".facts").waitFor();
      await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
      await page.locator(".notes").getByText(NOTE).waitFor();
      assert.match(await textOf(page.locator(".src")), /^Text route/);
      assert.match(
        await textOf(page.locator(".legs")),
        /EDDF Frankfurt Main 4,500 /,
      );
      await settled(page);
      assert.deepEqual(await faults(page), []);

      // It stays as one of the last flights, and the field is free again.
      await flightsKept(page, 2);
      await page.goto(url);
      await lastFlights(page).nth(1).waitFor();
      // As above: its row says that it is being opened until then.
      await lastFlights(page).first().getByText("text route").waitFor();
      assert.match(
        await textOf(lastFlights(page).first()),
        /^EDKB-EDFE D-EYYY, text route, 79 NM/,
      );
      assert.equal(await field(page).inputValue(), "");
    },
  );
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  browserTest(
    `what is typed becomes one of the points suggested, on a ${device}`,
    options,
    async ({ page, url }) => {
      await again(page, url);
      const list = page.getByRole("listbox", { name: "Points" });
      const rows = list.getByRole("option");
      await field(page).focus();
      await page.keyboard.type("edkb ED");
      await rows.first().waitFor();
      await settled(page);
      assert.match(await textOf(rows.first()), /^EDDK Cologne Bonn 6 NM$/);
      assert.deepEqual(await faults(page, { touch: device === "phone" }), []);

      // By a tap, which leaves the field its focus.
      await rows.filter({ hasText: "EDDF" }).click();
      await list.waitFor({ state: "hidden" });
      assert.equal(await field(page).inputValue(), "edkb EDDF ");
      await says(page, "Bonn-Hangelar → Frankfurt Main, 70\u00a0NM");

      // By the keys. Without one picked Enter is for the flight.
      await page.keyboard.type("EDF");
      await rows.first().waitFor();
      await page.keyboard.press("Escape");
      await list.waitFor({ state: "hidden" });
      await page.keyboard.press("Backspace");
      await rows.first().waitFor();
      await page.keyboard.press("ArrowDown");
      assert.equal(await rows.first().getAttribute("aria-selected"), "true");
      await page.keyboard.press("Enter");
      assert.equal(await field(page).inputValue(), "edkb EDDF EDFE ");

      // What is pasted is whole.
      await field(page).evaluate((area) => {
        area.value = "EDKB ED";
        area.dispatchEvent(
          new globalThis.InputEvent("input", {
            bubbles: true,
            inputType: "insertFromPaste",
          }),
        );
      });
      await says(page, "Bonn-Hangelar");
      assert.equal(await rows.count(), 0);
    },
  );
}

browserTest(
  "words nobody has read yet stop a pasted route once",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    // At once, before the page has read it: in one go, as a busy machine takes
    // longer than the page waits from one call to the next.
    await field(page).evaluate((element, text) => {
      element.value = text;
      for (const event of [
        new globalThis.Event("input", { bubbles: true }),
        new globalThis.KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      ]) {
        element.dispatchEvent(event);
      }
    }, "EDKB Z850 EDDF EDFE");
    await says(page, "Not known, left out: Z850");
    await settled(page);
    assert.ok(await form(page).isVisible());
    await tap(page, "paste");
    await page.locator(".notes").getByText(NOTE).waitFor();
  },
);

browserTest(
  "a text that is no flight says why, once wanted",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    await tap(page, "paste");
    await says(page, "Which route?");
    for (const [text, why] of [
      [
        "EDKB EDDF QQQQ",
        "Not known: QQQQ. A route starts and ends at a place known here.",
      ],
      ["EDKB", "A route needs two places."],
      ["EDKB EDKB", "A route needs two places."],
    ]) {
      await field(page).fill(text);
      await tap(page, "paste");
      await says(page, why);
      assert.equal(await field(page).getAttribute("aria-invalid"), "true");
    }
    // Also on a narrow phone, and on one with its text twice as large.
    await field(page).fill("EDKB EDDF QQQQ");
    await tap(page, "paste");
    for (const width of [390, 320, 195]) {
      await page.setViewportSize({ width, height: 740 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true }), [], `${width} px`);
    }
    assert.equal(await lastFlights(page).count(), 1);
  },
);

browserTest(
  "with two aircraft it is flown in the one picked",
  PHONE,
  async ({ page, url }) => {
    await again(page, url);
    await field(page).focus();
    const pick = act(page, "paste-aircraft");
    await pick.waitFor();
    const shown = () =>
      pick.evaluate((one) => one.selectedOptions[0].textContent);
    // That of the last flight, until another is picked.
    assert.equal(await shown(), "D-EXXX");
    await pick.selectOption({ label: "D-EYYY" });
    await field(page).fill("EDKB EDFE");
    await says(page, "Bonn-Hangelar → Frankfurt-Egelsbach, 74\u00a0NM");
    assert.equal(await shown(), "D-EYYY");
    await tap(page, "paste");
    await page
      .locator("#main")
      .getByText(/Cessna 172 D-EYYY/)
      .first()
      .waitFor();
    await page.locator(".notes").getByText(DIRECT).waitFor();
  },
);

browserTest(
  "a visit anew has the aircraft of the flight used last",
  PC,
  async ({ page, url }) => {
    await again(page, url);
    /** Waits until the flight the browser keeps as used last is flown in it. */
    const usedLast = (registration) =>
      becomesTrue(() =>
        page.evaluate(async (registration) => {
          const { src } = document.querySelector('script[src$="/app.js"]');
          const { href } = new URL("page/store.js", src);
          const { flightsKept } = await import(href);
          const [last] = ((await flightsKept()) ?? []).sort(
            (a, b) => b.used - a.used,
          );
          return (last?.flights ?? []).some((flight) =>
            flight.routes.some((route) => route.registration === registration),
          );
        }, registration),
      );
    /** The aircraft of the form in a tab that knows only what is kept. */
    const anew = async (registration) => {
      await usedLast(registration);
      await page.evaluate(() => sessionStorage.clear());
      await page.goto("about:blank");
      await page.goto(url);
      await lastFlights(page).nth(1).waitFor();
      await field(page).focus();
      const pick = act(page, "paste-aircraft");
      await pick.waitFor();
      assert.equal(
        await pick.evaluate((one) => one.selectedOptions[0].textContent),
        registration,
      );
    };
    await field(page).focus();
    await act(page, "paste-aircraft").selectOption({ label: "D-EYYY" });
    await field(page).fill("EDKB EDFE");
    await tap(page, "paste");
    await page.locator(".facts").waitFor();
    await flightsKept(page, 2);
    await anew("D-EYYY");

    // The browser has them in an order of its own: either is the first once.
    await lastFlights(page)
      .filter({ hasText: "saved today" })
      .locator("button.flight")
      .click();
    await page.locator(".facts").waitFor();
    await settled(page);
    await anew("D-EXXX");
  },
);

browserTest(
  "without the airports it says so, and works once they come",
  { ...PHONE, wrong: /ERR_FAILED|Blocked by|airports\.txt/ },
  async ({ page, url }) => {
    await again(page, url);
    const names = "**/airports.txt";
    await page.route(names, (route) => route.abort());
    await page.reload();
    await form(page).waitFor();
    await field(page).fill("EDKB EDFE");
    await tap(page, "paste");
    await page.getByRole("alert").waitFor();
    assert.equal(await lastFlights(page).count(), 1);
    await page.unroute(names);
    await tap(page, "paste");
    await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
  },
);

browserTest(
  "the file for SkyDemon has a name of its own",
  PC,
  async ({ page, url }) => {
    await again(page, url);
    for (const [route, file] of [
      ["EDKB DCT EDFE", "EDKB-EDFE direct.flightplan"],
      ["EDKB EDDF EDFE", "EDKB-EDFE pasted.flightplan"],
    ]) {
      await page.goto(url);
      await field(page).fill(route);
      await tap(page, "paste");
      await page.locator(".facts").waitFor();
      const { name, text } = await savedBy(page, () => tap(page, "new-file"));
      assert.equal(name, file);
      assert.doesNotMatch(text, /SkyDemonConnect/);
    }
  },
);

browserTest(
  "reporting points are found by their letters, pasted or typed",
  PHONE,
  async ({ page, url }) => {
    const points = [
      "R\tE\t\t49.9800\t8.7600\t\tEDFE",
      "R\tE\t\t50.7600\t7.3000\t\tEDKB",
    ];
    await page.route("**/airports.txt", async (route) => {
      const text = await (await route.fetch()).text();
      const [head, ...lines] = text.trimEnd().split("\n");
      const latitude = (line) => Number(line.split("\t")[3]);
      lines.push(...points);
      lines.sort((a, b) => latitude(a) - latitude(b));
      const body = [head, ...lines, ""].join("\n");
      await route.fulfill({ contentType: "text/plain", body });
    });
    await again(page, url);
    await field(page).fill("EDKB EDDF E EDFE");
    await form(page)
      .getByText(/^EDKB → EDDF → E \(EDFE\) → EDFE, \d+\u00a0NM$/)
      .waitFor();
    await tap(page, "paste");
    await page.locator(".notes").getByText(NOTE).waitFor();
    const legs = page.locator(".legs");
    assert.match(await textOf(legs), / E EDFE .* EDFE Frankfurt-Egelsbach /);

    await tap(page, "change-route");
    await page.locator("#add-point").fill("e");
    await act(page, "put-point 0").getByText("EDKB").waitFor();
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);
