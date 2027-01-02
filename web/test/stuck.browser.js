/**
 * A page that something in the browser stands in the way of, e.g. an
 * extension or a line that gives up: it works all the same, or says in
 * words that it doesn't, and why. What runs in the page before its own
 * scripts, and files refused or held back, stand for such an extension.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  PHONE,
  act,
  awake,
  early,
  goTo,
  open,
  row,
  tap,
  textOf,
} from "./pilot.js";

const ROUTE = "EDKB-EDFE.flightplan";
const SMALL = { ...PHONE, viewport: { width: 360, height: 640 } };
/** What a browser says of a file it was refused. */
const REFUSED = /ERR_FAILED|Blocked by|\.js/;

const stuck = (page) => page.locator(".stuck");
const why = (page) => textOf(stuck(page).locator(".why"));
const refuse = (page, name) =>
  page.route("**/" + name, (route) => route.abort());

/** As if the page waited for as long as its style does. */
const waitLong = (page) =>
  page.evaluate(() =>
    document.getAnimations().forEach((animation) => animation.finish()),
  );

/** Waits until a file of the page has come, whether or not it runs yet. */
const came = (page, name) =>
  page.waitForFunction(
    (end) =>
      performance
        .getEntriesByType("resource")
        .some((answer) => answer.name.endsWith(end)),
    "/" + name,
  );

/** Waits until the first script runs: then the notice names what is to come. */
const firstRuns = (page) =>
  page.getByText("No answer:").waitFor({ state: "attached" });

browserTest(
  "a page whose scripts are held back says so by its style alone",
  // Which doesn't move, so less motion doesn't hide it.
  { ...SMALL, reducedMotion: "reduce" },
  async ({ page, url }) => {
    const release = await early(page, url, "*.js");
    // Not before a slow line has had its time.
    const waits = await stuck(page).evaluate((element) =>
      element.getAnimations().map((one) => one.effect.getTiming().delay),
    );
    assert.deepEqual(waits, [8000]);
    await waitLong(page);
    // Read out without what changes as files come, or it would begin anew.
    assert.equal(
      await textOf(page.getByRole("alert")),
      "The planner didn't start. An extension of your browser may stop it. Open the page in another browser, or turn the extension off, then reload.",
    );
    assert.equal(await why(page), "No script of this page ran.");
    const { y, height } = await stuck(page).boundingBox();
    const button = await act(page, "open").boundingBox();
    assert.ok(y >= 0 && y + height <= button.y, `${y}, ${height}`);
    assert.ok(button.y + button.height < 640, String(button.y));

    // They were only slow.
    release();
    await awake(page);
    assert.equal(await stuck(page).count(), 0);
  },
);

browserTest(
  "nor does the page of another address then say that files are being opened",
  PHONE,
  async ({ page, url }) => {
    await early(page, url, "*.js");
    await goTo(page, "plan");
    const opening = page.locator("#plan");
    assert.ok(await opening.isVisible());
    await waitLong(page);
    assert.ok(await stuck(page).isVisible());
    assert.equal(await opening.isVisible(), false);
  },
);

browserTest(
  "a page that can't start any more takes no files",
  { ...PHONE, wrong: REFUSED },
  async ({ page, url }) => {
    await refuse(page, "app.js");
    await page.goto(url);
    await stuck(page).waitFor();
    const field = page.locator("main [data-do=open]");
    assert.equal(await field.isVisible(), false);
    // Then it looks as the button beside it, which waits for the scripts.
    await page.waitForTimeout(400);
    const looks = await page
      .locator("main .do > .btn")
      .evaluateAll((all) => all.map((one) => getComputedStyle(one).opacity));
    assert.deepEqual(looks, ["0.45", "0.45"]);
  },
);

for (const name of ["first.js", "wasm_exec.js"]) {
  browserTest(
    `the page doesn't wait for ${name}`,
    PHONE,
    async ({ page, url }) => {
      const release = await early(page, url, name);
      await awake(page);
      assert.equal(await stuck(page).count(), 0);
      assert.ok(await act(page, "import").isEnabled());
      // Nor does it matter how late that comes.
      release();
      await works(page);
    },
  );
}

