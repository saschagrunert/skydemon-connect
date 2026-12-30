/**
 * Files in the page's address, #open= and a zip of them in Base64: an iPhone
 * or iPad has no other way for its share sheet to open them in a page. A
 * Shortcut makes it, see docs/web.md. What stands behind the # isn't sent
 * to the server.
 */

/** @import { Notice, Source } from "./types.d.ts" */

const OPEN = "#open=";

/** Those of a zip the page has a use for. */
const USEFUL = /\.(flightplan|aircraft|gpx)$/i;

/** The most files taken: a link is no way to open a folder. */
const FILES = 20;

/** Of a zip's list of files: its end, an entry, and a file's own head. */
const END = { mark: 0x06054b50, size: 22, comment: 0xffff };
const ENTRY = { mark: 0x02014b50, size: 46 };
const HEAD = { mark: 0x04034b50, size: 30 };

/** How a zip has a file: as it is, or by deflate. */
const STORED = 0;
const DEFLATED = 8;

/** @param {string} hash that of an address */
export const hasFiles = (hash) => hash.startsWith(OPEN);

/**
 * The files of an address. It throws where that isn't whole.
 *
 * @param {string} hash
 * @returns {Source[]}
 */
export function filesOf(hash) {
  const letters = decodeURIComponent(hash.slice(OPEN.length))
    .replaceAll("-", "+")
    .replaceAll("_", "/");
  // It leaves out line ends, which Shortcuts adds if not told otherwise.
  const bytes = Uint8Array.from(atob(letters), (letter) =>
    letter.charCodeAt(0),
  );
  const all = unzipped(bytes);
  const useful = all.filter(({ name }) => USEFUL.test(name));
  // Else the page says of them that they are no SkyDemon files.
  return (useful.length > 0 ? useful : all).slice(0, FILES);
}

/**
 * The files of a zip, each unpacked as it is read.
 *
 * @param {Uint8Array<ArrayBuffer>} zip
 * @returns {Source[]}
 */
function unzipped(zip) {
  const view = new DataView(zip.buffer);
  const isAt = (
    /** @type {number} */ at,
    /** @type {{ mark: number, size: number }} */ { mark, size },
  ) => at >= 0 && at + size <= zip.length && view.getUint32(at, true) === mark;

  let end = zip.length - END.size;
  const first = Math.max(0, end - END.comment);
  while (end >= first && !isAt(end, END)) {
    end--;
  }
  if (!isAt(end, END)) {
    throw new Error("no zip");
  }
  /** @type {Source[]} */
  const files = [];
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (!isAt(at, ENTRY)) {
      throw new Error("no whole zip");
    }
    const method = view.getUint16(at + 10, true);
    if (method !== STORED && !(method === DEFLATED && canInflate())) {
      throw new Error("packed as this browser can't unpack it");
    }
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameEnd = at + ENTRY.size + view.getUint16(at + 28, true);
    const head = view.getUint32(at + 42, true);
    const path = new TextDecoder().decode(
      zip.subarray(at + ENTRY.size, nameEnd),
    );
    at =
      nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const name = path.slice(path.lastIndexOf("/") + 1);
    // Not a folder, nor what a Mac adds to a file, ._ and its name.
    if (name === "" || name.startsWith(".")) {
      continue;
    }
    files.push({
      name,
      size,
      // SkyDemon makes them as they are shared.
      saved: Date.now(),
      read: async () => {
        if (!isAt(head, HEAD)) {
          throw new Error("no whole zip");
        }
        const from =
          head +
          HEAD.size +
          view.getUint16(head + 26, true) +
          view.getUint16(head + 28, true);
        const bytes = zip.subarray(from, from + packed);
        return method === STORED ? bytes : inflated(bytes, size);
      },
    });
  }
  return files;
}

/** Not before iOS and iPadOS 16.4. */
const canInflate = () => "DecompressionStream" in globalThis;

/**
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {number} size as the zip has it: more isn't unpacked, as a small
 *   one can hold more than a tablet has room for
 */
async function inflated(bytes, size) {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const whole = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (at + value.length > size) {
      await reader.cancel();
      throw new Error("larger than it says");
    }
    whole.set(value, at);
    at += value.length;
  }
  if (at !== size) {
    throw new Error("smaller than it says");
  }
  return whole;
}

/**
 * What to say of an address whose files can't be read.
 *
 * @returns {Notice}
 */
export const notWhole = () => ({
  lines: ["The files in this link can't be read."],
  more: "Share the route from SkyDemon again. If that doesn't help, save the files there and open them here.",
  ways: [],
});
