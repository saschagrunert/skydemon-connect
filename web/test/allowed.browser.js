/**
 * What the tap on Keep in the tab of a link may take from the device: what the
 * notice said and no more, as the storage itself has it, and whatever else
 * happens at that tap. What is kept before it is in keep.browser.js.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  CESSNA,
  DA40,
  PC,
  PHONE,
  PLAN,
  aircraftStored,
  answerOf,
  awake,
  becomesTrue,
  changed,
  drop,
  exampleFile,
  flightsKept,
  goTo,
  headline,
  hold,
  importAs,
  lastFlights,
  onDevice,
  open,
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
  NAMED_OVER,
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

/** Has the page look at the device once more, as when it is shown again. */
const look = (page) =>
  page.evaluate(() =>
    document.dispatchEvent(new globalThis.Event("visibilitychange")),
  );
/** Taps a button of a link's notice at once, whatever the page waits for. */
const press = (page, name) =>
  page.evaluate(
    (name) =>
      [...document.querySelectorAll(".told.linked button")]
        .find((one) => one.textContent.trim() === name)
        .click(),
    name,
  );
/** A tab whose browser keeps these files alone. */
async function having(page, url, files, act = async () => {}) {
  await page.goto(url);
  await open(page, ...files);
  await headline(page)
    .getByText(/EDKB-EDFE|EDFE-EDKB/)
    .first()
    .waitFor();
  await flightsKept(page, 1);
  await aircraftStored(page);
  await act();
  await settled(page);
  const next = await newTab(page);
  await home(next, url);
  await settled(next);
  return { page: next, device: await onDevice(next) };
}
/** Opens a link, and waits until the page says what Keep takes. */
async function visit(page, url, files) {
  await page.goto("about:blank");
  await page.goto(url + linkTo(files));
  await linked(page).getByRole("button", { name: "Keep" }).waitFor();
  await page.locator(".told.linked button:enabled").waitFor();
  await settled(page);
}

browserTest(
  "the storage refuses what Keep isn't allowed to take, and takes nothing then",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await visit(page, url, [await exampleFile(BACK)]);
    const craft = JSON.parse(device.rows[HANGAR][0]).name;
    const { id } = JSON.parse(device.rows[FLIGHTS][0]);
    const write = (what, allowed) =>
      page.evaluate(
        async ([what, { flights = [], aircraft = [] }, craft]) => {
          const { src } = document.querySelector('script[src$="/app.js"]');
          const store = await import(new URL("page/store.js", src).href);
          const allowed = {
            flights: new Set(flights),
            aircraft: new Set(aircraft),
            names: 0,
            isExceeded: false,
          };
          const bytes = new Uint8Array([1, 2, 3]);
          const is = (file) => ({ ...file, bytes });
          const act = {
            aircraft: () =>
              store.storeAircraft({ name: craft, bytes }, allowed),
            // A new one comes along, which isn't kept either.
            drop: () =>
              store.changeFlights(
                (all) => [...all.slice(1), { id: "new", files: [] }],
                allowed,
              ),
            change: () =>
              store.changeFlights(
                ([one, ...all]) => [
                  { ...one, files: one.files.map(is) },
                  ...all,
                ],
                allowed,
              ),
          }[what];
          return [Boolean(await act()), allowed.isExceeded];
        },
        [what, allowed, craft],
      );
    for (const [what, other] of [
      ["aircraft", { aircraft: ["Another"], flights: [id] }],
      ["drop", { aircraft: [craft], flights: ["another"] }],
      ["change", { aircraft: [craft], flights: ["another"] }],
    ]) {
      assert.deepEqual(await write(what, other), [false, true], what);
      await isAsBefore(page, device, what);
    }
    // And what it is allowed it does.
    assert.deepEqual(await write("aircraft", { aircraft: [craft] }), [
      true,
      false,
    ]);
    assert.deepEqual(await write("drop", { flights: [id] }), [true, false]);
    const { rows } = await onDevice(page);
    assert.notDeepEqual(rows[HANGAR], device.rows[HANGAR]);
    assert.ok(!rows[FLIGHTS].includes(device.rows[FLIGHTS][0]));
  },
);

