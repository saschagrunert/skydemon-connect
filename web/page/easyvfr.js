/**
 * The NOTAMs of NOTAMbriefing.com, which EasyVFR runs, and which areas it has as
 * active: the pilot's sign-in there, and what is asked for with it. Its
 * developer terms want each pilot to have an account, a free one does, and what
 * comes to be shown to that pilot alone: so nothing of it is kept, nor in a
 * link.
 *
 * The page is an app without a secret, as anybody can read it. In place of one
 * it makes up a code for each sign-in, whose hash goes along with the pilot and
 * the code itself with what they come back with: that is OAuth's "PKCE".
 */

/** @import { Answer, FetchCode, Post } from "./fetch.js" */
/** @import { Briefing } from "./notamwords.js" */
/** @import { SignIn } from "./store.js" */

import { FetchFailure, answerOf } from "./fetch.js";
import { keepInTab, keepSignIn, keptInTab, keptSignIn } from "./store.js";

const AUTH = "https://auth.easyvfr.app/oauth/";
const API = "https://dynam.easyvfr.stream/api/public/v1/";

/** The page's name there, which is no secret. */
const CLIENT = "oauth_client_d6eef1febc8b4298b74d69a5ec7fced4";

/**
 * What the pilot is asked to allow: to read NOTAMs, those of other days than
 * today, which only a paid licence has, and not to sign in again each hour.
 */
const SCOPES = "static dynam offline_access";

/** How long before its end an access isn't asked with any more, ms. */
const MARGIN = 60_000;
/** How long a sign-in may take, ms: one left that long ago is another one. */
const AWAY = 60 * 60_000;
const SECOND = 1000;

/** Under which the tab has the sign-in under way, see store.js. */
const LEFT = "signing-in";

/** What the browser didn't keep: it holds until the page is closed. */
let unkept = /** @type {SignIn | null} */ (null);
/** The renewal under way, as one alone may be. */
let renewing = /** @type {Promise<string> | null} */ (null);
/** Until when EasyVFR wants to be asked for nothing, in ms. */
let waits = 0;

/**
 * Why there are no NOTAMs:
 *
 * - "signed-out": the pilot has to sign in, once more or at all.
 * - "denied": they didn't allow it, or EasyVFR let nobody in.
 * - "large": the route goes too far for it, over 20° of latitude or longitude.
 * - "licence": theirs has none of the time asked for.
 * - "limit": they asked too often, and can again at the time in until.
 * - "busy": it can't say just now.
 * - "answer": it said something else.
 *
 * @typedef {FetchCode | "signed-out" | "denied" | "large" | "licence" | "limit" |
 *   "busy" | "answer"} NotamCode
 */

export class NotamFailure extends Error {
  /**
   * @param {NotamCode} code
   * @param {string} [detail] what else is known of it
   * @param {number} [until] in ms, 0 for not known
   */
  constructor(code, detail = "", until = 0) {
    super(code + (detail && ": " + detail));
    this.name = "NotamFailure";
    this.code = code;
    this.detail = detail;
    this.until = until;
  }
}

/** @returns {SignIn | null} */
const signedIn = () => keptSignIn() ?? unkept;

/** Whether the pilot is signed in, as far as the page knows. */
export const isSignedIn = () => signedIn() !== null;

/** @param {SignIn | null} signIn */
function keep(signIn) {
  unkept = keepSignIn(signIn) ? null : signIn;
}

// ---- The sign-in

/** Where EasyVFR sends the pilot back to: the page, without what is behind. */
const home = () =>
  location.origin + location.pathname.replace(/index\.html$/, "");

/** @param {Uint8Array} bytes */
const urlSafe = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const random = () => urlSafe(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Leaves for EasyVFR's page, which sends the pilot back to this one: what is
 * open is opened again then, as after a reload.
 *
 * @param {string} flight Flight.id of the one to get NOTAMs for after it
 */
export async function signIn(flight) {
  const [state, verifier] = [random(), random()];
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const left = { state, verifier, flight, at: Date.now(), step: history.state };
  if (!keepInTab(LEFT, left)) {
    throw new NotamFailure("denied", "this browser keeps nothing in the tab");
  }
  const asked = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: home(),
    scope: SCOPES,
    state,
    code_challenge: urlSafe(new Uint8Array(hash)),
    code_challenge_method: "S256",
  });
  location.assign(`${AUTH}authorize?${asked}`);
}

