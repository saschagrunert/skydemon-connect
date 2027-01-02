/**
 * What each tap leads to, however early or late it comes: files that are
 * picked before the scripts have run or after the page has drawn itself
 * anew, a page with nothing to show yet, and what nobody thought of.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  awake,
  answerOf,
  answers,
  changed,
  drop,
  early,
  goTo,
  headline,
  importAs,
  exampleFile,
  open,
  row,
  settled,
  tap,
  tappable,
  textOf,
  startAnew,
} from "./pilot.js";

const ROUTE = "EDKB-EDFE.flightplan";
const BACK = "EDFE-EDKB.flightplan";
const NORTH = "EDKB-EDFE north.flightplan";

const facts = (page) => page.locator(".facts");
const notice = (page) => page.locator(".told");
const sheet = (page) => page.locator("dialog[open]");
const wrongFile = { name: "a.txt", mimeType: "", buffer: Buffer.from("a") };
/** The route without its aircraft, which the page then asks for. */
const bare = () =>
  changed(ROUTE, (text) => text.replace(/<Aircraft [\s\S]*?<\/Aircraft>/, ""));

/** Has the browser ask for files, by a tap on what does name. */
async function pickerOf(page, name) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    tap(page, name),
  ]);
  return chooser;
}

for (const tab of ["", "plan", "aircraft"]) {
  browserTest(
    "a file picked before the scripts have run is opened once they have" +
      (tab && `, also after a tap on the tab ${tab}`),
    PHONE,
    async ({ page, url }) => {
      const release = await early(page, url);
      await open(page, ROUTE);
      if (tab) {
        await goTo(page, tab);
      }
      release();
      await facts(page).waitFor();
      assert.equal(await headline(page).textContent(), "EDKB-EDFE");
      assert.equal(new URL(page.url()).hash, "#plan");
    },
  );
}

browserTest(
  "a file picked by a tap from before the scripts ran is opened, too",
  PHONE,
  async ({ page, url }) => {
    const release = await early(page, url);
    const chooser = await pickerOf(page, "open");
    release();
    // The page stands by then, with other files even.
    await page.waitForLoadState();
    await drop(page, BACK);
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await chooser.setFiles(await exampleFile(ROUTE));
    await headline(page).getByText("EDKB-EDFE").waitFor();
    // Its button is there to be tapped again.
    await tap(page, "flights");
    await open(page, BACK);
    await headline(page).getByText("EDFE-EDKB").waitFor();
  },
);

browserTest(
  "a button pressed before the scripts ran and let go of after opens files",
  PC,
  async ({ page, url }) => {
    const release = await early(page, url);
    const { x, y, width, height } = await act(page, "open").boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    // Asked for early: Playwright takes a moment until it hears of one.
    const chooser = page.waitForEvent("filechooser");
    await page.mouse.down();
    release();
    await awake(page);
    await page.mouse.up();
    await (await chooser).setFiles(await exampleFile(ROUTE));
    await headline(page).getByText("EDKB-EDFE").waitFor();
  },
);

