/**
 * The start page: its example, alive before the Go part is there and opened
 * with it, files that are opened too early or are none, and what is said
 * where the Go part doesn't come.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  MOVING,
  PC,
  PHONE,
  act,
  exampleFile,
  goTo,
  headline,
  hold,
  open,
  settled,
  tap,
} from "./pilot.js";

const ROUTE = "EDKB-EDFE.flightplan";

const demo = (page) => page.locator(".demo");
/** The example's three answers, e.g. "42 min", without what they are of. */
const answers = async (page) =>
  (await demo(page).locator(".v").allTextContents()).map((text) =>
    text.replaceAll("\u00a0", " ").trim(),
  );

/** Waits until the example is drawn, from when on it answers for picks. */
const awake = (page) => demo(page).locator(".draw svg").waitFor();

browserTest(
  "the example answers for picks without the Go part, and is opened with it",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await awake(page);
    assert.deepEqual(await answers(page), ["41 min", "46.9 L", "1,050 kg"]);
    const pick = async (question, name) => {
      await demo(page)
        .locator(".fd-questions")
        .getByText(question, { exact: true })
        .click();
      await demo(page).getByRole("radio", { name }).click();
    };
    await pick("Altitude", /^7,500 ft/);
    assert.equal((await answers(page))[0], "43 min");
    await pick("Power", /^75 %/);
    assert.equal((await answers(page))[0], "41 min");
    await pick("Aircraft", /^D-EYYY/);
    const picked = await answers(page);
    assert.notEqual(picked[2], "1,050 kg");

    // Then it waits for the Go part, and says so where it was tapped.
    await tap(page, "example");
    await act(page, "example").getByText("Loading").waitFor();
    await tap(page, "example");
    release();
    await page.locator(".facts").waitFor();
    const nums = (await page.locator(".nums .v").allTextContents()).map(
      (text) => text.replaceAll("\u00a0", " ").trim(),
    );
    assert.deepEqual(nums, picked);
  },
);

browserTest(
  "an example whose figures don't come leaves no empty place",
  { ...PHONE, wrong: /ERR_FAILED|Blocked by/ },
  async ({ page, url }) => {
    await page.route("**/example.json", (route) => route.abort());
    await page.goto(url);
    await demo(page).waitFor({ state: "hidden" });
    assert.ok(await act(page, "import").isEnabled());
  },
);

browserTest(
  "back on the start page the example is there to be opened again",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await awake(page);
    const example = act(page, "example");
    await example.click();
    await example.getByText("Loading").waitFor();
    // The pilot goes on, and comes back before it was there.
    await goTo(page, "aircraft");
    await page.locator("#main").getByText("Loading").waitFor();
    await goTo(page, "plan");
    await example.getByText("Open it").waitFor();
    await example.click();
    await example.getByText("Loading").waitFor();
    release();
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
  },
);

browserTest(
  "a tap on Plan leaves the example that is being opened on its way",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await awake(page);
    await demo(page)
      .getByRole("radio", { name: /^7,500 ft/ })
      .click();
    const picked = await answers(page);
    await tap(page, "example");
    for (const again of ['.tab[href="#plan"]', ".brand"]) {
      await page.locator(again).locator("visible=true").click();
      // The button that says it is further down on a phone.
      await page.getByRole("status").getByText("Opening the example").waitFor();
      assert.equal(await page.locator(".told").count(), 0);
      await act(page, "example").getByText("Loading").waitFor();
      await awake(page);
      assert.deepEqual(await answers(page), picked);
    }
    release();
    await page.locator(".facts").waitFor();
    assert.match(await page.locator(".nums").innerText(), /43\s*min/);
    assert.equal(await page.getByRole("status").count(), 0);
  },
);

browserTest(
  "an example isn't opened over what the pilot goes on to",
  { ...PC, wrong: /ERR_FAILED|Blocked by|example\/airports\.txt/ },
  async ({ page, url }) => {
    const example = act(page, "example");
    const alert = page.getByRole("alert");
    /** Taps "Open it", does something else, and has its files come or fail. */
    const goOn = async (act, end) => {
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route("**/example/airports.txt", async (route) => {
        await held;
        await route[end]();
      });
      await page.goto(url);
      await awake(page);
      await example.click();
      await example.getByText("Loading").waitFor();
      await act();
      const over = page.waitForEvent(
        end === "abort" ? "requestfailed" : "requestfinished",
        (request) => request.url().endsWith("example/airports.txt"),
      );
      release();
      await over;
      // The page would have said so, or gone there, by then.
      await page.waitForTimeout(500);
      await page.unroute("**/example/airports.txt");
    };

    await goOn(async () => {
      await goTo(page, "aircraft");
      await headline(page).getByText("No aircraft yet").waitFor();
    }, "abort");
    assert.equal(await alert.count(), 0);
    // Nor once there is room for it.
    await page.locator(".brand").click();
    await example.getByText("Open it").waitFor();
    assert.equal(await alert.count(), 0);

    await goOn(async () => {
      await tap(page, "import");
      await page.locator("#simbrief-user").fill("pil");
    }, "continue");
    assert.equal(await page.locator("#simbrief-user").inputValue(), "pil");
    await example.getByText("Open it").waitFor();

    await goOn(async () => {
      await open(page, ROUTE);
      await page.locator(".facts").waitFor();
      await page.evaluate(() => window.scrollTo(0, 200));
    }, "abort");
    assert.equal(await alert.count(), 0);
    assert.equal(await page.evaluate(() => window.scrollY), 200);
  },
);

