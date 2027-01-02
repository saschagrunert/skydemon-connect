/**
 * Files in the page's address, #open= and a zip of them in Base64: an iPhone
 * or iPad has no other way for its share sheet to open them in a page. A
 * Shortcut makes it, see docs/web.md, and so does the page itself of a flight
 * to send, see send.js. Of that it also makes one of the route alone, #route=
 * and it as text, short enough for a QR code. What stands behind the # isn't
 * sent to the server.
 */

/** @import { Notice, Source } from "./types.d.ts" */

import { MOST } from "./fetch.js";
import { toBase64 } from "./store.js";
import { number } from "./text.js";

const OPEN = "#open=";
const ROUTE = "#route=";

/** The most letters of a route that are taken, as a name may be long. */
const LETTERS = 4000;

/** The Shortcut's steps, for a pilot whose own lacks one. */
const STEPS =
  "https://github.com/saschagrunert/skydemon-connect/blob/main/docs/web.md#from-the-share-sheet";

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

/** What is wrong where the browser is too old, not the link. */
const TOO_OLD = "packed as this browser can't unpack it";

/** @param {string} hash that of an address */
export const hasFiles = (hash) => hash.startsWith(OPEN);

/**
 * The address of this page with the files of a zip. Its Base64 is as an
 * address has it, for what sends it on not to end it at a + or a =.
 *
 * @param {Uint8Array} zip
 */
export const linkOf = (zip) =>
  location.origin +
  location.pathname +
  OPEN +
  toBase64(zip).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

/** @param {string} hash that of an address */
export const hasRoute = (hash) => hash.startsWith(ROUTE);

/**
 * The address of this page with a route as text, see ShortRoute, which stays to
 * be read in it: a space is a _, as no route has one.
 *
 * @param {string} text
 */
export const routeLinkOf = (text) =>
  location.origin +
  location.pathname +
  ROUTE +
  encodeURIComponent(text.replaceAll(" ", "_")).replaceAll("%2F", "/");

/**
 * The route of an address, as it is typed.
 *
 * @param {string} hash
 */
export function routeOf(hash) {
  const written = hash.slice(ROUTE.length);
  let text = written;
  try {
    text = decodeURIComponent(written);
  } catch {
    // Not whole, or typed by hand: what can be read of it is seen.
  }
  return text
    .slice(0, LETTERS)
    .replace(/[_+\s]+/g, " ")
    .trim();
}

/**
 * From where to where a route as text may be, as nothing has read it yet.
 *
 * @param {string} text
 */
export function endsOf(text) {
  const words = text.split(" ").map((word) => word.replace(/\/.*/, ""));
  const last = words.pop() ?? "";
  return words.length > 0 ? `${words[0]} to ${last}` : last;
}

/**
 * The files of an address. It throws where that isn't whole.
 *
 * @param {string} hash
 * @returns {Source[]}
 */
export function filesOf(hash) {
  const all = unzipped(decoded(hash.slice(OPEN.length)));
  const useful = all.filter(({ name }) => USEFUL.test(name));
  // Else the page says of them that they are no SkyDemon files.
  // And of one that is too much for the rest, that it is too large: together
  // they are no more than one file may be, as a small link can hold more than
  // a tablet has room or time for.
  let sum = 0;
  return (useful.length > 0 ? useful : all).slice(0, FILES).map((one) => {
    sum += one.size;
    return sum > MOST ? { ...one, size: MOST + 1 } : one;
  });
}

/**
 * Which of the flights in the files of an address is the one to show, from 1,
 * as the comment of a trip's zip says it: 0 where that says nothing.
 *
 * @param {string} hash one that filesOf reads
 */
export function shownIn(hash) {
  const zip = decoded(hash.slice(OPEN.length));
  const comment = zip.subarray(endOf(zip) + END.size);
  const written = new TextDecoder().decode(comment.subarray(0, 4));
  return /^\d{1,3}$/.test(written) ? Number(written) : 0;
}

/**
 * The bytes of Base64, also as an address has it.
 *
 * @param {string} written
 */
function decoded(written) {
  let bytes;
  try {
    // Without the = at its end, which atob takes in full or not at all: what
    // hands an address on may drop one of two. Nor with line ends, which
    // Shortcuts adds if not told otherwise.
    const letters = decodeURIComponent(written)
      .replaceAll("-", "+")
      .replaceAll("_", "/")
      .replace(/[=\s]+/g, "");
    bytes = atob(letters);
  } catch {
    // Each browser has a sentence of its own for it.
    throw new Error("no Base64");
  }
  return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0));
}

/**
 * Whether a zip has a record of a kind there.
 *
 * @param {Uint8Array<ArrayBuffer>} zip
 * @param {number} at
 * @param {{ mark: number, size: number }} kind
 */
const isAt = (zip, at, { mark, size }) =>
  at >= 0 &&
  at + size <= zip.length &&
  new DataView(zip.buffer).getUint32(at, true) === mark;

/**
 * Where the end of a zip's list of files is, which its comment stands behind.
 *
 * @param {Uint8Array<ArrayBuffer>} zip
 */
function endOf(zip) {
  let end = zip.length - END.size;
  const first = Math.max(0, end - END.comment);
  while (end >= first && !isAt(zip, end, END)) {
    end--;
  }
  if (!isAt(zip, end, END)) {
    throw new Error("no zip");
  }
  return end;
}

/**
 * The files of a zip, each unpacked as it is read.
 *
 * @param {Uint8Array<ArrayBuffer>} zip
 * @returns {Source[]}
 */
function unzipped(zip) {
  const view = new DataView(zip.buffer);
  const end = endOf(zip);
  /** @type {Source[]} */
  const files = [];
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (!isAt(zip, at, ENTRY)) {
      throw new Error("no whole zip");
    }
    const method = view.getUint16(at + 10, true);
    if (method === DEFLATED && !canInflate()) {
      throw new Error(TOO_OLD);
    }
    if (method !== STORED && method !== DEFLATED) {
      throw new Error("packed as no browser unpacks it");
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
      size: Math.max(size, packed),
      // SkyDemon makes them as they are shared.
      saved: Date.now(),
      read: async () => {
        if (!isAt(zip, head, HEAD)) {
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
 * What to say of an address whose files can't be read, with what is known of
 * it: where a Shortcut goes wrong the pilot sees nothing else.
 *
 * @param {string} hash
 * @param {unknown} [error] none where it has no files
 * @returns {Notice}
 */
export function notWhole(hash, error) {
  const letters = hash.slice(OPEN.length);
  const instead = "Save them from SkyDemon's Share, and open them here.";
  if (error instanceof Error && error.message === TOO_OLD) {
    return {
      lines: ["This browser can't open the files in a link."],
      more: `That takes iOS or iPadOS 16.4 or newer. ${instead}`,
      ways: [],
    };
  }
  const isEmpty = letters === "" || !error;
  // iOS cut an address at a / of its Base64, where a Shortcut had it in its
  // Open URLs. The page's own links have none, nor have those of a Shortcut
  // with all steps.
  const isBare = !isEmpty && /[+/]/.test(letters);
  return {
    lines: [
      isEmpty
        ? "No files came with this link."
        : "The files in this link can't be read.",
    ],
    more:
      (isEmpty
        ? ""
        : `It was cut short or changed on its way (${number(letters.length)} characters). `) +
      (isBare
        ? "Your shortcut needs its steps Replace Text and URL."
        : instead),
    ways: isBare ? [{ label: "Show the steps", href: STEPS }] : [],
  };
}
