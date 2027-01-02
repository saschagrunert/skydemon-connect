/**
 * The start page: the link to its example, which waits for the Go part and
 * says why it can't be opened, files that are opened too early or are none,
 * and what is said where the Go part doesn't come.
 */
import assert from "node:assert/strict";
import { withAirspace } from "./airspaces.js";
import { browserTest } from "./browsers.js";
import { TODAY } from "./date.js";
import { faults } from "./measures.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  aircraftStored,
  answers,
  awake,
  drop,
  exampleFile,
  goTo,
  headline,
  hold,
  open,
  row,
  settled,
  stopAfter,
  tap,
  textOf,
  refuseFlights,
  lastFlights,
} from "./pilot.js";

const ROUTE = "EDKB-EDFE.flightplan";
/** The words of the example's link. */
const TRY = "Try it with an example";

browserTest(
  "nothing of the example is there before a tap, then it is a flight as planned",
  PC,
  async ({ page, url }) => {
    const asked = [];
    page.on("request", (request) => asked.push(request.url()));
    await page.goto(url);
    await awake(page);
    await settled(page);
    assert.equal(await page.locator("#main .draw svg").count(), 0);
    assert.deepEqual(
      asked.filter((address) => address.includes("example")),
      [],
    );
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.match(await answers(page), /41 min.*46\.9 L.*1,050 kg/);
    assert.equal(await page.getByText("Back to the plan").count(), 0);

    // What was picked is there again after a look at the start page.
    await row(page, "7,500 ft").click();
    await act(page, "undo").waitFor();
    await page.locator(".brand").click();
    await tap(page, "example");
    await act(page, "undo").waitFor();
    assert.match(await answers(page), /43 min/);
  },
);

browserTest(
  "the browser has its turn between the example's files, and before it is drawn",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    for (const count of [0, 2]) {
      await stopAfter(page, count);
      await tap(page, "example");
      await page.waitForFunction(() => "goOn" in globalThis);
      assert.equal(await page.locator(".facts").count(), 0);
      // What is tapped meanwhile does what it does.
      await goTo(page, "aircraft");
      await page.evaluate(() => {
        globalThis.goOn();
        delete globalThis.goOn;
      });
      await page.locator(".brand").click();
      await awake(page);
    }
    await tap(page, "example");
    await page.locator(".facts").waitFor();
  },
);

for (const late of ["planner.wasm", "example/airports.txt"]) {
  browserTest(
    `the example waits for ${late}, and says so, and where it takes long`,
    { ...PHONE, viewport: { width: 320, height: 640 } },
    async ({ page, url }) => {
      await page.clock.install({ time: TODAY });
      const release = await hold(page, late);
      await page.goto(url);
      await awake(page);
      const example = act(page, "example");
      const status = page.getByRole("status");
      const line = await status.elementHandle();
      assert.equal(await textOf(status), "");
      await example.click();
      await example.getByText("Loading", { exact: true }).waitFor();
      // A screen reader hears it, from an element that was there before.
      assert.equal(await textOf(status), "Loading");
      assert.equal(await example.getAttribute("aria-busy"), null);
      // A second tap changes nothing.
      await example.click();
      await page.clock.runFor(10_100);
      await example.getByText("Still loading, longer than usual").waitFor();
      assert.equal(await textOf(status), "Still loading, longer than usual");
      assert.ok(await line.evaluate((one) => one.isConnected));
      assert.deepEqual(await faults(page, { touch: true }), []);
      release();
      await page.locator(".facts").waitFor();
      assert.equal(await headline(page).textContent(), "EDKB-EDFE");

      // It says so no more once it is there.
      await page.clock.runFor(10_100);
      await tap(page, "flights");
      await example.getByText(TRY).waitFor();
      assert.equal(await textOf(status), "");
    },
  );
}

browserTest(
  "an example that was there soon isn't said to take long later",
  PHONE,
  async ({ page, url }) => {
    await page.clock.install({ time: TODAY });
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    await tap(page, "flights");
    const example = act(page, "example");
    await example.getByText(TRY).waitFor();
    await page.clock.runFor(10_100);
    assert.equal(await textOf(example.locator("span")), TRY);
    assert.equal(await textOf(page.getByRole("status")), "");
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
    await goTo(page, "");
    await example.getByText(TRY).waitFor();
    await example.click();
    await example.getByText("Loading").waitFor();
    release();
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
  },
);

