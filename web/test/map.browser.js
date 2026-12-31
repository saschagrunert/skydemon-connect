/**
 * The small map of the plan page: all routes of the flight over the ground, the
 * picked one in blue, and the place the drawing reads out.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  becomesTrue,
  exampleFile,
  open,
  settled,
  tap,
  tappable,
} from "./pilot.js";

const FILES = "**/terrain/*";
const map = (page) => page.locator(".fd-map");
const label = (page) => map(page).getAttribute("aria-label");
const names = (page) => map(page).locator("text").allTextContents();
const line = (page) => map(page).locator(".fd-line").last().getAttribute("d");

async function openExample(page, url) {
  await page.goto(url);
  await tap(page, "example");
  await map(page).locator("canvas").waitFor();
}

browserTest(
  "the map has all routes, and picks the one that is clicked",
  PC,
  async ({ page, url }) => {
    await openExample(page, url);
    assert.equal(await label(page), "Map of EDKB-EDFE, via SGB");
    const shown = await names(page);
    for (const name of ["EDKB", "EDFE", "SGB", "via KOBLN", "via GIESN"]) {
      assert.ok(shown.includes(name), `${name} of ${shown}`);
    }
    assert.ok(!shown.includes("via SGB"));
    const before = await line(page);

    // Halfway along it, away from the picked one.
    const other = map(page).locator(".fd-map-hit").first();
    await other.scrollIntoViewIfNeeded();
    const { x, y } = await other.evaluate((path) => {
      const at = path
        .getPointAtLength(path.getTotalLength() / 2)
        .matrixTransform(path.getScreenCTM());
      return { x: at.x, y: at.y };
    });
    await page.mouse.click(x, y);
    await settled(page);
    assert.match(await label(page), /, via (KOBLN|GIESN)$/);
    assert.notEqual(await line(page), before);
    assert.ok((await names(page)).includes("via SGB"));
  },
);

browserTest(
  "the map marks the place the drawing reads out",
  PC,
  async ({ page, url }) => {
    await openExample(page, url);
    const mark = map(page).locator(".fd-map-at");
    assert.equal(await mark.isVisible(), false);
    const point = page.locator(".legs tbody tr").nth(2);
    await point.hover();
    await mark.waitFor();
    const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
    const [x, y] = middle(await mark.boundingBox());
    const [atX, atY] = middle(
      await map(page).locator(".fd-symbol:has(circle.fd-full)").boundingBox(),
    );
    assert.ok(Math.hypot(x - atX, y - atY) < 2, `${x - atX}, ${y - atY}`);
    await page.mouse.move(0, 0);
    await mark.waitFor({ state: "hidden" });
  },
);

browserTest(
  "the map fits on any screen, without its ground, too",
  { ...PHONE, wrong: /503/ },
  async ({ page, url }) => {
    await page.route(FILES, (route) =>
      route.fulfill({ status: 503, body: "" }),
    );
    await page.goto(url);
    await open(page, await exampleFile("EDKB-EDFE.flightplan"));
    await map(page).locator("svg").waitFor();
    assert.equal(await map(page).locator("canvas").count(), 0);
    // Its only route is called as the flight is.
    assert.equal(await label(page), "Map of EDKB-EDFE");
    for (const width of [195, 320, 390, 744, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await settled(page);
      assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);
      const box = await map(page).boundingBox();
      const drawn = await map(page).locator("svg").boundingBox();
      assert.ok(Math.abs(box.width - drawn.width) < 1, String(width));
    }
  },
);

browserTest(
  "the map's names are as large as the reader's text",
  PC,
  async ({ page, url }) => {
    await openExample(page, url);
    /**
     * How high a name is, how wide the map is in its own px, its boxes, and
     * the names that aren't all in it.
     */
    const sizes = () =>
      page.evaluate(() => {
        const frame = document.querySelector(".fd-map");
        const drawn = frame.querySelector("svg");
        const box = (one) => {
          const { x, y, width, height } = one.getBoundingClientRect();
          return [x, y, width, height].map(Math.round).join();
        };
        return {
          name: drawn.querySelector("text.fd-bold").getBoundingClientRect()
            .height,
          across: drawn.viewBox.baseVal.width,
          width: frame.clientWidth,
          boxes: [frame, drawn, frame.querySelector("canvas")].map(box),
          out: [...drawn.querySelectorAll("text")]
            .filter((one) => {
              const [inner, outer] = [one, frame].map((each) =>
                each.getBoundingClientRect(),
              );
              return (
                inner.left < outer.left ||
                inner.right > outer.right ||
                inner.top < outer.top ||
                inner.bottom > outer.bottom
              );
            })
            .map((one) => one.textContent),
        };
      });
    const usual = await sizes();
    assert.equal(usual.across, usual.width);
    let before = usual.across;
    for (const [text, width, times] of [
      [32, 1440, 2],
      [24, 320, 1.5],
      // No more than there is room for, as the drawing.
      [32, 320, 1.5],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((px) => {
        document.documentElement.style.fontSize = `${px}px`;
      }, text);
      await settled(page);
      await page.waitForFunction(
        (was) =>
          document.querySelector(".fd-map svg").viewBox.baseVal.width !== was,
        before,
      );
      const large = await sizes();
      before = large.across;
      const scale = large.width / large.across;
      const where = `${text} px at ${width} px`;
      assert.ok(Math.abs(large.name / usual.name - scale) < 0.05, where);
      assert.ok(scale >= times && scale <= 2, `${where}: ${scale}`);
      // The lines are still on their ground, and the ends have their names.
      assert.equal(new Set(large.boxes).size, 1, `${where}: ${large.boxes}`);
      for (const name of ["EDKB", "EDFE"]) {
        assert.ok((await names(page)).includes(name), `${where}: ${name}`);
      }
      assert.deepEqual(large.out, [], where);
    }
  },
);

