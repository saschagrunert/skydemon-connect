/**
 * What is open: files that are opened, closed and remembered, also where
 * the network or the browser's store is slow, has no room or says no.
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
  drop,
  exampleFile,
  flightsKept,
  goTo,
  headline,
  hold,
  lastFlights,
  open,
  settled,
  tap,
  forgetAll,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";
const NORTH = "EDKB-EDFE north.flightplan";
const BACK = "EDFE-EDKB.flightplan";

/** The flights the pilot can choose from, by their names. */
const flights = (page) => page.locator(".leg");
const facts = (page) => page.locator(".facts").waitFor();
const notice = (page) => page.locator(".told");
/** The flight's time, e.g. "42 min". */
const time = async (page) =>
  (await page.locator(".nums .v").first().innerText()).replace(/\s+/g, " ");
const pick = (page, name) =>
  page
    .locator(".hero")
    .getByRole("radio", { name: new RegExp("^" + name) })
    .click();

/** The example's route with other places, so that it is another flight. */
async function elsewhere(i) {
  const { buffer, ...file } = await exampleFile(THERE);
  const degrees = String(10 + i).padStart(2, "0");
  return {
    ...file,
    name: `Route ${i}.flightplan`,
    buffer: Buffer.from(
      buffer.toString().replaceAll("N504607.55", `N${degrees}4607.55`),
    ),
  };
}

for (const late of ["planner.wasm", "airports.txt"]) {
  browserTest(
    `files opened while ${late} comes stay open, whatever is tapped meanwhile`,
    PC,
    async ({ page, url }) => {
      const release = await hold(page, late);
      await page.goto(url);
      await awake(page);
      await open(page, THERE, BACK);
      await page.getByRole("status").getByText("Opening 2 files").waitFor();
      // There is no plan yet: it is the start page.
      await goTo(page, "plan");
      await headline(page).getByText("Plan and compare").waitFor();
      await page.locator(".brand").click();
      await page.getByRole("status").getByText("Opening 2 files").waitFor();
      release();
      await flights(page).nth(1).waitFor();
      assert.equal(await headline(page).textContent(), "EDKB-EDFE");
      assert.equal(await notice(page).count(), 0);
      assert.equal(await page.getByRole("status").count(), 0);
    },
  );
}

browserTest(
  "an example that comes late takes the place of nothing",
  PC,
  async ({ page, url }) => {
    const release = await hold(page, "example/airports.txt");
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await act(page, "example").getByText("Loading").waitFor();
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    const came = page.waitForResponse("**/example/airports.txt");
    release();
    await (await came).finished();
    // Its files would be open by then.
    await page.waitForTimeout(500);
    assert.equal(await page.locator("#main [inert]").count(), 0);
    // Once back on the start page, it can be opened again.
    await page.locator(".brand").click();
    await awake(page);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
  },
);

browserTest(
  "files opened one after the other all stay, however slow the store is",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      Object.defineProperty(globalThis.IDBTransaction.prototype, "oncomplete", {
        set(done) {
          this.addEventListener("complete", () => setTimeout(done, 1000));
        },
      });
    });
    await page.goto(url);
    await awake(page);
    await drop(page, THERE);
    await drop(page, BACK);
    await flights(page).nth(1).waitFor();
    // Longer than both take.
    await page.waitForTimeout(2500);
    assert.equal(await flights(page).count(), 2);
    assert.equal(await headline(page).textContent(), "EDFE-EDKB");
  },
);

