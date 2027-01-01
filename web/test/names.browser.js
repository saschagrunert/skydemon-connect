/**
 * The names of a route's points, which SkyDemon's .flightplan hasn't: the
 * page takes them from the other files SkyDemon exports, keeps them on the
 * device, and says once how to get them.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import places from "../../cmd/web/jstest/places.js";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  allOf,
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  act,
  answerOf,
  changed,
  drop,
  goTo,
  headline,
  kept,
  open,
  settled,
  tap,
  textOf,
  forgetAll,
} from "./pilot.js";

const ROUTE = "Plauen - Zwickau.flightplan";
const THERE = "EDKB-EDFE.flightplan";

/** A route of the tests, that over a town, a reporting point and a town. */
const route = async (name = ROUTE) => ({
  name,
  mimeType: "",
  buffer: await readFile(
    new URL(
      "../../internal/flightplan/testdata/" + encodeURIComponent(name),
      import.meta.url,
    ),
  ),
});

/** A .gpx as SkyDemon writes one, over points of [lat, lon, name, sym]. */
const gpx = (...points) => ({
  name: "Plauen - Zwickau.gpx",
  mimeType: "",
  buffer: Buffer.from(
    `<?xml version="1.0" encoding="utf-8"?>
<gpx version="1.1" creator="SkyDemon for iPhone" xmlns="http://www.topografix.com/GPX/1/1"><rte><name>Plauen - Zwickau</name>${points
      .map(
        ([lat, lon, name, sym]) =>
          `<rtept lat="${lat}" lon="${lon}"><name>${name}</name><sym>${sym}</sym></rtept>`,
      )
      .join("")}</rte></gpx>`,
  ),
});

/** Made-up names for the three. */
const MILL = [50.621667, 12.303333, "Mühlwiese an der Probe", ""];
const FIX = [50.663889, 12.352778, "", "ECHOX"];
const NEUAU = [50.73, 12.375, "Neuau", ""];

/** The ends of the example's flight, and made-up names for its waypoints. */
const BONN = [50.76876, 7.16393, "Bonn-Hangelar", "EDKB"];
const EGELSBACH = [49.97192, 8.63034, "Frankfurt-Egelsbach", "EDFE"];
const RHINE = [50.69699, 7.30908, "Rheinbogen Unkel", ""];
const BEACON = [50.45089, 7.80507, "Probe VOR", "ABC"];
const FOREST = [50.05477, 8.54338, "", "ECHOX"];

/** What the table calls each point between the ends. */
const points = async (page) => {
  const rows = page.locator(".legs tbody td:first-child b");
  await rows.first().waitFor();
  return (await rows.allTextContents()).slice(1, -1);
};

const told = (page) => page.locator(".told");
const notice = (page) => textOf(told(page));
const hint = (page) =>
  page.locator(".log").getByText("Export the route as GPX, too.");

/** No names of towns come by themselves. */
const townless = (page) =>
  page.route("**/places.bin.gz", (request) =>
    request.fulfill({ status: 503, body: "" }),
  );

browserTest(
  "the .gpx of a route names its waypoints, also after a reload",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await open(page, await route());
    assert.deepEqual(await points(page), ["1", "2", "3"]);
    await hint(page).waitFor();

    // Some of them: what is missing can still be got.
    await open(page, gpx(MILL, NEUAU));
    await page.locator(".legs").getByText("Neuau").waitFor();
    assert.deepEqual(await points(page), [MILL[2], "2", "Neuau"]);
    assert.match(
      await notice(page),
      /^2 of 3 waypoints have a name now\. Close/,
    );
    assert.equal(await headline(page).textContent(), "Plauen - Zwickau");
    await hint(page).waitFor();

    await drop(page, gpx(FIX));
    await page.locator(".legs").getByText("ECHOX").waitFor();
    // That all have one is seen: nothing is said of it.
    assert.equal(await told(page).count(), 0);
    assert.equal(await hint(page).count(), 0);
    const drawn = page.locator(".draw svg text");
    await drawn.getByText("ECHOX", { exact: true }).first().waitFor();

    await page.reload();
    await page.locator(".legs").getByText("Neuau").waitFor();
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
    // A file of names isn't open: there is nothing to close.
    assert.equal(await page.locator(".leg").count(), 0);
  },
);

