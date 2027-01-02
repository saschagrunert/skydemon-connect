/**
 * The pilot's last flights on the start page: kept after the tab was closed,
 * opened with one tap, taken the place of by a file saved anew, forgotten,
 * and what a browser that says no, is full or has something else makes of
 * them. Their words are in lastwords.test.js.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { TODAY, dateIs } from "./date.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  PLAN,
  act,
  aircraftStored,
  answerOf,
  answers,
  awake,
  changed,
  drop,
  exampleFile,
  goTo,
  headline,
  hold,
  importAs,
  lastFlights,
  load,
  open,
  row,
  settled,
  tap,
  textOf,
  refuseFlights,
  forgetAll,
  unfold,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";
const NORTH = "EDKB-EDFE north.flightplan";
const RHINE = "EDKB-EDFE Rhine.flightplan";
const BACK = "EDFE-EDKB.flightplan";
const DAY = 24 * 60 * 60_000;
const DATABASE = "skydemonconnect.planner.flights";

const facts = (page) => page.locator(".facts");
const notice = (page) => page.locator(".told");
const pick = (page, name) => row(page, name).click();
/** The rows of the start page, each in one line. */
const rows = async (page) =>
  Promise.all((await lastFlights(page).all()).map(textOf));
/** One's buttons, by what it is called. */
const flight = (page, title) =>
  lastFlights(page)
    .locator("button.flight")
    .filter({ has: page.getByText(title, { exact: true }) });
const forget = (page, title) =>
  page.getByRole("button", { name: `Forget ${title}`, exact: true });

/** The kept flights as they are stored, but for what their files hold. */
const stored = (page) =>
  page.evaluate(
    (name) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onerror = reject;
        opening.onsuccess = () => {
          const { result: database } = opening;
          if (!database.objectStoreNames.contains("flights")) {
            database.close();
            resolve([]);
            return;
          }
          const all = database
            .transaction("flights")
            .objectStore("flights")
            .getAll();
          all.onsuccess = () => {
            database.close();
            resolve(
              all.result.map(({ files, flights }) => ({
                files: files.map(({ name }) => name),
                titles: flights.map(({ title }) => title),
              })),
            );
          };
        };
      }),
    DATABASE,
  );

/**
 * Waits until the page has written all it was to: a change waits for the one
 * before, which a look at what is stored may well come between.
 */
const written = (page) =>
  page.evaluate(async () => {
    const { src } = document.querySelector('script[src$="/app.js"]');
    const { allWritten } = await import(new URL("page/lastkept.js", src).href);
    await allWritten();
  });

/** Waits until so many are stored, and nothing else is on its way. */
async function keeps(page, count) {
  for (let i = 0; i < 100; i++) {
    await written(page);
    if ((await stored(page)).length === count) {
      return;
    }
    await page.waitForTimeout(100);
  }
  assert.fail(`${(await stored(page)).length} are kept, not ${count}`);
}

/** Comes back once the tab was closed. */
async function comeBack(page, url) {
  await close(page);
  await page.goto(url);
}

/** Has the page be gone, with its tab, once all is written. */
async function close(page) {
  await written(page);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("about:blank");
}

async function fly(page, url, ...names) {
  await page.goto(url);
  await open(page, ...names);
  await facts(page).waitFor();
}

/** The example's route further east, so that it is another flight. */
async function elsewhere(i) {
  const file = await changed(THERE, (text) =>
    text.replaceAll(" E00", ` E0${i}`),
  );
  return { ...file, name: `Route ${i}.flightplan` };
}

browserTest(
  "a flight is there after the tab was closed, as the pilot left it",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    // Folded for everyone, from the first visit on.
    const fine = page.locator(".who-sees");
    assert.equal(await textOf(fine), "Files stay on this device What is sent");
    const file = { ...(await exampleFile(THERE)), saved: TODAY - 6 * DAY };
    await drop(page, file, CESSNA);
    await facts(page).waitFor();
    await pick(page, "6,500 ft");
    await page.locator(".fd-questions").getByText("Aircraft").click();
    await pick(page, "D-EYYY");
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    const before = await answers(page);
    await keeps(page, 1);

    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    assert.deepEqual(await rows(page), [
      "EDKB-EDFE D-EYYY, 74 NM, saved Wed 25 Nov Forget",
    ]);
    // Neither what the page does nor the example, but who sees the files.
    assert.equal(await headline(page).textContent(), "Your flights");
    assert.equal(await page.locator(".start .lead").count(), 0);
    assert.equal(await act(page, "example").count(), 0);
    assert.equal(
      await textOf(page.locator(".fine-print")),
      "Files stay on this device What is sent",
    );
    await fine.locator("summary").getByText("What is sent").click();
    await fine.getByText("until you forget them").waitFor();
    await fine.locator("summary").getByText("What is sent").click();
    assert.ok(await act(page, "open").isVisible());
    assert.ok(await act(page, "import").isVisible());

    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    assert.equal(await answers(page), before);
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    assert.equal(await page.getByRole("status").count(), 0);
    // It says there, too, that it is an older one.
    const from = page.locator(".from");
    assert.equal(await textOf(from), "SkyDemon route, saved Wed 25 Nov");
    // A reload stays there, and what it says of its day stays, too.
    await page.reload();
    await facts(page).waitFor();
    assert.equal(await answers(page), before);
    assert.equal(await textOf(from), "SkyDemon route, saved Wed 25 Nov");
    await page.goBack();
    await flight(page, "EDKB-EDFE").waitFor();
    assert.match((await rows(page)).join(), /saved Wed 25 Nov/);
  },
);

