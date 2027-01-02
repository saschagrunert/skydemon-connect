/**
 * The page's requests to others: SimBrief, each for a tap, Open-Meteo, for a
 * tap or as always.js has it, and with that metars.eu, see reports.js, for
 * NOTAMs EasyVFR, each for a tap, see easyvfr.js, and for the GAFOR, as the
 * large map has it, GitHub, see gafor.js.
 */

/** Both may take a while to put an answer together, but not longer, ms. */
const PATIENCE = 20_000;

/**
 * The most bytes the Go part reads of any file, a SimBrief plan. A larger one,
 * e.g. a video, isn't even read, as a tablet may give up the page for it. Of
 * an answer a byte more is given, by which the Go part says that it is.
 */
export const MOST = 8 * 2 ** 20;

/** The request was given up by the pilot. */
export const STOPPED = Symbol("stopped");

/**
 * Why there is no answer:
 *
 * - "offline": the device has no connection.
 * - "late": none within PATIENCE.
 * - "unreachable": none the page can read: the server is down, or something
 *   between keeps the page from it, which a browser doesn't tell apart.
 *
 * @typedef {"offline" | "late" | "unreachable"} FetchCode
 */

/** No answer: code says why. */
export class FetchFailure extends Error {
  /** @param {FetchCode} code */
  constructor(code) {
    super(code);
    this.name = "FetchFailure";
    this.code = code;
  }
}

/**
 * An answer, whatever its status: its body says why it is none.
 *
 * @typedef {{ status: number, bytes: Uint8Array }} Answer
 */

/**
 * What a request sends, and its headers beside Accept.
 *
 * @typedef {{ body: string, headers: Record<string, string> }} Post
 */

/**
 * The answer of an address. It throws a FetchFailure for none, and STOPPED
 * where stop was aborted with that.
 *
 * @param {string} url
 * @param {AbortController} stop
 * @param {{ patience?: number, redirect?: RequestRedirect, post?: Post, isLast?: boolean }} [how]
 *   patience in ms, what to do where the answer is at another address, what is
 *   sent there, if anything, and whether it is, even as the page is left
 * @returns {Promise<Answer>}
 */
export async function answerOf(url, stop, how = {}) {
  const { patience = PATIENCE, redirect = "follow", post, isLast } = how;
  if (offline()) {
    throw new FetchFailure("offline");
  }
  // Until the last byte, so not a limit for the answer's start alone.
  const late = setTimeout(() => stop.abort(new FetchFailure("late")), patience);
  try {
    const response = await fetch(url, {
      signal: stop.signal,
      // Nothing more: any other header makes the browser ask first whether
      // it may send it.
      headers: { Accept: "application/json", ...post?.headers },
      ...(post && { method: "POST", body: post.body }),
      keepalive: isLast === true,
      cache: "no-store",
      credentials: "omit",
      redirect,
    });
    return { status: response.status, bytes: await bodyOf(response) };
  } catch {
    if (stop.signal.aborted) {
      throw stop.signal.reason;
    }
    throw new FetchFailure(offline() ? "offline" : "unreachable");
  } finally {
    clearTimeout(late);
  }
}

/**
 * The body of an answer, up to a byte more than MOST: read as it comes, where
 * the browser gives it so, and no further than that.
 *
 * @param {Response} response
 */
async function bodyOf(response) {
  const reader = response.body?.getReader();
  if (!reader) {
    const whole = new Uint8Array(await response.arrayBuffer());
    return whole.subarray(0, MOST + 1);
  }
  /** @type {Uint8Array[]} */
  const parts = [];
  let size = 0;
  while (size <= MOST) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    parts.push(value.subarray(0, MOST + 1 - size));
    size += parts[parts.length - 1].length;
  }
  if (size > MOST) {
    // Whatever becomes of that: the answer is as long as it is by now.
    void reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** Whether the device knows that it has no connection. */
const offline = () => !navigator.onLine;
