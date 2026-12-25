/**
 * The start page: its example, alive before and after the Go part is
 * there, files that are opened too early or are none, and what is said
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
  tap,
} from "./pilot.js";

const ROUTE = "EDKB-EDFE.flightplan";

const demo = (page) => page.locator(".demo");
/** The example's three answers, e.g. "42 min", without what they are of. */
const answers = async (page) =>
  (await demo(page).locator(".v").allTextContents()).map((text) =>
    text.replaceAll("\u00a0", " ").trim(),
  );

/** Waits until the example answers for picks. */
const awake = (page) => demo(page).locator(".draw:not([inert]) svg").waitFor();

browserTest(
  "the example stands before the Go part does, and nothing jumps then",
  PC,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await demo(page).locator(".draw svg").first().waitFor();
    assert.deepEqual(await answers(page), ["41 min", "46.9 L", "1,050 kg"]);
    const shot = () =>
      demo(page).evaluate((element) => [
        element.getBoundingClientRect().height,
        element.innerText,
      ]);
    const before = await shot();
    release();
    await awake(page);
    assert.deepEqual(await shot(), before);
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
    await headline(page).getByText("Plan and compare").waitFor();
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
