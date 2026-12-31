/**
 * Files in the page's address, as an iPhone's or iPad's share sheet opens
 * them by the Shortcut of docs/web.md. How they are read is in link.test.js.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  PHONE,
  changed,
  exampleFile,
  headline,
  settled,
  textOf,
} from "./pilot.js";
import { linkTo } from "./zip.js";

const ROUTE = "EDKB-EDFE.flightplan";
const BACK = "EDFE-EDKB.flightplan";

/** The first waypoint of the route, with a made-up name. */
const NAMES = {
  name: "EDKB-EDFE.gpx",
  buffer: Buffer.from(
    `<?xml version="1.0" encoding="utf-8"?>
<gpx version="1.1" creator="SkyDemon for iPhone" xmlns="http://www.topografix.com/GPX/1/1"><rte><rtept lat="50.69699" lon="7.30908"><name>Rheinbogen Unkel</name></rtept></rte></gpx>`,
  ),
};

const hash = (page) => page.evaluate(() => location.hash);
const title = (page, text) => headline(page).getByText(text).waitFor();

browserTest(
  "a link with a route and its names opens them, once",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await exampleFile(ROUTE), NAMES]));
    await title(page, "EDKB-EDFE");
    await page.locator(".legs").getByText("Rheinbogen Unkel").waitFor();
    assert.equal(await hash(page), "#plan");

    // Neither a step back nor a reload has the files in the address again.
    await page.goBack();
    await page.locator("#main .start").waitFor();
    assert.equal(await hash(page), "");
    await page.goForward();
    await title(page, "EDKB-EDFE");
    await page.reload();
    await title(page, "EDKB-EDFE");
    assert.equal(await hash(page), "#plan");
  },
);

browserTest(
  "a link opens in a page that is open already, a new version too",
  PHONE,
  async ({ page, url }) => {
    const follow = (link) =>
      page.evaluate((to) => {
        location.hash = to;
      }, link);
    await page.goto(url + linkTo([await exampleFile(ROUTE)]));
    await title(page, "EDKB-EDFE");
    await settled(page);

    await follow(linkTo([await exampleFile(BACK)]));
    await title(page, "EDFE-EDKB");
    assert.equal(await hash(page), "#plan");
    await page.goBack();
    await title(page, "EDKB-EDFE");

    const newer = await changed(ROUTE, (text) => text + "\n");
    await follow(linkTo([newer]));
    await page.locator(".told").getByText("is the new one now").waitFor();
    await title(page, "EDKB-EDFE");
  },
);

browserTest(
  "a link that isn't whole says so, and what to do",
  PHONE,
  async ({ page, url }) => {
    const link = linkTo([await exampleFile(ROUTE)]).replaceAll(/[+/]/g, "_");
    await page.goto(url + link.slice(0, 200));
    const told = page.getByRole("alert").getByText("can't be read");
    await told.waitFor();
    await settled(page);
    assert.match(
      await textOf(page.locator(".told")),
      /^The files in this link can't be read\. It was cut short or changed on its way \(194 characters\)\. Save them/,
    );
    assert.equal(await hash(page), "");

    for (const none of ["#open=", linkTo([])]) {
      await page.goto("about:blank");
      await page.goto(url + none);
      const nothing = "No files came with this link.";
      await page.locator(".told").getByText(nothing).waitFor();
    }
  },
);

browserTest(
  "a cut link of a Shortcut without all steps says which it needs",
  PHONE,
  async ({ page, url }) => {
    const link = linkTo([await exampleFile(ROUTE)]);
    const cut = link.slice(0, link.lastIndexOf("/"));
    assert.match(cut, /[+/]/);
    await page.goto(url + cut);
    await page.getByRole("alert").getByText("can't be read").waitFor();
    await settled(page);
    assert.match(
      await textOf(page.locator(".told")),
      /cut short or changed on its way \([\d,]+ characters\)\. Your shortcut needs its steps Replace Text and URL\./,
    );
    const steps = page.getByRole("link", { name: "Show the steps" });
    assert.match(
      await steps.getAttribute("href"),
      /\/docs\/web\.md#from-the-share-sheet$/,
    );
  },
);