for (const device of [PHONE, PC]) {
  browserTest(
    "what needs a script looks so until it is there, and nothing jumps, " +
      `at ${device.viewport.width} px`,
    device,
    async ({ page, url }) => {
      const release = await early(page, url);
      // But for the field for a route, which the scripts put into its place,
      // and the way to SkyDemon's folder, which only some browsers have.
      const waiting = page
        .locator("button:not([data-do=paste], [data-do=pick-folder])")
        .locator("visible=true");
      const below = page.locator(".steps");
      /** Each button that is shown, how it looks and where it is. */
      const look = () =>
        waiting.evaluateAll((all) =>
          all.map((one) => {
            const { x, y, width, height } = one.getBoundingClientRect();
            const { opacity } = getComputedStyle(one);
            const isAlive = !one.matches(":disabled");
            return [one.dataset.do, isAlive, opacity, x, y, width, height];
          }),
        );
      // Not where the scripts are there at once.
      const waits = await waiting
        .first()
        .evaluate((one) => one.getAnimations()[0].effect.getTiming().delay);
      assert.equal(waits, 300);
      // On a busy machine WebKit draws that over a second late.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("button:disabled")]
          .filter((one) => one.checkVisibility())
          .every((one) => Number(getComputedStyle(one).opacity) < 0.6),
      );
      const before = await look();
      const { y } = await below.boundingBox();
      assert.ok(before.length > 1, String(before));
      for (const [name, isAlive, opacity] of before) {
        assert.ok(!isAlive && Number(opacity) < 0.6, `${name}: ${opacity}`);
      }
      release();
      await awake(page);
      await page.locator("#paste-text").waitFor();
      await settled(page);
      assert.ok(Math.abs((await below.boundingBox()).y - y) < 1);
      assert.deepEqual(
        await look(),
        before.map(([name, , , ...box]) => [name, true, "1", ...box]),
      );
      await tap(page, "import");
      await page.locator("#simbrief-user").waitFor();
    },
  );
}

browserTest(
  "a tab says that the page is on its way before the scripts are",
  PHONE,
  async ({ page, url }) => {
    const release = await early(page, url);
    await goTo(page, "plan");
    await page.locator("#plan").getByText("Opening your files").waitFor();
    release();
    await notice(page).getByText("Nothing is open yet.").waitFor();
  },
);

/** The browser's own word of SimBrief that doesn't answer. */
const FAILED = /Failed to load resource|^asked |access control/;

/** Opens a sheet with a field for files: of a failed import, on Aircraft. */
async function importSheet(page) {
  await open(page, ROUTE);
  await facts(page).waitFor();
  await goTo(page, "aircraft");
  await tap(page, "import");
  await importAs(page, "pilot");
  await act(page, "import-file").waitFor();
  await tappable(page);
}

/**
 * Where the page has something that opens files, and how to get there. The
 * browser keeps the aircraft of those before, so these come first that are
 * without.
 */
const PLACES = {
  start: async () => {},
  "no aircraft": async (page) => {
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
  },
  "an aircraft of SimBrief's alone": async (page) => {
    const { body: buffer } = await answerOf(PLAN);
    await open(page, { name: "plan.json", mimeType: "", buffer });
    await facts(page).waitFor();
    await goTo(page, "aircraft");
    await act(page, "open-aircraft").waitFor();
  },
  "a plan without its aircraft": async (page) => {
    await open(page, await bare());
    await act(page, "craft-file").waitFor();
  },
  "a plan": async (page) => {
    await open(page, ROUTE);
    await page.locator(".fd-add").waitFor();
  },
  "the sheet of the import": importSheet,
};

browserTest(
  "a finger that is on a button for files is on the browser's field for them",
  { reducedMotion: "reduce", wrong: FAILED },
  async ({ page, url }) => {
    await startAnew(page);
    for (const [place, go] of Object.entries(PLACES)) {
      await page.goto("about:blank");
      await page.goto(url);
      await go(page);
      for (const width of [360, 390, 744, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page);
        const off = await page.evaluate(() => {
          const root = document.querySelector("dialog[open]") ?? document;
          const all = [...root.querySelectorAll("input[type=file]")].filter(
            (field) => field.checkVisibility() && !field.closest(".sr"),
          );
          const wrong = all.flatMap((field) => {
            const button = field.parentElement;
            button.scrollIntoView({ block: "center" });
            const { left, top, right, bottom } = button.getBoundingClientRect();
            const box = field.getBoundingClientRect();
            const isSame =
              Math.abs(box.left - left) < 0.1 &&
              Math.abs(box.top - top) < 0.1 &&
              Math.abs(box.right - right) < 0.1 &&
              Math.abs(box.bottom - bottom) < 0.1;
            const points = [
              [(left + right) / 2, (top + bottom) / 2],
              [left + 4, top + 4],
              [right - 4, top + 4],
              [left + 4, bottom - 4],
              [right - 4, bottom - 4],
            ];
            const missed = points.filter(
              ([x, y]) => document.elementFromPoint(x, y) !== field,
            );
            const height = bottom - top;
            // Or the browser says beside the mouse that nothing is chosen.
            const isSilent = field.title === " ";
            return isSame && isSilent && missed.length === 0 && height > 43.5
              ? []
              : [`${button.className}: ${isSame}, ${height} px, ${missed}`];
          });
          return all.length === 0 ? ["none"] : wrong;
        });
        assert.deepEqual(off, [], `${place} at ${width} px`);
      }
    }
  },
);

