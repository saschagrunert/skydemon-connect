/**
 * The small map of the plan page: all routes of the flight over the ground, the
 * picked one in blue, and the place the drawing reads out.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import { PC, PHONE, exampleFile, open, settled, tap } from "./pilot.js";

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
