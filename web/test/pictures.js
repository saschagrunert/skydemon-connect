/**
 * Takes the pictures of the page, each of build/web in Chromium, of the
 * example's files, with made-up airspace, weather and NOTAMs, and at the same
 * time of day, so that one that looks as before stays the same file: those in
 * docs/images/web, which docs/web.md shows, and web/social.png, which links to
 * the page show, e.g. in a forum or a chat, see index.html. make web-pictures
 * runs it in Playwright's image. An argument, a part of a name, has it take
 * those alone.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { argv } from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { withAirspace } from "./airspaces.js";
import { asksForTile } from "./charts.js";
import { dateIs } from "./date.js";
import { FACTS, withFacts } from "./fields.js";
import {
  AREAS,
  EasyVFR,
  SOME,
  briefing,
  found,
  level,
  outline,
  restricted,
} from "./notams.js";
import {
  CESSNA,
  DA40,
  PLAN,
  aircraftStored,
  answerOf,
  awake,
  drop,
  exampleFile,
  flightsKept,
  goTo,
  importAs,
  lastFlights,
  open,
  showReports,
  tap,
  tappable,
} from "./pilot.js";
import { asksForRain } from "./rains.js";
import { serve } from "./serve.js";
import {
  LOW,
  REPORTS,
  SHOWERY,
  asksForReport,
  reportsOf,
  windOf,
  withMore,
} from "./weather.js";

// Of tools/js, by NODE_PATH, which import doesn't look at.
const { resolve } = createRequire(import.meta.url);
const { chromium } = createRequire(import.meta.url)("playwright");

const fileOf = (name) =>
  fileURLToPath(new URL("../../" + name, import.meta.url));

const DOCS = "docs/images/web/";
const NOW = new Date("2026-06-20T13:42:00Z");
/** A few seconds each, for a third less than Chromium's own. */
const OXIPNG_LEVEL = 4;

/** The example: three routes there, one back, and two aircraft. */
async function openExample(page) {
  await tap(page, "example");
  await page.locator(".facts").waitFor();
  await page.locator(".draw .fd-space").first().waitFor();
}

const DAY = 24 * 60 * 60_000;

/** Three of the pilot's flights, each of a tab of its own, as in a new one. */
async function comeBack(page) {
  const url = page.url();
  const again = async () => {
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("about:blank");
    await page.goto(url);
    await awake(page);
  };
  const before = [
    [6, "EDKB-EDFE north.flightplan", "EDKB-EDFE Rhine.flightplan"],
    [1, "EDKB-EDFE.flightplan", "EDFE-EDKB.flightplan"],
  ];
  for (const [i, [days, ...names]] of before.entries()) {
    const files = await Promise.all(names.map(exampleFile));
    await drop(
      page,
      ...files.map((file) => ({ ...file, saved: NOW - days * DAY })),
    );
    await page.locator(".facts").waitFor();
    // Once it is kept.
    await flightsKept(page, i + 1);
    await again();
  }
  await tap(page, "import");
  await importAs(page, "pilot");
  await page.locator(".facts").waitFor();
  await page.locator(".brand").click();
  await lastFlights(page).nth(2).waitFor();
}

const pick = (page, name) =>
  page.locator(".hero").getByRole("radio", { name }).click();

/** Clouds that end on the way, and 0 °C within them. */
const SKY = {
  cloud_cover: ({ ft, longitude }) =>
    longitude < 8.2 && ft > 3700 && ft < 6000 ? 90 : 10,
  freezing_level_height: 1500,
};

/** Rain in the north, clouds on the way to it, and fair in the south. */
const FAIR_SOUTH = {
  weather_code: ({ latitude }) =>
    latitude > 51.3 ? 61 : latitude > 50.6 ? 3 : latitude > 50 ? 2 : 1,
  precipitation: ({ latitude }) => (latitude > 51.3 ? 0.9 : 0),
  cloud_cover_low: ({ latitude }) =>
    latitude > 51.3 ? 90 : latitude > 50.6 ? 50 : 10,
};

/** The pilot's own flight, as the example's can't be changed. */
async function openOwn(page) {
  await open(page, "EDKB-EDFE.flightplan");
  await page.locator(".facts").waitFor();
}

/** What a picture of a part of the page has around it, px. */
const MARGIN = 24;

/** The size of a phone, whose screen has two px for each. */
const PHONE = { width: 390, height: 844, scale: 2 };

/**
 * By their files: the size, what a pilot does before, and the part of the
 * page to take, else what is to be seen first. report answers for other METARs,
 * and before is done before the page is there.
 */
