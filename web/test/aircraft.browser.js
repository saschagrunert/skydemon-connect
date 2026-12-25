/**
 * The aircraft page: which aircraft there are and what of them is kept,
 * and the ways across, to SimBrief value by value and to SkyDemon by a
 * file.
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
  exampleFile,
  goTo,
  headline,
  importAs,
  kept,
  open,
  savedBy,
  settled,
  tap,
} from "./pilot.js";

const answer = () => answerOf(PLAN);

const says = (page, text) => headline(page).getByText(text).waitFor();

/** The aircraft page with the example's DA40 opened. */
async function withDA40(page, url) {
  await page.goto(url + "#aircraft");
  await says(page, "No aircraft yet");
  await open(page, DA40);
  await says(page, "Diamond DA40D");
}

/** The aircraft page with SimBrief's plan, imported there. */
async function withPlan(page) {
  await tap(page, "import");
  await importAs(page, "pilot");
  await page.locator(".cmp").getByText("its plan EDKB-EDFE").waitFor();
}

/** Texts of a row of the comparison, by its name. */
const row = (page, name) =>
  page
    .locator(".cmp .r")
    .filter({ has: page.locator(".k").getByText(name, { exact: true }) });

browserTest(
  "an aircraft opened is kept, and forgotten once asked to",
  PHONE,
  async ({ page, url }) => {
    await withDA40(page, url);
    await page.locator(".from").getByText("Kept on this device").waitFor();

    // Another tab has it too, without any file open.
    const other = await page.context().newPage();
    await other.goto(url + "#aircraft");
    await says(other, "Diamond DA40D");
    await other.locator(".craft").getByText("D-EXXX").waitFor();
    await other.getByText("No SimBrief plan to compare with yet").waitFor();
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
    await row(page, "Empty weight").getByText("835").waitFor();
    await page.locator(".src").getByText("Kept on this device").waitFor();
    const other = await page.context().newPage();
    await other.goto(url + "#aircraft");
    await row(other, "Empty weight").getByText("835").waitFor();

    // Where no file of it is open the kept one goes, and comes back.
    await open(other, file);
    await row(other, "Empty weight").getByText("825").waitFor();
    await tap(other, "Take the older one back");
    await row(other, "Empty weight").getByText("835").waitFor();
    assert.equal(await other.locator(".told").count(), 0);
    await other.reload();
    await row(other, "Empty weight").getByText("835").waitFor();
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
    const registration = row(page, "Registration");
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

/** Stands in for the clipboard, which not every browser gives a test. */
const fakeClipboard = (page) =>
  page.addInitScript(() => {
    globalThis.copied = [];
    globalThis.refuses = false;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          if (globalThis.refuses) {
            throw new DOMException("no", "NotAllowedError");
          }
          globalThis.copied.push(text);
        },
      },
    });
    document.execCommand = () => false;
  });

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
    const alone = await page.context().newPage();
    await alone.goto(url + "#aircraft");
    await says(alone, "DA40 (SimBrief, sim only)");
    for (const each of [page, alone]) {
      await each.locator(".only").getByText("Simulator only").waitFor();
      await each.locator("h3").getByText("Still empty in SkyDemon").waitFor();
      assert.equal(await each.getByText("they stay in SkyDemon").count(), 0);
      assert.equal(await act(each, "starter-save").count(), 0);
    }
  },
);

browserTest(
  "a phone sends the starter to the PC, from where it comes to its SkyDemon",
  { ...PHONE, answer },
  async ({ page, url }) => {
    await page.addInitScript(() => {
      globalThis.shared = [];
      navigator.canShare = () => true;
      navigator.share = async ({ files: [file] }) => {
        const { fails } = globalThis;
        if (fails) {
          throw new DOMException("no", fails);
        }
        globalThis.shared.push(file.name);
      };
    });
    const failAs = (name) =>
      page.evaluate((fails) => {
        globalThis.fails = fails;
      }, name);
    const sheet = page.locator("dialog[open]");
    const done = sheet.locator(".done");
    await page.goto(url + "#aircraft");
    await says(page, "No aircraft yet");
    await withPlan(page);
    await tap(page, "to-skydemon");
    const send = act(page, "starter-share");
    await send.getByText("Send it to your PC").waitFor();
    assert.equal(await sheet.getByText("Open in SkyDemon").count(), 0);

    // Closed by the pilot, or tapped again while it is open.
    for (const nothing of ["AbortError", "InvalidStateError"]) {
      await failAs(nothing);
      await send.click();
      assert.equal(await done.count(), 0);
    }
    await failAs("");
    await send.click();
    await done.getByText(/^Sent \d\d:\d\dZ/).waitFor();
    await done
      .getByText(/Then choose Save to Cloud there, and Load from Cloud here\./)
      .waitFor();
    assert.deepEqual(await page.evaluate(() => globalThis.shared), [
      "DA40 (SimBrief, sim only) (DEXXX).aircraft",
    ]);
    // Refused by the browser it is saved.
    await failAs("NotAllowedError");
    await savedBy(page, () => send.click());
    await done.getByText(/^Saved \d\d:\d\dZ/).waitFor();
    await send.waitFor();
  },
);

browserTest(
  "everything is forgotten at one place",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await withPlan(page);
    await tap(page, "forget-all");
    await tap(page, "forget-no");
    await says(page, "5 values differ");
    await tap(page, "forget-all");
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

browserTest(
  "the page fits every width",
  { ...PC, answer },
  async ({ page, url }) => {
    await withDA40(page, url);
    await withPlan(page);
    // The narrowest are a phone's with text of twice the size: the page's
    // widths are all in em.
    for (const width of [160, 195, 320, 390, 768, 1024, 1180, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      assert.deepEqual(await faults(page), [], `${width} px wide`);
      for (const sheet of width < 1024 ? ["to-simbrief", "to-skydemon"] : []) {
        await tap(page, sheet);
        assert.deepEqual(await faults(page), [], `${sheet} at ${width} px`);
        await tap(page, "close");
      }
    }
  },
);
