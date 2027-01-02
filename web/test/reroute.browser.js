/**
 * A route changed on the page: points put in, moved and taken out, and other
 * altitudes, with what that takes as it is done, and the changed route beside
 * the one it is of. What the file has then, internal/webplan tests.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { faults } from "./measures.js";
import {
  PC,
  PHONE,
  act,
  becomesTrue,
  flightsKept,
  hold,
  open,
  row,
  savedBy,
  settled,
  tap,
  tappable,
  textOf,
} from "./pilot.js";

const THERE = "EDKB-EDFE.flightplan";
const RHINE = "EDKB-EDFE Rhine.flightplan";

const pane = (page) => page.locator(".pane");
const field = (page, name) => pane(page).getByLabel(name, { exact: true });
const press = (page, name) =>
  pane(page).getByRole("button", { name, exact: true }).click();
const sums = (page) => textOf(pane(page).locator(".sums"));
const findings = (page) => textOf(pane(page).locator(".findings"));
/** The points in their order, by their codes, and the altitudes between. */
const way = async (page) => ({
  points: await pane(page).locator(".stop b").allInnerTexts(),
  levels: await pane(page)
    .locator(".leg-of input")
    .evaluateAll((all) => all.map(({ value }) => value)),
});
const source = (page) => textOf(page.locator(".src"));
const legs = (page) => page.locator(".legs .point b").allInnerTexts();

async function fly(page, url, ...files) {
  await page.goto(url);
  await open(page, ...files);
  await page.locator(".facts").waitFor();
}

async function change(page) {
  await tap(page, "change-route");
  await pane(page).locator(".stops").waitFor();
}

/** Types a point, and waits until it is the first one found. */
async function seek(page, text, id) {
  await field(page, "Add a point").fill(text);
  await pane(page)
    .locator(".findings button b")
    .first()
    .getByText(id, { exact: true })
    .waitFor();
}

for (const [where, how] of Object.entries({ PHONE, PC })) {
  browserTest(
    `a route is changed beside the pilot's own: ${where}`,
    how,
    async ({ page, url }) => {
      await fly(page, url, RHINE);
      await change(page);
      const own = await way(page);
      assert.deepEqual(own, {
        points: ["EDKB", "1", "2", "3", "4", "EDFE"],
        levels: ["1,500", "2,500", "2,500", "3,500", "3,500"],
      });
      const before = await sums(page);
      assert.match(before, /^Distance 86 NM Time 48 min Fuel 14\.5 L$/);

      // Put in where it is the least way more, at the altitude there.
      await seek(page, "frankfurt", "EDDF");
      assert.equal(
        await findings(page),
        "EDDF Frankfurt Main on the way EDFE Frankfurt-Egelsbach in the route",
      );
      await tap(page, "put-point 0");
      assert.deepEqual(await way(page), {
        points: ["EDKB", "1", "2", "3", "4", "EDDF", "EDFE"],
        levels: ["1,500", "2,500", "2,500", "3,500", "3,500", "3,500"],
      });
      assert.match(await sums(page), /^Distance 86 NM \+0\.1 Time 48 min Fuel/);
      await pane(page).evaluate((sheet) => sheet.scrollTo(0, 0));
      assert.deepEqual(await faults(page, { touch: where === "PHONE" }), []);

      // Moved, its leg's altitude stays, and so does the focus.
      await press(page, "Move 1");
      await press(page, "Move 1 down");
      assert.deepEqual(await way(page), {
        points: ["EDKB", "2", "1", "3", "4", "EDDF", "EDFE"],
        levels: ["1,500", "2,500", "2,500", "3,500", "3,500", "3,500"],
      });
      assert.equal(
        await page.evaluate(() =>
          document.activeElement.getAttribute("aria-label"),
        ),
        "Move 1 down",
      );
      await press(page, "Remove 3");
      assert.deepEqual(await way(page), {
        points: ["EDKB", "2", "1", "4", "EDDF", "EDFE"],
        levels: ["1,500", "2,500", "3,500", "3,500", "3,500"],
      });
      await press(page, "Undo");
      // What is typed stays as a point goes, and Undo takes back one by one.
      await field(page, "Altitude to 1").fill("");
      await press(page, "Remove 4");
      assert.deepEqual((await way(page)).levels, [
        ...["1,500", "", "2,500", "3,500", "3,500"],
      ]);
      await press(page, "Undo");
      await press(page, "Undo");
      await field(page, "Altitude to 2").fill("45");
      await field(page, "Altitude to EDFE").fill("4500 ft");
      await field(page, "Altitude to EDFE").blur();
      assert.deepEqual(await way(page), {
        points: ["EDKB", "2", "1", "3", "4", "EDDF", "EDFE"],
        levels: ["FL45", "2,500", "2,500", "3,500", "3,500", "4,500"],
      });
      assert.equal(
        await sums(page),
        "Distance 129 NM +43 Time 1 h 12 +24 Fuel 21.8 L +7.3",
      );

      // Beside the pilot's own, and picked.
      await tap(page, "apply-route");
      await pane(page).waitFor({ state: "hidden" });
      await settled(page);
      const now = ["EDKB", "1", "2", "3", "4", "EDDF", "EDFE"];
      assert.match(await source(page), /^SkyDemon route/);
      assert.deepEqual(await legs(page), now);
      assert.ok(await row(page, "Rhine").isVisible());
      assert.ok(await row(page, "via EDDF").isChecked());
      assert.match(
        await textOf(page.locator(".notes")),
        /Changed here: not planned around airspace\./,
      );
      const { name, text } = await savedBy(page, () => tap(page, "new-file"));
      assert.equal(name, "EDKB-EDFE changed via EDDF.flightplan");
      assert.doesNotMatch(text, /SkyDemonConnect/);

      // It is kept as any other, and closed it leaves the pilot's own.
      await flightsKept(page, 1);
      await page.reload();
      await page.locator(".facts").waitFor();
      assert.deepEqual(await legs(page), now);
      await tap(page, "close-route");
      await settled(page);
      assert.deepEqual(await legs(page), own.points);
      assert.equal(await act(page, "close-route").count(), 0);
    },
  );
}

