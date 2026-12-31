/**
 * The power a pilot picked last for an aircraft: the next SimBrief plan with it
 * has that, and the page says so and keeps it as all else that is the pilot's.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browsers.js";
import {
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  changed,
  goTo,
  headline,
  kept,
  open,
  row,
  settled,
  tap,
  textOf,
  forgetAll,
} from "./pilot.js";

const KEY = "skydemonconnect.planner.powers";
const OWN = { name: "Diamond DA40D", registration: "D-EXXX" };
const WHY = "75 %, 123 kt at 4,500 ft, as you picked last for Diamond DA40D";

/**
 * SimBrief's plan of the example as a file, each text of with as the next.
 * One of another number is another plan.
 */
async function planFile(number, ...withText) {
  let text = await readFile(new URL("../../" + PLAN, import.meta.url), "utf8");
  for (let i = 0; i < withText.length; i += 2) {
    text = text.replaceAll(withText[i], withText[i + 1]);
  }
  const buffer = Buffer.from(text.replaceAll("100001", number));
  return { name: `${number}.json`, mimeType: "application/json", buffer };
}

/** Which powers the browser keeps, by registration. */
const powersOf = async (page) =>
  JSON.parse((await kept(page)).browser[KEY] ?? "[]");

const note = (page) => page.locator(".plan").getByText(WHY);

/** Waits for the note, below what to check of this old plan. */
async function saysWhy(page) {
  await tap(page, "more-notes");
  await note(page).waitFor();
}

/** Picks the one of a question whose name begins so. */
async function pick(page, question, name) {
  await page.locator(`.fd-ask [data-question="${question}"]`).click();
  await row(page, name).click();
  await settled(page);
}

/** The power the flight shown has, and whether that is as planned. */
async function flown(page) {
  await page.locator('.fd-ask [data-question="power"]').click();
  const name = await page
    .locator(".hero [role=radio][aria-checked=true][data-id]")
    .getAttribute("data-id");
  const isPicked = await act(page, "undo").count();
  return `${name}, ${isPicked > 0 ? "picked" : "planned"}`;
}

/** Opens files in a new tab, which has only what the browser keeps. */
async function anew(page, url, ...files) {
  const tab = await page.context().newPage();
  await tab.goto(url);
  await open(tab, ...files);
  await tab.locator(".plan .facts").waitFor();
  await settled(tab);
  return tab;
}

for (const [device, settings] of [
  ["a PC", PC],
  ["a phone", PHONE],
]) {
  browserTest(
    `the power picked last is that of the next plan, on ${device}`,
    settings,
    async ({ page, url }) => {
      await page.goto(url);
      await open(page, DA40, await planFile("1"));
      await page.locator(".plan .facts").waitFor();
      assert.equal(await flown(page), "65 %, planned");
      await pick(page, "power", "75 %");
      assert.deepEqual(await powersOf(page), [{ ...OWN, power: "75 %" }]);
      // This one stays what it is compared with.
      assert.equal(await flown(page), "75 %, picked");

      const next = await anew(page, url, await planFile("2"));
      assert.equal(await flown(next), "75 %, planned");
      await saysWhy(next);
      await next.reload();
      await saysWhy(next);
      assert.equal(await flown(next), "75 %, planned");
      await goTo(next, "aircraft");
      const on = next.locator(".pw tr.on");
      assert.match(await textOf(on), /^75 % picked last /);
      // 123 kt, about SimBrief's 120, thus folded.
      await tap(next, "same");
      await next.locator(".cmp").getByText("at 75 %").waitFor();

      // Another of the type, and one whose profile has another name by now.
      const other = await anew(
        page,
        url,
        await changed(DA40, (text) => text.replaceAll("D-EXXX", "D-EXXA")),
        await planFile("3", "DEXXX", "DEXXA"),
      );
      assert.equal(await flown(other), "65 %, planned");
      assert.equal(await note(other).count(), 0);
      const renamed = await anew(
        page,
        url,
        await changed(DA40, (text) =>
          text.replace('Name="75 %"', 'Name="75 % (25/2500)"'),
        ),
        await planFile("4"),
      );
      assert.equal(await flown(renamed), "65 %, planned");

      // Taken back it was a look.
      await tap(page, "undo");
      assert.deepEqual(await powersOf(page), []);
    },
  );
}

browserTest(
  "SkyDemon's route keeps its power, the example keeps none",
  PC,
  async ({ page, url }) => {
    const route = "EDKB-EDFE.flightplan";
    await page.goto(url);
    await tap(page, "example");
    await page.locator(".plan .facts").waitFor();
    await pick(page, "power", "75 %");
    assert.deepEqual((await kept(page)).browser, {});

    const own = await anew(page, url, route);
    await pick(own, "power", "75 %");
    assert.deepEqual(await powersOf(own), [{ ...OWN, power: "75 %" }]);
    const again = await anew(page, url, "EDFE-EDKB.flightplan");
    assert.equal(await flown(again), "65 %, planned");

    await goTo(again, "aircraft");
    await again.getByText("rates and powers, the names").waitFor();
    await forgetAll(again);
    await again.getByText("the power you picked last for each").waitFor();
    await Promise.all([again.waitForEvent("load"), tap(again, "forget-yes")]);
    await headline(again).getByText("Plan and compare").waitFor();
    assert.deepEqual(await powersOf(again), []);
  },
);

browserTest(
  "where the browser keeps nothing the power counts until a reload",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      const { setItem } = globalThis.Storage.prototype;
      globalThis.Storage.prototype.setItem = function (...args) {
        if (this === globalThis.localStorage) {
          throw new DOMException("no", "QuotaExceededError");
        }
        return setItem.apply(this, args);
      };
    });
    await page.goto(url);
    await open(page, DA40, await planFile("1"));
    await page.locator(".plan .facts").waitFor();
    await pick(page, "power", "75 %");
    assert.deepEqual((await kept(page)).browser, {});
    await goTo(page, "aircraft");
    assert.match(await textOf(page.locator(".pw tr.on")), /^75 % picked last /);
    await page.getByText(/rates and powers .*only until you close/).waitFor();
    await page.reload();
    await page.locator(".pw tr.on").getByText("like SimBrief's").waitFor();
  },
);

browserTest(
  "an airspeed about SimBrief's isn't counted as different",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, DA40, await planFile("1", '"120"', '"117"'));
    await page.locator(".plan .facts").waitFor();
    await goTo(page, "aircraft");
    await tap(page, "same");
    const cruise = page
      .locator(".cmp .same .r")
      .filter({ hasText: "Cruise at 4,500 ft" });
    assert.match(await textOf(cruise), /SimBrief: 117 kt true \+2 kt$/);
    assert.equal(await cruise.locator(".dot, .badge").count(), 0);
    assert.match(
      await textOf(act(page, "same")),
      /^\d are the same, 1 about the same$/,
    );
  },
);
