/**
 * The sheet a flight is sent and filed from: the link, which another page
 * opens as the flight it is, with who is told before, VATSIM's form, the ICAO
 * flight plan and the route for Navigraph Charts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { filesOf } from "../page/link.js";
import { qrOf } from "../page/qr.js";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  aircraftStored,
  answerOf,
  answers,
  changed,
  fakeClipboard,
  flightsKept,
  headline,
  importAs,
  load,
  open,
  row,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { follow } from "./linked.js";
import { faults } from "./measures.js";
import { linkTo } from "./zip.js";

const ROUTE = "EDKB-EDFE.flightplan";
const BACK = "EDFE-EDKB.flightplan";
const IFR = "internal/simbrief/testdata/ofp-ifr.json";

/** The first waypoint of the route, with a made-up name. */
const NAMES = {
  name: "EDKB-EDFE.gpx",
  buffer: Buffer.from(
    `<gpx creator="SkyDemon"><rte><rtept lat="50.69699" lon="7.30908"><name>Rheinbogen Unkel</name></rtept></rte></gpx>`,
  ),
};

const sheet = (page) => page.locator(".sending");
const copied = (page) => page.evaluate(() => globalThis.copied);
const title = (page, text = "EDKB-EDFE") =>
  headline(page).getByText(text, { exact: true }).waitFor();
/** A flight of the trip, to go to. */
const chip = (page, text) => page.locator(".leg").filter({ hasText: text });

/** Has the page keep what it gives the share sheet, see shared. */
const fakeShare = (page) =>
  page.addInitScript(() => {
    navigator.share = async (given) => {
      globalThis.shared = given;
    };
  });
const shared = async (page) => {
  await tap(page, "share-link");
  return page.evaluate(() => globalThis.shared);
};
const both = (page) => textOf(page.locator(".both"));

/** The modules of a QR code by its drawing, without the light around it. */
const drawnIn = (code) =>
  code.evaluate((element) => {
    const side = element.viewBox.baseVal.width;
    const path = element.querySelector("path");
    const isDark = (x, y) => path.isPointInFill({ x: x + 4.5, y: y + 4.5 });
    return Array.from({ length: side - 8 }, (_, y) =>
      Array.from({ length: side - 8 }, (_, x) => isDark(x, y)),
    );
  });

/** Opens the sheet by its button, of which only one is there. */
async function openSheet(page) {
  await tap(page, "send");
  await sheet(page).waitFor();
}