/** Drags a point by its grip over the place of another, and says what was there. */
async function drag(page, id, over, { until = () => {}, by = "grip" } = {}) {
  // The buttons take nothing right after another tap.
  await tappable(page);
  const stop = (called) =>
    pane(page)
      .locator(".stop")
      .filter({ has: page.locator("b").getByText(called, { exact: true }) });
  const at = await stop(id)
    .locator(by === "grip" ? ".hold" : ".called")
    .boundingBox();
  const to = await stop(over).boundingBox();
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, (y + to.y + to.height / 2) / 2, { steps: 4 });
  await page.mouse.move(x, to.y + to.height / 2, { steps: 4 });
  await until();
  await page.mouse.up();
}

for (const [where, how] of Object.entries({ PHONE, PC })) {
  browserTest(
    `a point is dragged to another place: ${where}`,
    how,
    async ({ page, url }) => {
      await fly(page, url, RHINE);
      await change(page);
      const own = await way(page);
      const before = await sums(page);
      // What it takes follows before it is let go of.
      await drag(page, "1", "3", {
        until: async () => {
          await pane(page).locator(".taken").waitFor();
          assert.notEqual(await sums(page), before);
          await settled(page);
          const tops = await pane(page)
            .locator(".stop")
            .evaluateAll((all) =>
              all
                .toSorted(
                  (a, b) =>
                    a.getBoundingClientRect().top -
                    b.getBoundingClientRect().top,
                )
                .map((one) => one.querySelector("b").textContent),
            );
          assert.deepEqual(tops, ["EDKB", "2", "3", "1", "4", "EDFE"]);
        },
      });
      assert.deepEqual(await way(page), {
        points: ["EDKB", "2", "3", "1", "4", "EDFE"],
        levels: own.levels,
      });
      assert.equal(
        await page.evaluate(() => document.activeElement.textContent),
        await textOf(pane(page).locator(".stop").nth(3)),
      );
      // One step back, and nowhere beyond the airfields.
      await press(page, "Undo");
      assert.deepEqual(await way(page), own);
      await drag(page, "3", "EDKB", { by: "row" });
      assert.deepEqual((await way(page)).points, [
        ...["EDKB", "3", "1", "2", "4", "EDFE"],
      ]);

      // Given up with Escape the sheet stays, as it was.
      await drag(page, "2", "3", {
        until: () => page.keyboard.press("Escape"),
      });
      assert.deepEqual((await way(page)).points, [
        ...["EDKB", "3", "1", "2", "4", "EDFE"],
      ]);
      assert.equal(await pane(page).locator(".taken").count(), 0);

      // Without dragging: a tap has the ways, and so have the keys.
      await press(page, "Move 3");
      assert.deepEqual(await faults(page, { touch: where === "PHONE" }), []);
      await press(page, "Move 3 down");
      await act(page, "hold 1").press("ArrowUp");
      assert.deepEqual((await way(page)).points, [
        ...["EDKB", "1", "3", "2", "4", "EDFE"],
      ]);
    },
  );
}

