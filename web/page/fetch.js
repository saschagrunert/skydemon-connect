/**
 * The page's requests to others: SimBrief, each for a tap, Open-Meteo, for a
 * tap or as always.js has it, and with that metars.eu, see reports.js.
 */

/** Both may take a while to put an answer together, but not longer, ms. */
const PATIENCE = 20_000;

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
 * The answer of an address. It throws a FetchFailure for none, and STOPPED
 * where stop was aborted with that.
 *
 * @param {string} url
 * @param {AbortController} stop
 * @param {{ patience?: number, redirect?: RequestRedirect }} [how] patience
 *   in ms, and what to do where the answer is at another address
 * @returns {Promise<Answer>}
 */
export async function answerOf(url, stop, how = {}) {
  const { patience = PATIENCE, redirect = "follow" } = how;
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
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      redirect,
    });
    const body = await response.arrayBuffer();
    return { status: response.status, bytes: new Uint8Array(body) };
  } catch {
    if (stop.signal.aborted) {
      throw stop.signal.reason;
    }
    throw new FetchFailure(offline() ? "offline" : "unreachable");
  } finally {
    clearTimeout(late);
  }
}

/** Whether the device knows that it has no connection. */
const offline = () => !navigator.onLine;
