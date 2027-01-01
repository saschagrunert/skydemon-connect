/**
 * The evening's way: a file opened again after a change in SkyDemon, what
 * stays of the pilot's picks as files come and go, and what closing one
 * closes.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  act,
  awake,
  answers,
  changed,
  drop,
  exampleFile,
  goOn,
  goTo,
  headline,
  hold,
  load,
  open,
  row,
  settled,
  stopAfter,
  tap,
  textOf,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";
const NORTH = "EDKB-EDFE north.flightplan";
const RHINE = "EDKB-EDFE Rhine.flightplan";
const BACK = "EDFE-EDKB.flightplan";

const facts = (page) => page.locator(".facts");
const notice = (page) => page.locator(".told");
const pick = (page, name) => row(page, name).click();
/** Has the drawing ask another question, e.g. "Route". */
const ask = (page, question) =>
  page.locator(".fd-questions").getByText(question, { exact: true }).click();
/** The route as the pilot put it right: with somebody more, of 60 kg. */
const fuller = (name = THERE) => changed(name, load("Row 1 Left", 60));
/** The files that are open, by their names. */
const files = (page) =>
  page.evaluate(() =>
    JSON.parse(globalThis.planner.call("list", "{}").json).files.map(
      ({ name }) => name,
    ),
  );

async function fly(page, url, ...names) {
  await page.goto(url);
  await open(page, ...names);
  await facts(page).waitFor();
}

browserTest(
  "a route put right in SkyDemon takes the place of the one before",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, NORTH, BACK);
    await pick(page, "6,500 ft");
    const before = await answers(page);
    assert.match(before, /1,050 kg/);

    await open(page, await fuller());
    await notice(page)
      .getByText(THERE + " is the new one now.")
      .waitFor();
    assert.equal(await headline(page).innerText(), "EDKB-EDFE");
    // With all that was picked, and one route as before.
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
    assert.deepEqual(await files(page), [THERE, NORTH, BACK]);
    assert.equal(await notice(page).locator(".dot.amber").count(), 0);

    // Once more the same: nothing is new.
    await open(page, await fuller());
    await facts(page).waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);

    // A reload has it so, too, and Back goes on to the start page.
    await page.reload();
    await facts(page).waitFor();
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
  },
);

browserTest(
  "the flight before is flown until all files are read",
  PC,
  async ({ page, url }) => {
    // As one kept in a cloud, whose content takes a while.
    await page.addInitScript((slow) => {
      const { arrayBuffer } = Blob.prototype;
      const came = new Promise((resolve) => {
        globalThis.come = resolve;
      });
      Blob.prototype.arrayBuffer = async function () {
        if (this.name === slow) {
          await came;
        }
        return arrayBuffer.call(this);
      };
    }, CESSNA);
    await fly(page, url, THERE, BACK);
    await pick(page, "5,500 ft");
    await drop(page, await fuller(), CESSNA);
    await page.getByRole("status").getByText("Opening 2 files").waitFor();
    await pick(page, "6,500 ft");
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,050 kg/);
    // More files wait for their turn.
    await drop(page, NORTH, RHINE);
    await page.getByRole("status").getByText("Opening 2 files").waitFor();
    await page.evaluate(() => globalThis.come());
    await page.locator(".src").getByText("4 SkyDemon routes").waitFor();
    // What was picked meanwhile is picked for the new version.
    const all = [THERE, BACK, CESSNA, NORTH, RHINE];
    assert.deepEqual(await files(page), all);
    assert.equal(await notice(page).count(), 0);
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
    await page.reload();
    await facts(page).waitFor();
    assert.deepEqual(await files(page), all);
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
  },
);

