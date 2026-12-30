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
/** Large, and for some routes only: kept once a page asked for it. */
const LATER = /^(?:places\.bin\.gz$|terrain\/)/;

/** The page's address, and that of its folders. */
const PAGE = new URL("./", worker.location.href).href;
const FOLDER = /^app-[0-9a-f]+\//;

/** Null where the browser refuses it, e.g. of a private window. */
const opened = () => caches.open(CACHE).catch(() => null);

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
    const sums = await fetch(list);
    const names = (await sums.clone().text())
      .split("\n")
      // Behind the hash and two spaces.
      .map((line) => line.slice(66))
      .filter((name) => name && !LATER.test(name));
    await cache.addAll(names.map((name) => PAGE + folder + name));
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
 * it comes, which is kept then where that version is.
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
  if (response.ok && (await cache?.match(PAGE + folder + SUMS))) {
    // Without room for it, it is asked for again.
    await cache?.put(request.url, response.clone()).catch(() => {});
  }
  return response;
}

worker.addEventListener("install", (/** @type {any} */ event) => {
  worker.skipWaiting();
  event.waitUntil(fetch(PAGE).then(keep));
});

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