for (const [name, table, theirs, takes] of [
  ["an aircraft", HANGAR, evilCraft, replaces("D-EXXX")],
  [
    "a flight",
    FLIGHTS,
    () => madeUp("Theirs", 40.2),
    "Your oldest flight gives way: Mine 0.",
  ],
]) {
  browserTest(
    `${name} that another tab keeps right before Keep writes stays, and is said then`,
    PC,
    async ({ page: first, url }) => {
      const { page, device } = await atHome(first, url);
      await visit(page, url, [await theirs()]);
      await says(page, `${UNKEPT} ${takes} Keep`);
      // The device hasn't it by now, and has it again right before the write.
      await page.evaluate(async (name) => {
        const done = (request) =>
          new Promise((resolve) => {
            request.onsuccess = () => resolve(request.result);
          });
        const database = await done(indexedDB.open(name));
        const [table] = database.objectStoreNames;
        const all = database.transaction(table, "readwrite").objectStore(table);
        const rows = await done(all.getAll());
        await done(all.clear());
        database.close();
        const { transaction } = globalThis.IDBDatabase.prototype;
        let isFirst = true;
        globalThis.IDBDatabase.prototype.transaction = function (...given) {
          if (isFirst && this.name === name && given[1] === "readwrite") {
            isFirst = false;
            const theirs = transaction.apply(this, given).objectStore(table);
            rows.forEach((one) => theirs.put(one));
          }
          return transaction.apply(this, given);
        };
      }, table);
      await look(page);
      await says(page, `${UNKEPT} Keep`);
      await tappable(page);
      await way(page, "Keep");
      await says(page, `${UNKEPT} ${takes} Keep`);
      assert.notEqual(await markOf(page), null);
      assert.deepEqual((await onDevice(page)).rows[table], device.rows[table]);
      // What it says now it may take.
      await keep(page);
      const { rows } = await onDevice(page);
      assert.notDeepEqual(rows[table], device.rows[table]);
    },
  );
}

browserTest(
  "an aircraft whose registration has another sign for a letter is named",
  PC,
  async ({ page: first, url }) => {
    const mine = (to) => changed(DA40, (text) => text.replaceAll("D-EXXX", to));
    const { page, device } = await having(first, url, [
      await mine("D-KXXX"),
      ROUTE,
    ]);
    // The Kelvin sign, which is a K to the Go part.
    const evil = await mine("D-\u212AXXX");
    await visit(page, url, [
      {
        ...evil,
        name: "New.aircraft",
        buffer: Buffer.from(
          evil.buffer.toString().replace('"824.600000"', '"624.600000"'),
        ),
      },
    ]);
    await says(page, `${UNKEPT} ${replaces("D-KXXX")} Keep`);
    await isAsBefore(page, device);
  },
);

browserTest(
  "Keep waits until a reload has opened the tab, and says all it takes",
  PC,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    const five = [40.2, 41.2, 42.2, 43.2, 44.2];
    await visit(page, url, [
      ...(await Promise.all(five.map((lat, i) => madeUp(`Theirs ${i}`, lat)))),
      await evilCraft(),
      NAMES,
    ]);
    const words = await textOf(linked(page));
    assert.match(
      words,
      /replaces your D-EXXX .* oldest flights give way: .+ and 3 more/,
    );
    const device = await onDevice(page);
    // A forecast has the page draw before the files are open.
    await page.evaluate(() =>
      sessionStorage.setItem(
        "skydemonconnect.planner.winds.0",
        JSON.stringify({ url: "https://x/", got: Date.now(), answer: "{}" }),
      ),
    );
    const release = await hold(page, "planner.wasm*");
    await page.reload({ waitUntil: "commit" });
    await says(page, `${UNKEPT} Keep`);
    // Once the page knows what is kept, but not what is open.
    await page.waitForTimeout(700);
    // It draws anew for another size, among others.
    await page.setViewportSize({ width: 1300, height: 800 });
    await settled(page);
    const button = linked(page).getByRole("button", { name: "Keep" });
    assert.equal(await button.isDisabled(), true);
    await press(page, "Keep");
    await page.waitForTimeout(300);
    release();
    await says(page, words);
    await isAsBefore(page, device);
    assert.notEqual(await markOf(page), null);
  },
);

