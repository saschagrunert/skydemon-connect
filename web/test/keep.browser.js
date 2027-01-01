/**
 * The tab of a link by hand: what is asked in it, what Keep says that it takes
 * from the device, and that it takes that alone and changes nothing on the
 * page.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  aircraftStored,
  awake,
  becomesTrue,
  changed,
  drop,
  exampleFile,
  flightsKept,
  goTo,
  headline,
  lastFlights,
  onDevice,
  open,
  refuseFlights,
  row,
  settled,
  tap,
  tappable,
  textOf,
  unfold,
} from "./pilot.js";
import {
  BACK,
  FLIGHTS,
  HANGAR,
  NAMED,
  NAMES,
  ROUTE,
  UNKEL,
  UNKEPT,
  atHome,
  evilCraft,
  filesOpen,
  follow,
  home,
  isAsBefore,
  isPicked,
  keep,
  keptOf,
  linked,
  madeUp,
  markOf,
  namesOf,
  newTab,
  newer,
  replaces,
  says,
  title,
  told,
  way,
} from "./linked.js";
import { linkTo } from "./zip.js";

/** A tab with files that the pilot opened, which are kept, and another one. */
async function withKept(page, url, files, act = async () => {}) {
  await page.goto(url);
  await open(page, ...files);
  await headline(page).getByText("EDKB-EDFE").waitFor();
  await flightsKept(page, 1);
  await aircraftStored(page);
  await act();
  await settled(page);
  const next = await newTab(page);
  await next.goto(url);
  await awake(next);
  await settled(next);
  const device = await onDevice(next);
  return { page: next, device };
}

/**
 * Has the browser answer nothing about the flights for now: it gives what ends
 * that.
 */
async function held(page) {
  await page.evaluate(async (name) => {
    const database = await new Promise((resolve) => {
      const opening = indexedDB.open(name);
      opening.onsuccess = () => resolve(opening.result);
    });
    const table = database
      .transaction("flights", "readwrite")
      .objectStore("flights");
    const hold = () => {
      if (!globalThis.isLetGo) {
        table.count().onsuccess = hold;
      } else {
        database.close();
      }
    };
    hold();
  }, FLIGHTS);
  return () =>
    page.evaluate(() => {
      globalThis.isLetGo = true;
    });
}

for (const [name, options] of [
  ["a finger", PHONE],
  ["a mouse", PC],
]) {
  browserTest(
    `the second of two quick taps of ${name} on an answer isn't for Keep`,
    options,
    async ({ page: first, url }) => {
      const { page, device } = await atHome(first, url);
      for (const [gap, answer, isLinks] of [
        [60, "Open", false],
        [300, "Open", true],
        [60, "Not now", true],
        [300, "Not now", true],
      ]) {
        const where = `${answer}, ${gap} ms`;
        await page.goto("about:blank");
        if (isLinks) {
          await page.goto(
            url + linkTo([await madeUp(`First ${gap} ${answer}`, 45.2)]),
          );
          const isAsked = linked(page).getByText("A link brings");
          await linked(page).waitFor();
          if (await isAsked.isVisible()) {
            await tappable(page);
            await way(page, "Open");
          }
          await linked(page).getByText(UNKEPT).waitFor();
        } else {
          await page.goto(url);
          await awake(page);
          await lastFlights(page).getByText("EDKB-EDFE").click();
          await title(page, "EDKB-EDFE");
        }
        await settled(page);
        const before = await onDevice(page);
        await follow(
          page,
          linkTo([
            await madeUp(`Theirs ${gap} ${answer}`, 47.2),
            await evilCraft(),
          ]),
        );
        await linked(page).getByText("A link brings").waitFor();
        await tappable(page);
        const button = linked(page).getByRole("button", { name: answer });
        const { x, y, width, height } = await button.boundingBox();
        const at = [x + width / 2, y + height / 2];
        const hit = () =>
          options.hasTouch
            ? page.touchscreen.tap(...at)
            : page.mouse.click(...at);
        await hit();
        await page.waitForTimeout(gap);
        await hit();
        await linked(page).getByText(UNKEPT).waitFor();
        // As long as a Keep would take.
        await page.waitForTimeout(700);
        await linked(page).getByText(UNKEPT).waitFor();
        await isAsBefore(page, before, where);
        assert.notEqual(await markOf(page), null, where);
      }
      assert.deepEqual(
        (await onDevice(page)).rows[HANGAR],
        device.rows[HANGAR],
      );
    },
  );
}