browserTest(
  "at no size a flight, or a name of any length, is cut or too small to tap",
  { ...PHONE, viewport: { width: 320, height: 640 } },
  async ({ page, url }) => {
    const long = `${"Rundflug über den Rhein und die Loreley ".repeat(3)}.flightplan`;
    const other = { ...(await elsewhere(3)), name: long };
    await fly(page, url, THERE, NORTH, BACK, other);
    await keeps(page, 2);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE-EDKB").waitFor();
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      for (const [width, height] of [
        [320, 640],
        [390, 844],
        [820, 1180],
        [844, 340],
        [1024, 768],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height });
        await settled(page);
        assert.deepEqual(await faults(page, { touch: true }), [], `${width}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await forget(page, "EDKB-EDFE-EDKB").click();
    await page.getByText("Forgotten on this device").waitFor();
    assert.deepEqual(await faults(page, { touch: true }), []);
  },
);

browserTest(
  "a route saved anew takes the place of the one kept, with what was picked",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await pick(page, "6,500 ft");
    await keeps(page, 1);

    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    const fuller = await changed(THERE, load("Row 1 Left", 60));
    await open(page, fuller);
    await notice(page)
      .getByText(THERE + " is the new one now.")
      .waitFor();
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);
    await page.locator(".brand").click();
    assert.equal(await lastFlights(page).count(), 1);
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    assert.match(await answers(page), /^Time 42 min \+1 min .* 1,110 kg/);

    // The same file once more is nothing new, but the pilot has both by a
    // tap where it is another.
    await comeBack(page, url);
    await open(page, fuller);
    await facts(page).waitFor();
    assert.equal(await notice(page).count(), 0);
    await comeBack(page, url);
    await open(page, THERE);
    await tap(page, "Keep both");
    await row(page, "older").waitFor();
    await page.locator(".brand").click();
    assert.match((await rows(page)).join(), /^EDKB-EDFE D-EXXX, 2 routes/);
  },
);

browserTest(
  "one whose place another took before a reload stays gone",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, BACK);
    await keeps(page, 1);
    // As if the page were gone before the browser has written it.
    await page.evaluate(() => {
      const { open } = globalThis.IDBFactory.prototype;
      globalThis.IDBFactory.prototype.open = function (name, ...rest) {
        return name.endsWith(".flights") ? {} : open.call(this, name, ...rest);
      };
    });
    await open(page, await changed(THERE, load("Row 1 Left", 60)));
    await page.locator(".nums").getByText("1,110").waitFor();
    await page.reload();
    await page.locator(".nums").getByText("1,110").waitFor();
    await page.waitForTimeout(500);
    await page.locator(".brand").click();
    assert.equal(await lastFlights(page).count(), 1);
    assert.equal((await stored(page)).length, 1);
    // But not once it is opened again.
    await open(page, THERE);
    await tap(page, "Keep both");
    await row(page, "older").waitFor();
    await tap(page, "close-route");
    await keeps(page, 2);
  },
);

browserTest(
  "another flight in a file of the same name is one of its own",
  PC,
  async ({ page, url }) => {
    const name = "Route.flightplan";
    await fly(page, url, { ...(await exampleFile(THERE)), name });
    await keeps(page, 1);
    await comeBack(page, url);
    await open(page, { ...(await elsewhere(5)), name });
    await facts(page).waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.equal(await page.locator(".leg").count(), 0);
    await keeps(page, 2);
  },
);

browserTest(
  "one opened takes the place of the one before, and Back leads there",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await pick(page, "6,500 ft");
    const there = await answers(page);
    await keeps(page, 1);
    await comeBack(page, url);
    await open(page, await elsewhere(5));
    await facts(page).waitFor();
    const title = await headline(page).textContent();
    await keeps(page, 2);

    await page.locator(".brand").click();
    await flight(page, "EDKB-EDFE").click();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await answers(page), there);
    // Alone, not as a second one beside the other.
    assert.equal(await page.locator(".leg").count(), 0);
    await page.locator(".brand").click();
    assert.match((await rows(page))[0], /^EDKB-EDFE /);
    assert.equal(await lastFlights(page).count(), 2);

    // By way of the start page to the first, and to the second again.
    await page.goBack();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goBack();
    await headline(page).getByText("Your flights").waitFor();
    await page.goBack();
    await headline(page).getByText(title).waitFor();
    assert.equal(await page.locator(".leg").count(), 0);
    assert.match(page.url(), /#plan$/);
    await page.goForward();
    await headline(page).getByText("Your flights").waitFor();
    await page.goForward();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await answers(page), there);
  },
);

browserTest(
  "one is opened again by a step to it from another site, or in a hurry",
  PC,
  async ({ page, url }) => {
    const says = (title) => headline(page).getByText(title).waitFor();
    const go = (steps) =>
      page.evaluate((steps) => {
        globalThis.setTimeout(() => globalThis.history.go(steps));
      }, steps);
    await fly(page, url, THERE);
    await keeps(page, 1);
    await comeBack(page, url);
    await open(page, await elsewhere(5));
    await facts(page).waitFor();
    const title = await headline(page).textContent();
    await keeps(page, 2);
    await page.locator(".brand").click();
    await flight(page, "EDKB-EDFE").click();
    await says("EDKB-EDFE");
    await settled(page);

    await page.goto(new URL("icons/icon-192.png", url).href);
    await go(-3);
    await says(title);
    await go(2);
    await says("EDKB-EDFE");
    await settled(page);

    // There and back before it is open: the one it closes is opened again.
    // Without the airfields' names opening takes a moment longer.
    const nameless = await hold(page, "airports.txt");
    const release = await hold(page, "planner.wasm");
    await page.reload();
    await go(-2);
    await page.waitForFunction(() => history.state.step === 1);
    release();
    await page.getByText(`Opening ${title}`).waitFor();
    await go(2);
    await page.waitForFunction(() => history.state.step === 3);
    await settled(page);
    await says("EDKB-EDFE");
    nameless();
    await settled(page);
    await page.getByText("Opening").waitFor({ state: "detached" });
    await says("EDKB-EDFE");
    await page.goBack();
    await says("Your flights");
    await page.unroute("**/planner.wasm");

    // One tapped while a step back opens the other, which closes it.
    const again = await hold(page, "planner.wasm");
    await page.reload();
    await go(-1);
    await page.waitForFunction(() => history.state.step === 1);
    await flight(page, "EDKB-EDFE").click();
    again();
    await facts(page).waitFor();
    await page.getByText("Opening").waitFor({ state: "detached" });
    await settled(page);
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    await page.goBack();
    await says(title);
  },
);

browserTest(
  "one is forgotten alone, and is back by a tap as long as the page is there",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE, await elsewhere(5));
    await keeps(page, 2);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    const before = await rows(page);
    await forget(page, "EDKB-EDFE").focus();
    await page.keyboard.press("Enter");
    await page.getByText("Forgotten on this device").waitFor();
    await keeps(page, 1);
    // The keys go on in its place, and nothing has moved.
    assert.equal(
      await page.evaluate(() => document.activeElement.ariaLabel),
      "Undo EDKB-EDFE",
    );
    assert.equal(await lastFlights(page).count(), 2);
    // The second of two quick taps is for nothing.
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "Undo EDKB-EDFE" }).click();
    await flight(page, "EDKB-EDFE").waitFor();
    assert.deepEqual(await rows(page), before);
    await keeps(page, 2);

    // One that is open is closed by it.
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await tap(page, "flights");
    await forget(page, "EDKB-EDFE").click();
    await page.getByText("Forgotten on this device").waitFor();
    assert.equal(await act(page, "back").count(), 0);
    await keeps(page, 1);
    await page.reload();
    await flight(page, "Route 5").waitFor();
    assert.equal(await lastFlights(page).count(), 1);
    // Without any the page is as for the first time.
    await forget(page, "Route 5").click();
    await goTo(page, "aircraft");
    await headline(page).getByText("Diamond DA40D").waitFor();
    await goTo(page, "");
    await act(page, "example").waitFor();
    await headline(page).getByText("Plan and compare").waitFor();
    assert.deepEqual(await stored(page), []);
  },
);

browserTest(
  "the last five stay, those opened together as one",
  PC,
  async ({ page, url }) => {
    const all = await Promise.all([1, 2, 3, 4, 5, 6].map(elsewhere));
    await page.goto(url);
    await awake(page);
    for (const file of all) {
      await comeBack(page, url);
      await open(page, file);
      await facts(page).waitFor();
    }
    await keeps(page, 5);
    await comeBack(page, url);
    await flight(page, "Route 6").waitFor();
    assert.deepEqual(
      (await rows(page)).map((text) => text.slice(0, 7)),
      [6, 5, 4, 3, 2].map((i) => `Route ${i}`),
    );

    // There and back by two files is one trip, also when one is closed.
    await open(page, THERE, BACK);
    await facts(page).waitFor();
    await page.locator(".brand").click();
    assert.match((await rows(page))[0], /^EDKB-EDFE-EDKB D-EXXX, 2 routes/);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE-EDKB").click();
    await page.locator(".leg").nth(1).waitFor();
    await page.locator("p.both").waitFor();
    await tap(page, "close-flight");
    await page.locator(".leg").first().waitFor({ state: "detached" });
    await page.locator(".brand").click();
    await flight(page, "EDFE-EDKB").waitFor();
    await flight(page, "EDKB-EDFE").waitFor();
    assert.equal(await flight(page, "EDKB-EDFE-EDKB").count(), 0);
  },
);

browserTest(
  "a SimBrief plan is one of them",
  { ...PC, answer: () => answerOf(PLAN) },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await facts(page).waitFor();
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    assert.match(
      (await rows(page)).join(),
      /^EDKB-EDFE SimBrief plan, DEXXX, 74 NM, made Sat 20 Jun/,
    );
    await flight(page, "EDKB-EDFE").click();
    await page.locator(".src").getByText("SimBrief plan").waitFor();
  },
);

browserTest(
  "an aircraft picked is the newest version of it that is kept",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await page.locator(".fd-questions").getByText("Aircraft").click();
    await pick(page, "D-EYYY");
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    const before = await answers(page);
    await keeps(page, 1);
    await comeBack(page, url);
    await open(
      page,
      await changed(CESSNA, (xml) =>
        xml.replace('EmptyWeight="779', 'EmptyWeight="759'),
      ),
    );
    await page.locator(".air-head").waitFor();
    await aircraftStored(page, 'EmptyWeight="759');
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    assert.notEqual(await answers(page), before);
  },
);

browserTest(
  "nothing that can be tapped moves as the flights come",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE, await elsewhere(5));
    await keeps(page, 2);
    for (const width of [390, 820, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await close(page);
      const release = await hold(page, "app.js");
      await page.goto(url, { waitUntil: "commit" });
      await page.locator(".stuck").waitFor({ state: "hidden" });
      const place = () => page.locator(".do .file").boundingBox();
      // Safari isn't settled before the scripts are there.
      await page.waitForTimeout(500);
      assert.equal(await page.locator(".start .lead").isVisible(), false);
      const before = await place();
      release();
      await flight(page, "EDKB-EDFE").waitFor();
      await settled(page);
      const after = await place();
      assert.ok(Math.abs(after.y - before.y) < 24, `${before.y}, ${after.y}`);
      assert.ok(Math.abs(after.x - before.x) < 1);
      await page.unroute("**/app.js");
    }
  },
);

browserTest(
  "nothing moves as first.js comes after the page is there",
  PHONE,
  async ({ page, url }) => {
    // Without Trusted Types in the page's policy, which let no script but
    // the page's own add one, as the test does below.
    await page.route(
      (to) => to.href.split(/[?#]/)[0] === url,
      async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replace(
          /; require-trusted-types-for[^"]*/,
          "",
        );
        assert.doesNotMatch(body, /trusted-types/);
        await route.fulfill({ response, body });
      },
    );
    await fly(page, url, THERE);
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    const place = () => page.locator(".do .file").boundingBox();
    const before = await place();
    // Once more, now: held back, it holds up app.js at times in WebKit.
    const first = page.locator('script[src$="/first.js"]');
    await page.addScriptTag({ url: await first.getAttribute("src") });
    await settled(page);
    const after = await place();
    assert.ok(Math.abs(after.y - before.y) < 24, `${before.y}, ${after.y}`);
  },
);

browserTest(
  "nothing moves as the tab's files are opened again after a reload",
  PHONE,
  async ({ page, url }) => {
    for (const i of [1, 2, 3]) {
      await fly(page, url, await elsewhere(i));
      await keeps(page, i);
      await close(page);
    }
    await page.goto(url);
    await flight(page, "Route 2").click();
    await facts(page).waitFor();
    await tap(page, "flights");
    await flight(page, "Route 2").waitFor();
    // All places the way in had, from when on app.js has the page: a frame
    // may be drawn before first.js knows of the flights.
    await page.addInitScript(() => {
      globalThis.places = new Set();
      const look = () => {
        const way = document.querySelector(".do .file");
        if (way && !document.querySelector(".stuck")) {
          globalThis.places.add(Math.round(way.getBoundingClientRect().y));
        }
        requestAnimationFrame(look);
      };
      look();
    });
    const release = await hold(page, "planner.wasm");
    await page.reload();
    await flight(page, "Route 2").waitFor();
    await page.waitForTimeout(500);
    release();
    await act(page, "back").waitFor();
    await page.waitForTimeout(300);
    const places = await page.evaluate(() => [...globalThis.places]);
    const isSame = Math.max(...places) - Math.min(...places) < 3;
    assert.ok(isSame, places.join());
  },
);

browserTest(
  "one tapped before the Go part is there is opened with it",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await close(page);
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await flight(page, "EDKB-EDFE").waitFor();
    const below = async () =>
      (await page.locator(".do .file").boundingBox())?.y ?? 0;
    const before = await below();
    await flight(page, "EDKB-EDFE").click();
    // In its row, where the pilot looks, and as high as what stood there.
    await lastFlights(page).getByText("Opening EDKB-EDFE").waitFor();
    assert.ok(Math.abs((await below()) - before) < 1);
    release();
    await facts(page).waitFor();
    assert.equal(await page.getByRole("status").count(), 0);
  },
);

browserTest(
  "a press isn't lost as the tab's files are open again meanwhile",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await page.locator(".brand").click();
    const release = await hold(page, "planner.wasm");
    await page.reload();
    await flight(page, "EDKB-EDFE").hover();
    await page.mouse.down();
    release();
    // As long as a slow finger, and the files are open.
    await page.waitForFunction(() => {
      const list = globalThis.planner?.call("list", "{}").json;
      return list && JSON.parse(list).files.length > 0;
    });
    await page.waitForTimeout(300);
    await page.mouse.up();
    await facts(page).waitFor();
  },
);

browserTest(
  "one forgotten is kept again once its file is opened",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await comeBack(page, url);
    await forget(page, "EDKB-EDFE").click();
    await keeps(page, 0);
    await open(page, THERE);
    await facts(page).waitFor();
    await keeps(page, 1);

    // It counts as used now, not as it was then.
    await open(page, await elsewhere(4));
    await headline(page).getByText("Route 4").waitFor();
    await page.locator(".brand").click();
    await forget(page, "EDKB-EDFE").click();
    await keeps(page, 1);
    await open(page, THERE);
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.locator(".brand").click();
    assert.match((await rows(page))[0], /^EDKB-EDFE /);
    await forget(page, "Route 4").click();
    await keeps(page, 1);
    await flight(page, "EDKB-EDFE").click();

    // Also as the version before of one forgotten since.
    await open(page, await changed(THERE, load("Row 1 Left", 60)));
    await notice(page).getByText("is the new one now").waitFor();
    await page.locator(".brand").click();
    await forget(page, "EDKB-EDFE").click();
    await keeps(page, 0);
    await open(page, THERE);
    await facts(page).waitFor();
    await keeps(page, 1);
    await page.locator(".brand").click();
    await flight(page, "EDKB-EDFE").click();
    await open(page, await elsewhere(5));
    await headline(page).getByText("Route 5").waitFor();
    await tap(page, "close-flight");
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.locator(".brand").click();
    await page.waitForTimeout(500);
    await keeps(page, 2);
  },
);

browserTest(
  "each keeps its day as another is closed after a reload",
  PC,
  async ({ page, url }) => {
    const saved = TODAY - 6 * DAY;
    await page.goto(url);
    await awake(page);
    const both = await Promise.all([THERE, NORTH].map(exampleFile));
    await drop(page, ...both.map((file) => ({ ...file, saved })));
    await facts(page).waitFor();
    await keeps(page, 1);
    await page.reload();
    await facts(page).waitFor();
    await tap(page, "close-route");
    await keeps(page, 2);
    await page.locator(".brand").click();
    const all = await rows(page);
    assert.equal(all.length, 2);
    all.forEach((text) => assert.match(text, /saved Wed 25 Nov/));
  },
);

browserTest(
  "one opened beside another takes nothing the pilot picked there",
  PC,
  async ({ page, url }) => {
    await fly(page, url, NORTH);
    await pick(page, "1,000 ft higher");
    await keeps(page, 1);
    await comeBack(page, url);
    await open(page, THERE);
    await facts(page).waitFor();
    await pick(page, "6,500 ft");
    await open(page, NORTH);
    await act(page, "close-route").waitFor();
    await page.locator(".fd-questions").getByText("Altitude").click();
    await page
      .locator('.fd-option[aria-checked="true"]')
      .getByText("6,500 ft")
      .waitFor();
  },
);

browserTest(
  "steps moved beside another route aren't moved otherwise without it",
  PC,
  async ({ page, url }) => {
    const question = page.locator(".fd-questions");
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
    await fly(page, url, THERE, RHINE);
    await question.getByText("Route").click();
    await pick(page, "Rhine");
    await question.getByText("Altitude").click();
    await pick(page, "1,000 ft higher");
    await flown("1,000 ft higher", "2,500", "3,500", "4,500");
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await flown("1,000 ft higher", "2,500", "3,500", "4,500");

    // Closed, it is kept by itself.
    await tap(page, "close-route");
    await keeps(page, 2);
    await page.locator(".brand").click();
    await flight(page, "EDKB-EDFE").nth(1).click();
    await flown("Steps", "1,500", "2,500", "3,500");
  },
);

browserTest(
  "the same SimBrief plan imported again is as the pilot left it",
  { ...PC, answer: () => answerOf(PLAN) },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await facts(page).waitFor();
    await pick(page, "6,500 ft");
    const picked = page.getByRole("radio", {
      name: /^6,500 ft/,
      checked: true,
    });
    await picked.waitFor();
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    await tap(page, "import");
    if (await act(page, "import-go").isVisible()) {
      await tap(page, "import-go");
    }
    await facts(page).waitFor();
    await picked.waitFor();
    await keeps(page, 1);
  },
);

browserTest(
  "one opened in SimBrief says so in a new tab, too, but not the next day",
  PHONE,
  async ({ page, url }) => {
    const now = TODAY;
    await dateIs(page.context(), now);
    await fly(page, url, THERE);
    // Its page stays closed.
    await page.evaluate(() =>
      document.addEventListener("click", (event) => event.preventDefault()),
    );
    await act(page, "to-simbrief").click();
    const done = page.getByRole("link", { name: /^Opened in SimBrief/ });
    await done.waitFor();
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await done.waitFor();
    await dateIs(page.context(), now + 13 * 60 * 60_000);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await act(page, "to-simbrief").waitFor();
    assert.equal(await done.count(), 0);
  },
);

browserTest(
  "one flown in an aircraft forgotten since says so",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE, CESSNA);
    await page.locator(".fd-questions").getByText("Aircraft").click();
    await pick(page, "D-EYYY");
    await page.locator(".craft").getByText("D-EYYY").waitFor();
    await keeps(page, 1);
    await close(page);
    await page.goto(url + "icons/icon-192.png");
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const name = "skydemonconnect.planner.hangar";
          const deleting = indexedDB.deleteDatabase(name);
          deleting.onsuccess = resolve;
          deleting.onerror = reject;
        }),
    );
    await page.goto(url);
    await flight(page, "EDKB-EDFE").click();
    await notice(page)
      .getByText("D-EYYY isn't kept on this device any more.")
      .waitFor();
    await page.locator(".craft").getByText("D-EXXX").waitFor();
  },
);

browserTest(
  "a file opened during a reload closes none of the tab's",
  PC,
  async ({ page, url }) => {
    const name = "Route.flightplan";
    await fly(page, url, { ...(await exampleFile(THERE)), name });
    await keeps(page, 1);
    const release = await hold(page, "planner.wasm");
    await page.reload({ waitUntil: "commit" });
    await page.locator("[data-do=open]:enabled, input").first().waitFor({
      state: "attached",
    });
    await flight(page, "EDKB-EDFE").or(page.locator(".busy")).first().waitFor();
    await page.waitForTimeout(500);
    await drop(page, { ...(await elsewhere(5)), name });
    release();
    await page.locator(".leg").nth(1).waitFor();
    assert.equal(await page.locator(".leg").count(), 2);
  },
);

browserTest(
  "a file dropped just before one is tapped is open and kept beside it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await close(page);
    const release = await hold(page, "airports.txt");
    await page.goto(url);
    await flight(page, "EDKB-EDFE").waitFor();
    await drop(page, await exampleFile(BACK));
    await flight(page, "EDKB-EDFE").click();
    release();
    await facts(page).waitFor();
    // There and back, as a trip, in the place of the one kept before.
    await page.locator(".leg").nth(1).waitFor();
    await written(page);
    const [{ files }] = await stored(page);
    assert.deepEqual(files.sort(), [BACK, THERE].sort());
  },
);

browserTest("the example isn't one of them", PC, async ({ page, url }) => {
  await page.goto(url);
  await awake(page);
  await tap(page, "example");
  await facts(page).waitFor();
  await pick(page, "6,500 ft");
  await page.locator(".brand").click();
  await act(page, "example").waitFor();
  assert.deepEqual(await stored(page), []);
});

// ---- Two tabs

browserTest(
  "two tabs keep what each has open, and forget for both",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    const other = await page.context().newPage();
    await other.goto(url);
    await flight(other, "EDKB-EDFE").waitFor();
    await open(other, await elsewhere(5));
    await facts(other).waitFor();
    await keeps(page, 2);

    // Forgotten there it isn't kept again by a pick here, nor by a reload.
    await other.locator(".brand").click();
    await forget(other, "EDKB-EDFE").click();
    await keeps(page, 1);
    await pick(page, "6,500 ft");
    await act(page, "undo").waitFor();
    await page.reload();
    await act(page, "undo").waitFor();
    await pick(page, "5,500 ft");
    await page.waitForTimeout(500);
    assert.equal((await stored(page)).length, 1);
    // But by opening its file.
    await open(page, THERE);
    await keeps(page, 2);

    // One that is gone since the page was drawn says so.
    await page.locator(".brand").click();
    await flight(page, "Route 5").waitFor();
    await other.reload();
    await forget(other, "Route 5").click();
    await keeps(page, 1);
    await flight(page, "Route 5").click();
    await notice(page)
      .getByText("Route 5 isn't kept on this device any more.")
      .waitFor();
    assert.equal(await flight(page, "Route 5").count(), 0);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await other.close();
  },
);

browserTest(
  "two tabs with the same file lose neither, and forget all of it",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    const other = await page.context().newPage();
    await fly(other, url, THERE, BACK);
    await other.locator(".leg").nth(1).waitFor();
    await other.waitForTimeout(500);
    const names = async () =>
      (await stored(page)).flatMap(({ files }) => files).sort();
    assert.deepEqual(await names(), [BACK, THERE]);
    // What each of the tabs writes leaves what the other one has.
    await pick(page, "6,500 ft");
    await page.waitForTimeout(500);
    assert.deepEqual(await names(), [BACK, THERE]);
    await pick(other, "5,500 ft");
    await other.waitForTimeout(500);
    assert.deepEqual(await names(), [BACK, THERE]);
    await page.locator(".brand").click();
    await forget(page, "EDKB-EDFE").click();
    await page.getByText("Forgotten on this device").waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(await names(), [BACK]);
    await page.getByRole("button", { name: "Undo EDKB-EDFE" }).click();
    await flight(page, "EDKB-EDFE").waitFor();
    assert.deepEqual(await names(), [BACK, THERE]);
    await other.close();
  },
);

browserTest(
  "forgetting everything forgets them, and says so",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await goTo(page, "aircraft");
    await unfold(page, "stored");
    await page
      .locator(".stored")
      .getByText("Your last flights, your aircraft, your distances")
      .waitFor();
    await forgetAll(page);
    await page.getByText("Your last flights, the aircraft,").waitFor();
    await tap(page, "forget-yes");
    await act(page, "example").waitFor();
    assert.equal(await lastFlights(page).count(), 0);
    assert.deepEqual(await stored(page), []);
    assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), {});
  },
);

// ---- A browser that says no

browserTest(
  "a browser that keeps none has those that are open, and says so",
  PHONE,
  async ({ page, url }) => {
    await refuseFlights(page);
    await fly(page, url, THERE, await elsewhere(5));
    await tap(page, "flights");
    await flight(page, "EDKB-EDFE").waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.equal(await lastFlights(page).count(), 2);
    await page
      .getByRole("button", { name: "Close Route 5", exact: true })
      .click();
    assert.equal(await lastFlights(page).count(), 1);
    // Through a reload they are, as ever.
    await page.reload();
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await goTo(page, "aircraft");
    await unfold(page, "stored");
    await page
      .locator(".stored")
      .getByText("but your last flights only until you close or reload")
      .waitFor();
    await comeBack(page, url);
    await act(page, "example").waitFor();
    assert.equal(await lastFlights(page).count(), 0);
    assert.equal(await notice(page).count(), 0);
  },
);

browserTest(
  "a browser that is full keeps the one used last",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      // As a disk that has room for one of them.
      const { put } = globalThis.IDBObjectStore.prototype;
      globalThis.IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args);
        const count = this.count();
        count.addEventListener("success", () => {
          if (this.name === "flights" && count.result > 1) {
            this.transaction.abort();
          }
        });
        return request;
      };
    });
    await fly(page, url, await elsewhere(5));
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "Route 5").waitFor();
    await open(page, THERE);
    await facts(page).waitFor();
    for (let i = 0; (await stored(page))[0]?.files[0] !== THERE; i++) {
      assert.ok(i < 50, "the new one isn't kept");
      await page.waitForTimeout(100);
    }
    assert.equal(await notice(page).count(), 0);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
  },
);

/** Has the browser refuse so many times to store a flight. */
const refusePuts = (page, times) =>
  page.addInitScript((times) => {
    let left = times;
    const { put } = globalThis.IDBObjectStore.prototype;
    globalThis.IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === "flights" && left > 0) {
        left--;
        request.addEventListener("success", () => this.transaction.abort());
      }
      return request;
    };
  }, times);

/** Has three flights kept, each opened in a visit of its own. */
async function keepThree(page, url) {
  for (const i of [1, 2, 3]) {
    await fly(page, url, await elsewhere(i));
    await keeps(page, i);
    await close(page);
  }
}

browserTest(
  "a browser that fails once loses none of them",
  PC,
  async ({ page, url }) => {
    await keepThree(page, url);
    await refusePuts(page, 1);
    await fly(page, url, THERE);
    await keeps(page, 4);
  },
);

browserTest(
  "where there is no room at all those kept before can be forgotten",
  PC,
  async ({ page, url }) => {
    await keepThree(page, url);
    await refusePuts(page, 1e9);
    await fly(page, url, THERE);
    await page.waitForTimeout(500);
    await page.locator(".brand").click();
    await page
      .getByRole("button", { name: "Close EDKB-EDFE", exact: true })
      .waitFor();
    await forget(page, "Route 2").click();
    await page.getByText("Forgotten on this device").waitFor();
    await keeps(page, 2);
    // What isn't kept stays open beside the one opened.
    await flight(page, "Route 1").click();
    await headline(page).getByText("Route 1").waitFor();
    assert.equal(await page.locator(".leg").count(), 2);
  },
);

browserTest(
  "one kept by another version of the page is opened by its files",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await page.evaluate(
      (name) =>
        new Promise((resolve, reject) => {
          const opening = indexedDB.open(name);
          opening.onerror = reject;
          opening.onsuccess = () => {
            const { result: database } = opening;
            const change = database.transaction("flights", "readwrite");
            const table = change.objectStore("flights");
            const all = table.getAll();
            all.onsuccess = () => {
              const [one] = all.result;
              one.flights[0].id = one.shown = "other";
              one.flights[0].routes[0].id = "other.1";
              one.did = { other: {} };
              table.put(one);
            };
            change.oncomplete = () => {
              database.close();
              resolve();
            };
          };
        }),
      DATABASE,
    );
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await keeps(page, 1);
  },
);

browserTest(
  "what is stored otherwise is left out, and what can't be read says so",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await page.evaluate(
      (name) =>
        new Promise((resolve, reject) => {
          const opening = indexedDB.open(name);
          opening.onerror = reject;
          opening.onsuccess = () => {
            const { result: database } = opening;
            const change = database.transaction("flights", "readwrite");
            const table = change.objectStore("flights");
            const all = table.getAll();
            all.onsuccess = () => {
              const [good] = all.result;
              table.put({ id: "0", used: "yesterday" });
              table.put({
                ...good,
                id: "1",
                used: good.used + 1,
                shown: "gone",
                files: [
                  {
                    ...good.files[0],
                    id: "1",
                    bytes: new Uint8Array([60, 65]),
                  },
                ],
              });
            };
            change.oncomplete = () => {
              database.close();
              resolve();
            };
          };
        }),
      DATABASE,
    );
    await comeBack(page, url);
    await lastFlights(page).nth(1).waitFor();
    assert.equal(await lastFlights(page).count(), 2);
    await lastFlights(page).nth(0).locator("button.flight").click();
    await notice(page).getByText(THERE).waitFor();
    assert.equal(await headline(page).textContent(), "Your flights");
    // The good one is there as ever, and the other can be forgotten.
    await forget(page, "EDKB-EDFE").first().click();
    await page.getByText("Forgotten on this device").waitFor();
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
    await keeps(page, 1);
  },
);

browserTest(
  "a mistake of the page's as one is opened is said as such",
  { ...PC, wrong: /Oh no/ },
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await comeBack(page, url);
    await flight(page, "EDKB-EDFE").waitFor();
    await page.evaluate(() => {
      const { performance } = globalThis;
      const { now } = performance;
      // Asked for as files are opened, see pace.js, but by Go's part, too,
      // which may just be starting.
      performance.now = () => {
        if (!new Error().stack.includes("/pace.js")) {
          return now.call(performance);
        }
        performance.now = now;
        throw new TypeError("Oh no");
      };
    });
    await flight(page, "EDKB-EDFE").click();
    await notice(page)
      .getByText("Something on this page went wrong (TypeError: Oh no).")
      .waitFor();
    assert.equal(await page.locator(".busy").count(), 0);
    await flight(page, "EDKB-EDFE").click();
    await facts(page).waitFor();
  },
);

browserTest(
  "a browser that never answers doesn't hold up the page",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await page.addInitScript(() => {
      // As Safari does at times until the page is loaded anew.
      const { open } = globalThis.IDBFactory.prototype;
      globalThis.IDBFactory.prototype.open = function (name, ...rest) {
        return name.endsWith(".flights") ? {} : open.call(this, name, ...rest);
      };
    });
    await comeBack(page, url);
    await act(page, "example").waitFor();
    await open(page, THERE);
    await facts(page).waitFor();
  },
);

browserTest(
  "what the browser doesn't delete isn't said to be forgotten",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    await page.evaluate(() => {
      globalThis.IDBObjectStore.prototype.delete = () => {
        throw new DOMException("no", "UnknownError");
      };
    });
    await page.locator(".brand").click();
    await forget(page, "EDKB-EDFE").click();
    await notice(page).getByText("didn't delete the flight").waitFor();
    await flight(page, "EDKB-EDFE").waitFor();
  },
);

browserTest(
  "one forgotten while the tab's files are being opened again stays so",
  PC,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await keeps(page, 1);
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await forget(page, "EDKB-EDFE").click();
    await page.getByText("Forgotten on this device").waitFor();
    release();
    await page.waitForTimeout(1000);
    assert.deepEqual(await stored(page), []);
    assert.equal(await act(page, "back").count(), 0);
    await page.reload();
    await act(page, "example").waitFor();
  },
);
