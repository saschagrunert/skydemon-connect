/**
 * What a pilot does in the tests of the page: taps, opens files of the
 * example and imports a SimBrief plan, which the test answers itself, as
 * no test asks SimBrief.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as after } from "node:timers/promises";

const repo = new URL("../../", import.meta.url);

/**
 * The devices of most tests, as Playwright's newContext takes them. Nothing
 * moves on them, so that a test sees at once what stays: MOVING is for one
 * about that.
 */
export const PC = {
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
};
export const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  reducedMotion: "reduce",
};
export const MOVING = { reducedMotion: "no-preference" };

/** Holds back a file of the page until the returned function is called. */
export async function hold(page, name) {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/" + name, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

/**
 * Opens the page with its scripts held back, or other files of it, until
 * the returned is called.
 */
export async function early(page, url, name = "app.js") {
  const release = await hold(page, name);
  // It has loaded only once the scripts have.
  await page.goto(url, { waitUntil: "commit" });
  await headline(page).waitFor();
  // Chromium has the words before it has the style.
  await page.locator(".stuck").waitFor({ state: "hidden" });
  return release;
}

/** A file of the example, by its name, for open. */
export const exampleFile = async (name) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: await readFile(
    new URL(
      "internal/webplan/testdata/example/" + encodeURIComponent(name),
      repo,
    ),
  ),
});

export const DA40 = "Diamond DA40D (D-EXXX).aircraft";
export const CESSNA = "Cessna 172 (D-EYYY).aircraft";

/**
 * What SimBrief would answer, of a file of the repository, for route.fulfill
 * and options.answer of browserTest. A page may read it from any site, as
 * SimBrief's.
 */
export const answerOf = async (file, status = 200) =>
  answered(await readFile(new URL(file, repo)), status);

/** The same of any text. */
export const answered = (body, status) => ({
  status,
  body,
  contentType: "application/json",
  headers: { "access-control-allow-origin": "*" },
});

/** The plan of the example's flight, in its DA40. */
export const PLAN = "internal/webplan/testdata/simbrief.json";

/** The one element shown of a data-do: the bar's or the right column's. */
export const act = (page, name) =>
  page.locator(`[data-do="${name}"]`).locator("visible=true").first();

/** Taps what does name. */
export const tap = (page, name) => act(page, name).click();

/**
 * Has the METARs and TAFs shown that come with a forecast: by a tap, where
 * they would move what is in sight.
 */
export async function showReports(page) {
  await page.locator('.reports, [data-do="reports"]').first().waitFor();
  if (await page.locator('[data-do="reports"]').isVisible()) {
    await tap(page, "reports");
  }
  await page.locator(".reports").first().waitFor();
  await settled(page);
}

/** The files given, each by its name or as exampleFile has one. */
const filesOf = (given) =>
  Promise.all(
    given.map((file) => (typeof file === "string" ? exampleFile(file) : file)),
  );

/**
 * Drops files on the page, given as for open, one with saved as saved then.
 */
export async function drop(page, ...given) {
  const files = await filesOf(given);
  await page.evaluate(
    (all) => {
      const data = new DataTransfer();
      for (const [name, text, lastModified] of all) {
        data.items.add(new File([text], name, { lastModified }));
      }
      const event = { dataTransfer: data, bubbles: true, cancelable: true };
      document.body.dispatchEvent(new DragEvent("drop", event));
    },
    files.map(({ name, buffer, saved = Date.now() }) => [
      name,
      buffer.toString(),
      Number(saved),
    ]),
  );
}

/** Opens files by the page's button, each a name or one as exampleFile's. */
export async function open(page, ...given) {
  const files = await filesOf(given);
  const chooser = page.waitForEvent("filechooser");
  await tap(page, "open");
  await (await chooser).setFiles(files);
}

/**
 * Has the page stand still while it opens files, once so many are open, for
 * as long as a slow device takes: until goOn, or a reload.
 */
export const stopAfter = (page, count) =>
  page.evaluate((count) => {
    const { performance, setTimeout } = globalThis;
    const { now } = performance;
    let time = 0;
    let turns = 0;
    // So that it gives the browser its turn before each file, and once before
    // all of them, see pace.js and #open in session.js.
    performance.now = () => (time += 1000);
    globalThis.setTimeout = (act, ms) => {
      if (ms !== 0 || turns++ !== count + 1) {
        return setTimeout(act, ms);
      }
      performance.now = now;
      globalThis.setTimeout = setTimeout;
      globalThis.goOn = act;
      return 0;
    };
  }, count);
export const goOn = (page) => page.evaluate(() => globalThis.goOn());

/** Types the SimBrief user into the import's form, and sends it. */
export async function importAs(page, user) {
  await page.locator("#simbrief-user").fill(user);
  await tap(page, "import-go");
}