/** Where the points of the route are that can be dragged, in the window. */
const handles = (page) =>
  pane(page)
    .locator(".fd-handle")
    .evaluateAll((all) =>
      all.map((one) => {
        const { x, y, width, height } = one.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }),
    );

async function dragOnMap(page, from, by, until = () => {}) {
  await tappable(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 });
  await until();
  await page.mouse.up();
  await settled(page);
}

for (const [where, how] of Object.entries({ PHONE, PC })) {
  browserTest(
    `the route is changed on the map: ${where}`,
    how,
    async ({ page, url }) => {
      const touch = where === "PHONE";
      await fly(page, url, RHINE);
      // From the large map, which has all of the route in sight here, too.
      await tap(page, "map");
      await press(page, "Change the route");
      const map = pane(page).locator(".on-a-map .fd-map");
      await map.locator(".fd-handle").nth(3).waitFor();
      await pane(page).getByText("Drag a point, or a leg").waitFor();
      await settled(page);
      assert.deepEqual(await faults(page, { touch }), []);
      const before = await sums(page);
      const own = await handles(page);
      const points = async () => {
        await press(page, "List");
        const { points, levels } = await way(page);
        await press(page, "On the map");
        await map.locator(".fd-handle").first().waitFor();
        await settled(page);
        return { points, levels };
      };
      const { levels } = await points();

      // A point to a place where nothing is known: what it takes follows.
      await dragOnMap(page, own[1], { x: 50, y: 30 }, () =>
        becomesTrue(async () => (await sums(page)) !== before),
      );
      const station = pane(page).locator(".map-point");
      const id = await station.locator("b").innerText();
      assert.match(id, /^\d{6}N\d{7}E$/);
      assert.deepEqual(await faults(page, { touch }), []);
      assert.deepEqual(await points(), {
        points: ["EDKB", "1", id, "3", "4", "EDFE"],
        levels,
      });

      // A leg has one put in, and a tap on it a way to remove it.
      const now = await handles(page);
      const middle = {
        x: (now[1].x + now[2].x) / 2,
        y: (now[1].y + now[2].y) / 2,
      };
      await dragOnMap(page, middle, { x: 25, y: -40 });
      assert.equal((await handles(page)).length, 5);
      assert.equal((await points()).points.length, 7);
      await tappable(page);
      const [, , put] = await handles(page);
      await page.mouse.click(put.x, put.y);
      await settled(page);
      // That picked it no longer.
      await pane(page).getByText("Drag a point, or a leg").waitFor();
      await page.mouse.click(put.x, put.y);
      await station.getByRole("button").click();
      await becomesTrue(async () => (await handles(page)).length === 4);

      // Beside the route the map itself goes, and nothing is changed.
      const from = await map.boundingBox();
      const corner = { x: from.x + 30, y: from.y + from.height * 0.6 };
      const [was] = await handles(page);
      await dragOnMap(page, corner, { x: 40, y: 0 });
      const [is] = await handles(page);
      assert.ok(Math.abs(is.x - was.x - 40) < 2, `${was.x} to ${is.x}`);

      for (let i = 0; i < 3; i++) {
        await press(page, "Undo");
      }
      assert.equal(await sums(page), before);
      assert.ok(await act(page, "undo-route").isDisabled());

      await dragOnMap(page, (await handles(page))[1], { x: -40, y: 20 });
      await press(page, "Apply");
      await page.locator(".pane").waitFor({ state: "hidden" });
      if (touch) {
        // The ground goes before it.
        await page
          .locator(".notes")
          .getByText("No higher than the highest ground")
          .waitFor();
        await tap(page, "more-notes");
      }
      await page
        .locator(".notes")
        .getByText("Changed here: not planned around airspace.")
        .waitFor();
    },
  );
}