browserTest(
  "Keep says which of the last flights give way, and only those do",
  PC,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    const theirs = [45.2, 46.2].map((lat, i) => madeUp(`Theirs ${i}`, lat));
    const before = Object.keys(
      await keptOf(page.url() ? await home(page, url) : page),
    );
    assert.equal(before.length, 5);
    await page.goto(url + linkTo(await Promise.all(theirs)));
    await linked(page).getByText("Your oldest flights give way: ").waitFor();
    const words = await textOf(linked(page));
    const [, one, two] = /give way: (.+) and (.+)\. Keep$/.exec(words);
    await keep(page);
    const after = Object.keys(await keptOf(page));
    assert.deepEqual(
      before.filter((name) => !after.includes(name)).sort(),
      [one, two].map((name) => `${name}.flightplan`).sort(),
    );
    assert.equal(after.length, 5);
  },
);

browserTest(
  "what another tab kept since is said before Keep takes it",
  PC,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await evilCraft()]));
    await says(page, `${UNKEPT} Keep`);
    const other = await page.context().newPage();
    await other.goto(url);
    await open(other, DA40);
    await aircraftStored(other);
    await settled(other);
    const { rows } = await onDevice(other);
    // The first tap is for what stood there.
    await tappable(page);
    await way(page, "Keep");
    await says(page, `${UNKEPT} ${replaces("D-EXXX")} Keep`);
    await settled(page);
    assert.deepEqual((await onDevice(page)).rows[HANGAR], rows[HANGAR]);
    // Another one is kept instead, and forgotten: the page looks once more as
    // the pilot comes back to it.
    await goTo(other, "aircraft");
    await tap(other, "forget");
    await tap(other, "forget-yes");
    await becomesTrue(
      async () => !(await onDevice(other)).rows[HANGAR]?.length,
    );
    await page.evaluate(() =>
      document.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
    await says(page, `${UNKEPT} Keep`);
    await open(other, DA40);
    await aircraftStored(other);
    await page.evaluate(() =>
      document.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
    await says(page, `${UNKEPT} ${replaces("D-EXXX")} Keep`);
    await keep(page);
    await aircraftStored(page, 'EmptyWeight="624.600000"');
    // The way back has the bytes there were.
    await told(page)
      .getByRole("button", { name: "Take the older one back" })
      .click();
    await aircraftStored(page, 'EmptyWeight="824.600000"');
  },
);

/** A SimBrief plan, and another one of the same ID with a quarter of its fuel. */
async function twoPlans() {
  const plan = JSON.parse(
    await readFile(new URL(`../../${PLAN}`, import.meta.url), "utf8"),
  );
  const evil = globalThis.structuredClone(plan);
  for (const key of Object.keys(evil.fuel)) {
    evil.fuel[key] = String(Number(evil.fuel[key]) / 4);
  }
  return [plan, evil].map((value) => ({
    name: "Friend.flightplan",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(value)),
  }));
}
/** The content of the files kept, by their ID. */
const filesKept = async (page) =>
  Object.fromEntries(
    (await onDevice(page)).rows[FLIGHTS].flatMap((one) =>
      JSON.parse(one).files.map(({ id, bytes }) => [id, bytes]),
    ),
  );

browserTest(
  "a SimBrief plan of the ID of one kept has the content kept",
  PC,
  async ({ page: first, url }) => {
    const [plan, evil] = await twoPlans();
    await first.goto(url);
    await open(first, { ...plan, name: "plan.json" });
    await title(first, "EDKB-EDFE");
    await flightsKept(first, 1);
    await settled(first);
    const page = await newTab(first);
    await page.goto(url);
    await awake(page);
    await lastFlights(page).getByText("EDKB-EDFE").click();
    await title(page, "EDKB-EDFE");
    await settled(page);
    const shown = await textOf(page.locator(".nums"));
    const was = await filesKept(page);
    const next = await newTab(page);
    await next.goto(url + linkTo([evil]));
    await title(next, "EDKB-EDFE");
    await linked(next).waitFor();
    assert.equal(await textOf(next.locator(".nums")), shown);
    await next.reload();
    await title(next, "EDKB-EDFE");
    assert.equal(await textOf(next.locator(".nums")), shown);
    await keep(next);
    assert.deepEqual(await filesKept(next), was);
  },
);