browserTest(
  "many files say how many are done, and the page isn't frozen meanwhile",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    const files = await Promise.all(
      Array.from({ length: 30 }, (_, i) => i).map(elsewhere),
    );
    await page.evaluate(() => {
      globalThis.said = [];
      new globalThis.MutationObserver(() => {
        const line = document.querySelector(".busy");
        globalThis.said.push([
          line?.textContent ?? "",
          line?.querySelector("[aria-hidden]")?.textContent ?? "",
        ]);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await open(page, ...files);
    await facts(page);
    assert.equal((await page.evaluate(() => globalThis.planner && 1)) ?? 0, 1);
    const said = await page.evaluate(() => globalThis.said);
    const counts = said.filter(([, count]) => /^, \d+ done$/.test(count));
    assert.ok(counts.length > 0, "nothing said how many are done");
    assert.match(counts[0][0], /^Opening 30 files, \d+ done$/);
    await page.reload();
    await facts(page);
    assert.equal(
      await page.evaluate(
        () =>
          JSON.parse(globalThis.planner.call("list", "{}").json).files.length,
      ),
      30,
    );
  },
);

for (const [file, place] of [
  [DA40, ".wb"],
  [THERE, ".fd"],
]) {
  browserTest(
    `${file} may come just as the browser tells of sizes`,
    PC,
    async ({ page, url }) => {
      // As in Safari, by chance: what waits for a file goes on among the
      // observers, once they are told.
      await page.addInitScript(() => {
        // Of this error Chromium tells nobody outside the page.
        window.wrong = [];
        window.addEventListener("error", ({ message }) =>
          window.wrong.push(message),
        );
        let come = null;
        const { arrayBuffer } = Blob.prototype;
        Blob.prototype.arrayBuffer = async function () {
          const bytes = await arrayBuffer.call(this);
          if (window.isLate) {
            await new Promise((resolve) => {
              come = resolve;
              window.isRead = true;
            });
          }
          return bytes;
        };
        window.ResizeObserver = class extends window.ResizeObserver {
          constructor(tell) {
            super((...all) => {
              tell(...all);
              come?.();
            });
          }
        };
      });
      await page.goto(url);
      await open(page, DA40);
      await page.locator(".air-head").waitFor();
      await open(page, file);
      const picture = page.locator(place + " > svg");
      await picture.waitFor();
      await settled(page);
      await picture.evaluate((svg) => {
        svg.dataset.was = "";
        window.isLate = true;
      });
      await drop(page, file);
      await page.waitForFunction(() => window.isRead);
      await page.setViewportSize({ width: 1300, height: 900 });
      await page.locator(place + " > svg:not([data-was])").waitFor();
      await settled(page);

      // It is told of its own size as well: no frame shows it with another.
      const [wide, before] = await picture.evaluate(async (svg) => {
        const { width } = svg.getBoundingClientRect();
        document.querySelector("#main").style.width = "900px";
        for (let i = 0; i < 2; i++) {
          await new Promise(requestAnimationFrame);
        }
        const now = svg.getBoundingClientRect().width;
        return [now - svg.parentElement.clientWidth, width - now];
      });
      assert.equal(wide, 0);
      assert.ok(before > 0, `${before} px narrower`);
      assert.deepEqual(await page.evaluate(() => window.wrong), []);
    },
  );
}

browserTest(
  "a file far too large isn't even read",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      globalThis.read = [];
      const { arrayBuffer } = Blob.prototype;
      Blob.prototype.arrayBuffer = function () {
        globalThis.read.push(this.name);
        return arrayBuffer.call(this);
      };
    });
    await page.goto(url);
    await open(
      page,
      { name: "film.mov", mimeType: "", buffer: Buffer.alloc(9 * 2 ** 20, 1) },
      THERE,
    );
    await notice(page).getByText("film.mov is too large").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.deepEqual(await page.evaluate(() => globalThis.read), [THERE]);
  },
);

browserTest(
  "a route that can't be flown says what is wrong with it",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const { buffer, ...file } = await exampleFile(THERE);
    const damaged = buffer
      .toString()
      .replaceAll(/<RhumbLineRoute To="N\d+/g, '<RhumbLineRoute To="N990000');
    await open(page, { ...file, buffer: Buffer.from(damaged) });
    await notice(page).getByText(`No route to fly is in ${THERE}.`).waitFor();
    await notice(page).getByText("bad position").waitFor();
  },
);