browserTest(
  "what is none is said, and without a change nothing is added",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await change(page);
    const own = await way(page);
    await field(page, "Add a point").fill("xqz");
    await pane(page)
      .getByText("No airfield, radio aid or reporting point")
      .waitFor();
    await page.keyboard.press("Enter");
    assert.ok(await pane(page).isVisible());
    await seek(page, "EDKB", "EDKB");
    assert.ok(await act(page, "put-point 0").isDisabled());
    await field(page, "Add a point").fill("50.5605, 7.1747");
    await page.keyboard.press("Enter");
    assert.equal((await way(page)).points.length, own.points.length + 1);
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "add-point",
    );
    await tap(page, "undo-route");
    assert.deepEqual(await way(page), own);

    await field(page, "Altitude to EDFE").fill("high");
    await tap(page, "apply-route");
    assert.match(await textOf(pane(page)), /In ft or as FL95, please\./);
    await field(page, "Altitude to EDFE").fill("");
    await tap(page, "apply-route");
    await pane(page).waitFor({ state: "hidden" });
    assert.match(await source(page), /^SkyDemon route/);
    assert.equal(await act(page, "close-route").count(), 0);
  },
);

browserTest(
  "without the airfields a point is put in by its position",
  { ...PC, wrong: /airports\.txt|Failed to load|ERR_FAILED|access control/i },
  async ({ page, url }) => {
    await page.route("**/airports.txt", (route) => route.abort());
    await fly(page, url, THERE);
    await change(page);
    await pane(page).getByText("couldn't be loaded").waitFor();
    await field(page, "Add a point").fill("503338N0071029E");
    await page.keyboard.press("Enter");
    await tap(page, "apply-route");
    await pane(page).waitFor({ state: "hidden" });
    await act(page, "close-route").waitFor();
  },
);

browserTest(
  "the sheet names the points as the airfields come, and finds them then",
  PC,
  async ({ page, url }) => {
    const release = await hold(page, "airports.txt");
    await fly(page, url, THERE);
    await change(page);
    await field(page, "Add a point").fill("EDDF");
    assert.equal(await findings(page), "");
    release();
    await seek(page, "EDDF", "EDDF");
    assert.match(await textOf(pane(page)), /EDKB Bonn-Hangelar/);
    await page.keyboard.press("Enter");
    assert.match((await way(page)).points.join(" "), /^EDKB .*EDDF.* EDFE$/);
  },
);

browserTest(
  "a route closed before it is applied is there again, with Undo",
  PHONE,
  async ({ page, url }) => {
    await fly(page, url, THERE);
    await change(page);
    const own = await way(page);
    await field(page, "Add a point").fill("50.5605, 7.1747");
    await page.keyboard.press("Enter");
    const changed = await way(page);
    await tap(page, "close");
    await pane(page).waitFor({ state: "hidden" });
    await change(page);
    assert.deepEqual(await way(page), changed);
    await tap(page, "undo-route");
    assert.deepEqual(await way(page), own);
    assert.ok(await act(page, "undo-route").isDisabled());
    // Applied, the route it is of begins as it is.
    await field(page, "Add a point").fill("50.5605, 7.1747");
    await page.keyboard.press("Enter");
    await tap(page, "apply-route");
    await pane(page).waitFor({ state: "hidden" });
    await tap(page, "close-route");
    await settled(page);
    await change(page);
    assert.deepEqual(await way(page), own);
  },
);