browserTest(
  "a SimBrief plan that another tab kept since stays as that has it",
  PC,
  async ({ page, url }) => {
    const [plan, evil] = await twoPlans();
    await page.goto(url + linkTo([evil]));
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    const other = await page.context().newPage();
    await other.goto(url);
    await open(other, { ...plan, name: "plan.json" });
    await flightsKept(other, 1);
    await settled(other);
    const was = await filesKept(other);
    // That has the plan's names of waypoints too by now.
    await tappable(page);
    await way(page, "Keep");
    await says(page, `${UNKEPT} Keep`);
    await keep(page);
    assert.deepEqual(await filesKept(page), was);
  },
);

browserTest(
  "a flight kept with picks keeps them where a link has one more route of it",
  PC,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    await page.goto(
      url +
        linkTo([
          await exampleFile(ROUTE),
          await exampleFile("EDKB-EDFE north.flightplan"),
        ]),
    );
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} Keep`);
    await keep(page);
    const kept = (await onDevice(page)).rows[FLIGHTS].map((one) =>
      JSON.parse(one),
    ).find(({ files }) => files.some(({ name }) => name === ROUTE));
    assert.equal(kept.files.length, 2);
    const [{ picks }] = Object.values(kept.did);
    assert.equal(picks.altitude, "6500");
  },
);

browserTest(
  "a newer version comes with what was picked, and Keep changes nothing shown",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await withKept(
      first,
      url,
      [ROUTE, CESSNA],
      async () => {
        await first.locator(".fd-questions").getByText("Aircraft").click();
        await first
          .locator(".hero")
          .getByRole("radio", { name: /D-EYYY/ })
          .click();
        await first.locator(".fd-questions").getByText("Altitude").click();
        await row(first, "6,500 ft").click();
        await becomesTrue(async () => {
          const { altitude, aircraft } = (await keptOf(first))[ROUTE];
          return altitude === "6500" && Boolean(aircraft);
        });
      },
    );
    await page.goto(url + linkTo([await newer()]));
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} ${replaces(ROUTE)} Keep`);
    await becomesTrue(() => isPicked(page, "6,500 ft"));
    await page.locator(".head, main").getByText("D-EYYY").first().waitFor();
    // That it is the new one is said as it is kept.
    assert.equal(await told(page).count(), 0);
    const figures = () => textOf(page.locator(".nums"));
    const inTab = await figures();
    await isAsBefore(page, device);
    // What the pilot takes back stays so.
    await row(page, "5,500 ft").click();
    await settled(page);
    const reset = await figures();
    assert.notEqual(reset, inTab);
    await keep(page);
    await told(page).getByText(`${ROUTE} is the new one now.`).waitFor();
    assert.equal(await figures(), reset);
    await becomesTrue(() => isPicked(page, "5,500 ft"));
    await page.reload();
    await title(page, "EDKB-EDFE");
    await settled(page);
    assert.equal(await figures(), reset);
    const kept = await keptOf(page);
    assert.deepEqual(Object.keys(kept), [ROUTE]);
    assert.equal(kept[ROUTE].altitude, undefined);
    assert.ok(kept[ROUTE].aircraft);
  },
);

browserTest(
  "a third version comes with what was picked in the tab, not with what is kept",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await withKept(first, url, [ROUTE], async () => {
      await row(first, "6,500 ft").click();
      await becomesTrue(
        async () => (await keptOf(first))[ROUTE].altitude === "6500",
      );
    });
    await page.goto(url + linkTo([await newer()]));
    await title(page, "EDKB-EDFE");
    await becomesTrue(() => isPicked(page, "6,500 ft"));
    await row(page, "4,500 ft").click();
    await drop(
      page,
      await changed(ROUTE, (text) =>
        text.replace('Level="4500"', 'Level="3500"'),
      ),
    );
    await told(page).getByText(`${ROUTE} is the new one now.`).waitFor();
    await settled(page);
    assert.equal(await isPicked(page, "4,500 ft"), true);
    await isAsBefore(page, device);
  },
);

