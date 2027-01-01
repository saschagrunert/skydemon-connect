/**
 * The page in Firefox, whose engine is neither Chromium's nor WebKit's: that
 * it starts there, opens files and links, plans, draws and saves a file. The
 * other tests are about what the page does, in the two browsers pilots use
 * most: all of them a third time would say little more than these.
 */
import assert from "node:assert/strict";
import { after } from "../page/pace.js";
import { withAirspace } from "./airspaces.js";
import { DIR, browserTest } from "./browsers.js";
import {
  DA40,
  PC,
  act,
  answers,
  awake,
  becomesTrue,
  exampleFile,
  flightsKept,
  headline,
  onDevice,
  open,
  row,
  savedBy,
  tap,
  tappable,
} from "./pilot.js";
import { serve } from "./serve.js";
import { linkTo } from "./zip.js";

const FIREFOX = {
  ...PC,
  only: "firefox",
  // Firefox warns so of its own DecompressionStream, which ungzips the ground
  // on the plan's page: also of one alone, without the page. What comes of it
  // is whole.
  wrong: /execution of microtasks on this page was reordered/,
};

browserTest(
  "the example is planned, and a pick is drawn and counted",
  FIREFOX,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await tap(page, "example");
    await page.locator(".src").getByText("An example").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
    assert.match(await answers(page), /41 min.*46\.9 L.*1,050 kg/);
    assert.ok((await page.locator(".hero svg path").count()) > 0);
    await row(page, "7,500 ft").click();
    await act(page, "undo").waitFor();
    assert.match(await answers(page), /43 min/);

    // Back closes a sheet, and the next one leaves the flight.
    await tap(page, "rate");
    await page.locator("dialog[open]").waitFor();
    await page.goBack();
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
  },
);

/** Has the last of the page's styles come, where a test holds it back. */
let comeStyle = () => {};

browserTest(
  "a link opens once the page's styles came, however late",
  {
    ...FIREFOX,
    from() {
      const rest = new Promise((resolve) => {
        comeStyle = resolve;
      });
      return serve(DIR, 0, { name: "aircraft.css", rest });
    },
  },
  async ({ page, url }) => {
    const planner = page.waitForResponse(/planner\.wasm/);
    await page.goto(url + linkTo([await exampleFile("EDKB-EDFE.flightplan")]), {
      waitUntil: "commit",
    });
    await (await planner).finished();
    // Time to open the flight. Where the page measures it without its styles
    // Firefox warns, which fails the test.
    await after(1500);
    comeStyle();
    await headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();
  },
);

browserTest(
  "a pilot's own files open, and what is picked is saved for SkyDemon",
  FIREFOX,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, "EDKB-EDFE.flightplan", DA40);
    await page.locator(".facts").waitFor();
    await row(page, "6,500 ft").click();
    const { name, text } = await savedBy(page, () => tap(page, "new-file"));
    assert.match(name, /\.flightplan$/);
    assert.match(text, /6500/);
  },
);

browserTest(
  "a link opens and keeps nothing before Keep, and a second one asks",
  FIREFOX,
  async ({ page, url }) => {
    const linked = page.locator(".told.linked");
    const way = (name) => linked.getByRole("button", { name }).click();
    const title = (text) => headline(page).getByText(text).waitFor();
    await page.goto(url + linkTo([await exampleFile("EDKB-EDFE.flightplan")]));
    await title("EDKB-EDFE");
    await linked.getByText("isn't kept").waitFor();
    // In the page that is open: the browser tells it of that alone.
    await page.goto(url + linkTo([await exampleFile("EDFE-EDKB.flightplan")]));
    await linked.getByText("A link brings EDFE-EDKB").waitFor();
    await way("Open");
    await title("EDFE-EDKB");
    await page.reload();
    await title("EDFE-EDKB");
    const { local, rows } = await onDevice(page);
    assert.deepEqual([local, Object.values(rows).flat()], [[], []]);
    await way("Keep");
    await flightsKept(page, 1);
    await linked.waitFor({ state: "detached" });
  },
);

browserTest(
  "the airspace is drawn, and the profile opens large and looks closer",
  FIREFOX,
  async ({ page, url }) => {
    await withAirspace(page);
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await page.locator(".draw path.fd-space.fd-asks").first().waitFor();
    await tap(page, "profile");
    const way = page.locator(".fd-profile .fd-line");
    await way.waitFor();
    const wide = () =>
      way.evaluate((line) => line.getBoundingClientRect().width);
    await tappable(page);
    const whole = await wide();
    await page.locator(".fd-profile").hover();
    await page.mouse.wheel(0, -400);
    await becomesTrue(async () => (await wide()) > whole * 1.5);
    await tap(page, "close");
    await page.locator(".fd-profile").waitFor({ state: "hidden" });
  },
);