browserTest(
  "names opened before their route wait for it on a phone, and are forgotten with the rest",
  { ...PHONE, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await open(page, gpx(MILL, FIX, NEUAU));
    await page.locator(".told").waitFor();
    assert.match(
      await notice(page),
      /^Names of 3 points kept\. Now open the route itself, SkyDemon's \.flightplan\./,
    );
    assert.deepEqual(await faults(page, { touch: true }), []);
    // The page is where it was.
    assert.equal(await act(page, "example").count(), 1);
    assert.deepEqual(Object.keys((await kept(page)).browser), [
      "skydemonconnect.planner.names",
    ]);

    // In another tab, too.
    const other = await page.context().newPage();
    await townless(other);
    await other.goto(url);
    await open(other, await route());
    assert.deepEqual(await points(other), [MILL[2], "ECHOX", "Neuau"]);
    for (const width of [320, 360, 390, 744]) {
      await other.setViewportSize({ width, height: 844 });
      await settled(other);
      assert.deepEqual(await faults(other, { touch: true, cuts: true }), []);
    }

    await goTo(other, "aircraft");
    await forgetAll(other);
    await other.locator(".pane").getByText("names of waypoints").waitFor();
    await Promise.all([other.waitForEvent("load"), tap(other, "forget-yes")]);
    await headline(other).getByText("Plan and compare").waitFor();
    assert.deepEqual((await kept(other)).browser, {});
    await open(other, await route());
    assert.deepEqual(await points(other), ["1", "2", "3"]);
  },
);

browserTest(
  "a route and its names are opened together, in any order",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await open(page, gpx(MILL, FIX, NEUAU), await route());
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
    assert.equal(await told(page).count(), 0);

    await open(page, gpx([10, 10, "Elsewhere", ""]));
    const none = "None is a waypoint of a route open here.";
    await page.locator(".told").getByText(none).waitFor();
    assert.match(await notice(page), /^Name of 1 point kept\. /);

    await open(page, gpx([10, 10, "", ""]));
    await page
      .getByRole("alert")
      .getByText("No names of waypoints are in Plauen - Zwickau.gpx.")
      .waitFor();
  },
);

browserTest(
  "a browser that keeps nothing has the names until the page is closed",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.addInitScript(() => {
      Object.defineProperty(globalThis, "localStorage", {
        get() {
          throw new DOMException("no", "SecurityError");
        },
      });
    });
    await page.goto(url);
    await open(page, gpx(FIX));
    const until = ", until you close or reload this page.";
    await page
      .locator(".told")
      .getByText("Name of 1 point kept" + until)
      .waitFor();
    await open(page, await route());
    assert.deepEqual(await points(page), ["1", "ECHOX", "3"]);

    // Also those of the files before.
    await open(page, gpx(MILL, NEUAU));
    await page.locator(".legs").getByText("Neuau").waitFor();
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
    await page
      .locator(".told")
      .getByText("The waypoints have their names now" + until)
      .waitFor();
    await goTo(page, "aircraft");
    assert.match(
      await allOf(page.locator(".stored")),
      /but your distances, minima, runways, rates and powers and the names of waypoints only until you close or reload this page\./,
    );
  },
);

browserTest(
  "a browser without room for the names says so, and has them all the same",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await page.evaluate(() => {
      for (let letters = 2 ** 23; letters >= 1; letters = letters >> 1) {
        try {
          for (let i = 0; ; i++) {
            localStorage.setItem(`other.${letters}.${i}`, " ".repeat(letters));
          }
        } catch {
          // No more of them.
        }
      }
    });
    await open(page, await route(), gpx(MILL, FIX, NEUAU));
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
    assert.match(await notice(page), / now, until you close or reload this/);
    await open(page, gpx([10, 10, "Elsewhere", ""]));
    await page.locator(".told").getByText("Name of 1 point kept, ").waitFor();
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
  },
);