browserTest(
  "the link to reload a page that didn't start needs no script",
  { ...PHONE, wrong: REFUSED },
  async ({ page, url }) => {
    await refuse(page, "app.js");
    await page.goto(url + "#aircraft");
    await stuck(page).waitFor();
    await page.unroute("**/app.js");
    await page.getByRole("link", { name: "Reload the page" }).click();
    await awake(page);
    assert.equal(await stuck(page).count(), 0);
  },
);

/** Tells the page of an error as an extension's script would throw it. */
const throwTheirs = () =>
  window.dispatchEvent(
    new globalThis.ErrorEvent("error", {
      filename: "safari-web-extension://1A2B-3C4D/scripts/content.js",
      lineno: 212,
      error: new TypeError('Can\'t read "D-EXXX" of e'),
    }),
  );

/** Takes elements out of the page, whenever they come. */
const takeOut = (selector) => {
  const take = () =>
    document.querySelectorAll(selector).forEach((one) => one.remove());
  new MutationObserver(take).observe(document, {
    childList: true,
    subtree: true,
  });
};

/** What keeps the page from starting, and what it then says of it. */
const REASONS = {
  "a script that is refused": {
    arrange: (page) => refuse(page, "app.js"),
    says: /^Not loaded: app\.js\.$/,
  },
  "one that another needs": {
    arrange: (page) => refuse(page, "page/fuel.js"),
    // Where it failed before the first script ran, as one without an answer.
    says: /^Not loaded: .*page\/fuel\.js/,
  },
  "an error of the start": {
    arrange: (page) => page.addInitScript(takeOut, "#main"),
    says: /^page\/dom\.js:\d+: Error: no #main \.start\.$/,
  },
  "an error as it is drawn": {
    arrange: (page) =>
      page.addInitScript(() => {
        Element.prototype.replaceChildren = () => {
          throw new Error("Not now");
        };
      }),
    says: /Error: Not now\.$/,
  },
  "an error before the first script ran": {
    isUnheard: true,
    arrange: async (page) => {
      const thrown = new Promise((resolve) => page.once("pageerror", resolve));
      await page.addInitScript(takeOut, "#main");
      await page.route("**/first.js", async (route) => {
        await thrown;
        await route.continue();
      });
    },
    // Nor does it say that there was none.
    says: /^All files came\. No error was heard of\.$/,
  },
  "scripts that never answer": {
    arrange: (page) => page.route(/\/draw\/\w+\.js$/, () => {}),
    // Of that alone the page hears nothing as it comes.
    meanwhile: (page) => came(page, "app.js"),
    says: /^No answer: draw\/altitudes\.js, draw\/balance\.js, draw\/blocks\.js and \d+ more\.$/,
  },
  "an extension's error": {
    arrange: (page) => page.route("**/app.js", () => {}),
    meanwhile: (page) => page.evaluate(throwTheirs),
    says: /^safari-web-extension:\/\/…\/content\.js:212: TypeError: Can't read … of e\. No answer: app\.js\.$/,
  },
};

browserTest(
  "a page that didn't start says why, at once where nothing more can come",
  { ...PHONE, wrong: REFUSED },
  async ({ page, url }) => {
    for (const [name, reason] of Object.entries(REASONS)) {
      const { arrange, meanwhile, isUnheard, says } = reason;
      const other = await page.context().newPage();
      await arrange(other);
      if (!isUnheard) {
        // It hears only of what goes wrong once it runs.
        await other.route("**/app.js", async (route) => {
          await firstRuns(other);
          await route.fallback();
        });
      }
      await other.goto(url, { waitUntil: meanwhile ? "commit" : "load" });
      if (meanwhile) {
        await firstRuns(other);
        await meanwhile(other);
        assert.equal(await stuck(other).isVisible(), false, name);
        await waitLong(other);
      }
      await stuck(other).waitFor();
      // Files are still on their way that don't matter.
      for (let i = 0; i < 30 && !says.test(await why(other)); i++) {
        await other.waitForTimeout(100);
      }
      assert.match(await why(other), says, name);
      // Nor does a tap take it away.
      await goTo(other, "plan");
      assert.ok(await stuck(other).isVisible(), name);
      await other.close();
    }
  },
);

/**
 * Whether a page works for a pilot: its buttons answer, a file opens, and
 * in its flight a button of the page, the sheet and the drawing.
 */
async function works(page) {
  await awake(page);
  assert.equal(await stuck(page).count(), 0);
  await tap(page, "import");
  await page.locator("#simbrief-user").waitFor();
  await open(page, ROUTE);
  await page.locator(".facts").waitFor();
  await tap(page, "rate");
  const sheet = page.locator("dialog[open]");
  assert.ok(await sheet.isVisible());
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await row(page, "6,500 ft").click();
  await act(page, "undo").waitFor();
}