/** The server of the chart's tiles, and what one is asked for by. */
const TILES = "https://nwy-tiles-api.prod.newaydata.com/tiles/";
const TILE =
  /^(\d+)\/(\d+)\/(\d+)\.(jpg|png)\?path=latest\/(base|aero)\/latest$/;

/** What the server answers where it has no chart, a clear picture, and a fault. */
const CLEAR = {
  contentType: "image/svg+xml",
  headers: { "access-control-allow-origin": "*" },
  body: '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"/>',
};
const FAULT = { status: 503, body: "" };

/**
 * A test with a chart of plain tiles, by the names of what was asked for, or
 * with the same answer for each.
 */
function chartTest(name, options, fn, missing = null) {
  const asked = [];
  browserTest(
    name,
    {
      ...options,
      answer: (request) => {
        if (!request.url().startsWith(TILES)) {
          return null;
        }
        const tile = request.url().slice(TILES.length);
        assert.match(tile, TILE);
        // Not told the page's address.
        assert.equal(request.headers().referer, undefined);
        asked.push(tile);
        return !missing
          ? {
              contentType: "image/svg+xml",
              headers: { "access-control-allow-origin": "*" },
              body: `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><path fill="${tile.includes("base") ? "#dfe8d8" : "none"}" stroke="#223" d="M1 1h510v510H1z"/></svg>`,
            }
          : missing;
      },
    },
    async (all) => {
      asked.length = 0;
      await fn({ ...all, asked });
    },
  );
}

const large = (page) => page.locator(".big-map");
const note = (page) => page.locator(".map .chart-note");
const levelOf = (tile) => Number(tile.split("/")[0]);
/** The share of the large map that is seen, by its ground. */
const shareSeen = (page) =>
  large(page)
    .locator(".fd-land")
    .evaluate(
      (land) =>
        1 / new globalThis.DOMMatrix(getComputedStyle(land).transform).a,
    );
/** Has an airfield beside the flight's, which the example has none of. */
const withSiegerland = (page) =>
  page.route("**/airports.txt", async (route) => {
    const text = await (await route.fetch()).text();
    const [head, ...lines] = text.trimEnd().split("\n");
    lines.push(
      "M\tEDGS\tSiegerland\t50.7077\t8.083\t1966\t13 1620 asphalt 4 4",
    );
    const latitude = (line) => Number(line.split("\t")[3]);
    lines.sort((a, b) => latitude(a) - latitude(b));
    const body = [head, ...lines, ""].join("\n");
    await route.fulfill({ contentType: "text/plain", body });
  });