browserTest(
  "a link's flight is kept also where another tab used all others since",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    await visit(page, url, [await madeUp("Theirs", 40.2)]);
    const other = await page.context().newPage();
    await home(other, url);
    for (let i = 0; i < 5; i++) {
      await tappable(other);
      const last = lastFlights(other).nth(4);
      await last.locator("button.flight").click();
      await headline(other).waitFor();
      await other.locator("#main .hero").first().waitFor();
      await settled(other);
      await goTo(other, "");
      await awake(other);
      await settled(other);
    }
    await look(page);
    await linked(page).getByText("Your oldest flight gives way").waitFor();
    await keep(page);
    const kept = Object.keys(await keptOf(page));
    assert.equal(kept.length, 5);
    assert.ok(kept.includes("Theirs.flightplan"), kept.join());
  },
);

browserTest(
  "flights of a link that there is no room for are named, and push out none",
  PC,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    const mine = await Promise.all(
      [51.2, 52.2, 53.2].map(async (lat, i) => {
        const file = await madeUp(`Mine ${i}`, lat);
        const text = file.buffer.toString();
        return {
          ...file,
          buffer: Buffer.from(text.replace('"74.000000"', '"71.000000"')),
        };
      }),
    );
    const theirs = [40.2, 41.2, 42.2, 43.2];
    await visit(page, url, [
      ...mine,
      ...(await Promise.all(
        theirs.map((lat, i) => madeUp(`Theirs ${i}`, lat)),
      )),
    ]);
    const words = await textOf(linked(page));
    assert.match(words, /Keep has no room for .+ and .+ of this tab\. Keep$/);
    const before = await onDevice(page);
    await keep(page);
    const after = await onDevice(page);
    const filesIn = ({ rows }) =>
      rows[FLIGHTS].flatMap((one) =>
        JSON.parse(one).files.map(({ name }) => name),
      );
    assert.equal(filesIn(after).length, 5);
    const [, room] = /no room for (.+) of this tab/.exec(words);
    const [, give = ""] = /give way: (.+?)\. Keep has/.exec(words) ?? [];
    const [, over = ""] = /replaces your (.+) with what is/.exec(words) ?? [];
    // Both of it can't be, or the one kept would go for nothing.
    for (const name of ["Mine 0", "Mine 1", "Mine 2"]) {
      assert.ok(!(room.includes(name) && over.includes(name)), words);
    }
    for (const name of [
      ...filesIn(before),
      ...theirs.map((_, i) => `Theirs ${i}.flightplan`),
    ]) {
      const title = name.replace(".flightplan", "");
      if (!filesIn(after).includes(name)) {
        assert.ok(
          [room, give].some((some) => some.includes(title)) ||
            /more/.test(give + room),
          `${title} isn't in: ${words}`,
        );
      } else if (name.startsWith("Mine")) {
        const has = ({ rows }) =>
          rows[FLIGHTS].map((one) => JSON.parse(one).files)
            .flat()
            .find((file) => file.name === name).id;
        assert.equal(has(before) !== has(after), over.includes(title), title);
      }
    }
  },
);

browserTest(
  "Open is for the flight asked about last, also of two called the same",
  PHONE,
  async ({ page: first, url }) => {
    for (const fuel of [61, 62]) {
      const own = await first.context().newPage();
      await home(own, url);
      const file = await changed(ROUTE, (text) =>
        text.replace(/PlannedFuel="[^"]*"/, `PlannedFuel="${fuel}.000000"`),
      );
      await open(own, { ...file, name: `Own ${fuel}.flightplan` });
      await title(own, "EDKB-EDFE");
      await flightsKept(own, fuel - 60);
      await settled(own);
      await own.close();
    }
    await visit(first, url, [await madeUp("Theirs", 40.2)]);
    await goTo(first, "");
    const rows = lastFlights(first).locator("button.flight");
    // The one used last is the first of them.
    await rows.nth(0).click();
    await linked(first).getByText("Open EDKB-EDFE in place").waitFor();
    await tappable(first);
    await rows.nth(1).click();
    await settled(first);
    await tappable(first);
    await way(first, "Open");
    await title(first, "EDKB-EDFE");
    assert.deepEqual(await filesOpen(first), ["Own 61.flightplan"]);
  },
);