/**
 * What a pilot came back with: code is "" where they weren't let in.
 *
 * @typedef {{ code: string, verifier: string, flight: string, why: string }} Returned
 */

/**
 * Takes what EasyVFR sent the pilot back with out of the page's address, and
 * puts that back to the flight it was left at: null for none, or for one the
 * page didn't ask for in this tab, e.g. of a link somebody made.
 *
 * @returns {Returned | null}
 */
export function takeReturn() {
  const said = new URLSearchParams(location.search);
  const state = said.get("state");
  if (!state || !(said.has("code") || said.has("error"))) {
    return null;
  }
  const left = keptInTab(LEFT);
  const isOurs = left?.state === state && Date.now() - left.at < AWAY;
  try {
    const address = location.pathname + (isOurs ? "#plan" : "");
    history.replaceState(isOurs ? left.step : null, "", address);
  } catch {
    // Refused: then the address has it until the next page.
  }
  if (!isOurs) {
    return null;
  }
  keepInTab(LEFT, null);
  return {
    code: said.get("code") ?? "",
    verifier: String(left.verifier),
    flight: String(left.flight),
    why: (said.get("error") ?? "").slice(0, 80),
  };
}

/** What became of the pilot's return, for the flight it was for. */
const back = {
  flight: "",
  isComing: false,
  failure: /** @type {NotamFailure | null} */ (null),
};

/**
 * Turns what the pilot came back with into a sign-in.
 *
 * @param {Returned} returned
 * @param {() => void} changed called once that is done, or failed
 */
export async function comeSignedIn({ code, verifier, flight, why }, changed) {
  Object.assign(back, { flight, isComing: true });
  try {
    if (!code) {
      throw new NotamFailure("denied", why);
    }
    await grant({
      grant_type: "authorization_code",
      redirect_uri: home(),
      code,
      code_verifier: verifier,
    });
  } catch (error) {
    back.failure = failureOf(error);
  }
  back.isComing = false;
  changed();
}

/** Whether the pilot is being signed in, for a flight. */
export const isComingBack = (/** @type {string} */ flight) =>
  back.isComing && back.flight === flight;

/**
 * Whether the pilot came back signed in for a flight, or why not: it says so
 * but once, null for neither.
 *
 * @param {string} flight
 * @returns {true | NotamFailure | null}
 */
export function cameBack(flight) {
  if (back.isComing || !flight || back.flight !== flight) {
    return null;
  }
  const { failure } = back;
  Object.assign(back, { flight: "", failure: null });
  return failure ?? true;
}

/** Signs the pilot out, here and, where it answers, at EasyVFR. */
export function signOut() {
  const had = signedIn();
  keep(null);
  if (had) {
    const post = form({ client_id: CLIENT, token: had.renew });
    answerOf(AUTH + "revoke", new AbortController(), {
      redirect: "error",
      post,
      isLast: true,
    }).catch(() => {});
  }
}

/**
 * @param {Record<string, string>} values
 * @returns {Post}
 */
const form = (values) => ({
  body: new URLSearchParams(values).toString(),
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
});

/**
 * Gets an access for what is given, and keeps it with what renews it. Not to be
 * stopped: what was given is worth nothing after it, see keepSignIn.
 *
 * @param {Record<string, string>} given
 * @returns {Promise<string>}
 */