/** What looks like an overlay by its name. */
const OVERLAYS = ["banner", "overlay", "popup", "sheet", "modal", "notice"]
  .map((name) => `body [class*="${name}" i], body [id*="${name}" i]`)
  .join();

/** What an extension may do that the page is to stand, each in a page. */
const STOOD = {
  "a listener that is refused once": () => {
    const { addEventListener } = window.EventTarget.prototype;
    let isFirst = true;
    window.EventTarget.prototype.addEventListener = function (...all) {
      // One of first.js, also where that is late: a module isn't currentScript.
      if (isFirst && document.currentScript) {
        isFirst = false;
        throw new Error("Not now");
      }
      return addEventListener.apply(this ?? window, all);
    };
  },
  "a history that keeps nothing": () => {
    history.pushState = history.replaceState = () => {
      throw new Error("Not now");
    };
  },
  "storages that keep nothing": () => {
    window.Storage.prototype.getItem = window.Storage.prototype.setItem =
      () => {
        throw new Error("Not now");
      };
  },
  "observers that are none": () => {
    window.IntersectionObserver = window.ResizeObserver = class {
      constructor() {
        throw new Error("Not now");
      }
    };
  },
  "what is built in is frozen": () => {
    for (const one of [Object, Array, Function, Error, Promise, Map, String]) {
      Object.freeze(one.prototype);
    }
    Object.freeze(JSON);
    Object.freeze(Element.prototype);
  },
  "elements before and after the page's": () => {
    document.addEventListener("DOMContentLoaded", () => {
      for (const parent of [document.head, document.body]) {
        parent.prepend(document.createElement("div"));
        parent.append(document.createElement("div"));
      }
    });
  },
  // The page's policy refuses that where the browser knows Trusted Types,
  // so it throws there, on each change of the page.
  "scripts taken out and put back": () => {
    const again = () => {
      for (const one of document.querySelectorAll("script:not([data-again])")) {
        const other = document.createElement("script");
        for (const { name, value } of one.attributes) {
          other.setAttribute(name, value);
        }
        other.dataset.again = "";
        one.replaceWith(other);
      }
    };
    new MutationObserver(again).observe(document, {
      childList: true,
      subtree: true,
    });
  },
};

browserTest(
  "the page works on, whatever of these an extension does to it",
  { ...PHONE, wrong: /Not now/ },
  async ({ page, url }) => {
    const ways = [
      ...Object.entries(STOOD),
      ["overlays are taken out", takeOut, OVERLAYS],
      ["the header and the bar are taken out", takeOut, ".top, .bar"],
    ];
    for (const [name, act, what] of ways) {
      const other = await page.context().newPage();
      await other.addInitScript(act, what);
      await other.goto(url);
      try {
        await works(other);
      } catch (error) {
        throw new Error(name, { cause: error });
      }
      await other.close();
    }
  },
);

/** What may stop a tap, and after how many of them the page says so. */
const STOPS = {
  "a click stopped at the document": {
    arrange: () =>
      document.addEventListener("click", (event) => event.stopPropagation(), {
        capture: true,
      }),
    taps: 1,
  },
  "a click stopped before the page hears of it": {
    arrange: () =>
      addEventListener("click", (event) => event.stopImmediatePropagation(), {
        capture: true,
      }),
    taps: 2,
  },
  "a touch that is refused": {
    arrange: () =>
      document.addEventListener("touchend", (event) => event.preventDefault(), {
        capture: true,
        passive: false,
      }),
    taps: 2,
  },
};

browserTest(
  "taps that something stops on their way are told of",
  PHONE,
  async ({ page, url }) => {
    for (const [name, { arrange, taps }] of Object.entries(STOPS)) {
      const other = await page.context().newPage();
      await other.addInitScript(arrange);
      await other.goto(url);
      await awake(other);
      const said = other.getByRole("alert");
      for (let i = 0; i < taps; i++) {
        assert.equal(await said.count(), 0, name);
        await act(other, "import").tap();
        await other.waitForTimeout(700);
      }
      assert.equal(
        await textOf(said),
        "What you tap on this page doesn't get there. An extension of your browser may stop it. Open the page in another browser, or turn the extension off, then reload. Reload the page Close",
        name,
      );
      await other.close();
    }
  },
);

