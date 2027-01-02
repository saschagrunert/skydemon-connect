/**
 * SkyDemon's Routes folder on a PC, which only Chrome, Edge and their like let
 * a page write into: the flight goes there by "To the sim", and the start page
 * lists what is in it. The browser's own private folder stands in for it.
 */
import assert from "node:assert/strict";
import { browserTest } from "./browsers.js";
import {
  PC,
  PHONE,
  act,
  awake,
  exampleFile,
  forgetAll,
  goTo,
  headline,
  open,
  row,
  settled,
  tap,
  textOf,
} from "./pilot.js";
import { linkTo } from "./zip.js";

const ROUTE = "EDKB-EDFE.flightplan";
const ON_PC = { ...PC, only: "chromium" };

/**
 * Has the browser's question for a folder answered with one of Documents, or
 * turned away, each in its turn: it counts how often it was asked.
 */
const answering = (page, ...folders) =>
  page.addInitScript((names) => {
    globalThis.asked = 0;
    globalThis.showDirectoryPicker = async ({ mode, startIn }) => {
      const name = names[Math.min(globalThis.asked++, names.length - 1)];
      if (mode !== "readwrite" || startIn !== "documents" || name === "") {
        throw new DOMException("went back", "AbortError");
      }
      let folder = await navigator.storage.getDirectory();
      for (const one of name.split("/")) {
        folder = await folder.getDirectoryHandle(one, { create: true });
      }
      return folder;
    };
  }, folders);