browserTest(
  "a flight sent as a link opens elsewhere as it was picked",
  PHONE,
  async ({ page, url }) => {
    await fakeShare(page);
    const named = await changed(ROUTE, (text) => load("Pilot", 91)(text));
    await page.goto(url + linkTo([named, NAMES]));
    await title(page);
    await row(page, "6,500 ft").click();
    await settled(page);
    const mine = await answers(page);
    const legs = await textOf(page.locator(".legs"));

    await openSheet(page);
    assert.equal(
      await textOf(page.locator(".seen")),
      "Whoever has the link sees the flight, with: " +
        "D-EXXX Pilot 91 kg Front Passenger 78 kg Baggage 12 kg",
    );
    const sent = await shared(page);
    assert.equal(sent.title, "EDKB-EDFE");
    assert.ok(sent.url.startsWith(url + "#open="), sent.url);
    assert.match(sent.url.slice(url.length), /^#open=[\w-]+$/);

    // Another tab has nothing of this one.
    const other = await page.context().newPage();
    await other.goto(sent.url);
    await title(other);
    await settled(other);
    assert.equal(await textOf(other.locator(".legs")), legs);
    assert.ok(legs.includes("Rheinbogen Unkel"), legs);
    // What was picked there is as planned here.
    const figures = (text) =>
      [
        "Time \\d+ min",
        "Left at landing [\\d.]+ L",
        "Takeoff weight [\\d,]+ kg",
      ].map((words) => text.match(new RegExp(words))?.[0] ?? words);
    assert.equal(figures(mine)[0], "Time 42 min");
    assert.deepEqual(figures(await answers(other)), figures(mine));
    await other.close();
  },
);

browserTest(
  "the route alone goes as a link and a QR code, without people or aircraft",
  PC,
  async ({ page, url }) => {
    await fakeClipboard(page);
    await page.goto(url);
    await open(page, ROUTE);
    await title(page);
    await aircraftStored(page, "D-EXXX");
    await row(page, "6,500 ft").click();
    await settled(page);

    await openSheet(page);
    await tap(page, "copy-route");
    await act(page, "copy-route").getByText("Route link copied").waitFor();
    const link = (await copied(page)).at(-1);
    assert.match(
      link.slice(url.length),
      /^#route=EDKB\/N0\d{3}A065_504149N0071833E_502703N0074818E_500317N0083236E_EDFE$/,
    );
    const code = sheet(page).getByRole("img", { name: /^QR code/ });
    assert.deepEqual(await drawnIn(code), qrOf(link));

    // Whoever has it opens it in an aircraft of theirs, by a tap.
    const other = await page.context().newPage();
    await other.goto(link);
    assert.equal(new URL(other.url()).hash, "");
    const field = other.locator("#paste-text");
    await field.waitFor();
    await other.getByText(/^EDKB → 504149N.* → EDFE, 74\sNM$/).waitFor();
    assert.match(await field.inputValue(), /^EDKB\/N0\d{3}A065 504149N/);
    await settled(other);
    assert.deepEqual(await faults(other), []);
    await flightsKept(other, 1);
    await tap(other, "paste");
    await title(other);
    await settled(other);
    assert.match(await textOf(other.locator(".legs")), / Waypoint 6,500 /);
    await other.close();
  },
);

browserTest(
  "a route in a link is there without an aircraft, and comes while the page is open",
  PHONE,
  async ({ page, url }) => {
    await fakeShare(page);
    await page.goto(url + "#route=EDKB_EDFE");
    await page
      .getByText(/^Bonn-Hangelar → Frankfurt-Egelsbach, 74\sNM$/)
      .waitFor();
    await act(page, "paste-aircraft").waitFor();
    await settled(page);
    assert.deepEqual(await faults(page), []);

    await open(page, ROUTE);
    await title(page);
    await openSheet(page);
    await tap(page, "share-route");
    const { url: link, title: name } = await page.evaluate(
      () => globalThis.shared,
    );
    assert.equal(name, "EDKB to EDFE");
    assert.match(link.slice(url.length), /^#route=EDKB\/N0\d{3}A045_5/);
    // A phone needs no code of its own.
    assert.equal(await sheet(page).locator(".code").count(), 0);

    await follow(page, new URL(link).hash);
    const field = page.locator("#paste-text");
    await page.getByText(/^EDKB → 504149N.* → EDFE, 74\sNM$/).waitFor();
    assert.match(await field.inputValue(), /^EDKB\/N0/);
    assert.equal(await sheet(page).count(), 0);
  },
);

browserTest(
  "a trip sent as a link opens elsewhere with all its flights, on the one shown",
  PHONE,
  async ({ page, url }) => {
    await fakeShare(page);
    await page.goto(url);
    await open(page, ROUTE, BACK);
    await title(page);
    await row(page, "6,500 ft").click();
    await chip(page, "EDFE-EDKB").click();
    await title(page, "EDFE-EDKB");
    await settled(page);

    await openSheet(page);
    assert.match(
      await textOf(page.locator(".seen")),
      /^Whoever has the link sees both flights, with: D-EXXX Pilot 80 kg /,
    );
    assert.equal(
      await textOf(act(page, "share-link")),
      "Send as a link 2 flights",
    );
    await sheet(page).getByText("Flight plan of EDFE-EDKB").waitFor();
    await sheet(page).getByText("Route of EDFE-EDKB").waitFor();
    const sent = await shared(page);
    assert.equal(sent.title, "EDKB-EDFE-EDKB");
    await tap(page, "close");

    const other = await page.context().newPage();
    await other.goto(sent.url);
    await title(other, "EDFE-EDKB");
    await settled(other);
    assert.equal(await both(other), await both(page));
    assert.match(await both(other), /^Both: /);

    // Tapped again, it goes back to that flight.
    await chip(other, "EDKB-EDFE").click();
    await title(other);
    await follow(other, new URL(sent.url).hash);
    await title(other, "EDFE-EDKB");
    await other.close();
  },
);

browserTest(
  "of a trip too long for a link the flight shown is sent, and said to be",
  PHONE,
  async ({ page, url }) => {
    await fakeShare(page);
    // What no zip gets any smaller.
    let noise = "";
    for (let i = 0; i < 200; i++) {
      noise += createHash("sha256").update(String(i)).digest("base64");
    }
    const long = await changed(BACK, (text) =>
      text.replace("</PrimaryRoute>", `<Notes>${noise}</Notes>$&`),
    );
    await page.goto(url);
    await open(page, ROUTE, long);
    await title(page);
    await openSheet(page);
    await sheet(page)
      .getByText("Only EDKB-EDFE: the 2 flights can't go in one link.")
      .waitFor();
    assert.equal(await textOf(act(page, "share-link")), "Send as a link");
    const sent = await shared(page);
    assert.equal(sent.title, "EDKB-EDFE");
    assert.ok(sent.url.length < 8192, String(sent.url.length));
    assert.deepEqual(
      filesOf(new URL(sent.url).hash)
        .map(({ name }) => name)
        .filter((name) => name.endsWith(".flightplan")),
      [ROUTE],
    );
  },
);

browserTest(
  "a link the share sheet doesn't take is copied, one it is closed on isn't",
  PHONE,
  async ({ page, url }) => {
    await fakeClipboard(page);
    await page.addInitScript(() => {
      navigator.share = async () => {
        throw new DOMException("no", globalThis.why);
      };
    });
    await page.goto(url);
    await open(page, ROUTE);
    await title(page);
    await openSheet(page);
    const share = async (why) => {
      await page.evaluate((why) => (globalThis.why = why), why);
      await tap(page, "share-link");
      await settled(page);
    };
    await share("AbortError");
    assert.deepEqual(await copied(page), []);
    await act(page, "copy-link").getByText("Copy the link").waitFor();
    await share("NotAllowedError");
    await act(page, "copy-link").getByText("Link copied 12:00Z").waitFor();
    assert.match((await copied(page)).join(), /#open=[\w-]+$/);
  },
);

browserTest(
  "the link and the flight plan are copied, VATSIM's form and Charts are links",
  PC,
  async ({ page, url }) => {
    await fakeClipboard(page);
    await page.goto(url);
    await open(page, ROUTE, CESSNA);
    await title(page);
    await openSheet(page);
    assert.equal(await act(page, "share-link").count(), 0);

    await tap(page, "copy-link");
    await act(page, "copy-link").getByText("Link copied 12:00Z").waitFor();
    await tap(page, "copy-plan");
    await act(page, "copy-plan")
      .getByText("type in endurance 3 h 36 min and 2 aboard")
      .waitFor();
    const [link, plan] = await copied(page);
    assert.equal(await sheet(page).getByText("Charts may not").count(), 0);
    const charts = act(page, "charts");
    await charts.getByText("Open in Navigraph Charts").waitFor();
    const flight = new URL(await charts.getAttribute("href"));
    assert.equal(
      flight.origin + flight.pathname,
      "https://charts.navigraph.com/flights/import",
    );
    assert.deepEqual(Object.fromEntries(flight.searchParams), {
      cruisingAltitude: "4500",
      route:
        "EDKB DCT 504149N0071833E DCT 502703N0074818E DCT 500317N0083236E DCT EDFE",
      rules: "VFR",
    });
    assert.equal(await charts.getAttribute("target"), "_blank");
    assert.match(await charts.getAttribute("rel"), /noreferrer/);
    assert.ok(link.startsWith(url + "#open="), link);
    assert.equal(
      plan,
      `(FPL-DEXXX-VG
-DA40/L-SDGLOVY/S
-EDKB1220
-N0115VFR DCT 5042N00719E DCT 5027N00748E DCT 5003N00833E
-EDFE0041
-DOF/261201 REG/DEXXX)`,
    );

    const vatsim = act(page, "vatsim");
    await vatsim.getByText("leaves 12:20Z").waitFor();
    const form = new URL(await vatsim.getAttribute("href"));
    assert.equal(form.origin, "https://my.vatsim.net");
    assert.equal(form.searchParams.get("altitude"), "4500");
    assert.equal(
      form.searchParams.get("raw"),
      plan.replace(/ DCT 50.*/, " DCT"),
    );
    assert.equal(await vatsim.getAttribute("target"), "_blank");
    assert.match(await vatsim.getAttribute("rel"), /noreferrer/);

    // What the browser refuses is said, and nothing is said to be copied.
    await page.evaluate(() => {
      globalThis.refuses = true;
    });
    await tap(page, "copy-link");
    await sheet(page).getByText("Not copied").waitFor();

    // The sheet begins anew, and the focus is where it was opened.
    await tap(page, "close");
    assert.equal(await sheet(page).count(), 0);
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.do),
      "send",
    );
    await openSheet(page);
    await act(page, "copy-link").getByText("Copy the link").waitFor();
    assert.equal(await sheet(page).getByText("Not copied").count(), 0);
  },
);

browserTest(
  "a flight without a registration is sent, but not filed",
  PHONE,
  async ({ page, url }) => {
    const bare = await changed(ROUTE, (text) => text.replaceAll("D-EXXX", ""));
    await page.goto(url);
    await open(page, bare);
    await title(page);
    await openSheet(page);
    await sheet(page)
      .getByText("It needs the aircraft's registration")
      .waitFor();
    assert.equal(await act(page, "vatsim").count(), 0);
    assert.equal(await act(page, "copy-plan").count(), 0);
    // On a phone it goes to Charts' app, and leaves no empty tab behind.
    const charts = act(page, "charts");
    await charts.getByText("its app").waitFor();
    assert.match(
      await charts.getAttribute("href"),
      /^navigraph-charts:\/\/flights\/import\?route=EDKB%20DCT%20/,
    );
    assert.equal(await charts.getAttribute("target"), null);
    assert.equal(await textOf(page.locator(".seen li").first()), "Pilot 80 kg");

    // Where the app doesn't open there is the browser, until one does.
    await page.evaluate(() => {
      document.addEventListener("click", (event) => event.preventDefault());
    });
    const inBrowser = sheet(page).getByText("Open it in the browser");
    assert.equal(await inBrowser.count(), 0);
    await tap(page, "charts");
    await inBrowser.waitFor();
    assert.match(
      await inBrowser.getAttribute("href"),
      /^https:\/\/charts\.navigraph\.com\/flights\/import\?route=/,
    );
    const leave = () =>
      page.evaluate(() =>
        document.dispatchEvent(new globalThis.Event("visibilitychange")),
      );
    await leave();
    await inBrowser.waitFor({ state: "detached" });
    await tap(page, "charts");
    await leave();
    await page.waitForTimeout(2500);
    assert.equal(await inBrowser.count(), 0);
  },
);

browserTest(
  "a route from a field without a code goes to Charts, and is said to be one",
  PHONE,
  async ({ page, url }) => {
    const field = await changed(ROUTE, (text) =>
      text.replace(/Start="[^"]*"/, 'Start="N503000.00 E0073500.00"'),
    );
    await page.goto(url);
    await open(page, field);
    await page.locator(".facts").waitFor();
    await openSheet(page);
    await sheet(page).getByText("an end has no code").waitFor();
    assert.match(
      await act(page, "charts").getAttribute("href"),
      /\?route=503000N0073500E%20DCT%20.*%20EDFE&/,
    );
  },
);

browserTest(
  "a SimBrief plan says what its flight plan here is without",
  { ...PC, answer: () => answerOf(IFR) },
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "import");
    await importAs(page, "someone");
    await page.locator(".facts").waitFor();
    await openSheet(page);
    // Nor is there anybody or anything in it to warn of.
    assert.equal(await page.locator(".seen").count(), 0);
    await sheet(page).getByText("without the aircraft's figures").waitFor();
    await sheet(page).getByText("Not known: wake category (L)").waitFor();
    await sheet(page).getByText("SimBrief's own prefile has these").waitFor();
    await sheet(page).getByText("own SimBrief import has these").waitFor();
  },
);