browserTest(
  "on a phone, too, the names are seen once their file is opened",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, THERE);
    assert.deepEqual(await points(page), ["1", "2", "3"]);

    // From the start page, too.
    await tap(page, "flights");
    await headline(page).getByText("Your flights").waitFor();
    await open(page, gpx(BONN, RHINE, BEACON, FOREST, EGELSBACH));
    await headline(page).getByText("EDKB").waitFor();
    assert.equal(await page.evaluate(() => location.hash), "#plan");
    assert.deepEqual(await points(page), [RHINE[2], "ABC", "ECHOX"]);
    assert.equal(await told(page).count(), 0);

    // Another route's file, from the same airfield: the wrong one.
    await tap(page, "flights");
    await open(page, gpx(BONN, [51, 7, "Elsewhere", ""]));
    await page
      .locator(".told")
      .getByText("None is a waypoint of a route open here.")
      .waitFor();
    await headline(page).getByText("Your flights").waitFor();
  },
);

browserTest(
  "names too long for their place are read in full at any width",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    const longest = "Funkmast am Segelflugplatz Donaudampf-Sued";
    await open(
      page,
      THERE,
      gpx(RHINE, BEACON, [...FOREST.slice(0, 2), longest]),
    );
    const rows = page.locator(".legs tbody tr");
    // How many of the two are cut in the table's first line.
    for (const [width, cut] of [
      [250, 0],
      [320, 2],
      [360, 2],
      [430, 2],
      [744, 1],
      [1440, 0],
    ]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      let below = 0;
      for (const one of await rows.all()) {
        const [isCut, text, isWhole] = await one.evaluate((row) => {
          const [name, more] = row.querySelectorAll("b, td:first-child > span");
          const { content } = getComputedStyle(more, "::before");
          return [
            name.scrollWidth > name.clientWidth,
            content === "none" ? "" : more.dataset.name,
            more.scrollWidth <= more.clientWidth,
          ];
        });
        const name = await one.locator("td:first-child > b").innerText();
        assert.equal(text, isCut ? name : "", `${name} at ${width} px`);
        assert.ok(isWhole, `below ${name} at ${width} px`);
        below += isCut ? 1 : 0;
      }
      assert.equal(below, cut, `at ${width} px`);
      // What is cut for the eye isn't for a screen reader.
      const read = await page.locator(".legs").ariaSnapshot();
      for (const name of ["Rheinbogen", "Funkmast"]) {
        const [cell] = new RegExp(`rowheader ".*${name}.*"`).exec(read);
        assert.equal(cell.split(name).length, 2, cell);
      }
      const all = await faults(page, { cuts: true });
      assert.deepEqual(all, [], `at ${width} px`);
    }

    // Nothing is cut on paper, nor needs a gap there.
    await page.setViewportSize({ width: 744, height: 844 });
    await page.locator(".legs .clipped").waitFor();
    await page.emulateMedia({ media: "print" });
    const gaps = await rows
      .locator("td:first-child > b")
      .evaluateAll((names) =>
        names.map((name) => getComputedStyle(name).marginRight),
      );
    assert.deepEqual([...new Set(gaps)], ["0px"]);
  },
);