browserTest(
  "a button for files shows the keys' focus as those beside it",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTE);
    await page.locator(".fd-add").waitFor();
    // From now on what has the focus shows it.
    await page.keyboard.press("Tab");
    const ringOf = async (focused, seen) => {
      await page.locator(focused).first().focus();
      return page
        .locator(seen)
        .first()
        .evaluate((element) => {
          const { outline, outlineOffset, borderRadius } =
            getComputedStyle(element);
          return [outline, outlineOffset, borderRadius].join();
        });
    };
    const beside = ".fd-questions [tabindex='0']";
    const ring = await ringOf(beside, beside);
    assert.match(ring, /solid/);
    assert.equal(await ringOf(".fd-add input", ".fd-add"), ring);
  },
);

browserTest(
  "the browser may bring the field to type in above a phone's keyboard",
  PHONE,
  async ({ page, url }) => {
    // Safari leaves it behind that where a script asks for no scrolling.
    await page.addInitScript(() => {
      const { focus } = window.HTMLElement.prototype;
      window.still = [];
      window.HTMLElement.prototype.focus = function (options) {
        if (options?.preventScroll) {
          window.still.push(this.id);
        }
        focus.call(this, options);
      };
    });
    await page.goto(url + "#aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    await tap(page, "import");
    const user = page.locator("#simbrief-user");
    await user.waitFor();
    assert.ok(await user.evaluate((field) => field.matches(":focus")));
    const still = await page.evaluate(() => window.still);
    assert.ok(!still.includes("simbrief-user"), String(still));
  },
);

browserTest(
  "the second of two quick taps isn't for what came under the finger",
  PHONE,
  async ({ page, url }) => {
    const twice = async (button) => {
      await button.scrollIntoViewIfNeeded();
      // The tap before may have changed it.
      await page.waitForTimeout(700);
      const { x, y, width, height } = await button.boundingBox();
      for (let i = 0; i < 2; i++) {
        await page.touchscreen.tap(x + width / 2, y + height / 2);
        await page.waitForTimeout(100);
      }
    };
    const flights = page.locator(".last button.flight");
    const isAt = async (hash) =>
      assert.equal(new URL(page.url()).hash, hash && "#" + hash);

    await page.goto(url);
    await open(page, ROUTE, "EDKB-EDFE Rhine.flightplan", NORTH, BACK);
    await facts(page).waitFor();
    // It closes one route of three.
    await twice(act(page, "close-route"));
    assert.equal(await act(page, "close-route").count(), 1);
    await twice(act(page, "rate"));
    assert.equal(await sheet(page).count(), 1);
    await tap(page, "close");
    await twice(act(page, "flights"));
    await isAt("");
    await twice(act(page, "back"));
    await isAt("plan");
    await tap(page, "flights");
    assert.equal(await flights.count(), 2);
    // In its place comes the way back.
    const forget = page.getByRole("button", { name: /^Forget/ });
    await twice(forget.first());
    assert.equal(await flights.count(), 1);
    assert.equal(await page.getByText("Forgotten on this device").count(), 1);
    await twice(forget.first());
    assert.equal(await flights.count(), 0);
    await isAt("");

    await open(page, DA40);
    await page.locator(".air-head").waitFor();
    await twice(act(page, "forget"));
    assert.equal(await sheet(page).count(), 1);
  },
);

browserTest(
  "nor is it where a slow phone took long for the first",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTE, "EDKB-EDFE Rhine.flightplan", NORTH);
    await facts(page).waitFor();
    const button = act(page, "close-route");
    await button.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await button.boundingBox();
    // Longer than a second tap is taken for one of the same.
    await page.evaluate(() => {
      const slow = () => {
        const until = performance.now() + 800;
        while (performance.now() < until);
      };
      window.addEventListener("click", slow, { once: true });
    });
    for (let i = 0; i < 2; i++) {
      await page.touchscreen.tap(x + width / 2, y + height / 2);
    }
    await tappable(page);
    assert.equal(await act(page, "close-route").count(), 1);
  },
);

