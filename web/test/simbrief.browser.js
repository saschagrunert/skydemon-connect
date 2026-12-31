/**
 * The import of a SimBrief plan, with this test in SimBrief's place: what
 * is asked, what is remembered, and what the page says when it fails.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { asksForTile } from "./charts.js";
import { TODAY } from "./date.js";
import {
  PLAN,
  act,
  answerOf,
  answered,
  becomesTrue,
  exampleFile,
  goTo,
  headline,
  hold,
  importAs,
  kept,
  open,
  tap,
} from "./pilot.js";

const USER = "skydemonconnect.planner.simbrief-user";

/** The browser's own word of an answer that is no 200, or of none. */
const FAILED = /Failed to load resource|^\d+ for https:|^asked |access control/;

/** Tests with what comes from SimBrief set in the test, and what was asked. */
function simbriefTest(name, options, fn) {
  const simbrief = { asked: [], answer: () => null };
  browserTest(
    name,
    {
      ...options,
      answer: (request) => {
        // The chart of the plan's map is none of SimBrief's.
        if (asksForTile(request)) {
          return null;
        }
        simbrief.asked.push(request);
        return simbrief.answer(request);
      },
    },
    ({ page, url }) => {
      simbrief.asked = [];
      simbrief.answer = () => answerOf(PLAN);
      return fn({ page, url, simbrief });
    },
  );
}

/**
 * Waits until SimBrief was asked so many times in all: the page says that it
 * asks before the test hears of it.
 */
async function asks(simbrief, times) {
  await becomesTrue(() => simbrief.asked.length >= times);
  assert.equal(simbrief.asked.length, times);
}

const said = (page) => page.locator(".said");

simbriefTest(
  "a plan is asked for once, plainly, and opened",
  {},
  async ({ page, url, simbrief }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await headline(page).getByText("EDKB").waitFor();
    assert.equal(simbrief.asked.length, 1);
    const [request] = simbrief.asked;
    assert.equal(request.method(), "GET");
    const asked = new URL(request.url());
    assert.equal(asked.host, "www.simbrief.com");
    assert.equal(asked.searchParams.get("username"), "pilot");
    const headers = await request.allHeaders();
    assert.equal(headers.accept, "application/json");
    assert.equal(headers.referer, undefined);
    assert.equal(headers.cookie, undefined);
  },
);

simbriefTest(
  "what was wrong with a file is said no more once SimBrief is asked",
  {},
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, {
      name: "notes.flightplan",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("no plan"),
    });
    const wrong = page.locator("#main").getByText("notes.flightplan");
    await wrong.waitFor();
    await tap(page, "import");
    await page.locator("#simbrief-remember").waitFor();
    assert.equal(await wrong.count(), 0);
  },
);

simbriefTest(
  "the user is remembered as ticked, and then not asked for again",
  {},
  async ({ page, url, simbrief }) => {
    await page.goto(url);
    await tap(page, "import");
    await page.locator("#simbrief-remember").uncheck();
    await importAs(page, "pilot");
    await headline(page).getByText("EDKB").waitFor();
    assert.equal((await kept(page)).browser[USER], undefined);

    // This tab still knows them.
    await tap(page, "import");
    await page.waitForFunction(() => !document.querySelector(".ask"));
    assert.equal(simbrief.asked.length, 2);

    const other = await page.context().newPage();
    await other.goto(url);
    await tap(other, "import");
    await importAs(other, "123456");
    await headline(other).getByText("EDKB").waitFor();
    assert.equal((await kept(other)).browser[USER], '"123456"');
    assert.equal(
      new URL(simbrief.asked[2].url()).searchParams.get("userid"),
      "123456",
    );
  },
);

const SIMBRIEF = "internal/simbrief/testdata/";

simbriefTest(
  "each failure says what it is, with a way on",
  { wrong: FAILED },
  async ({ page, url, simbrief }) => {
    await page.goto(url);
    await tap(page, "import");
    const fails = async (answer, text, isFile = true) => {
      simbrief.answer = () => answer;
      const { length } = simbrief.asked;
      await tap(page, "import-go");
      await said(page).getByText(text).waitFor();
      assert.equal(simbrief.asked.length, length + 1);
      // The plan can come as a file, where there is one.
      const { length: files } = await page
        .locator('[data-do="import-file"]')
        .all();
      assert.equal(files, isFile ? 1 : 0);
      assert.ok(await act(page, "import-go").isEnabled());
    };
    await page.locator("#simbrief-user").fill("pilot");
    await fails(
      await answerOf(SIMBRIEF + "unknown-user.json", 400),
      "SimBrief doesn't know pilot.",
      false,
    );
    // A user SimBrief doesn't know isn't remembered.
    assert.equal((await kept(page)).browser[USER], undefined);
    await fails(
      await answerOf(SIMBRIEF + "no-plan.json", 400),
      "SimBrief has no plan of pilot yet.",
      false,
    );
    assert.equal((await kept(page)).browser[USER], '"pilot"');
    await fails(answered("busy", 503), "SimBrief refused.");
    await fails(answered("<html>", 200), "SimBrief's plan can't be read.");
    await fails(null, "SimBrief can't be reached from this page.");
    // The address the pilot opens themselves is the one asked.
    assert.equal(
      await act(page, "import-address").getAttribute("href"),
      simbrief.asked.at(-1).url(),
    );

    // One who gives up can still open their files.
    await open(page, "EDKB-EDFE.flightplan");
    await headline(page).getByText("EDKB").waitFor();
  },
);