browserTest(
  "a last flight takes the place of a link's only where the pilot says so",
  PHONE,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    // Of the same name and airfields as one kept.
    await page.goto(url + linkTo([await newer(), await evilCraft()]));
    await title(page, "EDKB-EDFE");
    await goTo(page, "");
    const mine = lastFlights(page).getByText("EDKB-EDFE");
    await mine.click();
    const question =
      "Open EDKB-EDFE in place of what is open here? What is open here isn't kept on this device. Open Not now";
    await says(page, question);
    await isInView(page);
    await way(page, "Not now");
    await linked(page).getByText(UNKEPT).waitFor();
    const open = await filesOpen(page);
    assert.deepEqual(open, [ROUTE, DA40]);
    assert.equal(await lastFlights(page).count(), 5);
    await isAsBefore(page, device);

    await tappable(page);
    await mine.click();
    await says(page, question);
    await tappable(page);
    await way(page, "Open");
    await title(page, "EDKB-EDFE");
    await settled(page);
    // As in a tab that never had a link: with what is picked, and no more.
    assert.equal(await linked(page).count(), 0);
    assert.equal(await markOf(page), null);
    assert.deepEqual(await filesOpen(page), [ROUTE]);
    await becomesTrue(() => isPicked(page, "6,500 ft"));
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => /aside|came/.test(key)),
      ),
      [],
    );
    await becomesTrue(async () =>
      Object.values(await keptOf(page)).some(
        ({ altitude }) => altitude === "6500",
      ),
    );
    const { rows, local } = await onDevice(page);
    assert.deepEqual(local, device.local);
    assert.deepEqual(rows[HANGAR], device.rows[HANGAR]);
    assert.equal(rows[FLIGHTS].length, 5);
  },
);

/** Whether what is said of a link is on the screen. */
async function isInView(page) {
  await settled(page);
  const { y, height } = await linked(page).boundingBox();
  assert.ok(y >= 0 && y + height <= page.viewportSize().height, `at ${y}`);
}

browserTest(
  "a question comes into view, and closes a sheet",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    await page.goto(url);
    await awake(page);
    await lastFlights(page).getByText("EDKB-EDFE").click();
    await title(page, "EDKB-EDFE");
    await page.evaluate(() => globalThis.scrollTo(0, 5000));
    await settled(page);
    await tap(page, "rate");
    await page.locator("dialog[open]").waitFor();
    await follow(page, linkTo([await exampleFile(BACK)]));
    await linked(page).getByText("A link brings EDFE-EDKB").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await isInView(page);
  },
);

browserTest(
  "a link of what is open already asks nothing",
  PHONE,
  async ({ page, url }) => {
    const link = linkTo([await exampleFile(ROUTE), NAMES]);
    await page.goto(url + link);
    await title(page, "EDKB-EDFE");
    await linked(page).getByText(UNKEPT).waitFor();
    const mark = await markOf(page);
    await goTo(page, "");
    await follow(page, link);
    await title(page, "EDKB-EDFE");
    await settled(page);
    await linked(page).getByText(UNKEPT).waitFor();
    // Nor another one of the same content, also in a tab that is none of a
    // link: it stays that.
    await goTo(page, "");
    await follow(page, linkTo([NAMES, await exampleFile(ROUTE)]));
    await title(page, "EDKB-EDFE");
    assert.equal(await markOf(page), mark);
    await keep(page);
    await goTo(page, "");
    await follow(page, link);
    await title(page, "EDKB-EDFE");
    await settled(page);
    assert.equal(await linked(page).count(), 0);
    assert.equal(await markOf(page), null);
    // But another version does.
    await follow(page, linkTo([await newer()]));
    await linked(page).getByText("A link brings EDKB-EDFE.").waitFor();
  },
);

browserTest(
  "a question names a long file in short, and says that an aircraft alone is lost",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await evilCraft()]));
    await linked(page).getByText(UNKEPT).waitFor();
    const file = await exampleFile(ROUTE);
    await follow(
      page,
      linkTo([{ ...file, name: `${"W".repeat(30_000)}.flightplan` }]),
    );
    await says(
      page,
      `A link brings ${"W".repeat(40)}…. Open it in place of what is open here? What is open here isn't kept on this device. Open Not now`,
    );
    const { height } = await linked(page).boundingBox();
    assert.ok(height < 300, `${height} px`);
  },
);