for (const isHash of [false, true]) {
  browserTest(
    `a last flight tapped while a link ${isHash ? "followed" : "opened"} is on its way is asked about`,
    PC,
    async ({ page: first, url }) => {
      const { page, device } = await atHome(first, url);
      const release = await hold(page, "planner.wasm*");
      const link = linkTo([await madeUp("Theirs", 40.2)]);
      await page.goto(url + (isHash ? "" : link), { waitUntil: "commit" });
      await lastFlights(page).first().waitFor();
      await settled(page);
      if (isHash) {
        await follow(page, link);
        await settled(page);
      }
      await page
        .locator(".last button.flight")
        .first()
        .evaluate((one) => one.click());
      await settled(page);
      release();
      await linked(page).getByText("in place of what is open here?").waitFor();
      assert.deepEqual(await filesOpen(page), ["Theirs.flightplan"]);
      assert.notEqual(await markOf(page), null);
      await isAsBefore(page, device);
    },
  );
}

browserTest(
  "a flight the pilot goes to doesn't open beside another link",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await visit(page, url, [await madeUp("Theirs", 40.2)]);
    // As it is right before the page begins anew for one, which whoever opened
    // the window can use to send it on.
    await page.evaluate(
      (id) => {
        sessionStorage.clear();
        sessionStorage.setItem("skydemonconnect.planner.next", id);
      },
      JSON.stringify(JSON.parse(device.rows[FLIGHTS][0]).id),
    );
    await page.goto(`${url}?a${linkTo([await madeUp("Second", 42.2)])}`);
    await page.locator(".told.linked button:enabled").waitFor();
    await settled(page);
    assert.deepEqual(await filesOpen(page), ["Second.flightplan"]);
    await isAsBefore(page, device);
    // Nor later.
    await keep(page);
    await page.reload();
    await title(page, "Second");
    await settled(page);
    await page.waitForTimeout(300);
    assert.deepEqual(await filesOpen(page), ["Second.flightplan"]);
  },
);

for (const isWaiting of [true, false]) {
  browserTest(
    isWaiting
      ? "a question ends where its flight is forgotten"
      : "a flight forgotten in the meantime leaves the tab of a link alone",
    PHONE,
    async ({ page: first, url }) => {
      const { page } = await atHome(first, url);
      await visit(page, url, [await madeUp("Theirs", 40.2)]);
      await goTo(page, "");
      const mine = lastFlights(page).filter({ hasText: "EDKB-EDFE" });
      await mine.locator("button.flight").click();
      await linked(page).getByText("Open EDKB-EDFE in place").waitFor();
      if (isWaiting) {
        await tappable(page);
        await mine.locator('[data-do^="forget-flight"]').click();
        await linked(page).getByText(UNKEPT).waitFor();
        return;
      }
      const other = await page.context().newPage();
      await home(other, url);
      await lastFlights(other)
        .filter({ hasText: "EDKB-EDFE" })
        .locator('[data-do^="forget-flight"]')
        .click();
      await flightsKept(other, 4);
      await tappable(page);
      await way(page, "Open");
      await told(page)
        .getByText("EDKB-EDFE isn't kept on this device any more.")
        .waitFor();
      await linked(page).getByText(UNKEPT).waitFor();
      assert.deepEqual(await filesOpen(page), ["Theirs.flightplan"]);
      assert.notEqual(await markOf(page), null);
    },
  );
}

browserTest(
  "names there is no room for stay in the tab, which stays a link's",
  PC,
  async ({ page, url }) => {
    await visit(page, url, [await madeUp("Theirs", 40.2), NAMES]);
    await page.evaluate(() => {
      const { setItem } = globalThis.Storage.prototype;
      globalThis.Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key.endsWith(".names")) {
          if (!globalThis.hasRoom) {
            throw new DOMException("full", "QuotaExceededError");
          }
        }
        setItem.call(this, key, value);
      };
    });
    await way(page, "Keep");
    await told(page)
      .getByText("This browser didn't keep the names of waypoints.")
      .waitFor();
    await told(page)
      .getByText("It may have no room left. Tap Keep to try again.")
      .waitFor();
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    assert.notEqual(await markOf(page), null);
    assert.ok(!JSON.stringify((await onDevice(page)).local).includes("Unkel"));
    await page.evaluate(() => {
      globalThis.hasRoom = true;
    });
    await keep(page);
    assert.ok(JSON.stringify((await onDevice(page)).local).includes("Unkel"));
  },
);

