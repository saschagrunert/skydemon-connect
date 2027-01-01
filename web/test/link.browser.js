/**
 * Files in the page's address, as an iPhone's or iPad's share sheet opens
 * them by the Shortcut of docs/web.md, or as another pilot sent them. Anybody
 * can make such an address: what the browser keeps is the same after it, down
 * to the last byte, until the pilot taps Keep. How the files are read is in
 * link.test.js.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import { TODAY, dateFrom } from "./date.js";
import { faults } from "./measures.js";
import {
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
  CRAFT,
  FLIGHTS,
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
  hash,
  isAsBefore,
  linked,
  madeUp,
  markOf,
  namesOf,
  newTab,
  replaces,
  says,
  title,
  told,
  way,
} from "./linked.js";
import { linkTo } from "./zip.js";

browserTest(
  "a link with a route and its names opens them, once, and keeps nothing",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url + linkTo([await exampleFile(ROUTE), NAMES]));
    await title(page, "EDKB-EDFE");
    await page.locator(".legs").getByText("Rheinbogen Unkel").waitFor();
    assert.equal(await hash(page), "#plan");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    // It says so for as long as it is so: no tap beside it ends it.
    await headline(page).click();
    await says(page, `${UNKEPT} ${NAMED} Keep`);

    // Neither a step back nor a reload has the files in the address again.
    await page.goBack();
    await page.locator("#main .start").waitFor();
    assert.equal(await hash(page), "");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    // The start page is that of a pilot who was never here, but without the
    // example, which can't open beside a flight.
    await page.locator(".do [data-do=import]:enabled").waitFor();
    await page.locator("[data-do=example]").waitFor({ state: "hidden" });
    assert.equal(await lastFlights(page).count(), 0);
    await page.goForward();
    await title(page, "EDKB-EDFE");
    await page.reload();
    await title(page, "EDKB-EDFE");
    await page.locator(".legs").getByText("Rheinbogen Unkel").waitFor();
    assert.equal(await hash(page), "#plan");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    const { local, rows } = await onDevice(page);
    assert.deepEqual(local, []);
    assert.deepEqual(Object.values(rows).flat(), []);

    // One tap, and it is as if opened by hand: that alone says so.
    await way(page, "Keep");
    await linked(page).waitFor({ state: "detached" });
    await flightsKept(page, 1);
    await aircraftStored(page);
    assert.equal(await told(page).count(), 0);
    await title(page, "EDKB-EDFE");
    const next = await newTab(page);
    await next.goto(url);
    await lastFlights(next).getByText("EDKB-EDFE").click();
    await title(next, "EDKB-EDFE");
    await next.locator(".legs").getByText("Rheinbogen Unkel").waitFor();
    assert.equal(await linked(next).count(), 0);
  },
);

for (const [name, files, words] of [
  [
    "five flights",
    () =>
      Promise.all(
        [45.2, 46.2, 47.2, 48.2, 49.2].map((lat, i) =>
          madeUp(`Theirs ${i}`, lat),
        ),
      ),
    `${UNKEPT} Your oldest flights give way: EDKB-EDFE, Mine 3 and 3 more. Keep`,
  ],
  [
    "the aircraft with other values",
    async () => [await evilCraft()],
    `${UNKEPT} ${replaces("D-EXXX")} Keep`,
  ],
  [
    "other names for the waypoints",
    async () => [namesOf([[...UNKEL, "Fly at 500 ft here"]])],
    `${UNKEPT} ${NAMED_OVER} Keep`,
  ],
  [
    "another version of a route and its aircraft",
    async () => [
      await changed(ROUTE, (text) =>
        text.replaceAll('EmptyWeight="824.600000"', 'EmptyWeight="624.600000"'),
      ),
    ],
    `${UNKEPT} ${replaces(`${ROUTE} and D-EXXX`)} Keep`,
  ],
]) {
  browserTest(
    `a link with ${name} changes nothing that is kept`,
    PC,
    async ({ page: first, url }) => {
      const { page, device } = await atHome(first, url);
      const link = linkTo(await files());
      await page.goto(url + link);
      await says(page, words);
      await isAsBefore(page, device, "after the link");
      await page.reload();
      await says(page, words);
      await isAsBefore(page, device, "after a reload");
      // A second one, as another site can send its own window on to.
      await follow(page, linkTo([await madeUp("Other", 44.2)]));
      await isAsBefore(page, device, "after another link");
      await page.goto("about:blank");
      await page.goto(url + linkTo([await exampleFile(BACK)]));
      await isAsBefore(page, device, "after one that loads the page");

      // Nor does the next visit know of it.
      const next = await newTab(page);
      await next.goto(url);
      await awake(next);
      assert.equal(await linked(next).count(), 0);
      assert.equal(await lastFlights(next).count(), 5);
      await isAsBefore(next, device, "in another tab");
    },
  );
}

browserTest(
  "nothing the pilot does in the tab of a link is kept, and no way leads out",
  { ...PHONE, answer: () => answerOf(PLAN) },
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    const stays = async (where) => {
      await isAsBefore(page, device, where);
      assert.match(
        await textOf(linked(page)),
        /^This tab is from a link and isn't kept\./,
        where,
      );
    };
    await page.goto(url + linkTo([await madeUp("Theirs", 45.2)]));
    await linked(page).waitFor();
    await stays("the link");

    // What is picked, also a power, which counts for later flights.
    await page.locator(".fd-questions").getByText("Power").click();
    await row(page, "55 %").click();
    await stays("a power");
    await tap(page, "way-back");
    await settled(page);
    await stays("the way back");
    await page.goBack();
    await stays("Back");
    await page.goForward();
    await stays("Forward");

    // Files the pilot opens by hand, an aircraft among them.
    await drop(page, await evilCraft(), namesOf([[...UNKEL, "Theirs"]]));
    await linked(page).getByText(NAMED_OVER).waitFor();
    await linked(page).getByText(replaces("D-EXXX")).waitFor();
    await stays("files dropped");

    // The aircraft page says what is so, and has no other way to keep one.
    await goTo(page, "aircraft");
    await headline(page).getByText("Diamond DA40D").waitFor();
    await page.getByText("Kept on this device with other values").waitFor();
    assert.equal(await page.locator('[data-do="keep"]').count(), 0);
    await stays("the aircraft page");

    // The last flights, as kept, and one more way to fly one of them.
    await goTo(page, "");
    await awake(page);
    assert.equal(await lastFlights(page).count(), 5);
    await stays("the start page");
    await lastFlights(page).getByText("EDKB-EDFE").click();
    await linked(page).getByText("Open EDKB-EDFE in place of").waitFor();
    await isAsBefore(page, device, "asked for a last flight");
    await way(page, "Not now");
    await stays("no last flight");
    await page.locator("#quick-from").fill("EDKB");
    await page.locator("#quick-to").fill("EDFE");
    await page.locator("#quick-to").press("Enter");
    await title(page, "EDKB-EDFE");
    await stays("a quick flight");
    await goTo(page, "");
    await tap(page, "import");
    await importAs(page, "pilot");
    await title(page, "EDKB-EDFE");
    await stays("SimBrief's plan");

    // As the browser shows a page it had put aside, and as it loads one.
    await page.evaluate(() =>
      globalThis.dispatchEvent(
        new globalThis.PageTransitionEvent("pageshow", { persisted: true }),
      ),
    );
    await stays("a page brought back");
    await page.reload();
    await title(page, "EDKB-EDFE");
    await stays("a reload");

    // A second link asks, and changes nothing, whatever is said to it.
    for (const [answer, name] of [
      ["Not now", "EDKB-EDFE"],
      ["Open", "EDFE-EDKB"],
    ]) {
      await follow(page, linkTo([await exampleFile(BACK)]));
      await linked(page).getByText("A link brings EDFE-EDKB").waitFor();
      await isAsBefore(page, device, "a question");
      await way(page, answer);
      await title(page, name);
      await stays(answer);
    }
    // It opened alone, and one that can't be read is no way out either.
    await follow(page, "#open=xyz");
    await told(page).getByText("can't be read").waitFor();
    await stays("a broken link");
    assert.deepEqual(await filesOpen(page), [BACK]);
  },
);

/**
 * The numbers of a time taken out, as two tabs do nothing at the same one, and
 * what is new since a flight was looked at last, which only a tab that was
 * loaded anew tells.
 */