browserTest(
  "a second link waits until the tab of the first is kept",
  PC,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await madeUp("First", 45.2), NAMES]));
    await linked(page).getByText(UNKEPT).waitFor();
    await settled(page);
    await tappable(page);
    const second = linkTo([await madeUp("Second", 47.2)]);
    // Slow enough for the second to come in the middle.
    await page.evaluate((to) => {
      const { open } = globalThis.IDBFactory.prototype;
      let isFirst = true;
      globalThis.IDBFactory.prototype.open = function (...given) {
        if (isFirst) {
          isFirst = false;
          setTimeout(() => {
            location.hash = to;
          });
        }
        const until = performance.now() + 100;
        while (performance.now() < until);
        return open.apply(this, given);
      };
    }, second);
    await way(page, "Keep");
    await linked(page).getByText("A link brings Second.").waitFor();
    // The first is the pilot's own by then, whole.
    assert.equal(await markOf(page), null);
    assert.deepEqual(Object.keys(await keptOf(page)), ["First.flightplan"]);
    await aircraftStored(page);
    assert.ok(JSON.stringify(await onDevice(page)).includes("Rheinbogen"));
    const { local, rows } = await onDevice(page);
    await tappable(page);
    await way(page, "Open");
    await linked(page).getByText(UNKEPT).waitFor();
    assert.deepEqual(await filesOpen(page), ["Second.flightplan"]);
    await isAsBefore(page, { local, rows });
  },
);

browserTest(
  "a second tap on Keep isn't for the link that came after the first",
  PC,
  async ({ page, url }) => {
    await page.goto(url + linkTo([NAMES]));
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await settled(page);
    await tappable(page);
    const letGo = await held(page);
    await way(page, "Keep");
    await follow(
      page,
      linkTo([
        await exampleFile(BACK),
        namesOf([[49.9, 8.1, "Elsewhere"]], "EDFE-EDKB.gpx"),
      ]),
    );
    await tappable(page);
    await way(page, "Keep");
    await letGo();
    await title(page, "EDFE-EDKB");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await settled(page);
    assert.notEqual(await markOf(page), null);
    const { rows, local } = await onDevice(page);
    assert.equal(rows[FLIGHTS]?.length ?? 0, 0);
    assert.ok(!JSON.stringify(local).includes("Elsewhere"));
  },
);

browserTest(
  "the example isn't offered beside a link's flight, but beside an aircraft",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await exampleFile(ROUTE)]));
    await title(page, "EDKB-EDFE");
    const example = page.locator("[data-do=example]");
    await goTo(page, "");
    await page.locator(".do [data-do=import]:enabled").waitFor();
    await example.waitFor({ state: "hidden" });
    // Nor does it wait for ever where a tap was quicker than the page.
    await example.evaluate((button) => button.click());
    await becomesTrue(() =>
      example.evaluate((button) => !button.classList.contains("waits")),
    );
    // Where a flight opens while it loads its button waits no longer.
    const next = await newTab(page);
    let goOn = () => {};
    const waits = new Promise((resolve) => {
      goOn = resolve;
    });
    await next.route("**/example/**", async (route) => {
      await waits;
      await route.continue();
    });
    await next.goto(url + linkTo([await exampleFile(DA40)]));
    await linked(next).getByText(UNKEPT).waitFor();
    await goTo(next, "");
    await tap(next, "example");
    await next.locator("[data-do=example].waits").waitFor();
    await drop(next, ROUTE);
    await title(next, "EDKB-EDFE");
    goOn();
    await settled(next);
    await goTo(next, "");
    assert.equal(await next.locator("[data-do=example].waits").count(), 0);
  },
);

browserTest(
  "the example of a link's tab with an aircraft leaves that as it is",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await evilCraft()]));
    await linked(page).getByText(UNKEPT).waitFor();
    await goTo(page, "");
    await tap(page, "example");
    await title(page, "EDKB-EDFE");
    // The list is of the example: Keep mustn't take that.
    assert.equal(await linked(page).count(), 0);
    await page.goBack();
    await tappable(page);
    assert.equal(await linked(page).count(), 0);
    await goTo(page, "aircraft");
    await says(page, `${UNKEPT} Keep`);
    await keep(page);
    await aircraftStored(page, 'EmptyWeight="624.600000"');
    assert.deepEqual(await keptOf(page), {});
  },
);