browserTest(
  "a new version is flown, and kept, while the files after it are opened",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await pick(page, "6,500 ft");
    await stopAfter(page, 1);
    await drop(page, await fuller(), CESSNA);
    await page.locator(".nums").getByText("1,110").waitFor();
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
    await page.reload();
    await facts(page).waitFor();
    assert.deepEqual(await files(page), [THERE, BACK]);
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);

    // What is picked meanwhile is picked for it.
    await stopAfter(page, 1);
    await drop(page, THERE, CESSNA);
    await page.locator(".nums").getByText("1,050").waitFor();
    await tap(page, "undo");
    assert.match(await answers(page), /^Time 41 min as planned .* 1,050 kg/);
    await pick(page, "5,500 ft");
    const picked = await answers(page);
    assert.match(picked, /^Time 42 min \+1 min/);
    await goOn(page);
    await notice(page)
      .getByText(THERE + " is the new one now.")
      .waitFor();
    assert.deepEqual(await files(page), [THERE, BACK, CESSNA]);
    assert.equal(await answers(page), picked);
  },
);

browserTest(
  "many new versions are drawn and kept once, as one is",
  PC,
  async ({ page, url }) => {
    const names = [THERE, BACK, NORTH, RHINE];
    await fly(page, url, ...names);
    // As on a device that is fast enough for all of them in one go.
    await page.evaluate(() => {
      globalThis.performance.now = () => 0;
      const { prototype } = globalThis.Storage;
      const { setItem } = prototype;
      globalThis.kept = {};
      prototype.setItem = function (key, value) {
        globalThis.kept[key] = (globalThis.kept[key] ?? 0) + 1;
        setItem.call(this, key, value);
      };
    });
    const written = async (...given) => {
      await page.evaluate(() => (globalThis.kept = {}));
      await open(page, ...given);
      await notice(page).getByText("new one").waitFor();
      return page.evaluate(() => {
        const { kept } = globalThis;
        return ["state", "file.0"].map(
          (key) => kept["skydemonconnect.planner." + key],
        );
      });
    };
    const once = await written(await fuller());
    assert.ok(once.every((times) => times > 0));
    const light = (name) => changed(name, load("Row 1 Left", 40));
    const all = await Promise.all(names.map(light));
    assert.deepEqual(await written(...all), once);
  },
);

browserTest(
  "the route before is kept beside the new one, where the pilot wants both",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await tap(page, "flights");
    await open(page, await fuller());
    await tap(page, "Keep both");
    // They are compared, and the new one stays the plan.
    const route = row(page, "Route");
    await route.and(page.locator('[aria-checked="true"]')).waitFor();
    const older = row(page, "older");
    await older.waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.match(await answers(page), /^Time 41 min cost .* 1,110 kg/);
    await older.click();
    assert.match(await answers(page), /1,050 kg/);
    assert.deepEqual(await files(page), [THERE, "EDKB-EDFE older.flightplan"]);
  },
);

browserTest(
  "none of several files of one name opened at once is lost",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    // E.g. of a search: the open one is there again, as the last.
    const lighter = await changed(THERE, load("Row 1 Left", 40));
    await open(page, await fuller(), lighter, THERE);
    await notice(page)
      .getByText(THERE + " is the new one now.")
      .waitFor();
    assert.match(await answers(page), /as planned .* 1,050 kg/);
    await tap(page, "Keep the older ones too");
    await row(page, "older 3").waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.deepEqual(await files(page), [
      THERE,
      "EDKB-EDFE older 2.flightplan",
      "EDKB-EDFE older 3.flightplan",
    ]);
  },
);

browserTest(
  "a second route put right is shown among the routes, picked if it was",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, RHINE);
    await open(page, await fuller(RHINE));
    await row(page, "Rhine").waitFor();
    await pick(page, "Rhine");
    assert.match(await answers(page), /1,11\d kg/);
    await ask(page, "Altitude");

    await open(page, RHINE);
    await notice(page).getByText("is the new one now.").waitFor();
    assert.match(await answers(page), /1,05\d kg/);
    assert.match(await textOf(facts(page)), / 86 NM, VFR, route Rhine/);
    assert.deepEqual(await files(page), [THERE, RHINE]);
  },
);