simbriefTest(
  "a user name that can't be one isn't asked for",
  {},
  async ({ page, url, simbrief }) => {
    await page.goto(url);
    await tap(page, "import");
    await tap(page, "import-go");
    await said(page).getByText("Type your SimBrief user name first.").waitFor();
    await importAs(page, "a b/c");
    await said(page).getByText("can't be a SimBrief user name").waitFor();
    assert.equal(simbrief.asked.length, 0);
  },
);

simbriefTest(
  "one at a time, until the pilot stops it, or it takes too long",
  { wrong: FAILED },
  async ({ page, url, simbrief }) => {
    await page.clock.install({ time: TODAY });
    await page.goto(url);
    await page.waitForFunction(() => "planner" in globalThis);
    simbrief.answer = () => new Promise(() => {});
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.getByText("Asking SimBrief for pilot").waitFor();
    await asks(simbrief, 1);
    await tap(page, "import-stop");
    await page.locator("#simbrief-user").waitFor();

    await tap(page, "import-go");
    await page.getByText("Asking SimBrief for pilot").waitFor();
    await asks(simbrief, 2);
    await page.clock.runFor(21_000);
    await said(page).getByText("SimBrief doesn't answer.").waitFor();
    assert.equal(simbrief.asked.length, 2);

    // Closed, it doesn't wait on the start page, which has a place for it.
    await tap(page, "close");
    await page.locator(".brand").click();
    await headline(page).getByText("Plan and compare").waitFor();
    assert.equal(await said(page).count(), 0);
    assert.ok(await act(page, "import").isVisible());
  },
);

simbriefTest(
  "a file picked where an import failed ends that, be it a wrong one",
  { wrong: FAILED },
  async ({ page, url, simbrief }) => {
    simbrief.answer = () => null;
    await page.goto(url);
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    await tap(page, "import");
    await importAs(page, "pilot");
    await said(page).waitFor();
    const chooser = page.waitForEvent("filechooser");
    await tap(page, "import-file");
    await (
      await chooser
    ).setFiles({ name: "a.txt", mimeType: "", buffer: Buffer.from("a") });
    await page.locator(".told").getByText("a.txt").waitFor();
    await page.locator(".brand").click();
    await headline(page).getByText("Plan and compare").waitFor();
    assert.equal(await said(page).count(), 0);
  },
);

simbriefTest(
  "Plan doesn't say that nothing is open while SimBrief is asked",
  {},
  async ({ page, url, simbrief }) => {
    let answer;
    simbrief.answer = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    const asking = page.getByText("Asking SimBrief for pilot");
    await asking.waitFor();
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    await goTo(page, "plan");
    await asking.waitFor();
    assert.equal(await page.locator(".told").count(), 0);
    await asks(simbrief, 1);
    answer(await answerOf(PLAN));
    await page.locator(".facts").waitFor();
  },
);

simbriefTest(
  "stopped before the Go part is there, SimBrief isn't asked",
  {},
  async ({ page, url, simbrief }) => {
    const release = await hold(page, "planner.wasm");
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "pilot");
    await tap(page, "import-stop");
    await importAs(page, "other");
    release();
    await headline(page).getByText("EDKB").waitFor();
    assert.deepEqual(
      simbrief.asked.map((to) =>
        new URL(to.url()).searchParams.get("username"),
      ),
      ["other"],
    );
  },
);

simbriefTest(
  "a user forgotten is asked for again, one of this tab alone too",
  {},
  async ({ page, url, simbrief }) => {
    for (const isKept of [true, false]) {
      await page.goto(url);
      await tap(page, "import");
      await page.locator("#simbrief-remember").setChecked(isKept);
      await importAs(page, "pilot");
      await headline(page).getByText("EDKB").waitFor();
      const { length } = simbrief.asked;

      await goTo(page, "aircraft");
      const user = page.locator("li, p, div").getByText("SimBrief user name");
      await user.getByText("pilot").first().waitFor();
      assert.equal(
        await page.getByText("until you close this tab").count(),
        isKept ? 0 : 1,
      );
      await tap(page, "forget-user");
      assert.equal(await user.count(), 0);
      const { tab, browser } = await kept(page);
      assert.deepEqual([tab[USER], browser[USER]], [undefined, undefined]);

      await tap(page, "import");
      await page.locator("#simbrief-user").waitFor();
      assert.equal(simbrief.asked.length, length);
    }
  },
);

simbriefTest(
  "asked for on the aircraft page, that stays, and Back leads on",
  {},
  async ({ page, url }) => {
    await page.goto(url);
    await goTo(page, "aircraft");
    await headline(page).getByText("No aircraft yet").waitFor();
    const length = () => page.evaluate(() => history.length);
    const before = await length();
    await tap(page, "import");
    await importAs(page, "pilot");
    await page.locator(".air-head").waitFor();
    // One more only for the sheet that asked, which Back passes.
    assert.equal(await length(), before + 1);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.goBack();
    await headline(page).getByText("Your flights").waitFor();
  },
);

simbriefTest(
  "without a connection nothing is asked",
  { wrong: /ERR_INTERNET_DISCONNECTED/ },
  async ({ page, url, simbrief }) => {
    await page.goto(url);
    await page.waitForFunction(() => "planner" in globalThis);
    await page.context().setOffline(true);
    await tap(page, "import");
    await importAs(page, "pilot");
    await said(page).getByText("No connection.").waitFor();
    assert.equal(simbrief.asked.length, 0);
  },
);

browserTest(
  "a plan saved as a file opens as one asked for",
  {},
  async ({ page, url }) => {
    await page.goto(url);
    const { body } = await answerOf(PLAN);
    const file = await exampleFile("EDKB-EDFE.flightplan");
    await open(page, { ...file, name: "plan.json", buffer: body });
    await headline(page).getByText("EDKB").waitFor();
  },
);
