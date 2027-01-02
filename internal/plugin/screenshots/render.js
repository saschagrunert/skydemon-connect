/**
 * Renders the screenshots of the EFB app's page for the docs, and checks
 * them: make screenshots and make screenshots-check run it, in the
 * Playwright image tools/playwright/Containerfile pins, for linux/amd64.
 *
 *   node render.js <dir>                 renders them into dir
 *   node render.js --check <dir> <out>   fails unless they are dir's,
 *                                        with each that differs, and an
 *                                        image of where, in out
 *
 * Each state of states.js, at each of its widths, is the app's script of
 * the package, unchanged but for the line load.js adds, with the
 * stand-ins of harness.js, in Chromium, into <state>-<width>.png. The
 * same everywhere: the Chromium of the pinned Playwright, of one build,
 * the Inter of fonts/ for all text, so that no system font matters, the
 * sim's time and the browser's clock fixed, the clock paused but as a
 * state's timers run for TIMERS_MS, no animations, and made-up data. An
 * image is written only where its pixels changed, and optimised
 * losslessly, as oxipng does, so that it stays as committed otherwise.
 *
 * Both also fail where a live value of the Flight page breaks or doesn't
 * fit, see checkValues, where the page's window in the PC's browser shows
 * a state otherwise than the EFB, and where no state shows a part of the
 * page, see checkWindow for both. That window, with the state
 * WINDOW_STATE, is an image too, WINDOW_IMAGE.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const vm = require("node:vm");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..", "..", "..");
const SCRIPT = path.join(
  ROOT,
  "internal/plugin/package/html_ui/efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
);
// The balances the states show, as SkyDemonConnect answers them, which a Go
// test writes, see docs/development.md.
const BALANCES = path.join(
  ROOT,
  "internal/plugin/jstest/testdata/balance.golden.json",
);
// The EFB's app area, { width, height }: the tablet's, in portrait, 936
// by about 1370 px, as the app measures it in the sim, on which the page
// has one column, and a wide window in landscape, on which it has two, see
// WIDE_PX in the app; each state of states.js names those it is rendered
// at, its widths. Each image is of the whole page, as high as it is, also
// where that is less than the area, on the EFB's background, with the
// page's own margins, which keep it clear of the EFB's bar and buttons:
// nothing of the EFB's own.
const SIZES = [
  { width: 936, height: 1370 },
  { width: 1280, height: 800 },
];
// The sizes the Flight page's values are measured at, see checkValues: a
// narrow window, one as tall but wider, with large values already, the
// tablet's, the narrowest with two columns, see WIDE_PX in the app, a wide
// one, and one as wide that is higher, so has one column.
const VALUE_SIZES = [
  { width: 530, height: 1370 },
  { width: 800, height: 1600 },
  { width: 936, height: 1370 },
  { width: 1140, height: 800 },
  { width: 1280, height: 800 },
  { width: 1220, height: 1900 },
];
// The states opened at each of them too, for their pages to fit.
const WIDTH_STATES = [
  "plan",
  "approach",
  "diverted",
  "procedures",
  "procedures-simbrief",
  "procedures-other",
  "procedures-plan",
  "landed",
  "landed-ils",
  "landed-expanded",
  "looked-back",
  "circuits",
  "routes-off",
];
// Of the page's own pixels: the docs show the images at half their width
// or less, so they are sharp on high-density screens too, and every
// version of an image stays in the repository's history.
const SCALE = 1;
// The browser's clock, which the app's own timestamps read; the sim's
// time is its SimVar's, see states.js.
const CLOCK = Date.UTC(2026, 5, 14, 14, 32);
// How long a state's timers may run, e.g. for the cockpit set-up to read
// back what it set: its AP_SET_MS and more.
const TIMERS_MS = 15000;
// A pixel differs where one of its channels differs by more than
// CHANNEL_DELTA of 255, and an image where more than MAX_PIXELS do: one
// build of Chromium gives the same pixels everywhere, so any change
// counts, e.g. a hint's colour or a full stop.
const CHANNEL_DELTA = 2;
const MAX_PIXELS = 0;
// oxipng's level, of 0 to 6: 4 takes a few seconds an image, for a
// third less than Chromium's PNG images.
const OXIPNG_LEVEL = 4;
// The page's window in the PC's browser: where the files of it are, whose
// server is internal/efbwindow, its address, and what that server lets the
// page do, as its policy has it; and the state the image of it shows, its
// size, too low for all of the page, so that it has a scroll bar, and its
// scale, so that it is sharp where the docs show it as wide as it is.
const WINDOW_DIR = path.join(ROOT, "internal/efbwindow/page");
const WINDOW_URL = "http://localhost:49081/";
const WINDOW_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self';" +
  " img-src 'self'; connect-src 'self'";
const WINDOW_STATE = "flight";
const WINDOW_SIZE = { width: 640, height: 490 };
const WINDOW_SCALE = 2;
const WINDOW_IMAGE = "window-640.png";
// The other sizes a browser's window is checked at: narrower than half the
// EFB's ever is, half that, the narrowest with two columns, and a wider one
// that is higher, so has one.
const WINDOW_SIZES = [
  { width: 300, height: 685 },
  { width: 360, height: 685 },
  { width: 570, height: 400 },
  { width: 610, height: 950 },
];
// The smallest text of it, in px, see page.js.
const WINDOW_TEXT_PX = 10;
// What page.js has the pin for, a window without tabs: a page here is a tab,
// which is to have it all the same.
const WINDOW_ALONE = "(display-mode: standalone)";
// The EFB's background, behind the app.
const BACKGROUND = "#1a1d24";

// The line load.js adds at the script's end, before its END: a getter of
// the names of its scope.
const END = "})();";
const GETTER = "globalThis.__get = (__name) => eval(__name);\n";

/** The app's script, with the getter of its names. */
function appScript() {
  const src = fs.readFileSync(SCRIPT, "utf8");
  const end = src.lastIndexOf(END);
  if (end < 0) {
    throw new Error(SCRIPT + ": no " + END + " at its end");
  }
  return src.slice(0, end) + GETTER + src.slice(end);
}