browserTest(
  "an example that can't be opened says why, and is there to try again",
  { ...PHONE, wrong: /ERR_FAILED|Blocked by|airports\.txt/ },
  async ({ page, url }) => {
    const names = "**/example/airports.txt";
    await page.route(names, (route) => route.abort());
    await page.goto(url);
    await awake(page);
    await act(page, "example").scrollIntoViewIfNeeded();
    await tap(page, "example");
    const notice = page.getByRole("alert");
    await notice.getByText("The example couldn't be loaded.").waitFor();
    const { y } = await notice.boundingBox();
    assert.ok(y >= 0 && y < 700, `at ${y} px`);
    await awake(page);
    await page.unroute(names);
    await act(page, "example").getByText("Open it").waitFor();
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    assert.equal(await notice.count(), 0);
  },
);

browserTest(
  "the page keeps the example's room until its figures come",
  { reducedMotion: "reduce" },
  async ({ page, url }) => {
    const heightOf = () =>
      demo(page).evaluate((element) => element.getBoundingClientRect().height);
    for (const width of [320, 390, 600, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      let release;
      const held = new Promise((resolve) => {
        release = resolve;
      });
      await page.route("**/example.json", async (route) => {
        await held;
        await route.continue();
      });
      await page.goto(url);
      const before = await heightOf();
      release();
      await awake(page);
      const after = await heightOf();
      assert.ok(Math.abs(after - before) < 1, `${width}: ${before}, ${after}`);
      await page.unroute("**/example.json");
    }
  },
);

for (const late of ["style.css", "draw.css"]) {
  browserTest(
    `the example is drawn as ever where ${late} comes after the scripts`,
    PC,
    async ({ page, url }) => {
      /** Its words, each with its place. */
      const words = async () => {
        await page.waitForLoadState();
        await settled(page);
        return demo(page)
          .locator(".draw svg text")
          .evaluateAll((all) =>
            all.map((one) => {
              const { x, y, width } = one.getBoundingClientRect();
              return [one.textContent, ...[x, y, width].map(Math.round)];
            }),
          );
      };
      await page.goto(url);
      await awake(page);
      const usual = await words();
      assert.ok(usual.length > 10, String(usual));

      const release = await hold(page, late);
      await page.goto(url, { waitUntil: "commit" });
      await demo(page).locator(".draw svg").waitFor({ state: "attached" });
      release();
      assert.deepEqual(await words(), usual);
    },
  );
}

browserTest(
  "a button that waited for the scripts isn't faint once it has them",
  PC,
  async ({ page, url }) => {
    // Busy as they come, until the time is over after which it turns faint.
    await page.addInitScript(() => {
      const { removeAttribute } = Element.prototype;
      let isBusy = true;
      Element.prototype.removeAttribute = function (name) {
        if (name === "disabled" && isBusy) {
          isBusy = false;
          const until = performance.now() + 350;
          while (performance.now() < until);
        }
        removeAttribute.call(this, name);
      };
    });
    await page.goto(url);
    await awake(page);
    // It would be with a frame after the first ones.
    await page.waitForTimeout(400);
    for (const name of ["import", "example"]) {
      const opacity = await act(page, name).evaluate(
        (button) => getComputedStyle(button).opacity,
      );
      assert.equal(opacity, "1", name);
    }
  },
);

browserTest(
  "left alone the example shows a pick, and is opened as planned",
  { ...PC, ...MOVING },
  async ({ page, url }) => {
    await page.goto(url);
    await demo(page).locator(".v").getByText("42").waitFor();
    assert.deepEqual(await answers(page), ["42 min", "45.8 L", "1,050 kg"]);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.equal(await page.getByText("Back to the plan").count(), 0);
  },
);

browserTest(
  "the example shows no pick while something of it is pressed",
  { ...PC, ...MOVING },
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    const power = demo(page).getByRole("radio", { name: /^Power/ });
    const { x, y, width, height } = await power.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    // It would by then, and the click would be lost.
    await page.waitForTimeout(1600);
    await page.mouse.up();
    await demo(page).getByRole("radio", { name: /^75 %/ }).waitFor();
    // Nor does it afterwards, as the pilot has it now.
    await page.waitForTimeout(500);
    assert.equal((await answers(page))[0], "41 min");
  },
);