browserTest(
  "a file that can't be opened leaves the example open",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "example");
    const source = page.locator(".src").getByText("An example");
    await source.waitFor();
    const photo = { name: "a.jpg", mimeType: "", buffer: Buffer.from("a") };
    await drop(page, photo);
    const told = page.locator(".told");
    await told.getByText("That's no SkyDemon route").waitFor();
    await row(page, "6,500 ft").click();
    await act(page, "undo").waitFor();
    assert.equal(await source.count(), 1);
    await page.reload();
    await source.waitFor();

    // With one that can the example goes, and what was wrong is said.
    await drop(page, photo, "EDFE-EDKB.flightplan");
    await headline(page).getByText("EDFE-EDKB").waitFor();
    await told.getByText("That's no SkyDemon route").waitFor();
    await page.locator(".src").getByText("SkyDemon route").waitFor();
    assert.equal(await page.locator(".leg").count(), 0);
  },
);

browserTest(
  "a user name goes on where it was once the page is looked at again",
  PC,
  async ({ page, url }) => {
    const user = page.locator("#simbrief-user");
    const typesOn = async () => {
      await tap(page, "import");
      await user.fill("");
      await page.keyboard.type("abcf");
      await page.keyboard.press("ArrowLeft");
      await page.evaluate(() =>
        document.dispatchEvent(new globalThis.Event("visibilitychange")),
      );
      await page.keyboard.type("de");
      assert.equal(await user.inputValue(), "abcdef");
    };
    await page.goto(url);
    await awake(page);
    await typesOn();
    // In the sheet over the plan, too.
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await page.locator(".facts").waitFor();
    await typesOn();
  },
);

browserTest(
  "a tap on Flights leaves the example that is being opened on its way",
  PHONE,
  async ({ page, url }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    for (const again of ['.tab[href="#"]', ".brand"]) {
      await page.locator(again).locator("visible=true").click();
      await act(page, "example").getByText("Loading").waitFor();
      assert.equal(await page.locator(".told").count(), 0);
    }
    release();
    await page.locator(".facts").waitFor();
    assert.equal(await page.getByRole("status").count(), 0);
  },
);

browserTest(
  "an example isn't opened over what the pilot goes on to",
  {
    ...PC,
    // SimBrief is still being asked once the example's files are there.
    answer: () => new Promise(() => {}),
    wrong: /ERR_FAILED|Blocked by|example\/airports\.txt/,
  },
  async ({ page, url }) => {
    const example = act(page, "example");
    const alert = page.getByRole("alert");
    /**
     * Taps the link, after what before does, then does something else, and
     * has its files come or fail.
     */
    const goOn = async (act, end, before = () => {}) => {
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
      await before();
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
    await example.getByText(TRY).waitFor();
    assert.equal(await alert.count(), 0);

    await goOn(async () => {
      await tap(page, "import");
      await page.locator("#simbrief-user").fill("pil");
    }, "continue");
    assert.equal(await page.locator("#simbrief-user").inputValue(), "pil");
    await example.getByText(TRY).waitFor();

    // Nor over what SimBrief is asked for in a form that was there before.
    await goOn(
      () => tap(page, "import-go"),
      "continue",
      async () => {
        await tap(page, "import");
        await page.locator("#simbrief-user").fill("pilot");
      },
    );
    await page.getByText("Asking SimBrief for pilot").waitFor();
    await example.getByText(TRY).waitFor();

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
    await tap(page, "example");
    const notice = page.getByRole("alert");
    await notice.getByText("The example couldn't be loaded.").waitFor();
    const { y } = await notice.boundingBox();
    assert.ok(y >= 0 && y < 700, `at ${y} px`);
    await page.unroute(names);
    await act(page, "example").getByText(TRY).waitFor();
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    assert.equal(await notice.count(), 0);
  },
);

browserTest(
  "an example that a reload can't bring back says why",
  { ...PHONE, wrong: /ERR_FAILED|Blocked by|airports\.txt/ },
  async ({ page, url }) => {
    const names = "**/example/airports.txt";
    const notice = page.getByRole("alert");
    for (const at of ["plan", "aircraft"]) {
      await page.goto(url);
      await awake(page);
      await tap(page, "example");
      await page.locator(".facts").waitFor();
      await goTo(page, at);
      await page.route(names, (route) => route.abort());
      await page.reload();
      await notice.getByText("The example couldn't be loaded.").waitFor();
      assert.equal(await page.getByText("Nothing is open yet.").count(), 0);
      await page.unroute(names);
    }
    // It is the pilot's own page then.
    await headline(page).getByText("No aircraft yet").waitFor();
    await goTo(page, "");
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    assert.equal(await notice.count(), 0);

    // Who comes to the start page didn't ask for it.
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EYYY").waitFor();
    await page.route(names, (route) => route.abort());
    const failed = page.waitForEvent("requestfailed");
    await page.goto(url);
    await failed;
    await awake(page);
    // It would be said by then.
    await page.waitForTimeout(500);
    assert.equal(await notice.count(), 0);
  },
);

browserTest(
  "on a phone on its side all ways in are in sight",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    for (const [width, height] of [
      [720, 320],
      [740, 320],
      [844, 340],
      [932, 380],
      [1024, 480],
    ]) {
      await page.setViewportSize({ width, height });
      await settled(page);
      const size = `${width}x${height}`;
      const { y } = await act(page, "open").boundingBox();
      const beside = await act(page, "import").boundingBox();
      assert.equal(Math.round(beside.y), Math.round(y), size);
      const link = await act(page, "example").boundingBox();
      assert.ok(link.y + link.height <= height, `${size}: ${link.y} px`);
      assert.deepEqual(await faults(page, { touch: true }), [], size);
    }
  },
);