/** The fonts of the images: Inter, as Screenshot Inter. */
function fontFaces() {
  const face = (file, weight) =>
    "@font-face { font-family: 'Screenshot Inter'; font-style: normal;" +
    ` font-weight: ${weight}; src: url(data:font/woff2;base64,` +
    fs.readFileSync(path.join(__dirname, "fonts", file)).toString("base64") +
    ") format('woff2'); }";
  return [face("Inter-Regular.woff2", 400), face("Inter-Bold.woff2", 700)];
}

/** The page's style: Inter for all text, the EFB's background. */
function style() {
  return [
    ...fontFaces(),
    `html, body { margin: 0; background: ${BACKGROUND}; }`,
    "body { font-family: 'Screenshot Inter'; }",
    // The whole page, not the EFB's window of it, which would scroll.
    ".skydemon-connect { height: auto !important;" +
      " overflow: visible !important; }",
    "*, *::before, *::after { animation: none !important;" +
      " transition: none !important; caret-color: transparent !important; }",
  ].join("\n");
}

/**
 * Fails unless the Playwright of tools/js is that of the image the
 * Makefile runs this in, PLAYWRIGHT_IMAGE, whose Chromium it needs.
 */
function checkVersions() {
  const image = process.env.PLAYWRIGHT_IMAGE || "";
  const m = /:v(\d+\.\d+\.\d+)-/.exec(image);
  if (!m) {
    throw new Error(
      "no version in PLAYWRIGHT_IMAGE=" +
        image +
        ": run make screenshots, in the image of a tag such as v1.65.1-noble",
    );
  }
  const version = require("playwright/package.json").version;
  if (m[1] !== version) {
    throw new Error(
      "tools/js pins Playwright " +
        version +
        ", tools/playwright/Containerfile " +
        m[1] +
        ": bump both together",
    );
  }
}

/** oxipng's optimise, of the pinned @jsquash/oxipng's WebAssembly. */
async function oxipng() {
  const dir = "@jsquash/oxipng/codec/pkg/";
  const codec = await import(
    pathToFileURL(require.resolve(dir + "squoosh_oxipng.js")).href
  );
  await codec.default(
    fs.readFileSync(require.resolve(dir + "squoosh_oxipng_bg.wasm")),
  );
  return (png) =>
    Buffer.from(
      codec.optimise(new Uint8Array(png), OXIPNG_LEVEL, false, false),
    );
}

/**
 * The names of the states of states.js, whose script is states, by each
 * width of SIZES they are rendered at: the script runs in node for their
 * widths, as it only defines them.
 */
function statesByWidth(states) {
  const sandbox = { window: {} };
  vm.runInNewContext(states, sandbox, { filename: "states.js" });
  const byWidth = new Map(SIZES.map(({ width }) => [width, []]));
  const all = sandbox.window.screenshotStates;
  for (const [name, { widths }] of Object.entries(all)) {
    if (!Array.isArray(widths) || widths.length === 0) {
      throw new Error("states.js: " + name + ": no widths");
    }
    for (const width of widths) {
      if (!byWidth.has(width)) {
        throw new Error("states.js: " + name + ": no size of width " + width);
      }
      byWidth.get(width).push(name);
    }
  }
  return byWidth;
}

/**
 * What opens the page of a state of states.js, whose script is states, in
 * a window of size, and shows it: a page of browser, in a context of its
 * own, for its caller to close. It fails for an error the state
 * doesn't expect, and where the page is wider than its window.
 */
