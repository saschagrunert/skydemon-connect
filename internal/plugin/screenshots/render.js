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
 * fit, see checkValues.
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
// The EFB's app area, { width, height }: the tablet's, in portrait, 936
// by about 1370 px, as the app measures it in the sim, on which the page
// has one column, and a wide window, on which it has two, see WIDE_PX in
// the app; each state of states.js names those it is rendered at, its
// widths. Each image is of the whole page, as high as it is, also where
// that is less than the area, on the EFB's background, with the page's
// own margins, which keep it clear of the EFB's bar and buttons: nothing
// of the EFB's own.
const SIZES = [
  { width: 936, height: 1370 },
  { width: 1280, height: 800 },
];
// The widths the Flight page's values are measured at, see checkValues:
// a narrow window, the tablet's, the narrowest with two columns, see
// WIDE_PX in the app, and a wide one.
const VALUE_WIDTHS = [530, 936, 1140, 1280];
// The states opened at each of them too, for their pages to fit.
const WIDTH_STATES = ["plan", "landed", "routes-off"];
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

/** The page's style: Inter for all text, the EFB's background. */
function style() {
  const face = (file, weight) =>
    "@font-face { font-family: 'Screenshot Inter'; font-style: normal;" +
    ` font-weight: ${weight}; src: url(data:font/woff2;base64,` +
    fs.readFileSync(path.join(__dirname, "fonts", file)).toString("base64") +
    ") format('woff2'); }";
  return [
    face("Inter-Regular.woff2", 400),
    face("Inter-Bold.woff2", 700),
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
 * now breaks, or doesn't fit its place, at any of VALUE_WIDTHS, with the
 * widest of each: a wind of three digits, the fuel and its flow in each
 * unit SkyDemon shows fuel in, and the next point's ident, altitude,
 * distance, time and heading. Fails too where the pages of WIDTH_STATES
 * are wider than their window, see opener.
 */
async function checkValues(open) {
  for (const width of VALUE_WIDTHS) {
    for (const state of WIDTH_STATES) {
      const page = await open(state, { width, height: 1370 });
      await page.context().close();
    }
    const page = await open("flight", { width, height: 1370 });
    const wrong = await page.evaluate(() => {
      const found = [];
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
              fob: 288.8,
              flow: 88.8,
              lbsPerGallon: 6,
            },
            unit,
          ),
        );
        now.querySelectorAll(".sdc-value").forEach(look);
      }
      const to = document.querySelector(".sdc-next .sdc-to");
      to.textContent = "WWWWW";
      const alt = document.querySelector(".sdc-next .sdc-huge");
      alt.childNodes[1].data = "45,000";
      [to, alt].forEach(look);
      const row = document.querySelector(".sdc-row");
      const widest = ["108", "1:08", "288°M"];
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
      return found;
    });
    await page.context().close();
    if (wrong.length > 0) {
      throw new Error(
        "flight-" + width + ": don't fit on their line: " + wrong.join("; "),
      );
    }
  }
}

/**
 * Renders every state at each of its widths, and hands each to take,
 * with its file's name and its PNG, in turn.
 */
async function render(browser, take) {
  const states = fs.readFileSync(path.join(__dirname, "states.js"), "utf8");
  const byWidth = statesByWidth(states);
  const open = opener(browser, states);
  await checkValues(open);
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
async function update(browser, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const optimise = await oxipng();
  await render(browser, async (name, png) => {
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
async function check(browser, dir, out) {
  fs.mkdirSync(out, { recursive: true });
  const optimise = await oxipng();
  const committed = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".png"))
    : [];
  const names = [];
  const failed = [];
  await render(browser, async (name, png) => {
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
  const browser = await chromium.launch({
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
  });
  try {
    if (!checking) {
      await update(browser, args[0]);
      return;
    }
    const failed = await check(browser, args[1], args[2]);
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
    await browser.close();
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exitCode = 1;
});
