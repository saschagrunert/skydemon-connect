/**
 * What is kept of a test in a browser that failed, to see why once it is
 * over, in CI above all, where nobody saw it: a folder of its own in
 * WEB_FAILED, which make test-web sets, with what went wrong, and a picture
 * and the HTML of each page that was open. With WEB_TRACE there is
 * Playwright's trace, too, which has the page as it was before and after
 * each step, to open at https://trace.playwright.dev, which sends it nowhere,
 * or with npx playwright show-trace. It is made of every test, as nobody
 * knows before which one fails, and takes each about a fifth longer: CI makes
 * it only where a part is run again.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "node:process";
import { inspect } from "node:util";

/** How long a page that may hang has for its picture or its HTML, ms. */
const PATIENCE = 5000;

/**
 * Of how many tests something is kept: a page that doesn't start fails them
 * all, each for the same.
 */
const MOST = 10;

/**
 * Has what the pages of a context go through kept from now on, until
 * keepFailed or the context's end, which forgets it. Without pictures of
 * every moment, which a busy PC has no time for.
 *
 * @param {import("playwright").BrowserContext} context
 */
export async function watch(context) {
  if (env.WEB_FAILED && env.WEB_TRACE) {
    await context.tracing.start({ snapshots: true, sources: true });
  }
}

/** What is done of a page, or null where it is gone or hangs. */
async function orNull(doing) {
  let timer;
  const late = new Promise((done) => {
    timer = setTimeout(done, PATIENCE, null);
  });
  try {
    return await Promise.race([doing, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A folder's name of a test's: a part of it may be as long as a path. */
const folderOf = (name) =>
  name
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

/**
 * Keeps what there is of a test that failed, before its context is closed,
 * and says where. Nothing of it fails: the test's own error is what counts.
 *
 * @param {string} name the test's, with its browser
 * @param {import("playwright").BrowserContext} context
 * @param {unknown} error why it failed
 */
export async function keepFailed(name, context, error) {
  if (!env.WEB_FAILED) {
    return;
  }
  const folder = path.join(env.WEB_FAILED, folderOf(name));
  try {
    if ((await readdir(env.WEB_FAILED)).length >= MOST) {
      console.log(`${name}: not kept, as ${MOST} others are`);
      return;
    }
    await mkdir(folder, { recursive: true });
    const pages = context.pages();
    const words = [name, ...pages.map((page) => page.url()), inspect(error)];
    await writeFile(path.join(folder, "error.txt"), words.join("\n") + "\n");
    for (const [i, page] of pages.entries()) {
      const file = path.join(folder, `page-${i + 1}`);
      await orNull(page.screenshot({ path: `${file}.png`, timeout: PATIENCE }));
      const html = await orNull(page.content());
      if (html !== null) {
        await writeFile(`${file}.html`, html);
      }
    }
    if (env.WEB_TRACE) {
      const trace = path.join(folder, "trace.zip");
      await orNull(context.tracing.stop({ path: trace }));
    }
    console.log(`${name}: kept in ${path.basename(folder)}`);
  } catch (e) {
    console.log(`${name}: nothing kept of it, ${e}`);
  }
}