browserTest(
  "steps moved together are moved once, whatever takes the place of a file",
  PC,
  async ({ page, url }) => {
    /** What is picked of the altitudes, and that the legs have these. */
    const flown = async (name, ...levels) => {
      await row(page, name)
        .and(page.locator('[aria-checked="true"]'))
        .waitFor();
      const shown = await page
        .locator(".legs td.alt:not(.as-before)")
        .allInnerTexts();
      // Each before the least one, which stands below it.
      assert.deepEqual(
        shown.flatMap((text) => text.match(/\d,\d{3}/) ?? []),
        levels,
      );
    };
    const asPlanned = ["1,500", "2,500", "3,500"];
    const higher = ["2,500", "3,500", "4,500"];
    await fly(page, url, THERE, RHINE);
    await ask(page, "Route");
    await pick(page, "Rhine");
    await ask(page, "Altitude");
    await flown("Steps", ...asPlanned);
    await pick(page, "1,000 ft higher");
    await flown("1,000 ft higher", ...higher);
    await page.reload();
    await flown("1,000 ft higher", ...higher);

    // Planned that high in SkyDemon now, they aren't moved once more.
    const raised = await changed(RHINE, (text) =>
      text.replace(
        /Level="(\d)500"/g,
        (_, thousands) => `Level="${Number(thousands) + 1}500"`,
      ),
    );
    await open(page, raised);
    await notice(page).getByText("is the new one now.").waitFor();
    await flown("Steps", ...higher);

    // Nor in another way as the first route, from whose altitude the pick
    // counts, has another one.
    await pick(page, "1,000 ft higher");
    await flown("1,000 ft higher", "3,500", "4,500", "5,500");
    const lower = await changed(THERE, (text) =>
      text.replace('Level="4500"', 'Level="3500"'),
    );
    await open(page, lower);
    await notice(page)
      .getByText(THERE + " is the new one now.")
      .waitFor();
    await ask(page, "Altitude");
    await flown("Steps", ...higher);
    assert.match(await textOf(facts(page)), /route Rhine/);
  },
);

browserTest(
  "an aircraft picked stays so as its file is opened with other values",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    const before = await answers(page);

    const text = /EmptyWeight="(\d+)/;
    const lighter = await changed(CESSNA, (xml) =>
      xml.replace(text, (_, kg) => `EmptyWeight="${kg - 20}`),
    );
    await open(page, lighter);
    await notice(page)
      .getByText(CESSNA + " is the new one now.")
      .waitFor();
    // Still on the flight, in the same aircraft, with its new figures.
    assert.match(page.url(), /#plan$/);
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    const after = await answers(page);
    assert.notEqual(after, before);

    await tap(page, "Take the older one back");
    await notice(page).waitFor({ state: "detached" });
    assert.equal(await answers(page), before);
    // The one kept on this device is that, too.
    await page.reload();
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    assert.equal(await answers(page), before);
  },
);

browserTest(
  "an aircraft that can't fly the flight any more says so as it leaves it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await ask(page, "Aircraft");
    await pick(page, "D-EYYY");
    const useless = await changed(CESSNA, (xml) =>
      xml.replaceAll(/<CruiseProfile [\s\S]*?<\/CruiseProfile>/g, ""),
    );
    await open(page, useless);
    await notice(page)
      .getByText("The flight can't be counted with D-EYYY any more.")
      .waitFor();
    await goTo(page, "plan");
    await page.locator(".craft").getByText("D-EXXX").waitFor();
  },
);

browserTest(
  "an aircraft alone leaves the link to the example, and is there again after it",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, DA40);
    await page.locator(".air-head").waitFor();
    await page.locator(".brand").click();
    await awake(page);
    await tap(page, "example");
    await facts(page).waitFor();
    await page.reload();
    await facts(page).waitFor();

    await goTo(page, "aircraft");
    await headline(page).getByText("Diamond DA40D").waitFor();
    await page.locator(".brand").click();
    await open(page, THERE);
    await facts(page).waitFor();
    assert.deepEqual(await files(page), [DA40, THERE]);

    // Its file is closed as it is forgotten.
    await goTo(page, "aircraft");
    await tap(page, "forget");
    await tap(page, "forget-yes");
    await act(page, "keep").waitFor();
    assert.deepEqual(await files(page), [THERE]);
  },
);