const PICTURES = {
  // 1200 x 630 px, as those that show links want it, with all altitudes.
  "web/social.png": { width: 1600, height: 840, scale: 0.75, act: openExample },
  [DOCS + "flights-1440.png"]: {
    width: 1440,
    height: 640,
    act: comeBack,
  },
  [DOCS + "compare-1440.png"]: {
    width: 1440,
    height: 930,
    act: async (page) => {
      await openExample(page);
      await pick(page, /^6,500 ft/);
    },
  },
  [DOCS + "wind-1440.png"]: {
    width: 1440,
    height: 930,
    act: async (page) => {
      await openExample(page);
      await tap(page, "wind");
      await page.locator('[data-wind="counted"]').waitFor();
      // What is left at the airfields is by these, too.
      await page.locator(".reports").first().waitFor();
      await pick(page, /^6,500 ft/);
    },
  },
  [DOCS + "profile-1440.png"]: {
    width: 1440,
    height: 800,
    act: async (page) => {
      await openExample(page);
      await tap(page, "wind");
      await page.locator('[data-wind="counted"]').waitFor();
      await tap(page, "profile");
      await page.locator(".fd-profile svg").first().waitFor();
      await tappable(page);
      await page.evaluate(() => document.activeElement?.blur());
    },
  },
  [DOCS + "map-1440.png"]: {
    width: 1440,
    height: 930,
    act: async (page) => {
      await openExample(page);
      await page.locator(".fd-map canvas").waitFor();
    },
    part: ".map",
  },
  [DOCS + "runways-1440.png"]: {
    width: 1440,
    height: 930,
    // For there to be something in the hours.
    ground: { ...SKY, ...SHOWERY },
    act: async (page) => {
      await openExample(page);
      await tap(page, "wind");
      await page.locator('[data-wind="counted"]').waitFor();
      await showReports(page);
      // For one of them to be tight.
      await tap(page, "runway-from");
      await page
        .locator(".pane")
        .getByText("Water or slush", { exact: true })
        .click();
      await page.locator(".pane [data-do=close]").click();
      await page.locator(".pane").waitFor({ state: "hidden" });
      await page.evaluate(() => document.activeElement?.blur());
    },
    part: ".runways",
  },
  [DOCS + "phone-390.png"]: {
    ...PHONE,
    act: async (page) => {
      await openExample(page);
      await pick(page, /^Route/);
    },
  },
  [DOCS + "typed-390.png"]: {
    ...PHONE,
    height: 640,
    act: async (page) => {
      await openOwn(page);
      await aircraftStored(page, "D-EXXX");
      await flightsKept(page, 1);
      await goTo(page, "");
      await page.locator("#paste-text").focus();
      await page.keyboard.type("EDKB TAU ED");
      await page.getByRole("listbox", { name: "Points" }).waitFor();
      await tappable(page);
    },
  },
  [DOCS + "where-to-390.png"]: {
    ...PHONE,
    ground: FAIR_SOUTH,
    act: async (page) => {
      await openOwn(page);
      await flightsKept(page, 1);
      await goTo(page, "");
      await tap(page, "where-to");
      await tap(page, "find");
      await page.locator(".destination").first().waitFor();
      await tappable(page);
      await page.evaluate(() => document.activeElement?.blur());
    },
  },
  [DOCS + "change-390.png"]: {
    ...PHONE,
    act: async (page) => {
      await openOwn(page);
      await tap(page, "change-route");
      await page.getByLabel("Add a point", { exact: true }).fill("TAU");
      await page.locator(".findings button").first().waitFor();
      await tappable(page);
    },
  },
  [DOCS + "airfield-390.png"]: {
    ...PHONE,
    act: async (page) => {
      await openOwn(page);
      await tap(page, "facts-to");
      await page.locator(".panel.airfield").waitFor();
      await tappable(page);
      await page.evaluate(() => document.activeElement?.blur());
    },
  },
  [DOCS + "on-way-390.png"]: {
    ...PHONE,
    report: reportsOf(LOW),
    before: withMore,
    act: async (page) => {
      await openExample(page);
      await tap(page, "wind");
      await page.locator(".way-line").waitFor();
      await page.locator(".fd-map canvas").waitFor();
      await page.evaluate(() => document.activeElement?.blur());
    },
    part: ".map",
  },
  [DOCS + "notams-390.png"]: {
    ...PHONE,
    act: async (page) => {
      await openOwn(page);
      await tap(page, "notams");
      await page.getByRole("link", { name: "Allow" }).click();
      await page.locator(".notams .groups").waitFor();
      await page.evaluate(() => document.activeElement?.blur());
    },
    part: ".notams",
  },
  [DOCS + "aircraft-1440.png"]: {
    width: 1440,
    // With each power's row, and what they say.
    height: 1064,
    act: async (page) => {
      // The example's aircraft are the pilot's only once opened as files.
      await open(page, DA40, CESSNA);
      await page.locator(".air-head").waitFor();
      await tap(page, "import");
      await importAs(page, "pilot");
      await page.locator(".cmp").waitFor();
    },
  },
};