async function grant(given) {
  const answer = await answerOf(AUTH + "token", new AbortController(), {
    redirect: "error",
    post: form({ client_id: CLIENT, ...given }),
  });
  const said = jsonOf(answer);
  // Signed out meanwhile, here or in another tab: then it stays so.
  if (given.refresh_token && !signedIn()) {
    throw new NotamFailure("signed-out");
  }
  if (answer.status === 200) {
    const { access_token: access, refresh_token: renew, expires_in: s } = said;
    if (typeof access !== "string" || typeof renew !== "string") {
      throw new NotamFailure("answer");
    }
    keep({ access, renew, until: Date.now() + (Number(s) || 0) * SECOND });
    return access;
  }
  // Another tab may have been faster, where alone couldn't keep them apart.
  const now = signedIn();
  if (given.refresh_token && now && now.renew !== given.refresh_token) {
    return now.access;
  }
  // Without a word of its own it isn't of EasyVFR, but of what is before it.
  const isOver = typeof said.error === "string";
  if (answer.status === 429 || answer.status >= 500 || !isOver) {
    throw new NotamFailure("busy", String(answer.status));
  }
  keep(null);
  throw new NotamFailure("signed-out", said.error.slice(0, 80));
}

/**
 * The access to ask with, a new one where that kept is about to end, or is
 * refused, which another tab may have renewed meanwhile.
 *
 * @param {string} [refused]
 */
async function access(refused = "") {
  const kept = signedIn();
  if (!kept) {
    throw new NotamFailure("signed-out");
  }
  if (isGood(kept, refused)) {
    return kept.access;
  }
  renewing ??= alone(() => renewed(refused)).finally(() => {
    renewing = null;
  });
  return renewing;
}

/** @type {(kept: SignIn, refused: string) => boolean} */
const isGood = ({ access, until }, refused) =>
  access !== refused && until - MARGIN > Date.now();

/**
 * A new access, or that of another tab which renewed it while this one waited:
 * what renews it is worth nothing the second time.
 *
 * @param {string} refused
 */
async function renewed(refused) {
  const kept = signedIn();
  if (!kept) {
    throw new NotamFailure("signed-out");
  }
  return isGood(kept, refused)
    ? kept.access
    : grant({ grant_type: "refresh_token", refresh_token: kept.renew });
}

/** The name of the lock that only one tab of the browser has at a time. */
const LOCK = "skydemonconnect.planner.easyvfr";
/** How long a tab waits for another one's renewal, ms: as long as that may take. */
const TURN = 20_000;

/**
 * Does something while no other tab does, but not for as long as one that the
 * device put to sleep meanwhile would have it wait.
 *
 * @param {() => Promise<string>} act
 * @returns {Promise<string>}
 */
async function alone(act) {
  const { locks } = navigator;
  // None on a page without https, as of a PC beside this one.
  if (!locks) {
    return act();
  }
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), TURN);
  let isMine = false;
  try {
    return await locks.request(LOCK, { signal: late.signal }, () => {
      isMine = true;
      clearTimeout(timer);
      return act();
    });
  } catch (error) {
    if (isMine) {
      throw error;
    }
    return act();
  } finally {
    clearTimeout(timer);
  }
}

// ---- The briefings, and the areas

/**
 * Where and when to ask for NOTAMs, as EasyVFR takes it.
 *
 * @typedef {object} Area
 * @property {Record<string, unknown>} area
 * @property {{ from: string, to: string }} [time] what is left of today without
 */

/**
 * The briefing of an area: its NOTAMs, without the lists of their numbers, and
 * where each is, but for an answer that gets too long with that. It throws a
 * NotamFailure, or what stop was aborted with.
 *
 * @param {Area} area
 * @param {AbortController} stop
 * @returns {Promise<Briefing>}
 */
export async function briefingOf(area, stop) {
  /** @param {boolean} includeGeometry */
  const ask = (includeGeometry) =>
    answerTo(
      "briefings",
      { ...area, filters: { kinds: ["notam"] }, includeGeometry },
      stop,
    );
  try {
    return await ask(true);
  } catch (error) {
    if (isTooMuch(error)) {
      return ask(false);
    }
    throw error;
  }
}

/** How many areas come with one answer, and where these get too much for it. */
const PAGES = [100, 25];
/** How many answers are asked for at most. */
const MOST_PAGES = 8;