/**
 * Waits until the start page answers, from when on its link does, or the
 * flights in its place.
 */
export const awake = (page) =>
  page
    .locator("[data-do=example]:enabled, .last button.flight")
    .first()
    .waitFor();

/** The last flights on the start page, each with its words and its day. */
export const lastFlights = (page) => page.locator(".last li");

/** Has the browser refuse to keep the flights: before the page is there. */
export const refuseFlights = (page) =>
  page.addInitScript(() => {
    const { open } = globalThis.IDBFactory.prototype;
    globalThis.IDBFactory.prototype.open = function (name, ...rest) {
      if (name.endsWith(".flights")) {
        throw new DOMException("no", "InvalidStateError");
      }
      return open.call(this, name, ...rest);
    };
  });

/** Has each time the page is loaded be a first visit, but for the aircraft. */
export const startAnew = (page) =>
  page.addInitScript(() => {
    if (location.protocol !== "about:") {
      sessionStorage.clear();
      localStorage.removeItem("skydemonconnect.planner.flights");
      indexedDB.deleteDatabase("skydemonconnect.planner.flights");
    }
  });

/**
 * Opens the page as if the pilot had closed it and forgotten the flights: by
 * way of a picture, as the page itself might keep something meanwhile.
 */
export async function visitAnew(page, url) {
  await page.goto(url + "icons/icon-192.png");
  await page.evaluate(async () => {
    const name = "skydemonconnect.planner.flights";
    sessionStorage.clear();
    localStorage.removeItem(name);
    await new Promise((resolve, reject) => {
      const deleting = indexedDB.deleteDatabase(name);
      deleting.onsuccess = resolve;
      deleting.onerror = reject;
    });
  });
  await page.goto(url);
}

/** Waits until the browser keeps so many flights. */
export const flightsKept = (page, count) =>
  page.waitForFunction(
    (text) =>
      (localStorage.getItem("skydemonconnect.planner.flights") ?? "0") === text,
    String(count),
  );

/**
 * Waits until the browser has stored an aircraft whose file has the text, for
 * the next page to read: this one says that it is kept before.
 */
export const aircraftStored = (page, text = "") =>
  becomesTrue(() =>
    page.evaluate(async (text) => {
      const { src } = document.querySelector('script[src$="/app.js"]');
      const { href } = new URL("page/store.js", src);
      const { storedAircraft } = await import(href);
      return (await storedAircraft()).some(({ bytes }) =>
        new TextDecoder().decode(bytes).includes(text),
      );
    }, text),
  );

/**
 * Waits until what a tap opened takes the next one, see settleTaps. Playwright
 * waits for that too, but scrolls what it is to tap to and fro meanwhile: a
 * sheet may be left scrolled.
 */
export const tappable = (page) => page.locator("html:not(.settling)").waitFor();

/**
 * Has what the page ends after so many ms last as long as a test needs, for one
 * that is about the time until then: a busy PC may take longer for its steps.
 */
export async function outlast(page, limit) {
  const last = (/** @type {number} */ limit) => {
    const { setTimeout } = globalThis;
    globalThis.setTimeout = (act, ms, ...given) =>
      setTimeout(act, ms === limit ? 60_000 : ms, ...given);
  };
  // For the page as it is and as it is loaded next.
  await page.addInitScript(last, limit);
  await page.evaluate(last, limit);
}

/** Goes to a page by its tab: "plan", "aircraft", or "" for the flights. */
export const goTo = (page, name) =>
  page.locator(`.tab[href="#${name}"]`).locator("visible=true").click();

/** The page's headline. */
export const headline = (page) => page.locator("#main h1");

/**
 * Done once the page stands as it stays: its fonts are there, and it has
 * drawn itself anew for them and for its size, which takes it a frame to
 * hear of, one to fit, and one to show, however long a busy PC needs for
 * each. Before that the METARs and TAFs of a forecast are there, or none.
 */
export const settled = (page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    const line = () => document.querySelector(".reporting")?.textContent;
    while (line()?.startsWith("Getting")) {
      await frame();
    }
    for (let i = 0; i < 3; i++) {
      await frame();
    }
  });

/**
 * Waits until what isSo looks at is so, where Playwright has no wait for it:
 * its waitForFunction takes a promise for true. No longer than that waits, so
 * that the test fails then, where a loop without an end would hang the run.
 */
export async function becomesTrue(isSo) {
  const end = Date.now() + 30_000;
  while (!(await isSo())) {
    assert.ok(Date.now() < end, `not so in 30 s: ${isSo}`);
    await after(10);
  }
}