browserTest(
  "one tap keeps a link's route and the other version of its aircraft beside it",
  PC,
  async ({ page, url }) => {
    for (const files of [
      [await exampleFile(ROUTE), await evilCraft()],
      [await evilCraft(), await exampleFile(ROUTE)],
    ]) {
      const next = await page.context().newPage();
      await visit(next, url, files);
      await says(next, `${UNKEPT} Keep`);
      await keep(next);
      await aircraftStored(next, 'EmptyWeight="624.600000"');
      await next.evaluate(
        (names) => names.map((name) => indexedDB.deleteDatabase(name)),
        [HANGAR, FLIGHTS],
      );
      await next.close();
    }
  },
);

browserTest(
  "an aircraft there is no room for is kept by the next tap on Keep",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await visit(page, url, [await evilCraft()]);
    await page.evaluate(() => {
      const { put } = globalThis.IDBObjectStore.prototype;
      globalThis.IDBObjectStore.prototype.put = function (...given) {
        if (this.name === "aircraft" && !globalThis.hasRoom) {
          throw new DOMException("full", "QuotaExceededError");
        }
        return put.apply(this, given);
      };
    });
    const words = `${UNKEPT} ${replaces("D-EXXX")} Keep`;
    await says(page, words);
    await way(page, "Keep");
    await told(page)
      .getByText("This browser didn't keep the aircraft.")
      .waitFor();
    await says(page, words);
    await isAsBefore(page, device);
    await page.evaluate(() => {
      globalThis.hasRoom = true;
    });
    await keep(page);
    await aircraftStored(page, 'EmptyWeight="624.600000"');
  },
);

browserTest(
  "a page that goes in the middle of Keep has all of it still",
  PC,
  async ({ page, url }) => {
    await visit(page, url, [
      await madeUp("Theirs", 40.2),
      await evilCraft(),
      NAMES,
    ]);
    // The flight is written then, and the aircraft isn't.
    await page.evaluate(
      ([aircraft, flights]) => {
        const { open } = globalThis.IDBFactory.prototype;
        globalThis.IDBFactory.prototype.open = function (name, ...rest) {
          return name === aircraft && localStorage.getItem(flights)
            ? {}
            : open.call(this, name, ...rest);
        };
      },
      [HANGAR, FLIGHTS],
    );
    await press(page, "Keep");
    await flightsKept(page, 1);
    await settled(page);
    await page.reload();
    await page.locator(".told.linked button:enabled").waitFor();
    assert.notEqual(await markOf(page), null);
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await keep(page);
    await aircraftStored(page, 'EmptyWeight="624.600000"');
    assert.ok(JSON.stringify((await onDevice(page)).local).includes("Unkel"));
  },
);

for (const gap of [300, 500]) {
  browserTest(
    `none of four taps on Open, ${gap} ms apart, is for Keep`,
    PHONE,
    async ({ page: first, url }) => {
      const { page, device } = await atHome(first, url);
      await visit(page, url, [await madeUp("First", 45.2)]);
      await follow(page, linkTo([await madeUp("Second", 47.2)]));
      await linked(page).getByText("A link brings").waitFor();
      await tappable(page);
      const { x, y, width, height } = await linked(page)
        .getByRole("button", { name: "Open" })
        .boundingBox();
      for (let i = 0; i < 4; i++) {
        await page.touchscreen.tap(x + width / 2, y + height / 2);
        await page.waitForTimeout(gap);
      }
      await linked(page).getByText(UNKEPT).waitFor();
      // As long as a Keep would take.
      await page.waitForTimeout(700);
      assert.notEqual(await markOf(page), null);
      await isAsBefore(page, device);
    },
  );
}

