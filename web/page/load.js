/**
 * The files of the page that its scripts load: where they are, what is in
 * them, and what to say where one doesn't come.
 */

/** @import { Notice, Way } from "./types.d.ts" */

/**
 * The address of a file of the page by its name in this folder's parent,
 * e.g. "airports.txt". Of the scripts, not of the page: make web puts them
 * and what they load into a folder of the version's own, see
 * internal/webplan/gensite.
 *
 * @param {string} name
 */
export function addressOf(name) {
  const path = name.split("/").map(encodeURIComponent).join("/");
  return new URL("../" + path, import.meta.url).href;
}

/** The page's version, which only its head has, e.g. "v0.9.0". */
export const version = () =>
  document.querySelector('meta[name="version"]')?.getAttribute("content") ?? "";

/**
 * A file that didn't come.
 *
 * - "gone": it isn't there any more. The page published since is another
 *   version, in a folder of its own.
 * - "unusable": this browser can't run it.
 * - "lost": there is no connection, or anything else.
 */
export class LoadError extends Error {
  /**
   * @param {string} name the file's
   * @param {"gone" | "unusable" | "lost"} why
   * @param {unknown} [cause]
   */
  constructor(name, why, cause) {
    super(`${name}: ${why}${cause ? `, ${cause}` : ""}`, { cause });
    this.name = "LoadError";
    this.why = why;
  }
}

/**
 * The browser's answer for a file of the page. It throws a LoadError.
 *
 * @param {string} name
 */
export async function loaded(name) {
  const response = await fetch(addressOf(name)).catch((error) => {
    throw new LoadError(name, "lost", error);
  });
  if (!response.ok) {
    throw new LoadError(
      name,
      response.status === 404 ? "gone" : "lost",
      response.status,
    );
  }
  return response;
}

/**
 * The content of a file of the page.
 *
 * @param {string} name
 */
export const load = async (name) => bytesOf(await loaded(name));

/**
 * As load, of a file of gzip: ungzipped where the browser can, by itself
 * and beside the page, else as it is, which the Go part takes too, but
 * slower and while the page stands still.
 *
 * @param {string} name
 */
export async function loadUngzipped(name) {
  const response = await loaded(name);
  return bytesOf(
    response.body && "DecompressionStream" in globalThis
      ? new Response(response.body.pipeThrough(new DecompressionStream("gzip")))
      : response,
  );
}

/**
 * For the catch of what waits for the Go part: that it didn't come or didn't
 * start app.js says, wherever the page is. Anything else is a mistake of ours,
 * which watchErrors is to hear of while the page goes on without.
 *
 * @param {unknown} error
 */
export function tellMistake(error) {
  if (!(error instanceof LoadError)) {
    reportError(error);
  }
}

/** @param {Response} response */
const bytesOf = async (response) =>
  new Uint8Array(await response.arrayBuffer());

/** @type {Way} */
export const RELOAD = {
  label: "Reload the page",
  act: () => location.reload(),
};

/**
 * What to say of a file that didn't come.
 *
 * @param {string} line what is missing without it
 * @param {unknown} error
 * @param {Way} [again] what may bring it, but for a file that is gone
 * @returns {Notice}
 */
export function notLoaded(line, error, again = RELOAD) {
  switch (error instanceof LoadError ? error.why : "lost") {
    case "gone":
      return {
        lines: ["There is a new version of this page."],
        more: "What you have open stays open.",
        ways: [RELOAD],
      };
    case "unusable":
      // To load it once more doesn't help.
      return {
        lines: [line],
        more: "It needs a newer one: on an iPhone or iPad, that of iOS or iPadOS 16 at least.",
        ways: [],
      };
    default:
      return {
        lines: [line],
        more: navigator.onLine ? "" : "No connection.",
        ways: [again],
      };
  }
}
