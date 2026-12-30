/**
 * The page without a connection, and with a slow one, see sw.js and
 * page/planner.js, in a browser.
 */
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DIR, browserTest } from "./browsers.js";
import { PHONE, act, awake, goTo, headline, tap } from "./pilot.js";
import { serve } from "./serve.js";

const FOLDER = /app-[0-9a-f]{12}/;

/** A copy of the page, with its server, and its next version once asked. */
async function published() {
  const dir = await mkdtemp(path.join(tmpdir(), "planner-"));
  const index = path.join(dir, "index.html");
  const page = await readFile(path.join(DIR, "index.html"), "utf8");
  const [folder] = FOLDER.exec(page);
  for (const name of [
    "index.html",
    "manifest.webmanifest",
    "sw.js",
    "icons",
    folder,
  ]) {
    await cp(path.join(DIR, name), path.join(dir, name), { recursive: true });
  }
  return {
    ...(await serve(dir, 0)),
    folder,
    async next() {
      const newer = "app-0123456789ab";
      await rename(path.join(dir, folder), path.join(dir, newer));
      await writeFile(index, page.replaceAll(folder, newer));
      return newer;
    },
  };
}

/** The folder of the page's scripts, as the browser has the page. */
const folderOf = async (page) =>
  FOLDER.exec(await page.locator("script[src$='app.js']").getAttribute("src"));

/** Waits until the browser keeps the folder, and gives all it keeps. */
const kept = (page, folder) =>
  page.evaluate(async (folder) => {
    for (;;) {
      const cache = await caches.open("skydemonconnect-planner");
      const all = (await cache.keys()).map(({ url }) => url);
      const isPage = (await (await cache.match("./"))?.text())?.includes(
        folder,
      );
      const isOld = all.some(
        (url) => url.includes("/app-") && !url.includes(folder),
      );
      if (isPage && !isOld) {
        return all;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }, folder);

browserTest(
  "once it was there the page starts without a connection, and is the newest with one",
  {
    ...PHONE,
    from: published,
    serviceWorkers: "allow",
    // What isn't kept: the icons, and the ground no route asked for. And what
    // a stopped server says, and WebKit where sw.js gets nothing of it.
    wrong:
      /icons|terrain|Failed to load resource|Could not connect|FetchEvent\.respondWith received an error: TypeError: Load failed/,
  },
  async ({ page, url, server }) => {
    await page.goto(url);
    await awake(page);
    const all = await kept(page, server.folder);
    assert.ok(all.some((one) => one.endsWith("/planner.wasm")));
    assert.ok(all.some((one) => one.endsWith("/airports.txt")));
    // Only once a route asks for them.
    assert.ok(!all.some((one) => /\/(places\.bin\.gz|terrain\/.*)$/.test(one)));

    const newer = await server.next();
    await page.reload();
    await awake(page);
    assert.equal(String(await folderOf(page)), newer);
    await kept(page, newer);

    server.stop();
    await page.goto(url);
    await awake(page);
    assert.equal(String(await folderOf(page)), newer);
    await tap(page, "example");
    await page.locator(".facts").waitFor();
    assert.equal(await headline(page).textContent(), "EDKB-EDFE");
  },
);

let release = () => {};
browserTest(
  "over a slow connection the page says how much of the planner came, and asks for the airfields only then",
  {
    ...PHONE,
    from: () =>
      serve(DIR, 0, {
        name: "planner.wasm",
        rest: new Promise((resolve) => {
          release = resolve;
        }),
      }),
  },
  async ({ page, url }) => {
    const asked = [];
    page.on("request", (request) => asked.push(request.url()));
    // Not of the example's folder.
    const isAsked = (name) =>
      asked.some((one) => /\/app-\w+\/([^/]+)$/.exec(one)?.[1] === name);
    await page.goto(url);
    await awake(page);
    const example = act(page, "example");
    await example.click();
    await example.getByText(/^Loading, (49|50)\s%$/).waitFor();
    // Not read out with each percent.
    assert.equal(await page.getByRole("status").textContent(), "Loading");
    await goTo(page, "aircraft");
    await page
      .locator("#main")
      .getByText(/^Loading, (49|50)\s% loaded$/)
      .waitFor();
    assert.ok(isAsked("planner.wasm") && !isAsked("airports.txt"));
    const names = page.waitForRequest(/app-\w+\/airports\.txt$/);
    release();
    await names;
    await page.getByText("% loaded").waitFor({ state: "detached" });
  },
);