function opener(browser, states) {
  const app = appScript();
  const harness = fs.readFileSync(path.join(__dirname, "harness.js"), "utf8");
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>' +
    style() +
    "</style></head><body></body></html>";
  return async (state, { width, height }) => {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: SCALE,
      locale: "en-GB",
      timezoneId: "UTC",
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    // Paused at CLOCK, as install alone lets it run on in real time: no
    // timer fires but for TIMERS_MS, below, the same in every render, and
    // the app's polls and ticks don't run.
    await page.clock.install({ time: CLOCK - 1000 });
    await page.clock.pauseAt(CLOCK);
    let errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });
    await page.setContent(html);
    await page.addScriptTag({ content: harness });
    await page.addScriptTag({ content: app });
    await page.addScriptTag({ content: states });
    const shown = page.evaluate(
      (state) => show(screenshotStates[state], __get),
      state,
    );
    // Its failure is the await's below, after the timers ran.
    shown.catch(() => {});
    await page.clock.runFor(TIMERS_MS);
    await shown;
    // What the app logs as errors by design in the state, see states.js:
    // anything else fails it.
    const expected = await page.evaluate(
      (state) => screenshotStates[state].errors || [],
      state,
    );
    errors = errors.filter((e) => !expected.includes(e));
    const problem = await page.evaluate(async (width) => {
      await Promise.all(Array.from(document.fonts, (f) => f.load()));
      const faces = Array.from(document.fonts);
      if (faces.length !== 2 || faces.some((f) => f.status !== "loaded")) {
        return "the fonts didn't load";
      }
      const wide = document.documentElement.scrollWidth;
      return wide > width ? "wider than the window: " + wide + " px" : "";
    }, width);
    if (problem) {
      errors.push(problem);
    }
    if (errors.length > 0) {
      throw new Error(state + "-" + width + ": " + errors.join("; "));
    }
    return page;
  };
}

/**
 * Fails where a value the Flight page shows of what the aircraft does
 * now breaks, or doesn't fit its place, at any of VALUE_SIZES, with the
 * widest of each: a wind and its parts of three digits, the fuel and its
 * flow in each unit SkyDemon shows fuel in, and the next point's ident,
 * altitude, distance, time and heading, and the pilot log's times, and
 * where the balance's words need a line more than others, see checkSaid; and
 * where a runway's line, of the page as it is, takes a second one, or, in two
 * columns, what the aircraft does now, but with imperial gallons, and where
 * the Plan page's figures of the route do, where the page has not as many
 * columns as its size is to have, and where the status line's mark on a tab
 * meets that tab's name or leaves the tab.
 * Fails too where the pages of WIDTH_STATES are wider than their window, see
 * opener.
 */
async function checkValues(open) {
  for (const size of VALUE_SIZES) {
    const { width, height } = size;
    const two = width >= 1140 && width > height;
    await checkSaid(open, size);
    for (const state of WIDTH_STATES) {
      const page = await open(state, size);
      const figures = page.locator(".sdc-top .sdc-value:visible");
      const lines = (await figures.count())
        ? await figures.evaluate(
            (el) =>
              el.getBoundingClientRect().height /
              parseFloat(window.getComputedStyle(el).fontSize),
          )
        : 1;
      await page.context().close();
      if (lines > 1.5) {
        throw new Error(state + "-" + width + ": the route's figures wrap");
      }
    }
    const page = await open("flight", size);
    const wrong = await page.evaluate((two) => {
      const found = [];
      if (!!document.querySelector(".sdc-wide") !== two) {
        found.push("its cards, in " + (two ? "one column" : "two"));
      }
      // A tab's name is clear of the status line's mark on it, the widest
      // there is, which stays on the tab.
      for (const tab of document.querySelectorAll(".sdc-tab")) {
        const name = document.createRange();
        name.selectNode(tab.firstChild);
        const mark = tab.querySelector(".sdc-tab-mark");
        const { display } = mark.style;
        const was = mark.innerHTML;
        mark.innerHTML = __get("markHtml")("warn");
        mark.style.display = "";
        const box = mark.getBoundingClientRect();
        if (
          box.left < name.getBoundingClientRect().right ||
          box.right > tab.getBoundingClientRect().right
        ) {
          found.push(tab.textContent + " and the mark on its tab");
        }
        mark.innerHTML = was;
        mark.style.display = display;
      }
      for (const el of document.querySelectorAll(".sdc-field .sdc-fold")) {
        const name = el.querySelector(".sdc-to");
        const high = parseFloat(window.getComputedStyle(name).lineHeight);
        const { height } = el.firstElementChild.getBoundingClientRect();
        if (el.checkVisibility() && height > high * 1.5) {
          found.push(el.firstElementChild.textContent);
        }
      }
      const look = (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = new Set(
          Array.from(range.getClientRects(), (r) => Math.round(r.bottom)),
        );
        // Its unit is on the same line, smaller.
        const high = parseFloat(window.getComputedStyle(el).lineHeight) * 1.5;
        const box = el.parentElement.getBoundingClientRect();
        const { right, height } = range.getBoundingClientRect();
        if (right > box.right + 0.5 || (lines.size > 1 && height > high)) {
          found.push(el.textContent);
        }
      };
      const now = document.querySelector(".sdc-pairs").parentElement;
      for (const unit of ["L", "USG", "IG", "kg", "lb"]) {
        now.innerHTML = __get("pairsHtml")(
          __get("liveFigures")(
            {
              gs: 288,
              wind: { dir: 288, kt: 108 },
              along: { head: 108, cross: 108 },
              fob: 288.8,
              flow: 88.8,
              lbsPerGallon: 6,
              cruise: { tas: 288, planTas: 288, planFlow: 88.8, over: true },
            },
            unit,
          ),
        );
        now.querySelectorAll(".sdc-value, .sdc-wind").forEach(look);
        const tops = Array.from(
          now.querySelectorAll(".sdc-figure"),
          (el) => el.getBoundingClientRect().top,
        );
        if (two && unit !== "IG" && new Set(tops).size > 1) {
          found.push("all in one row, in " + unit);
        }
      }
      const to = document.querySelector(".sdc-next .sdc-to");
      to.textContent = "WWWWW";
      const alt = document.querySelector(".sdc-next .sdc-huge");
      alt.childNodes[1].data = "45,000";
      [to, alt].forEach(look);
      const row = document.querySelector(".sdc-row");
      const widest = ["108", "59:59", "288°M"];
      row.querySelectorAll(".sdc-huge").forEach((el, i) => {
        el.firstChild.data = widest[i];
      });
      const top = row.firstElementChild.getBoundingClientRect().top;
      row.querySelectorAll(".sdc-huge").forEach((el) => {
        look(el);
        if (el.getBoundingClientRect().top > top + 1) {
          found.push(el.textContent + " on a line of its own");
        }
      });
      // The pilot log's Over: how long after the takeoff, and to go.
      const over = document.querySelector(".sdc-legs .sdc-active").children[4];
      const { width: cell } = over.getBoundingClientRect();
      const room =
        cell - parseFloat(window.getComputedStyle(over).paddingRight);
      for (const [el, text] of [
        [over, "+10:58\u00a0h"],
        [over.querySelector(".sdc-pos"), "59:59\u00a0min"],
      ]) {
        el.firstChild.data = text;
        const range = document.createRange();
        range.selectNode(el.firstChild);
        if (range.getBoundingClientRect().width > room) {
          found.push(text + " in the pilot log");
        }
      }
      return found;
    }, two);
    await page.context().close();
    if (wrong.length > 0) {
      throw new Error(
        "flight-" + width + ": don't fit on their line: " + wrong.join("; "),
      );
    }
  }
}