browserTest(
  "the link to reload a page whose taps are stopped needs none",
  PHONE,
  async ({ page, url }) => {
    await page.addInitScript(STOPS["a click stopped at the document"].arrange);
    await page.goto(url);
    await awake(page);
    await tap(page, "import");
    const said = page.getByRole("alert");
    await Promise.all([
      page.waitForEvent("load"),
      said.getByRole("link", { name: "Reload the page" }).click(),
    ]);
    assert.equal(await said.count(), 0);
  },
);

browserTest(
  "what is no tap isn't taken for one that was stopped",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    /** A press as the browser tells of it, without its click. */
    const press = (name, { lasts = 50, button = 0, scrolls = false } = {}) =>
      act(page, name).evaluate(
        async (element, [lasts, button, scrolls]) => {
          const tell = (type) =>
            element.dispatchEvent(
              new window.PointerEvent(type, { bubbles: true, button }),
            );
          if (scrolls) {
            document.dispatchEvent(new window.Event("scroll"));
          }
          tell("pointerdown");
          await new Promise((resolve) => setTimeout(resolve, lasts));
          tell("pointerup");
        },
        [lasts, button, scrolls],
      );
    const said = page.getByRole("alert");
    const none = async (what, times = 2) => {
      for (let i = 0; i < times; i++) {
        await what();
      }
      await page.waitForTimeout(700);
      assert.equal(await said.count(), 0);
    };
    await none(() => press("import", { lasts: 600 }));
    await none(() => press("import", { button: 2 }));
    // The finger that stops the page as it scrolls.
    await none(() => press("import", { scrolls: true }));
    // Once a click came, they do.
    await tap(page, "import");
    await none(() => press("open"));
  },
);

// In two tests: all files in one come near a test's limit on a busy PC.
for (const [which, isOne] of [
  ["scripts of web/page", (file) => file.includes("/page/")],
  ["other files", (file) => !file.includes("/page/")],
]) {
  browserTest(
    `without any one of its ${which} the page works, or says that it doesn't`,
    { ...PHONE, only: "chromium", wrong: /./ },
    async ({ page, url }) => {
      const asked = new Set();
      page.on("request", (request) => asked.add(request.url()));
      await page.goto(url);
      await works(page);
      await page.waitForLoadState("networkidle");
      asked.delete(url);
      const files = [...asked].filter(
        (address) => address.startsWith(url) && isOne(address),
      );
      assert.ok(files.length > 30, String(files.length));

      const dead = [];
      const refuseNext = async () => {
        for (let file = files.pop(); file; file = files.pop()) {
          const other = await page.context().newPage();
          await other.route(file, (route) => route.abort());
          await other.goto(url);
          const isAlive = await act(other, "import").isEnabled();
          if (!(await stuck(other).isVisible())) {
            // Then it is there to be used, or tells why it can't be.
            await open(other, ROUTE);
            await other
              .locator(".facts, .told")
              .first()
              .waitFor({ timeout: 10_000 })
              .catch(() => dead.push(file));
          } else if (isAlive || !/^Not loaded: ./.test(await why(other))) {
            dead.push(`${file}: ${await why(other)}`);
          }
          await other.close();
        }
      };
      await Promise.all(Array.from({ length: 4 }, refuseNext));
      assert.deepEqual(dead, []);
    },
  );
}

browserTest(
  "a page that starts never says that it doesn't, on a slow line neither",
  PHONE,
  async ({ page, url }) => {
    // Each time the page is drawn, whether it says so.
    await page.addInitScript(() => {
      window.saw = { frames: 0, stuck: 0 };
      const look = () => {
        const notice = document.querySelector(".stuck");
        window.saw.frames++;
        window.saw.stuck +=
          notice && getComputedStyle(notice).visibility === "visible" ? 1 : 0;
        requestAnimationFrame(look);
      };
      look();
    });
    const sees = async () => {
      await awake(page);
      const { frames, stuck } = await page.evaluate(() => window.saw);
      assert.ok(frames > 0);
      assert.equal(stuck, 0);
    };
    await page.goto(url);
    await sees();
    await page.reload();
    await sees();

    // As long as a slow 4G takes for each.
    await page.route(/\.(js|css)$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });
    await page.reload({ waitUntil: "commit" });
    await sees();
  },
);