browserTest(
  "one route of several is closed by itself, the picks stay",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, NORTH, RHINE);
    await pick(page, "6,500 ft");
    await tap(page, "close-route");
    await page.locator(".src").getByText("2 SkyDemon routes").waitFor();
    assert.deepEqual(await files(page), [NORTH, RHINE]);
    assert.match(await answers(page), /^Time \d+ min \+\d+ min/);
    await tap(page, "close-route");
    await page.locator(".src").getByText("SkyDemon route").waitFor();
    assert.equal(await act(page, "close-route").count(), 0);

    // All routes of a flight together say how many go.
    await open(page, THERE, NORTH, BACK);
    await page.locator(".leg").nth(1).waitFor();
    await page.locator(".leg").first().click();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.getByRole("button", { name: "Close 3 routes" }).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    assert.deepEqual(await files(page), [BACK]);
  },
);

browserTest(
  "an altitude that one route is not moved to stays picked for the others",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, RHINE);
    await pick(page, "3,500 ft");
    const before = await answers(page);
    await ask(page, "Route");
    await pick(page, "Rhine");
    await settled(page);
    // This one stays at its own altitudes: the pick isn't lost with another
    // file, nor as the drawing is made anew.
    await open(page, CESSNA);
    await goTo(page, "plan");
    await facts(page).waitFor();
    await page.reload();
    await facts(page).waitFor();
    await pick(page, "EDKB-EDFE,");
    await settled(page);
    assert.equal(await answers(page), before);
    await ask(page, "Altitude");
    assert.equal(
      await row(page, "3,500 ft").getAttribute("aria-checked"),
      "true",
    );
  },
);

for (const [first, second, plan] of [
  // Rhine is planned, and as planned: it isn't moved to 3,500 ft.
  [RHINE, THERE, "Rhine, planned"],
  // The other is planned, and lower than that.
  [THERE, RHINE, "EDKB-EDFE, (?!planned)"],
]) {
  browserTest(
    `in another aircraft a row is planned where it is flown so, ${first} first`,
    PC,
    async ({ page, url }) => {
      const other = (name) =>
        changed(name, (text) =>
          text.replace(
            /<Aircraft [\s\S]*?<\/Aircraft>/,
            '<AircraftReference Name="Robin DR400" Registration="D-EZYX" />',
          ),
        );
      await page.goto(url);
      await open(page, DA40);
      await goTo(page, "plan");
      await open(page, await other(first), await other(second));
      const need = page.locator(".need");
      await need.getByRole("button", { name: "D-EXXX" }).click();
      await ask(page, "Route");
      await pick(page, "EDKB-EDFE,");
      await ask(page, "Altitude");
      await pick(page, "3,500 ft");
      await ask(page, "Route");
      await pick(page, "Rhine");
      await row(page, plan).waitFor();
      await settled(page);
      await page.reload();
      await facts(page).waitFor();
      await row(page, plan).waitFor();
    },
  );
}

browserTest(
  "Back goes on past a flight that is closed",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await tap(page, "close-flight");
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goBack();
    await headline(page).getByText("Your flights").waitFor();
    await page.goForward();
    await headline(page).getByText("EDKB-EDFE").waitFor();
  },
);

browserTest(
  "Back leads past a closed route also after a sheet and a reload",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, NORTH);
    // Its step has the flight that is open now below it.
    await tap(page, "rate");
    await page.locator("dialog[open]").getByText("Close").click();
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    await tap(page, "close-route");
    await settled(page);
    await page.reload();
    await facts(page).waitFor();
    await goTo(page, "aircraft");
    await page.goBack();
    await facts(page).waitFor();
    assert.deepEqual(await files(page), [NORTH]);
  },
);