/**
 * Fails where the balance's words, the longest there are, make its card higher
 * than the shortest, at size: what is below it moved as they change.
 */
async function checkSaid(open, size) {
  const page = await open("balance-leaves", size);
  const wrong = await page.evaluate(() => {
    const said = shown.view.refs.balanceSaid.instance;
    const high = (where, says) => {
      said.innerHTML = __get("keepTogether")(
        __get("balanceSaid")({ where, says, tone: "bad" }),
      );
      return said.getBoundingClientRect().height;
    };
    const least = high("At takeoff", "On the limit");
    return [
      ["From takeoff on", "188 mm too far forward"],
      ["At worst, by tank", "88 mm too far forward"],
      ["Forward limit, after 2 h 28 min", "188 mm inside"],
      ["With less than 88 imp gal usable left", "Too far forward"],
      ["With the last of the usable fuel", "Too far forward"],
    ].filter((words) => high(...words) > least);
  });
  await page.context().close();
  if (wrong.length > 0) {
    throw new Error(
      "balance-" + size.width + ": higher with " + wrong.join("; "),
    );
  }
}

/**
 * The window of the EFB app's page in the PC's browser, of browser, one
 * with scroll bars, see main, of size, showing what the EFB app of efb
 * hands over, efb the page of a state of states.js as opener has it: the
 * files the server serves, as it serves them, with its policy, unless
 * anyStyle, for the image's fonts, and as in a window without tabs, unless
 * tab, see WINDOW_ALONE. What the pilot opened on the EFB's page is opened
 * here too; with news, as page.js names it, there is that instead of a page.
 * The sim is out of its reach: page.js throws where the script asks it.
 */
async function openWindow(
  browser,
  efb,
  size,
  { anyStyle = false, tab = false, news = "" } = {},
) {
  const text = await efb.evaluate(() =>
    __get("windowJson")(__get("windowState")(shown.sender)),
  );
  const files = {
    "/": ["text/html", fs.readFileSync(path.join(WINDOW_DIR, "index.html"))],
    "/SkyDemonConnect.js": ["text/javascript", appScript()],
    "/icon.svg": [
      "image/svg+xml",
      fs.readFileSync(path.join(path.dirname(SCRIPT), "icon.svg")),
    ],
  };
  for (const [name, type] of [
    ["page.js", "text/javascript"],
    ["page.css", "text/css"],
  ]) {
    files["/" + name] = [type, fs.readFileSync(path.join(WINDOW_DIR, name))];
  }
  if (!tab) {
    files["/page.js"][1] = String(files["/page.js"][1]).replace(
      WINDOW_ALONE,
      "all",
    );
  }
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: WINDOW_SCALE,
    locale: "en-GB",
    timezoneId: "UTC",
    bypassCSP: anyStyle,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  let ready = false;
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/state") {
      return route.fulfill({
        status: ready ? 200 : 204,
        headers: {
          "Skydemonconnect-Build": "b",
          "Skydemonconnect-News": ready ? "page" : news || "waiting",
          "Skydemonconnect-Page": "1",
        },
        body: ready ? text : "",
      });
    }
    const [type, body] = files[pathname];
    return route.fulfill({
      body,
      headers: {
        "Content-Type": type + "; charset=utf-8",
        "Content-Security-Policy": WINDOW_POLICY,
      },
    });
  });
  await page.goto(WINDOW_URL);
  if (news) {
    await page.waitForFunction(
      () => document.getElementById("news").textContent !== "",
    );
    return page;
  }
  // Before there is a page to show: its view, for below.
  await page.evaluate(() => {
    const App = __get("SkyDemonConnect");
    const inWindow = App.inWindow;
    App.inWindow = (state) => (window.shown = inWindow(state));
  });
  ready = true;
  await page
    .waitForFunction(
      () => window.shown && document.getElementById("news").textContent === "",
    )
    .catch((e) => errors.push(String(e)));
  if (errors.length === 0) {
    const opened = await efb.evaluate(() => {
      const { open, openPoint, openLeg, openField, unfolded, picked } =
        shown.view;
      const { looking, lookingAt } = shown.view;
      return {
        open,
        openPoint,
        openLeg,
        openField,
        unfolded,
        picked,
        looking,
        lookingAt,
      };
    });
    await page.evaluate((opened) => {
      Object.assign(shown.view, opened);
      shown.view.showAll();
    }, opened);
  }
  if (errors.length > 0) {
    throw new Error("the window: " + errors.join("; "));
  }
  return page;
}