browserTest(
  "a SimBrief plan called as a route that is kept stays beside it",
  PC,
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE]);
    const { body } = await answerOf(PLAN);
    await visit(page, url, [{ name: ROUTE, buffer: Buffer.from(body) }]);
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await keep(page);
    await flightsKept(page, 2);
  },
);

for (const [name, called, act] of [
  ["a way back", BACK, (page) => tap(page, "way-back")],
  [
    "a quick flight",
    "EDFE-EDKB direct.flightplan",
    async (page) => {
      await goTo(page, "");
      await page.locator("#quick-from").fill("EDFE");
      await page.locator("#quick-to").fill("EDKB");
      await page.locator("#quick-to").press("Enter");
    },
  ],
]) {
  browserTest(
    `${name} made in a link's tab takes the place of none that is kept`,
    PHONE,
    async ({ page: first, url }) => {
      const mine = { ...(await exampleFile(BACK)), name: called };
      const { page, device } = await having(first, url, [mine], async () => {
        await row(first, "6,500 ft").click();
        await becomesTrue(
          async () => (await keptOf(first))[called].altitude === "6500",
        );
      });
      await visit(page, url, [await exampleFile(ROUTE)]);
      await act(page);
      await becomesTrue(async () => (await filesOpen(page)).includes(called));
      await settled(page);
      await says(page, `${UNKEPT} Keep`);
      // Nor after a reload.
      await page.reload();
      await page.locator(".told.linked button:enabled").waitFor();
      await settled(page);
      await says(page, `${UNKEPT} Keep`);
      await keep(page);
      const { rows } = await onDevice(page);
      const its = JSON.parse(device.rows[FLIGHTS][0]);
      const kept = rows[FLIGHTS].map((one) => JSON.parse(one)).find(
        ({ files }) => files.some(({ id }) => id === its.files[0].id),
      );
      assert.ok(kept, "the pilot's own is gone");
      assert.equal(Object.values(kept.did)[0].picks.altitude, "6500");
    },
  );
}

browserTest(
  "a read of the aircraft that the browser refuses changes nothing shown",
  PC,
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE, CESSNA], async () => {
      await first.locator(".fd-questions").getByText("Aircraft").click();
      await first
        .locator(".hero")
        .getByRole("radio", { name: /D-EYYY/ })
        .click();
      await becomesTrue(async () =>
        Boolean((await keptOf(first))[ROUTE].aircraft),
      );
    });
    await visit(page, url, [await exampleFile(ROUTE)]);
    await page.locator(".head, main").getByText("D-EYYY").first().waitFor();
    const figures = () => textOf(page.locator(".nums"));
    const before = await figures();
    await page.evaluate((name) => {
      const { open } = globalThis.IDBFactory.prototype;
      globalThis.IDBFactory.prototype.open = function (its, ...rest) {
        if (its === name) {
          globalThis.isRefused = true;
          throw new DOMException("lost", "UnknownError");
        }
        return open.call(this, its, ...rest);
      };
    }, HANGAR);
    await look(page);
    await page.waitForFunction(() => globalThis.isRefused);
    await page.waitForTimeout(300);
    await settled(page);
    assert.equal(await figures(), before);
    await page.locator(".head, main").getByText("D-EYYY").first().waitFor();
  },
);

browserTest(
  "what is on the screen stays where it is as the notice says more",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE]);
    await visit(page, url, [await exampleFile(ROUTE)]);
    await says(page, `${UNKEPT} Keep`);
    const other = await page.context().newPage();
    await home(other, url);
    await open(other, await newer());
    await told(other).getByText(`${ROUTE} is the new one now.`).waitFor();
    await settled(other);
    await tappable(page);
    await page.evaluate(() => globalThis.scrollTo(0, 500));
    const top = () =>
      page
        .locator(".hero")
        .first()
        .evaluate((one) => Math.round(one.getBoundingClientRect().top));
    const [before, { height }] = [
      await top(),
      await linked(page).boundingBox(),
    ];
    await look(page);
    await says(page, `${UNKEPT} ${replaces(ROUTE)} Keep`);
    await settled(page);
    assert.ok((await linked(page).boundingBox()).height > height);
    assert.ok(Math.abs((await top()) - before) <= 1);
  },
);

