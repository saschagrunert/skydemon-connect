/**
 * SkyDemon's Routes folder on a PC, picked once: the flight shown goes there as
 * SkyDemon's newest route, which SkyDemonConnect hands to the sim, and the start
 * page lists the routes in it. Only Chrome, Edge and their like let a page write
 * into a folder, and only on a PC: the others save a file as ever.
 */

/** @import { App, Notice } from "./types.d.ts" */

import { find, h } from "./dom.js";
import { openFiles } from "./files.js";
import { dayBefore } from "./lastwords.js";
import { link } from "./parts.js";
import {
  isSame,
  keepWritten,
  keptFolder,
  keptWritten,
  storeFolder,
} from "./store.js";

const ROUTE = /\.flightplan$/i;
/** Its name, in Documents, SkyDemon. */
const ROUTES = "Routes";
/** How many of its routes the start page lists, and names of one are tried. */
const LISTED = 5;
const NAMES = 99;

/** A route in the folder. */
/** @typedef {{ name: string, saved: number, handle: FileSystemFileHandle }} InFolder */

/** The folder, null before one is picked, or where that is gone. */
let folder = /** @type {FileSystemDirectoryHandle | null} */ (null);
/** Its newest routes, null while the browser doesn't let the page look. */
let newest = /** @type {InFolder[] | null} */ (null);
/** Whether a route is on its way there: a second tap meanwhile does nothing. */
let isWriting = false;

/**
 * Whether the page can have one here.
 *
 * @param {App} app
 */
export const takesFolder = ({ room }) =>
  !room.touch && "showDirectoryPicker" in window;

/**
 * Whether the pilot picked it.
 *
 * @param {App} app
 */
export const hasFolder = (app) => takesFolder(app) && folder !== null;

/**
 * Has the folder picked on another day again, and looks anew into it as the
 * pilot comes back to the page, e.g. from SkyDemon.
 *
 * @param {App} app
 */
export async function recallFolder(app) {
  if (!takesFolder(app)) {
    return;
  }
  addEventListener("focus", () => {
    if (app.state.page === "start" && newest !== null) {
      void look().then(app.drawLate);
    }
  });
  const kept = await keptFolder();
  // Not in place of one picked meanwhile.
  if (!kept || folder) {
    return;
  }
  folder = kept;
  if ((await kept.queryPermission(ASK)) === "granted") {
    await look();
  }
  app.drawLate();
}

const ASK = /** @type {const} */ ({ mode: "readwrite" });

/** Reads which routes are in the folder. */
async function look() {
  if (!folder) {
    return;
  }
  const all = /** @type {Promise<InFolder | null>[]} */ ([]);
  try {
    for await (const one of folder.values()) {
      if (one.kind === "file" && ROUTE.test(one.name)) {
        all.push(inFolder(one));
      }
    }
    newest = (await Promise.all(all))
      .filter((one) => one !== null)
      .sort((a, b) => b.saved - a.saved)
      .slice(0, LISTED);
  } catch (error) {
    gone(error);
  }
}

/** @param {FileSystemFileHandle} handle */
const inFolder = (handle) =>
  handle.getFile().then(
    ({ name, lastModified }) => ({ name, saved: lastModified, handle }),
    // Deleted or renamed meanwhile.
    () => null,
  );

/**
 * Forgets what is known of a folder that isn't there any more, or that the
 * browser doesn't let the page into.
 *
 * @param {unknown} error
 */
function gone(error) {
  newest = null;
  if (nameOf(error) === "NotFoundError") {
    folder = null;
  }
}

/** @param {unknown} error */
const nameOf = (error) => (error instanceof DOMException ? error.name : "");

/**
 * Has the page be let into the folder, in a tap: by picking it, or, on another
 * day, by the browser's question. "" says it is, null that the pilot went back,
 * else why not.
 *
 * @returns {Promise<string | null>}
 */
async function enter() {
  if (!folder) {
    try {
      const picked = await window.showDirectoryPicker({
        id: "skydemon-routes",
        startIn: "documents",
        ...ASK,
      });
      // The folder above it does as well.
      const routes = ROUTE_FOLDER.test(picked.name)
        ? picked
        : await picked.getDirectoryHandle(ROUTES).catch(() => picked);
      if (!ROUTE_FOLDER.test(routes.name) && !(await hasRoute(routes))) {
        return "That isn't SkyDemon's Routes folder.";
      }
      folder = routes;
    } catch (error) {
      if (nameOf(error) === "AbortError") {
        return null;
      }
      throw error;
    }
    void storeFolder(folder);
  }
  return (await folder.requestPermission(ASK)) === "granted"
    ? ""
    : "The browser doesn't let the page into SkyDemon's Routes folder.";
}

const ROUTE_FOLDER = /^routes$/i;

/** @param {FileSystemDirectoryHandle} picked */
async function hasRoute(picked) {
  for await (const one of picked.values()) {
    if (ROUTE.test(one.name)) {
      return true;
    }
  }
  return false;
}

/**
 * Writes a route into the folder, as its newest. It gives the file's name, ""
 * where the pilot went back or the last is still being written, and a notice
 * why there is none.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {Promise<string | Notice>}
 */
export async function writeRoute(name, bytes) {
  if (isWriting) {
    return "";
  }
  isWriting = true;
  try {
    const why = await enter();
    if (why !== "") {
      return why === null ? "" : notIn(why);
    }
    const into = /** @type {FileSystemDirectoryHandle} */ (folder);
    const free = await freeName(into, name, bytes);
    keepWritten(free, await save(into, free, bytes));
    await look();
    return free;
  } catch (error) {
    return failed(error);
  } finally {
    isWriting = false;
  }
}