/**
 * What is wrong with the pin of a window without tabs, in the window itself:
 * it is at the end of the row of the status line, clear of that one's box,
 * which has a colour and a click of its own, in its middle and no higher, and
 * nothing around the two is elsewhere for it. A long word there, e.g. a
 * route's name by its file, leaves it in its place, as does no line there,
 * as in the air. Its background, its turn and its head tell on from off.
 */
function pinProblems() {
  const pin = document.getElementById("pin");
  const line = document.querySelector(".sdc-status");
  let next = document.getElementById("line").nextElementSibling;
  while (!next.checkVisibility()) {
    next = next.nextElementSibling;
  }
  const box = (el) => el.getBoundingClientRect();
  const tabs = () => box(document.querySelector(".sdc-nav"));
  const near = (a, b) => Math.abs(a - b) < 0.1;
  const middle = (el) => box(el).top + box(el).height / 2;
  const around = () => [
    box(line).left - tabs().left,
    box(line).top - tabs().bottom,
    box(next).top - box(line).bottom,
  ];
  const shown = line.checkVisibility();
  const elsewhere = () =>
    !near(box(pin).right, tabs().right) ||
    box(pin).top < tabs().bottom ||
    box(pin).bottom > box(next).top ||
    Math.min(box(pin).width, box(pin).height) < 24 ||
    (shown &&
      (box(pin).left < box(line).right + 4 ||
        box(pin).height > box(line).height ||
        !near(middle(pin), middle(line))));
  const wrong = [];
  const looks = {};
  for (const on of ["true", "false"]) {
    pin.setAttribute("aria-pressed", on);
    looks[on] = [
      window.getComputedStyle(pin).backgroundColor,
      window.getComputedStyle(pin.querySelector("svg")).transform,
      window.getComputedStyle(pin.querySelector("path")).fill,
    ];
    if (elsewhere()) {
      wrong.push("the pin isn't in its place, pressed " + on);
    }
  }
  const word = document.createTextNode("_".repeat(99));
  line.querySelector(".sdc-grow").append(word);
  if (elsewhere()) {
    wrong.push("a long word in the status line moves the pin");
  }
  word.remove();
  if (looks.true.some((look, i) => look === looks.false[i])) {
    wrong.push("the pin looks as off when on: " + looks.true.join(", "));
  }
  const beside = around();
  pin.style.display = "none";
  if (shown && !around().every((px, i) => near(px, beside[i]))) {
    wrong.push("the pin moves what is around it");
  }
  pin.style.display = "";
  return wrong;
}

/**
 * What is wrong with the pin in the window itself while there is no page:
 * there is one, as the window may be kept on top by then, beside the news.
 */
function newsPinProblems() {
  const box = (id) => document.getElementById(id).getBoundingClientRect();
  const [news, pin] = [box("news"), box("pin")];
  const middle = ({ top, height }) => top + height / 2;
  return document.getElementById("pin").checkVisibility() &&
    pin.left >= news.right + 4 &&
    Math.abs(window.innerWidth - pin.right - news.left) < 0.1 &&
    Math.abs(middle(pin) - middle(news)) < 0.1 &&
    pin.width >= 24 &&
    pin.height >= 24
    ? []
    : ["no pin beside the news, " + window.innerWidth + " px wide"];
}

/**
 * What is wrong in page, the window of the EFB app's page as openWindow
 * has it, on each of its tabs: a hand over the status line where a click
 * does nothing, a page wider than the window, text too small to read, a
 * button's text or a figure of the pilot log that sticks out of its place,
 * a value broken over two lines, or out of its place, what pinProblems
 * finds, and what is told of the taps lying over the page: it would hide a
 * button, and a click on it might tap that.
 */