browserTest(
  "flights that are being opened again have their place, where none are kept",
  { ...PHONE, wrong: /planner\.wasm|ERR_FAILED|Blocked by/ },
  async ({ page, url }) => {
    await refuseFlights(page);
    const example = act(page, "example");
    const coming = page.locator(".now").getByRole("status");
    const notes = async () => {
      await settled(page);
      return (await page.locator(".fine-print").boundingBox()).y;
    };
    /** Comes to the start page with the Go part held back. */
    const comeBack = async () => {
      const release = await hold(page, "planner.wasm");
      await page.goto(url);
      return release;
    };
    await page.goto(url);
    await open(page, ROUTE);
    await page.locator(".facts").waitFor();
    // Before it is, the page comes back without the field for a route.
    await aircraftStored(page, "D-EXXX");

    let release = await comeBack();
    await coming.getByText("Opening your files").waitFor();
    assert.equal(await example.count(), 0);
    assert.deepEqual(await faults(page, { touch: true }), []);
    const before = await notes();
    release();
    await page.locator(".last button.flight").waitFor();
    assert.equal(await coming.count(), 0);
    assert.ok(Math.abs((await notes()) - before) <= 4);

    // They are there once more, too, after the Go part didn't come.
    await page.route("**/planner.wasm", (route) => route.abort());
    await page.goto(url);
    await page.getByRole("alert").waitFor();
    await example.waitFor();
    assert.equal(await page.locator(".now").count(), 0);
    await page.unroute("**/planner.wasm");
    release = await comeBack();
    await coming.waitFor();
    release();

    // The example's own flight isn't the pilot's.
    await page.locator(".last button.flight").waitFor();
    await page.locator('.now [data-do^="close "]').click();
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    await tap(page, "flights");
    await awake(page);
    release = await comeBack();
    await awake(page);
    assert.equal(await page.locator(".now").count(), 0);
    release();
  },
);