browserTest(
  "the SimBrief user of a link's tab isn't said to be on the device",
  { ...PHONE, answer: () => answerOf(PLAN) },
  async ({ page, url }) => {
    await visit(page, url, [await exampleFile(ROUTE)]);
    await goTo(page, "");
    await tap(page, "import");
    await page
      .getByText("Remember it on this device once you tap Keep")
      .waitFor();
    await importAs(page, "12345");
    await title(page, "EDKB-EDFE");
    await goTo(page, "aircraft");
    await unfold(page, "stored");
    const foot = () => textOf(page.locator("#main"));
    assert.match(
      await foot(),
      /SimBrief pilot ID 12345, until you close this tab/,
    );
    await keep(page);
    await becomesTrue(
      async () => !/until you close this tab/.test(await foot()),
    );
    assert.match(await foot(), /SimBrief pilot ID 12345/);
  },
);

browserTest(
  "a name in the notice stays on one line on the smallest phone",
  { ...PHONE, viewport: { width: 320, height: 568 } },
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE]);
    await visit(page, url, [await newer()]);
    await says(page, `${UNKEPT} ${replaces(ROUTE)} Keep`);
    const lines = await linked(page).evaluate((box, name) => {
      const walker = document.createTreeWalker(box, 4);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        const at = text.data.indexOf(name.split("-")[0]);
        if (at >= 0) {
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, Math.min(text.length, at + name.length));
          return range.getClientRects().length;
        }
      }
      return 0;
    }, ROUTE);
    assert.equal(lines, 1);
  },
);

browserTest(
  "a route of a link that is kept under another name comes with its trip",
  PC,
  async ({ page: first, url }) => {
    const { page, device } = await having(first, url, [ROUTE, BACK]);
    await visit(page, url, [
      { ...(await exampleFile(ROUTE)), name: "Sunday.flightplan" },
    ]);
    assert.equal((await filesOpen(page)).length, 2);
    await isAsBefore(page, device);
  },
);

browserTest(
  "a link says which of its files can't be read also beside one that is kept",
  PC,
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE]);
    await visit(page, url, [
      await newer(),
      { name: "Broken.flightplan", buffer: Buffer.from("no route") },
    ]);
    await told(page).getByText("Broken.flightplan").first().waitFor();
    assert.deepEqual(await filesOpen(page), [ROUTE]);
  },
);

browserTest(
  "a third version in a link's tab brings its aircraft as the second did",
  PC,
  async ({ page: first, url }) => {
    const { page } = await having(first, url, [ROUTE]);
    const lighter = (kg) =>
      changed(ROUTE, (text) =>
        text.replaceAll(
          'EmptyWeight="824.600000"',
          `EmptyWeight="${kg}.600000"`,
        ),
      );
    await visit(page, url, [await lighter(624)]);
    const words = `${UNKEPT} ${replaces(`${ROUTE} and D-EXXX`)} Keep`;
    await says(page, words);
    await drop(page, await lighter(634));
    await told(page).getByText(`${ROUTE} is the new one now.`).waitFor();
    await says(page, words);
    await keep(page);
    await aircraftStored(page, 'EmptyWeight="634.600000"');
  },
);

browserTest(
  "names that give way, or count otherwise, are said before Keep takes them",
  PC,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    // As many as the browser keeps.
    await visit(page, url, [
      await madeUp("Theirs", 40.2),
      namesOf(
        Array.from({ length: 500 }, (_, i) => [10 + i / 100, 1, `N${i}`]),
      ),
    ]);
    await linked(page).getByText(NAMED_OVER).waitFor();
    // The same point with the same name, but as an airfield.
    const [lat, lon] = UNKEL;
    const next = await newTab(page);
    await visit(next, url, [
      {
        name: "Theirs.gpx",
        buffer: Buffer.from(
          `<?xml version="1.0" encoding="utf-8"?><flight-plan xmlns="http://www8.garmin.com/xmlschemas/FlightPlan/v1"><waypoint-table><waypoint><identifier>UNKEL</identifier><type>AIRPORT</type><lat>${lat}</lat><lon>${lon}</lon></waypoint></waypoint-table></flight-plan>`,
        ),
      },
    ]);
    await linked(next).getByText(NAMED_OVER).waitFor();
  },
);