/** Puts a file into a folder of Documents, as SkyDemon or the pilot does. */
const put = (page, folder, name, text) =>
  page.evaluate(
    async ([path, file, content]) => {
      let into = await navigator.storage.getDirectory();
      for (const one of path.split("/")) {
        into = await into.getDirectoryHandle(one, { create: true });
      }
      const handle = await into.getFileHandle(file, { create: true });
      const writing = await handle.createWritable();
      await writing.write(content);
      await writing.close();
      // So that the next one is newer.
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
    [folder, name, text],
  );

/** The routes in SkyDemon's folder, the newest first, with what they hold. */
const inRoutes = (page) =>
  page.evaluate(async () => {
    const skydemon = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("SkyDemon");
    const files = [];
    const routes = await skydemon.getDirectoryHandle("Routes");
    for await (const one of routes.values()) {
      const file = await one.getFile();
      files.push({
        name: one.name,
        at: file.lastModified,
        text: await file.text(),
      });
    }
    return files.sort((a, b) => b.at - a.at);
  });

const ROUTES = "SkyDemon/Routes";
const toSim = (page) => act(page, "to-sim");
const isIn = (page) => toSim(page).locator(".ok").waitFor();
const theirs = async (name) => (await exampleFile(name)).buffer.toString();

browserTest(
  "the flight as picked goes into the folder, and never over the pilot's own",
  ON_PC,
  async ({ page, url }) => {
    await answering(page, "", ROUTES);
    await page.goto(url);
    await awake(page);
    const own = await theirs(ROUTE);
    await put(page, ROUTES, ROUTE, own);
    await put(page, ROUTES, "Newest.flightplan", own.replace("3500", "3600"));
    await open(page, ROUTE);
    await row(page, "7,500 ft").click();
    assert.match(
      await textOf(toSim(page)),
      /^To the sim pick SkyDemon's Routes folder once$/,
    );

    // Gone back from the question: as before.
    await toSim(page).click();
    await page.waitForFunction(() => globalThis.asked === 1);
    assert.equal(await toSim(page).locator(".ok").count(), 0);
    assert.equal(await page.locator(".told").count(), 0);

    await toSim(page).click();
    await isIn(page);
    assert.match(
      await textOf(toSim(page)),
      /^To the sim \d\d:\d\dZ EDKB-EDFE 7,500 ft$/,
    );
    assert.match(
      await textOf(page.locator(".slot")),
      /^SkyDemon shows it once you open it there\./,
    );
    // It is what a download would bring, which is there no more.
    assert.equal(await act(page, "new-file").count(), 0);
    const [first, ...others] = await inRoutes(page);
    assert.equal(first.name, "EDKB-EDFE 7,500 ft.flightplan");
    assert.match(first.text, /Level="7500"/);
    assert.deepEqual(
      others.map(({ name }) => name),
      ["Newest.flightplan", ROUTE],
    );

    // Once more: the page's own file again.
    await toSim(page).click();
    await page.waitForFunction(async (before) => {
      const routes = await (
        await (
          await navigator.storage.getDirectory()
        ).getDirectoryHandle("SkyDemon")
      ).getDirectoryHandle("Routes");
      const file = await routes.getFileHandle("EDKB-EDFE 7,500 ft.flightplan");
      return (await file.getFile()).lastModified > before;
    }, first.at);
    assert.equal((await inRoutes(page)).length, 3);

    // The pilot saved it in SkyDemon since: that stays.
    await put(page, ROUTES, "EDKB-EDFE 7,500 ft.flightplan", "the pilot's");
    await toSim(page).click();
    await toSim(page).getByText("EDKB-EDFE 7,500 ft (2)").waitFor();
    assert.deepEqual(
      (await inRoutes(page)).slice(0, 2).map(({ name }) => name),
      ["EDKB-EDFE 7,500 ft (2).flightplan", "EDKB-EDFE 7,500 ft.flightplan"],
    );

    // As planned, it is the pilot's own file, the newest from now on.
    await tap(page, "undo");
    await toSim(page).getByText("by SkyDemon's Routes folder").waitFor();
    await toSim(page).click();
    await isIn(page);
    const [again, ...rest] = await inRoutes(page);
    assert.deepEqual([again.name, again.text], [ROUTE, own]);
    assert.equal(rest.length, 3);
    assert.equal(await page.evaluate(() => globalThis.asked), 2);
  },
);

browserTest(
  "the start page lists the folder's newest routes, also on another day",
  ON_PC,
  async ({ page, url }) => {
    // The folder above it does, too.
    await answering(page, "SkyDemon");
    await page.goto(url);
    await awake(page);
    for (const name of ["a", "b", "c", "d", "e"]) {
      await put(page, ROUTES, `${name}.flightplan`, "not one");
    }
    await put(page, ROUTES, ROUTE, await theirs(ROUTE));
    await put(page, ROUTES, "notes.txt", "no route");
    await act(page, "pick-folder").click();
    const rows = page.locator(".folder li");
    await rows.first().waitFor();
    assert.deepEqual(await rows.locator("b").allInnerTexts(), [
      "EDKB-EDFE",
      "e",
      "d",
      "c",
      "b",
    ]);

    await page.reload();
    await awake(page);
    await rows.first().click();
    await headline(page).getByText("EDKB-EDFE").waitFor();
    await toSim(page).getByText("by SkyDemon's Routes folder").waitFor();

    // One saved meanwhile is there as the pilot comes back.
    await page.locator(".brand").click();
    await settled(page);
    await put(page, ROUTES, "Later.flightplan", "not one");
    await page.evaluate(() =>
      globalThis.dispatchEvent(new globalThis.Event("focus")),
    );
    await rows.first().getByText("Later").waitFor();

    await tap(page, "forget-folder");
    await act(page, "pick-folder").waitFor();
    await page.reload();
    await awake(page);
    await act(page, "pick-folder").waitFor();
    assert.equal(await rows.count(), 0);
  },
);

browserTest(
  "a folder that isn't SkyDemon's, is gone or is closed to the page",
  ON_PC,
  async ({ page, url }) => {
    await answering(page, "Pictures", ROUTES);
    await page.goto(url);
    await awake(page);
    await act(page, "pick-folder").click();
    await page
      .locator(".told")
      .getByText("That isn't SkyDemon's Routes folder.")
      .waitFor();

    await put(page, ROUTES, ROUTE, await theirs(ROUTE));
    await act(page, "pick-folder").click();
    await page.locator(".folder li").first().click();
    await isReady(page);

    // The browser asks anew, and the pilot says no.
    await page.evaluate(() => {
      const { prototype } = globalThis.FileSystemHandle;
      const { requestPermission } = prototype;
      prototype.requestPermission = async () => {
        prototype.requestPermission = requestPermission;
        return "denied";
      };
    });
    await toSim(page).click();
    await page
      .locator(".told")
      .getByText("doesn't let the page into SkyDemon's Routes folder")
      .waitFor();

    await page.evaluate(async () =>
      (await navigator.storage.getDirectory()).removeEntry("SkyDemon", {
        recursive: true,
      }),
    );
    await toSim(page).click();
    await page.locator(".told").getByText("pick it again").waitFor();
    await toSim(page).getByText("pick SkyDemon's Routes folder once").waitFor();
  },
);

/** Once the flight stands with the folder known. */
const isReady = (page) =>
  toSim(page).getByText("by SkyDemon's Routes folder").waitFor();

browserTest(
  "two clicks write it once, and one the folder has no room for leaves no file",
  ON_PC,
  async ({ page, url }) => {
    await answering(page, ROUTES);
    await page.goto(url);
    await awake(page);
    await open(page, ROUTE);
    await row(page, "7,500 ft").click();
    await toSim(page).evaluate((button) => {
      button.click();
      button.click();
    });
    await isIn(page);
    assert.deepEqual(
      (await inRoutes(page)).map(({ name }) => name),
      ["EDKB-EDFE 7,500 ft.flightplan"],
    );
    assert.equal(await page.evaluate(() => globalThis.asked), 1);

    await page.evaluate(() => {
      const { prototype } = globalThis.FileSystemWritableFileStream;
      prototype.write = async () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await row(page, "5,500 ft").click();
    await toSim(page).click();
    await page.locator(".told").getByText("didn't take it").waitFor();
    assert.equal((await inRoutes(page)).length, 1);
  },
);

browserTest(
  "the folder picked in the tab of the tray's link is known in the next",
  ON_PC,
  async ({ page, url }) => {
    await answering(page, ROUTES);
    const link = linkTo([await exampleFile(ROUTE)]);
    await page.goto(url + link);
    await toSim(page).click();
    await isIn(page);

    const next = await page.context().newPage();
    await answering(next, ROUTES);
    await next.goto(url + link);
    await isReady(next);
    assert.equal(await next.evaluate(() => globalThis.asked), 0);
  },
);

browserTest(
  "Forget everything forgets the folder",
  ON_PC,
  async ({ page, url }) => {
    await answering(page, ROUTES);
    await page.goto(url);
    await awake(page);
    await act(page, "pick-folder").click();
    await page.locator(".folder").getByText("Forget").waitFor();
    await goTo(page, "aircraft");
    await forgetAll(page);
    await Promise.all([page.waitForEvent("load"), tap(page, "forget-yes")]);
    await awake(page);
    await act(page, "pick-folder").waitFor();
  },
);

browserTest(
  "a phone, and a browser without such folders, save a file as ever",
  PHONE,
  async ({ page, url }) => {
    await page.goto(url);
    await awake(page);
    await open(page, ROUTE);
    await row(page, "7,500 ft").click();
    await act(page, "new-file").waitFor();
    assert.equal(await page.locator('[data-do="to-sim"]').count(), 0);
    await tap(page, "flights");
    assert.equal(await page.locator(".folder").count(), 0);
  },
);