/** The content of a file the page saves in act, with its name. */
export async function savedBy(page, act) {
  const [download] = await Promise.all([page.waitForEvent("download"), act()]);
  return {
    name: path.basename(download.suggestedFilename()),
    text: await readFile(await download.path(), "utf8"),
  };
}

/** A text of the page with its fixed spaces as plain ones, in one line. */
export const textOf = async (locator) =>
  (await locator.innerText()).replace(/\s+/g, " ").trim();

/** The same of a part that may be folded, with all there is in it. */
export const allOf = (locator) =>
  locator.evaluate((element) => {
    const isFolded = element.classList.contains("folded");
    element.classList.remove("folded");
    const words = element.innerText.replace(/\s+/g, " ").trim();
    element.classList.toggle("folded", isFolded);
    return words;
  });

/** Opens a part of the page that a phone has folded, e.g. "fuel". */
export const unfold = async (page, name) => {
  await page.locator(`[data-part="${name}"]`).waitFor();
  const button = page.locator(`.folded [data-do="fold-${name}"]`);
  if (await button.isVisible()) {
    await button.click();
  }
};

/** Asks to forget everything, at the foot of the aircraft page. */
export const forgetAll = async (page) => {
  await unfold(page, "stored");
  await tap(page, "forget-all");
};

/** What the page says of what isn't counted or checked. */
export const limitsOf = (page) => allOf(page.locator(".limits"));

/** Whose the data is, as the line at the page's foot opens. */
export const whoseOf = (page) => allOf(page.locator('[data-part="sources"]'));

/**
 * What is said of the runways above the drawing, and with which mark: in a
 * line, or aloud by the tile a smaller screen has.
 */
export const runwaysSaid = (page) =>
  page.evaluate(() => {
    const tile = document.querySelector('[data-do="tile-runways"]');
    const line = document.querySelector(".strip-line");
    const dot = (tile ?? line).querySelector(".dot");
    const words = tile
      ? tile.getAttribute("aria-label").replace(/^Runways: /, "")
      : line.innerText;
    return {
      words: words
        .replace(/\s+/g, " ")
        .replace(/ Runways$/, "")
        .trim(),
      mark: dot ? dot.className.replace("dot ", "") : "",
    };
  });

/** The page's three answers and what is said below them. */
export const answers = (page) => textOf(page.locator(".nums"));

/** A row of the drawing, or a tile of it, by how its name begins. */
export const row = (page, name) =>
  page.locator(".hero").getByRole("radio", { name: new RegExp("^" + name) });

/** A file of the example with something else in it. */
export async function changed(name, change) {
  const file = await exampleFile(name);
  const text = file.buffer.toString();
  const other = change(text);
  assert.notEqual(other, text);
  return { ...file, buffer: Buffer.from(other) };
}

/** As a loading point of the route has it. */
export const load = (point, kg) => (text) =>
  text.replace(
    new RegExp(`(LoadingPoint Name="${point}" Weight=")[^"]*`),
    "$1" + kg,
  );

/** What the browser keeps, but for how many flights there are. */
export const keptOwn = async (page) => {
  const { browser } = await kept(page);
  delete browser["skydemonconnect.planner.flights"];
  return browser;
};

/** Everything the page has in the browser's two storages, by its key. */
export const kept = (page) =>
  page.evaluate(() => ({
    tab: { ...sessionStorage },
    browser: { ...localStorage },
  }));

/**
 * Everything the browser keeps of the page across tabs and visits, to compare
 * it as it was before and after: its localStorage, and each row of its
 * databases, with all their bytes.
 */
export const onDevice = (page) =>
  page.evaluate(async () => {
    const done = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    // Of bytes their number and a sum of them, or a failure would fill the log.
    const text = (_, value) =>
      value instanceof ArrayBuffer || ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer ?? value).reduce(
            ([count, sum], byte) => [count + 1, (sum * 31 + byte) >>> 0],
            [0, 7],
          )
        : value;
    const rows = {};
    const names = (await indexedDB.databases()).map(({ name }) => name);
    for (const name of names.sort()) {
      const database = await done(indexedDB.open(name));
      for (const table of database.objectStoreNames) {
        const all = await done(
          database.transaction(table).objectStore(table).getAll(),
        );
        rows[name] = all.map((row) => JSON.stringify(row, text));
      }
      database.close();
    }
    const local = Object.entries(localStorage).sort(([a], [b]) =>
      a < b ? -1 : 1,
    );
    return { local, rows };
  });

/** Stands in for the clipboard, which not every browser gives a test. */
export const fakeClipboard = (page) =>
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

/** Where the runways' figures are from, also where that is folded. */
export const sourcesOf = async (page) =>
  (await page.locator(".runways .fine").last().textContent()).replace(
    /\s+/g,
    " ",
  );