async function windowProblems(page) {
  const problems = [];
  for (const tab of await page.locator(".sdc-tab").all()) {
    await tab.click();
    const found = await page.evaluate((least) => {
      const wrong = [];
      // The longest text of the button beside the route's head, or what
      // happened to it, see Sender.sendText.
      for (const id of ["efb-send", "efb-sendAgain"]) {
        document.getElementById(id).textContent = "Load again in the G3X Touch";
      }
      const all = (selector) =>
        Array.from(document.querySelectorAll(selector)).filter((el) =>
          el.checkVisibility(),
        );
      const cells =
        ".sdc-legs td:not([colspan]):not(:first-child)," +
        " .sdc-table td:not([colspan]), .sdc-times .sdc-value";
      for (const el of all(".sdc-button, " + cells)) {
        if (el.scrollWidth > el.clientWidth) {
          wrong.push("sticks out of its place: " + el.textContent);
        }
      }
      // A point's name in full runs on to before the time over it.
      for (const el of all(".sdc-legs .sdc-to .sdc-pos")) {
        const range = document.createRange();
        range.selectNodeContents(el.closest("tr").querySelectorAll("td")[4]);
        const over = Array.from(range.getClientRects(), (r) => r.left);
        if (el.getBoundingClientRect().right > Math.min(...over)) {
          wrong.push("lies over the time beside it: " + el.textContent);
        }
      }
      for (const el of all("body *")) {
        const size = parseFloat(window.getComputedStyle(el).fontSize);
        if (size < least && el.textContent !== "") {
          wrong.push("too small, " + size + " px: " + el.textContent);
        }
      }
      // A hand on the status line where a click opens another page, the one
      // whose tab has its mark: wherever it has an angle, too.
      const marked = document.querySelector(".sdc-tab .sdc-mark");
      const opens =
        !!marked && !marked.closest(".sdc-tab").classList.contains("sdc-on");
      for (const el of all(".sdc-status")) {
        const hand = window.getComputedStyle(el).cursor === "pointer";
        if (hand !== opens || (el.querySelector(".sdc-chevron") && !hand)) {
          wrong.push("the status line's hand");
        }
      }
      const root = document.querySelector(".skydemon-connect");
      if (root.scrollWidth > root.clientWidth) {
        wrong.push("wider than the window: " + root.scrollWidth + " px");
      }
      for (const el of all(".sdc-three .sdc-value, .sdc-next .sdc-to")) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = Array.from(range.getClientRects(), (r) => r.top);
        const high = parseFloat(window.getComputedStyle(el).lineHeight) / 2;
        const { right } = el.parentElement.getBoundingClientRect();
        if (
          Math.max(...lines) - Math.min(...lines) > high ||
          range.getBoundingClientRect().right > right + 0.5
        ) {
          wrong.push("doesn't fit on its line: " + el.textContent);
        }
      }
      // As long as it gets, of two taps gone wrong.
      const tap = document.getElementById("tap");
      const before = tap.textContent;
      const high = root.getBoundingClientRect().bottom;
      tap.textContent = Array(2).fill("Not done: it. ".repeat(12)).join("\n");
      const at = tap.getBoundingClientRect();
      const end = root.getBoundingClientRect().bottom;
      if (end > at.top || end >= high || at.bottom > window.innerHeight) {
        wrong.push("what is told of the taps lies over the page");
      }
      tap.textContent = before;
      return wrong;
    }, WINDOW_TEXT_PX);
    found.push(...(await page.evaluate(pinProblems)));
    const { width } = page.viewportSize();
    const name = await tab.textContent();
    problems.push(...found.map((p) => p + " (" + name + ", " + width + " px)"));
  }
  return problems;
}

/**
 * Fails unless the window of the EFB app's page in the PC's browser shows
 * each state of states.js as the EFB does, element by element and text by
 * text, from what the app hands over alone: so nothing the page shows can
 * be forgotten there. Also for what windowProblems and, without a page,
 * newsPinProblems find, for a pin in a tab, and unless each part of the page,
 * of the view's refs, is to be seen in a state.
 */