browserTest(
  "the storage itself refuses an aircraft and flights in the tab of a link",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await page.goto(url + linkTo([await exampleFile(BACK)]));
    await linked(page).getByText(UNKEPT).waitFor();
    const said = await page.evaluate(async () => {
      const { src } = document.querySelector('script[src$="/app.js"]');
      const store = await import(new URL("page/store.js", src).href);
      const bytes = new Uint8Array([1, 2, 3]);
      return [
        await store.storeAircraft({ name: "theirs", bytes }),
        await store.changeFlights(() => []),
      ];
    });
    assert.deepEqual(said, [false, null]);
    await isAsBefore(page, device);
  },
);

browserTest(
  "the page says in a link's tab what isn't kept, and offers no other way",
  PHONE,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await page.goto(
      url +
        linkTo([
          await changed(ROUTE, (text) =>
            text.replaceAll(
              'EmptyWeight="824.600000"',
              'EmptyWeight="624.600000"',
            ),
          ),
          await exampleFile(BACK),
        ]),
    );
    await title(page, "EDKB-EDFE");
    await page.getByText("This device keeps it with other values.").waitFor();
    assert.equal(await page.locator('[data-do="keep-these"]').count(), 0);
    await drop(page, namesOf([[...UNKEL, "Theirs"]]));
    await told(page).getByText("1 of 3 waypoints has a name now.").waitFor();
    await drop(page, namesOf([[1, 2, "Nowhere"]]));
    await told(page).getByText("Name of 1 point read.").waitFor();
    await goTo(page, "aircraft");
    await unfold(page, "stored");
    await page
      .getByText(
        "This tab is from a link: what is in it, and what you change here, is kept only once you tap Keep. What you kept before stays in this browser.",
      )
      .waitFor();
    await goTo(page, "plan");
    await tap(page, "rate");
    await page
      .locator("dialog[open]")
      .getByText(
        "It counts in this tab. It is kept once you tap Keep on the page.",
      )
      .waitFor();
    await page.keyboard.press("Escape");
    await isAsBefore(page, device);
    // On paper it is of no use.
    await page.emulateMedia({ media: "print" });
    assert.equal(await linked(page).isVisible(), false);
  },
);

browserTest(
  "where the browser keeps no flights Keep says so, and the tab stays unkept",
  PHONE,
  async ({ page, url }) => {
    await refuseFlights(page);
    await page.goto(url + linkTo([await exampleFile(ROUTE), NAMES]));
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await tappable(page);
    await way(page, "Keep");
    await told(page).getByText("This browser didn't keep it.").waitFor();
    await told(page)
      .getByText(
        "It may have no room left, or keep nothing in a private window. It is open until you close the tab.",
      )
      .waitFor();
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    assert.notEqual(await markOf(page), null);
    assert.deepEqual((await onDevice(page)).local, []);
  },
);

browserTest(
  "where there is no room for all Keep takes no flight it didn't name",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    await page.addInitScript(() => {
      // As a disk that has room for three of them.
      const { put } = globalThis.IDBObjectStore.prototype;
      globalThis.IDBObjectStore.prototype.put = function (...given) {
        const request = put.apply(this, given);
        const count = this.count();
        count.addEventListener("success", () => {
          if (this.name === "flights" && count.result > 3) {
            this.transaction.abort();
          }
        });
        return request;
      };
    });
    await page.goto(url + linkTo([await exampleFile(BACK)]));
    await linked(page).getByText("Your oldest flight gives way").waitFor();
    const { rows } = await onDevice(page);
    await tappable(page);
    await way(page, "Keep");
    await told(page).getByText("This browser didn't keep it.").waitFor();
    assert.deepEqual((await onDevice(page)).rows, rows);
    assert.notEqual(await markOf(page), null);
  },
);