for (const [where, device] of [
  ["phone", PHONE],
  ["tablet", { ...PHONE, viewport: { width: 768, height: 1024 } }],
  ["PC", PC],
]) {
  browserTest(
    `on a ${where} the ways in stay where they are, whatever comes with them`,
    device,
    async ({ page, url }) => {
      const places = async () => {
        await settled(page);
        return page.evaluate(() =>
          ["#main h1", ".do .file"].map((one) =>
            Math.round(
              document.querySelector(one).getBoundingClientRect().top +
                window.scrollY,
            ),
          ),
        );
      };
      await page.goto(url);
      await awake(page);
      const usual = await places();
      // What a pilot can do is in sight without scrolling.
      const { y, height } = await act(page, "example").boundingBox();
      assert.ok(y + height < 700, `the link at ${y} px`);
      await tap(page, "import");
      await page.locator("#simbrief-user").waitFor();
      assert.deepEqual(await places(), usual);

      await open(page, ROUTE, "EDFE-EDKB.flightplan");
      await page.locator(".facts").waitFor();
      await page.evaluate(() => document.querySelector(".brand").click());
      await lastFlights(page).waitFor();
      assert.equal(await act(page, "example").count(), 0);
      // The flights are first, and the ways in are in sight with them.
      const again = await places();
      const last = await act(page, "import").boundingBox();
      assert.ok(last.y + last.height < 700, `the ways in at ${last.y} px`);
      await tap(page, "import");
      await page.locator("#simbrief-user").waitFor();
      assert.deepEqual(await places(), again);
    },
  );
}

for (const late of ["style/base.css", "draw.css"]) {
  browserTest(
    `a flight is drawn as ever where ${late} comes after the scripts`,
    PC,
    async ({ page, url }) => {
      const texts = page.locator(".hero svg text");
      /**
       * The drawing's words, each with its place, once the ground and the
       * airspace are in it, which come after the flight, with words of theirs.
       */
      const words = async () => {
        await page.waitForLoadState();
        await page.locator(".draw .fd-hills path").first().waitFor();
        await page.locator(".draw path.fd-space").first().waitFor();
        await settled(page);
        return texts.evaluateAll((all) =>
          all.map((one) => {
            const { x, y, width } = one.getBoundingClientRect();
            return [one.textContent, ...[x, y, width].map(Math.round)];
          }),
        );
      };
      // Of its own, as only the page published has any.
      await withAirspace(page);
      await page.goto(url);
      await open(page, ROUTE);
      await page.locator(".facts").waitFor();
      // As a reload has it, where nothing was pressed.
      await page.reload();
      await texts.first().waitFor();
      const usual = await words();
      assert.ok(usual.length > 10, String(usual));

      const release = await hold(page, late);
      await page.reload({ waitUntil: "commit" });
      // The scripts ran: what they measure waits for the style.
      await page.locator(".stuck").waitFor({ state: "detached" });
      release();
      await texts.first().waitFor();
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
  "the example's aircraft aren't the pilot's",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();

    // Back on the start page the example is there again.
    await page.goBack();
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
    // The example would take its place.
    assert.equal(await act(page, "example").count(), 0);
    // Nor does the page say that there is none.
    assert.equal(await page.locator(".told").count(), 0);
    release();
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.equal(new URL(page.url()).hash, "#plan");
  },
);

browserTest(
  "a file that is none says so, and the link to the example is there again",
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
    await act(page, "example").getByText(TRY).waitFor();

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
    await awake(page);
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
    await page.clock.install({ time: TODAY });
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
    // The page can still be read, and the example says why it can't be opened,
    // also once that was closed.
    assert.ok(await headline(page).isVisible());
    await tap(page, "close-notice");
    await tap(page, "example");
    await page
      .getByRole("alert")
      .getByText("The planner couldn't be loaded.")
      .waitFor();
    await act(page, "example").getByText(TRY).waitFor();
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

const SAFARI =
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
for (const [device, system, isHeld] of [
  ["an iPhone", "iPhone; CPU iPhone OS 18_7 like Mac OS X", true],
  ["an iPad", "Macintosh; Intel Mac OS X 10_15_7", true],
  ["another phone", "Linux; Android 10; K", false],
]) {
  browserTest(
    `a tapped field ${isHeld ? "doesn't zoom" : "leaves the zoom alone"} on ${device}`,
    { ...PHONE, userAgent: `Mozilla/5.0 (${system}) ${SAFARI}` },
    async ({ page, url }) => {
      await page.goto(url);
      await awake(page);
      const viewport = page.locator('meta[name="viewport"]');
      assert.equal(
        await viewport.getAttribute("content"),
        "width=device-width, initial-scale=1, viewport-fit=cover" +
          (isHeld ? ", maximum-scale=1" : ""),
      );
    },
  );
}