async function checkWindow(browser, open, states) {
  const unseen = new Set();
  const seen = new Set();
  // The parts of the page, by their classes, attributes and texts, and
  // which don't show: of a window without what it has around the status
  // line, for its pin.
  const parts = () => {
    const lines = [];
    const add = (el, depth) => {
      if (el.id === "line") {
        add(el.firstElementChild, depth);
      } else if (el.nodeType === Node.TEXT_NODE) {
        lines.push(" ".repeat(depth) + el.data);
      } else if (el.localName !== "style") {
        // A drawing is half as high there.
        const other = ["class", "hidden", "id", "style"].concat(
          el.localName === "svg" ? "height" : [],
        );
        const told = Array.from(el.attributes)
          .filter((a) => !other.includes(a.name))
          .map((a) => " " + a.name + "=" + a.value);
        const classes = Array.from(el.classList).sort().join(".");
        lines.push(
          " ".repeat(depth) +
            el.localName +
            (classes ? "." + classes : "") +
            told.join("") +
            (el.style && el.style.display === "none" ? " (not shown)" : ""),
        );
        el.childNodes.forEach((child) => add(child, depth + 1));
      }
    };
    add(document.querySelector(".skydemon-connect"), 0);
    return lines;
  };
  // Half as large, as the page there: it has one column too.
  const size = { width: SIZES[0].width / 2, height: SIZES[0].height / 2 };
  for (const state of states) {
    const efb = await open(state, SIZES[0]);
    const page = await openWindow(browser, efb, size);
    // As wide within as the EFB's, beside its scroll bar, as the drawings are
    // by that.
    const bar = await page.evaluate(() => {
      const root = document.querySelector(".skydemon-connect");
      return root.offsetWidth - root.clientWidth;
    });
    await page.setViewportSize({
      width: size.width + bar,
      height: size.height,
    });
    // Its page hears of that before it next draws.
    await page.evaluate(
      () =>
        new Promise((drawn) =>
          window.requestAnimationFrame(() =>
            window.requestAnimationFrame(drawn),
          ),
        ),
    );
    const refs = await efb.evaluate(() =>
      Object.entries(shown.view.refs).map(([name, { instance }]) => [
        name,
        instance.checkVisibility() && instance.getBoundingClientRect().height,
      ]),
    );
    for (const [name, high] of refs) {
      (high > 0 ? seen : unseen).add(name);
    }
    const want = await efb.evaluate(parts);
    const got = await page.evaluate(parts);
    const problems = await windowProblems(page);
    for (const other of WINDOW_SIZES) {
      const { width, height } = other;
      await page.setViewportSize(other);
      problems.push(...(await windowProblems(page)));
      const two = (await page.locator(".sdc-wide").count()) > 0;
      if (two !== (width >= 570 && width > height)) {
        problems.push((two ? "two columns, " : "one column, ") + width + " px");
      }
    }
    const at = want.findIndex((line, i) => line !== got[i]);
    if (at >= 0 || got.length !== want.length) {
      problems.push(
        "the EFB shows " + want[at] + ", the window " + got[Math.max(at, 0)],
      );
    }
    await page.context().close();
    await efb.context().close();
    if (problems.length > 0) {
      throw new Error(state + " in the window: " + problems.join("; "));
    }
  }
  const efb = await open(WINDOW_STATE, SIZES[0]);
  const page = await openWindow(browser, efb, size, { tab: true });
  if (await page.locator("#pin").isVisible()) {
    throw new Error("the window: a pin in a tab, which nothing keeps on top");
  }
  await page.context().close();
  const without = await openWindow(browser, efb, size, { news: "none" });
  const problems = [];
  for (const other of [...WINDOW_SIZES, size]) {
    await without.setViewportSize(other);
    problems.push(...(await without.evaluate(newsPinProblems)));
  }
  if (problems.length > 0) {
    throw new Error("the window: " + problems.join("; "));
  }
  await without.context().close();
  await efb.context().close();
  const never = [...unseen].filter((name) => !seen.has(name));
  if (never.length > 0) {
    throw new Error("states.js: no state shows " + never.join(", "));
  }
}