browserTest(
  "the page says which names a file had, and for which route",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await open(page, THERE);

    // From the same airfield, but over none of its waypoints.
    await open(page, gpx(BONN, [51, 7, "Elsewhere", ""]));
    const none = "None is a waypoint of a route open here.";
    await page.locator(".told").getByText(none).waitFor();
    assert.match(await notice(page), /^Names of 2 points kept\./);
    assert.deepEqual(await points(page), ["1", "2", "3"]);
    await hint(page).waitFor();

    // SkyDemon has no name for one, and none was opened for the others.
    await open(page, gpx(BONN, [FOREST[0], FOREST[1], "", ""], EGELSBACH));
    await page.locator(".told").getByText("have no names yet.").waitFor();
    assert.match(
      await notice(page),
      /^The waypoints have no names yet\. Close$/,
    );
    await hint(page).waitFor();

    // Where it has names for the rest, there is none to get.
    const [lat, lon] = FOREST;
    await open(page, gpx(BONN, RHINE, BEACON, [lat, lon, "", ""], EGELSBACH));
    await page.locator(".legs").getByText(RHINE[2]).waitFor();
    assert.match(
      await notice(page),
      /^2 of 3 waypoints have a name now\. SkyDemon's file has none for the others\./,
    );
    assert.deepEqual(await points(page), [RHINE[2], "ABC", "3"]);
    assert.equal(await hint(page).count(), 0);
    await page.reload();
    await page.locator(".legs").getByText(RHINE[2]).waitFor();
    assert.equal(await hint(page).count(), 0);

    // Another flight is shown than the one the names are for.
    await open(page, await route());
    await headline(page).getByText("Plauen - Zwickau").waitFor();
    await open(page, gpx(FOREST));
    const its = "The waypoints of EDKB-EDFE have their names now.";
    await page.locator(".told").getByText(its).waitFor();
    assert.equal(await headline(page).textContent(), "Plauen - Zwickau");
    assert.deepEqual(await points(page), ["1", "2", "3"]);

    // From the start page to that one, also with another route of it.
    await page.locator(".brand").click();
    await headline(page).getByText("Your flights").waitFor();
    await open(page, gpx(RHINE));
    await headline(page).getByText("EDKB").waitFor();
    assert.equal(await told(page).count(), 0);
    await open(page, "EDKB-EDFE north.flightplan");
    await open(page, gpx([50.71529, 7.46825, "", "TARGO"]));
    const more = "1 of 4 waypoints of another route has a name now.";
    await page.locator(".told").getByText(more).waitFor();
  },
);

/** A direct route, and one over airfields alone, with made-up names. */
const DIRECT = "Padova - TrevisoS.Angelo.flightplan";
const PADOVA = [45.396111, 11.848056, "Probe Eins", "LIPU"];
const TREVISO = [45.650833, 12.197778, "Probe Zwei", "LIPH"];
const FIELDS = "LeipzigHalle - Karlovy Vary.flightplan";
const OVER_FIELDS = [
  [51.423986, 12.236389, "Probe Drei", "EDDP"],
  [51.363056, 11.940833, "Probe Vier", "EDAM"],
  [50.981819, 12.506361, "Probe", "EDAC"],
  [50.747389, 12.837306, "Probe Acht", "EDCJ"],
  [50.643806, 13.126389, "Probe Neun", "EDAG"],
  [50.203056, 12.915, "Probe Zehn", "LKKV"],
];

browserTest(
  "a route over airfields alone has its names of its own file",
  PHONE,
  async ({ page, url }) => {
    const over = async () =>
      (await page.locator(".legs td:first-child > span").allInnerTexts()).map(
        (text) => text.toLowerCase(),
      );
    await page.goto(url);
    await open(page, await route(DIRECT));
    await tap(page, "flights");
    // Another route's from the same airfield.
    await open(page, gpx(PADOVA, [45, 12, "Elsewhere", ""]));
    const none = "None is a waypoint of a route open here.";
    await page.locator(".told").getByText(none).waitFor();
    await open(page, gpx(PADOVA, TREVISO));
    await page.locator(".legs").waitFor();
    assert.equal(await told(page).count(), 0);
    assert.deepEqual(await over(), ["probe eins", "probe zwei"]);

    await tap(page, "flights");
    await open(page, await route(FIELDS), gpx(...OVER_FIELDS));
    await headline(page).getByText("EDDP").waitFor();
    assert.equal(await told(page).count(), 0);
    assert.deepEqual(
      await over(),
      OVER_FIELDS.map(([, , name]) => name.toLowerCase()),
    );
  },
);

browserTest("a town counts as named once it is", PC, async ({ page, url }) => {
  let come;
  const [lat, lon, name] = MILL;
  const body = new Promise((done) => (come = done));
  await page.route("**/places.bin.gz", async (request) =>
    request.fulfill({ contentType: "application/gzip", body: await body }),
  );
  await page.goto(url);
  await open(page, await route(), gpx(FIX));
  await page.locator(".legs").getByText("ECHOX").waitFor();
  const said = async (text) =>
    page.locator(".told").getByText(text, { exact: true }).waitFor();
  await said("1 of 3 waypoints has a name now.");
  // The towns' names may still come.
  assert.equal(await hint(page).count(), 0);

  // The other one is too small to be among them.
  come(places.placesFile([[name, lat, lon]]));
  await said("2 of 3 waypoints have a name now.");
  assert.deepEqual(await points(page), [name, "ECHOX", "3"]);
  await hint(page).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await open(page, gpx(NEUAU));
  await page.locator(".legs").getByText("Neuau").waitFor();
  assert.equal(await told(page).count(), 0);
  assert.equal(await hint(page).count(), 0);
});