browserTest(
  "a page saved from SimBrief that has no plan says why",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    for (const [status, words] of [
      ["Error: No flight plan on file for the specified user", "had none"],
      ["Error: Unknown UserID", "didn't know the user"],
      ["Error: Too many requests", "refused"],
    ]) {
      await open(page, {
        name: "plan.json",
        mimeType: "",
        buffer: Buffer.from(JSON.stringify({ fetch: { userid: "", status } })),
      });
      await notice(page)
        .getByText(`No plan is in plan.json: SimBrief ${words}.`)
        .waitFor();
    }
  },
);

// ---- Names of places

/** The address of the airfields, but not of the example's. */
const AIRPORTS = /app-\w+\/airports\.txt/;
/** What a page whose folder is gone gets. */
const gone = (route) => route.fulfill({ status: 404, body: "" });

browserTest(
  "the airfields' names come while the pilot looks for a file, not before",
  PC,
  async ({ page, url }) => {
    let isAsked = false;
    page.on("request", (request) => {
      isAsked ||= AIRPORTS.test(request.url());
    });
    const names = page.waitForResponse(AIRPORTS);
    await page.goto(url);
    await awake(page);
    await settled(page);
    assert.equal(isAsked, false);
    const picker = page.waitForEvent("filechooser");
    await act(page, "open").click();
    await picker;
    await (await names).finished();
    await page.route(AIRPORTS, gone);
    await open(page, THERE);
    await page.locator(".src .far").getByText("Bonn-Hangelar").waitFor();
    assert.equal(await notice(page).count(), 0);
  },
);

browserTest(
  "a page whose files are gone tells of the new version, and keeps what is open",
  { ...PC, wrong: /404/ },
  async ({ page, url }) => {
    await page.route(AIRPORTS, gone);
    await page.goto(url);
    await open(page, THERE);
    await facts(page);
    await pick(page, "6,500 ft");
    const picked = await time(page);
    const box = notice(page);
    await box.getByText("There is a new version of this page.").waitFor();
    assert.equal(await box.locator("p").count(), 2);
    await page.unroute(AIRPORTS);
    await Promise.all([
      page.waitForEvent("load"),
      box.getByRole("button", { name: "Reload the page" }).click(),
    ]);
    await page.locator(".src .far").getByText("Bonn-Hangelar").waitFor();
    assert.equal(await time(page), picked);
    assert.equal(await notice(page).count(), 0);
  },
);

browserTest(
  "names that didn't come are loaded again by a tap, or with the next file",
  { ...PC, wrong: /airports\.txt|ERR_FAILED|Blocked by|503/ },
  async ({ page, url }) => {
    await page.route(AIRPORTS, (route) => route.abort());
    await page.goto(url);
    await open(page, THERE);
    const far = page.locator(".src .far").getByText("Bonn-Hangelar");
    const foot = page.locator(".fd-foot");
    await notice(page).getByText("elevations of airfields").waitFor();
    assert.equal(await far.count(), 0);
    // The way down ends above the sea as long as the field's height is
    // missing.
    assert.match(await foot.innerHTML(), /1,000 ft above sea level/);
    // Again in vain.
    await page.getByRole("button", { name: "Load them again" }).click();
    await notice(page).getByText("elevations of airfields").waitFor();
    await page.unroute(AIRPORTS);
    await page.getByRole("button", { name: "Load them again" }).click();
    await far.waitFor();
    assert.equal(await notice(page).count(), 0);
    assert.match(await foot.innerHTML(), /1,000 ft above EDFE/);
  },
);