/** The image of the window of the EFB app's page, see checkWindow. */
async function windowImage(browser, open) {
  const efb = await open(WINDOW_STATE, SIZES[0]);
  const page = await openWindow(browser, efb, WINDOW_SIZE, { anyStyle: true });
  await page.evaluate(async (faces) => {
    const sheet = new CSSStyleSheet();
    // A constructed sheet takes no font faces.
    const style = document.createElement("style");
    style.textContent = faces;
    document.head.append(style);
    sheet.replaceSync("html { font-family: 'Screenshot Inter' !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    await Promise.all(Array.from(document.fonts, (f) => f.load()));
  }, fontFaces().join("\n"));
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  await page.context().close();
  await efb.context().close();
  return png;
}

/**
 * Renders every state at each of its widths, and hands each to take,
 * with its file's name and its PNG, in turn, and the window's, of barred.
 */
async function render(browser, barred, take) {
  const states =
    "window.balanceAnswers = " +
    fs.readFileSync(BALANCES, "utf8").trim() +
    ";\n" +
    fs.readFileSync(path.join(__dirname, "states.js"), "utf8");
  const byWidth = statesByWidth(states);
  const open = opener(browser, states);
  await checkValues(open);
  await checkWindow(barred, open, new Set([...byWidth.values()].flat()));
  for (const size of SIZES) {
    const { width } = size;
    for (const state of byWidth.get(width)) {
      const page = await open(state, size);
      // The page's height, its margin at its end with it.
      const high = await page.evaluate(() =>
        Math.ceil(
          document.querySelector(".skydemon-connect").getBoundingClientRect()
            .bottom + window.scrollY,
        ),
      );
      const png = await page.screenshot({
        fullPage: true,
        clip: { x: 0, y: 0, width, height: high },
        animations: "disabled",
        caret: "hide",
      });
      await page.context().close();
      await take(state + "-" + width + ".png", png);
    }
  }
  await take(WINDOW_IMAGE, await windowImage(barred, open));
}

/**
 * Compares the PNG images expected and actual, decoded by Chromium in a
 * page of browser: { same, pixels, diff }, whether they are the same as
 * far as the check tells, the number of pixels that differ, those outside
 * one too, and an image of where, as a PNG.
 */
async function compare(browser, expected, actual) {
  const page = await browser.newPage();
  try {
    const result = await page.evaluate(
      async ([e, a, delta]) => {
        const decode = async (b64) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(
            new Blob([bytes], { type: "image/png" }),
            { colorSpaceConversion: "none", premultiplyAlpha: "none" },
          );
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(bitmap, 0, 0);
          return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        };
        const [x, y] = await Promise.all([decode(e), decode(a)]);
        const w = Math.max(x.width, y.width);
        const h = Math.max(x.height, y.height);
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext("2d");
        const out = ctx.createImageData(w, h);
        let pixels = 0;
        for (let row = 0; row < h; row++) {
          for (let col = 0; col < w; col++) {
            const o = (row * w + col) * 4;
            const inX = row < x.height && col < x.width;
            const inY = row < y.height && col < y.width;
            const i = (row * x.width + col) * 4;
            const j = (row * y.width + col) * 4;
            let differs = !inX || !inY;
            for (let c = 0; c < 4 && !differs; c++) {
              differs = Math.abs(x.data[i + c] - y.data[j + c]) > delta;
            }
            if (differs) {
              pixels++;
              out.data.set([255, 0, 160, 255], o);
            } else {
              // The expected image, faint, for where it is.
              const v = (x.data[i] + x.data[i + 1] + x.data[i + 2]) / 12;
              out.data.set([v, v, v, 255], o);
            }
          }
        }
        if (pixels === 0) {
          return { pixels, diff: "" };
        }
        ctx.putImageData(out, 0, 0);
        const blob = await canvas.convertToBlob({ type: "image/png" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        for (let k = 0; k < bytes.length; k += 0x8000) {
          bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
        }
        return { pixels, diff: btoa(bin) };
      },
      [expected.toString("base64"), actual.toString("base64"), CHANNEL_DELTA],
    );
    return {
      same: result.pixels <= MAX_PIXELS,
      pixels: result.pixels,
      diff: Buffer.from(result.diff, "base64"),
    };
  } finally {
    await page.close();
  }
}

/**
 * Renders into dir, writing, optimised, only the images whose pixels
 * changed, or that are new, and says which.
 */
async function update(browser, barred, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const optimise = await oxipng();
  await render(browser, barred, async (name, png) => {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) {
      const c = await compare(browser, fs.readFileSync(file), png);
      if (c.same) {
        console.log(file + ": unchanged");
        return;
      }
    }
    fs.writeFileSync(file, optimise(png));
    console.log(file + ": rendered anew");
  });
}

/**
 * Renders and compares each image with dir's, writing each that differs,
 * or is new, optimised, as one to commit, into out, and an image of
 * where it differs, <name>-diff.png: the names of those that differ, are
 * new, or are in dir only.
 */
async function check(browser, barred, dir, out) {
  fs.mkdirSync(out, { recursive: true });
  const optimise = await oxipng();
  const committed = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".png"))
    : [];
  const names = [];
  const failed = [];
  await render(browser, barred, async (name, png) => {
    names.push(name);
    const want = path.join(dir, name);
    if (!committed.includes(name)) {
      fs.writeFileSync(path.join(out, name), optimise(png));
      failed.push(want + ": new, not committed, see " + path.join(out, name));
      return;
    }
    const c = await compare(browser, fs.readFileSync(want), png);
    if (c.same) {
      console.log(want + ": as committed");
      return;
    }
    const diff = path.join(out, name.replace(/\.png$/, "-diff.png"));
    fs.writeFileSync(path.join(out, name), optimise(png));
    fs.writeFileSync(diff, c.diff);
    failed.push(want + ": " + c.pixels + " pixels differ, see " + diff);
  });
  for (const name of committed) {
    if (!names.includes(name)) {
      failed.push(path.join(dir, name) + ": no longer rendered");
    }
  }
  return failed;
}

async function main(args) {
  const checking = args[0] === "--check";
  if (checking ? args.length !== 3 : args.length !== 1) {
    throw new Error("usage: render.js <dir> | render.js --check <dir> <out>");
  }
  checkVersions();
  const options = {
    args: [
      // sRGB, grey antialiasing and no hinting, whatever the machine's
      // settings.
      "--force-color-profile=srgb",
      "--disable-lcd-text",
      "--font-render-hinting=none",
      "--disable-skia-runtime-opts",
      // A container's /dev/shm is small.
      "--disable-dev-shm-usage",
    ],
  };
  const browser = await chromium.launch(options);
  // As the PC's browser has them, which Playwright's hides: for the window.
  const barred = await chromium.launch({
    ...options,
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  try {
    if (!checking) {
      await update(browser, barred, args[0]);
      return;
    }
    const failed = await check(browser, barred, args[1], args[2]);
    if (failed.length > 0) {
      console.error(
        "The screenshots differ from the committed ones; if the change is" +
          " meant, run make screenshots and commit them:\n" +
          failed.join("\n"),
      );
      process.exitCode = 1;
    } else {
      console.log("The screenshots are the committed ones.");
    }
  } finally {
    await barred.close();
    await browser.close();
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exitCode = 1;
});