browserTest(
  "Back and Forward count while a reload opens the files again",
  PC,
  async ({ page, url }) => {
    const says = (flight) => headline(page).getByText(flight).waitFor();
    const reload = async (go) => {
      await settled(page);
      const release = await hold(page, "planner.wasm");
      await page.reload();
      await go();
      release();
      await facts(page).waitFor();
      await settled(page);
      await page.unroute("**/planner.wasm");
    };
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await says("EDFE-EDKB");
    await reload(() => page.goBack());
    await says("EDKB-EDFE");
    await reload(() => page.goForward());
    await says("EDFE-EDKB");
    await page.goBack();
    await says("EDKB-EDFE");
    await page.goForward();
    await says("EDFE-EDKB");
    // Also two in a row, to the same flight again: none between is closed.
    await page.locator(".leg").nth(0).click();
    await says("EDKB-EDFE");
    await reload(async () => {
      await page.goBack();
      await page.goBack();
    });
    await says("EDKB-EDFE");
    assert.equal(await page.evaluate(() => history.state.step), 1);
    await page.goForward();
    await says("EDFE-EDKB");
    // Also past one that is closed.
    await tap(page, "close-flight");
    await says("EDKB-EDFE");
    await settled(page);
    const release = await hold(page, "planner.wasm");
    await page.reload();
    await page.goBack();
    release();
    await says("Your flights");
  },
);

browserTest(
  "two steps back at once from another site lead to that step's flight",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await settled(page);
    await page.goto(new URL("icons/icon-192.png", url).href);
    await page.evaluate(() => {
      globalThis.setTimeout(() => globalThis.history.go(-2));
    });
    await facts(page).waitFor();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goForward();
    await headline(page).getByText("EDFE-EDKB").waitFor();
  },
);

browserTest(
  "a page tapped while Back opens a flight again stays, one step on",
  PC,
  async ({ page, url }) => {
    const says = (text) => headline(page).getByText(text).waitFor();
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await says("EDFE-EDKB");
    await settled(page);
    const release = await hold(page, "planner.wasm");
    await page.reload();
    await page.goBack();
    await goTo(page, "aircraft");
    release();
    await page.locator(".air-head").waitFor();
    await settled(page);
    assert.match(page.url(), /#aircraft$/);
    await page.goBack();
    await says("EDKB-EDFE");
  },
);

browserTest(
  "Back while the planner can't be loaded keeps what the page says of it",
  { ...PC, wrong: /planner\.wasm|ERR_FAILED|Blocked by/ },
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await page.locator(".leg").nth(1).click();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await settled(page);
    let fail = () => {};
    const failed = new Promise((resolve) => {
      fail = resolve;
    });
    await page.route("**/planner.wasm", async (route) => {
      await failed;
      await route.abort();
    });
    await page.reload();
    await page.goBack();
    fail();
    await page.getByText("The planner couldn't be loaded.").waitFor();
    await settled(page);
    assert.equal(
      await page.getByText("The planner couldn't be loaded.").count(),
      1,
    );
  },
);

browserTest(
  "what is wrong with an import is said no more once a file is opened",
  { ...PC, answer: () => ({ status: 500, body: "" }), wrong: /500/ },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await page.locator("#simbrief-user").fill("pilot");
    await tap(page, "import-go");
    await page.locator(".ask .said").waitFor();
    await open(page, await exampleFile(THERE));
    await facts(page).waitFor();
    await page.locator(".brand").click();
    await page.locator(".now").waitFor();
    assert.equal(await page.locator(".ask").count(), 0);
  },
);

browserTest(
  "the second of two quick taps isn't for the button that came with the first",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    // The link stays in the page here, and opens no tab.
    await page.evaluate(() =>
      document.addEventListener("click", (event) => {
        if (event.target.closest("a")) {
          event.preventDefault();
        }
      }),
    );
    const { x, y, width, height } = await act(
      page,
      "to-simbrief",
    ).boundingBox();
    const at = [x + width / 2, y + height - 4];
    await page.touchscreen.tap(...at);
    await page.locator(".bar .opened").waitFor();
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(200);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    // Later it is.
    await tap(page, "import");
    await page.locator("dialog[open] #simbrief-user").waitFor();
  },
);
