/**
 * Has the page start without a connection: it keeps the page as it came last,
 * with the folder of its version, see internal/webplan/gensite, in the
 * browser's cache. It has no files of the pilot's, and asks nothing of others.
 * It keeps its address in every version, so it goes by no version itself.
 */

// Its global, as the types here are those of a page.
const worker = /** @type {any} */ (globalThis);

/** Of the page alone: others of the same host may have theirs. */
const CACHE = "skydemonconnect-planner";
/** How long a page that is kept waits for what is published by now, ms. */
const PATIENCE = 3000;
/** The list of a folder's files. Kept last, it says that all are there. */
const SUMS = "SHA256SUMS";
/**
 * Large, and for flights alone, some for some routes only: kept once a page
 * asked for it, and of the versions after that too.
 */
const LATER =
  /^(?:airports\.txt$|places\.bin\.gz$|(?:terrain|airspace|gafor|peaks)\/)/;

/** The page's address, and that of its folders. */
const PAGE = new URL("./", worker.location.href).href;
const FOLDER = /^app-[0-9a-f]+\//;

/** Null where the browser refuses it, e.g. of a private window. */
const opened = () => caches.open(CACHE).catch(() => null);

/** The folder that is being kept, or was last, "" for none. */
let coming = "";

/**
 * The files of a folder's list, each with its hash.
 *
 * @param {Response} [sums]
 */
const filesIn = async (sums) =>
  new Map(
    ((await sums?.text()) ?? "")
      .split("\n")
      .filter(Boolean)
      // Between the two are two spaces.
      .map((line) => [line.slice(66), line.slice(0, 64)]),
  );

/**
 * Keeps the page and all of its folder, in the place of the version before:
 * not before the last file is there, so that what is kept always starts.
 *
 * @param {Response} response the page
 */
async function keep(response) {
  const html = await response.text();
  const folder = /src="(app-[0-9a-f]+\/)app\.js"/.exec(html)?.[1];
  const cache = await opened();
  if (!folder || !cache) {
    return;
  }
  const list = PAGE + folder + SUMS;
  if (!(await cache.match(list))) {
    coming = folder;
    const sums = await fetch(list);
    if (!sums.ok) {
      // Else what is kept would be a folder without its files.
      return;
    }
    const files = await filesIn(sums.clone());
    const names = [...files.keys()].filter((name) => !LATER.test(name));
    await cache.addAll(names.map((name) => PAGE + folder + name));
    await keepLate(cache, folder, files);
    await cache.put(list, sums);
  }
  await cache.put(
    PAGE,
    new Response(html, { headers: { "Content-Type": "text/html" } }),
  );
  for (const { url } of await cache.keys()) {
    if (url !== PAGE && !url.startsWith(PAGE + folder)) {
      await cache.delete(url);
    }
  }
}

/**
 * Keeps of a folder what routes asked for of the version before, without
 * asking for it again where it is the same. What doesn't come waits for a
 * route.
 *
 * @param {Cache} cache
 * @param {string} folder
 * @param {Map<string, string>} files see filesIn
 */
async function keepLate(cache, folder, files) {
  for (const { url } of await cache.keys()) {
    const name = url.slice(PAGE.length);
    const [before] = FOLDER.exec(name) ?? [];
    const file = name.slice(before?.length);
    if (before && before !== folder && LATER.test(file) && files.has(file)) {
      const had = await filesIn(await cache.match(PAGE + before + SUMS));
      const same =
        had.get(file) === files.get(file) ? await cache.match(url) : null;
      const address = PAGE + folder + file;
      await (same ? cache.put(address, same) : cache.add(address)).catch(
        () => {},
      );
    }
  }
}

/**
 * The page: what is published by now, or the one kept where that doesn't
 * come, or not in time.
 *
 * @param {Promise<Response>} published
 */
async function page(published) {
  const kept = await (await opened())?.match(PAGE);
  if (!kept) {
    return published;
  }
  const late = new Promise((resolve) =>
    setTimeout(() => resolve(kept), PATIENCE),
  );
  const now = published.then(
    (response) => (response.status < 500 ? response : kept),
    () => kept,
  );
  return Promise.race([now, late]);
}

/**
 * A file of a version's folder, which never changes: the one kept, else as
 * it comes, which is kept then where that version is, or is about to be.
 *
 * @param {Request} request
 * @param {string} folder
 */
async function file(request, folder) {
  const cache = await opened();
  const kept = await cache?.match(request.url);
  if (kept) {
    return kept;
  }
  const response = await fetch(request);
  if (
    response.ok &&
    (folder === coming || (await cache?.match(PAGE + folder + SUMS)))
  ) {
    // Without room for it, it is asked for again.
    await cache?.put(request.url, response.clone()).catch(() => {});
  }
  return response;
}

worker.addEventListener("install", (/** @type {any} */ event) => {
  worker.skipWaiting();
  event.waitUntil(fetch(PAGE).then(keep));
});

// The page of the first visit goes by it too, see keepPage in app.js.
worker.addEventListener("activate", (/** @type {any} */ event) =>
  event.waitUntil(worker.clients.claim()),
);

worker.addEventListener("fetch", (/** @type {any} */ event) => {
  const { request } = event;
  const [address] = request.url.split(/[?#]/);
  if (request.method !== "GET" || !address.startsWith(PAGE)) {
    return;
  }
  const name = address.slice(PAGE.length);
  const [folder] = FOLDER.exec(name) ?? [];
  if (folder) {
    event.respondWith(file(request, folder));
  } else if (request.mode === "navigate" && /^(index\.html)?$/.test(name)) {
    const published = fetch(request);
    // Copied before the browser reads it.
    const copy = published.then((response) =>
      response.ok ? response.clone() : null,
    );
    event.waitUntil(copy.then((one) => one && keep(one)).catch(() => {}));
    event.respondWith(page(published));
  }
});
