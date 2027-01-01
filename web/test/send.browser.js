/**
 * The sheet a flight is sent and filed from: the link, which another page
 * opens as the flight it is, with who is told before, VATSIM's form and the
 * ICAO flight plan.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  PC,
  PHONE,
  act,
  answerOf,
  answers,
  changed,
  fakeClipboard,
  headline,
  importAs,
  load,
  open,
  row,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { linkTo } from "./zip.js";

const ROUTE = "EDKB-EDFE.flightplan";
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
const title = (page) =>
  headline(page).getByText("EDKB-EDFE", { exact: true }).waitFor();

/** Opens the sheet by its button, of which only one is there. */
async function openSheet(page) {
  await tap(page, "send");
  await sheet(page).waitFor();
}

browserTest(
  "a flight sent as a link opens elsewhere as it was picked",
  PHONE,
  async ({ page, url }) => {
    await page.addInitScript(() => {
      navigator.share = async (given) => {
        globalThis.shared = given;
      };
    });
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
    await tap(page, "share-link");
    const shared = await page.evaluate(() => globalThis.shared);
    assert.equal(shared.title, "EDKB-EDFE");
    assert.ok(shared.url.startsWith(url + "#open="), shared.url);
    assert.match(shared.url.slice(url.length), /^#open=[\w-]+$/);

    // Another tab has nothing of this one.
    const other = await page.context().newPage();
    await other.goto(shared.url);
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
  "the link and the ICAO flight plan are copied, and VATSIM's form is a link",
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
    assert.equal(await textOf(page.locator(".seen li").first()), "Pilot 80 kg");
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
  },
);