/**
 * Saves a file of the folder, and gives when it was. An empty one that it made
 * and couldn't fill goes again: that would be SkyDemon's newest route.
 *
 * @param {FileSystemDirectoryHandle} into
 * @param {string} name
 * @param {Uint8Array} bytes
 */
async function save(into, name, bytes) {
  const handle = await into.getFileHandle(name, { create: true });
  try {
    const file = await handle.createWritable();
    try {
      await file.write(/** @type {Uint8Array<ArrayBuffer>} */ (bytes));
      await file.close();
    } catch (error) {
      // Else what it wrote so far stays beside it, and holds on to it. One
      // that is over already has nothing to give up.
      await file.abort().catch(() => {});
      throw error;
    }
  } catch (error) {
    const { size } = await handle.getFile();
    if (size === 0) {
      await into.removeEntry(name);
    }
    throw error;
  }
  return (await handle.getFile()).lastModified;
}

/**
 * The name a route may have in the folder: none of the pilot's own there is
 * written over, but for the same route, which is its newest then, and one the
 * page wrote that nobody saved since.
 *
 * @param {FileSystemDirectoryHandle} into
 * @param {string} name
 * @param {Uint8Array} bytes
 */
async function freeName(into, name, bytes) {
  const written = keptWritten();
  for (let i = 1; i <= NAMES; i++) {
    const one = i === 1 ? name : name.replace(ROUTE, ` (${i})$&`);
    const there = await fileIn(into, one);
    if (
      there === null ||
      written[one] === there.lastModified ||
      (there.size === bytes.length &&
        isSame(new Uint8Array(await there.arrayBuffer()), bytes))
    ) {
      return one;
    }
  }
  throw new Error(`there are ${NAMES} of ${name}`);
}

/**
 * @param {FileSystemDirectoryHandle} into
 * @param {string} name
 * @returns {Promise<File | null>} null for none of that name
 */
async function fileIn(into, name) {
  try {
    return await (await into.getFileHandle(name)).getFile();
  } catch (error) {
    if (nameOf(error) === "NotFoundError") {
      // The folder may be what is gone.
      await into.keys().next();
      return null;
    }
    throw error;
  }
}

/** @param {string} why @returns {Notice} */
const notIn = (why) => ({
  lines: [why],
  more: "It is in Documents, SkyDemon, Routes.",
  ways: [],
});

/** @param {unknown} error @returns {Notice} */
function failed(error) {
  gone(error);
  return folder === null
    ? notIn("SkyDemon's Routes folder isn't there any more: pick it again.")
    : {
        lines: ["SkyDemon's Routes folder didn't take it."],
        more: `The browser says: ${String(error)}.`,
        ways: [],
      };
}

// ---- On the start page

/** What the page has of it, and what that shows: it stays while that does. */
let part = /** @type {Element | null} */ (null);
let shows = "";

/**
 * The newest routes of the folder, or the way to them, null where the browser
 * has none.
 *
 * @param {App} app
 */
export function folderPart(app) {
  if (!takesFolder(app)) {
    return null;
  }
  const now = Date.now();
  const rows = newest?.map((one) => ({
    one,
    title: one.name.replace(ROUTE, ""),
    day: dayBefore(one.saved, now),
  }));
  const wanted = JSON.stringify([
    folder !== null,
    rows?.map(({ one, day }) => [one.name, one.saved, day]),
  ]);
  if (!part || shows !== wanted) {
    shows = wanted;
    part = folder
      ? h(
          "section",
          { class: "folder" },
          h(
            "div",
            { class: "over" },
            h("h2", null, "In SkyDemon's Routes folder"),
            h(
              "button",
              {
                class: "link",
                type: "button",
                "data-do": "forget-folder",
                "aria-label": "Forget SkyDemon's Routes folder",
                onclick: () => void forget(app),
              },
              h("span", null, "Forget"),
            ),
          ),
          rows
            ? h(
                "ul",
                { class: "last" },
                rows.map(({ one, title, day }) =>
                  h(
                    "li",
                    null,
                    h(
                      "button",
                      {
                        type: "button",
                        class: "flight",
                        "data-do": `in-folder ${one.name}`,
                        onclick: () => void openOne(app, one),
                      },
                      h("b", null, title),
                      h("span", null, `saved ${day}`),
                    ),
                  ),
                ),
              )
            : link("look", "Show its routes", () => void enterHere(app)),
        )
      : h(
          "div",
          { class: "folder" },
          link(
            "pick-folder",
            "List SkyDemon's Routes folder",
            () => void enterHere(app),
          ),
        );
  }
  return part;
}

/** @param {App} app */
async function enterHere(app) {
  try {
    const why = await enter();
    if (why === "") {
      await look();
    }
    app.tell(why ? notIn(why) : null);
  } catch (error) {
    app.tell(failed(error));
  }
}

/**
 * @param {App} app
 * @param {InFolder} one
 */
async function openOne(app, { handle }) {
  try {
    await openFiles(app, [await handle.getFile()], false);
  } catch {
    // Deleted or renamed since, or the browser asks anew.
    await look();
    app.draw();
  }
}

/** @param {App} app */
async function forget(app) {
  folder = null;
  newest = null;
  await storeFolder(null);
  app.draw();
  find("[data-do=pick-folder]").focus();
}
