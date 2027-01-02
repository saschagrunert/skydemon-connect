  // ---- shared: requests ----
  /** An error's message, without the "Error: " of its text. */
  function errorText(e) {
    return (e && e.message) || String(e);
  }

  /** An error whose message is for pilots: see pilotText. */
  function pilotError(text) {
    const e = new Error(text);
    e.forPilot = true;
    return e;
  }

  /**
   * What pilots are told of an error: its message if made for them, see
   * pilotError, else late for one without an answer in time, else other.
   * The details of those go to the console, and the last's to
   * SkyDemonConnect's log, see logError, but not of a request without an
   * answer, e.g. while SkyDemonConnect doesn't run: no fault of the
   * script's.
   */
  function pilotText(e, other, late) {
    if (e && e.forPilot) {
      return e.message;
    }
    if (e && (e.timedOut || e.unanswered)) {
      console.error("[SkyDemonConnect] " + errorText(e));
      return e.timedOut ? late : other;
    }
    logError("", e);
    return other;
  }

  /**
   * Logs e, an error of the script's own, after what, and tells it
   * SkyDemonConnect's log too, see errorNote, which the instrument's
   * console, MSFS's developer mode's, has else only.
   * @param {string} what
   * @param {any} e
   */
  function logError(what, e) {
    const text = (what && what + ": ") + errorText(e);
    console.error("[SkyDemonConnect] " + text);
    errorNote(text);
  }

  /**
   * start(), a step of the start of the script, see reportStart: a fault,
   * e.g. as an update of MSFS changed what it uses, is told
   * SkyDemonConnect's log, and is the sim's to catch as before.
   * @template T
   * @param {string} script
   * @param {() => T} start
   */
  function starting(script, start) {
    try {
      return start();
    } catch (e) {
      reportStart(script, errorText(e));
      throw e;
    }
  }

  /**
   * Tells SkyDemonConnect's log that the script, "efb" or "route-plugin",
   * didn't start, and why, see routeserver.ScriptErrorPath: every minute
   * for an hour until it answers, as MSFS may start first. It never
   * throws, so that a script that can't start ends as it would without.
   * The scripts' heads call it before any constant of the script is set,
   * so it uses none.
   * @param {string} script
   * @param {string} why
   */
  function reportStart(script, why) {
    let left = 60;
    const tell = () => {
      try {
        const url =
          "http://127.0.0.1:49080/script-error?script=" +
          script +
          "&error=" +
          queryValue(String(why).slice(0, 200));
        fetch(url, { cache: "no-store" })
          .catch(() => {
            left--;
            if (left > 0) {
              setTimeout(tell, 60000);
            }
          })
          .catch(() => {});
      } catch (e) {
        console.log("[SkyDemonConnect] not told: " + errorText(e));
      }
    };
    tell();
  }

  /**
   * promise, rejected after ms if not settled by then, calling late first
   * if given.
   */
  function within(promise, ms, late) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        if (late) {
          late();
        }
        const e = new Error("no answer in " + ms / 1000 + " s");
        e.timedOut = true;
        reject(e);
      }, ms);
    });
    return Promise.race([promise, timeout]).then(
      (v) => {
        clearTimeout(timer);
        return v;
      },
      (e) => {
        clearTimeout(timer);
        throw e;
      },
    );
  }

  /**
   * fetch with options, not cached, as { ok, status, headers, text, upTo,
   * discard }: the answer fails after ms, FETCH_MS unless given, and so does
   * reading its body with text, or upTo, see bodyUpTo, after as long
   * again. Either aborts the request then where the sim's browser engine
   * can, so that one that hangs doesn't stop the polls or keep its
   * connection open. discard lets go of a body that isn't read, for the
   * same reason. What either fails with is marked unanswered, see
   * pilotText.
   */
  function fetchWithin(url, options, ms = FETCH_MS) {
    const abort =
      typeof AbortController === "function" ? new AbortController() : null;
    const init = Object.assign({ cache: "no-store" }, options);
    if (abort) {
      init.signal = abort.signal;
    }
    const stop = () => abort && abort.abort();
    const answered = (asked) =>
      within(asked, ms, stop).catch((e) => {
        const out = e && typeof e === "object" ? e : new Error(String(e));
        out.unanswered = true;
        throw out;
      });
    return answered(fetch(url, init)).then((resp) => ({
      ok: resp.ok,
      status: resp.status,
      headers: resp.headers,
      text: () => answered(resp.text()),
      upTo: (max) => answered(bodyUpTo(resp, max)),
      discard: () => {
        if (resp.body && typeof resp.body.cancel === "function") {
          Promise.resolve(resp.body.cancel()).catch(() => {});
        } else {
          stop();
        }
      },
    }));
  }

  /**
   * Whether a route was saved before the flight started, at startedAt in
   * milliseconds since 1970, as its savedAt says: also one of 0, not known.
   */
  function savedBefore(route, startedAt) {
    return route.savedAt < startedAt;
  }

  // What the MFD and the EFB app say while SkyDemonConnect doesn't answer,
  // as when it doesn't run or can't listen, or answers with an error. Most
  // pilots need to start it, and Start with MSFS then starts it from the
  // next time on. With SkyDemon routes off, it answers why it has no route
  // instead.
  const NO_ANSWER_TEXT =
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";
  const ERROR_ANSWER_TEXT =
    "SkyDemonConnect answers with an error: see SkyDemonConnect.log";

  /**
   * The route of an answer of SkyDemonConnect's, ok or 404, as fetchWithin
   * gives it, with its body, as text: { route, reason, setup, loads, next,
   * bug, bugDone, setupDone, setupRun, setupPlan, setupState, routeState,
   * routeText, routeChosen, notices, simFlight, takeoff, weather, wanted, version,
   * window, notConnected },
   * route null for a 404, reason then why, "" for none saved yet, also
   * from an older SkyDemonConnect, which says none; setup whether the
   * cockpit set-up is on, as it is unless the answer says it's off, also
   * from an older one; loads alike whether it loads the fuel and payload, and
   * next whether the next frequency goes on standby, see NextCall, bug
   * whether the heading bug and course are set, see HeadingBug,
   * and bugDone, for the EFB app, what the route plugin did of it, "" for
   * nothing; setupDone, for the EFB app, what its set-up did, also
   * with a 404, "" for nothing, see CockpitSetup, setupRun the number of
   * that set-up, see SkyDemonConnectRoutePlugin.saySetup, setupPlan that of
   * the fuel and payload it was to load, see loadsNumber, each 0 for none,
   * and setupState what it does meanwhile or has yet to do, see
   * CockpitSetup.pending, e.g. that it waits for the avionics' power, ""
   * for nothing; routeState, for
   * the EFB app, what the route plugin did with the route, see
   * pluginRouteText, and routeText what the MFD said of it, "" for
   * nothing, also without a route, and routeChosen whether the pilot had
   * it load the route, see SkyDemonConnectRoutePlugin.chose; notices, for
   * the EFB app, what SkyDemonConnect tells the pilot, see noticesOf, none
   * for none; simFlight, the flight the sim runs, see simFlightOf, null
   * for none, also from an older SkyDemonConnect; takeoff, for the EFB app,
   * that of the flight in the air, see takeoffTold; weather, for the EFB
   * app, the set of the sim's METARs SkyDemonConnect wants, see countOf
   * and SimWeather, 0 while it wants none; wanted, for the route plugin,
   * what the pilot tapped for it on the EFB app's page, see wantedOf, null
   * for nothing; version, SkyDemonConnect's, e.g. "v0.9.1-31-gbcaddc6", ""
   * for none; window, for the EFB app, that a window of its page is open
   * in the PC's browser, "" for none, see WindowFeed; notConnected, for
   * the EFB app, what its page shows as the aircraft taxies out while
   * SkyDemon isn't connected, "" for nothing. A route that can't
   * be read throws, also JSON that isn't one, of two points or more, which
   * the scripts would otherwise fail on at each answer, unsaid.
   */
  function routeOf(resp, body) {
    if (resp.ok) {
      const route = JSON.parse(body);
      if (
        !route ||
        typeof route !== "object" ||
        !Array.isArray(route.points) ||
        route.points.length < 2
      ) {
        throw new Error("not a route of two points or more");
      }
      return Object.assign(toldOf(route), {
        route,
        reason: "",
        routeState: textOf(route.routeState),
        routeText: textOf(route.routeText),
        routeChosen: route.routeChosen === true,
      });
    }
    /** @type {any} */
    let why = null;
    try {
      why = JSON.parse(body);
    } catch (e) {
      console.log("[SkyDemonConnect] no reason: " + errorText(e));
    }
    return Object.assign(toldOf(why || {}), {
      route: null,
      reason: textOf(why && why.reason),
      routeState: "",
      routeText: "",
      routeChosen: false,
    });
  }

  /**
   * What every answer of SkyDemonConnect's tells, with a route or without,
   * of from, its JSON: Go's route.Told, see routeOf.
   */
  function toldOf(from) {
    return {
      setup: from.cockpitSetup !== false,
      loads: from.cockpitLoads !== false,
      next: from.cockpitNext !== false,
      bug: from.cockpitBug !== false,
      refuel: from.cockpitRefuel !== false,
      bugDone: textOf(from.cockpitBugDone),
      setupDone: textOf(from.cockpitSetupDone),
      setupRun: countOf(from.cockpitSetupRun),
      setupPlan: countOf(from.cockpitSetupPlan),
      setupState: textOf(from.cockpitSetupState),
      avionicsPlan: textOf(from.avionicsPlan),
      procedures: textOf(from.avionicsProcedures),
      notices: noticesOf(from.notices),
      simFlight: simFlightOf(from.simFlight),
      takeoff: takeoffTold(from.takeoff),
      weather: countOf(from.gdl90Weather),
      wanted: wantedOf(from.wanted),
      version: textOf(from.version),
      window: textOf(from.window),
      notConnected: textOf(from.notConnected),
    };
  }

  /**
   * v, an answer's wanted, what the pilot has the route plugin do from the
   * EFB app's page: null for nothing, or none it knows.
   * @param {any} v
   * @returns {ServerWanted | null}
   */
  function wantedOf(v) {
    return v && (v.do === DO_LOAD || v.do === DO_SETUP)
      ? { do: v.do, route: textOf(v.route) }
      : null;
  }

  /**
   * v, an answer's simFlight, the flight the sim runs as SkyDemonConnect
   * counts them, one more with each it starts running, also one MSFS
   * restarted, which passes no menu: null for none, as while none runs,
   * or one that isn't a whole number above 0.
   * @param {unknown} v
   * @returns {number | null}
   */
  function simFlightOf(v) {
    return Number.isInteger(v) && /** @type {number} */ (v) > 0
      ? /** @type {number} */ (v)
      : null;
  }

  /**
   * v, an answer's takeoff, that of the flight in the air as SkyDemonConnect
   * saw it: null for none, also from an older one, or one that can't be.
   * @param {any} v
   * @returns {ServerTakeoff | null}
   */
  function takeoffTold(v) {
    return v && v.agoSec >= 0 && v.agoSec < SECONDS_PER_DAY / 2 && onGlobe(v)
      ? {
          agoSec: v.agoSec,
          lat: v.lat,
          lon: v.lon,
          landings: countOf(v.landings),
        }
      : null;
  }

  /**
   * Whether the sim restarted the flight, by simFlight, an answer's, see
   * simFlightOf, and seen, the last seen in this flight, null for none:
   * a higher one, not the first seen, nor one without, nor a lower or
   * the same one, of a new session with MSFS, which counts from 1 again,
   * e.g. of a SkyDemonConnect started anew.
   * @param {number | null} seen
   * @param {number | null} simFlight
   */
  function simRestarted(seen, simFlight) {
    return seen !== null && simFlight !== null && simFlight > seen;
  }

  /**
   * v, a number an answer tells, e.g. gdl90Weather, the set of the sim's
   * METARs SkyDemonConnect keeps while it wants them, another each time it
   * dropped them all or started anew: 0, for none, for one that isn't a
   * whole number above 0.
   * @param {unknown} v
   */
  function countOf(v) {
    return Number.isInteger(v) && /** @type {number} */ (v) > 0
      ? /** @type {number} */ (v)
      : 0;
  }

  /** v if a string, else "". */
  function textOf(v) {
    return typeof v === "string" ? v : "";
  }

  /**
   * v, an answer's notices, as [{ id, text, warning }], those that are
   * one, of a whole id above 0, a text and whether it warns: none if v
   * isn't a list.
   * @param {unknown} v
   * @returns {ServerNotice[]}
   */
  function noticesOf(v) {
    if (!Array.isArray(v)) {
      return [];
    }
    /** @type {ServerNotice[]} */
    const out = [];
    for (const n of v) {
      if (!n || typeof n !== "object") {
        continue;
      }
      const { id, text, warning } =
        /** @type {{ id?: unknown, text?: unknown, warning?: unknown }} */ (n);
      if (
        Number.isInteger(id) &&
        /** @type {number} */ (id) > 0 &&
        typeof text === "string" &&
        text !== ""
      ) {
        out.push({
          id: /** @type {number} */ (id),
          text,
          warning: warning === true,
        });
      }
    }
    return out;
  }

  /**
   * What to say of an answer, as fetchWithin gives it, of a
   * SkyDemonConnect that installed other files than these since MSFS
   * started, what of them, e.g. "plugin", to be updated: "" for none, also
   * without an ID, e.g. for a linked package. While an update waits for
   * MSFS to close, a restart may come too soon for it: quitting doesn't.
   * Neither does where SkyDemonConnect, run as administrator, refuses it:
   * its tray menu tells why, and its balloon what to do.
   */
  function updatedText(resp, what) {
    const installed = resp.headers.get(PLUGIN_HEADER);
    if (!installed || installed === PLUGIN_ID) {
      return "";
    }
    let todo = "restart MSFS";
    if (installed === PLUGIN_UPDATING) {
      todo = "quit MSFS";
    } else if (installed === PLUGIN_REFUSED) {
      todo = "see its tray menu";
    }
    return "SkyDemonConnect was updated: " + todo + " to update its " + what;
  }

  // SkyDemonConnect writes its token here when it installs the package,
  // and proves with each answer that it is the copy that did, and that the
  // answer is as it sent it: with the HMAC, keyed with the token, of the
  // request, with the nonce it carries, and of the answer, see proofOf, in
  // this header. Another program listening on its port, e.g. while it
  // doesn't run, can't, also not with a proof SkyDemonConnect gave it for
  // the request, which is of SkyDemonConnect's answer only. Its answers are
  // refused, as are those of a SkyDemonConnect from before the token,
  // which proves nothing, e.g. one run again after an update, which leaves
  // the newer package alone, and from before the proof was of the answer,
  // whose proof is of the nonce only. Left as it is, in a package
  // SkyDemonConnect didn't install, e.g. a linked one, nothing is checked.
  const TOKEN = "@SKYDEMON_CONNECT_TOKEN@";
  const PROOF_HEADER = "Skydemonconnect-Proof";
  const NONCE_PARAM = "nonce";
  // A proof as SkyDemonConnect sends it: an HMAC-SHA256 in hex.
  const PROOF_FORM = /^[0-9a-f]{64}$/;
  // The longest body of an answer whose proof is checked, in bytes:
  // routeserver.MaxProven, which SkyDemonConnect never exceeds, far more
  // than a route's. Another program's longer one, which would hold up the
  // sim while it is read and hashed, isn't.
  const MAX_PROVEN = 262144;
  const NOT_OURS_TEXT =
    "Another program or an older SkyDemonConnect answers: routes not taken";

  // SHA-256's round constants.
  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  /** x rotated right by n bits, of 32. */
  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  /**
   * The SHA-256 of bytes, an array or a typed array of numbers from 0 to
   * 255, as an array of 32 of them: the sim's browser engine may have no
   * crypto.subtle. In typed arrays and plain variables, as each answer is
   * hashed, also in an engine without a JIT.
   */
  function sha256(bytes) {
    const h = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
      0x1f83d9ab, 0x5be0cd19,
    ]);
    // Padded to whole blocks of 64 bytes, its length in bits at the end,
    // in 8 bytes, of which the upper 4 are 0 for any text here.
    const n = bytes.length;
    const m = new Uint8Array(Math.ceil((n + 9) / 64) * 64);
    m.set(bytes);
    m[n] = 0x80;
    const bits = n * 8;
    m[m.length - 4] = bits >>> 24;
    m[m.length - 3] = (bits >>> 16) & 0xff;
    m[m.length - 2] = (bits >>> 8) & 0xff;
    m[m.length - 1] = bits & 0xff;
    const w = new Int32Array(64);
    for (let at = 0; at < m.length; at += 64) {
      for (let i = 0; i < 16; i++) {
        const j = at + i * 4;
        w[i] = (m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h[0];
      let b = h[1];
      let c = h[2];
      let d = h[3];
      let e = h[4];
      let f = h[5];
      let g = h[6];
      let k = h[7];
      for (let i = 0; i < 64; i++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (k + s1 + ch + SHA256_K[i] + w[i]) | 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        k = g;
        g = f;
        f = e;
        e = (d + t1) | 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + s0 + maj) | 0;
      }
      h[0] += a;
      h[1] += b;
      h[2] += c;
      h[3] += d;
      h[4] += e;
      h[5] += f;
      h[6] += g;
      h[7] += k;
    }
    const out = [];
    for (let i = 0; i < 8; i++) {
      const x = h[i];
      out.push(x >>> 24, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff);
    }
    return out;
  }

  /**
   * The bytes of text in UTF-8, as SkyDemonConnect sends answers, and of
   * tokens and nonces, which are ASCII. Text decoded from UTF-8 has no
   * lone surrogate, which this would encode as a character of its own.
   */
  function utf8Bytes(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      // A pair of surrogates is one character above 0xffff.
      if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
        const low = s.charCodeAt(i + 1);
        if (low >= 0xdc00 && low < 0xe000) {
          c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
          i++;
        }
      }
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >>> 6), 0x80 | (c & 0x3f));
      } else if (c < 0x10000) {
        out.push(0xe0 | (c >>> 12), 0x80 | ((c >>> 6) & 0x3f));
        out.push(0x80 | (c & 0x3f));
      } else {
        out.push(0xf0 | (c >>> 18), 0x80 | ((c >>> 12) & 0x3f));
        out.push(0x80 | ((c >>> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  /**
   * bytes, an array of numbers from 0 to 255, decoded from UTF-8 as text,
   * as SkyDemonConnect sends it: a byte that starts no character, or one
   * cut short, becomes U+FFFD.
   */
  function utf8Text(bytes) {
    const units = [];
    const more = (i) => i < bytes.length && (bytes[i] & 0xc0) === 0x80;
    let i = 0;
    while (i < bytes.length) {
      const b = bytes[i];
      let c = b;
      let n = 1;
      if (b >= 0xc2 && b < 0xe0 && more(i + 1)) {
        c = ((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
        n = 2;
      } else if (b >= 0xe0 && b < 0xf0 && more(i + 1) && more(i + 2)) {
        c = ((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6);
        c |= bytes[i + 2] & 0x3f;
        n = c < 0x800 || (c >= 0xd800 && c < 0xe000) ? 0 : 3;
      } else if (b >= 0xf0 && b < 0xf5 && more(i + 1) && more(i + 2)) {
        c = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12);
        c |= ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        n = more(i + 3) && c >= 0x10000 && c <= 0x10ffff ? 4 : 0;
      } else if (b >= 0x80) {
        n = 0;
      }
      if (n === 0) {
        c = 0xfffd;
        n = 1;
      }
      i += n;
      if (c > 0xffff) {
        c -= 0x10000;
        units.push(0xd800 | (c >>> 10), 0xdc00 | (c & 0x3ff));
      } else {
        units.push(c);
      }
    }
    let text = "";
    for (let at = 0; at < units.length; at += 4096) {
      text += String.fromCharCode.apply(null, units.slice(at, at + 4096));
    }
    return text;
  }

  /** bytes, an array or a typed array, in lowercase hex. */
  function hex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    }
    return out;
  }

  /** The HMAC-SHA256 of the text msg, keyed with key, in hex. */
  function hmacSha256(key, msg) {
    let k = utf8Bytes(key);
    if (k.length > 64) {
      k = sha256(k);
    }
    while (k.length < 64) {
      k.push(0);
    }
    const inner = sha256(k.map((b) => b ^ 0x36).concat(utf8Bytes(msg)));
    return hex(sha256(k.map((b) => b ^ 0x5c).concat(inner)));
  }

  /**
   * A nonce for a request: 16 random bytes in hex, from the sim's crypto
   * where it has one.
   */
  function newNonce() {
    const bytes = [];
    const c = window.crypto;
    if (c && typeof c.getRandomValues === "function") {
      const a = new Uint8Array(16);
      c.getRandomValues(a);
      a.forEach((b) => bytes.push(b));
    } else {
      for (let i = 0; i < 16; i++) {
        bytes.push(Math.floor(Math.random() * 256));
      }
    }
    return hex(bytes);
  }

  /**
   * s, as a string, with each lone surrogate U+FFFD, as a browser
   * encodes it in a URL, and encodeURIComponent throws on it; a pair of
   * them is one character. Of no constant, as queryValue, which calls it,
   * makes the constants' URLs before this part's constants are.
   */
  function wellFormed(s) {
    return String(s).replace(
      /[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g,
      (c) => (c.length === 2 ? c : "\ufffd"),
    );
  }

  /**
   * s as a value of a URL's query: each character but RFC 3986's
   * unreserved ones percent-encoded, also the ! ' ( ) * that
   * encodeURIComponent leaves, of which the sim's browser engine encodes
   * at least ' itself, a lone surrogate as U+FFFD. A request it changed
   * so would name another target than the one hashed, see sentAs, and
   * fail its proof.
   */
  function queryValue(s) {
    return encodeURIComponent(wellFormed(s)).replace(
      /[!'()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
  }

  // What the sim's browser engine, Coherent GT, may percent-encode, or
  // drop, of an http:// URL's path and query, as the WHATWG URL parser
  // does: control characters, the space, " ' < > and those beyond ASCII,
  // a pair of surrogates one character, and \ ^ ` { | }, which it may
  // leave. Encoded, each stays so: none is unreserved, which a parser may
  // decode again.
  const ENCODED_BY_ENGINE =
    /[\ud800-\udbff][\udc00-\udfff]|[^\x21-\x7e]|["'<>\\^`{|}]/g;

  /**
   * url, an http:// one, as the sim's browser engine sends it, without a
   * fragment, which isn't sent, and with each character the engine may
   * encode, see ENCODED_BY_ENGINE, percent-encoded in UTF-8, a lone
   * surrogate as U+FFFD: what it is asked for is then the target hashed,
   * see targetOf, also of a text no query value encoded so, see
   * queryValue.
   */
  function sentAs(url) {
    const at = url.indexOf("#");
    const whole = wellFormed(at < 0 ? url : url.slice(0, at));
    const target = targetOf(whole);
    return (
      whole.slice(0, whole.length - target.length) +
      target.replace(ENCODED_BY_ENGINE, (c) =>
        utf8Bytes(c)
          .map((b) => "%" + (b < 16 ? "0" : "") + b.toString(16).toUpperCase())
          .join(""),
      )
    );
  }

  /** url with nonce as its query parameter NONCE_PARAM. */
  function withNonce(url, nonce) {
    return url + (url.indexOf("?") < 0 ? "?" : "&") + NONCE_PARAM + "=" + nonce;
  }

  /**
   * The target of url, an http:// one, as its request names it: its path
   * and query.
   */
  function targetOf(url) {
    return url.replace(/^[a-z]+:\/\/[^/?]*/, "");
  }

  /**
   * The proof of an answer, keyed with key, as routeserver.Proof makes it:
   * the HMAC-SHA256 of the request's method and target, the answer's
   * status, its headers PLUGIN_HEADER and G1000_HEADER, "" without, and
   * the SHA-256 of its body, bytes, see bodyUpTo, in hex, a line each.
   */
  function proofOf(key, method, target, resp, bytes) {
    const lines = [method, target, String(resp.status)];
    for (const name of [PLUGIN_HEADER, G1000_HEADER]) {
      lines.push(resp.headers.get(name) || "");
    }
    lines.push(hex(sha256(bytes)));
    return hmacSha256(key, lines.join("\n"));
  }

  /**
   * The body of resp, a fetch's answer, as { text, bytes }, the bytes an
   * array or a typed array, or null once it is longer than max bytes.
   * Where the sim's browser engine streams the body, it stops reading
   * there; else it reads it whole, as text, which only an answer that told
   * a length of at most max may be read with, see mayBeProven, and encodes
   * it again.
   */
  async function bodyUpTo(resp, max) {
    const reader =
      resp.body && typeof resp.body.getReader === "function"
        ? resp.body.getReader()
        : null;
    if (!reader) {
      const text = await resp.text();
      const bytes = utf8Bytes(text);
      return bytes.length > max ? null : { text, bytes };
    }
    // The chunks, put together once all are read.
    const chunks = [];
    let length = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        const bytes = new Uint8Array(length);
        let at = 0;
        for (const c of chunks) {
          bytes.set(c, at);
          at += c.length;
        }
        return { text: utf8Text(bytes), bytes };
      }
      if (length + chunk.value.length > max) {
        Promise.resolve(reader.cancel()).catch(() => {});
        return null;
      }
      chunks.push(chunk.value);
      length += chunk.value.length;
    }
  }

  /** Whether no token was installed, see TOKEN: nothing is checked. */
  function tokenless() {
    return TOKEN === "@SKYDEMON_CONNECT_" + "TOKEN@";
  }

  /**
   * Whether resp, as fetchWithin gives it, may be SkyDemonConnect's, so
   * that its body is read: with a proof of the form SkyDemonConnect sends
   * and, but for a 204, which has no body, the length of its body, at
   * most MAX_PROVEN, as SkyDemonConnect always tells it.
   */
  function mayBeProven(resp) {
    const proof = resp.headers.get(PROOF_HEADER);
    if (!proof || !PROOF_FORM.test(proof)) {
      return false;
    }
    const length = resp.headers.get("Content-Length");
    return (
      resp.status === 204 ||
      (!!length && /^[0-9]+$/.test(length) && Number(length) <= MAX_PROVEN)
    );
  }

  /**
   * Whether resp, as fetchWithin gives it, with the bytes of its body, is
   * SkyDemonConnect's answer, as it sent it, to the request of method to
   * target, see TOKEN.
   */
  function proven(resp, bytes, method, target) {
    return (
      resp.headers.get(PROOF_HEADER) ===
      proofOf(TOKEN, method, target, resp, bytes)
    );
  }

  /**
   * fetchWithin of url with a nonce, as sentAs has it, with options and
   * ms, its body read as text: { resp, body, proven }, proven whether it
   * is SkyDemonConnect's answer, as it sent it, see proven: always
   * without a token installed. Of one that can't be, see mayBeProven, no
   * body is read, but discarded, and of one longer than MAX_PROVEN no
   * more than that: its body is "". It fails as fetchWithin does, also as
   * the body is read.
   */
  async function fetchProven(url, options, ms) {
    const target = sentAs(withNonce(url, newNonce()));
    const resp = await fetchWithin(target, options, ms);
    if (tokenless()) {
      return { resp, body: await resp.text(), proven: true };
    }
    if (!mayBeProven(resp)) {
      resp.discard();
      return { resp, body: "", proven: false };
    }
    const read = await resp.upTo(MAX_PROVEN);
    if (!read) {
      return { resp, body: "", proven: false };
    }
    const method = (options && options.method) || "GET";
    return {
      resp,
      body: read.text,
      proven: proven(resp, read.bytes, method, targetOf(target)),
    };
  }

  /**
   * Asks SkyDemonConnect at url, with a nonce: { resp, body }, its answer,
   * ok or 404, with its body as text, else { e, text }, what failed and
   * what to say, as when it doesn't answer, answers with an error or
   * without its proof, as another program or a SkyDemonConnect from
   * before the token does, whose answer is never taken.
   */
  async function askServer(url) {
    let asked;
    try {
      asked = await fetchProven(url);
    } catch (e) {
      return { e, text: NO_ANSWER_TEXT };
    }
    const resp = asked.resp;
    if (!asked.proven) {
      return {
        e: new Error(
          "HTTP " + resp.status + " without SkyDemonConnect's proof",
        ),
        text: NOT_OURS_TEXT,
      };
    }
    if (resp.status !== 404 && !resp.ok) {
      return { e: new Error("HTTP " + resp.status), text: ERROR_ANSWER_TEXT };
    }
    return { resp, body: asked.body };
  }
  // ---- end shared: requests ----