/** Which areas on the example's way are active, and when. */
const ACTIVE = [
  restricted("ED-D 98", 2, outline(7.6, 49, 7.7, 52), {
    ...{ high: level(60), status: "active-aup", hours: ["13:00-16:00"] },
  }),
  restricted("ED-R 97", 1, outline(8.1, 49, 8.3, 52), {
    ...{ high: level(70), status: "active-aup", hours: ["18:00-20:00"] },
  }),
];

/** Has a PNG lose what its pixels don't need. */
async function optimiser() {
  const dir = "@jsquash/oxipng/codec/pkg/squoosh_oxipng";
  const codec = await import(pathToFileURL(resolve(dir + ".js")).href);
  await codec.default(await readFile(resolve(dir + "_bg.wasm")));
  return (png) =>
    codec.optimise(new Uint8Array(png), OXIPNG_LEVEL, false, false);
}

/**
 * The page as it is after act, without a request but to its server: the
 * weather is made up.
 */
async function pictureOf(browser, url, picture) {
  const { width, height, scale = 1, act, part } = picture;
  const { before, report = reportsOf(REPORTS), ground = SKY } = picture;
  const easy = new EasyVFR();
  const scope = "dynam";
  easy.brief = () => briefing([...SOME, ...AREAS.slice(0, 2)], { scope });
  easy.find = () => found(ACTIVE);
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    hasTouch: scale > 1,
    isMobile: scale > 1,
    colorScheme: "dark",
    // Where the currency is known.
    timezoneId: "Europe/Berlin",
    // Nothing moves.
    reducedMotion: "reduce",
    // What is made up would not reach a page that sw.js answers.
    serviceWorkers: "block",
  });
  await context.route(
    (to) => !to.href.startsWith(url),
    async (route) => {
      // The chart isn't the project's own: it is on its way in each picture.
      if (asksForTile(route.request())) {
        return;
      }
      // The ground there is free for all, and the same each time.
      if (asksForRain(route.request())) {
        await route.continue();
        return;
      }
      await route.fulfill(
        windOf(undefined, ground)(route.request()) ??
          (asksForReport(route.request()) ? report(route.request()) : null) ??
          (await easy.answer(route.request())) ??
          (await answerOf(PLAN)),
      );
    },
  );
  const page = await context.newPage();
  await withAirspace(page);
  await withFacts(page, FACTS);
  await dateIs(page.context(), NOW);
  await before?.(page);
  await page.goto(url);
  await awake(page);
  await act(page);
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  if (part) {
    // The bar at the foot stays where the page is, over what is taken.
    await page.locator(".bar").evaluateAll(([bar]) => bar?.remove());
  }
  const png = await page.screenshot({
    animations: "disabled",
    ...(part && { fullPage: true, clip: await around(page.locator(part)) }),
  });
  await context.close();
  return png;
}

/** Where on the whole page a part of it is, with a margin. */
async function around(part) {
  const { x, y, width, height } = await part.evaluate((one) => {
    const box = one.getBoundingClientRect();
    const y = box.y + document.documentElement.scrollTop;
    return { x: box.x, y, width: box.width, height: box.height };
  });
  return {
    x: x - MARGIN,
    y: y - MARGIN,
    width: width + 2 * MARGIN,
    height: height + 2 * MARGIN,
  };
}

const optimise = await optimiser();
const server = await serve(fileOf("build/web"), 0);
// No hinting, which moves each letter to a whole px.
const browser = await chromium.launch({
  args: ["--font-render-hinting=none"],
});
await mkdir(fileOf(DOCS), { recursive: true });
const only = argv[2] ?? "";
for (const [name, picture] of Object.entries(PICTURES)) {
  if (!name.includes(only)) {
    continue;
  }
  const png = optimise(await pictureOf(browser, server.url, picture));
  await writeFile(fileOf(name), png);
  console.log(`${name}: ${Math.round(png.length / 1024)} kB`);
}
await browser.close();
server.stop();
