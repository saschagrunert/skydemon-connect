/**
 * The aircraft page: which aircraft there are and what of them is kept,
 * and the ways across, to SimBrief value by value and to SkyDemon by a
 * file.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  answer,
  says,
  withDA40,
  withPlan,
  row,
  cell,
  compareWith,
} from "./crafts.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  aircraftStored,
  changed,
  exampleFile,
  fakeClipboard,
  goTo,
  kept,
  open,
  savedBy,
  settled,
  tap,
  textOf,
  forgetAll,
  unfold,
} from "./pilot.js";

browserTest(
  "an aircraft opened is kept, and forgotten once asked to",
  PHONE,
  async ({ page, url }) => {
    await withDA40(page, url);
    await page.locator(".from").getByText("Kept on this device").waitFor();
    await aircraftStored(page);

    // Another tab has it too, without any file open.
    const other = await page.context().newPage();
    await other.goto(url + "#aircraft");
    await says(other, "Diamond DA40D");
    await other.locator(".facts").getByText("D-EXXX").waitFor();
    // With nothing to compare it with, there is only the way to one more.
    await other.getByText("+ Aircraft").waitFor();
    await tap(other, "forget");
    await tap(other, "forget-no");
    await tap(other, "forget");
    // It says so only once it is gone: a reload would have it back.
    await other.evaluate(() => {
      const { prototype } = globalThis.IDBObjectStore;
      const { delete: remove } = prototype;
      prototype.delete = function (key) {
        globalThis.said = document.querySelector("#main h1").textContent;
        return remove.call(this, key);
      };
    });
    await tap(other, "forget-yes");
    await says(other, "No aircraft yet");
    assert.match(await other.evaluate(() => globalThis.said), /DA40D/);
    // It can be had back at once, and then is as it was.
    await other.locator(".told").getByText("Undo").click();
    await says(other, "Diamond DA40D");
    await aircraftStored(other);
    assert.equal(await other.locator(".told").count(), 0);
    await tap(other, "forget");
    await tap(other, "forget-yes");
    await says(other, "No aircraft yet");
    await other.reload();
    await says(other, "No aircraft yet");
  },
);

browserTest(
  "an aircraft opened again takes the place of the one kept, or gives it back",
  PC,
  async ({ page, url }) => {
    await withDA40(page, url);
    const file = await exampleFile(DA40);
    const text = file.buffer.toString("latin1");
    const heavier = text.replace(/EmptyWeight="824/, 'EmptyWeight="834');
    await open(page, { ...file, buffer: Buffer.from(heavier, "latin1") });
    await page.locator(".told").getByText("is the new one now").waitFor();
    await cell(page, "Empty").getByText("835").waitFor();
    await page.locator(".src").getByText("Kept on this device").waitFor();
    await aircraftStored(page, 'EmptyWeight="834');
    const other = await page.context().newPage();
    await other.goto(url + "#aircraft");
    await cell(other, "Empty").getByText("835").waitFor();

    // Where no file of it is open the kept one goes, and comes back.
    await open(other, file);
    await cell(other, "Empty").getByText("825").waitFor();
    await tap(other, "Take the older one back");
    await cell(other, "Empty").getByText("835").waitFor();
    assert.equal(await other.locator(".told").count(), 0);
    await aircraftStored(other, 'EmptyWeight="834');
    await other.reload();
    await cell(other, "Empty").getByText("835").waitFor();
  },
);

browserTest(
  "an aircraft forgotten in another tab is kept again once it is opened",
  PC,
  async ({ page, url }) => {
    const files = [
      [DA40, ".air-head"],
      ["EDKB-EDFE.flightplan", ".plan .facts"],
    ];
    await page.goto(url);
    for (const [file, opened] of files) {
      await open(page, file);
      await page.locator(opened).waitFor();
      await aircraftStored(page);
      const other = await page.context().newPage();
      await other.goto(url + "#aircraft");
      await says(other, "Diamond DA40D");
      await tap(other, "forget");
      await tap(other, "forget-yes");
      await says(other, "No aircraft yet");
      await other.reload();
      await says(other, "No aircraft yet");

      await open(page, file);
      await aircraftStored(page);
      await other.reload();
      await says(other, "Diamond DA40D");

      // But not in the place of a newer one of the other tab.
      const newer = await changed(DA40, (text) =>
        text.replace(/EmptyWeight="824/, 'EmptyWeight="834'),
      );
      await open(other, newer);
      await cell(other, "Empty").getByText("835").waitFor();
      await aircraftStored(other, 'EmptyWeight="834');
      await open(page, file);
      await page.waitForTimeout(500);
      await other.reload();
      await cell(other, "Empty").getByText("835").waitFor();
      await tap(other, "forget");
      await tap(other, "forget-yes");
      await other.close();
    }
  },
);

browserTest(
  "Back brings nothing again once everything is forgotten",
  PC,
  async ({ page, url }) => {
    await withDA40(page, url);
    // No new page comes: this one stays, as it does for Firefox's Back.
    await page.route(url, (route) => route.fulfill({ status: 204 }));
    await forgetAll(page);
    await act(page, "forget-yes").waitFor();
    await Promise.all([
      page.waitForResponse(url),
      page.evaluate(() =>
        document.querySelector("[data-do=forget-yes]").click(),
      ),
    ]);
    await page.unroute(url);
    await says(page, "Diamond DA40D");
    await page.evaluate(() => {
      const { PageTransitionEvent } = globalThis;
      globalThis.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await says(page, "No aircraft yet");
  },
);

browserTest(
  "SkyDemon's values stand beside SimBrief's",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await withPlan(page);
    await says(page, "5 values differ");
    const weight = row(page, "Maximum weight");
    assert.equal(
      (await weight.innerText()).replace(/\s+/g, " "),
      "Maximum weight SkyDemon: 1,150 kg SimBrief: 1,200 kg +50 kg more than SkyDemon allows",
    );
    await tap(page, "same");
    assert.match(
      await row(page, "Registration").innerText(),
      /D-EXXX[^]*DEXXX\s+without the dash/,
    );
  },
);

browserTest(
  "one of several aircraft is shown, by its registration",
  PC,
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await open(page, DA40, CESSNA);
    const registration = cell(page, "Registration");
    for (const each of ["D-EYYY", "D-EXXX"]) {
      await page.locator(".chip").getByText(each).click();
      await registration.getByText(each).waitFor();
    }
    // The choice is still there after a reload.
    await page.locator(".chip").getByText("D-EYYY").click();
    await page.reload();
    await registration.getByText("D-EYYY").waitFor();
  },
);

browserTest(
  "each value goes to SimBrief by one tap",
  PHONE,
  async ({ page, url }) => {
    await fakeClipboard(page);
    await withDA40(page, url);
    await tap(page, "to-simbrief");
    const copied = () => page.evaluate(() => globalThis.copied);
    const next = act(page, "copy-next");
    for (const step of ["1 of 7", "2 of 7", "3 of 7"]) {
      await next.getByText(step).waitFor();
      await next.click();
    }
    await next.getByText("4 of 7").waitFor();
    // As SimBrief's fields take them.
    assert.deepEqual(await copied(), ["DA40", "D-EXXX", "825"]);

    // A tablet may drop the tab while the pilot is in SimBrief.
    await page.reload();
    await tap(page, "to-simbrief");
    await next.getByText("4 of 7").waitFor();
    await tap(page, "copy-name");
    for (const step of ["4 of 7", "5 of 7", "6 of 7"]) {
      await next.getByText(step).waitFor();
      await next.click();
    }
    await page.getByText("All 7 copied").waitFor();
    assert.deepEqual(await copied(), ["DA40D", "1150", "124", "SDGY/S"]);

    await next.getByText("Start again").click();
    await next.getByText("1 of 7").waitFor();
    await page.evaluate(() => {
      globalThis.refuses = true;
    });
    await next.click();
    await page.getByText("Not copied").waitFor();
    await page.getByText("Type DA40.").waitFor();
    await next.getByText("1 of 7").waitFor();
  },
);

browserTest(
  "SimBrief's aircraft page opens in a tab of its own",
  PHONE,
  async ({ page, url }) => {
    await withDA40(page, url);
    await tap(page, "to-simbrief");
    const link = act(page, "airframes");
    assert.equal(
      new URL(await link.getAttribute("href")).host,
      "dispatch.simbrief.com",
    );
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
    // Not a real tap: with one the browser connects to SimBrief by itself,
    // before the test can answer in its place.
    await page.evaluate(() => {
      document.addEventListener("click", (event) => event.preventDefault());
    });
    await link.dispatchEvent("click");
    await link.getByText(/opened \d\d:\d\dZ/).waitFor();
  },
);

browserTest(
  "SimBrief's aircraft goes to SkyDemon as a starter",
  { ...PC, answer },
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await withPlan(page);
    await says(page, "Only from SimBrief");
    // SkyDemon takes no aircraft without a kind of fuel.
    await page
      .getByText("Set to AvGas 100LL: change it if yours takes another")
      .waitFor();
    assert.doesNotMatch(
      await page.locator(".no", { hasText: "Left empty" }).innerText(),
      /fuel/,
    );
    const { name, text } = await savedBy(page, () => tap(page, "starter-save"));
    assert.equal(name, "DA40 (SimBrief, sim only) (DEXXX).aircraft");
    assert.match(text, /<Aircraft [^>]*Name="DA40 \(SimBrief, sim only\)"/);
    await page.getByText(/^Saved \d\d:\d\dZ/).waitFor();
    await page
      .getByText("Put it into Documents, SkyDemon, Aircraft, and start")
      .waitFor();
    // It isn't one of the pilot's own.
    assert.equal(await act(page, "forget").count(), 0);

    // Opened here, it isn't what another starter is made for: neither beside
    // the plan it is of, nor alone.
    await open(page, { name, mimeType: "", buffer: Buffer.from(text) });
    await aircraftStored(page);
    const alone = await page.context().newPage();
    await alone.goto(url + "#aircraft");
    await says(alone, "DA40 (SimBrief, sim only)");
    for (const each of [page, alone]) {
      await each.locator(".only").getByText("Simulator only").waitFor();
      if (each === page) {
        await compareWith(each, "nothing");
      } else {
        assert.equal(await act(each, "beside").count(), 0);
      }
      await each.locator(".cells").getByText("not filled in").first().waitFor();
      assert.equal(await act(each, "starter-save").count(), 0);
    }
  },
);

browserTest(
  "a phone saves the starter, and says how it comes to its SkyDemon",
  { ...PHONE, answer },
  async ({ page, url }) => {
    // As Playwright's WebKit is Safari, and its Chromium none of Apple's.
    const isSafari = page.context().browser().browserType().name() === "webkit";
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await withPlan(page);
    await tap(page, "to-skydemon");
    const { name } = await savedBy(page, () => tap(page, "starter-save"));
    assert.equal(name, "DA40 (SimBrief, sim only) (DEXXX).aircraft");
    const done = page.locator("dialog[open] .done");
    await done.getByText(/^Saved \d\d:\d\dZ/).waitFor();
    const said = await textOf(done);
    const send = isSafari
      ? "In Downloads, tap it, then the share icon, and send it to your PC. There,"
      : "In Downloads, choose it and send it to your PC. There,";
    assert.ok(said.includes(send), said);
    assert.match(said, / Then choose Load from Cloud here\./);
    await page.setViewportSize({ width: 320, height: 640 });
    await settled(page);
    assert.deepEqual(await faults(page, { touch: true }), []);
    await act(page, "starter-save").getByText("Save again").waitFor();
  },
);

browserTest(
  "everything is forgotten at one place",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await withPlan(page);
    await forgetAll(page);
    await tap(page, "forget-no");
    await says(page, "5 values differ");
    await forgetAll(page);
    await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    await says(page, "Plan and compare");
    const { browser } = await kept(page);
    assert.deepEqual(browser, {});
    await goTo(page, "aircraft");
    await says(page, "No aircraft yet");
  },
);

browserTest(
  "in a low window the ways to an aircraft keep their width",
  PC,
  async ({ page, url }) => {
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    for (const [width, height] of [
      [844, 340],
      [1024, 480],
      [1100, 470],
    ]) {
      await page.setViewportSize({ width, height });
      await settled(page);
      const size = `${width}x${height}`;
      const all = await page.locator(".none-yet .do").boundingBox();
      const button = await page.locator(".do [data-do=import]").boundingBox();
      assert.equal(Math.round(button.width), Math.round(all.width), size);
      assert.deepEqual(await faults(page), [], size);
    }
  },
);

/** The link that forgets the aircraft, beside what says that it is kept. */
const forgets = (page) => page.locator('.air-head .src [data-do="forget"]');

