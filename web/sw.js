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
  /^(?:airports\.txt$|cities\.txt$|places\.bin\.gz$|(?:terrain|airspace|gafor|peaks)\/)/;

/** The page's address, and that of its folders. */
const PAGE = new URL("./", worker.location.href).href;
const FOLDER = /^app-[0-9a-f]+\//;

/** Null where the browser refuses it, e.g. of a private window. */
const opened = () => caches.open(CACHE).catch(() => null);

/** The folder that is being kept, or was last, "" for none. */
let coming = "";

/** The folder of a page, by its first script, undefined for none. */
const folderIn = (/** @type {string | undefined} */ html) =>
  /src="(app-[0-9a-f]+\/)app\.js"/.exec(html ?? "")?.[1];

/**
 * The files of a folder's list, each as an address has it, with its hash.
 *
 * @param {string} [sums]
 */
const filesIn = (sums = "") =>
  new Map(
    sums
      .split("\n")
      .filter(Boolean)
      // Between the two are two spaces.
      .map((line) => [encodeURI(line.slice(66)), line.slice(0, 64)]),
  );

/**
 * What a folder has, and what the one kept so far has of the same.
 *
 * @typedef {object} Update
 * @property {string} sums its list
 * @property {Map<string, string>} files see filesIn
 * @property {Map<string, string>} same where the files are kept that are the
 *   same in both, by their names
 */

/** Each folder's, while it is asked for and kept. */
const updates = /** @type {Map<string, Promise<Update>>} */ (new Map());

/**
 * The update to a folder, asked for once by all that wait for it.
 *
 * @param {Cache} cache
 * @param {string} folder
 */
function updateTo(cache, folder) {
  let update = updates.get(folder);
  if (!update) {
    update = readUpdate(cache, folder);
    updates.set(folder, update);
    // The next one asks again.
    update.catch(() => updates.delete(folder));
  }
  return update;
}

/**
 * @param {Cache} cache
 * @param {string} folder
 * @returns {Promise<Update>}
 */
async function readUpdate(cache, folder) {
  const response = await fetch(PAGE + folder + SUMS);
  if (!response.ok) {
    throw new Error(`${SUMS}: ${response.status}`);
  }
  const sums = await response.text();
  const files = filesIn(sums);
  const before = (await keptFolder(cache)) ?? "";
  const had = await cache.match(PAGE + before + SUMS);
  const same = new Map();
  for (const [name, hash] of filesIn(await had?.text())) {
    if (files.get(name) === hash) {
      same.set(name, PAGE + before + name);
    }
  }
  return { sums, files, same };
}

/** The folder of the page that is kept, undefined for none. */
const keptFolder = async (/** @type {Cache} */ cache) =>
  folderIn(await (await cache.match(PAGE))?.text());

/**
 * A file of the folder kept so far that another one has too, null for none.
 *
 * @param {Cache} cache
 * @param {Update} update to the other one
 * @param {string} name
 */
async function sameIn(cache, { same }, name) {
  const address = same.get(name);
  const kept = address && (await cache.match(address));
  // Made anew, as one from the cache has the address it was kept by: a script
  // would import the others from there.
  return kept
    ? new Response(await kept.blob(), { headers: kept.headers })
    : null;
}

/**
 * Keeps the page and all of its folder, in the place of the version before:
 * not before the last file is there, so that what is kept always starts. What
 * is the same in both isn't loaded again.
 *
 * @param {Response} response the page
 */
async function keep(response) {
  const html = await response.text();
  const folder = folderIn(html);
  const cache = await opened();
  if (!folder || !cache) {
    return;
  }
  const list = PAGE + folder + SUMS;
  if (!(await cache.match(list))) {
    coming = folder;
    // Without it this fails, as what is kept would be a folder without its
    // files.
    const update = await updateTo(cache, folder);
    const names = [...update.files.keys()].filter((name) => !LATER.test(name));
    const lacks = await Promise.all(
      names.map(async (name) => {
        const same = await sameIn(cache, update, name);
        await (same && cache.put(PAGE + folder + name, same));
        return same ? [] : PAGE + folder + name;
      }),
    );
    await cache.addAll(lacks.flat());
    await keepLate(cache, folder, update);
    await cache.put(list, new Response(update.sums));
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
  updates.clear();
}

/**
 * Keeps of a folder what routes asked for of the version before, without
 * asking for it again where it is the same. What doesn't come waits for a
 * route.
 *
 * @param {Cache} cache
 * @param {string} folder
 * @param {Update} update
 */
async function keepLate(cache, folder, update) {
  for (const { url } of await cache.keys()) {
    const name = url.slice(PAGE.length);
    const [before] = FOLDER.exec(name) ?? [];
    const file = name.slice(before?.length);
    if (
      before &&
      before !== folder &&
      LATER.test(file) &&
      update.files.has(file)
    ) {
      const same = await sameIn(cache, update, file);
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
 * A file of a version's folder, which never changes: the one kept, or the same
 * of the version before, else as it comes, which is kept then where that
 * version is, or is about to be.
 *
 * @param {Request} request
 * @param {string} folder
 * @param {string} name as its address has it, without what follows a "?": any
 *   site can lead the browser here with something else there each time
 */
async function file(request, folder, name) {
  const cache = await opened();
  if (!cache) {
    return fetch(request);
  }
  const address = PAGE + folder + name;
  const kept =
    (await cache.match(address)) ?? (await sameBefore(cache, folder, name));
  if (kept) {
    return kept;
  }
  const response = await fetch(request);
  if (response.ok && (await filesOf(cache, folder)).has(name)) {
    // Without room for it, it is asked for again.
    await cache.put(address, response.clone()).catch(() => {});
  }
  return response;
}

/**
 * The same file of the version kept so far, null for none: the page needn't
 * wait for keep to take it over.
 *
 * @param {Cache} cache
 * @param {string} folder
 * @param {string} name
 */
async function sameBefore(cache, folder, name) {
  if (!updates.has(folder)) {
    const kept = await keptFolder(cache);
    if (!kept || kept === folder) {
      return null;
    }
  }
  try {
    return await sameIn(cache, await updateTo(cache, folder), name);
  } catch {
    // Without its list it comes from the net.
    return null;
  }
}

/**
 * The files of a folder that is kept, or is about to be, none of another one.
 *
 * @param {Cache} cache
 * @param {string} folder
 */
async function filesOf(cache, folder) {
  const sums = await cache.match(PAGE + folder + SUMS);
  if (!sums && folder === coming) {
    return updateTo(cache, folder).then(
      ({ files }) => files,
      () => filesIn(),
    );
  }
  return filesIn(await sums?.text());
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
    event.respondWith(file(request, folder, name.slice(folder.length)));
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