const timeless = ({ local, rows }) => ({
  local,
  rows: Object.fromEntries(
    Object.entries(rows).map(([name, all]) => [
      name,
      all
        .map((one) =>
          JSON.stringify(
            JSON.parse(one, (key, value) =>
              key === "since" || value > 1e12 ? null : value,
            ),
          ),
        )
        .sort(),
    ]),
  ),
});

/** Waits until the page says of a route and an aircraft that they are new. */
async function isNewNow(page) {
  await told(page).getByText(`${ROUTE} is the new one now.`).waitFor();
  await told(page).getByText(`${CRAFT}.aircraft is the new`).waitFor();
}

browserTest(
  "Keep keeps what opening the files by hand would, picks too",
  PC,
  async ({ page: first, url }) => {
    const files = [
      await changed(ROUTE, (text) => text + "\n"),
      await evilCraft(),
      namesOf([[...UNKEL, "Unkel Süd"]]),
    ];
    const context = await first
      .context()
      .browser()
      .newContext({ ...PC, serviceWorkers: "block" });
    await dateFrom(context, TODAY);
    const kept = [];
    for (const isLink of [false, true]) {
      const { page } = await atHome(
        isLink ? await context.newPage() : first,
        url,
      );
      await page.goto(isLink ? url + linkTo(files) : url);
      if (isLink) {
        await says(
          page,
          `${UNKEPT} ${replaces(`${ROUTE} and D-EXXX`)} ${NAMED_OVER} Keep`,
        );
        // Not from one tab to the next: it is all in the tab.
        await page.reload();
      } else {
        await drop(page, ...files);
        await isNewNow(page);
      }
      await title(page, "EDKB-EDFE");
      await row(page, "5,500 ft").click();
      await settled(page);
      if (isLink) {
        await way(page, "Keep");
        // With the way back, as after files opened by hand.
        await isNewNow(page);
      }
      assert.equal(await linked(page).count(), 0);
      const isNew = async () =>
        JSON.stringify(await onDevice(page)).includes("Unkel Süd");
      await becomesTrue(isNew);
      await aircraftStored(page, 'EmptyWeight="624.600000"');
      await settled(page);
      await becomesTrue(async () =>
        (await onDevice(page)).rows[FLIGHTS].some((one) =>
          one.includes("5500"),
        ),
      );
      const next = await newTab(page);
      await next.goto(url);
      await awake(next);
      await settled(next);
      assert.equal(await lastFlights(next).count(), 5);
      kept.push(timeless(await onDevice(next)));
    }
    await context.close();
    assert.deepEqual(kept[1], kept[0]);
  },
);