chartTest(
  "the chart is below the map once it is turned on, and stays so",
  PHONE,
  async ({ page, url, asked }) => {
    await withSiegerland(page);
    await openExample(page, url);
    await settled(page);
    assert.deepEqual(asked, []);
    const button = act(page, "chart");
    assert.equal(await button.getAttribute("aria-pressed"), "false");
    const others = () => map(page).locator(".fd-far").count();
    assert.ok((await others()) > 0);

    await tap(page, "chart");
    await note(page).getByText("© open flightmaps, OpenStreetMap").waitFor();
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.ok(asked.length > 0);
    assert.equal(new Set(asked).size, asked.length);
    // The chart has the other airfields itself. The ground is below it still.
    assert.equal(await others(), 0);
    assert.equal(await map(page).locator("canvas").count(), 1);
    assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);

    const before = asked.length;
    await page.reload();
    await note(page).getByText("© open flightmaps").waitFor();
    assert.ok(asked.length >= before);

    await tap(page, "chart");
    await note(page).waitFor({ state: "hidden" });
    assert.ok((await others()) > 0);
    assert.equal(await map(page).locator(".fd-chart img").count(), 0);
    const last = asked.length;
    await page.reload();
    await map(page).locator("canvas").waitFor();
    await settled(page);
    assert.equal(asked.length, last);
  },
);

for (const [why, missing, words] of [
  ["without a chart there", CLEAR, "No chart here"],
  ["as the chart doesn't come", FAULT, "The chart didn't come"],
]) {
  chartTest(
    `${why} the map stays as it is`,
    { ...PHONE, wrong: /503|CORS|access control/ },
    async ({ page, url }) => {
      await withSiegerland(page);
      await openExample(page, url);
      const before = await names(page);
      await tap(page, "chart");
      await note(page).getByText(words).waitFor();
      assert.equal(await map(page).locator(".fd-ground").count(), 1);
      assert.equal(await map(page).locator(".fd-chart img").count(), 0);
      assert.deepEqual((await names(page)).sort(), before.sort());
      assert.deepEqual(await faults(page, { touch: true, cuts: true }), []);
    },
    missing,
  );
}

for (const [device, options] of Object.entries({ PC, phone: PHONE })) {
  chartTest(
    `a tap opens the map large, and it comes closer, on a ${device}`,
    options,
    async ({ page, url, asked }) => {
      await openExample(page, url);
      // Beside its lines and buttons.
      await map(page).click({ position: { x: 12, y: 12 } });
      await large(page).locator("canvas").waitFor();
      assert.equal(await shareSeen(page), 1);
      const sized = await large(page).locator(".fd-map").boundingBox();
      const small = await page.locator(".map .fd-map").boundingBox();
      assert.ok(sized.height > 2 * small.height, String(sized.height));
      assert.deepEqual(asked, []);

      await tap(page, "chart-large");
      const button = act(page, "chart-large");
      await becomesTrue(async () => asked.length > 0);
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      await large(page)
        .getByRole("link", { name: "open flightmaps" })
        .waitFor();
      await large(page)
        .getByRole("link", { name: "Report a mistake" })
        .waitFor();
      // It is as large as before, with whose it is below it.
      const now = await large(page).locator(".fd-map").boundingBox();
      assert.deepEqual(now, sized);
      await settled(page);
      assert.deepEqual(
        await faults(page, { touch: options === PHONE, cuts: true }),
        [],
      );

      const first = Math.max(...asked.map(levelOf));
      const closer = act(page, "closer");
      const isClosest = async () =>
        (await closer.getAttribute("aria-disabled")) === "true";
      while (!(await isClosest())) {
        await closer.click();
      }
      await becomesTrue(() => asked.some((tile) => levelOf(tile) === 12));
      assert.ok(first < 12);
      // None of the levels on the way were asked for, but where it stayed.
      assert.equal(Math.max(...asked.map(levelOf)), 12);
      const closest = await shareSeen(page);
      assert.ok(closest < 0.1, String(closest));

      await large(page).locator(".fd-map").focus();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("-");
      }
      await becomesTrue(async () => (await shareSeen(page)) === 1);

      await tap(page, "close");
      await large(page).waitFor({ state: "hidden" });
      // The small one has it, too.
      await note(page).getByText("© open flightmaps").waitFor();
    },
  );
}