/**
 * The airspaces of some types in an area, with where each is and, with EasyVFR
 * Live, when it is active. It throws as briefingOf does.
 *
 * @param {Area} area
 * @param {{ types: string[], maxFt: number }} which
 * @param {AbortController} stop
 * @returns {Promise<{ records: any[], isWhole: boolean }>} isWhole is whether
 *   these are all there are
 */
export async function airspacesOf(area, { types, maxFt }, stop) {
  const asked = {
    ...area,
    altitude: { maxFt },
    filters: { kinds: ["airspace"], airspace: { types } },
    includeGeometry: true,
  };
  /** @param {number} limit */
  const all = async (limit) => {
    /** @type {any[]} */
    const records = [];
    let cursor;
    for (let i = 0; i < MOST_PAGES; i++) {
      /** @type {any} */
      const { data, page } = await answerTo(
        "features/query",
        { ...asked, limit, ...(cursor && { cursor }) },
        stop,
      );
      if (!Array.isArray(data)) {
        throw new NotamFailure("answer");
      }
      records.push(...data);
      cursor = page?.nextCursor;
      if (!cursor) {
        return { records, isWhole: true };
      }
    }
    return { records, isWhole: false };
  };
  try {
    return await all(PAGES[0]);
  } catch (error) {
    if (isTooMuch(error)) {
      return all(PAGES[1]);
    }
    throw error;
  }
}

/** @param {unknown} error */
const isTooMuch = (error) =>
  error instanceof NotamFailure && error.code === "large";

/**
 * What EasyVFR answers a question with, once more with another access where that
 * is refused.
 *
 * @param {string} what
 * @param {Record<string, unknown>} body
 * @param {AbortController} stop
 * @returns {Promise<any>}
 */
async function answerTo(what, body, stop) {
  if (waits > Date.now()) {
    throw new NotamFailure("limit", "", waits);
  }
  let token = await access();
  for (let isAgain = false; ; isAgain = true) {
    stop.signal.throwIfAborted();
    const answer = await answerOf(API + what, stop, {
      redirect: "error",
      post: {
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      },
    });
    const said = jsonOf(answer);
    if (answer.status === 200) {
      return said;
    }
    if (said.code !== "invalid_token" || isAgain) {
      throw refusalOf(answer.status, said);
    }
    token = await access(token);
  }
}

/** What EasyVFR's codes are here. */
const CODES = /** @type {Record<string, NotamCode>} */ ({
  invalid_token: "signed-out",
  reauthentication_required: "signed-out",
  insufficient_scope: "signed-out",
  area_too_large: "large",
  licence_required: "licence",
  rate_limited: "limit",
  rights_temporarily_unavailable: "busy",
  data_unavailable: "busy",
  internal_error: "busy",
});

/**
 * @param {number} status
 * @param {{ code?: unknown, retryAfter?: unknown }} said
 */
function refusalOf(status, { code, retryAfter }) {
  const ours = typeof code === "string" ? CODES[code] : undefined;
  if (ours === "limit") {
    // A minute where it doesn't say, and up to 30 days where it does.
    waits = Date.now() + (Number(retryAfter) || 60) * SECOND;
    return new NotamFailure(ours, "", waits);
  }
  if (ours === "signed-out") {
    keep(null);
  }
  return new NotamFailure(
    ours ?? (status >= 500 || status === 429 ? "busy" : "answer"),
    ours ? "" : `${status} ${typeof code === "string" ? code : ""}`.trim(),
  );
}

/**
 * Any error of these as a NotamFailure: another one is a mistake of ours.
 *
 * @param {unknown} error
 */
export function failureOf(error) {
  if (error instanceof NotamFailure) {
    return error;
  }
  if (error instanceof FetchFailure) {
    return new NotamFailure(error.code);
  }
  throw error;
}

/**
 * What an answer says, as JSON, and nothing for one that is none.
 *
 * @param {Answer} answer
 * @returns {any}
 */
function jsonOf({ bytes }) {
  try {
    const said = JSON.parse(new TextDecoder().decode(bytes));
    return typeof said === "object" && said !== null ? said : {};
  } catch {
    return {};
  }
}