browserTest(
  "a route opens without the airfields' names where their list can't be read",
  PC,
  async ({ page, url }) => {
    // What a hotel's network answers until one has signed in.
    await page.route(AIRPORTS, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Sign in</title>",
      }),
    );
    await page.goto(url);
    await open(page, THERE);
    await facts(page);
    const missing = notice(page).getByText("elevations of airfields");
    await missing.waitFor();
    // Again in vain.
    await page.getByRole("button", { name: "Load them again" }).click();
    await missing.waitFor();
    await page.unroute(AIRPORTS);
    await page.getByRole("button", { name: "Load them again" }).click();
    await page.locator(".src .far").getByText("Bonn-Hangelar").waitFor();
    assert.equal(await notice(page).count(), 0);
  },
);

browserTest(
  "names that come late are taken, and their file isn't asked for twice",
  PC,
  async ({ page, url }) => {
    let asked = 0;
    page.on("request", (request) => {
      asked += AIRPORTS.test(request.url()) ? 1 : 0;
    });
    const release = await hold(page, "airports.txt");
    await page.goto(url);
    await open(page, THERE);
    await facts(page);
    await pick(page, "6,500 ft");
    const picked = await time(page);
    release();
    await page.locator(".src .far").getByText("Bonn-Hangelar").waitFor();
    assert.match(picked, /min/);
    assert.equal(await act(page, "undo").count(), 1);
    assert.equal(asked, 1);
  },
);

// ---- Closed, and through a reload

browserTest(
  "a flight closed stays closed, and opened again it is as planned",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE, BACK);
    await flights(page).nth(1).waitFor();
    const planned = await time(page);
    await pick(page, "6,500 ft");
    assert.notEqual(await time(page), planned);
    await page.locator(".brand").click();
    // The two are a trip, there and back.
    await tap(page, "back");
    const close = page.getByRole("button", { name: "Close EDKB-EDFE" });
    await close.click();
    assert.equal(await close.count(), 0);
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await page.reload();
    await headline(page).getByText("EDFE-EDKB").waitFor();
    assert.equal(await flights(page).count(), 0);
    await page.locator(".brand").click();
    await lastFlights(page).nth(1).waitFor();
    // Each stays by itself, and is gone once it is forgotten.
    await page.getByRole("button", { name: "Forget EDKB-EDFE" }).click();
    await page.getByText("Forgotten on this device").waitFor();
    await flightsKept(page, 1);
    await page.reload();
    await lastFlights(page).getByText("EDFE-EDKB").waitFor();
    assert.equal(await lastFlights(page).count(), 1);

    await open(page, THERE);
    await headline(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await time(page), planned);
    assert.equal(await act(page, "undo").count(), 0);
  },
);

browserTest(
  "where the tab has no room for all, the flight opened last stays",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      // As a browser that is nearly full: room for one of the two.
      const { setItem } = globalThis.Storage.prototype;
      globalThis.Storage.prototype.setItem = function (key, value) {
        const others = Object.entries(this).filter(([other]) => other !== key);
        const taken = others.reduce((sum, [, text]) => sum + text.length, 0);
        if (this === sessionStorage && taken + value.length > 65_000) {
          throw new DOMException("full", "QuotaExceededError");
        }
        setItem.call(this, key, value);
      };
    });
    await page.goto(url);
    await open(page, BACK);
    await facts(page);
    await open(page, THERE);
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await pick(page, "6,500 ft");
    const picked = await time(page);
    assert.equal(await notice(page).count(), 0);

    await page.reload();
    await facts(page);
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.equal(await time(page), picked);
    await notice(page).getByText(`${BACK} isn't open any more.`).waitFor();
  },
);

// ---- The way back

browserTest(
  "each step of the browser's Back leads somewhere else",
  PC,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      globalThis.calls = 0;
      const { replaceState } = history;
      history.replaceState = function (...args) {
        globalThis.calls++;
        return replaceState.apply(this, args);
      };
    });
    await page.goto(url);
    await open(page, THERE, BACK);
    await flights(page).nth(1).waitFor();
    const length = () => page.evaluate(() => history.length);
    const before = await length();
    for (let i = 0; i < 3; i++) {
      await goTo(page, "plan");
    }
    assert.equal(await length(), before);

    // Safari allows it 100 times in 10 s, and then throws.
    const calls = await page.evaluate(() => globalThis.calls);
    await pick(page, "6,500 ft");
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("ArrowDown");
    }
    assert.equal(await page.evaluate(() => globalThis.calls), calls);

    // An open sheet is a step of its own: Back closes it, and only the next
    // one leaves the page it is of.
    await tap(page, "rate");
    await page.locator("dialog[open]").waitFor();
    await page.goBack();
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.goBack();
    await headline(page).getByText("Your flights").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
  },
);

