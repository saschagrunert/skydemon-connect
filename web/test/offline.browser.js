/**
 * The page without a connection, and with a slow one, see sw.js and
 * page/planner.js, in a browser.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { DIR, browserTest } from "./browsers.js";
import {
  PC,
  PHONE,
  act,
  awake,
  becomesTrue,
  goTo,
  headline,
  open,
  tap,
} from "./pilot.js";
import { serve } from "./serve.js";

const FOLDER = /app-[0-9a-f]{12}/;
/** The ground below EDKB-EDFE. */
const GROUND = "terrain/N40E000.gz";
/** The airspace there, of which a build without openAIP's key has none. */
const AIRSPACE = "airspace/N40E000.gz";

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
  let now = folder;
  return {
    ...(await serve(dir, 0)),
    folder,
    /**
     * The next version. Its GROUND has more bytes than the first one's, but
     * its list says so only if asked to: else who has it is to keep that.
     */
    async next(newer = "app-0123456789ab", isListed = false) {
      const [ground, sums] = [GROUND, "SHA256SUMS"].map((name) =>
        path.join(dir, now, name),
      );
      const bytes = gzipSync(gunzipSync(await readFile(ground)), { level: 1 });
      await writeFile(ground, bytes);
      if (isListed) {
        const sum = createHash("sha256").update(bytes).digest("hex");
        const lines = await readFile(sums, "utf8");
        await writeFile(
          sums,
          lines.replace(new RegExp(`.{64}(?=  ${GROUND}\n)`), sum),
        );
      }
      await rename(path.join(dir, now), path.join(dir, newer));
      await writeFile(index, page.replaceAll(folder, newer));
      now = newer;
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
    // What isn't kept: the icons, and the ground and the airspace no route
    // asked for. And what a stopped server says, and WebKit where sw.js gets
    // nothing of it.
    wrong:
      /icons|terrain|airspace|Failed to load resource|Could not connect|FetchEvent\.respondWith received an error: TypeError: Load failed/,
  },
  async ({ page, url, server }) => {
    await page.goto(url);
    await awake(page);
    const all = await kept(page, server.folder);
    assert.ok(all.some((one) => one.endsWith("/planner.wasm")));
    // Only once a flight asks for them: the example has airfields of its own.
    assert.ok(
      !all.some((one) =>
        /\/(app-\w+\/airports\.txt|places\.bin\.gz|(terrain|airspace)\/.*)$/.test(
          one,
        ),
      ),
    );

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

browserTest(
  "without a connection the ground is there of a flight seen before, also after an update",
  {
    ...PC,
    from: published,
    serviceWorkers: "allow",
    wrong:
      /icons|Failed to load resource|Could not connect|FetchEvent\.respondWith received an error: TypeError: Load failed/,
  },
  async ({ page, url, server }) => {
    const hills = page.locator(".fd-hills path").first();
    const size = async (folder, file = GROUND) => {
      let bytes = 0;
      await becomesTrue(async () => {
        bytes = await page.evaluate(
          async (name) =>
            (await (await caches.match(name))?.arrayBuffer())?.byteLength ?? 0,
          `${folder}/${file}`,
        );
        return bytes > 0;
      });
      return bytes;
    };
    // On the first visit, before the browser has kept the page.
    await page.goto(url);
    await open(page, "EDKB-EDFE.flightplan");
    await hills.waitFor();
    await kept(page, server.folder);
    const first = await size(server.folder);
    await size(server.folder, AIRSPACE);
    await size(server.folder, "airports.txt");

    // Then only the start page of the next versions.
    const see = async (newer) => {
      await page.goto(url);
      await awake(page);
      await kept(page, newer);
      await size(newer, AIRSPACE);
      await size(newer, "airports.txt");
      return size(newer);
    };
    assert.equal(await see(await server.next()), first);
    const changed = await see(await server.next("app-210123456789", true));
    assert.ok(changed > first, `${changed} bytes, not more than ${first}`);

    server.stop();
    await page.goto(url);
    await awake(page);
    await open(page, "EDKB-EDFE.flightplan");
    await hills.waitFor();
  },
);

browserTest(
  "an update whose list doesn't come leaves the version before as it is",
  {
    ...PHONE,
    from: published,
    serviceWorkers: "allow",
    wrong:
      /icons|Failed to load resource|Could not connect|FetchEvent\.respondWith received an error: TypeError: Load failed/,
  },
  async ({ page, url, server }) => {
    await page.goto(url);
    await awake(page);
    const all = await kept(page, server.folder);

    server.refused.set("SHA256SUMS", 0);
    const newer = await server.next();
    await page.reload();
    await awake(page);
    assert.equal(String(await folderOf(page)), newer);
    while (server.refused.get("SHA256SUMS") === 0) {
      await page.waitForTimeout(50);
    }
    // What it would do with that list takes less.
    await page.waitForTimeout(1000);
    const now = await page.evaluate(async () => {
      const cache = await caches.open("skydemonconnect-planner");
      return (await cache.keys()).map(({ url }) => url);
    });
    assert.deepEqual(
      all.filter((one) => !now.includes(one)),
      [],
    );
    server.stop();
    await page.goto(url);
    await awake(page);
    assert.equal(String(await folderOf(page)), server.folder);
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
    // A file that is about to be picked is worth them.
    const names = page.waitForRequest(/app-\w+\/airports\.txt$/);
    const picker = page.waitForEvent("filechooser");
    await page.locator('.tab[data-do="flights"]').click();
    await page.locator('main [data-do="open"]:visible').first().click();
    await picker;
    assert.ok(!isAsked("airports.txt"));
    release();
    await names;
    await page.getByText("% loaded").waitFor({ state: "detached" });
  },
);