browserTest(
  "the mouse moves the large map, and picks a route only by a click",
  PC,
  async ({ page, url }) => {
    await openExample(page, url);
    await tap(page, "map");
    // A sheet takes no tap at first.
    await tappable(page);
    const big = large(page).locator(".fd-map");
    await big.locator("canvas").waitFor();
    const picked = () => big.getAttribute("aria-label");
    assert.equal(await picked(), "Map of EDKB-EDFE, via SGB");
    const onRoute = () =>
      big
        .locator(".fd-map-hit")
        .first()
        .evaluate((path) => {
          const at = path
            .getPointAtLength(path.getTotalLength() / 2)
            .matrixTransform(path.getScreenCTM());
          return { x: at.x, y: at.y };
        });
    const start = await onRoute();
    await page.mouse.move(start.x, start.y);
    await page.mouse.wheel(0, -400);
    await becomesTrue(async () => (await shareSeen(page)) < 0.6);
    await settled(page);
    // What was below the mouse is there still.
    const from = await big.boundingBox();
    const place = [start.x - from.x, start.y - from.y];
    assert.ok(place.every((one) => one > 0));

    const left = () =>
      big
        .locator(".fd-land")
        .evaluate((land) => land.getBoundingClientRect().left);
    const before = await left();
    await page.mouse.down();
    await page.mouse.move(start.x - 60, start.y, { steps: 4 });
    await page.mouse.up();
    await becomesTrue(async () => (await left()) < before - 50);
    assert.ok(Math.abs((await left()) - before + 60) < 2);
    assert.equal(await picked(), "Map of EDKB-EDFE, via SGB");

    // From beside the routes, and let go there or beside the sheet, it stays
    // open, as nothing was tapped.
    const beside = [from.x + 40, from.y + from.height - 40];
    for (const to of [
      [from.x + 90, beside[1]],
      [2, 2],
    ]) {
      await page.mouse.move(...beside);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 4 });
      await page.mouse.up();
      await settled(page);
      assert.ok(await big.isVisible(), String(to));
    }

    await big.focus();
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press("-");
    }
    await becomesTrue(async () => (await shareSeen(page)) === 1);
    await settled(page);
    const { x, y } = await onRoute();
    await page.mouse.click(x, y);
    await becomesTrue(async () => /via (KOBLN|GIESN)$/.test(await picked()));

    await page.goBack();
    await big.waitFor({ state: "hidden" });
    assert.match(await label(page), /via (KOBLN|GIESN)$/);
  },
);

browserTest(
  "two fingers bring the large map closer",
  { ...PHONE, only: "chromium" },
  async ({ page, url }) => {
    await openExample(page, url);
    await tap(page, "map");
    // A sheet takes no tap at first.
    await tappable(page);
    const big = large(page).locator(".fd-map");
    await big.locator("canvas").waitFor();
    const { x, y, width, height } = await big.boundingBox();
    const [midX, midY] = [x + width / 2, y + height / 2];
    const session = await page.context().newCDPSession(page);
    const touch = (type, apart) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: apart
          ? [-apart, apart].map((by, id) => ({ x: midX + by, y: midY, id }))
          : [],
      });
    await touch("touchStart", 30);
    for (const apart of [40, 60, 80, 90]) {
      await touch("touchMove", apart);
    }
    await touch("touchEnd");
    await becomesTrue(async () => (await shareSeen(page)) < 0.5);
    const share = await shareSeen(page);
    // Three times as far apart, but for where a finger began to move it.
    assert.ok(share > 0.28 && share < 0.45, String(share));
  },
);