browserTest(
  "once a town is the last to get its name, nothing is said any more",
  PC,
  async ({ page, url }) => {
    let come;
    const [lat, lon, name] = MILL;
    const body = new Promise((done) => (come = done));
    await page.route("**/places.bin.gz", async (request) =>
      request.fulfill({ contentType: "application/gzip", body: await body }),
    );
    await page.goto(url);
    await open(page, await route(), gpx(FIX, NEUAU));
    await told(page).getByText("2 of 3 waypoints have a name now.").waitFor();
    come(places.placesFile([[name, lat, lon]]));
    await page.locator(".legs").getByText(name).waitFor();
    assert.equal(await told(page).count(), 0);
  },
);

browserTest(
  "where no names of towns come the page says how to get them",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    await open(page, await route(), gpx(FIX));
    await hint(page).waitFor();
    assert.match(await notice(page), /^1 of 3 waypoints has a name now\./);
    assert.deepEqual(await points(page), ["1", "ECHOX", "3"]);
  },
);

browserTest(
  "a SimBrief plan open needs no names",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const plan = JSON.parse((await answerOf(PLAN)).body);
    await open(page, {
      name: "plan.json",
      mimeType: "",
      buffer: Buffer.from(JSON.stringify(plan)),
    });
    await headline(page).getByText("EDKB").waitFor();
    const { pos_lat: lat, pos_long: lon } = plan.navlog.fix.find(
      ({ ident }) => ident === "SGB",
    );
    await open(page, gpx(BONN, [Number(lat), Number(lon), "Beacon", "SGB"]));
    await page.locator(".told").waitFor();
    assert.match(await notice(page), /^Names of 2 points kept\. Close$/);
  },
);

browserTest(
  "what one tab keeps or forgets, another one doesn't undo",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    const names = async (tab) =>
      JSON.parse(
        (await kept(tab)).browser["skydemonconnect.planner.names"] ?? "[]",
      ).map(({ name, ident }) => name || ident);
    await townless(page);
    await page.goto(url);
    await open(page, await route(), gpx(MILL));

    const other = await page.context().newPage();
    await townless(other);
    await other.goto(url);
    await open(other, gpx(NEUAU));
    await other.locator(".told").waitFor();
    await open(page, gpx(FIX));
    await page.locator(".legs").getByText("ECHOX").waitFor();
    // With what the other one had.
    assert.deepEqual(await points(page), [MILL[2], "ECHOX", "Neuau"]);
    assert.deepEqual(await names(page), [MILL[2], "Neuau", "ECHOX"]);

    await goTo(other, "aircraft");
    await forgetAll(other);
    await Promise.all([other.waitForEvent("load"), tap(other, "forget-yes")]);
    assert.deepEqual(await names(page), []);
    await open(page, gpx([10, 10, "Elsewhere", ""]));
    await page.locator(".told").getByText("Name of 1 point kept").waitFor();
    assert.deepEqual(await names(page), ["Elsewhere"]);
    assert.deepEqual(await points(page), ["1", "2", "3"]);
  },
);

browserTest(
  "a SimBrief plan names the points of the next route over them",
  { ...PC, wrong: /503/ },
  async ({ page, url }) => {
    await townless(page);
    await page.goto(url);
    const { body } = await answerOf(PLAN);
    const plan = JSON.parse(body);
    Object.assign(
      plan.navlog.fix.find(({ ident }) => ident === "SGB"),
      { ident: "ECHOX", type: "wpt", pos_lat: "50.6639", pos_long: "12.3528" },
    );
    await open(page, {
      name: "plan.json",
      mimeType: "",
      buffer: Buffer.from(JSON.stringify(plan)),
    });
    await headline(page).getByText("EDKB").waitFor();
    assert.equal(await hint(page).count(), 0);
    await open(page, await route());
    await headline(page).getByText("Plauen - Zwickau").waitFor();
    assert.deepEqual(await points(page), ["1", "ECHOX", "3"]);
  },
);