browserTest(
  "what the pilot picked in the example stays as it is opened",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await demo(page)
      .getByRole("radio", { name: /^7,500 ft/ })
      .click();
    const [time] = await answers(page);
    assert.equal(time, "43 min");
    await tap(page, "example");
    await page.locator(".hero ~ *, .head").first().waitFor();
    await act(page, "undo").waitFor();
    assert.match(await page.locator(".nums").innerText(), /43\s*min/);
  },
);

browserTest(
  "the example's aircraft aren't the pilot's",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();

    // Back on the start page the example is there again.
    await page.goBack();
    await awake(page);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EYYY").waitFor();
    assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), {});
  },
);

browserTest(
  "a file opened before the Go part is there waits for it",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await open(page, ROUTE);
    await page
      .getByRole("status")
      .getByText("Opening " + ROUTE)
      .waitFor();
    // So Plan doesn't say that there is none.
    await goTo(page, "plan");
    assert.equal(await page.locator(".told").count(), 0);
    release();
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.equal(new URL(page.url()).hash, "#plan");
  },
);

browserTest(
  "a file that is none says so, and the example goes on",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await open(page, {
      name: "holiday.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4"),
    });
    const notice = page.getByRole("alert");
    await notice
      .getByText("That's no SkyDemon route or aircraft: holiday.pdf")
      .waitFor();
    await awake(page);
    await demo(page)
      .getByRole("radio", { name: /^2,500 ft/ })
      .click();
    assert.equal((await answers(page))[1], "47.8 L");

    // The good one of two files is opened, the other still told of.
    await open(page, ROUTE, {
      name: "empty.flightplan",
      mimeType: "",
      buffer: Buffer.from(""),
    });
    await page.locator(".facts").waitFor();
    await notice.getByText("Nothing is in empty.flightplan").waitFor();
    await tap(page, "close-notice");
    assert.equal(await notice.count(), 0);
  },
);

browserTest(
  "files are dropped anywhere on the page",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const { name, buffer } = await exampleFile(ROUTE);
    const drop = (type) =>
      page.evaluate(
        ([type, name, text]) => {
          const data = new DataTransfer();
          data.items.add(new File([text], name));
          document.body.dispatchEvent(
            new DragEvent(type, {
              dataTransfer: data,
              bubbles: true,
              cancelable: true,
            }),
          );
        },
        [type, name, buffer.toString()],
      );
    await drop("dragenter");
    await page.locator("#drop.on").waitFor();
    await drop("drop");
    await page.locator(".facts").waitFor();
    assert.equal(await page.locator("#drop.on").count(), 0);
  },
);

browserTest(
  "aircraft alone are shown on their page",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, CESSNA);
    await page.locator(".cmp, .air").first().waitFor();
    assert.equal(new URL(page.url()).hash, "#aircraft");
  },
);

browserTest(
  "a page asked for before the Go part is there comes with it",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await demo(page).locator(".draw svg").first().waitFor();
    // Nothing is open, so there is no plan to wait for.
    await goTo(page, "plan");
    await page.getByText("Nothing is open yet.").waitFor();
    await goTo(page, "aircraft");
    await page.locator("#main").getByText("Loading").waitFor();
    release();
    await headline(page).getByText("No aircraft yet").waitFor();
    assert.equal(await page.locator("#main").getByText("Loading").count(), 0);
  },
);

browserTest(
  "a Go part that takes long is told of, and comes all the same",
  PHONE,
  async ({ page, url }) => {
    await page.clock.install();
    const release = await hold(page, "planner.wasm");
    await page.goto(url + "#aircraft");
    const status = page.getByRole("status");
    await status.getByText("Loading").or(status.getByText("Opening")).waitFor();
    await page.clock.runFor(10_100);
    await status.getByText("This takes longer than usual").waitFor();
    release();
    await headline(page).getByText("No aircraft yet").waitFor();
    assert.equal(await status.count(), 0);
  },
);

browserTest(
  "a Go part that doesn't come is told of, with a way on",
  { ...PHONE, wrong: /planner\.wasm|ERR_FAILED|Blocked by/ },
  async ({ page, url }) => {
    await page.route("**/planner.wasm", (route) => route.abort());
    await page.goto(url + "#plan");
    await page
      .getByRole("alert")
      .getByText("The planner couldn't be loaded.")
      .waitFor();
    // The page can still be read, its example too.
    assert.ok(await headline(page).isVisible());
    await demo(page).locator(".draw svg").first().waitFor();
    // Nor is another page an empty one.
    await goTo(page, "aircraft");
    await page.getByRole("alert").waitFor();
    await headline(page).getByText("Plan and compare").waitFor();
    await page.unroute("**/planner.wasm");
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: "Reload the page" }).click(),
    ]);
    await awake(page);
    assert.equal(await page.getByRole("alert").count(), 0);
  },
);