browserTest(
  "a pick that takes long is for the flight it was asked for",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, await bare());
    const chooser = await pickerOf(page, "craft-file");
    await drop(page, BACK);
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await chooser.setFiles(await exampleFile(DA40));
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await page.locator(".craft").getByText("D-EXXX").first().waitFor();
    // Nor is there anything left of it.
    assert.equal(await page.locator("body > .sr input").count(), 0);
  },
);

browserTest(
  "the same file picked twice in a row is opened twice",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, wrongFile);
    await notice(page).getByText("a.txt").waitFor();
    // Or the browser would say nothing of the next, which a test's does.
    assert.equal(await act(page, "open").inputValue(), "");
    await tap(page, "close-notice");
    assert.equal(await notice(page).count(), 0);
    await open(page, wrongFile);
    await notice(page).getByText("a.txt").waitFor();
  },
);

browserTest(
  "a picker closed without a file leaves the sheet it was opened from",
  { ...PHONE, wrong: FAILED },
  async ({ page, url }) => {
    await page.goto(url);
    await importSheet(page);
    const field = sheet(page).locator("input[type=file]");
    // As the browser does, which no test can have close its picker.
    await field.evaluate((element) =>
      element.dispatchEvent(new globalThis.Event("cancel", { bubbles: true })),
    );
    assert.equal(await sheet(page).count(), 1);
    const chooser = await pickerOf(page, "import-file");
    await chooser.setFiles(await exampleFile(CESSNA));
    await page.locator(".air-head").getByText("D-EYYY").first().waitFor();
    assert.equal(await sheet(page).count(), 0);
  },
);

browserTest(
  "what is said of a wrong file is seen, wherever the page is scrolled to",
  { ...PHONE, wrong: FAILED },
  async ({ page, url }) => {
    await page.goto(url);
    await importSheet(page);
    const chooser = await pickerOf(page, "import-file");
    await page.evaluate(() => window.scrollTo(0, 500));
    await chooser.setFiles(wrongFile);
    await notice(page).getByText("a.txt").waitFor();
    assert.equal(await sheet(page).count(), 0);
    const { y } = await notice(page).boundingBox();
    assert.ok(y >= 0 && y < 700, `at ${y} px`);
  },
);

browserTest(
  "the address of a plan with nothing open says so, at the top of the start page",
  { ...PHONE, viewport: { width: 390, height: 520 } },
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    const isSaid = async (words) => {
      await notice(page).getByText(words).waitFor();
      await notice(page)
        .getByText("Open a SkyDemon file or import your SimBrief plan.")
        .waitFor();
      await headline(page).getByText("Plan and compare").waitFor();
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.equal(new URL(page.url()).hash, "");
    };
    const goThere = () => page.evaluate(() => (location.hash = "#plan"));
    await goThere();
    await isSaid("Nothing is open yet.");

    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    assert.equal(await notice(page).count(), 0);
    await goThere();
    await isSaid("Nothing is open yet.");

    await page.goto("about:blank");
    await page.goto(url + "#plan");
    await isSaid("Nothing is open yet.");

    // An aircraft is something, but no route.
    await open(page, DA40);
    await page.locator(".air-head").waitFor();
    await goThere();
    await isSaid("No route is open yet.");

    await open(page, ROUTE);
    await facts(page).waitFor();
    assert.equal(await notice(page).count(), 0);
    await goTo(page, "aircraft");
    await goTo(page, "plan");
    await facts(page).waitFor();
    assert.equal(await notice(page).count(), 0);
  },
);