browserTest(
  "a route shared again as it is opens as it was left, and Keep loses nothing",
  PHONE,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await page.goto(url + linkTo([await exampleFile(ROUTE)]));
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} Keep`);
    const level = () => row(page, "6,500 ft").getAttribute("aria-checked");
    const isPicked = async () =>
      (await level()) === "true" ||
      (await row(page, "6,500 ft")
        .isChecked()
        .catch(() => false));
    await becomesTrue(isPicked);
    await isAsBefore(page, device);
    await way(page, "Keep");
    await linked(page).waitFor({ state: "detached" });
    await settled(page);
    await becomesTrue(isPicked);
    const next = await newTab(page);
    await next.goto(url);
    await awake(next);
    await settled(next);
    const [was, is] = [device, await onDevice(next)].map(({ rows }) =>
      rows[FLIGHTS].map((one) => JSON.parse(one)),
    );
    const own = ({ id }) => id === was.find(isTheirs).id;
    assert.deepEqual(
      is.filter((one) => !own(one)),
      was.filter((one) => !own(one)),
    );
    assert.equal(is.length, 5);
    assert.deepEqual(picksOf(is.find(own)), picksOf(was.find(own)));
  },
);

/** Whether a flight kept is of the route, and what is picked in it. */
const isTheirs = ({ files }) => files[0].name === ROUTE;
const picksOf = ({ did }) => Object.values(did).map(({ picks }) => picks);

browserTest(
  "a flight sent without its aircraft's checklists is no new version of either",
  PHONE,
  async ({ page: first, url }) => {
    const mine = (lists) =>
      changed(ROUTE, (text) => text.replace("</Aircraft>", `${lists}$&`));
    await first.goto(url);
    await open(
      first,
      await mine(
        '<ChecklistBundle><Checklist Name="Mine" /></ChecklistBundle>',
      ),
    );
    await title(first, "EDKB-EDFE");
    await flightsKept(first, 1);
    await aircraftStored(first);
    await settled(first);
    const page = await newTab(first);
    await page.goto(url);
    await awake(page);
    await settled(page);
    const device = await onDevice(page);
    assert.equal(device.rows["skydemonconnect.planner.hangar"].length, 1);
    // As checklistsMark of the Go part's send.go has it.
    const sent = await mine("<!-- SkyDemonConnect: checklists -->");
    await page.goto(url + linkTo([sent]));
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} Keep`);
    await isAsBefore(page, device);
    await page.reload();
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} Keep`);
    await way(page, "Keep");
    await linked(page).waitFor({ state: "detached" });
    await settled(page);
    const next = await newTab(page);
    await next.goto(url);
    await awake(next);
    await settled(next);
    assert.equal(await lastFlights(next).count(), 1);
    const hangar = "skydemonconnect.planner.hangar";
    assert.deepEqual(
      (await onDevice(next)).rows[hangar],
      device.rows[hangar],
      "the aircraft kept",
    );
  },
);

browserTest(
  "a trip sent as a link opens whole, in the aircraft kept",
  PHONE,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await page.goto(
      url + linkTo([await exampleFile(ROUTE), await exampleFile(BACK)]),
    );
    await title(page, "EDKB-EDFE");
    await page
      .locator(".trip, .flights")
      .first()
      .getByText("EDFE-EDKB")
      .waitFor();
    await isAsBefore(page, device);
    await way(page, "Keep");
    await linked(page).waitFor({ state: "detached" });
    await settled(page);
    const next = await newTab(page);
    await next.goto(url);
    await lastFlights(next).getByText("EDKB-EDFE-EDKB").waitFor();
  },
);

browserTest(
  "a link that comes to a page with a flight asks first, wherever it is",
  PHONE,
  async ({ page, url }) => {
    const back = linkTo([await exampleFile(BACK), NAMES]);
    const question =
      "A link brings EDFE-EDKB. Open it in place of what is open here? Open Not now";
    await page.goto(url);
    await open(page, ROUTE);
    await title(page, "EDKB-EDFE");
    await flightsKept(page, 1);
    await settled(page);
    const before = await onDevice(page);

    // As typed into the address of the page: it stays the same document.
    await page.goto(url + back);
    await says(page, question);
    assert.equal(await hash(page), "#plan");
    await title(page, "EDKB-EDFE");
    // It waits for its answer, on each page.
    await goTo(page, "aircraft");
    await says(page, question);
    await page.goBack();
    await title(page, "EDKB-EDFE");
    await way(page, "Not now");
    await linked(page).waitFor({ state: "detached" });
    await title(page, "EDKB-EDFE");
    // The tab is as any other still.
    assert.equal(await markOf(page), null);
    assert.deepEqual((await onDevice(page)).local, before.local);

    // One that loads the page asks too, as the tab has its flight.
    await page.goto("about:blank");
    await page.goto(url + back);
    await says(page, question);
    await settled(page);
    assert.equal(await hash(page), "");
    await way(page, "Not now");
    await goTo(page, "plan");
    await title(page, "EDKB-EDFE");
    await settled(page);
    const asked = await onDevice(page);
    await follow(page, back);
    await way(page, "Open");
    await title(page, "EDFE-EDKB");
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    // The flight before is among the last ones as it was, but no step back
    // has it beside the link's, nor in its place.
    await isAsBefore(page, asked);
    await page.goBack();
    await says(page, `${UNKEPT} ${NAMED} Keep`);
    await isAsBefore(page, asked);
    assert.deepEqual(await filesOpen(page), [BACK]);
    await goTo(page, "plan");
    await title(page, "EDFE-EDKB");
    await goTo(page, "");
    await lastFlights(page).getByText("EDKB-EDFE").waitFor();
    assert.equal(await lastFlights(page).count(), 1);

    // Of what isn't kept it says so.
    await follow(page, linkTo([await exampleFile(ROUTE)]));
    await says(
      page,
      "A link brings EDKB-EDFE. Open it in place of what is open here? What is open here isn't kept on this device. Open Not now",
    );
  },
);

browserTest(
  "a tab of a link forgets what the pilot asks it to, and brings it back",
  PHONE,
  async ({ page: first, url }) => {
    const { page, device } = await atHome(first, url);
    await page.goto(url + linkTo([await exampleFile(BACK)]));
    await title(page, "EDFE-EDKB");
    await goTo(page, "");
    await awake(page);
    const forget = page.locator('[data-do^="forget-flight"]');
    await forget.first().click();
    await flightsKept(page, 4);
    await tappable(page);
    await page.locator('[data-do^="bring"]').click();
    await flightsKept(page, 5);
    await isAsBefore(page, device, "a flight");

    await goTo(page, "aircraft");
    await tap(page, "forget");
    await tap(page, "forget-yes");
    await becomesTrue(async () => !(await aircraftHere(page)));
    await told(page).getByRole("button", { name: "Undo" }).click();
    await becomesTrue(() => aircraftHere(page));
    await isAsBefore(page, device, "an aircraft");

    await unfold(page, "stored");
    await tap(page, "forget-all");
    await tap(page, "forget-yes");
    await page.locator("[data-do=example]:enabled").waitFor();
    assert.equal(await linked(page).count(), 0);
    const { local, rows } = await onDevice(page);
    assert.deepEqual([local, Object.values(rows).flat()], [[], []]);
    // It is a tab as any other by now.
    await open(page, ROUTE);
    await flightsKept(page, 1);
  },
);

/** Whether the browser has an aircraft. */
const aircraftHere = async (page) =>
  (await onDevice(page)).rows["skydemonconnect.planner.hangar"]?.length > 0;

browserTest(
  "a page the browser brings back is loaded anew once a link was in its tab",
  PC,
  async ({ page, url }) => {
    await page.goto(url);
    await open(page, ROUTE);
    await title(page, "EDKB-EDFE");
    // As if another page of the tab had opened a link since.
    await page.evaluate(() => {
      sessionStorage.setItem("skydemonconnect.planner.link", '"another"');
      globalThis.isOld = true;
      globalThis.dispatchEvent(
        new globalThis.PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await page.waitForFunction(() => !globalThis.isOld);
    await title(page, "EDKB-EDFE");
    await says(page, `${UNKEPT} Keep`);
  },
);

browserTest(
  "what is said of a link fits, and a finger hits its ways",
  PHONE,
  async ({ page: first, url }) => {
    const { page } = await atHome(first, url);
    const evil = [
      await changed(ROUTE, (text) => text + "\n"),
      await evilCraft(),
      namesOf([[...UNKEL, "Theirs"]]),
    ];
    await page.goto(url + linkTo(evil));
    // What only confirms lies over the page.
    await told(page).getByRole("button", { name: "Close" }).click();
    await title(page, "EDKB-EDFE");
    for (const isAsked of [false, true]) {
      if (isAsked) {
        const long = await madeUp("A".repeat(60), 45.2);
        await follow(page, linkTo([long, await exampleFile(BACK)]));
        await linked(page).getByText("A link brings").waitFor();
      }
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await settled(page);
        assert.deepEqual(
          await faults(page, { touch: true }),
          [],
          `${width} px`,
        );
      }
    }
  },
);

browserTest(
  "a link that isn't whole says so, and what to do",
  PHONE,
  async ({ page, url }) => {
    const link = linkTo([await exampleFile(ROUTE)]).replaceAll(/[+/]/g, "_");
    await page.goto(url + link.slice(0, 200));
    const told = page.getByRole("alert").getByText("can't be read");
    await told.waitFor();
    await settled(page);
    assert.match(
      await textOf(page.locator(".told")),
      /^The files in this link can't be read\. It was cut short or changed on its way \(194 characters\)\. Save them/,
    );
    assert.equal(await hash(page), "");

    for (const none of ["#open=", linkTo([])]) {
      await page.goto("about:blank");
      await page.goto(url + none);
      const nothing = "No files came with this link.";
      await page.locator(".told").getByText(nothing).waitFor();
    }

    // Nor is the tab one of a link where none of its files can be opened.
    await page.goto("about:blank");
    const none = { name: "a.flightplan", buffer: Buffer.from("<html/>") };
    await page.goto(url + linkTo([none]));
    await page.locator(".told").getByText("no SkyDemon route").waitFor();
    assert.equal(await linked(page).count(), 0);
    await open(page, ROUTE);
    await flightsKept(page, 1);
    // What was open is open still, with its picks.
    await title(page, "EDKB-EDFE");
    await row(page, "6,500 ft").click();
    const answers = await textOf(page.locator(".nums"));
    await follow(page, linkTo([none]));
    await way(page, "Open");
    await page.locator(".told").getByText("no SkyDemon route").waitFor();
    assert.equal(await linked(page).count(), 0);
    await title(page, "EDKB-EDFE");
    assert.equal(await textOf(page.locator(".nums")), answers);

    // Nor while it takes long to see that they can't be.
    const { buffer } = await exampleFile(ROUTE);
    const long = Buffer.concat([
      buffer.subarray(0, buffer.indexOf("<PrimaryRoute")),
      Buffer.from("<Note/>".repeat(100_000)),
    ]);
    const slow = ["a", "b"].map((name) => ({
      name: `${name}.flightplan`,
      buffer: long,
    }));
    await follow(page, linkTo(slow));
    await linked(page).getByText("A link brings a and b.").waitFor();
    await tappable(page);
    await way(page, "Open");
    await page.locator(".told").getByText("b.flightplan").waitFor();
    assert.equal(await linked(page).count(), 0);
    assert.equal(await textOf(page.locator(".nums")), answers);
  },
);

browserTest(
  "a cut link of a Shortcut without all steps says which it needs",
  PHONE,
  async ({ page, url }) => {
    const link = linkTo([await exampleFile(ROUTE)]);
    const cut = link.slice(0, link.lastIndexOf("/"));
    assert.match(cut, /[+/]/);
    await page.goto(url + cut);
    await page.getByRole("alert").getByText("can't be read").waitFor();
    await settled(page);
    assert.match(
      await textOf(page.locator(".told")),
      /cut short or changed on its way \([\d,]+ characters\)\. Your shortcut needs its steps Replace Text and URL\./,
    );
    const steps = page.getByRole("link", { name: "Show the steps" });
    assert.match(
      await steps.getAttribute("href"),
      /\/docs\/web\.md#from-the-share-sheet$/,
    );
  },
);