browserTest(
  "the keys' ring around what forgets an aircraft is whole on a big screen",
  PC,
  async ({ page, url }) => {
    await withDA40(page, url);
    // From now on what has the focus shows it.
    await page.keyboard.press("Tab");
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      await forgets(page).focus();
      const cut = await forgets(page).evaluate((link) => {
        const { outlineStyle, outlineWidth, outlineOffset } =
          getComputedStyle(link);
        if (link !== document.activeElement || outlineStyle === "none") {
          return ["no ring"];
        }
        const reach = parseFloat(outlineWidth) + parseFloat(outlineOffset);
        const { top, bottom } = link.getBoundingClientRect();
        const cutting = [];
        // The line cuts what is too long for it: not what is around the link.
        for (let box = link.parentElement; box; box = box.parentElement) {
          const within = box.getBoundingClientRect();
          if (
            getComputedStyle(box).overflowY !== "visible" &&
            (top - reach < within.top - 0.5 ||
              bottom + reach > within.bottom + 0.5)
          ) {
            cutting.push(box.className);
          }
        }
        return cutting;
      });
      assert.deepEqual(cut, [], `${width} px`);
      assert.deepEqual(await faults(page), [], `${width} px`);
    }
  },
);

browserTest(
  "on a big screen that is touched a finger has all its room there",
  { ...PHONE, viewport: { width: 1180, height: 820 } },
  async ({ page, url }) => {
    await withDA40(page, url);
    await settled(page);
    const missed = await forgets(page).evaluate((link) => {
      const { left, right, top, bottom } = link.getBoundingClientRect();
      const x = (left + right) / 2;
      const isAt = (y) =>
        document.elementFromPoint(x, y)?.closest("[data-do]") === link;
      return bottom - top < 43.5
        ? [`${bottom - top} px`]
        : [top + 2, (top + bottom) / 2, bottom - 2].filter((y) => !isAt(y));
    });
    assert.deepEqual(missed, []);
    assert.deepEqual(await faults(page, { touch: true }), []);

    // That room is over the lower edge of the bar's links, which keep theirs.
    for (const width of [1024, 1366, 1180]) {
      await page.setViewportSize({ width, height: 820 });
      await settled(page);
      const covered = await page.evaluate(() =>
        [...document.querySelectorAll(".top a")].flatMap((link) => {
          const { left, right, top, bottom } = link.getBoundingClientRect();
          const below = [];
          for (let y = top + 1; y < bottom; y++) {
            const at = document.elementFromPoint((left + right) / 2, y);
            if (at?.closest("a") !== link) {
              below.push(
                `${link.textContent.trim()} ${Math.round(bottom - y)} px`,
              );
            }
          }
          return below;
        }),
      );
      assert.deepEqual(covered, [], `${width} px`);
    }
    const plan = page.locator(".top a.tab").filter({ hasText: "Plan" });
    const box = await plan.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 1.5);
    await page.waitForFunction(() => location.hash !== "#aircraft");
  },
);

browserTest(
  "what opens a sheet on the aircraft page has the angle that says so",
  PHONE,
  async ({ page, url }) => {
    await withDA40(page, url);
    await unfold(page, "stored");
    for (const name of ["forget", "import", "forget-all"]) {
      const link = page.locator(`.link[data-do="${name}"]`);
      const angle = await link
        .locator("span")
        .evaluate((words) => getComputedStyle(words, "::after").content);
      assert.notEqual(angle, "none", name);
      await link.click();
      await page.locator("dialog[open]").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("dialog[open]").waitFor({ state: "detached" });
    }
  },
);