browserTest(
  "another route of the flight shown goes on to compare the routes",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE);
    await facts(page);
    await open(page, NORTH);
    const route = page.locator(".hero").getByRole("radio", { name: /^Route/ });
    await route.and(page.locator('[aria-checked="true"]')).waitFor();
  },
);

// ---- What a screen reader hears, and where the keys are

browserTest(
  "a notice is read out once, and what doesn't change isn't",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE, {
      name: "holiday.pdf",
      mimeType: "",
      buffer: Buffer.from("%PDF"),
    });
    await notice(page).waitFor();
    await page.evaluate(() => {
      globalThis.alerts = 0;
      new globalThis.MutationObserver((records) => {
        for (const { addedNodes } of records) {
          for (const node of addedNodes) {
            globalThis.alerts +=
              node instanceof Element &&
              (node.matches("[role=alert]") ||
                node.querySelector("[role=alert]"))
                ? 1
                : 0;
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await pick(page, "5,500 ft");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.equal(await notice(page).count(), 1);
    assert.equal(await page.evaluate(() => globalThis.alerts), 0);
  },
);

browserTest(
  "the keys go on where a button was that is gone",
  PC,
  async ({ page, url }) => {
    const at = () =>
      page.evaluate(() => {
        const { activeElement: element } = document;
        return element.getAttribute("aria-label") ?? element.textContent;
      });
    const press = async (name) => {
      await act(page, name).focus();
      await page.keyboard.press("Enter");
      await act(page, name).waitFor({ state: "detached" });
    };
    await page.goto(url);
    await open(page, THERE, {
      name: "empty.flightplan",
      mimeType: "",
      buffer: Buffer.from(""),
    });
    await notice(page).waitFor();
    await press("close-notice");
    assert.equal(await at(), "EDKB-EDFE");

    await pick(page, "6,500 ft");
    await press("undo");
    assert.match(await at(), /^4,500 ft/);

    await goTo(page, "aircraft");
    await tap(page, "forget");
    await tap(page, "forget-yes");
    await act(page, "keep").waitFor();
    assert.equal(await at(), await headline(page).textContent());
  },
);

// ---- A browser that says no

browserTest(
  "what the browser doesn't delete isn't said to be forgotten",
  PHONE,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      const no = () => {
        throw new DOMException("no", "UnknownError");
      };
      globalThis.IDBObjectStore.prototype.delete = no;
      globalThis.IDBFactory.prototype.deleteDatabase = no;
    });
    await page.goto(url);
    await open(page, DA40, CESSNA);
    await page.locator(".air-head").waitFor();
    await tap(page, "forget");
    await tap(page, "forget-yes");
    await notice(page).getByText("didn't delete the aircraft").waitFor();
    await tap(page, "close-notice");
    await forgetAll(page);
    await tap(page, "forget-yes");
    await notice(page).getByText("didn't delete everything").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
  },
);

browserTest(
  "a browser too old for the Go part is told so, not to load it again",
  PHONE,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      // As Safari 15 refuses it under the page's policy.
      WebAssembly.compileStreaming = async () => {
        throw new WebAssembly.CompileError("refused");
      };
    });
    await page.goto(url);
    await notice(page).getByText("This browser can't run").waitFor();
    await notice(page).getByText("iOS or iPadOS 16").waitFor();
    assert.equal(await act(page, "Reload the page").count(), 0);
  },
);