for (const come of ["come", "fail to come"]) {
  browserTest(
    `a click isn't lost where names ${come} between it and the press`,
    { ...PC, wrong: /airports\.txt|ERR_FAILED|Blocked by/ },
    async ({ page, url }) => {
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route("**/airports.txt", async (route) => {
        await held;
        await (come === "come" ? route.continue() : route.abort());
      });
      await page.goto(url);
      await open(page, ROUTE);
      await facts(page).waitFor();
      await row(page, "6,500 ft").waitFor();
      await act(page, "rate").scrollIntoViewIfNeeded();
      const button = await act(page, "rate").boundingBox();
      await page.mouse.move(
        button.x + button.width / 2,
        button.y + button.height / 2,
      );
      await page.mouse.down();
      const over = page.waitForEvent(
        come === "come" ? "requestfinished" : "requestfailed",
        (request) => request.url().endsWith("airports.txt"),
      );
      release();
      await over;
      // The page would have drawn itself anew by then.
      await page.waitForTimeout(500);
      await page.mouse.up();
      await sheet(page).waitFor();
      // Then it has.
      await page
        .getByText(
          come === "come" ? "Bonn-Hangelar" : "names and elevations of",
        )
        .first()
        .waitFor();
      assert.equal(await sheet(page).count(), 1);
    },
  );
}

browserTest(
  "an error nobody thought of is said once, without what it quotes",
  { ...PHONE, wrong: /Oh no|Unhandled/ },
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTE);
    await facts(page).waitFor();
    await tap(page, "rate");
    const app = await page.locator("script[type=module]").getAttribute("src");
    const ours = `f@${new URL(app, url)}:1:1`;
    const fail = (how, stack = ours) =>
      page.evaluate(
        ([how, stack]) => {
          const error = new TypeError('Oh no, "D-EXXX" of a pilot');
          error.stack = stack;
          if (how === "throw") {
            setTimeout(() => {
              throw error;
            });
          } else {
            void Promise.reject(error);
          }
        },
        [how, stack],
      );
    // Of an extension, or of the app the page is in, whose scripts have no
    // address: none of the pilot's.
    await fail("throw", "at f (chrome-extension://abc/x.js:1:1)");
    await fail("throw", "fill@\n@");
    await page.waitForTimeout(200);
    assert.equal(await notice(page).count(), 0);
    assert.equal(await sheet(page).count(), 1);

    await page.evaluate(() => window.scrollTo(0, 500));
    await fail("throw");
    await notice(page).waitFor();
    const { y } = await notice(page).boundingBox();
    assert.ok(y >= 0 && y < 700, `at ${y} px`);
    assert.equal(
      await textOf(notice(page).locator("p").first()),
      "Something on this page went wrong (TypeError: Oh no, … of a pilot).",
    );
    assert.equal(await sheet(page).count(), 0);
    assert.ok(
      await page.getByRole("button", { name: "Reload the page" }).isVisible(),
    );
    // The form knows the version, but nothing of what is open.
    const form = page.getByRole("link", { name: "Report it" });
    const version = await page
      .locator('meta[name="version"]')
      .getAttribute("content");
    assert.equal(
      await form.getAttribute("href"),
      "https://github.com/saschagrunert/skydemon-connect/issues/new?" +
        new URLSearchParams({ template: "planner.yml", version }),
    );
    assert.equal(await form.getAttribute("target"), "_blank");
    // The page goes on.
    await row(page, "6,500 ft").click();
    await tap(page, "close-notice");
    assert.match(await answers(page), /42 min/);
    await fail("reject");
    await page.waitForTimeout(200);
    assert.equal(await notice(page).count(), 0);
  },
);