browserTest(
  "a link's tab with nothing left says nothing, and opens a last flight at once",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    await page.goto(url + linkTo([await exampleFile(ROUTE)]));
    await says(page, `${UNKEPT} Keep`);
    await goTo(page, "");
    const mine = lastFlights(page).filter({ hasText: "EDKB-EDFE" });
    await tappable(page);
    await mine.locator('[data-do^="forget-flight"]').click();
    await linked(page).waitFor({ state: "detached" });
    await tappable(page);
    await page.locator('[data-do^="bring"]').click();
    await flightsKept(page, 5);
    assert.equal(await linked(page).count(), 0);
    await tappable(page);
    await mine.locator("button.flight").click();
    await title(page, "EDKB-EDFE");
    assert.equal(await markOf(page), null);
    await becomesTrue(() => isPicked(page, "6,500 ft"));
  },
);

for (const [name, selector, where] of [
  ["plan", ".hero", 400],
  ["aircraft", "#main h1", 130],
]) {
  browserTest(
    `Keep leaves what is on the screen where it is, on the page ${name}`,
    PHONE,
    async ({ page: first, url }) => {
      const { page } = await atHome(first, url);
      await page.goto(url + linkTo([await exampleFile(BACK)]));
      await title(page, "EDFE-EDKB");
      await linked(page).getByText("Your oldest flight gives way").waitFor();
      await goTo(page, name);
      await settled(page);
      await tappable(page);
      await page.evaluate((y) => globalThis.scrollTo(0, y), where);
      const top = () =>
        page
          .locator(selector)
          .evaluate((one) => Math.round(one.getBoundingClientRect().top));
      const before = await top();
      assert.ok(await page.evaluate(() => globalThis.scrollY > 0));
      // By the keys, as its button may be above the screen.
      await linked(page)
        .getByRole("button", { name: "Keep" })
        .evaluate((one) => one.click());
      await linked(page).waitFor({ state: "detached" });
      await settled(page);
      assert.ok(
        Math.abs((await top()) - before) <= 1,
        `${before}, ${await top()}`,
      );
    },
  );
}

browserTest(
  "what was opened right before a link opens is kept, and Keep brings back what another tab forgot",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTE);
    await title(page, "EDKB-EDFE");
    await flightsKept(page, 1);
    await settled(page);
    // The browser still writes the pick before by the time the pilot answers.
    const letGo = await held(page);
    await row(page, "6,500 ft").click();
    await settled(page);
    await drop(page, await madeUp("Second", 47.2));
    await becomesTrue(async () => (await filesOpen(page)).length === 2);
    await settled(page);
    await follow(page, linkTo([await exampleFile(BACK)]));
    await linked(page).getByText("A link brings").waitFor();
    await tappable(page);
    await way(page, "Open");
    await page.waitForTimeout(300);
    await letGo();
    await title(page, "EDFE-EDKB");
    await linked(page).getByText(UNKEPT).waitFor();
    const kept = await keptOf(page);
    assert.equal(kept[ROUTE].altitude, "6500");
    assert.ok(kept["Second.flightplan"]);

    // The device has none of it by the time the pilot keeps it.
    await keep(page);
    const next = await newTab(page);
    await next.goto(url + linkTo([await exampleFile(ROUTE)]));
    await title(next, "EDKB-EDFE");
    // Also where the page knows only from before a reload that it was kept.
    await next.reload();
    await title(next, "EDKB-EDFE");
    const other = await next.context().newPage();
    await home(other, url);
    await lastFlights(other)
      .filter({ hasText: "EDKB-EDFE" })
      .locator('[data-do^="forget-flight"]')
      .click();
    await flightsKept(other, 2);
    await keep(next);
    assert.ok((await keptOf(next))[ROUTE]);
  },
);

browserTest(
  "a flight kept of a link's file name between other airfields stays beside it",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await withKept(first, url, [ROUTE]);
    await page.goto(
      url + linkTo([{ ...(await exampleFile(BACK)), name: ROUTE }]),
    );
    await title(page, "EDFE-EDKB");
    await says(page, `${UNKEPT} Keep`);
    assert.deepEqual(await filesOpen(page), [ROUTE]);
    // The same dropped on the page, and the pilot's own in the place of it.
    await drop(page, { ...(await newer()), name: ROUTE });
    await title(page, "EDKB-EDFE");
    assert.deepEqual(await filesOpen(page), [ROUTE, ROUTE]);
    await isAsBefore(page, device);
    await says(page, `${UNKEPT} ${replaces(ROUTE)} Keep`);
    await keep(page);
    await flightsKept(page, 1);
  },
);