browserTest(
  "the page says which files can be opened, and what for",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await page.getByText("Which files").click();
    const about = page
      .locator(".fine-print p")
      .getByText(".gpx of the same route");
    assert.match(await textOf(about), /\.flightplan.*\.aircraft.*optional/);
    const button = page.getByRole("button", {
      name: /^Open SkyDemon files: \.flightplan, \.aircraft, .*\.gpx/,
    });
    assert.equal(await button.count(), 1);
    assert.match(await page.locator("#drop").textContent(), /\.gpx/);
    await open(page, { name: "a.kml", mimeType: "", buffer: Buffer.from("a") });
    await page.getByRole("alert").getByText("The .gpx of a route").waitFor();

    await open(page, DA40);
    await headline(page).getByText("Diamond DA40D").waitFor();
    // The header's, which the start page has none of.
    assert.equal(await button.count(), 1);
  },
);

browserTest(
  "the example says nothing of names that are missing",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await tap(page, "example");
    await page.locator(".legs").waitFor();
    assert.equal(await hint(page).count(), 0);
  },
);

browserTest(
  "an aircraft performs as the flight shown has it",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    const other = await changed(THERE, (text) =>
      text
        .replace('Level="4500"', 'Level="6500"')
        .replace('CruiseProfile="65 %"', 'CruiseProfile="55 %"')
        .replace('Rules="Vfr"', 'Rules="Mixed"'),
    );
    await open(page, other, CESSNA);
    await page.locator(".facts").getByText("VFR + IFR").waitFor();
    await goTo(page, "aircraft");
    await page.locator(".chip").getByText("D-EXXX").click();
    const altitude = page
      .getByRole("group", { name: "Altitude" })
      .locator("output");
    await altitude.getByText("6,500 ft").waitFor();
    await altitude.getByText("planned").waitFor();
    assert.match(await textOf(page.locator(".pw .on")), /^55 % planned/);

    // Of one it doesn't fly nothing is planned.
    await page.locator(".chip").getByText("D-EYYY").click();
    await altitude.getByText("4,500 ft").waitFor();
    assert.equal(await page.locator(".perf").getByText("planned").count(), 0);
  },
);

browserTest(
  "reporting points are named without the .gpx, in full where there is no room",
  PHONE,
  async ({ page, url }) => {
    const points = [
      "R\tBRIDGE AT THE MADE UP TOWN\t\t50.0548\t8.5434\t\tEDFE",
      "R\tE1\t\t50.6970\t7.3091\t\tEDKB EDFE",
    ];
    await page.route("**/airports.txt", async (route) => {
      const text = await (await route.fetch()).text();
      const [head, ...lines] = text.trimEnd().split("\n");
      const latitude = (line) => Number(line.split("\t")[3]);
      lines.push(...points);
      lines.sort((a, b) => latitude(a) - latitude(b));
      const body = [head, ...lines, ""].join("\n");
      await route.fulfill({ contentType: "text/plain", body });
    });
    await page.goto(url);
    await open(page, THERE);
    const rows = page.locator(".legs tbody tr");
    await rows.nth(1).getByText("EDKB EDFE").waitFor();
    await settled(page);
    const said = (row) =>
      row.locator("td:first-child").evaluate((cell) => {
        const more = cell.querySelector("span");
        const { content, textTransform } = getComputedStyle(more, "::before");
        return [
          cell.querySelector("b").textContent,
          content === "none" ? "" : more.dataset.name,
          more.textContent,
          textTransform,
          getComputedStyle(more).textTransform,
        ];
      });
    assert.deepEqual((await said(rows.nth(1))).slice(0, 3), [
      "E1",
      "",
      "EDKB EDFE",
    ]);
    const long = "BRIDGE AT THE MADE UP TOWN";
    assert.deepEqual(await said(rows.nth(3)), [
      long,
      long,
      "EDFE",
      "none",
      "none",
    ]);
    assert.deepEqual(await faults(page, { cuts: true }), []);
  },
);
